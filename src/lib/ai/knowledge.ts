/**
 * AI Knowledge Layer
 *
 * Provides the chatbot with Ruhvi business knowledge from two sources:
 * 1. LIVE DATA — Products, categories, stock, prices from the database
 * 2. STATIC KNOWLEDGE — Shipping, returns, warranty, payments, FAQs, care
 *
 * This layer is injected into chatbot prompts so the AI can answer
 * customer questions accurately using real, current information
 * rather than relying on a massive hardcoded system prompt.
 */

import { createServerClient } from '@supabase/ssr';

// ── Static Business Knowledge ──────────────────────────────────────────────

export const RUHVI_BUSINESS_KNOWLEDGE = {
  brand: {
    name: 'Ruhvi',
    tagline: 'Fine Jewellery',
    website: 'https://ruhvi.in',
    description:
      'Ruhvi is an exquisite fine jewellery brand offering premium gold-plated pieces crafted with care and tradition.',
  },

  materials: {
    base: 'Nickel-free brass base',
    plating: 'Premium 22K gold-plated',
    coating: 'Anti-tarnish e-coating for lasting shine',
    colorGuarantee: '6-month anti-tarnish color guarantee on all pieces',
    hallmarking:
      'BIS hallmarking applies strictly to solid gold. Our gold-plated jewellery (18K/24K gold vermeil over 925 sterling silver and brass) is crafted with protective e-coating; hallmarking is legally not applicable for plated jewellery.',
  },

  shipping: {
    carrier: 'Blue Dart / Shiprocket Logistics Network',
    deliveryTime:
      '2-5 business days across India (Dispatched within 1-2 business days)',
    insurance:
      'Orders are dispatched with real-time AWB tracking updates via Email and WhatsApp.',
    tracking:
      'Live AWB tracking link sent via Email and WhatsApp immediately upon dispatch',
    freeShippingThreshold:
      'Free standard shipping on orders ₹1,000 and above (Orders below ₹1,000 have flat ₹49 shipping). 100% Free Express Shipping on EVERY order for Ruhvi Privé VIP members.',
    codFee:
      'Standard COD orders have a ₹49 convenience charge. (Completely waived for Ruhvi Privé VIP members).',
    packaging:
      'Eco-luxury gift-ready packaging with branded velvet pouch, protective box, and authenticity/care card.',
  },

  returns: {
    window: '7 days from delivery date',
    condition:
      'Piece must be unworn, in original condition, and in original packaging with all certificates and pouches.',
    securityTag:
      'CRITICAL: Every item is fitted with a tamper-evident security tag. If the security tag is cut, removed, broken, or tampered with, return is STRICTLY NOT APPLICABLE.',
    process:
      '1. Go to My Account > Orders and click "Request Return", or ask Gia to raise a support ticket. 2. Reverse pickup arranged within 2-3 business days. 3. Quality inspection at warehouse. 4. Refund processed.',
    refundTimeline:
      '5-7 business days to original payment method, or instant credit to Ruhvi Wallet.',
    refundMethods:
      'Original payment method, bank account (NEFT/UPI for COD orders), or Ruhvi Wallet balance.',
    nonReturnable:
      'Nose pins, nose rings (hygiene reasons), custom engraved or personalized jewellery, and clearance items explicitly marked as final sale.',
  },

  cancellation: {
    window:
      'Allowed anytime before the order is shipped (while status is Pending or Confirmed).',
    afterShipment:
      'Once marked as Shipped and handed to courier, cancellation is not possible; customer must receive the parcel and initiate a 7-day return.',
    refund:
      'Full refund including shipping and partial-COD advance processed within 3-5 business days to original payment method or Ruhvi Wallet.',
  },

  warranty: {
    coverage:
      '6-Month Comprehensive Warranty (all warranties provided by Ruhvi are strictly valid for 6 months from delivery date, covering both manufacturing defects and the anti-tarnish color guarantee).',
    includes:
      'Defective clasps, broken chain links (non-accidental), loose stone prongs, craftsmanship flaws, and plating fading within the 6-month window under normal care.',
    excludes:
      'Physical damage, chemical damage (perfumes, chlorine, soaps, lotions), accidental breakage, and natural wear and tear beyond guarantee.',
    claimProcess:
      'Contact support@ruhvi.in or chat with Gia with your order number and clear photos of the defect.',
  },

  payments: {
    methods: [
      'UPI (PhonePe, Google Pay, Paytm, BHIM)',
      '10% Partial-COD (Pay 10% advance online, remaining 90% in cash upon delivery)',
      'Standard Cash on Delivery (COD)',
      'Credit & Debit Cards (Visa, MasterCard, RuPay)',
      'Net Banking (All major Indian banks)',
      'Ruhvi Wallet Balance',
    ],
    partialCod:
      '10% Partial-COD allows customers to pay 10% advance online via UPI/Card and the remaining 90% in cash to the courier. The 10% advance is 100% refundable if cancelled prior to dispatch.',
    codCharges:
      '₹49 COD fee on standard orders (waived for Ruhvi Privé VIP members).',
    walletInfo:
      'Ruhvi Wallet balance can be used directly for purchases or instant refunds. Includes promotional cashback and referral rewards.',
    securePayment:
      'All payments are processed through RBI-authorized, 256-bit SSL encrypted PhonePe and Paytm gateways.',
  },

  rewardProgram: {
    name: 'Ruhvi Rewards',
    howItWorks:
      'Earn reward coins on every purchase. Coins can be redeemed on future orders.',
    referralProgram:
      'Refer friends to earn additional wallet credits when they make their first purchase.',
  },

  vipMembership: {
    brandName: 'RUHVI PRIVÉ (Ruhvi Gold Circle)',
    description:
      'Premier handcrafted luxury VIP membership program offering year-round elevated privileges.',
    pricingAndEntry: {
      optionA:
        'Option A (Loyalty Redemption): 1,500 Reward Coins (earned via cumulative store purchases).',
      optionB:
        'Option B (Direct Buy-In): ₹500 one-time fee via UPI, Cards, Netbanking, or Ruhvi Wallet balance with instant activation.',
      checkoutUpsell:
        'Checkout Inline Upsell: Shoppers with subtotal < ₹1,000 can add Privé for ₹500 at checkout, immediately eliminating shipping fees and unlocking 1-year privileges.',
      validity: 'Exactly 365 days from activation timestamp.',
      nonRefundable:
        'Strictly non-refundable and non-cancellable once activated.',
      noCashbackOnFee:
        'No wallet cashback or coin rewards are granted on the ₹500 membership fee itself.',
    },
    activeBenefits: [
      '100% Free Express Shipping on EVERY order regardless of basket size (Standard non-VIP threshold is ₹1,000+).',
      'Zero Cash on Delivery (COD) Convenience Fee (standard ₹49 fee completely waived).',
      '2X Accelerated Reward Coins: Earn 2% in Reward Coins on eligible physical jewellery spend (standard rate is 1%; 10 Coins = ₹1).',
      'Annual Birthday Perk: ₹500 Wallet Credit or signature surprise piece during their birthday month.',
      '24-Hour Early Access to new collection drops & festive drops.',
      'Exclusive Privé Vault Access: Early & private access to limited-edition member-only handcrafted pieces.',
      'Signature Luxury Packaging: Black velvet pouch, gold wax seal, and personalized founder note in unboxing.',
      'Digital VIP Identity: Gold Crown & Privé badge across header, drawer, and account dashboard with live days countdown.',
      'Post-Purchase Priority Care Seal: Dedicated priority dispatch badge on order success and WhatsApp updates.',
    ],
    explicitExclusions: [
      'No extended anti-tarnish guarantee (standard 6-month color guarantee applies to all pieces equally).',
      'No extended return window (standard 7-day return policy remains unchanged).',
      'No dedicated 1-on-1 personal human WhatsApp concierge (standard automated AI + support ticketing applies).',
      'No anniversary perks (omitted to streamline operations; only annual birthday perk is active).',
    ],
    safeguards: [
      'Date of Birth (DOB) Lock: DOB is locked upon submission; 30-day anti-fraud buffer before birthday month to prevent same-day exploit.',
      '2X Coins Clawback: In case of order returns or cancellations, any pending rewards are forfeited and any previously credited bonus coins earned from that order are automatically reversed in the ledger.',
      '30-Day Expiry Notification: Automated renewal alerts 30 days prior to expiry via email and amber dashboard prompt.',
    ],
  },

  jewelleryCare: [
    'Store pieces individually in the provided pouch or a soft cloth to prevent scratching.',
    'Avoid contact with water, perfumes, lotions, and chemicals.',
    'Remove jewellery before sleeping, bathing, swimming, or exercising.',
    'Clean gently with a soft, dry cloth after wearing.',
    'Keep away from direct sunlight and extreme temperatures.',
    'The anti-tarnish e-coating protects your piece, but following these tips extends its life significantly.',
  ],

  support: {
    channels: [
      'AI Chat (Gia, the Golden Concierge)',
      'WhatsApp',
      'Email: support@ruhvi.in',
    ],
    ticketSystem:
      'Support tickets are automatically created for issues that need human attention.',
    responseTime: 'We aim to respond within 24 hours on business days.',
  },

  faq: [
    {
      q: 'Are your pieces real gold?',
      a: 'Our pieces are premium 22K gold-plated on a nickel-free brass base with anti-tarnish e-coating. They are not solid gold but offer the same beautiful appearance with a 6-month color guarantee.',
    },
    {
      q: 'Do you offer BIS hallmarking?',
      a: 'BIS hallmarking applies only to solid gold jewellery. Since our pieces are gold-plated, they do not carry BIS hallmarks, which is the industry standard for plated jewellery.',
    },
    {
      q: 'How long will my jewellery last?',
      a: 'With proper care, our pieces last for years. The anti-tarnish e-coating provides extra protection. All our jewellery is backed by our official 6-month comprehensive warranty covering both manufacturing defects and anti-tarnish color guarantee.',
    },
    {
      q: 'Can I return or exchange a piece?',
      a: 'Yes! We offer a 7-day return window from delivery. The piece must be unworn and in original packaging. Contact our support for easy returns.',
    },
    {
      q: 'How do I track my order?',
      a: 'Once dispatched, you will receive a tracking number via email. You can also check order status in your account or ask Gia here.',
    },
    {
      q: 'What payment methods do you accept?',
      a: 'We accept UPI, credit/debit cards, net banking, Cash on Delivery, and Ruhvi Wallet balance.',
    },
    {
      q: 'How do I use my Ruhvi Wallet?',
      a: 'Your wallet balance is automatically available at checkout. You can combine wallet balance with other payment methods.',
    },
    {
      q: 'Do you ship internationally?',
      a: 'Currently we ship within India only. International shipping is coming soon.',
    },
  ],

  accountsAndBilling: {
    portalUrl: 'https://accounts.ruhvi.in',
    description:
      'Official Ruhvi GST Billing, Finance, Workshop & Accounts Portal on accounts.ruhvi.in with staff 2FA authentication.',
    gstDetails: {
      gstin: '19AABCR1234F1Z5',
      pan: 'AABCR1234F',
      state: 'West Bengal',
      stateCode: '19',
      defaultJewelryHsn: '7113',
      defaultGstRate:
        '3% (Intra-state: CGST 1.5% + SGST 1.5%; Inter-state: IGST 3%)',
    },
    documentTypes: [
      'Tax Invoice (Rule 46 CGST Act - Official jewellery bill with gross weight, net weight, purity, making charges, and BIS Hallmark details)',
      'Bill of Supply (Section 31(3)(c) - No GST charged, for composition scheme and exempt items)',
      'Proforma Invoice (Pre-dispatch quotation and payment request)',
      'Delivery Challan (Rule 55 - For job work to Karigars and exhibition transfers)',
      'Credit Note (Section 34 - For customer returns and price revisions)',
      'Bespoke Quotation & Price Estimate (Custom bridal jewellery estimates with 3-30 day gold rate lock periods and 1-click invoice conversion)',
    ],
    features: [
      'Direct PDF Generation: High-resolution branded A4 PDF downloads built with jsPDF (no browser print dialog required)',
      'Multi-Currency Export Billing: Supports 22 global currencies (USD, AED, GBP, EUR, SGD, CAD, etc.) with live currency symbols',
      'Instant UPI QR Code: On-invoice dynamic UPI QR code generated with Ruhvi bank account payload for fast PhonePe/GPay checkout',
      'GSTR-1 & GSTR-3B: Automated JSON exports for direct upload to the official GST Portal',
      'GSTR-2B Reconciliation: Automatic ITC matching between vendor bullion purchases (MMTC-PAMP, Kundan) and claimed tax credits',
      'NIC E-Way Bill: Direct JSON generation compliant with ewaybill.nic.in for high-value interstate jewellery transport',
      'AI Bill OCR Scanner: Extracts vendor name, date, weight, and tax amount from photos of paper bullion receipts',
      'Jewellery Manufacturing BOM: Bill of Materials calculator tracking Karigar casting/melting loss (1.5%-3.0% tolerance), making charges, stone setting, and workshop job cards',
      'Recurring Gold Schemes: Swarna Nidhi 11-month installment plan management, vault retainers, and automated monthly billing runs',
      'Payment Receipt Vouchers: Rule 52 receipts with 1-click WhatsApp customer dispatch',
      'Income & Advance Tax Estimator: Section 44AD presumptive taxation (6% digital, 8% cash) and quarterly installment calendar',
      'CA Backup & Export Center: Full JSON ledger snapshot and Tally/Excel-ready CSV export bundles',
    ],
  },
};

// ── Live Data Retrieval ────────────────────────────────────────────────────

/**
 * Create a Supabase admin client for knowledge queries.
 */
function createAdminClient(cookieStore?: any) {
  return createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL ||
      'https://igrkrkxdantrolbldapj.supabase.co',
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    {
      cookies: {
        getAll() {
          return cookieStore?.getAll() || [];
        },
        setAll() {},
      },
    }
  );
}

/**
 * Fetch product categories for the chatbot knowledge context.
 */
export async function getCategories(supabaseAdmin?: any): Promise<string> {
  const db = supabaseAdmin || createAdminClient();

  const { data, error } = await db
    .from('categories')
    .select('name, slug')
    .order('name');

  if (error || !data || data.length === 0) {
    return 'Categories: Information currently unavailable.';
  }

  return `PRODUCT CATEGORIES:\n${data.map((c: any) => `- ${c.name}`).join('\n')}`;
}

/**
 * Search products by name/keyword for chatbot queries.
 * Returns a summary suitable for the AI prompt context.
 */
export async function searchProducts(
  query: string,
  supabaseAdmin?: any,
  limit: number = 5
): Promise<string> {
  const db = supabaseAdmin || createAdminClient();

  const { data, error } = await db
    .from('products')
    .select('name, slug, price, stock, gold_purity, description')
    .or(`name.ilike.%${query}%,description.ilike.%${query}%`)
    .order('created_at', { ascending: false })
    .limit(limit);

  if (error || !data || data.length === 0) {
    return `No products found matching "${query}".`;
  }

  return `MATCHING PRODUCTS:\n${data
    .map(
      (p: any) =>
        `- ${p.name} | ₹${p.price} | ${p.stock > 0 ? `In Stock (${p.stock} available)` : 'Out of Stock'} | ${p.gold_purity || '22K'} Gold Plated | View: /products/${p.slug}`
    )
    .join('\n')}`;
}

/**
 * Get featured/popular products for general chatbot queries.
 */
export async function getFeaturedProducts(
  supabaseAdmin?: any,
  limit: number = 6
): Promise<string> {
  const db = supabaseAdmin || createAdminClient();

  const { data, error } = await db
    .from('products')
    .select('name, slug, price, stock, gold_purity')
    .gt('stock', 0)
    .order('created_at', { ascending: false })
    .limit(limit);

  if (error || !data || data.length === 0) {
    return 'Featured products: Information currently unavailable.';
  }

  return `FEATURED PIECES (in stock):\n${data
    .map(
      (p: any) =>
        `- ${p.name} | ₹${p.price} | ${p.gold_purity || '22K'} Gold Plated | View: /products/${p.slug}`
    )
    .join('\n')}`;
}

/**
 * Get product details by slug or name.
 */
export async function getProductDetails(
  identifier: string,
  supabaseAdmin?: any
): Promise<string> {
  const db = supabaseAdmin || createAdminClient();

  const { data, error } = await db
    .from('products')
    .select('name, slug, price, stock, gold_purity, description, images')
    .or(`slug.eq.${identifier},name.ilike.%${identifier}%`)
    .limit(1)
    .maybeSingle();

  if (error || !data) {
    return `Product "${identifier}" not found.`;
  }

  return `PRODUCT DETAILS:
- Name: ${data.name}
- Price: ₹${data.price}
- Availability: ${data.stock > 0 ? `In Stock (${data.stock} available)` : 'Out of Stock'}
- Material: ${data.gold_purity || '22K'} Gold Plated on Nickel-Free Brass
- Description: ${data.description ? data.description.slice(0, 300) : 'Premium fine jewellery piece'}
- View: /products/${data.slug}`;
}

/**
 * Get active coupons/offers for customer queries.
 */
export async function getActiveCoupons(supabaseAdmin?: any): Promise<string> {
  const db = supabaseAdmin || createAdminClient();

  const { data, error } = await db
    .from('coupons')
    .select(
      'code, discount_type, discount_value, min_order_amount, description, is_public'
    )
    .eq('is_active', true)
    .eq('is_public', true)
    .gte('expiry_date', new Date().toISOString())
    .order('created_at', { ascending: false })
    .limit(5);

  if (error || !data || data.length === 0) {
    return 'No active public offers at the moment. Check back soon!';
  }

  return `ACTIVE OFFERS & COUPONS:\n${data
    .map(
      (c: any) =>
        `- Code: ${c.code} | ${c.discount_type === 'percentage' ? `${c.discount_value}% off` : `₹${c.discount_value} off`}${c.min_order_amount ? ` (min order ₹${c.min_order_amount})` : ''} | ${c.description || ''}`
    )
    .join('\n')}`;
}

/**
 * Query live database metrics for Ruhvi Privé VIP Membership.
 */
export async function getLivePriveMetrics(
  supabaseAdmin?: any
): Promise<string> {
  const db = supabaseAdmin || createAdminClient();
  const nowIso = new Date().toISOString();
  const thirtyDaysAgoIso = new Date(
    Date.now() - 30 * 24 * 60 * 60 * 1000
  ).toISOString();
  const thirtyDaysAheadIso = new Date(
    Date.now() + 30 * 24 * 60 * 60 * 1000
  ).toISOString();

  try {
    const [activeRes, recentRes, expiringRes, vipOrdersRes] = await Promise.all(
      [
        db
          .from('users')
          .select('id, vip_source', { count: 'exact' })
          .eq('is_vip', true)
          .gt('vip_expires_at', nowIso),
        db
          .from('users')
          .select('id', { count: 'exact', head: true })
          .eq('is_vip', true)
          .gte('vip_joined_at', thirtyDaysAgoIso),
        db
          .from('users')
          .select('id', { count: 'exact', head: true })
          .eq('is_vip', true)
          .gt('vip_expires_at', nowIso)
          .lte('vip_expires_at', thirtyDaysAheadIso),
        db
          .from('orders')
          .select('id', { count: 'exact', head: true })
          .eq('is_vip', true),
      ]
    );

    const activeCount =
      activeRes.count ?? (activeRes.data ? activeRes.data.length : 0);
    const recentCount = recentRes.count ?? 0;
    const expiringCount = expiringRes.count ?? 0;
    const vipOrdersCount = vipOrdersRes.count ?? 0;

    // Breakdown by source
    const sourceMap: Record<string, number> = {};
    if (activeRes.data && Array.isArray(activeRes.data)) {
      activeRes.data.forEach((u: any) => {
        const src = u.vip_source || 'direct';
        sourceMap[src] = (sourceMap[src] || 0) + 1;
      });
    }

    const sourceBreakdownStr =
      Object.entries(sourceMap)
        .map(([src, count]) => `${src}: ${count}`)
        .join(', ') || 'None recorded';

    return `LIVE DATABASE VIP PRIVÉ METRICS:
- Total Active VIP Members: ${activeCount}
- New VIP Members (Last 30 Days): ${recentCount}
- Members Expiring in Next 30 Days: ${expiringCount}
- Total Orders Placed with VIP Status: ${vipOrdersCount}
- Acquisition Source Breakdown: ${sourceBreakdownStr}`;
  } catch (err: any) {
    console.error('Error fetching live Privé metrics:', err);
    return 'LIVE DATABASE VIP PRIVÉ METRICS: Live metrics query temporarily unavailable.';
  }
}

/**
 * Build the complete knowledge context for a chatbot prompt.
 * Intelligently selects which knowledge to include based on the user's query.
 */
export async function buildKnowledgeContext(
  userMessage: string,
  supabaseAdmin?: any
): Promise<string> {
  const msg = userMessage.toLowerCase();
  const db = supabaseAdmin || createAdminClient();

  const knowledgeParts: string[] = [];

  // Always include static business knowledge summary
  const bk = RUHVI_BUSINESS_KNOWLEDGE;
  knowledgeParts.push(`RUHVI BUSINESS INFORMATION:
- Brand: ${bk.brand.name} — ${bk.brand.tagline}
- Materials: ${bk.materials.plating} on ${bk.materials.base}, ${bk.materials.coating}, ${bk.materials.colorGuarantee}
- Hallmarking: ${bk.materials.hallmarking}`);

  // Include shipping info if relevant
  if (
    msg.includes('ship') ||
    msg.includes('deliver') ||
    msg.includes('track') ||
    msg.includes('dispatch') ||
    msg.includes('when will') ||
    msg.includes('how long')
  ) {
    knowledgeParts.push(`SHIPPING:
- Carrier: ${bk.shipping.carrier}
- Delivery Time: ${bk.shipping.deliveryTime}
- Insurance: ${bk.shipping.insurance}
- Tracking: ${bk.shipping.tracking}
- Threshold: ${bk.shipping.freeShippingThreshold}
- COD Fee: ${bk.shipping.codFee}
- Packaging: ${bk.shipping.packaging}`);
  }

  // Include return/refund/cancellation info if relevant
  if (
    msg.includes('return') ||
    msg.includes('refund') ||
    msg.includes('exchange') ||
    msg.includes('money back') ||
    msg.includes('cancel')
  ) {
    knowledgeParts.push(`RETURNS & REFUNDS:
- Window: ${bk.returns.window}
- Security Tag Rule: ${bk.returns.securityTag}
- Condition: ${bk.returns.condition}
- Process: ${bk.returns.process}
- Refund Timeline: ${bk.returns.refundTimeline}
- Refund Methods: ${bk.returns.refundMethods}
- Non-Returnable Items: ${bk.returns.nonReturnable}

CANCELLATION:
- Window: ${bk.cancellation.window}
- Post-Dispatch: ${bk.cancellation.afterShipment}
- Refund: ${bk.cancellation.refund}`);
  }

  // Include warranty info if relevant
  if (
    msg.includes('warranty') ||
    msg.includes('defect') ||
    msg.includes('broken') ||
    msg.includes('damaged') ||
    msg.includes('quality') ||
    msg.includes('tarnish') ||
    msg.includes('color')
  ) {
    knowledgeParts.push(`WARRANTY & COLOR GUARANTEE:
- Coverage: ${bk.warranty.coverage}
- Includes: ${bk.warranty.includes}
- Excludes: ${bk.warranty.excludes}
- Claim Process: ${bk.warranty.claimProcess}`);
  }

  // Include payment info if relevant
  if (
    msg.includes('pay') ||
    msg.includes('upi') ||
    msg.includes('cod') ||
    msg.includes('wallet') ||
    msg.includes('card') ||
    msg.includes('net banking') ||
    msg.includes('partial')
  ) {
    knowledgeParts.push(`PAYMENTS & PARTIAL COD:
- Methods: ${bk.payments.methods.join(', ')}
- 10% Partial-COD: ${bk.payments.partialCod}
- Standard COD Fee: ${bk.payments.codCharges}
- Wallet: ${bk.payments.walletInfo}
- Security: ${bk.payments.securePayment}`);
  }

  // Include Ruhvi Privé VIP Membership info & live metrics if relevant
  if (
    msg.includes('prive') ||
    msg.includes('privé') ||
    msg.includes('vip') ||
    msg.includes('gold circle') ||
    msg.includes('membership') ||
    msg.includes('member')
  ) {
    const vm = bk.vipMembership;
    let liveMetrics = '';
    try {
      liveMetrics = await getLivePriveMetrics(db);
    } catch {
      liveMetrics =
        'LIVE DATABASE VIP PRIVÉ METRICS: Live query skipped or unavailable.';
    }

    knowledgeParts.push(`RUHVI PRIVÉ (VIP MEMBERSHIP) KNOWLEDGE & LIVE METRICS:
- Program: ${vm.brandName} (${vm.description})
- Entry Pathways:
  * ${vm.pricingAndEntry.optionA}
  * ${vm.pricingAndEntry.optionB}
  * ${vm.pricingAndEntry.checkoutUpsell}
- Financial & Policy Rules:
  * Validity: ${vm.pricingAndEntry.validity}
  * Non-Refundable: ${vm.pricingAndEntry.nonRefundable}
  * No Cashback on Fee: ${vm.pricingAndEntry.noCashbackOnFee}
- Active VIP Benefits:
${vm.activeBenefits.map((b) => `  * ${b}`).join('\n')}
- Explicit Exclusions (What VIPs DO NOT GET):
${vm.explicitExclusions.map((e) => `  * ${e}`).join('\n')}
- System Safeguards & Anti-Fraud:
${vm.safeguards.map((s) => `  * ${s}`).join('\n')}

${liveMetrics}`);
  }

  // Include jewellery care if relevant
  if (
    msg.includes('care') ||
    msg.includes('clean') ||
    msg.includes('maintain') ||
    msg.includes('tarnish') ||
    msg.includes('store') ||
    msg.includes('last')
  ) {
    knowledgeParts.push(
      `JEWELLERY CARE TIPS:\n${bk.jewelleryCare.map((t) => `- ${t}`).join('\n')}`
    );
  }

  // Include coupon/offer info if relevant
  if (
    msg.includes('coupon') ||
    msg.includes('offer') ||
    msg.includes('discount') ||
    msg.includes('promo') ||
    msg.includes('code') ||
    msg.includes('deal') ||
    msg.includes('sale')
  ) {
    try {
      const coupons = await getActiveCoupons(db);
      knowledgeParts.push(coupons);
    } catch {
      // Silently skip if DB query fails
    }
  }

  // Include product search if the user seems to be asking about products
  if (
    msg.includes('ring') ||
    msg.includes('necklace') ||
    msg.includes('bracelet') ||
    msg.includes('earring') ||
    msg.includes('pendant') ||
    msg.includes('chain') ||
    msg.includes('anklet') ||
    msg.includes('bangle') ||
    msg.includes('product') ||
    msg.includes('piece') ||
    msg.includes('collection') ||
    msg.includes('price') ||
    msg.includes('cost') ||
    msg.includes('how much') ||
    msg.includes('available') ||
    msg.includes('stock') ||
    msg.includes('buy') ||
    msg.includes('recommend') ||
    msg.includes('show me') ||
    msg.includes('suggest')
  ) {
    try {
      // Extract a search term from the message
      const searchTerms = [
        'ring',
        'rings',
        'necklace',
        'necklaces',
        'bracelet',
        'bracelets',
        'earring',
        'earrings',
        'pendant',
        'pendants',
        'chain',
        'chains',
        'anklet',
        'anklets',
        'bangle',
        'bangles',
      ];
      const matchedTerm = searchTerms.find((t) => msg.includes(t));

      if (matchedTerm) {
        const products = await searchProducts(matchedTerm, db);
        knowledgeParts.push(products);
      } else {
        const products = await getFeaturedProducts(db);
        knowledgeParts.push(products);
      }

      const categories = await getCategories(db);
      knowledgeParts.push(categories);
    } catch {
      // Silently skip if DB query fails
    }
  }

  // Include relevant FAQs
  const relevantFaqs = bk.faq.filter((f) => {
    const faqKeywords = f.q.toLowerCase().split(' ');
    return faqKeywords.some((kw) => kw.length > 3 && msg.includes(kw));
  });

  if (relevantFaqs.length > 0) {
    knowledgeParts.push(
      `RELEVANT FAQs:\n${relevantFaqs.map((f) => `Q: ${f.q}\nA: ${f.a}`).join('\n\n')}`
    );
  }

  return knowledgeParts.join('\n\n');
}
