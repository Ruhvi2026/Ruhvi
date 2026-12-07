import React from 'react';
import Script from 'next/script';

interface ProductSchemaProps {
  product: {
    id: string;
    name: string;
    description: string;
    images: string[];
    price: number;
    currency?: string;
    stock?: number;
    sku?: string;
    slug?: string;
  };
}

export default function ProductSchema({ product }: ProductSchemaProps) {
  const schema = {
    '@context': 'https://schema.org/',
    '@type': 'Product',
    name: product.name,
    image: product.images,
    description: product.description,
    sku: product.sku || product.id,
    brand: {
      '@type': 'Brand',
      name: 'RUHVI',
    },
    aggregateRating: {
      '@type': 'AggregateRating',
      ratingValue: 0,
      reviewCount: 0,
    },
    offers: {
      '@type': 'Offer',
      url: `https://ruhvi.in/products/${product.slug || product.id}`,
      priceCurrency: product.currency || 'INR',
      price: product.price,
      availability:
        (product.stock ?? 1) > 0
          ? 'https://schema.org/InStock'
          : 'https://schema.org/OutOfStock',
      itemCondition: 'https://schema.org/NewCondition',
      shippingDetails: {
        '@type': 'OfferShippingDetails',
        shippingRate: {
          '@type': 'MonetaryAmount',
          value: '0',
          currency: 'INR',
        },
        shippingDestination: {
          '@type': 'DefinedRegion',
          addressCountry: 'IN',
        },
        deliveryTime: {
          '@type': 'ShippingDeliveryTime',
          handlingTime: {
            '@type': 'QuantitativeValue',
            minValue: 0,
            maxValue: 1,
            unitCode: 'd',
          },
          transitTime: {
            '@type': 'QuantitativeValue',
            minValue: 2,
            maxValue: 5,
            unitCode: 'd',
          },
        },
      },
      hasMerchantReturnPolicy: {
        '@type': 'MerchantReturnPolicy',
        applicableCountry: 'IN',
        returnPolicyCategory:
          'https://schema.org/MerchantReturnFiniteReturnWindow',
        merchantReturnDays: 7,
        returnMethod: 'https://schema.org/ReturnByMail',
        returnFees: 'https://schema.org/FreeReturn',
      },
    },
  };

  const faqSchema = {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: [
      {
        '@type': 'Question',
        name: 'How long does shipping and delivery take?',
        acceptedAnswer: {
          '@type': 'Answer',
          text: 'Our standard estimated delivery time is 2 to 5 business days across India. All shipments are dispatched quickly with tracking.',
        },
      },
      {
        '@type': 'Question',
        name: 'Is RUHVI gold plated jewellery anti-tarnish?',
        acceptedAnswer: {
          '@type': 'Answer',
          text: 'Yes, all RUHVI pieces use an advanced e-coating that protects against water, sweat, and tarnish, backed by a 6-month color guarantee.',
        },
      },
      {
        '@type': 'Question',
        name: 'Is RUHVI jewellery suitable for sensitive skin?',
        acceptedAnswer: {
          '@type': 'Answer',
          text: 'Yes, our pieces are crafted on nickel-free and lead-free brass bases, making them 100% hypoallergenic.',
        },
      },
    ],
  };

  const scriptId = encodeURIComponent(product.id).replace(/%/g, '_');

  return (
    <>
      <Script
        id={`product-schema-${scriptId}`}
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(schema) }}
      />
      <Script
        id={`faq-schema-${scriptId}`}
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(faqSchema) }}
      />
    </>
  );
}
