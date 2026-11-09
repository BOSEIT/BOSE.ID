"use client";

import { useState, useMemo } from 'react';
import Link from 'next/link';
import Image from 'next/image'; 
import { ChevronDown, ChevronUp, SlidersHorizontal, X } from 'lucide-react';
import ProductCard from './ProductCard';
import { Product } from '../types'; // <-- IMPORT TIPE DATA PRODUCT
import { sanityImageUrl } from '@/lib/sanityImage';

// [+] FIX: Sanity hotspot x/y relatif ke area crop yang diset di Studio, bukan
// ke file mentah — CSS object-position dari hotspot mentah salah kalau crop-nya
// tidak nol. Minta Sanity CDN yang crop hotspot+crop-aware server-side per
// breakpoint (sama pola dengan src/lib/sanityImage.ts di homepage). Kartu promo
// ini tinggi di mobile (min-h-[420px], sempit) dan lebih landscape di desktop
// (min-h-[594px], lebar 2/3 grid) makanya rasio targetnya beda jauh dari yang
// dipakai homepage.
const PROMO_AD_DESKTOP_CROP: [number, number] = [1200, 800];
const PROMO_AD_MOBILE_CROP: [number, number] = [800, 1000];

interface ShopLayoutProps {
  products: Product[];
  categoryTitle: string;
  categorySlug: string;
  parentCategory: { title: string, slug: string } | null;
  subLinks: { title: string, slug: string }[];
  promoAd: any;
  initialFilter?: string;
}

const PAGE_SIZE = 12;

export default function ShopLayout({ products, categoryTitle, categorySlug, parentCategory, subLinks, promoAd, initialFilter = '' }: ShopLayoutProps) {
  const [isFilterOpen, setIsFilterOpen] = useState(false);
  const [openFilterGroups, setOpenFilterGroups] = useState<string[]>(['category', 'features', 'activity', 'new']);
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);

  // Daftar Kategori Utama (Bisa disesuaikan dengan CMS)
  const mainCategories = [
    'New & Exclusive',
    'Headphones',
    'Earbuds',
    'Speakers',
    'Home Theater',
    'Portable PA'
  ];

  // State untuk Filter Nyata — pre-set dari URL param jika ada
  const [selectedFeatures, setSelectedFeatures] = useState<string[]>([]);
  const [selectedActivities, setSelectedActivities] = useState<string[]>([]);
  const [showNewOnly, setShowNewOnly] = useState(initialFilter === 'new');
  const [showSaleOnly, setShowSaleOnly] = useState(initialFilter === 'sale');

  const toggleFeature = (f: string) => { resetVisible(); setSelectedFeatures(prev => prev.includes(f) ? prev.filter(x => x !== f) : [...prev, f]); };
  const toggleActivity = (a: string) => { resetVisible(); setSelectedActivities(prev => prev.includes(a) ? prev.filter(x => x !== a) : [...prev, a]); };
  const toggleNew = () => { resetVisible(); setShowNewOnly(v => !v); };
  const toggleSale = () => { resetVisible(); setShowSaleOnly(v => !v); };

  // Toggle Accordion Sidebar
  const toggleGroup = (group: string) => {
    setOpenFilterGroups(prev => prev.includes(group) ? prev.filter(g => g !== group) : [...prev, group]);
  };

  // Ekstrak Semua Pilihan Filter Dinamis dari Produk yang Ada
  const dynamicFeatures = useMemo(() => Array.from(new Set(products.flatMap(p => p.filterFeatures || []))).sort(), [products]);
  const dynamicActivities = useMemo(() => Array.from(new Set(products.flatMap(p => p.filterActivity || []))).sort(), [products]);

  // Fungsi untuk mendapatkan jumlah produk di tiap fitur
  const getFeatureCount = (feat: string) => products.filter(p => p.filterFeatures?.includes(feat)).length;
  const getActivityCount = (act: string) => products.filter(p => p.filterActivity?.includes(act)).length;
  const newCount = products.filter(p => p.isNewItem).length;
  const saleCount = products.filter(p => p.originalPrice && p.originalPrice > p.price).length;

  // Reset pagination whenever filters change
  const resetVisible = () => setVisibleCount(PAGE_SIZE);

  // Logika Filter Produk secara Real-time
  const filteredProducts = products.filter(p => {
    if (selectedFeatures.length > 0 && (!p.filterFeatures || !selectedFeatures.some(f => p.filterFeatures!.includes(f)))) return false;
    if (selectedActivities.length > 0 && (!p.filterActivity || !selectedActivities.some(a => p.filterActivity!.includes(a)))) return false;
    if (showNewOnly && !p.isNewItem) return false;
    if (showSaleOnly && !(p.originalPrice && p.originalPrice > p.price)) return false;
    return true;
  });

  const handleFeatureCheck = toggleFeature;
  const handleActivityCheck = toggleActivity;

  // --- LOGIKA UNTUK MEMBERSIHKAN DUPLIKAT TAB "ALL" ---
  const uniqueSubLinks = useMemo(() => {
    if (!subLinks || subLinks.length === 0) return [];
    const seenNames = new Set<string>();
    return subLinks.filter(link => {
      let label = link.title;
      if (label.toLowerCase().startsWith('all ')) {
        label = 'All';
      }
      if (seenNames.has(label)) return false; 
      seenNames.add(label);
      return true; 
    });
  }, [subLinks]);

  return (
    <div className="relative pb-32">
      
      {/* =========================================
          1. EFEK BLUR & SIDEBAR DRAWER (KIRI POJOK)
          ========================================= */}
      
      <div 
        className={`fixed inset-0 bg-black/40 backdrop-blur-sm z-[60] transition-all duration-500 ease-in-out ${isFilterOpen ? 'opacity-100 visible' : 'opacity-0 invisible'}`}
        onClick={() => setIsFilterOpen(false)}
      />

      {/* [+] UPGRADE: Deep Glassmorphism & Max-width 350px */}
      <div className={`fixed top-0 left-0 h-full w-[85vw] max-w-[350px] bg-white/80 backdrop-blur-3xl border-r border-white/40 z-[70] shadow-2xl transform transition-transform duration-500 ease-in-out flex flex-col ${isFilterOpen ? 'translate-x-0' : '-translate-x-full'}`}>
        <div className="flex justify-between items-center p-6 md:p-8 border-b border-gray-200/50 sticky top-0 bg-transparent z-10 shrink-0">
           <span className="font-black text-2xl tracking-tighter uppercase">Filters</span>
           <button onClick={() => setIsFilterOpen(false)} className="p-2 hover:bg-gray-100 rounded-full transition-colors"><X className="w-6 h-6" /></button>
        </div>

        <div className="p-8">
          {/* FILTER KATEGORI (OTOMATIS MENGARAH KE "ALL" SUB-CATEGORY) */}
          <div className="border-b border-gray-200 py-6">
            <button onClick={() => toggleGroup('category')} className="w-full flex justify-between items-center text-[12px] font-bold tracking-widest uppercase">
              CATEGORY {openFilterGroups.includes('category') ? <ChevronUp className="w-4 h-4 text-gray-500" /> : <ChevronDown className="w-4 h-4 text-gray-500" />}
            </button>
            <div className={`overflow-hidden transition-all duration-500 ease-[cubic-bezier(0.16,1,0.3,1)] ${openFilterGroups.includes('category') ? 'mt-6 max-h-[500px] opacity-100' : 'max-h-0 opacity-0'}`}>
               {mainCategories.map(cat => {
                 // Format nama kategori jadi URL Slug (misal: "Home Theater" -> "home-theater")
                 const catSlug = cat.toLowerCase().replace(/\s+/g, '-').replace(/[^\w\-]+/g, '').replace(/\-\-+/g, '-').replace(/^-+/, '').replace(/-+$/, '');
                 
                 // Cek apakah kategori ini sedang aktif (baik sebagai Bapak maupun posisi saat ini)
                 const isActive = categorySlug === catSlug || parentCategory?.slug === catSlug;
                 
                 return (
                   <Link 
                     key={cat} 
                     href={`/shop?category=${catSlug}`} 
                     onClick={() => setIsFilterOpen(false)} // Otomatis tutup sidebar saat pindah kategori
                     className={`flex items-center gap-3 text-[14px] mb-4 cursor-pointer hover:text-black group transition-all ${isActive ? 'text-black font-bold' : 'text-gray-600'}`}
                   >
                     {/* UI Bulatan Radio Button biar dapet feel "Filter" */}
                     <div className={`w-4 h-4 rounded-full border flex items-center justify-center transition-all ${isActive ? 'border-black' : 'border-gray-300 group-hover:border-black'}`}>
                        {isActive && <div className="w-2 h-2 bg-black rounded-full" />}
                     </div>
                     <span className="group-hover:font-medium transition-all">{cat}</span>
                   </Link>
                 );
               })}
            </div>
          </div>

          {/* DINAMIS: FEATURES */}
          {dynamicFeatures.length > 0 && (
             <div className="border-b border-gray-200 py-6">
                <button onClick={() => toggleGroup('features')} className="w-full flex justify-between items-center text-[12px] font-bold tracking-widest uppercase">
                  FEATURES {openFilterGroups.includes('features') ? <ChevronUp className="w-4 h-4 text-gray-500" /> : <ChevronDown className="w-4 h-4 text-gray-500" />}
                </button>
                <div className={`overflow-hidden transition-all duration-500 ease-[cubic-bezier(0.16,1,0.3,1)] ${openFilterGroups.includes('features') ? 'mt-6 max-h-[1000px] opacity-100' : 'max-h-0 opacity-0'}`}>
                   {dynamicFeatures.map(feat => (
                     <label key={feat} className="flex items-center justify-between gap-3 text-[14px] text-gray-600 mb-4 cursor-pointer hover:text-black group">
                       <div className="flex items-center gap-3">
                         <input 
                            type="checkbox" 
                            checked={selectedFeatures.includes(feat)}
                            onChange={() => handleFeatureCheck(feat)}
                            className="w-5 h-5 rounded border-gray-300 text-black focus:ring-black cursor-pointer" 
                         /> 
                         <span className="group-hover:font-medium transition-all">{feat}</span>
                       </div>
                       <span className="text-gray-400 text-xs">{getFeatureCount(feat)}</span>
                     </label>
                   ))}
                </div>
             </div>
          )}

          {/* DINAMIS: ACTIVITY */}
          {dynamicActivities.length > 0 && (
             <div className="border-b border-gray-200 py-6">
                <button onClick={() => toggleGroup('activity')} className="w-full flex justify-between items-center text-[12px] font-bold tracking-widest uppercase">
                  ACTIVITY {openFilterGroups.includes('activity') ? <ChevronUp className="w-4 h-4 text-gray-500" /> : <ChevronDown className="w-4 h-4 text-gray-500" />}
                </button>
                <div className={`overflow-hidden transition-all duration-500 ease-[cubic-bezier(0.16,1,0.3,1)] ${openFilterGroups.includes('activity') ? 'mt-6 max-h-[1000px] opacity-100' : 'max-h-0 opacity-0'}`}>
                   {dynamicActivities.map(act => (
                     <label key={act} className="flex items-center justify-between gap-3 text-[14px] text-gray-600 mb-4 cursor-pointer hover:text-black group">
                       <div className="flex items-center gap-3">
                         <input 
                            type="checkbox" 
                            checked={selectedActivities.includes(act)}
                            onChange={() => handleActivityCheck(act)}
                            className="w-5 h-5 rounded border-gray-300 text-black focus:ring-black cursor-pointer" 
                         /> 
                         <span className="group-hover:font-medium transition-all">{act}</span>
                       </div>
                       <span className="text-gray-400 text-xs">{getActivityCount(act)}</span>
                     </label>
                   ))}
                </div>
             </div>
          )}

          {/* DINAMIS: NEW ITEM & ON SALE */}
          <div className="border-b border-gray-200 py-6">
            <button onClick={() => toggleGroup('new')} className="w-full flex justify-between items-center text-[12px] font-bold tracking-widest uppercase">
              NEW & SALE {openFilterGroups.includes('new') ? <ChevronUp className="w-4 h-4 text-gray-500" /> : <ChevronDown className="w-4 h-4 text-gray-500" />}
            </button>
            <div className={`overflow-hidden transition-all duration-500 ease-[cubic-bezier(0.16,1,0.3,1)] ${openFilterGroups.includes('new') ? 'mt-6 max-h-[200px] opacity-100' : 'max-h-0 opacity-0'}`}>
              <label className="flex items-center justify-between gap-3 text-[14px] text-gray-600 mb-3 cursor-pointer hover:text-black group">
                <div className="flex items-center gap-3">
                  <input
                    type="checkbox"
                    checked={showNewOnly}
                    onChange={toggleNew}
                    className="w-5 h-5 rounded border-gray-300 text-black focus:ring-black cursor-pointer"
                  />
                  <span className="group-hover:font-medium transition-all">New Arrivals</span>
                </div>
                <span className="text-gray-400 text-xs">{newCount}</span>
              </label>
              <label className="flex items-center justify-between gap-3 text-[14px] text-gray-600 mb-2 cursor-pointer hover:text-black group">
                <div className="flex items-center gap-3">
                  <input
                    type="checkbox"
                    checked={showSaleOnly}
                    onChange={toggleSale}
                    className="w-5 h-5 rounded border-gray-300 text-black focus:ring-black cursor-pointer"
                  />
                  <span className="group-hover:font-medium transition-all">On Sale</span>
                </div>
                <span className="text-gray-400 text-xs">{saleCount}</span>
              </label>
            </div>
          </div>
        </div>
      </div>

      {/* =========================================
          2. KONTEN UTAMA (GRID PRODUK)
          ========================================= */}
      <div className="max-w-[1440px] mx-auto px-4 md:px-8 lg:px-12 pt-16">
        
        <h1 className="text-4xl md:text-[56px] font-black tracking-tighter mb-8 capitalize">{categoryTitle.replace('All ', '')}</h1>
        
        {uniqueSubLinks.length > 0 && (
          <div className="flex justify-start gap-6 md:gap-8 text-[13px] md:text-[14px] font-medium text-gray-500 mb-12 border-b border-gray-200 pb-3 overflow-x-auto hide-scrollbar">
            {uniqueSubLinks.map((link, index) => {
              let tabLabel = link.title;
              if (tabLabel.toLowerCase().startsWith('all ')) {
                tabLabel = "All";
              }

              const isActive = link.slug === categorySlug || (categorySlug === parentCategory?.slug && tabLabel === "All");

              return (
                <Link 
                  href={`/shop?category=${encodeURIComponent(link.slug)}`} 
                  key={`${link.slug}-${index}`}
                  className={`whitespace-nowrap transition-all hover:text-black pb-3 ${isActive ? 'text-black font-bold border-b-[3px] border-black -mb-[14px]' : ''}`}
                >
                  {tabLabel}
                </Link>
              );
            })}
          </div>
        )}

        {/* [+] UPGRADE: Jadikan tombol sticky di mobile supaya pelanggan ga perlu scroll balik ke atas */}
        <div className="flex justify-between items-center mb-6 md:mb-8 pb-4 border-b border-gray-100 sticky top-[60px] md:static bg-white/90 backdrop-blur-md z-20 pt-4 md:pt-0">
          <button onClick={() => setIsFilterOpen(true)} className="flex items-center gap-2 font-black text-[11px] md:text-sm uppercase tracking-widest bg-gray-50 md:bg-transparent px-5 py-2 md:p-0 rounded-none hover:opacity-60 transition-all border border-gray-200 md:border-transparent active:scale-95 shadow-sm md:shadow-none">
            <SlidersHorizontal className="w-4 h-4 md:w-5 md:h-5" /> Filters
          </button>
          <span className="text-[10px] md:text-xs font-bold text-gray-500 uppercase tracking-widest">{filteredProducts.length} Products</span>
        </div>

        {/* PERBAIKAN GRID: lg:grid-cols-3 dengan gap-0.5 untuk efek garis batas tipis yang super nempel */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-0.5 transition-all duration-500 bg-white">
          
          {/* IKLAN HERO (MENGAMBIL 2 KOTAK / lg:col-span-2) */}
          {promoAd && promoAd.image && (
            // [+] FIX: min-h dikecilkan di mobile (594px terlalu tinggi & rasio jadi kepanjangan
            // saat lebar layar menyempit ke ~375px), plus minta Sanity CDN crop hotspot+crop-aware
            // server-side (bukan CSS object-position dari hotspot mentah) biar fokus foto benar
            // walau editor sudah nge-crop gambarnya di Studio.
            <div className="col-span-1 sm:col-span-2 lg:col-span-2 relative bg-[#131317] flex flex-col justify-end p-8 md:p-12 overflow-hidden group min-h-[420px] md:min-h-[594px]">
               {/* OPTIMASI NEXT/IMAGE */}
               <Image
                 src={sanityImageUrl(promoAd.mobileImage || promoAd.image, ...PROMO_AD_MOBILE_CROP, 90)}
                 alt={promoAd.title || 'Promo Ad'}
                 fill
                 quality={100}
                 unoptimized // [+] ULTIMATE FIX: Banner Shop super tajam
                 sizes="100vw"
                 className="object-cover mix-blend-screen opacity-80 transition-transform duration-1000 group-hover:scale-105 md:hidden"
               />
               <Image
                 src={sanityImageUrl(promoAd.image, ...PROMO_AD_DESKTOP_CROP, 90)}
                 alt={promoAd.title || 'Promo Ad'}
                 fill
                 quality={100}
                 unoptimized // [+] ULTIMATE FIX: Banner Shop super tajam
                 sizes="66vw"
                 className="object-cover mix-blend-screen opacity-80 transition-transform duration-1000 group-hover:scale-105 hidden md:block"
               />
               <div className="absolute inset-0 bg-gradient-to-t from-black/90 via-black/20 to-transparent pointer-events-none" />
               <div className="relative z-10 max-w-xl text-white">
                 {promoAd.eyebrow && <p className="text-gray-300 text-[11px] font-bold tracking-[0.2em] uppercase mb-4">{promoAd.eyebrow}</p>}
                 <h3 className="text-3xl md:text-5xl font-black uppercase tracking-tighter mb-6 leading-[0.9]">{promoAd.title}</h3>
                 <p className="font-medium mb-10 text-sm md:text-base leading-relaxed opacity-90">{promoAd.description}</p>
                 {promoAd.buttonLink && (
                   <Link href={promoAd.buttonLink} className="inline-block bg-white text-black text-[12px] font-bold tracking-widest uppercase px-10 py-4 hover:bg-gray-200 transition-all shadow-xl">
                     {promoAd.buttonText || 'BUY NOW'}
                   </Link>
                 )}
               </div>
            </div>
          )}

          {/* LIST PRODUK HASIL FILTER */}
          {filteredProducts.slice(0, visibleCount).map((product) => (
             <ProductCard key={product._id} product={product} />
          ))}

          {/* JIKA FILTER KOSONG */}
          {filteredProducts.length === 0 && (
             <div className="col-span-full py-40 text-center flex flex-col items-center">
                <h3 className="text-3xl font-black tracking-tighter uppercase mb-2">No matches found</h3>
                <p className="text-gray-500 text-sm">Try adjusting your filters to find what you're looking for.</p>
             </div>
          )}

          {/* LOAD MORE */}
          {visibleCount < filteredProducts.length && (
            <div className="col-span-full flex flex-col items-center py-12 gap-3">
              <p className="text-[11px] font-bold text-gray-400 uppercase tracking-widest">
                Menampilkan {Math.min(visibleCount, filteredProducts.length)} dari {filteredProducts.length} produk
              </p>
              <button
                onClick={() => setVisibleCount(v => v + PAGE_SIZE)}
                className="px-10 py-4 bg-[#131317] text-white font-black text-[11px] uppercase tracking-[0.2em] hover:bg-black transition-all shadow-md hover:shadow-xl hover:-translate-y-0.5"
              >
                Load More
              </button>
            </div>
          )}
        </div>

      </div>
    </div>
  );
}