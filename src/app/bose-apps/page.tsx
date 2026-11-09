import { NAV_QUERY } from '@/lib/navQuery';
import Header from '@/components/Header';
import Footer from '@/components/Footer';
import { getSanityClient } from '@/lib/sanityServer';
import Link from 'next/link';
import { Smartphone, Check } from 'lucide-react';

const APPS_DATA = [
  {
    id: 'bose-app',
    name: 'Bose App',
    tagline: 'TOTAL CONTROL OF YOUR MUSIC. TOTALLY EASY.',
    description: 'The Bose app makes it easy to control the Bose family of smart speakers and soundbars.',
    appStore: 'https://apps.apple.com/us/app/bose/id1364986984',
    playStore: 'https://play.google.com/store/apps/details?id=com.bose.bosemusic&pli=1',
    iconSrc: '/bose-app-icon.png', // <-- Update ke path gambar
    theme: 'bg-[#131317] text-white',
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
    tagline: 'UNLOCK ADDITIONAL FEATURES.',
    description: 'The free Bose Connect app lets you access additional product features and easily adjust product settings from your mobile device. Find out which products work with the app and how to get it.',
    appStore: 'https://apps.apple.com/us/app/bose-connect/id1046510029',
    playStore: 'https://play.google.com/store/apps/details?id=com.bose.monet&hl=en_US&gl=US',
    iconSrc: '/bose-connect-icon.png', // <-- Update ke path gambar
    theme: 'bg-[#f4f4f5] text-[#131317]',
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
    tagline: 'DESIGNED FOR QUIETCOMFORT.',
    description: 'The free Bose QC Earbuds app was designed specifically for your QuietComfort Earbuds. It lets you access additional product features and easily adjust product settings from your mobile device to help you level up your listening experience. Get the app below.',
    appStore: 'https://apps.apple.com/us/app/bose-qc-earbuds/id6458265806',
    playStore: 'https://play.google.com/store/apps/details?id=com.bose.app.android.brussels',
    iconSrc: '/bose-qce-icon.png', // <-- Update ke path gambar
    theme: 'bg-white text-[#131317] border-y border-gray-200',
    products: [
      'Bose QuietComfort Earbuds (Released 2024)'
    ]
  }
];

export default async function BoseAppsPage() {
  const sanityClient = await getSanityClient();
  const navData = await sanityClient.fetch(NAV_QUERY);

  return (
    <div className="w-full min-h-screen bg-white flex flex-col font-sans text-[#131317]">
      <Header navData={navData || { shopCategories: [] }} />

      <main className="flex-grow flex flex-col pb-32">
        <div className="w-full bg-[#f8f8f8] py-20 px-4 text-center border-b border-gray-200">
          <h1 className="text-4xl md:text-[56px] font-black tracking-tighter uppercase leading-[1.1] mb-4">
            Bose Ecosystem Apps
          </h1>
          <p className="text-gray-500 font-medium">Control, customize, and unlock the full potential of your Bose products.</p>
        </div>

        <div className="flex flex-col w-full">
          {APPS_DATA.map((app) => (
            <div key={app.id} id={app.id} className={`w-full py-24 md:py-32 px-4 md:px-8 lg:px-12 ${app.theme}`}>
              <div className="max-w-[1440px] mx-auto flex flex-col lg:flex-row gap-16 lg:gap-32 items-start">
                
                {/* Kolom Kiri: Deskripsi & Tombol Download */}
                <div className="w-full lg:w-5/12 sticky top-32">
                  {/* ICON IMAGE */}
                  <div className="w-20 h-20 md:w-24 md:h-24 rounded-none overflow-hidden mb-10 shadow-xl border border-gray-200 bg-white">
                    <img 
                      src={app.iconSrc} 
                      alt={app.name} 
                      className="w-full h-full object-cover"
                    />
                  </div>
                  
                  <h3 className="text-[12px] font-bold tracking-[0.25em] uppercase mb-4 opacity-70">{app.tagline}</h3>
                  <h2 className="text-4xl md:text-5xl font-black tracking-tighter uppercase mb-6 leading-none">{app.name}</h2>
                  <p className="text-[15px] md:text-lg font-medium leading-relaxed opacity-80 mb-12">
                    {app.description}
                  </p>
                  
                  <div className="flex flex-col sm:flex-row gap-4">
                    <a href={app.appStore} target="_blank" rel="noopener noreferrer" className={`flex items-center justify-center gap-3 px-8 py-4 rounded-none font-bold text-xs uppercase tracking-widest transition-all ${app.theme.includes('bg-[#131317]') ? 'bg-white text-black hover:bg-gray-200' : 'bg-black text-white hover:bg-gray-800 shadow-xl'}`}>
                      <Smartphone size={16} /> App Store
                    </a>
                    <a href={app.playStore} target="_blank" rel="noopener noreferrer" className={`flex items-center justify-center gap-3 px-8 py-4 rounded-none font-bold text-xs uppercase tracking-widest transition-all border-2 ${app.theme.includes('bg-[#131317]') ? 'border-white text-white hover:bg-white/10' : 'border-black text-black hover:bg-black/5'}`}>
                      <Smartphone size={16} /> Google Play
                    </a>
                  </div>
                </div>

                {/* Kolom Kanan: Daftar Produk Terdukung */}
                <div className="w-full lg:w-7/12">
                  <h3 className="text-xl font-black uppercase tracking-widest mb-8 pb-4 border-b border-current opacity-80">Supported Products</h3>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-x-8 gap-y-5">
                    {app.products.map((productName, pIdx) => (
                      <div key={pIdx} className="flex items-start gap-3">
                        <Check size={18} className="shrink-0 mt-0.5 opacity-60" />
                        <span className="text-[14px] font-medium leading-snug opacity-90">{productName}</span>
                      </div>
                    ))}
                  </div>
                </div>

              </div>
            </div>
          ))}
        </div>
      </main>
      <Footer />
    </div>
  );
}