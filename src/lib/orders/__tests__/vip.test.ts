import { finalizeStandaloneVipPurchase } from '../vip';

jest.mock('@/lib/supabase/service', () => ({
  getServiceClient: jest.fn(),
}));

jest.mock('@/lib/audit', () => ({
  logAuditEvent: jest.fn().mockResolvedValue(undefined),
}));

import { getServiceClient } from '@/lib/supabase/service';

describe('VIP Gateway Finalization', () => {
  let mockSupabase: Record<string, jest.Mock>;

  beforeEach(() => {
    jest.clearAllMocks();
    mockSupabase = {
      from: jest.fn(),
    };
    (getServiceClient as jest.Mock).mockReturnValue(mockSupabase);
  });

  it('rejects gateway payment if paid amount mismatches ₹500 (50000 paise)', async () => {
    const purchaseSelect = {
      eq: jest.fn().mockReturnValue({
        maybeSingle: jest.fn().mockResolvedValue({
          data: {
            id: 'vp-1',
            user_id: 'usr-1',
            merchant_transaction_id: 'VIP_123',
            amount: 500,
            status: 'pending',
          },
          error: null,
        }),
      }),
    };

    mockSupabase.from.mockImplementation((table: string) => {
      if (table === 'vip_purchases') {
        return { select: jest.fn().mockReturnValue(purchaseSelect) };
      }
      return {};
    });

    const res = await finalizeStandaloneVipPurchase('VIP_123', {
      phonepeTransactionId: 'TXN_BAD',
      phonepePaymentState: 'COMPLETED',
      amountPaise: 100, // forged ₹1 payment
    });

    expect(res.status).toBe('failed');
    expect(res.error).toBe('Payment amount mismatch');
  });

  it('activates VIP membership idempotently on verified ₹500 payment', async () => {
    const purchaseSelect = {
      eq: jest.fn().mockReturnValue({
        maybeSingle: jest.fn().mockResolvedValue({
          data: {
            id: 'vp-1',
            user_id: 'usr-1',
            merchant_transaction_id: 'VIP_123',
            amount: 500,
            status: 'pending',
          },
          error: null,
        }),
      }),
    };

    const claimUpdate = {
      eq: jest.fn().mockReturnThis(),
      select: jest.fn().mockReturnValue({
        maybeSingle: jest.fn().mockResolvedValue({
          data: { id: 'vp-1' },
          error: null,
        }),
      }),
    };

    const userUpdate = {
      eq: jest.fn().mockResolvedValue({ error: null }),
    };

    mockSupabase.from.mockImplementation((table: string) => {
      if (table === 'vip_purchases') {
        return {
          select: jest.fn().mockReturnValue(purchaseSelect),
          update: jest.fn().mockReturnValue(claimUpdate),
        };
      }
      if (table === 'users') {
        return { update: jest.fn().mockReturnValue(userUpdate) };
      }
      return {};
    });

    const res = await finalizeStandaloneVipPurchase('VIP_123', {
      phonepeTransactionId: 'TXN_OK',
      phonepePaymentState: 'COMPLETED',
      amountPaise: 50000,
    });

    expect(res.status).toBe('paid');
  });
});
