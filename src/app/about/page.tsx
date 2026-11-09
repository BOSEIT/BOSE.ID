import { NAV_QUERY } from '@/lib/navQuery';
import Header from '@/components/Header';
import Footer from '@/components/Footer';
import { getSanityClient } from '@/lib/sanityServer';

// 2. Ubah fungsi menjadi async function
export default async function AboutPage() {
  const sanityClient = await getSanityClient();
  // 3. Fetch data langsung di server (tanpa useState/useEffect)
  const navData = await sanityClient.fetch(NAV_QUERY);

  return (
    <div className="w-full min-h-screen bg-white flex flex-col font-sans text-[#131317]">
      <Header navData={navData || { shopCategories: [] }} />

      <main className="flex-grow flex flex-col">
        {/* HERO SECTION */}
        <div className="w-full h-[60vh] md:h-[80vh] bg-[#131317] text-white flex flex-col items-center justify-center text-center px-4 relative overflow-hidden">
          <div className="max-w-4xl mx-auto z-10">
            <p className="text-[11px] font-bold text-gray-400 mb-8 uppercase tracking-[0.4em]">PT Prima Audio Indonesia</p>
            <h1 className="text-5xl md:text-[80px] font-black tracking-tighter uppercase leading-[0.9] mb-8">
              The Voice of <br/> Bose in Indonesia.
            </h1>
          </div>
          <div className="absolute top-0 left-0 w-full h-full overflow-hidden z-0 pointer-events-none">
             <div className="absolute w-[600px] h-[600px] bg-white/5 rounded-full blur-[100px] -top-40 -left-20"></div>
             <div className="absolute w-[500px] h-[500px] bg-gray-500/10 rounded-full blur-[100px] bottom-0 right-0"></div>
          </div>
        </div>
        {/* SECTION 1: PHILOSOPHY & PAI HISTORY */}
        <div className="max-w-[1440px] mx-auto px-4 md:px-8 lg:px-24 py-24 md:py-40 grid grid-cols-1 md:grid-cols-2 gap-16 md:gap-32 items-center">
          <div>
            <h2 className="text-3xl md:text-[50px] font-black tracking-tighter uppercase leading-[1.1] mb-8">
              Elevating the <br/> Audio Standard.
            </h2>
            <p className="text-lg md:text-xl text-gray-600 font-medium leading-relaxed mb-6">
              As the sole authorized distributor of Bose products in Indonesia, <strong className="text-black">PT Prima Audio Indonesia</strong> is dedicated to bridging the gap between world-class acoustic engineering and Indonesian audiophiles.
            </p>
            <p className="text-base text-gray-500 font-medium leading-relaxed">
              From our flagship retail stores spread across major cities to our robust logistics network, we ensure that every Bose product delivered meets the highest standards of quality. We do not just sell audio equipment; we deliver an emotional, lush, and cinematic sound experience right to your ears.
            </p>
          </div>
          <div className="bg-gray-100 aspect-square rounded-2xl overflow-hidden relative group">
            {/* Foto Store / Lifestyle Bose (Placeholder Unsplash yang premium) */}
            <img src="https://images.unsplash.com/photo-1546435770-a3e426bf472b?q=80&w=2065" className="w-full h-full object-cover grayscale group-hover:grayscale-0 transition-all duration-1000" alt="Bose Retail Experience" />
            <div className="absolute inset-0 bg-black/10 group-hover:bg-transparent transition-colors duration-1000"></div>
          </div>
        </div>

        {/* SECTION 2: COMMITMENT TO SERVICE */}
        <div className="max-w-[1440px] mx-auto px-4 md:px-8 lg:px-24 pb-24 md:pb-40 grid grid-cols-1 md:grid-cols-2 gap-16 md:gap-32 items-center">
          <div className="order-2 md:order-1 bg-gray-100 aspect-square rounded-2xl overflow-hidden">
            <img src="https://images.unsplash.com/photo-1558482686-c4d320b925b3?q=80&w=2070" className="w-full h-full object-cover grayscale hover:grayscale-0 transition-all duration-1000" alt="Bose Customer Service" />
          </div>
          <div className="order-1 md:order-2">
            <h2 className="text-3xl md:text-[50px] font-black tracking-tighter uppercase leading-[1.1] mb-8">
              Uncompromising <br/> Support.
            </h2>
            <p className="text-lg md:text-xl text-gray-600 font-medium leading-relaxed mb-6">
              Our commitment goes beyond the purchase. Through our dedicated service network, we guarantee genuine parts, official warranties, and expert technical support for every product.
            </p>
            <p className="text-base text-gray-500 font-medium leading-relaxed">
              When you buy direct from PT Prima Audio Indonesia, you are protected by the official Bose warranty, ensuring absolute peace of mind and preserving the integrity of your sound investment for years to come.
            </p>
          </div>
        </div>

        {/* SECTION 3: STATS/IMPACT (Dark Mode) */}
        <div className="bg-[#131317] text-white py-24 md:py-32">
          <div className="max-w-[1440px] mx-auto px-4 md:px-8 lg:px-24 grid grid-cols-1 md:grid-cols-3 gap-16 text-center border-t border-white/10 pt-16">
            <div>
              <p className="text-[64px] md:text-[80px] font-black tracking-tighter leading-none mb-4">100%</p>
              <p className="text-[12px] font-bold uppercase tracking-[0.2em] text-gray-400">Authorized & Authentic</p>
            </div>
            <div>
              <p className="text-[64px] md:text-[80px] font-black tracking-tighter leading-none mb-4">#1</p>
              <p className="text-[12px] font-bold uppercase tracking-[0.2em] text-gray-400">Sole Distributor in Indonesia</p>
            </div>
            <div>
              {/* Ikon Shield / Garansi untuk menegaskan keaslian */}
              <div className="flex justify-center mb-4">
                 <svg width="80" height="80" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><path d="m9 12 2 2 4-4"/></svg>
              </div>
              <p className="text-[12px] font-bold uppercase tracking-[0.2em] text-gray-400">Official Warranty & Care</p>
            </div>
          </div>
        </div>

      </main>
      <Footer />
    </div>
  );
}