"use client";

import Link from 'next/link';
import Image from 'next/image'; 
import { useRouter } from 'next/navigation'; // [+] Tambahan Router untuk fitur search
import { Search, User, ShoppingCart, Menu, ChevronLeft, ChevronRight, X, Play, Pause, Heart, ChevronDown } from 'lucide-react';
import { useCartStore } from '../store/cart';
import { useWishlistStore } from '../store/wishlist'; 
import { useState, useEffect, useRef } from 'react';
import { auth } from '@/lib/firebase'; 
import { onAuthStateChanged, User as FirebaseUser } from 'firebase/auth';
import { createClient } from 'next-sanity';

const sanityClient = createClient({
  projectId: process.env.NEXT_PUBLIC_SANITY_PROJECT_ID || '',
  dataset: process.env.NEXT_PUBLIC_SANITY_DATASET || 'production',
  apiVersion: '2024-01-01',
  useCdn: true,
});


export default function Header({ navData }: { navData: any }) {
  const { cart, toggleCart } = useCartStore(); 
  const { items: wishlistItems } = useWishlistStore(); 
  
  // --- STATE FIREBASE AUTH ---
  const [currentUser, setCurrentUser] = useState<FirebaseUser | null>(null);

  // [+] DATA CADANGAN JIKA HALAMAN (SEPERTI CHECKOUT) MENGIRIM navData={null}
  const defaultNavData = {
    shopCategories: [
      { title: "Headphones", links: ["QuietComfort", "Earbuds", "Over-Ear"] },
      { title: "Speakers", links: ["Portable Bluetooth", "Home Theater", "Smart Speakers"] },
      { title: "Audio Sunglasses", links: ["Frames Tempo", "Frames Tenor"] }
    ],
    shopPromo: { badge: "NEW", title: "Lifestyle Collection", imageUrl: "https://images.unsplash.com/photo-1546435770-a3e426bf472b" },
    exploreCol1: ["Stories", "Technology", "Bose Professional"],
    exploreCol2: ["Automotive", "Work", "Contact Us"],
    explorePromo: { badge: "DISCOVER", title: "Bose Stories", imageUrl: "https://images.unsplash.com/photo-1505740420928-5e560c06d30e" },
    supportLinks: ["Product Support", "Repair & Replacement", "Order Tracking", "Check Warranty", "Contact Us"],
    supportPromo: { badge: "SUPPORT", title: "Get Help", imageUrl: "https://images.unsplash.com/photo-1616423640778-28d1b53229bd" }
  };

  const safeNavData = navData || defaultNavData;
  const alerts = safeNavData.announcements || [];

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (user) => {
      setCurrentUser(user);
    });
    return () => unsubscribe();
  }, []);
  
  const [isVisible, setIsVisible] = useState(true);
  // FIX: State lastScrollY dihapus agar tidak lag/render ulang setiap pixel saat scroll
  const [currentAlert, setCurrentAlert] = useState(0);
  const [showAlert, setShowAlert] = useState(true);
  const [isPaused, setIsPaused] = useState(false);
  const [activeMenu, setActiveMenu] = useState<string | null>(null);
  const [activeShopCat, setActiveShopCat] = useState(0);
  
  // [+] STATE UNTUK FITUR SEARCH & MOBILE MENU
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  const [mobileActiveTab, setMobileActiveTab] = useState<string | null>(null); // [+] State Accordion HP
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchSuggestions, setSearchSuggestions] = useState<any[]>([]);
  const [isSearchingDb, setIsSearchingDb] = useState(false);
  const router = useRouter();
  const searchInputRef = useRef<HTMLInputElement>(null);

  // Smart Search (Autocomplete) dengan Debounce
  useEffect(() => {
    const delayDebounceFn = setTimeout(async () => {
      if (searchQuery.trim().length >= 2) {
        setIsSearchingDb(true);
        try {
          // Cari nama produk yang cocok dengan ketikan
          const results = await sanityClient.fetch(`
            *[_type == "product" && name match $keyword + "*"] | order(name asc)[0...6] {
              _id, name, price, "slug": slug.current, "imageUrl": images[0].asset->url, status
            }
          `, { keyword: searchQuery.trim() });
          setSearchSuggestions(results);
        } catch (error) {
          console.error("Gagal memuat smart search:", error);
        } finally {
          setIsSearchingDb(false);
        }
      } else {
        setSearchSuggestions([]);
      }
    }, 300); // Tunda eksekusi 300ms saat user mengetik
    return () => clearTimeout(delayDebounceFn);
  }, [searchQuery]);

  // Focus otomatis ke input search pas dibuka
  useEffect(() => {
    if (isSearchOpen && searchInputRef.current) {
      setTimeout(() => searchInputRef.current?.focus(), 100);
    }
  }, [isSearchOpen]);

  // --- STATE ANIMASI KERANJANG & MINI CART ---
  const [isAnimating, setIsAnimating] = useState(false);
  const [isMiniCartOpen, setIsMiniCartOpen] = useState(false); // [+] State untuk Flyout
  
  // Hitung total kuantitas & total harga semua barang di keranjang
  const totalItems = cart.reduce((total, item) => total + item.quantity, 0);
  const cartTotal = cart.reduce((total, item) => total + ((item.price || 0) * item.quantity), 0); // [+] Perhitungan Total Harga

  // Efek Animasi jika total barang bertambah/berubah
  useEffect(() => {
    if (totalItems > 0) {
      setIsAnimating(true);
      const timer = setTimeout(() => setIsAnimating(false), 400); // Animasi selama 400ms
      return () => clearTimeout(timer);
    }
  }, [totalItems]);

  useEffect(() => {
    // FIX: Gunakan variabel lokal, bukan state, agar super mulus
    let lastScrollValue = window.scrollY;

    const handleScroll = () => {
      const currentScrollY = window.scrollY;
      
      // Jika scroll ke bawah lebih dari 120px -> Sembunyikan Header
      if (currentScrollY > lastScrollValue && currentScrollY > 120) {
        setIsVisible(false);
        setActiveMenu(null);
      } 
      // Jika scroll ke atas (sedikit aja) -> Munculkan Header seketika
      else if (currentScrollY < lastScrollValue) {
        setIsVisible(true);
      }
      
      lastScrollValue = currentScrollY;
    };

    window.addEventListener('scroll', handleScroll, { passive: true });
    return () => window.removeEventListener('scroll', handleScroll);
  }, []); // <-- Dependency dikosongkan agar fungsi hanya dibuat 1 kali

  useEffect(() => {
    if (!showAlert || isPaused) return; 
    const interval = setInterval(() => {
      setCurrentAlert((prev) => (prev + 1) % alerts.length);
    }, 4500);
    return () => clearInterval(interval);
  }, [showAlert, isPaused]);

  const nextAlert = () => setCurrentAlert((prev) => (prev + 1) % alerts.length);
  const prevAlert = () => setCurrentAlert((prev) => (prev === 0 ? alerts.length - 1 : prev - 1));

  const makeUrl = (text: string) => {
    const slug = text.toString().toLowerCase()
      .replace(/\s+/g, '-')           
      .replace(/[^\w\-]+/g, '')       
      .replace(/\-\-+/g, '-')         
      .replace(/^-+/, '')             
      .replace(/-+$/, '');            

    // TAMBAHAN: Link External untuk Repair & Replacement
    if (slug === 'repair-replacement') return '/service';

    // Pengecualian khusus untuk link halaman statis biar gak lari ke /shop
    if (slug === 'contact-us') return '/contact-us';
    if (slug === 'why-buy-direct' || slug === 'why-buy-from-pai') return '/why-buy';
    
    // TAMBAHAN: Arahkan Order Tracking ke halaman pelacakan resi
    if (slug === 'order-tracking' || slug === 'track-order') return '/track';

    // TAMBAHAN: Arahkan Check Warranty ke halaman cek garansi
    if (slug === 'check-warranty' || slug === 'warranty-check') return '/warranty';

    // TAMBAHAN: Deteksi kalau diklik dari menu EXPLORE
    const exploreItems = ['home', 'work', 'on-the-go', 'fitness', 'tv-movies'];

    if (exploreItems.includes(slug)) {
      return `/explore/${slug}`;
    }

    return `/shop?category=${slug}`;
  };

  return (
    <>
      <header className={`w-full font-sans tracking-wide z-50 sticky top-0 bg-white transition-transform duration-500 ease-in-out ${isVisible ? 'translate-y-0' : '-translate-y-full'}`}>
        
        {/* --- ALERT BANNER --- */}
      {showAlert && alerts.length > 0 && (
        <div className="bg-[#b4bec7] text-[#131317] text-[10px] sm:text-[12px] md:text-[14px] text-center py-2 md:py-2.5 px-2 md:px-4 flex justify-between items-center relative z-50 group min-h-[52px] md:min-h-[40px]">
          <div className="flex items-center gap-2 md:gap-5 w-8 md:w-24 opacity-0 group-hover:opacity-100 transition-opacity duration-300">
            <button onClick={() => setIsPaused(!isPaused)} className="hover:opacity-60 transition-opacity">
              {isPaused ? <Play className="w-3 h-3 md:w-5 md:h-5" strokeWidth={1.5} /> : <Pause className="w-3 h-3 md:w-5 md:h-5" strokeWidth={1.5} />}
            </button>
            <button onClick={prevAlert} className="hover:opacity-60 transition-opacity">
              <ChevronLeft className="w-4 h-4 md:w-6 md:h-6" strokeWidth={1.5} />
            </button>
          </div>
          
          {/* [+] UPGRADE: Tinggi kotak dinaikkan jadi 40px di HP agar 2 baris teks bebas bernapas */}
          <div className="flex-1 overflow-hidden relative flex items-center justify-center h-[40px] sm:h-[32px] md:h-6 text-center">
            {alerts.map((alert: { text: string; linkText?: string; linkUrl?: string }, index: number) => {
              let pos = index === currentAlert ? "translate-x-0 opacity-100 z-10" : (index === currentAlert - 1 || (currentAlert === 0 && index === alerts.length - 1)) ? "-translate-x-full opacity-0" : "translate-x-full opacity-0";
              return (
                <div key={index} className={`absolute w-full transition-all duration-700 ease-in-out flex flex-col sm:flex-row justify-center items-center px-1 sm:px-4 ${pos}`}>
                  <span className="font-medium tracking-wide leading-[1.3] line-clamp-2 sm:line-clamp-1">{alert.text}</span>
                  {alert.linkText && (
                    <Link href={alert.linkUrl || '/shop'} className="underline font-bold sm:ml-1.5 hover:text-gray-700 transition-colors mt-0.5 sm:mt-0 shrink-0">{alert.linkText}</Link>
                  )}
                </div>
              )
            })}
          </div>
          
          <div className="flex items-center gap-2 md:gap-5 justify-end w-8 md:w-24">
            <button onClick={nextAlert} className="opacity-0 group-hover:opacity-100 transition-opacity duration-300 hover:opacity-60"><ChevronRight className="w-5 h-5 md:w-6 md:h-6" strokeWidth={1.5} /></button>
            <button onClick={() => setShowAlert(false)} className="hover:opacity-60 transition-opacity"><X className="w-5 h-5 md:w-6 md:h-6" strokeWidth={1.5} /></button>
          </div>
        </div>
      )}

      {/* --- MAIN NAVIGATION --- */}
      {/* [+] UPGRADE: Deep Glassmorphism tebal dan elegan */}
      <div className="bg-white/70 backdrop-blur-3xl relative z-40 border-b border-gray-200/50 shadow-sm">

        <nav className="w-full flex items-center justify-between px-4 md:px-8 lg:px-12 h-[64px] md:h-[72px]">
          
        {/* BAGIAN KIRI: Menu Hamburger + BOSE Logo + Nav Links */}
        <div className="flex items-center gap-4 lg:gap-8 h-full flex-1">
          <button onClick={() => setIsMobileMenuOpen(true)} aria-label="Open Menu" className="md:hidden p-2 -ml-2 hover:opacity-60 transition-opacity active:scale-95"><Menu className="w-6 h-6" /></button>
          
{/* 👇 FIX: Logo Bose Diperkecil EKSTRA Minimalis 👇 */}
          <Link href="/" onMouseEnter={() => setActiveMenu(null)} className="flex-shrink-0 relative w-[70px] sm:w-[85px] h-[20px] md:w-[130px] md:h-[30px] flex items-center">
            <Image 
              src="/bose-logo.png" 
              alt="Bose Logo" 
              fill
              priority
              sizes="(max-width: 768px) 85px, 130px"
              className="object-contain object-left"
            />
          </Link>

            <div className="hidden md:flex gap-8 text-[12px] lg:text-[13px] font-black text-[#131317] tracking-[0.1em] uppercase h-full items-center ml-4">
              <div className="h-full flex items-center cursor-pointer relative group" onMouseEnter={() => setActiveMenu('shop')}>
                <span>Shop</span>
                <span className={`absolute bottom-0 left-0 w-full h-[3px] bg-black transition-transform duration-300 ${activeMenu === 'shop' ? 'scale-x-100' : 'scale-x-0'} origin-left`}></span>
              </div>
              <div className="h-full flex items-center cursor-pointer relative group" onMouseEnter={() => setActiveMenu('explore')}>
                <span>Explore</span>
                <span className={`absolute bottom-0 left-0 w-full h-[3px] bg-black transition-transform duration-300 ${activeMenu === 'explore' ? 'scale-x-100' : 'scale-x-0'} origin-left`}></span>
              </div>
              <div className="h-full flex items-center cursor-pointer relative group" onMouseEnter={() => setActiveMenu('support')}>
                <span>Support</span>
                <span className={`absolute bottom-0 left-0 w-full h-[3px] bg-black transition-transform duration-300 ${activeMenu === 'support' ? 'scale-x-100' : 'scale-x-0'} origin-left`}></span>
              </div>
            </div>
          </div>

          {/* BAGIAN KANAN: Search, Icons, Keranjang, dan PAI */}
          <div className="flex items-center justify-end gap-5 md:gap-6 text-[#131317] flex-1">
            
            {/* [+] TOMBOL SEARCH BARU (Menggantikan input dummy) */}
            <button 
              onClick={() => { setIsSearchOpen(!isSearchOpen); setActiveMenu(null); }} 
              className="p-1 hover:opacity-60 transition-opacity flex items-center gap-2 group"
            >
              <Search className="w-5 h-5 md:w-[22px] md:h-[22px]" strokeWidth={2} />
              <span className="hidden lg:block text-[11px] font-bold uppercase tracking-widest group-hover:underline underline-offset-4">Search</span>
            </button>
            
            {/* Dinamis: Kalau login ke /account, kalau belum ke /login */}
            <Link href={currentUser ? "/account" : "/login"} className="p-1 hidden md:block hover:opacity-60 transition-opacity">
              <User className="w-5 h-5 md:w-6 md:h-6" strokeWidth={1.5} />
            </Link>
            
            {/* Link ke halaman Wishlist dengan Counter */}
            <Link href="/wishlist" className="p-1 hover:opacity-60 transition-opacity hidden md:block relative">
              <Heart className="w-5 h-5 md:w-6 md:h-6" strokeWidth={1.5} />
              {wishlistItems.length > 0 && (
                <span className="absolute -top-1 -right-1 bg-[#131317] text-white text-[10px] w-4 h-4 flex items-center justify-center rounded-full font-bold">
                  {wishlistItems.length}
                </span>
              )}
            </Link>
            
            <button 
              onClick={toggleCart} 
              className={`p-1 relative block transition-all duration-300 ${isAnimating ? 'scale-125' : 'hover:opacity-60 scale-100'}`}
            >
              <ShoppingCart className="w-5 h-5 md:w-6 md:h-6" strokeWidth={1.5} />
              {cart.length > 0 && (
                <span className={`absolute -top-1 -right-1 text-white text-[10px] w-4 h-4 flex items-center justify-center rounded-full font-bold transition-all duration-300 ${isAnimating ? 'bg-red-500 scale-110' : 'bg-[#131317] scale-100'}`}>
                  {cart.length}
                </span>
              )}
            </button>

{/* PAI Sisip Di Pojok Kanan Mentok (FIX: Logo Diperkecil EKSTRA) */}
            <div className="flex items-center pl-2 md:pl-4 border-l-2 border-gray-200 h-4 md:h-5 shrink-0">
              <Link href="/why-buy" className="relative flex items-center hover:opacity-70 transition-opacity w-[30px] sm:w-[35px] md:w-[45px] h-full justify-center">
                <Image 
                  src="/pai.png" 
                  alt="PT Prima Audio Indonesia" 
                  fill
                  sizes="(max-width: 768px) 35px, 45px"
                  className="object-contain object-right" 
                  priority
                />
              </Link>
            </div>
          </div>
        </nav>

        {/* [+] CINEMATIC SMART SEARCH BAR OVERLAY */}
        <div className={`absolute top-full left-0 w-full bg-white/95 backdrop-blur-3xl border-t border-gray-200/50 shadow-2xl transition-all duration-500 z-50 ${isSearchOpen ? 'opacity-100 translate-y-0 visible' : 'opacity-0 -translate-y-4 invisible pointer-events-none'}`}>
          <div className="max-w-[1440px] mx-auto px-4 md:px-12 py-8 flex flex-col gap-4">
            
            {/* Search Input Area */}
            <div className="flex items-center gap-4 border-b-2 border-black pb-4">
              <Search className={`w-6 h-6 md:w-8 md:h-8 ${isSearchingDb ? 'text-blue-500 animate-pulse' : 'text-black'}`} strokeWidth={2.5} />
              <input 
                ref={searchInputRef}
                type="text" 
                placeholder="Search for products..." 
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && searchQuery.trim()) {
                    router.push(`/shop?q=${encodeURIComponent(searchQuery.trim())}`);
                    setIsSearchOpen(false);
                  }
                }}
                className="flex-1 bg-transparent text-2xl md:text-4xl font-black uppercase tracking-tighter text-[#131317] outline-none placeholder:text-gray-300"
              />
              <button onClick={() => { setIsSearchOpen(false); setSearchQuery(''); setSearchSuggestions([]); }} className="text-gray-400 hover:text-black transition-transform hover:rotate-90">
                <X className="w-8 h-8 md:w-10 md:h-10" strokeWidth={1.5} />
              </button>
            </div>

            {/* SMART RECOMMENDATION DROPDOWN */}
            {searchSuggestions.length > 0 && (
              <div className="flex flex-col gap-2 mt-4 animate-in fade-in slide-in-from-top-4 duration-300 max-h-[60vh] overflow-y-auto custom-scrollbar pr-2 pb-6">
                <p className="text-[10px] font-bold uppercase tracking-widest text-gray-400 mb-2">Suggested Products</p>
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                  {searchSuggestions.map((prod) => (
                    <Link 
                      key={prod._id} 
                      href={`/product/${prod.slug || prod._id}`}
                      onClick={() => { setIsSearchOpen(false); setSearchQuery(''); setSearchSuggestions([]); }}
                      className="flex items-center gap-4 p-4 border border-gray-100 hover:border-black bg-white shadow-sm hover:shadow-md transition-all group rounded-none"
                    >
                      <div className="w-16 h-16 bg-gray-50 flex items-center justify-center p-2 shrink-0">
                        {prod.imageUrl ? (
                          <img src={prod.imageUrl} alt={prod.name} className="w-full h-full object-contain mix-blend-multiply group-hover:scale-110 transition-transform" />
                        ) : (
                          <div className="w-8 h-8 bg-gray-200" />
                        )}
                      </div>
                      <div className="flex-1">
                        <h4 className="font-bold text-[13px] text-[#131317] line-clamp-2 leading-snug group-hover:underline underline-offset-2">{prod.name}</h4>
                        <p className="text-[11px] font-black mt-1">Rp {prod.price?.toLocaleString('id-ID')}</p>
                      </div>
                    </Link>
                  ))}
                </div>
                <button 
                  onClick={() => { router.push(`/shop?q=${encodeURIComponent(searchQuery.trim())}`); setIsSearchOpen(false); }}
                  className="mt-6 w-max border-b-2 border-black pb-0.5 text-left font-black text-[11px] uppercase tracking-widest text-[#131317] hover:opacity-60 transition-colors"
                >
                  View all results for "{searchQuery}"
                </button>
              </div>
            )}
          </div>
        </div>

        {/* --- DYNAMIC MEGA MENU --- */}
        <div 
          className={`absolute top-full left-0 w-full bg-white/95 backdrop-blur-2xl border-t border-gray-200/50 shadow-xl transition-all duration-500 overflow-hidden ${activeMenu ? 'max-h-[600px] opacity-100 py-10' : 'max-h-0 opacity-0 py-0'}`} 
          onMouseLeave={() => setActiveMenu(null)}
        >
          {/* PERBAIKAN: Laci dropdown mega menu juga dilebarkan agar seimbang */}
          <div className="w-full px-8 md:px-12 flex">
            {activeMenu === 'shop' && safeNavData?.shopCategories && (
              <>
                <div className="w-[22%] flex flex-col gap-5 pr-8">
                  {safeNavData.shopCategories.map((cat: any, idx: number) => (
                    <div 
                      key={idx} 
                      onMouseEnter={() => setActiveShopCat(idx)} 
                      className={`text-[17px] cursor-pointer w-max transition-all ${activeShopCat === idx ? 'text-black border-b-[2px] border-black pb-0.5 -mb-[2px] font-bold' : 'text-gray-800 hover:text-black'}`}
                    >
                      {cat.title}
                    </div>
                  ))}
                  
                  {/* [+] TAMBAHAN: Tombol View All Products di Desktop */}
                  <div className="pt-4 mt-2 border-t border-gray-200">
                    <Link 
                      href="/shop" 
                      onClick={() => setActiveMenu(null)}
                      className="text-[12px] font-black text-gray-400 uppercase tracking-[0.15em] hover:text-[#131317] transition-colors flex items-center gap-2 group w-max"
                    >
                      View All Products 
                      <ChevronRight size={14} className="group-hover:translate-x-1.5 transition-transform duration-300" strokeWidth={2.5} />
                    </Link>
                  </div>
                </div>
                <div className="w-1/4 flex flex-col gap-4 pl-12 border-l border-gray-300">
                  {safeNavData.shopCategories[activeShopCat]?.links?.map((link: string, i: number) => (
                    <Link
                      href={makeUrl(link)} 
                      key={i} 
                      onClick={() => setActiveMenu(null)}
                      className={`text-[15px] hover:underline w-max ${i === 0 ? 'font-bold text-black mb-2' : 'text-gray-700'}`}
                    >
                      {link}
                    </Link>
                  ))}
                </div>
                {(() => {
                  const promo = safeNavData.shopPromo;
                  const promoEl = (
                    <div className="w-full h-56 bg-gray-100 overflow-hidden relative">
                      <img src={promo?.imageUrl || "https://images.unsplash.com/photo-1546435770-a3e426bf472b"} alt="Promo" className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-700" />
                      <div className="absolute inset-0 bg-black/20"></div>
                      <div className="absolute bottom-4 left-4">
                        {promo?.badge && <span className="bg-white text-black text-[11px] font-bold px-2 py-1 uppercase">{promo.badge}</span>}
                        <h4 className="text-white text-2xl font-black mt-2 uppercase">{promo?.title || "Lifestyle Collection"}</h4>
                      </div>
                    </div>
                  );
                  return promo?.link ? (
                    <Link href={promo.link} onClick={() => setActiveMenu(null)} className="w-2/5 pl-8 relative group ml-auto block">
                      {promoEl}
                    </Link>
                  ) : (
                    <div className="w-2/5 pl-8 relative group ml-auto">
                      {promoEl}
                    </div>
                  );
                })()}
              </>
            )}

            {activeMenu === 'explore' && safeNavData?.exploreCol1 && (
              <>
                <div className="w-1/4 flex flex-col pr-8 border-r border-gray-300">
                  <div className="flex flex-col gap-4 mb-8">
                    {safeNavData.exploreCol1.map((link: string, i: number) => (
                      <Link href={makeUrl(link)} key={i} onClick={() => setActiveMenu(null)} className="text-[17px] text-gray-800 hover:underline w-max">{link}</Link>
                    ))}
                  </div>
                  <div className="flex flex-col gap-4">
                    {safeNavData.exploreCol2?.map((link: string, i: number) => (
                      <Link href={makeUrl(link)} key={i} onClick={() => setActiveMenu(null)} className={`text-[15px] text-gray-500 hover:text-black w-max ${i === 0 ? 'border-b border-gray-300 pb-2 mb-1' : 'hover:underline'}`}>
                        {link}
                      </Link>
                    ))}
                  </div>
                </div>
                {(() => {
                  const promo = safeNavData.explorePromo;
                  const promoEl = (
                    <div className="w-full h-56 bg-gray-100 overflow-hidden relative">
                      <img src={promo?.imageUrl || "https://images.unsplash.com/photo-1505740420928-5e560c06d30e"} className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-700" />
                      <div className="absolute inset-0 bg-black/20"></div>
                      <div className="absolute bottom-4 left-4">
                        {promo?.badge && <span className="bg-white text-black text-[11px] font-bold px-2 py-1 uppercase">{promo.badge}</span>}
                        <h4 className="text-white text-2xl font-black mt-2 uppercase">{promo?.title || "Bose Stories"}</h4>
                      </div>
                    </div>
                  );
                  return promo?.link ? (
                    <Link href={promo.link} onClick={() => setActiveMenu(null)} className="w-2/5 pl-12 relative group ml-auto block">
                      {promoEl}
                    </Link>
                  ) : (
                    <div className="w-2/5 pl-12 relative group ml-auto">
                      {promoEl}
                    </div>
                  );
                })()}
              </>
            )}

            {activeMenu === 'support' && safeNavData?.supportLinks && (
              <>
                <div className="w-1/4 flex flex-col gap-4 pr-8 border-r border-gray-300">
                  {safeNavData.supportLinks.map((link: string, i: number) => (<Link href={makeUrl(link)} key={i} onClick={() => setActiveMenu(null)} className="text-[17px] text-gray-800 hover:underline w-max">{link}</Link>))}
                </div>
                {(() => {
                  const promo = safeNavData.supportPromo;
                  const promoEl = (
                    <div className="w-full h-56 bg-gray-100 overflow-hidden relative">
                      <img src={promo?.imageUrl || "https://images.unsplash.com/photo-1616423640778-28d1b53229bd"} className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-700" />
                      <div className="absolute inset-0 bg-black/20"></div>
                      <div className="absolute bottom-4 left-4">
                        {promo?.badge && <span className="bg-white text-black text-[11px] font-bold px-2 py-1 uppercase">{promo.badge}</span>}
                        <h4 className="text-white text-2xl font-black mt-2 uppercase">{promo?.title || "Get Help"}</h4>
                      </div>
                    </div>
                  );
                  return promo?.link ? (
                    <Link href={promo.link} onClick={() => setActiveMenu(null)} className="w-2/5 pl-12 relative group ml-auto block">
                      {promoEl}
                    </Link>
                  ) : (
                    <div className="w-2/5 pl-12 relative group ml-auto">
                      {promoEl}
                    </div>
                  );
                })()}
              </>
            )}
          </div>
        </div>
      </div>
    </header>

    {/* --- MOBILE NAVIGATION DRAWER (EXCLUSIVE GLASSMORPHISM & FULLSCREEN TAKEOVER) --- */}
    <div className={`md:hidden fixed inset-0 w-full h-[100dvh] z-[100] transition-all duration-700 ease-[cubic-bezier(0.22,1,0.36,1)] ${isMobileMenuOpen ? 'visible opacity-100' : 'invisible opacity-0 pointer-events-none'}`}>
      
      {/* Deep Glassmorphism Background Layer */}
      <div className={`absolute inset-0 bg-[#0a0a0c]/85 backdrop-blur-3xl transition-transform duration-700 ${isMobileMenuOpen ? 'scale-100' : 'scale-105'}`} onClick={() => setIsMobileMenuOpen(false)}></div>
      
      {/* Main Content Overlay - Drops smoothly from top to bottom */}
      <nav className={`absolute top-0 left-0 w-full h-full flex flex-col transition-all duration-700 delay-75 ${isMobileMenuOpen ? 'translate-y-0 opacity-100' : '-translate-y-12 opacity-0'}`}>
        
        {/* Header / Top Bar in Menu */}
        <div className="px-6 py-6 border-b border-white/10 flex justify-between items-center z-20">
          <Image src="/bose-logo.png" alt="Bose Logo" width={110} height={28} className="object-contain brightness-0 invert" />
          <button onClick={() => setIsMobileMenuOpen(false)} aria-label="Close Menu" className="p-2.5 bg-white/5 rounded-full hover:bg-white/20 active:scale-90 transition-all border border-white/10 text-white backdrop-blur-md">
            <X size={20} strokeWidth={2}/>
          </button>
        </div>
        
        {/* Menu Items - Elegant, Spacious, Bold Typography */}
        <div className="flex-1 overflow-y-auto hide-scrollbar py-8 px-6 flex flex-col gap-2">
          
          {/* ACCORDION: SHOP */}
          <div className="border-b border-white/10 pb-4">
            <button onClick={() => setMobileActiveTab(mobileActiveTab === 'shop' ? null : 'shop')} className="w-full flex justify-between items-center py-4 text-[32px] font-black uppercase tracking-tighter text-white group">
              <span className="group-hover:pl-2 transition-all duration-300">Shop</span>
              <ChevronDown className={`w-8 h-8 text-white/50 transition-transform duration-500 ${mobileActiveTab === 'shop' ? 'rotate-180 text-white' : ''}`} />
            </button>
            <div className={`overflow-hidden transition-all duration-500 ease-in-out ${mobileActiveTab === 'shop' ? 'max-h-[1500px] opacity-100 pb-4' : 'max-h-0 opacity-0'}`}>
              <div className="flex flex-col mt-4">
                <Link href="/shop" onClick={() => setIsMobileMenuOpen(false)} className="text-[11px] font-bold text-white/50 uppercase tracking-[0.2em] hover:text-white mb-8 transition-colors flex items-center gap-3">
                  <span className="w-8 h-[1px] bg-white/30"></span> View All Products
                </Link>
                <div className="grid grid-cols-2 gap-x-4 gap-y-6">
                  {safeNavData.shopCategories?.map((cat: any, idx: number) => (
                    <Link href={makeUrl(cat.title)} key={idx} onClick={() => setIsMobileMenuOpen(false)} className="flex items-center gap-4 group">
                      <div className="w-14 h-14 bg-white/5 rounded-2xl flex items-center justify-center shrink-0 p-2.5 border border-white/10 group-hover:border-white/40 group-hover:bg-white/20 backdrop-blur-md transition-all duration-300">
                        {cat.imageUrl && <Image src={cat.imageUrl} alt={cat.title} width={40} height={40} className="object-contain drop-shadow-md group-hover:scale-110 transition-transform" />}
                      </div>
                      <span className="font-bold text-[13px] text-white/80 leading-tight group-hover:text-white transition-colors">{cat.title}</span>
                    </Link>
                  ))}
                </div>
              </div>
            </div>
          </div>

          {/* ACCORDION: EXPLORE */}
          <div className="border-b border-white/10 pb-4">
            <button onClick={() => setMobileActiveTab(mobileActiveTab === 'explore' ? null : 'explore')} className="w-full flex justify-between items-center py-4 text-[32px] font-black uppercase tracking-tighter text-white group">
              <span className="group-hover:pl-2 transition-all duration-300">Explore</span>
              <ChevronDown className={`w-8 h-8 text-white/50 transition-transform duration-500 ${mobileActiveTab === 'explore' ? 'rotate-180 text-white' : ''}`} />
            </button>
            <div className={`overflow-hidden transition-all duration-500 ease-in-out ${mobileActiveTab === 'explore' ? 'max-h-[1000px] opacity-100 mb-4' : 'max-h-0 opacity-0'}`}>
              <div className="flex flex-col gap-5 mt-4 pl-4 border-l-2 border-white/10 ml-2">
                {safeNavData.exploreCol1?.map((link: string, i: number) => (
                  <Link href={makeUrl(link)} key={i} onClick={() => setIsMobileMenuOpen(false)} className="text-[18px] font-bold text-white/70 hover:text-white transition-colors">{link}</Link>
                ))}
                <div className="border-t border-white/10 my-2 w-1/3"></div>
                {safeNavData.exploreCol2?.map((link: string, i: number) => (
                  <Link href={makeUrl(link)} key={`col2-${i}`} onClick={() => setIsMobileMenuOpen(false)} className="text-[14px] font-medium text-white/40 hover:text-white transition-colors">{link}</Link>
                ))}
              </div>
            </div>
          </div>

          {/* ACCORDION: SUPPORT */}
          <div className="border-b border-white/10 pb-4">
            <button onClick={() => setMobileActiveTab(mobileActiveTab === 'support' ? null : 'support')} className="w-full flex justify-between items-center py-4 text-[32px] font-black uppercase tracking-tighter text-white group">
              <span className="group-hover:pl-2 transition-all duration-300">Support</span>
              <ChevronDown className={`w-8 h-8 text-white/50 transition-transform duration-500 ${mobileActiveTab === 'support' ? 'rotate-180 text-white' : ''}`} />
            </button>
            <div className={`overflow-hidden transition-all duration-500 ease-in-out ${mobileActiveTab === 'support' ? 'max-h-[1000px] opacity-100 mb-4' : 'max-h-0 opacity-0'}`}>
              <div className="flex flex-col gap-5 mt-4 pl-4 border-l-2 border-white/10 ml-2">
                {safeNavData.supportLinks?.map((link: string, i: number) => (
                  <Link href={makeUrl(link)} key={i} onClick={() => setIsMobileMenuOpen(false)} className="text-[18px] font-bold text-white/70 hover:text-white transition-colors">{link}</Link>
                ))}
              </div>
            </div>
          </div>
          
          {/* Bottom Action Buttons (Glass Cards) */}
          <div className="mt-auto pt-12 flex flex-col gap-4 pb-8">
            <Link href={currentUser ? "/account" : "/login"} onClick={() => setIsMobileMenuOpen(false)} className="flex items-center gap-5 bg-white/5 p-4 rounded-2xl border border-white/10 hover:border-white/30 hover:bg-white/10 backdrop-blur-md transition-all group">
              <div className="w-10 h-10 bg-white/10 rounded-full flex items-center justify-center text-white shadow-inner group-hover:scale-110 transition-transform"><User size={18} strokeWidth={2} /></div> 
              <span className="text-[14px] font-bold uppercase tracking-widest text-white">{currentUser ? 'My Account' : 'Sign In / Register'}</span>
            </Link>
            <Link href="/wishlist" onClick={() => setIsMobileMenuOpen(false)} className="flex items-center gap-5 bg-white/5 p-4 rounded-2xl border border-white/10 hover:border-white/30 hover:bg-white/10 backdrop-blur-md transition-all group">
              <div className="w-10 h-10 bg-white/10 rounded-full flex items-center justify-center text-white shadow-inner group-hover:scale-110 transition-transform"><Heart size={18} strokeWidth={2} /></div> 
              <span className="text-[14px] font-bold uppercase tracking-widest text-white">Wishlist ({wishlistItems.length})</span>
            </Link>
          </div>
        </div>
      </nav>
    </div>
  </>
  );
}