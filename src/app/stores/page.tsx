"use client";

import { useEffect, useState } from 'react';
import { db } from '@/lib/firebase';
import { collection, getDocs } from 'firebase/firestore';
import Header from '@/components/Header';
import Footer from '@/components/Footer';
import { MapPin, ArrowRight, Map, Package, Search, X } from 'lucide-react';
import { createClient } from 'next-sanity';
import { NAV_QUERY } from '@/lib/navQuery';

// 1. TAMBAHAN: Interface TypeScript untuk mengatasi Error 'type' does not exist
interface StoreData {
  id: string;
  name: string;
  type: string;
  address: string;
  mapsLink?: string;
  [key: string]: any;
}

const sanityClient = createClient({
  projectId: process.env.NEXT_PUBLIC_SANITY_PROJECT_ID || '',
  dataset: process.env.NEXT_PUBLIC_SANITY_DATASET || 'production',
  apiVersion: '2024-01-01',
  useCdn: true,
});

export default function StoresPage() {
  const [stores, setStores] = useState<StoreData[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');

  const CITIES = ['Jakarta', 'Bekasi', 'Surabaya', 'Bali', 'Medan', 'Makassar', 'Semarang', 'Manado', 'Banjarmasin', 'Balikpapan', 'Palembang'];

  const filteredStores = stores.filter(s =>
    `${s.name} ${s.address} ${s.floor || ''}`.toLowerCase().includes(searchQuery.toLowerCase())
  );
  
  const fallbackNavData = { shopCategories: [], exploreCol1: [], exploreCol2: [], supportLinks: [], mothersDayLinks: [], shopPromo: null, explorePromo: null, supportPromo: null, mothersDayPromo: null };
  const [navData, setNavData] = useState<any>(fallbackNavData);

  useEffect(() => {
    const fetchNavData = async () => {
      try {
        const data = await sanityClient.fetch(NAV_QUERY);
        if (data) setNavData(data);
      } catch (error) {
        console.error("Gagal menarik data navigasi:", error);
      }
    };

    const fetchStores = async () => {
      try {
        const querySnapshot = await getDocs(collection(db, "stores"));
        // 2. TAMBAHAN: Lakukan "Casting" ke StoreData[] agar TypeScript paham
        const storesData = querySnapshot.docs.map(doc => ({ 
          id: doc.id, 
          ...doc.data() 
        })) as StoreData[];
        
        storesData.sort((a, b) => a.type === 'MAIN' ? -1 : 1);
        setStores(storesData);
      } catch (error) {
        console.error("Gagal menarik data toko:", error);
      } finally {
        setLoading(false);
      }
    };

    fetchNavData();
    fetchStores();
  }, []);

  return (
    <div className="w-full min-h-screen bg-white flex flex-col font-sans text-[#131317]">
      <Header navData={navData} />

      <main className="flex-grow flex flex-col">
        
        {/* --- CINEMATIC HERO SECTION --- */}
        <div className="w-full bg-[#111111] text-white py-32 md:py-40 flex flex-col items-center justify-center text-center px-4 relative overflow-hidden">
           {/* Abstract Glow Effects */}
           <div className="absolute top-0 left-0 w-full h-full overflow-hidden z-0 pointer-events-none">
             <div className="absolute w-[600px] h-[600px] bg-white/5 rounded-full blur-[100px] -top-40 -left-20"></div>
             <div className="absolute w-[500px] h-[500px] bg-gray-500/10 rounded-full blur-[100px] bottom-0 right-0"></div>
           </div>
           
           <div className="relative z-10 max-w-4xl mx-auto">
             <p className="text-[11px] font-bold text-gray-400 mb-6 uppercase tracking-[0.4em]">Official Retail Network</p>
             <h1 className="text-5xl md:text-[80px] font-black tracking-tighter uppercase leading-[0.9] mb-8">
               Experience <br className="hidden md:block"/> The Sound
             </h1>
             <p className="text-gray-400 font-medium md:text-lg max-w-2xl mx-auto leading-relaxed">
               Visit our premium retail locations. Discover lush, cinematic audio engineered for perfection and guided by our expert sound consultants.
             </p>
           </div>
        </div>

        {/* --- SEARCH & FILTER SECTION --- */}
        {!loading && stores.length > 0 && (
          <div className="max-w-[1440px] mx-auto px-4 md:px-8 lg:px-12 w-full pt-16 md:pt-20">
            {/* Search input */}
            <div className="relative max-w-xl mb-6">
              <Search size={18} className="absolute left-5 top-1/2 -translate-y-1/2 text-gray-400 pointer-events-none" />
              <input
                type="text"
                placeholder="Cari toko atau kota... (contoh: Jakarta, Bali)"
                value={searchQuery}
                onChange={e => setSearchQuery(e.target.value)}
                className="w-full pl-13 pr-12 py-4 border border-gray-200 rounded-2xl text-sm font-medium focus:outline-none focus:border-black transition bg-white shadow-sm"
              />
              {searchQuery && (
                <button
                  onClick={() => setSearchQuery('')}
                  className="absolute right-5 top-1/2 -translate-y-1/2 text-gray-400 hover:text-black transition"
                >
                  <X size={16} />
                </button>
              )}
            </div>

            {/* City quick-filter chips */}
            <div className="flex flex-wrap gap-2 mb-4">
              {CITIES.map(city => (
                <button
                  key={city}
                  onClick={() => setSearchQuery(searchQuery === city ? '' : city)}
                  className={`px-4 py-2 rounded-none text-[11px] font-bold uppercase tracking-widest border transition-all ${
                    searchQuery === city
                      ? 'bg-black text-white border-black'
                      : 'bg-white text-gray-500 border-gray-200 hover:border-black hover:text-black'
                  }`}
                >
                  {city}
                </button>
              ))}
            </div>

            {/* Counter */}
            <p className="text-[11px] font-bold text-gray-400 uppercase tracking-widest mb-0">
              {filteredStores.length} lokasi ditemukan{searchQuery ? ` untuk "${searchQuery}"` : ''}
            </p>
          </div>
        )}

        {/* --- PREMIUM STORE CARDS SECTION --- */}
        <div className="max-w-[1440px] mx-auto px-4 md:px-8 lg:px-12 w-full py-12 md:py-16">

          {loading ? (
             <div className="flex justify-center items-center py-20">
               <p className="font-bold uppercase tracking-[0.2em] text-gray-400 animate-pulse text-sm">Locating stores...</p>
             </div>
          ) : filteredStores.length === 0 ? (
             <div className="text-center py-32 bg-[#f8f8f8] rounded-2xl">
                <h3 className="font-black text-2xl uppercase tracking-tighter text-gray-400">
                  {searchQuery ? `Tidak ada toko di "${searchQuery}"` : 'No Locations Found'}
                </h3>
                {searchQuery && (
                  <button onClick={() => setSearchQuery('')} className="mt-4 text-sm font-bold underline text-gray-500 hover:text-black transition">
                    Reset Pencarian
                  </button>
                )}
             </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-8 md:gap-12">
              {filteredStores.map((store) => {
                // Tentukan desain berdasarkan tipe toko (Flagship vs Branch)
                const isMain = store.type === 'MAIN';
                
                return (
                  <div 
                    key={store.id} 
                    className="group flex flex-col justify-between p-10 md:p-14 bg-white text-[#131317] border border-gray-200 transition-all duration-700 ease-[cubic-bezier(0.16,1,0.3,1)] relative overflow-hidden hover:shadow-[0_20px_40px_rgba(0,0,0,0.06)] hover:border-black/20 hover:-translate-y-1"
                  >
                    
                    {/* Badge Flagship/Branch */}
                    <div className="flex justify-between items-start mb-16">
                      <div className="w-12 h-12 flex items-center justify-center rounded-full bg-gray-50 text-black border border-gray-100 transition-transform duration-700 group-hover:scale-110 group-hover:bg-black group-hover:text-white shadow-sm">
                        {isMain ? <Package size={20} strokeWidth={1.5} /> : <Map size={20} strokeWidth={1.5} />}
                      </div>
                      <span className={`text-[9px] font-black uppercase tracking-[0.2em] px-3 py-1.5 rounded-md border ${isMain ? 'bg-indigo-50 text-indigo-700 border-indigo-200' : 'bg-gray-100 text-gray-600 border-gray-200'}`}>
                        {isMain ? 'Main Warehouse (Gudang)' : 'Retail Branch (Toko)'}
                      </span>
                    </div>

                    {/* Store Info */}
                    <div className="flex-1 mb-16">
                      <h3 className="text-3xl md:text-4xl font-black uppercase tracking-tighter mb-3 leading-none group-hover:text-blue-600 transition-colors">
                        {store.name}
                      </h3>
                      {store.floor && store.floor !== '-' && (
                        <p className="text-[12px] font-bold text-gray-400 uppercase tracking-widest mb-5">
                          {store.floor}
                        </p>
                      )}
                      <div className="flex items-start gap-4 font-medium leading-relaxed max-w-sm text-gray-600">
                        <MapPin size={20} className="shrink-0 mt-1 text-gray-300" />
                        <p className="text-[15px]">{store.address || 'Address temporarily unavailable.'}</p>
                      </div>
                    </div>

                    {/* Action Button */}
                    <div className="pt-8 border-t border-gray-100">
                      {store.mapsLink ? (
                        <a 
                          href={store.mapsLink} 
                          target="_blank" 
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-4 text-[13px] font-bold uppercase tracking-[0.2em] hover:text-blue-600 transition-colors"
                        >
                          Get Directions 
                          <ArrowRight size={18} className="group-hover:translate-x-2 transition-transform duration-500" />
                        </a>
                      ) : (
                        <span className="inline-flex items-center gap-4 text-[13px] font-bold uppercase tracking-[0.2em] opacity-40 cursor-not-allowed">
                          Directions Unavailable
                        </span>
                      )}
                    </div>

                  </div>
                );
              })}
            </div>
          )}

        </div>
      </main>
      <Footer />
    </div>
  );
}