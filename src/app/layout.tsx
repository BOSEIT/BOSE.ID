import type { Metadata, Viewport } from "next"; // [+] Tambahkan Viewport
import { Suspense } from "react";
import localFont from "next/font/local";
import { Poppins, Noto_Sans_KR } from "next/font/google";
import "./globals.css";
import CloudSync from '@/components/CloudSync';
import CookieBanner from '@/components/CookieBanner';
import TrackingScripts from '@/components/TrackingScripts';
import CustomerChrome from '@/components/CustomerChrome';
import DraftModeBanner from '@/components/DraftModeBanner';
import LegalModalHost from '@/components/LegalModal';

// Font tampilan storefront gaya Bose Korea (diukur dari bose.co.kr):
// Poppins untuk menu, nama produk & judul section; Noto Sans untuk teks umum.
const poppins = Poppins({ subsets: ["latin"], weight: ["400", "500", "600", "700"], variable: "--font-poppins", display: "swap" });
// Noto Sans KR = font "Noto Sans Korean" yang dipakai bose.co.kr (glyph Latin-nya berbeda dari Noto Sans biasa)
const notoSans = Noto_Sans_KR({ subsets: ["latin"], weight: ["300", "400", "500", "700"], variable: "--font-noto", display: "swap", preload: true });

// 1. Setup Font Khusus Judul (Headline)
const boseHeadline = localFont({
  src: [
    { path: './fonts/Bose-HeadlineRegular.woff2', weight: '400', style: 'normal' },
    { path: './fonts/Bose-HeadlineBlack.woff2', weight: '900', style: 'normal' }
  ],
  variable: "--font-bose-headline",
  display: "swap",
  preload: false, // jarang dipakai; tetap diunduh saat ada teks yang memakainya
});

// 2. Setup Font Khusus Teks Body (Text)
const boseText = localFont({
  src: [
    { path: './fonts/BoseText-Regular.woff2', weight: '400', style: 'normal' },
    { path: './fonts/BoseText-Medium.woff2', weight: '500', style: 'normal' }
  ],
  variable: "--font-bose-text",
  display: "swap",
});

// [+] OPTIMASI MOBILE FRIENDLY: Kunci layar HP agar tidak berantakan
export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  maximumScale: 1, // Mencegah zoom otomatis di iPhone saat klik input
  userScalable: false,
  themeColor: "#131317",
};

// [+] OPTIMASI SEO & META GRAPH
export const metadata: Metadata = {
  title: "Bose Indonesia | Official Store",
  description: "Beli produk audio Bose resmi di Indonesia. Temukan headphones, earbuds, speakers, & soundbars premium dengan garansi resmi PT Prima Audio Indonesia.",
  keywords: ["Bose Indonesia", "Headphones Bose", "Speaker Bose", "Audio Premium", "Garansi Resmi Bose", "PAI", "Prima Audio Indonesia"],
  openGraph: {
    title: "Bose Indonesia | Official Store",
    description: "Produk audio premium Bose bergaransi resmi PAI.",
    siteName: "Bose Indonesia",
    locale: "id_ID",
    type: "website",
  },
  robots: {
    index: true,
    follow: true,
  },
  icons: {
    icon: '/bose-favicon.png?v=4', 
    shortcut: '/bose-favicon.png?v=4',
    apple: '/bose-apple-icon.png?v=4', 
  },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  const gtmId = process.env.NEXT_PUBLIC_GTM_ID || 'GTM-MMKW7WQ4';

  return (
    <html lang="en" className="overflow-x-clip w-full">
      {/* [+] FIX HORIZONTAL SCROLL & STICKY BUG: Gunakan 'clip' menggantikan 'hidden' */}
      <body className={`${boseText.variable} ${boseHeadline.variable} ${poppins.variable} ${notoSans.variable} font-sans antialiased overflow-x-clip w-full max-w-[100vw] relative`}>
        {/* Google Tag Manager (noscript fallback) */}
        {gtmId && (
          <noscript>
            <iframe
              src={`https://www.googletagmanager.com/ns.html?id=${gtmId}`}
              height="0"
              width="0"
              style={{ display: 'none', visibility: 'hidden' }}
            />
          </noscript>
        )}
        <CloudSync />
        <CustomerChrome />
        {children}
        <Suspense fallback={null}>
          <DraftModeBanner />
        </Suspense>
        <CookieBanner />
        <LegalModalHost />
        <TrackingScripts />
      </body>
    </html>
  );
}