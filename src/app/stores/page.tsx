"use client";

import { useEffect, useState } from 'react';
import { db } from '@/lib/firebase';
import { collection, getDocs } from 'firebase/firestore';
import Header from '@/components/Header';
import Footer from '@/components/Footer';
import { Search, X } from 'lucide-react';
import { SupportHero, SupportTabs, useSupportSettings } from '@/components/SupportChrome';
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
  const support = useSupportSettings();
  const storePhotos = support?.storeImages || [];
  const photoByStore: Record<string, string> = Object.fromEntries((support?.storePhotos || []).filter((p) => p.storeId && p.url).map((p) => [p.storeId as string, p.url as string]));

  const CITIES = ['Jakarta', 'Bekasi', 'Surabaya', 'Bali', 'Medan', 'Makassar', 'Semarang', 'Manado', 'Banjarmasin', 'Balikpapan', 'Palembang'];

  const filteredStores = stores.filter(s => s.type !== 'MAIN').filter(s =>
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
    <div className="kr-ui w-full min-h-screen bg-white flex flex-col text-[#181818]">
      <Header navData={navData} />
      <SupportHero subtitle="Temukan toko resmi Bose terdekat." />

      <main className="w-full max-w-[1440px] mx-auto px-[20px] md:px-[70px] pt-[28px] md:pt-[67px] pb-[70px] md:pb-[110px] flex-grow">
        <SupportTabs active="/stores" />

        <section className="mt-[50px] md:mt-[80px] text-center">
          <h2 className="text-[26px] md:text-[36px] leading-[1.3] font-bold">Toko Kami</h2>
          <p className="mt-[20px] mx-auto max-w-[760px] text-[14px] md:text-[15px] leading-[1.9] text-[rgba(24,24,24,0.65)]">
            Rasakan langsung berbagai produk audio Bose di toko resmi kami. Konsultan suara kami siap membantu memilih produk yang paling cocok.
            <br /><strong className="text-[#181818]">※ Ketersediaan produk dapat berbeda di tiap toko, mohon konfirmasi lebih dulu sebelum berkunjung.</strong>
          </p>
        </section>

        {!loading && stores.length > 0 && (
          <div className="mt-[40px] md:mt-[56px]">
            <div className="relative max-w-[420px] mx-auto">
              <Search size={16} className="absolute left-[2px] top-1/2 -translate-y-1/2 text-[#999] pointer-events-none" />
              <input type="text" placeholder="Cari toko atau kota (contoh: Jakarta, Bali)" value={searchQuery} onChange={e => setSearchQuery(e.target.value)}
                className="w-full h-[40px] pl-[26px] pr-[28px] border-b border-[#ccc] text-[14px] bg-transparent outline-none placeholder:text-[#999]" />
              {searchQuery && <button onClick={() => setSearchQuery('')} aria-label="Hapus pencarian" className="absolute right-0 top-1/2 -translate-y-1/2 text-[#999] hover:text-[#181818]"><X size={15} /></button>}
            </div>
            <div className="mt-[20px] flex flex-wrap justify-center gap-[8px]">
              {CITIES.map(city => (
                <button key={city} onClick={() => setSearchQuery(searchQuery === city ? '' : city)}
                  className={`h-[32px] px-[14px] rounded-full text-[13px] ${searchQuery === city ? 'bg-[#181818] text-white' : 'text-[rgba(24,24,24,0.55)] hover:text-[#181818]'}`}>{city}</button>
              ))}
            </div>
            <p className="mt-[16px] text-center text-[12px] text-[rgba(24,24,24,0.45)]">{filteredStores.length} toko{searchQuery ? ` untuk "${searchQuery}"` : ''}</p>
          </div>
        )}

        <div className="mt-[40px] md:mt-[56px]">
          {loading ? (
            <p className="py-[80px] text-center text-[14px] text-[rgba(24,24,24,0.45)]">Memuat daftar toko…</p>
          ) : filteredStores.length === 0 ? (
            <p className="py-[80px] text-center text-[15px] text-[rgba(24,24,24,0.6)]">{searchQuery ? `Tidak ada toko untuk "${searchQuery}".` : 'Belum ada toko.'}</p>
          ) : filteredStores.map((store, idx) => (
            <div key={store.id} className="border-t border-[#181818] py-[24px] md:py-[28px] grid grid-cols-1 md:grid-cols-2 md:gap-[100px] items-center">
              <div className="w-full aspect-[8/5] bg-[#f4f4f4] flex items-center justify-center overflow-hidden">
                {store.imageUrl || store.photoUrl || photoByStore[store.id] || storePhotos.length
                  ? <img src={store.imageUrl || store.photoUrl || (photoByStore[store.id] ? `${photoByStore[store.id]}?w=1000&h=625&fit=crop&q=85&auto=format` : `${storePhotos[idx % storePhotos.length]}?w=1000&h=625&fit=crop&q=85&auto=format`)} alt={store.name} loading="lazy" className="w-full h-full object-cover" />
                  : <img src="/bose-logo.png" alt="" className="w-[38%] opacity-90" />}
              </div>
              <div className="pt-[20px] md:pt-0">
                <h3 className="text-[22px] md:text-[28px] leading-[1.3] font-medium">{store.name}</h3>
                <dl className="mt-[22px] space-y-[10px] text-[14px] md:text-[15px]">
                  <div className="flex gap-[20px]"><dt className="w-[70px] shrink-0 font-bold">Alamat</dt><dd className="flex-1 text-[rgba(24,24,24,0.75)]">{store.address || '—'}</dd></div>
                  {store.floor && store.floor !== '-' && <div className="flex gap-[20px]"><dt className="w-[70px] shrink-0 font-bold">Lokasi</dt><dd className="flex-1 text-[rgba(24,24,24,0.75)]">{store.floor}</dd></div>}
                </dl>
                {store.mapsLink && (
                  <a href={store.mapsLink} target="_blank" rel="noopener noreferrer" className="inline-block mt-[26px] h-[40px] leading-[40px] px-[22px] bg-[#181818] text-white text-[13px] hover:bg-black/80">Lihat peta</a>
                )}
              </div>
            </div>
          ))}
          {filteredStores.length > 0 && <div className="border-t border-[#181818]" />}
        </div>
      </main>
      <Footer />
    </div>
  );
}
