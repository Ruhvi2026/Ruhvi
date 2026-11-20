jest.mock('server-only', () => ({}));

import { executeCoFounderTool } from '../tool-bridge';

const mockAccountsInvoices: any[] = [];
const mockOrders: any[] = [];
let dbErrorToSimulate: any = null;

// Mock Supabase service
jest.mock('@/lib/supabase/service', () => ({
  getServiceClient: jest.fn(() => ({
    from: jest.fn((table: string) => {
      if (dbErrorToSimulate) {
        const errObj = { data: null, error: dbErrorToSimulate };
        return {
          select: jest.fn().mockReturnThis(),
          eq: jest.fn().mockReturnThis(),
          gte: jest.fn().mockReturnThis(),
          not: jest.fn().mockReturnThis(),
          order: jest.fn().mockReturnThis(),
          limit: jest.fn().mockResolvedValue(errObj),
          then: function (resolve: any) {
            return resolve(errObj);
          },
        };
      }

      if (table === 'accounts_invoices') {
        return {
          select: jest.fn().mockReturnThis(),
          eq: jest.fn(function (this: any, col: string, val: any) {
            this._filters = this._filters || {};
            this._filters[col] = val;
            return this;
          }),
          order: jest.fn().mockReturnThis(),
          limit: jest.fn(function (this: any, n: number) {
            const list = mockAccountsInvoices
              .filter(
                (row) =>
                  !this._filters ||
                  Object.entries(this._filters).every(([k, v]) => row[k] === v)
              )
              .slice(0, n);
            return Promise.resolve({ data: list, error: null });
          }),
          then: function (this: any, resolve: any) {
            const filters = this?._filters;
            const list = mockAccountsInvoices.filter(
              (row) =>
                !filters ||
                Object.entries(filters).every(([k, v]) => row[k] === v)
            );
            return resolve({ data: list, error: null });
          },
        };
      }

      if (table === 'orders') {
        return {
          select: jest.fn().mockReturnThis(),
          gte: jest.fn().mockReturnThis(),
          not: jest.fn().mockReturnThis(),
          order: jest.fn().mockReturnThis(),
          limit: jest.fn(function (this: any, n: number) {
            return Promise.resolve({
              data: mockOrders.slice(0, n),
              error: null,
            });
          }),
          then: function (resolve: any) {
            return resolve({ data: mockOrders, error: null });
          },
        };
      }

      if (table === 'users') {
        return {
          select: jest.fn().mockReturnThis(),
          eq: jest.fn().mockReturnThis(),
          gt: jest.fn().mockReturnThis(),
          gte: jest.fn().mockReturnThis(),
          lte: jest.fn().mockReturnThis(),
          limit: jest
            .fn()
            .mockResolvedValue({ data: [], error: null, count: 0 }),
          then: function (resolve: any) {
            return resolve({ data: [], error: null, count: 0 });
          },
        };
      }

      return {
        select: jest.fn().mockReturnThis(),
        eq: jest.fn().mockReturnThis(),
        order: jest.fn().mockReturnThis(),
        limit: jest.fn().mockResolvedValue({ data: [], error: null }),
      };
    }),
  })),
}));

describe('Phase 3: Remove Demo/Hardcoded Data from Live AI Tool Paths (F-02)', () => {
  const originalEnv = process.env;
  const adminScopes = ['admin:full'];

  beforeEach(() => {
    mockAccountsInvoices.length = 0;
    mockOrders.length = 0;
    dbErrorToSimulate = null;

    process.env = {
      ...originalEnv,
      SUPABASE_SERVICE_ROLE_KEY: 'test_service_key_for_testing_purposes',
      NEXT_PUBLIC_SUPABASE_URL: 'https://test.supabase.co',
    };
  });

  afterAll(() => {
    process.env = originalEnv;
  });

  describe('1. get_active_quotations (Zero Fabricated Data)', () => {
    it('returns empty live state when no quotations exist in database', async () => {
      const result = await executeCoFounderTool(
        'get_active_quotations',
        {},
        adminScopes
      );
      expect(result.success).toBe(true);
      expect(result.data.sourceMode).toBe('live');
      expect(result.data.activeQuotes).toEqual([]);
      expect(result.data.pipelineTotal).toBe(0);
      expect(result.data.recordCount).toBe(0);
      expect(result.summaryForVoice).not.toContain('Sharmila Roy');
      expect(result.summaryForVoice).toContain('no active quotations');
    });

    it('returns authoritative quotation records when present in database', async () => {
      mockAccountsInvoices.push({
        id: 'inv_101',
        invoice_number: 'QT-2026-LIVE-01',
        invoice_type: 'quotation',
        customer_name: 'Ananya Sen',
        total_amount: 175000,
        payment_status: 'unpaid',
      });

      const result = await executeCoFounderTool(
        'get_active_quotations',
        {},
        adminScopes
      );
      expect(result.success).toBe(true);
      expect(result.data.sourceMode).toBe('live');
      expect(result.data.activeQuotes).toHaveLength(1);
      expect(result.data.pipelineTotal).toBe(175000);
      expect(result.summaryForVoice).toContain(
        '1 active quotations in the pipeline totaling ₹1,75,000'
      );
    });

    it('returns simulated label when explicitly called with demo flag', async () => {
      const result = await executeCoFounderTool(
        'get_active_quotations',
        { demo: true },
        adminScopes
      );
      expect(result.success).toBe(true);
      expect(result.data.sourceMode).toBe('simulated');
      expect(result.summaryForVoice).toContain('simulated');
    });

    it('fails gracefully with unavailable sourceMode on database error', async () => {
      dbErrorToSimulate = { message: 'Database connection failed' };
      const result = await executeCoFounderTool(
        'get_active_quotations',
        {},
        adminScopes
      );
      expect(result.success).toBe(false);
      expect(result.data.sourceMode).toBe('unavailable');
      expect(result.summaryForVoice).toContain('unavailable');
    });
  });

  describe('2. get_accounts_summary (Truthful Financials & Boundaries)', () => {
    it('computes live turnover and tax from actual orders without fabricated pipeline/MRR', async () => {
      mockOrders.push(
        {
          id: 'ord_1',
          total: 10300,
          created_at: new Date().toISOString(),
          status: 'confirmed',
        },
        {
          id: 'ord_2',
          total: 20600,
          created_at: new Date().toISOString(),
          status: 'delivered',
        }
      );

      const result = await executeCoFounderTool(
        'get_accounts_summary',
        {},
        adminScopes
      );
      expect(result.success).toBe(true);
      expect(result.data.sourceMode).toBe('live');
      expect(result.data.grossInvoicedTurnover).toBe(30900);
      expect(result.data.taxableTurnover).toBe(30000);
      expect(result.data.totalGstLiability).toBe(900);
      expect(result.data.cgst).toBe(450);
      expect(result.data.sgst).toBe(450);
      // Hardcoded values removed:
      expect(result.data.activeQuotationPipelineValue).toBe(0);
      expect(result.data.activeQuotationsCount).toBe(0);
      expect(result.summaryForVoice).not.toContain('4.63 Lakhs');
    });

    it('returns simulated label when demo mode is active', async () => {
      const result = await executeCoFounderTool(
        'get_accounts_summary',
        { demo: true },
        adminScopes
      );
      expect(result.success).toBe(true);
      expect(result.data.sourceMode).toBe('simulated');
      expect(result.summaryForVoice).toContain('simulated');
    });

    it('reports unavailable on database error', async () => {
      dbErrorToSimulate = { message: 'DB timeout' };
      const result = await executeCoFounderTool(
        'get_accounts_summary',
        {},
        adminScopes
      );
      expect(result.success).toBe(false);
      expect(result.data.sourceMode).toBe('unavailable');
    });
  });

  describe('3. get_recent_gst_invoices (Authoritative Invoices)', () => {
    it('returns authoritative records when accounts_invoices table has invoices', async () => {
      mockAccountsInvoices.push({
        id: 'tax_inv_01',
        invoice_number: 'RJ-2026-TAX-001',
        invoice_type: 'tax_invoice',
        invoice_date: '2026-11-18',
        customer_name: 'Priyanka Mukherjee',
        place_of_supply: 'West Bengal',
        is_inter_state: false,
        taxable_value: 50000,
        cgst_amount: 750,
        sgst_amount: 750,
        igst_amount: 0,
        total_amount: 51500,
      });

      const result = await executeCoFounderTool(
        'get_recent_gst_invoices',
        {},
        adminScopes
      );
      expect(result.success).toBe(true);
      expect(result.data.sourceMode).toBe('live');
      expect(result.data.count).toBe(1);
      expect(result.data.invoices[0].invoiceNumber).toBe('RJ-2026-TAX-001');
      expect(result.data.invoices[0].gstType).toBe('CGST 1.5% + SGST 1.5%');
      expect(result.summaryForVoice).toContain(
        'authoritative GST tax invoices'
      );
    });

    it('falls back to order-derived invoices with orders_derived sourceMode', async () => {
      mockOrders.push({
        id: 'ord_99',
        order_number: 'ORD-99',
        total: 10300,
        created_at: '2026-11-19T10:00:00Z',
        status: 'delivered',
        shipping_address: {
          full_name: 'Rahul Bose',
          city: 'Kolkata',
          state: 'West Bengal',
        },
      });

      const result = await executeCoFounderTool(
        'get_recent_gst_invoices',
        {},
        adminScopes
      );
      // Corrective review F-02: Ordinary orders must NOT be fabricated into tax invoices
      expect(result.success).toBe(true);
      expect(result.data.sourceMode).toBe('live');
      expect(result.data.count).toBe(0);
      expect(result.data.invoices.length).toBe(0);
      expect(result.summaryForVoice).toContain(
        'No authoritative GST tax invoices'
      );
    });

    it('handles zero orders and zero invoices truthfully', async () => {
      const result = await executeCoFounderTool(
        'get_recent_gst_invoices',
        {},
        adminScopes
      );
      expect(result.success).toBe(true);
      expect(result.data.count).toBe(0);
      expect(result.summaryForVoice).toContain(
        'No authoritative GST tax invoices have been issued in the accounts system yet'
      );
    });
  });
});
