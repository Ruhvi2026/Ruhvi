jest.mock('server-only', () => ({}));

import { executeCoFounderTool } from '../tool-bridge';

let mockInvoicesTable: any[] = [];
let mockOrdersTable: any[] = [];
let mockUsersTable: any[] = [];
let invoiceErrorMock: Error | null = null;
let quotesErrorMock: Error | null = null;
let vipErrorMock: Error | null = null;

jest.mock('@/lib/supabase/service', () => ({
  getServiceClient: () => ({
    from: (table: string) => {
      if (table === 'accounts_invoices') {
        return {
          select: (cols: string) => {
            const builder: any = {
              eq: (col: string, val: any) => {
                builder._filters = builder._filters || {};
                builder._filters[col] = val;
                return builder;
              },
              order: () => builder,
              limit: (n: number) => {
                if (invoiceErrorMock) {
                  return Promise.resolve({
                    data: null,
                    error: invoiceErrorMock,
                  });
                }
                const filtered = mockInvoicesTable.filter((i) => {
                  if (
                    builder._filters?.invoice_type &&
                    i.invoice_type !== builder._filters.invoice_type
                  )
                    return false;
                  return true;
                });
                return Promise.resolve({
                  data: filtered.slice(0, n),
                  error: null,
                });
              },
              then: (resolve: any, reject?: any) => {
                if (quotesErrorMock) {
                  return Promise.resolve({
                    data: null,
                    error: quotesErrorMock,
                  }).then(resolve, reject);
                }
                const filtered = mockInvoicesTable.filter((i) => {
                  if (
                    builder._filters?.invoice_type &&
                    i.invoice_type !== builder._filters.invoice_type
                  )
                    return false;
                  return true;
                });
                return Promise.resolve({ data: filtered, error: null }).then(
                  resolve,
                  reject
                );
              },
            };
            return builder;
          },
        };
      }

      if (table === 'orders') {
        return {
          select: () => {
            const builder: any = {
              gte: () => builder,
              not: () => builder,
              order: () => builder,
              limit: (n: number) => {
                return Promise.resolve({
                  data: mockOrdersTable.slice(0, n),
                  error: null,
                });
              },
              then: (resolve: any, reject?: any) => {
                return Promise.resolve({
                  data: mockOrdersTable,
                  error: null,
                }).then(resolve, reject);
              },
            };
            return builder;
          },
        };
      }

      if (table === 'users') {
        return {
          select: (cols: string, opts?: any) => {
            const builder: any = {
              eq: (col: string, val: any) => {
                if (vipErrorMock) {
                  return Promise.resolve({
                    count: null,
                    data: null,
                    error: vipErrorMock,
                  });
                }
                const count = mockUsersTable.filter(
                  (u) => u.is_vip === true
                ).length;
                return Promise.resolve({ count, data: [], error: null });
              },
            };
            return builder;
          },
        };
      }

      return {
        select: () => ({
          eq: () => Promise.resolve({ data: null, error: null }),
        }),
      };
    },
  }),
}));

describe('Phase 4 (F-02): Truthful Accounts Summary & GST Invoice Data', () => {
  beforeEach(() => {
    mockInvoicesTable = [];
    mockOrdersTable = [];
    mockUsersTable = [];
    invoiceErrorMock = null;
    quotesErrorMock = null;
    vipErrorMock = null;
    jest.clearAllMocks();
  });

  describe('get_recent_gst_invoices', () => {
    it('returns only authoritative tax invoices when they exist', async () => {
      mockInvoicesTable.push({
        id: 'inv_real_001',
        invoice_number: 'RUHVI-GST-2026-001',
        invoice_date: '2026-11-15',
        invoice_type: 'tax_invoice',
        customer_name: 'Aditi Sharma',
        place_of_supply: 'West Bengal',
        total_amount: 10300,
        taxable_value: 10000,
        cgst_amount: 150,
        sgst_amount: 150,
        igst_amount: 0,
        is_inter_state: false,
      });

      const res = await executeCoFounderTool(
        'get_recent_gst_invoices',
        { limit: 5 },
        ['*']
      );
      expect(res.success).toBe(true);
      expect(res.data.sourceMode).toBe('live');
      expect(res.data.invoices.length).toBe(1);
      expect(res.data.invoices[0].invoiceNumber).toBe('RUHVI-GST-2026-001');
      expect(res.data.invoices[0].taxableValue).toBe(10000);
      expect(res.data.invoices[0].gstAmount).toBe(300);
    });

    it('returns empty list truthfully when no authoritative tax invoices exist (no fabrication from orders)', async () => {
      // Ordinary order exists in orders table
      mockOrdersTable.push({
        id: 'ord_12345',
        order_number: 'ORD-12345',
        total: 50000,
        created_at: '2026-11-18T10:00:00Z',
        status: 'delivered',
        shipping_address: { full_name: 'John Doe', state: 'Delhi' },
      });

      const res = await executeCoFounderTool(
        'get_recent_gst_invoices',
        { limit: 5 },
        ['*']
      );
      expect(res.success).toBe(true);
      expect(res.data.invoices.length).toBe(0);
      expect(res.data.count).toBe(0);
      expect(res.summaryForVoice).toMatch(/no.*authoritative.*invoice/i);
    });

    it('returns failure and sourceMode unavailable when authoritative invoices query errors (never falls back to orders)', async () => {
      invoiceErrorMock = new Error('Database connection failed');
      mockOrdersTable.push({
        id: 'ord_12345',
        order_number: 'ORD-12345',
        total: 50000,
      });

      const res = await executeCoFounderTool(
        'get_recent_gst_invoices',
        { limit: 5 },
        ['*']
      );
      expect(res.success).toBe(false);
      expect(res.data.sourceMode).toBe('unavailable');
      expect(res.data.invoices).toBeUndefined();
    });
  });

  describe('get_accounts_summary', () => {
    it('returns degraded sourceMode when quotation query fails', async () => {
      mockOrdersTable.push({
        id: 'ord_1',
        total: 10000,
        created_at: new Date().toISOString(),
      });
      quotesErrorMock = new Error('Quotations service unavailable');

      const res = await executeCoFounderTool(
        'get_accounts_summary',
        { days: 30 },
        ['*']
      );
      expect(res.success).toBe(true);
      expect(res.data.sourceMode).toBe('degraded');
      expect(res.data.isComplete).toBe(false);
      expect(res.data.sourceErrors?.quotes).toBeDefined();
    });

    it('returns degraded sourceMode when VIP membership count query fails', async () => {
      mockOrdersTable.push({
        id: 'ord_1',
        total: 10000,
        created_at: new Date().toISOString(),
      });
      vipErrorMock = new Error('Users count timeout');

      const res = await executeCoFounderTool(
        'get_accounts_summary',
        { days: 30 },
        ['*']
      );
      expect(res.success).toBe(true);
      expect(res.data.sourceMode).toBe('degraded');
      expect(res.data.isComplete).toBe(false);
      expect(res.data.sourceErrors?.vip).toBeDefined();
    });

    it('returns complete live summary when all sources succeed', async () => {
      mockOrdersTable.push({
        id: 'ord_1',
        total: 20600,
        created_at: new Date().toISOString(),
      });
      mockInvoicesTable.push({
        invoice_type: 'quotation',
        total_amount: 15000,
        payment_status: 'pending',
      });
      mockUsersTable.push({ is_vip: true });

      const res = await executeCoFounderTool(
        'get_accounts_summary',
        { days: 30 },
        ['*']
      );
      expect(res.success).toBe(true);
      expect(res.data.sourceMode).toBe('live');
      expect(res.data.isComplete).toBe(true);
      expect(res.data.activeQuotationsCount).toBe(1);
      expect(res.data.swarnaNidhiMembers).toBe(1);
    });
  });
});
