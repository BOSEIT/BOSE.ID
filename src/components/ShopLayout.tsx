"use client";

import { useState, useMemo } from 'react';
import Link from '@/components/AppLink';
import { ChevronDown, ChevronUp, SlidersHorizontal, X } from 'lucide-react';
import ProductCard from './ProductCard';
import { Product } from '../types'; // <-- IMPORT TIPE DATA PRODUCT
import { sanityImageUrl } from '@/lib/sanityImage';


interface ShopLayoutProps {
  products: Product[];
  categoryTitle: string;
  categorySlug: string;
  parentCategory: { title: string, slug: string } | null;
  subLinks: { title: string, slug: string }[];
  promoAd: any;
  promoBanner?: { desktop: string; mobile?: string; alt?: string } | null;
  initialFilter?: string;
  navCategories?: string[];
}

const PAGE_SIZE = 12;

export default function ShopLayout({ products, categoryTitle, categorySlug, parentCategory, subLinks, promoAd, promoBanner = null, initialFilter = '', navCategories = [] }: ShopLayoutProps) {
  const [isFilterOpen, setIsFilterOpen] = useState(false);
  const [openFilterGroups, setOpenFilterGroups] = useState<string[]>(['category', 'features', 'activity', 'new']);
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);

  // Daftar Kategori Utama (Bisa disesuaikan dengan CMS)
  // Kategori utama diambil dari menu Navigation di Sanity (tidak ada lagi kategori kosong yang ditulis manual)
  const mainCategories = navCategories.length ? Array.from(new Set(navCategories)) : ['Headphones', 'Earbuds', 'Speakers', 'Home Theater'];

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
    // Mega Promo = harga coret aktif dan tanggal promo (jika diisi) belum lewat
    if (showSaleOnly && !(p.originalPrice && p.originalPrice > p.price && (!p.promoEndDate || new Date(p.promoEndDate) > new Date()))) return false;
    return true;
  });

  type SortKey = 'newest' | 'price-asc' | 'price-desc' | 'discount' | 'name';
  const [sortBy, setSortBy] = useState<SortKey>('newest');
  const pct = (p: Product) => (p.originalPrice && p.originalPrice > p.price ? (p.originalPrice - p.price) / p.originalPrice : 0);
  const sortedProducts = useMemo(() => {
    const list = [...filteredProducts];
    if (sortBy === 'price-asc') list.sort((a, b) => a.price - b.price);
    if (sortBy === 'price-desc') list.sort((a, b) => b.price - a.price);
    if (sortBy === 'discount') list.sort((a, b) => pct(b) - pct(a));
    if (sortBy === 'name') list.sort((a, b) => a.name.localeCompare(b.name));
    return list; // 'newest' = urutan dari server
  }, [filteredProducts, sortBy]);
  const activeFilterCount = selectedFeatures.length + selectedActivities.length + (showNewOnly ? 1 : 0) + (showSaleOnly ? 1 : 0);

  // Banner kategori: pakai gambar promo kategori dari Sanity bila ada
  const heroTitle = categoryTitle.replace(/^All /, '');
  const heroImageDesktop = promoAd?.image ? sanityImageUrl(promoAd.image, 2880, 1198, 85) : '';
  const heroImageMobile = promoAd?.image ? sanityImageUrl(promoAd.mobileImage || promoAd.image, 780, 648, 85) : '';
  const heroSubtitle = promoAd?.description || promoAd?.title || '';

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
        className={`fixed inset-0 bg-black/50 z-[60] transition-all duration-500 ease-in-out ${isFilterOpen ? 'opacity-100 visible' : 'opacity-0 invisible'}`}
        onClick={() => setIsFilterOpen(false)}
      />

      {/* [+] UPGRADE: Deep Glassmorphism & Max-width 350px */}
      <div className={`fixed top-0 left-0 h-full w-[85vw] max-w-[350px] kr-ui bg-white border-r border-[#e4e4e4] z-[70] shadow-[0_2px_12px_rgba(0,0,0,0.12)] transform transition-transform duration-500 ease-in-out flex flex-col ${isFilterOpen ? 'translate-x-0' : '-translate-x-full'}`}>
        <div className="flex justify-between items-center p-6 md:p-8 border-b border-gray-200/50 sticky top-0 bg-transparent z-10 shrink-0">
           <span className="font-poppins text-[20px] font-bold text-[#181818]">Filter</span>
           <button onClick={() => setIsFilterOpen(false)} className="p-2 hover:bg-gray-100 rounded-full transition-colors"><X className="w-6 h-6" /></button>
        </div>

        <div className="p-8">
          {/* FILTER KATEGORI (OTOMATIS MENGARAH KE "ALL" SUB-CATEGORY) */}
          <div className="border-b border-gray-200 py-6">
            <button onClick={() => toggleGroup('category')} className="w-full flex justify-between items-center text-[15px] font-bold text-[#181818]">
              Kategori {openFilterGroups.includes('category') ? <ChevronUp className="w-4 h-4 text-gray-500" /> : <ChevronDown className="w-4 h-4 text-gray-500" />}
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
                <button onClick={() => toggleGroup('features')} className="w-full flex justify-between items-center text-[15px] font-bold text-[#181818]">
                  Fitur {openFilterGroups.includes('features') ? <ChevronUp className="w-4 h-4 text-gray-500" /> : <ChevronDown className="w-4 h-4 text-gray-500" />}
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
                <button onClick={() => toggleGroup('activity')} className="w-full flex justify-between items-center text-[15px] font-bold text-[#181818]">
                  Aktivitas {openFilterGroups.includes('activity') ? <ChevronUp className="w-4 h-4 text-gray-500" /> : <ChevronDown className="w-4 h-4 text-gray-500" />}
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
            <button onClick={() => toggleGroup('new')} className="w-full flex justify-between items-center text-[15px] font-bold text-[#181818]">
              Baru & Promo {openFilterGroups.includes('new') ? <ChevronUp className="w-4 h-4 text-gray-500" /> : <ChevronDown className="w-4 h-4 text-gray-500" />}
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
                  <span className="group-hover:font-medium transition-all">Produk baru</span>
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
                  <span className="group-hover:font-medium transition-all">Sedang promo</span>
                </div>
                <span className="text-gray-400 text-xs">{saleCount}</span>
              </label>
            </div>
          </div>
        </div>
      </div>

      {/* =========================================
          2. KONTEN UTAMA — pola halaman kategori bose.co.kr
          Banner 1440×599 (judul Poppins 60px), tab kotak 51px, sortir kanan, grid 4×302 jarak 30.
          ========================================= */}
      {promoBanner ? (
        /* Halaman promo bose.co.kr: banner gambar penuh 1440×450 (HP 390×457), teks sudah di dalam gambar */
        <section aria-label={heroTitle} className="bg-[#0e0a07]">
          <h1 className="sr-only">{heroTitle}</h1>
          <picture>
            {promoBanner.mobile && <source media="(max-width: 767px)" srcSet={`${promoBanner.mobile}?w=780&auto=format`} />}
            <img src={`${promoBanner.desktop}?w=2880&auto=format`} alt={promoBanner.alt || heroTitle}
              className="block w-full aspect-[390/457] md:aspect-[1440/450] object-cover" />
          </picture>
        </section>
      ) : (
      <section aria-label={heroTitle} className="relative h-[324px] md:h-[599px] bg-[#181818] overflow-hidden">
        {heroImageDesktop && (
          <>
            <img src={heroImageMobile || heroImageDesktop} alt="" className="absolute inset-0 w-full h-full object-cover md:hidden" />
            <img src={heroImageDesktop} alt="" className="absolute inset-0 w-full h-full object-cover hidden md:block" />
          </>
        )}
        <div className="absolute inset-0 bg-[rgba(0,0,0,0.15)]" />
        <div className="relative h-full flex flex-col items-center justify-end text-center text-white px-[20px] pb-[48px] md:pb-[96px]">
          <h1 className="font-poppins text-[30px] leading-[33px] md:text-[60px] md:leading-[66px] font-bold uppercase">{heroTitle}</h1>
          {heroSubtitle && <p className="text-[15px] leading-[18px] md:text-[18px] md:leading-[21.6px] mt-[14px] md:mt-[11px]">{heroSubtitle}</p>}
        </div>
      </section>
      )}

      <div className={`max-w-[1340px] mx-auto px-[15px] md:px-[20px] ${promoBanner ? 'pt-[28px] md:pt-[36px]' : 'pt-[30px] md:pt-[80px]'}`}>
        {uniqueSubLinks.length > 0 && (
          <div className="grid grid-cols-3 md:[grid-template-columns:repeat(var(--tabs),minmax(0,1fr))] border-l border-t border-[#181818]" style={{ ['--tabs' as string]: Math.min(uniqueSubLinks.length, 6) }}>
            {uniqueSubLinks.map((link, index) => {
              let tabLabel = link.title;
              if (tabLabel.toLowerCase().startsWith('all ')) tabLabel = 'Semua';
              const isActive = link.slug === categorySlug || (categorySlug === parentCategory?.slug && tabLabel === 'Semua');
              return (
                <Link
                  href={`/shop?category=${encodeURIComponent(link.slug)}`}
                  key={`${link.slug}-${index}`}
                  aria-current={isActive ? 'page' : undefined}
                  className={`h-[44px] md:h-[51px] flex items-center justify-center px-2 text-center border-r border-b border-[#181818] text-[13px] leading-[1.25] md:text-[17px] transition-colors ${isActive ? 'bg-[#181818] text-white' : 'bg-white text-[#181818] hover:bg-[#f4f4f4]'}`}
                >
                  <span className="line-clamp-2">{tabLabel}</span>
                </Link>
              );
            })}
          </div>
        )}

        <div className={`flex justify-between items-center ${promoBanner ? 'mb-[29px] md:mb-[20px]' : 'mt-[14px] md:mt-[30px] mb-[26px] md:mb-[22px]'}`}>
          <button onClick={() => setIsFilterOpen(true)} className={`${promoBanner ? 'invisible' : ''} flex items-center gap-[6px] text-[14px] md:text-[16px] text-[#181818] hover:opacity-60`}>
            <SlidersHorizontal className="w-[16px] h-[16px]" strokeWidth={1.6} /> Filter
            {activeFilterCount > 0 && <span className="ml-1 min-w-[18px] h-[18px] px-1 rounded-full bg-[#181818] text-white text-[11px] leading-[18px] text-center">{activeFilterCount}</span>}
            <span className="ml-2 text-[#999] text-[13px]">{filteredProducts.length} produk</span>
          </button>
          <label className="relative flex items-center">
            <span className="sr-only">Urutkan</span>
            <select value={sortBy} onChange={(e) => { setSortBy(e.target.value as SortKey); resetVisible(); }}
              className="appearance-none bg-transparent text-[16px] md:text-[18px] text-[#181818] pr-[34px] md:pr-[60px] cursor-pointer outline-none">
              <option value="newest">Terbaru</option>
              <option value="price-asc">Harga terendah</option>
              <option value="price-desc">Harga tertinggi</option>
              <option value="discount">Diskon terbesar</option>
              <option value="name">Nama A–Z</option>
            </select>
            <svg className="pointer-events-none absolute right-0 top-1/2 -translate-y-1/2" width="10" height="6" viewBox="0 0 10 6" aria-hidden="true"><path d="M0 0h10L5 6z" fill="#888" /></svg>
          </label>
        </div>

        <div className="kr-ui grid grid-cols-2 lg:grid-cols-4 gap-x-[15px] md:gap-x-[30px] gap-y-[44px] md:gap-y-[56px] bg-white">
          {sortedProducts.slice(0, visibleCount).map((product) => (
            <ProductCard key={product._id} product={product} variant="list" />
          ))}

          {filteredProducts.length === 0 && (
            <div className="col-span-full py-32 text-center">
              <p className="text-[20px] font-bold text-[#181818]">Produk tidak ditemukan</p>
              <p className="text-[#757575] text-[14px] mt-2">Coba ubah atau hapus filter yang dipilih.</p>
            </div>
          )}
        </div>

        {visibleCount < filteredProducts.length && (
          <div className="flex flex-col items-center pt-[60px] gap-3">
            <button
              onClick={() => setVisibleCount(v => v + PAGE_SIZE)}
              className="min-w-[240px] h-[50px] border border-[#181818] text-[15px] text-[#181818] hover:bg-[#181818] hover:text-white transition-colors"
            >
              Lihat lebih banyak ({Math.min(visibleCount, filteredProducts.length)}/{filteredProducts.length})
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
