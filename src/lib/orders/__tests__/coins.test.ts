import {
  assertCoinRedemptionEligibility,
  awardCoinsForDeliveredOrder,
  calculateEarnedCoins,
  clawbackCoinsForCancelledOrReturnedOrder,
  CoinRedemptionError,
  redeemCoinsForOrder,
  refundRedeemedCoinsForCancelledOrReturnedOrder,
} from '../coins';

jest.mock('@/lib/supabase/service', () => ({
  getServiceClient: jest.fn(),
}));

jest.mock('@/lib/audit', () => ({
  logAuditEvent: jest.fn().mockResolvedValue(undefined),
}));

import { getServiceClient } from '@/lib/supabase/service';

describe('Coins Engine', () => {
  let mockSupabase: Record<string, jest.Mock>;

  beforeEach(() => {
    jest.clearAllMocks();
    mockSupabase = {
      from: jest.fn(),
    };
    (getServiceClient as jest.Mock).mockReturnValue(mockSupabase);
  });

  describe('awardCoinsForDeliveredOrder', () => {
    it('returns false when order does not exist or has no user', async () => {
      mockSupabase.from.mockReturnValue({
        select: jest.fn().mockReturnValue({
          eq: jest.fn().mockReturnValue({
            maybeSingle: jest
              .fn()
              .mockResolvedValue({ data: null, error: null }),
          }),
        }),
      });

      const result = await awardCoinsForDeliveredOrder('non-existent');
      expect(result.awarded).toBe(false);
      expect(result.coins).toBe(0);
    });

    it('prevents duplicate awarding when coins were already granted', async () => {
      // 1. Order found
      const orderSelect = {
        eq: jest.fn().mockReturnValue({
          maybeSingle: jest.fn().mockResolvedValue({
            data: {
              id: 'ord-1',
              user_id: 'usr-1',
              order_number: 'RHV-1001',
              subtotal: 500,
            },
            error: null,
          }),
        }),
      };
      // 2. Existing grant found
      const ledgerSelect = {
        eq: jest.fn().mockReturnThis(),
        ilike: jest.fn().mockReturnValue({
          maybeSingle: jest.fn().mockResolvedValue({
            data: { id: 'grant-existing' },
            error: null,
          }),
        }),
      };

      mockSupabase.from.mockImplementation((table: string) => {
        if (table === 'orders')
          return { select: jest.fn().mockReturnValue(orderSelect) };
        if (table === 'reward_coin_ledger')
          return { select: jest.fn().mockReturnValue(ledgerSelect) };
        return {};
      });

      const result = await awardCoinsForDeliveredOrder('ord-1');
      expect(result.awarded).toBe(false);
      expect(result.coins).toBe(0);
    });

    it('awards standard 1% coins (0.1 per ₹1) for non-VIP customers', async () => {
      const orderSelect = {
        eq: jest.fn().mockReturnValue({
          maybeSingle: jest.fn().mockResolvedValue({
            data: {
              id: 'ord-1',
              user_id: 'usr-1',
              order_number: 'RHV-1001',
              subtotal: 1000,
              coupon_discount: 0,
            },
            error: null,
          }),
        }),
      };

      const ledgerSelect = {
        eq: jest.fn().mockReturnThis(),
        ilike: jest.fn().mockReturnValue({
          maybeSingle: jest.fn().mockResolvedValue({ data: null, error: null }),
        }),
      };

      const userSelect = {
        eq: jest.fn().mockReturnValue({
          maybeSingle: jest.fn().mockResolvedValue({
            data: { id: 'usr-1', is_vip: false, vip_expires_at: null },
            error: null,
          }),
        }),
      };

      const ledgerInsert = jest.fn().mockResolvedValue({ error: null });

      mockSupabase.from.mockImplementation((table: string) => {
        if (table === 'orders')
          return { select: jest.fn().mockReturnValue(orderSelect) };
        if (table === 'reward_coin_ledger') {
          return {
            select: jest.fn().mockReturnValue(ledgerSelect),
            insert: ledgerInsert,
          };
        }
        if (table === 'users')
          return { select: jest.fn().mockReturnValue(userSelect) };
        return {};
      });

      // ₹1,000 eligible spend * 0.1 = 100 coins (₹10 value / 1%)
      const result = await awardCoinsForDeliveredOrder('ord-1');
      expect(result.awarded).toBe(true);
      expect(result.isVip).toBe(false);
      expect(result.coins).toBe(100);
      expect(ledgerInsert).toHaveBeenCalledWith(
        expect.objectContaining({
          user_id: 'usr-1',
          amount: 100,
          type: 'earned',
        })
      );
    });

    it('awards 2% (2X) coins for active VIP customers', async () => {
      const orderSelect = {
        eq: jest.fn().mockReturnValue({
          maybeSingle: jest.fn().mockResolvedValue({
            data: {
              id: 'ord-vip',
              user_id: 'usr-vip',
              order_number: 'RHV-VIP1',
              subtotal: 1000,
              coupon_discount: 0,
            },
            error: null,
          }),
        }),
      };

      const ledgerSelect = {
        eq: jest.fn().mockReturnThis(),
        ilike: jest.fn().mockReturnValue({
          maybeSingle: jest.fn().mockResolvedValue({ data: null, error: null }),
        }),
      };

      const userSelect = {
        eq: jest.fn().mockReturnValue({
          maybeSingle: jest.fn().mockResolvedValue({
            data: {
              id: 'usr-vip',
              is_vip: true,
              vip_expires_at: new Date(Date.now() + 864000000).toISOString(),
            },
            error: null,
          }),
        }),
      };

      const ledgerInsert = jest.fn().mockResolvedValue({ error: null });

      mockSupabase.from.mockImplementation((table: string) => {
        if (table === 'orders')
          return { select: jest.fn().mockReturnValue(orderSelect) };
        if (table === 'reward_coin_ledger') {
          return {
            select: jest.fn().mockReturnValue(ledgerSelect),
            insert: ledgerInsert,
          };
        }
        if (table === 'users')
          return { select: jest.fn().mockReturnValue(userSelect) };
        return {};
      });

      // ₹1,000 eligible spend * 0.2 = 200 coins (2X Privé bonus)
      const result = await awardCoinsForDeliveredOrder('ord-vip');
      expect(result.awarded).toBe(true);
      expect(result.isVip).toBe(true);
      expect(result.coins).toBe(200);
      expect(ledgerInsert).toHaveBeenCalledWith(
        expect.objectContaining({
          user_id: 'usr-vip',
          amount: 200,
          type: 'earned',
          description: expect.stringContaining('2X Reward Coins (Ruhvi Privé)'),
        })
      );
    });

    it('preserves decimal coins and deducts coupon discount from eligible spend', async () => {
      expect(calculateEarnedCoins(1500, false)).toBe(150);
      expect(calculateEarnedCoins(1500, true)).toBe(300);
      expect(calculateEarnedCoins(1562, false)).toBe(156.2);
      expect(calculateEarnedCoins(1562, true)).toBe(312.4);

      const orderSelect = {
        eq: jest.fn().mockReturnValue({
          maybeSingle: jest.fn().mockResolvedValue({
            data: {
              id: 'ord-dec',
              user_id: 'usr-exp',
              order_number: 'RHV-DEC1',
              subtotal: 1762,
              coupon_discount: 200,
            },
            error: null,
          }),
        }),
      };

      const ledgerSelect = {
        eq: jest.fn().mockReturnThis(),
        ilike: jest.fn().mockReturnValue({
          maybeSingle: jest.fn().mockResolvedValue({ data: null, error: null }),
        }),
      };

      // Expired VIP falls back to Standard 1% rate
      const userSelect = {
        eq: jest.fn().mockReturnValue({
          maybeSingle: jest.fn().mockResolvedValue({
            data: {
              id: 'usr-exp',
              is_vip: true,
              vip_expires_at: new Date(Date.now() - 86400000).toISOString(),
            },
            error: null,
          }),
        }),
      };

      const ledgerInsert = jest.fn().mockResolvedValue({ error: null });

      mockSupabase.from.mockImplementation((table: string) => {
        if (table === 'orders')
          return { select: jest.fn().mockReturnValue(orderSelect) };
        if (table === 'reward_coin_ledger') {
          return {
            select: jest.fn().mockReturnValue(ledgerSelect),
            insert: ledgerInsert,
          };
        }
        if (table === 'users')
          return { select: jest.fn().mockReturnValue(userSelect) };
        return {};
      });

      // (1762 - 200) = 1562 -> 156.2 coins at Standard 1%
      const result = await awardCoinsForDeliveredOrder('ord-dec');
      expect(result.awarded).toBe(true);
      expect(result.isVip).toBe(false);
      expect(result.coins).toBe(156.2);
      expect(ledgerInsert).toHaveBeenCalledWith(
        expect.objectContaining({
          user_id: 'usr-exp',
          amount: 156.2,
          type: 'earned',
        })
      );
    });
  });

  describe('clawbackCoinsForCancelledOrReturnedOrder', () => {
    it('returns false when no previous coins were earned for the order', async () => {
      const orderSelect = {
        eq: jest.fn().mockReturnValue({
          maybeSingle: jest.fn().mockResolvedValue({
            data: { id: 'ord-1', user_id: 'usr-1', order_number: 'RHV-1001' },
            error: null,
          }),
        }),
      };

      const ledgerSelect = {
        eq: jest.fn().mockReturnThis(),
        ilike: jest.fn().mockResolvedValue({ data: [], error: null }),
      };

      mockSupabase.from.mockImplementation((table: string) => {
        if (table === 'orders')
          return { select: jest.fn().mockReturnValue(orderSelect) };
        if (table === 'reward_coin_ledger')
          return { select: jest.fn().mockReturnValue(ledgerSelect) };
        return {};
      });

      const result = await clawbackCoinsForCancelledOrReturnedOrder(
        'ord-1',
        'cancelled'
      );
      expect(result.reversed).toBe(false);
      expect(result.coins).toBe(0);
    });

    it('successfully reverses granted coins on return', async () => {
      const orderSelect = {
        eq: jest.fn().mockReturnValue({
          maybeSingle: jest.fn().mockResolvedValue({
            data: { id: 'ord-1', user_id: 'usr-1', order_number: 'RHV-1001' },
            error: null,
          }),
        }),
      };

      // 1. Previously granted coins
      const grantsSelect = {
        eq: jest.fn().mockReturnThis(),
        ilike: jest.fn().mockResolvedValue({
          data: [{ id: 'grant-1', amount: 5000 }],
          error: null,
        }),
      };

      // 2. Existing reversal check
      const reversalCheckSelect = {
        eq: jest.fn().mockReturnThis(),
        ilike: jest.fn().mockReturnValue({
          maybeSingle: jest.fn().mockResolvedValue({ data: null, error: null }),
        }),
      };

      const ledgerInsert = jest.fn().mockResolvedValue({ error: null });

      let ledgerCallCount = 0;
      mockSupabase.from.mockImplementation((table: string) => {
        if (table === 'orders')
          return { select: jest.fn().mockReturnValue(orderSelect) };
        if (table === 'reward_coin_ledger') {
          ledgerCallCount++;
          if (ledgerCallCount === 1) {
            return { select: jest.fn().mockReturnValue(grantsSelect) };
          }
          if (ledgerCallCount === 2) {
            return { select: jest.fn().mockReturnValue(reversalCheckSelect) };
          }
          return { insert: ledgerInsert };
        }
        return {};
      });

      const result = await clawbackCoinsForCancelledOrReturnedOrder(
        'ord-1',
        'returned'
      );
      expect(result.reversed).toBe(true);
      expect(result.coins).toBe(5000);
      expect(ledgerInsert).toHaveBeenCalledWith(
        expect.objectContaining({
          user_id: 'usr-1',
          amount: 5000,
          type: 'redeemed',
          description: expect.stringContaining(
            'Reward Coins Clawback Reversal'
          ),
        })
      );
    });
  });

  describe('7-day post-delivery hold & redemption integrity', () => {
    it('holds coins when delivered_at is within 7 days', async () => {
      const recentDelivery = new Date(
        Date.now() - 2 * 24 * 60 * 60 * 1000
      ).toISOString();
      const orderSelect = {
        eq: jest.fn().mockReturnValue({
          maybeSingle: jest.fn().mockResolvedValue({
            data: {
              id: 'ord-recent',
              user_id: 'usr-1',
              order_number: 'RHV-REC1',
              subtotal: 1000,
              coupon_discount: 0,
              status: 'delivered',
              delivered_at: recentDelivery,
            },
            error: null,
          }),
        }),
      };

      mockSupabase.from.mockImplementation((table: string) => {
        if (table === 'orders')
          return { select: jest.fn().mockReturnValue(orderSelect) };
        return {};
      });

      const result = await awardCoinsForDeliveredOrder('ord-recent');
      expect(result.awarded).toBe(false);
      expect(result.coins).toBe(0);
    });

    it('rejects coin redemption below ₹250 eligible product subtotal', async () => {
      await expect(
        assertCoinRedemptionEligibility('usr-1', 10, 249)
      ).rejects.toThrow(CoinRedemptionError);
    });

    it('rejects coin redemption when user has insufficient balance', async () => {
      mockSupabase.from.mockReturnValue({
        select: jest.fn().mockReturnValue({
          eq: jest.fn().mockReturnValue({
            maybeSingle: jest.fn().mockResolvedValue({
              data: { reward_coins: 50 }, // ₹5 max
              error: null,
            }),
          }),
        }),
      });

      await expect(
        assertCoinRedemptionEligibility('usr-1', 20, 500)
      ).rejects.toThrow('Insufficient Reward Coins balance');
    });

    it('debits exact coin count (10x rupee discount) idempotently', async () => {
      const existingCheck = {
        eq: jest.fn().mockReturnThis(),
        maybeSingle: jest.fn().mockResolvedValue({ data: null, error: null }),
      };
      const userCheck = {
        eq: jest.fn().mockReturnValue({
          maybeSingle: jest.fn().mockResolvedValue({
            data: { reward_coins: 200 },
            error: null,
          }),
        }),
      };
      const ledgerInsert = jest.fn().mockResolvedValue({ error: null });

      let callCount = 0;
      mockSupabase.from.mockImplementation((table: string) => {
        if (table === 'reward_coin_ledger') {
          callCount++;
          if (callCount === 1) {
            return { select: jest.fn().mockReturnValue(existingCheck) };
          }
          return { insert: ledgerInsert };
        }
        if (table === 'users') {
          return { select: jest.fn().mockReturnValue(userCheck) };
        }
        return {};
      });

      const res = await redeemCoinsForOrder('usr-1', 15.6, 'ord-1', 'RHV-1001');
      expect(res).toEqual({ debited: true, coinsDebited: 156 });
      expect(ledgerInsert).toHaveBeenCalledWith(
        expect.objectContaining({
          user_id: 'usr-1',
          order_id: 'ord-1',
          amount: 156,
          type: 'redeemed',
        })
      );
    });

    it('refunds previously redeemed coins on order cancellation without mixing with earned clawback', async () => {
      const orderSelect = {
        eq: jest.fn().mockReturnValue({
          maybeSingle: jest.fn().mockResolvedValue({
            data: { id: 'ord-ref', user_id: 'usr-1', order_number: 'RHV-REF1' },
            error: null,
          }),
        }),
      };

      const debitsSelect = {
        eq: jest.fn().mockReturnValue({
          eq: jest.fn().mockResolvedValue({
            data: [{ id: 'deb-1', amount: 156 }],
            error: null,
          }),
        }),
      };

      const existingRefundSelect = {
        eq: jest.fn().mockReturnThis(),
        ilike: jest.fn().mockReturnValue({
          maybeSingle: jest.fn().mockResolvedValue({ data: null, error: null }),
        }),
      };

      const ledgerInsert = jest.fn().mockResolvedValue({ error: null });

      let callCount = 0;
      mockSupabase.from.mockImplementation((table: string) => {
        if (table === 'orders') {
          return { select: jest.fn().mockReturnValue(orderSelect) };
        }
        if (table === 'reward_coin_ledger') {
          callCount++;
          if (callCount === 1) {
            return { select: jest.fn().mockReturnValue(debitsSelect) };
          }
          if (callCount === 2) {
            return { select: jest.fn().mockReturnValue(existingRefundSelect) };
          }
          return { insert: ledgerInsert };
        }
        return {};
      });

      const res = await refundRedeemedCoinsForCancelledOrReturnedOrder(
        'ord-ref',
        'cancelled'
      );
      expect(res).toEqual({ refunded: true, coins: 156 });
      expect(ledgerInsert).toHaveBeenCalledWith(
        expect.objectContaining({
          user_id: 'usr-1',
          order_id: 'ord-ref',
          amount: 156,
          type: 'earned',
          description: expect.stringContaining(
            'Spent Coins Refund for Order #RHV-REF1'
          ),
        })
      );
    });
  });
});
