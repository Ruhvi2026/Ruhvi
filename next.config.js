/** @type {import('next').NextConfig} */
const nextConfig = {
  outputFileTracingRoot: __dirname,
  experimental: {
    optimizePackageImports: [
      'lucide-react',
      'firebase/auth',
      'firebase/app',
      '@tiptap/react',
      'recharts',
      'three',
      'motion',
      'photoswipe',
      'react-hot-toast',
      'posthog-js',
      '@sentry/nextjs',
    ],
  },
  compiler: {
    removeConsole:
      process.env.NODE_ENV === 'production'
        ? { exclude: ['error', 'warn'] }
        : false,
  },

  async headers() {
    const publicPageCache = {
      key: 'Cache-Control',
      value:
        'public, max-age=3600, s-maxage=86400, stale-while-revalidate=604800',
    };
    const publicApiCache = {
      key: 'Cache-Control',
      value: 'public, max-age=60, s-maxage=120, stale-while-revalidate=600',
    };
    const noStore = {
      key: 'Cache-Control',
      value: 'no-store',
    };
    const staticAssetCache = {
      key: 'Cache-Control',
      value: 'public, max-age=31536000, immutable',
    };

    return [
      // Long-term immutable caching for static assets (images, fonts, media)
      {
        source: '/:all*(svg|jpg|jpeg|png|webp|avif|woff2)',
        headers: [staticAssetCache],
      },
      // Personalized / authenticated routes & APIs — never cache, so no stale
      // personalized content leaks between users.
      { source: '/account/:path*', headers: [noStore] },
      { source: '/admin/:path*', headers: [noStore] },
      { source: '/cart', headers: [noStore] },
      { source: '/checkout', headers: [noStore] },
      { source: '/orders/:path*', headers: [noStore] },
      { source: '/order-success/:orderId', headers: [noStore] },
      { source: '/tracking/:orderId', headers: [noStore] },
      { source: '/wishlist/:path*', headers: [noStore] },
      { source: '/support-status', headers: [noStore] },
      { source: '/support/:path*', headers: [noStore] },
      { source: '/operations/:path*', headers: [noStore] },
      { source: '/marketing/:path*', headers: [noStore] },
      { source: '/portal-orders/:path*', headers: [noStore] },
      { source: '/login', headers: [noStore] },
      { source: '/signup', headers: [noStore] },
      { source: '/set-password', headers: [noStore] },
      { source: '/reset-password', headers: [noStore] },
      { source: '/forgot-password', headers: [noStore] },
      { source: '/complete-profile', headers: [noStore] },

      // Private & transactional APIs — strict no-store
      { source: '/api/admin/:path*', headers: [noStore] },
      { source: '/api/auth/:path*', headers: [noStore] },
      { source: '/api/checkout/:path*', headers: [noStore] },
      { source: '/api/wallet/:path*', headers: [noStore] },
      { source: '/api/support/:path*', headers: [noStore] },
      { source: '/api/internal-chat/:path*', headers: [noStore] },
      { source: '/api/task-manager/:path*', headers: [noStore] },
      { source: '/api/operations/:path*', headers: [noStore] },
      { source: '/api/marketing/:path*', headers: [noStore] },
      { source: '/api/portal-orders/:path*', headers: [noStore] },
      { source: '/api/notifications/:path*', headers: [noStore] },
      { source: '/api/capi', headers: [noStore] },
      { source: '/api/webhooks/:path*', headers: [noStore] },

      // Public API endpoints — Edge CDN cacheable
      { source: '/api/products', headers: [publicApiCache] },
      { source: '/api/products/batch', headers: [publicApiCache] },
      { source: '/api/firebase-config', headers: [publicPageCache] },

      // Public, non-personalized pages — CDN-cacheable.
      { source: '/', headers: [publicPageCache] },
      { source: '/about', headers: [publicPageCache] },
      { source: '/blog', headers: [publicPageCache] },
      { source: '/blog/:slug', headers: [publicPageCache] },
      { source: '/category/:slug', headers: [publicPageCache] },
      { source: '/collections', headers: [publicPageCache] },
      { source: '/collections/:type', headers: [publicPageCache] },
      { source: '/contact', headers: [publicPageCache] },
      { source: '/faq', headers: [publicPageCache] },
      { source: '/gift-guide', headers: [publicPageCache] },
      { source: '/jewelry-care', headers: [publicPageCache] },
      { source: '/offers', headers: [publicPageCache] },
      { source: '/products', headers: [publicPageCache] },
      { source: '/products/:slug', headers: [publicPageCache] },
      { source: '/referral', headers: [publicPageCache] },
      { source: '/size-guide', headers: [publicPageCache] },
      { source: '/testimonials', headers: [publicPageCache] },
      { source: '/privacy-policy', headers: [publicPageCache] },
      { source: '/terms-and-conditions', headers: [publicPageCache] },
      { source: '/shipping-policy', headers: [publicPageCache] },
      { source: '/return-policy', headers: [publicPageCache] },
      { source: '/warranty-policy', headers: [publicPageCache] },
      { source: '/cancellation-policy', headers: [publicPageCache] },
      { source: '/data-deletion', headers: [publicPageCache] },
    ];
  },
  async redirects() {
    return [
      {
        source: '/prive',
        destination: '/account/prive',
        permanent: true,
      },
    ];
  },
  images: {
    formats: ['image/avif', 'image/webp'],
    remotePatterns: [
      {
        protocol: 'https',
        hostname: 'igrkrkxdantrolbldapj.supabase.co',
        port: '',
        pathname: '/storage/v1/object/public/**',
      },
      {
        protocol: 'https',
        hostname: 'images.unsplash.com',
      },
      {
        protocol: 'https',
        hostname: 'res.cloudinary.com',
      },
    ],
  },
};

const withBundleAnalyzer =
  process.env.ANALYZE === 'true'
    ? require('@next/bundle-analyzer')({ enabled: true, openAnalyzer: false })
    : (config) => config;

module.exports = withBundleAnalyzer(nextConfig);
