import { Metadata } from 'next';
import React from 'react';

export const metadata: Metadata = {
  title: 'Return & Refund Policy | Ruhvi',
  description:
    "Understand Ruhvi's 7-day return policy and how to initiate a return or exchange.",
  alternates: { canonical: '/return-policy' },
};

export default function ReturnPolicyPage() {
  return (
    <div className="mx-auto max-w-4xl space-y-8 px-4 py-12 sm:px-6 lg:px-8">
      <h1 className="text-center font-serif text-3xl font-bold text-stone-900">
        Return & Refund Policy
      </h1>

      <div className="space-y-6 rounded-2xl border border-gold-200/50 bg-white p-6 text-sm leading-relaxed text-charcoal-900/80 shadow-sm sm:p-10">
        <section className="space-y-3">
          <h2 className="font-serif text-xl font-bold text-charcoal-900">
            1. 7-Day Return Window
          </h2>
          <p>
            We want you to love your Ruhvi jewelry. If you are not entirely
            satisfied, you can request a return within <strong>7 days</strong>{' '}
            of the delivery date. Nothing is credited to Reward Coins or Wallet
            immediately upon delivery — eligible post-delivery Reward Coins and
            referral rewards are held during the 7-day return window and are
            credited only after the 7 days complete with no return or
            cancellation request. If a return request is submitted, the reward
            is placed on hold, and if the return is confirmed, the reward is
            forfeited.
          </p>
        </section>

        <section className="space-y-3">
          <h2 className="font-serif text-xl font-bold text-charcoal-900">
            2. Conditions for Return
          </h2>
          <p>
            To be eligible for a return, the item must meet the following
            strictly enforced criteria:
          </p>
          <ul className="list-disc space-y-1 pl-5">
            <li>
              The item must be{' '}
              <strong>unused, unworn, and in the exact same condition</strong>{' '}
              that you received it.
            </li>
            <li>
              <strong>
                IMPORTANT: Our jewelry comes with a security tag. For
                change-of-mind returns, if this tag is broken, removed, or
                tampered with at any point within the 7 days, the product return
                is NOT applicable.
              </strong>{' '}
              (This does not limit your right to report an item that arrived
              damaged, defective, or incorrect — please share clear unboxing
              photos/videos with our support team within 48 hours of delivery.)
            </li>
            <li>
              The item must be in its original packaging (including boxes,
              pouches, and certificates).
            </li>
          </ul>
        </section>

        <section className="space-y-3">
          <h2 className="font-serif text-xl font-bold text-charcoal-900">
            3. How to Initiate a Return
          </h2>
          <ol className="list-decimal space-y-1 pl-5">
            <li>
              Log into your account and navigate to{' '}
              <strong>My Account &gt; Orders</strong>.
            </li>
            <li>
              Select the eligible order and click on{' '}
              <strong>Request Return</strong>.
            </li>
            <li>
              Select the reason for return and provide photographs of the item
              (showing the intact tags and condition).
            </li>
            <li>
              Once approved, our logistics partner will initiate a reverse
              pickup within 2-3 business days.
            </li>
          </ol>
        </section>

        <section className="space-y-3">
          <h2 className="font-serif text-xl font-bold text-charcoal-900">
            4. Refund Process
          </h2>
          <p>
            Once your return is received at our warehouse, it will undergo a
            quality inspection. If the quality check is successful:
          </p>
          <ul className="list-disc space-y-1 pl-5">
            <li>
              <strong>Prepaid Orders:</strong> The refund will be processed to
              your original payment method within 5-7 business days, or you can
              opt for an instant refund to your Ruhvi Wallet.
            </li>
            <li>
              <strong>
                Partial-COD Orders (10% Advance + 90% at Delivery):
              </strong>{' '}
              The 10% online advance deposit will be refunded back to your
              original payment method (via PhonePe, Paytm, card, or UPI) or
              credited to your Ruhvi Wallet within 5-7 business days. The
              remaining 90% collected on delivery will be refunded directly to
              your provided Bank Account (via NEFT/UPI) or Ruhvi Wallet upon
              warehouse QC clearance.
            </li>
            <li>
              <strong>COD Orders:</strong> Refunds for Cash on Delivery orders
              will be issued to your Ruhvi Wallet or your provided Bank Account
              (via NEFT/UPI).
            </li>
            <li>
              <strong>Wallet Payments:</strong> If you paid using your Ruhvi
              Wallet, the amount will be credited back to your Wallet.
            </li>
          </ul>
          <p className="mt-2 text-xs italic text-stone-500">
            *Note: Standard shipping charges and COD convenience fees paid
            during the original order are non-refundable.
          </p>
        </section>

        <section className="space-y-3">
          <h2 className="font-serif text-xl font-bold text-charcoal-900">
            5. Non-Returnable Items
          </h2>
          <p>
            For hygiene and customization reasons, the following items cannot be
            returned:
          </p>
          <ul className="list-disc space-y-1 pl-5">
            <li>Nose pins and nose rings.</li>
            <li>Customized, engraved, or personalized jewelry.</li>
            <li>
              Items purchased during a final clearance sale (will be explicitly
              marked as non-returnable).
            </li>
          </ul>
        </section>
      </div>
    </div>
  );
}
