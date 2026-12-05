import {
  calculateCanonicalOrderPricing,
  FREE_SHIPPING_THRESHOLD,
  STANDARD_COD_FEE,
  STANDARD_SHIPPING_FEE,
  VIP_MEMBERSHIP_FEE,
} from '../pricing';

describe('Canonical Order Pricing Engine', () => {
  describe('Free shipping threshold (>= ₹1,000)', () => {
    it('charges ₹49 shipping at ₹999.99 for non-VIP', () => {
      const res = calculateCanonicalOrderPricing({
        subtotal: 999.99,
        itemCount: 1,
        paymentMethod: 'phonepe',
        isActiveVip: false,
        includeVipMembership: false,
      });
      expect(FREE_SHIPPING_THRESHOLD).toBe(1000);
      expect(res.shippingCharge).toBe(STANDARD_SHIPPING_FEE);
      expect(res.total).toBe(1048.99);
    });

    it('waives shipping at exactly ₹1,000.00', () => {
      const res = calculateCanonicalOrderPricing({
        subtotal: 1000,
        itemCount: 1,
        paymentMethod: 'phonepe',
        isActiveVip: false,
        includeVipMembership: false,
      });
      expect(res.shippingCharge).toBe(0);
      expect(res.total).toBe(1000);
    });

    it('waives shipping at ₹1,000.01', () => {
      const res = calculateCanonicalOrderPricing({
        subtotal: 1000.01,
        itemCount: 1,
        paymentMethod: 'phonepe',
        isActiveVip: false,
        includeVipMembership: false,
      });
      expect(res.shippingCharge).toBe(0);
      expect(res.total).toBe(1000.01);
    });
  });

  describe('VIP Membership + COD rules', () => {
    it('forces online upfront payment of ₹500 VIP fee when combined with COD <= ₹2,000', () => {
      const res = calculateCanonicalOrderPricing({
        subtotal: 1000,
        itemCount: 1,
        paymentMethod: 'cod',
        isActiveVip: false,
        includeVipMembership: true,
      });
      expect(res.vipMembershipFee).toBe(VIP_MEMBERSHIP_FEE);
      expect(res.shippingCharge).toBe(0);
      expect(res.codCharge).toBe(STANDARD_COD_FEE);
      expect(res.total).toBe(1549);
      expect(res.isPartialCod).toBe(true);
      expect(res.prepaidAmount).toBe(500);
      expect(res.codBalance).toBe(1049);
    });

    it('collects ₹500 VIP fee + 10% of physical balance online when COD > ₹2,000', () => {
      const res = calculateCanonicalOrderPricing({
        subtotal: 2500,
        itemCount: 2,
        paymentMethod: 'cod',
        isActiveVip: false,
        includeVipMembership: true,
      });
      // total = 2500 + 49 (COD) + 500 (VIP) = 3049
      // physicalPortion = 2549 -> 10% = 254.9 -> prepaid = 754.9, codBalance = 2294.1
      expect(res.total).toBe(3049);
      expect(res.isPartialCod).toBe(true);
      expect(res.prepaidAmount).toBe(754.9);
      expect(res.codBalance).toBe(2294.1);
    });

    it('waives shipping and COD fees for already active VIP without charging ₹500 again', () => {
      const res = calculateCanonicalOrderPricing({
        subtotal: 800,
        itemCount: 1,
        paymentMethod: 'cod',
        isActiveVip: true,
        includeVipMembership: true,
      });
      expect(res.vipMembershipFee).toBe(0);
      expect(res.shippingCharge).toBe(0);
      expect(res.codCharge).toBe(0);
      expect(res.total).toBe(800);
      expect(res.isPartialCod).toBe(false);
      expect(res.prepaidAmount).toBe(0);
      expect(res.codBalance).toBe(800);
    });
  });

  describe('Coupons, Coins & Wallet clamping', () => {
    it('caps coins discount to subtotalAfterCoupon so coins cannot pay for shipping/COD/VIP', () => {
      const res = calculateCanonicalOrderPricing({
        subtotal: 500,
        itemCount: 1,
        paymentMethod: 'cod',
        isActiveVip: false,
        includeVipMembership: false,
        couponDiscount: 200,
        coinsDiscount: 400, // exceeds 300 subtotalAfterCoupon
      });
      expect(res.subtotalAfterCoupon).toBe(300);
      expect(res.coinsDiscount).toBe(300);
      // Remaining shipping (49) + COD (49) = 98
      expect(res.total).toBe(98);
    });
  });
});
