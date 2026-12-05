/**
 * Canonical Checkout & Order Pricing Engine (Single Source of Truth)
 * Used by both storefront checkout preview and authoritative server-side order creation.
 */

export const FREE_SHIPPING_THRESHOLD = 1000;
export const STANDARD_SHIPPING_FEE = 49;
export const STANDARD_COD_FEE = 49;
export const VIP_MEMBERSHIP_FEE = 500;
export const PARTIAL_COD_THRESHOLD = 2000;
export const PARTIAL_COD_DEPOSIT_RATE = 0.1;

export interface CanonicalPricingInput {
  subtotal: number;
  itemCount: number;
  paymentMethod: string;
  isActiveVip: boolean;
  includeVipMembership: boolean;
  couponDiscount?: number;
  coinsDiscount?: number;
  requestedWalletUsed?: number;
}

export interface CanonicalPricingResult {
  subtotal: number;
  couponDiscount: number;
  subtotalAfterCoupon: number;
  coinsDiscount: number;
  shippingCharge: number;
  codCharge: number;
  vipMembershipFee: number;
  preWalletTotal: number;
  walletUsed: number;
  total: number;
  isPartialCod: boolean;
  prepaidAmount: number;
  codBalance: number;
}

function roundCurrency(value: number): number {
  return Math.round((Number(value) || 0) * 100) / 100;
}

export function calculateCanonicalOrderPricing(
  input: CanonicalPricingInput
): CanonicalPricingResult {
  const subtotal = roundCurrency(Math.max(0, Number(input.subtotal) || 0));
  const vipMembershipFee =
    input.includeVipMembership && !input.isActiveVip ? VIP_MEMBERSHIP_FEE : 0;

  const shippingCharge =
    input.isActiveVip ||
    input.includeVipMembership ||
    subtotal >= FREE_SHIPPING_THRESHOLD ||
    input.itemCount === 0
      ? 0
      : STANDARD_SHIPPING_FEE;

  const codCharge =
    input.paymentMethod === 'cod' && !input.isActiveVip ? STANDARD_COD_FEE : 0;

  const couponDiscount = roundCurrency(
    Math.min(subtotal, Math.max(0, Number(input.couponDiscount) || 0))
  );
  const subtotalAfterCoupon = roundCurrency(
    Math.max(0, subtotal - couponDiscount)
  );

  // Coins apply only to main physical products after coupon discount
  const coinsDiscount = roundCurrency(
    Math.min(subtotalAfterCoupon, Math.max(0, Number(input.coinsDiscount) || 0))
  );

  const preWalletTotal = roundCurrency(
    Math.max(0, subtotalAfterCoupon - coinsDiscount) +
      shippingCharge +
      codCharge +
      vipMembershipFee
  );

  const walletUsed = roundCurrency(
    Math.min(
      preWalletTotal,
      Math.max(0, Number(input.requestedWalletUsed) || 0)
    )
  );

  const total = roundCurrency(Math.max(0, preWalletTotal - walletUsed));

  const isCod = input.paymentMethod === 'cod';
  const requiresOnlineVipPayment = isCod && vipMembershipFee > 0;
  const requiresPartialCodDeposit = isCod && total > PARTIAL_COD_THRESHOLD;
  const isPartialCod = requiresOnlineVipPayment || requiresPartialCodDeposit;

  let prepaidAmount = 0;
  let codBalance = 0;

  if (!isCod) {
    prepaidAmount = total;
    codBalance = 0;
  } else if (isPartialCod) {
    if (total > PARTIAL_COD_THRESHOLD) {
      const physicalPortion = Math.max(0, total - vipMembershipFee);
      prepaidAmount = roundCurrency(
        Math.min(
          total,
          vipMembershipFee + physicalPortion * PARTIAL_COD_DEPOSIT_RATE
        )
      );
    } else {
      // Regular COD with VIP membership: VIP membership fee must be paid online upfront
      prepaidAmount = roundCurrency(Math.min(total, vipMembershipFee));
    }
    codBalance = roundCurrency(Math.max(0, total - prepaidAmount));
  } else {
    prepaidAmount = 0;
    codBalance = total;
  }

  return {
    subtotal,
    couponDiscount,
    subtotalAfterCoupon,
    coinsDiscount,
    shippingCharge,
    codCharge,
    vipMembershipFee,
    preWalletTotal,
    walletUsed,
    total,
    isPartialCod,
    prepaidAmount,
    codBalance,
  };
}
