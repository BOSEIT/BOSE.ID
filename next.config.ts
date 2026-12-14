import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  reactCompiler: true,
  images: {
    // Gambar diubah ukurannya oleh CDN Sanity (lib/imageLoader.ts), bukan oleh Vercel Image Optimization — menghemat tagihan.
    loader: 'custom',
    loaderFile: './src/lib/imageLoader.ts',
    // FIX: Daftarkan quality 100 agar Next.js tidak error
    qualities: [25, 50, 75, 90, 100],
    remotePatterns: [
      { protocol: 'https', hostname: 'cdn.sanity.io' },
      { protocol: 'https', hostname: 'images.unsplash.com' },
      { protocol: 'https', hostname: 'firebasestorage.googleapis.com' }
    ],
  },
  async redirects() {
    return [
      {
        // /breville nggak punya halaman sendiri (Breville cuma ada sebagai alur
        // klaim servis, bukan brand yang dijual) — arahkan langsung ke situ.
        source: '/breville',
        destination: '/breville/service',
        permanent: false,
      },
    ];
  },
  async headers() {
    // File di public/ defaultnya max-age=0, jadi browser menanyakan ulang tiap buka halaman (dihitung request).
    const assetCache = [{ key: 'Cache-Control', value: 'public, max-age=604800, stale-while-revalidate=86400' }];
    const publicAssets = [
      'bose-logo.png', 'bose-logo-favicon.png', 'bose-favicon.png', 'bose-apple-icon.png', 'bose-app-icon.png',
      'bose-connect-icon.png', 'bose-qce-icon.png', 'pai.png', 'breville-logo.png', 'favicon-breville.png',
    ];
    return [
      ...publicAssets.map((file) => ({ source: `/${file}`, headers: assetCache })),
      {
        source: '/(.*)',
        headers: [
          {
            key: 'Content-Security-Policy',
            value: "default-src 'self'; " +
                   "script-src 'self' 'unsafe-eval' 'unsafe-inline' " +
                     "https://app.sandbox.midtrans.com https://app.midtrans.com " +
                     "https://snap-assets.sandbox.midtrans.com https://snap-assets.midtrans.com " +
                     "https://snap-assets.al-pc-id-b.cdn.gtflabs.io " +
                     "https://api.sandbox.midtrans.com https://api.midtrans.com " +
                     "https://sandbox.doku.com https://jokul.doku.com https://staging.doku.com https://checkout.doku.com " +
                     "https://pay.google.com https://gwk.gopayapi.com " +
                     "https://o.alicdn.com https://g.alicdn.com " +
                     "https://apis.google.com https://www.gstatic.com " +
                     "https://www.googletagmanager.com https://www.google-analytics.com; " +
                   "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; " +
                   "font-src 'self' https://fonts.gstatic.com; " +
                   "img-src 'self' data: https: blob:; " +
                   "media-src 'self' https://cdn.sanity.io https://firebasestorage.googleapis.com blob: data:; " +
                   "connect-src 'self' " +
                     "https://api.sandbox.midtrans.com https://api.midtrans.com " +
                     "https://snap-assets.sandbox.midtrans.com https://snap-assets.midtrans.com " +
                     "https://api-sandbox.doku.com https://api.doku.com https://sandbox.doku.com https://jokul.doku.com https://staging.doku.com https://checkout.doku.com " +
                     "https://gwk.gopayapi.com https://o.alicdn.com https://g.alicdn.com " +
                     "https://*.firebaseio.com wss://*.firebaseio.com " +
                     "https://firestore.googleapis.com " +
                     "https://*.sanity.io https://*.googleapis.com " +
                     "https://identitytoolkit.googleapis.com " +
                     "https://www.google-analytics.com https://region1.google-analytics.com " +
                     "wss://localhost:* wss://localhost.qz.io:*; " + // QZ Tray (cetak langsung dari komputer toko)
                   "frame-src 'self' " +
                     "https://penawaran-app-alpha.vercel.app " +
                     (process.env.PENAWARAN_URL ? `${new URL(process.env.PENAWARAN_URL).origin} ` : "") +
                     (process.env.NODE_ENV !== 'production' ? "http://localhost:* http://127.0.0.1:* " : "") +
                     "https://bose-4f566.firebaseapp.com https://accounts.google.com " +
                     "https://app.sandbox.midtrans.com https://app.midtrans.com " +
                     "https://sandbox.doku.com https://jokul.doku.com https://staging.doku.com https://checkout.doku.com " +
                     "https://gwk.gopayapi.com " +
                     "https://www.youtube.com https://youtube.com https://www.youtube-nocookie.com; " +
                   "frame-ancestors 'self' http://localhost:3333 https://*.sanity.studio https://*.sanity.io;",
          },
        ],
      },
    ];
  },
};

export default nextConfig;