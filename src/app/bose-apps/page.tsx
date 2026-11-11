import type { Metadata } from 'next';
import { NAV_QUERY } from '@/lib/navQuery';
import Header from '@/components/Header';
import Footer from '@/components/Footer';
import { SupportTabs } from '@/components/SupportChrome';
import { getSanityClient } from '@/lib/sanityServer';

export const metadata: Metadata = {
  title: 'Bose Apps | Bose Indonesia',
  description: 'Aplikasi Bose, Bose Connect, dan Bose QC Earbuds — kendalikan dan sesuaikan produk Bose Anda.',
};

const APPS_DATA = [
  {
    id: 'bose-app',
    name: 'Bose App',
    tagline: 'Kendali penuh atas musik Anda. Mudah.',
    description: 'Aplikasi Bose memudahkan Anda mengendalikan keluarga smart speaker dan soundbar Bose.',
    appStore: 'https://apps.apple.com/us/app/bose/id1364986984',
    playStore: 'https://play.google.com/store/apps/details?id=com.bose.bosemusic&pli=1',
    iconSrc: '/bose-app-icon.png', // <-- Update ke path gambar
    products: [
      'Bose Frames Soprano', 'Bose Frames Tempo', 'Bose Frames Tenor', 'Bose Music Amplifier', 'Bose Soundbar System Bundle', 
      'Bose Sport Earbuds', 'Bose Sport Open Earbuds', 'Bose Home Speaker 300', 'Bose Home Speaker 450', 'Bose L1 Pro8 Portable Line Array System', 
      'Bose L1 Pro16 Portable Line Array System', 'Bose L1 Pro32 Portable Line Array System', 'Bose Noise Cancelling Headphones 700', 
      'Bose Noise Cancelling Headphones 700 UC', 'Bose Portable Smart Speaker (Portable Home Speaker)', 'Bose QuietComfort Earbuds', 
      'Bose QuietComfort Earbuds II', 'Bose QuietComfort 45 Headphones (QuietComfort SE Headphones)', 'Bose QuietComfort Headphones', 
      'Bose QuietComfort Ultra Earbuds', 'Bose QuietComfort Ultra Headphones', 'Bose S1 Pro+ Portable Bluetooth® Speaker System', 
      'Bose Smart Soundbar', 'Bose Smart Soundbar 300', 'Bose Smart Soundbar 600', 'Bose Smart Soundbar 700', 'Bose Smart Soundbar 900', 
      'Bose Smart Ultra Soundbar', 'Bose Smart Speaker 500 (Home Speaker 500)', 'Bose Soundbar 500', 'Bose SoundLink Flex Portable Speaker (2nd Gen)', 
      'Bose SoundLink Max', 'Bose Ultra Open Earbuds'
    ]
  },
  {
    id: 'bose-connect',
    name: 'Bose Connect App',
    tagline: 'Buka fitur tambahan.',
    description: 'Aplikasi Bose Connect gratis memungkinkan Anda mengakses fitur tambahan dan mengatur pengaturan produk dengan mudah dari ponsel. Lihat produk mana yang kompatibel dan cara mendapatkannya.',
    appStore: 'https://apps.apple.com/us/app/bose-connect/id1046510029',
    playStore: 'https://play.google.com/store/apps/details?id=com.bose.monet&hl=en_US&gl=US',
    iconSrc: '/bose-connect-icon.png', // <-- Update ke path gambar
    products: [
      'Bose Frames Rondo', 'Bose Frames Alto', 'ProFlight Aviation Headset', 'ProFlight Series 2 Aviation Headset', 
      'QuietComfort 35 Wireless Headphones', 'QuietComfort 35 Wireless Headphones II', 'QuietComfort 35 II Gaming Headset', 
      'QuietControl 30 Wireless Headphones', 'S1 Pro Portable Bluetooth® Speaker System', 'SoundLink Around-ear Wireless Headphones II', 
      'SoundLink Color Bluetooth® Speaker II', 'SoundLink Flex Bluetooth® Speaker', 'SoundLink Micro Bluetooth® Speaker', 
      'SoundLink Revolve Bluetooth® Speaker', 'SoundLink Revolve+ Bluetooth® Speaker', 'SoundLink Revolve II Bluetooth® Speaker', 
      'SoundLink Revolve+ II Bluetooth® Speaker', 'SoundSport Free Wireless Headphones', 'SoundSport Pulse Wireless Headphones', 
      'SoundSport Wireless Headphones', 'SoundWear Companion Speaker'
    ]
  },
  {
    id: 'bose-qce',
    name: 'Bose QC Earbuds App',
    tagline: 'Dirancang untuk QuietComfort.',
    description: 'Aplikasi Bose QC Earbuds gratis dirancang khusus untuk QuietComfort Earbuds Anda. Akses fitur tambahan dan atur pengaturan produk dengan mudah dari ponsel.',
    appStore: 'https://apps.apple.com/us/app/bose-qc-earbuds/id6458265806',
    playStore: 'https://play.google.com/store/apps/details?id=com.bose.app.android.brussels',
    iconSrc: '/bose-qce-icon.png', // <-- Update ke path gambar
    products: [
      'Bose QuietComfort Earbuds (Released 2024)'
    ]
  }
];

export default async function BoseAppsPage() {
  const client = await getSanityClient();
  const [navData, about] = await Promise.all([
    client.fetch(NAV_QUERY),
    client.fetch(`*[_type == "siteSettings"][0].aboutPage{ "hero": heroImage.asset->url }`).catch(() => null),
  ]);

  return (
    <div className="kr-ui min-h-screen bg-white flex flex-col text-[#181818]">
      <Header navData={navData || { shopCategories: [] }} />

      <section className="relative w-full h-[260px] md:h-[500px] bg-[#0b0b0f] overflow-hidden">
        {about?.hero && <img src={`${about.hero}?w=2880&q=85&auto=format`} alt="" className="absolute inset-0 w-full h-full object-cover" />}
        <div className="absolute inset-x-0 bottom-0 pb-[50px] md:pb-[70px] text-center text-white px-[20px]">
          <h1 className="text-[30px] md:text-[48px] leading-[1.2] font-medium">Bose Apps</h1>
          <p className="mt-[8px] text-[14px] md:text-[16px] opacity-90">Kendalikan dan sesuaikan produk Bose Anda.</p>
        </div>
      </section>

      <main className="w-full max-w-[1440px] mx-auto px-[20px] md:px-[70px] pt-[28px] md:pt-[67px] pb-[70px] md:pb-[110px] flex-grow">
        <div className="mb-[28px] md:mb-[40px]"><SupportTabs active="/bose-apps" /></div>
        {/* Tab (anchor) — pola baris tab bose.co.kr */}
        <ul className="flex w-full border border-[#181818] overflow-x-auto hide-scrollbar">
          {APPS_DATA.map((app, i) => (
            <li key={app.id} className={`flex-1 min-w-[120px] ${i > 0 ? 'border-l border-[#181818]' : ''}`}>
              <a href={`#${app.id}`} className="block h-[42px] md:h-[50px] leading-[42px] md:leading-[50px] text-center text-[13px] md:text-[15px] whitespace-nowrap px-[8px] bg-white text-[#181818] hover:bg-[#181818] hover:text-white transition-colors">
                {app.name}
              </a>
            </li>
          ))}
        </ul>

        {APPS_DATA.map((app) => (
          <section key={app.id} id={app.id} className="mt-[48px] md:mt-[80px] pt-[40px] md:pt-[64px] border-t border-[#181818] scroll-mt-[140px]">
            <div className="grid grid-cols-1 md:grid-cols-[5fr_7fr] gap-[40px] md:gap-[80px]">
              <div>
                <img src={app.iconSrc} alt={app.name} className="w-[72px] h-[72px] md:w-[88px] md:h-[88px] object-cover border border-[#e5e5e5] bg-white" />
                <p className="mt-[28px] text-[13px] text-[rgba(24,24,24,0.55)]">{app.tagline}</p>
                <h2 className="mt-[6px] text-[26px] md:text-[34px] leading-[1.3] font-bold">{app.name}</h2>
                <p className="mt-[18px] text-[14px] md:text-[15px] leading-[1.9] text-[rgba(24,24,24,0.7)]">{app.description}</p>
                <div className="mt-[28px] flex flex-wrap gap-[10px]">
                  <a href={app.appStore} target="_blank" rel="noopener noreferrer" className="h-[44px] leading-[44px] px-[28px] bg-[#181818] text-white text-[14px] hover:bg-black/80">App Store</a>
                  <a href={app.playStore} target="_blank" rel="noopener noreferrer" className="h-[44px] leading-[42px] px-[28px] border border-[#181818] text-[#181818] text-[14px] hover:bg-[#181818] hover:text-white transition-colors">Google Play</a>
                </div>
              </div>

              <div>
                <h3 className="pb-[14px] border-b border-[#181818] text-[15px] md:text-[17px] font-bold">Produk yang didukung</h3>
                <ul className="grid grid-cols-1 md:grid-cols-2 md:gap-x-[40px]">
                  {app.products.map((name) => (
                    <li key={name} className="py-[12px] border-b border-[#e5e5e5] text-[13px] md:text-[14px] leading-[1.5] text-[rgba(24,24,24,0.8)]">{name}</li>
                  ))}
                </ul>
              </div>
            </div>
          </section>
        ))}
      </main>
      <Footer />
    </div>
  );
}
