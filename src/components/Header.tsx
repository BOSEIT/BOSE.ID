"use client";

/**
 * Header storefront — replika struktur bose.co.kr (diukur langsung dari DOM-nya):
 * Desktop: blok hitam #191919 → baris 89px (hamburger kiri, logo tengah,
 *   MASUK | DAFTAR + cari + keranjang kanan) + baris pil kategori 50px
 *   (Poppins 15px, jarak antar item 64px, pil aktif putih radius penuh,
 *   dropdown putih 160px item 42px).
 * HP: baris 45px (menu+cari kiri, logo tengah, akun+keranjang kanan) +
 *   baris pil 40px yang bisa digeser (11px, pil aktif padding 2×10).
 * Hamburger membuka panel samping hitam 300px berisi seluruh menu.
 */

import Link from 'next/link';
import Image from 'next/image';
import { usePathname, useRouter } from 'next/navigation';
import { Search, User, X, Heart, ChevronDown } from 'lucide-react';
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

type NavItem = { label: string; href: string; children?: { label: string; href: string }[] };

const slugify = (text: string) => text.toString().toLowerCase()
  .replace(/\s+/g, '-').replace(/[^\w-]+/g, '').replace(/--+/g, '-').replace(/^-+/, '').replace(/-+$/, '');

// Sama dengan logika lama: beberapa label menu mengarah ke halaman statis.
const makeUrl = (text: string) => {
  const slug = slugify(text);
  if (slug === 'repair-replacement') return '/service';
  if (slug === 'contact-us') return '/contact-us';
  if (slug === 'why-buy-direct' || slug === 'why-buy-from-pai') return '/why-buy';
  if (slug === 'order-tracking' || slug === 'track-order') return '/track';
  if (slug === 'check-warranty' || slug === 'warranty-check') return '/warranty';
  if (['home', 'work', 'on-the-go', 'fitness', 'tv-movies'].includes(slug)) return `/explore/${slug}`;
  return `/shop?category=${slug}`;
};

const DEFAULT_CATEGORIES = [
  { title: 'Headphones', links: [] as string[] },
  { title: 'Earbuds', links: [] as string[] },
  { title: 'Speakers', links: [] as string[] },
  { title: 'Home Theater', links: [] as string[] },
];

function HamburgerIcon({ size = 30 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 30 30" fill="none" aria-hidden="true">
      <path d="M3 7h24M3 15h24M3 23h24" stroke="currentColor" strokeWidth="1.6" />
    </svg>
  );
}

function CartIcon({ size = 24 }: { size?: number }) {
  // Troli tipis seperti ikon keranjang Bose Korea
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="M2 3h2.6l2.3 11.2a1.5 1.5 0 0 0 1.5 1.2h8.9a1.5 1.5 0 0 0 1.5-1.1L21 7H5.6" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />
      <circle cx="9.5" cy="19.5" r="1.4" fill="currentColor" /><circle cx="17" cy="19.5" r="1.4" fill="currentColor" />
    </svg>
  );
}

export default function Header({ navData: navDataProp }: { navData: any }) {
  // Beberapa halaman (keranjang, checkout, dll.) tidak mengirim navData — ambil sendiri agar menu sama di semua halaman
  const [fetchedNav, setFetchedNav] = useState<any>(null);
  useEffect(() => {
    if (navDataProp) return;
    let alive = true;
    sanityClient.fetch(`*[_type == "navigation"][0]{ shopCategories[]{ title, links }, exploreCol1, exploreCol2, supportLinks }`)
      .then((d) => { if (alive) setFetchedNav(d); }).catch(() => {});
    return () => { alive = false; };
  }, [navDataProp]);
  const navData = navDataProp || fetchedNav;

  const { cart, toggleCart } = useCartStore();
  const { items: wishlistItems } = useWishlistStore();
  const pathname = usePathname();
  const router = useRouter();

  const [currentUser, setCurrentUser] = useState<FirebaseUser | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [drawerTab, setDrawerTab] = useState<string | null>(null);
  const [openDropdown, setOpenDropdown] = useState<string | null>(null);
  const [activeHref, setActiveHref] = useState<string>('/');

  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchSuggestions, setSearchSuggestions] = useState<any[]>([]);
  const [isSearchingDb, setIsSearchingDb] = useState(false);
  const searchInputRef = useRef<HTMLInputElement>(null);

  const [isAnimating, setIsAnimating] = useState(false);
  const totalItems = cart.reduce((t, item) => t + item.quantity, 0);

  // Login anonim (dipakai live chat) dianggap belum login
  useEffect(() => onAuthStateChanged(auth, (u) => setCurrentUser(u && !u.isAnonymous ? u : null)), []);

  // Pil aktif: dibaca dari URL di browser (tanpa useSearchParams agar halaman statis tetap statis)
  useEffect(() => {
    const sync = () => setActiveHref(window.location.pathname + window.location.search);
    const raf = requestAnimationFrame(sync);
    window.addEventListener('popstate', sync);
    return () => { cancelAnimationFrame(raf); window.removeEventListener('popstate', sync); };
  }, [pathname]);

  useEffect(() => {
    if (totalItems <= 0) return;
    const on = setTimeout(() => setIsAnimating(true), 0);
    const off = setTimeout(() => setIsAnimating(false), 400);
    return () => { clearTimeout(on); clearTimeout(off); };
  }, [totalItems]);

  // Pencarian pintar (debounce 300ms)
  useEffect(() => {
    const id = setTimeout(async () => {
      if (searchQuery.trim().length >= 2) {
        setIsSearchingDb(true);
        try {
          const results = await sanityClient.fetch(`
            *[_type == "product" && name match $keyword + "*"] | order(name asc)[0...6] {
              _id, name, price, "slug": slug.current, "imageUrl": images[0].asset->url, status
            }
          `, { keyword: searchQuery.trim() });
          setSearchSuggestions(results);
        } catch (error) {
          console.error('Gagal memuat smart search:', error);
        } finally {
          setIsSearchingDb(false);
        }
      } else {
        setSearchSuggestions([]);
      }
    }, 300);
    return () => clearTimeout(id);
  }, [searchQuery]);

  useEffect(() => {
    if (isSearchOpen) setTimeout(() => searchInputRef.current?.focus(), 100);
  }, [isSearchOpen]);

  useEffect(() => {
    if (!drawerOpen) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setDrawerOpen(false); };
    window.addEventListener('keydown', onKey);
    return () => { document.body.style.overflow = prev; window.removeEventListener('keydown', onKey); };
  }, [drawerOpen]);

  // ---- Susun menu dari Sanity (Navigation) ----
  const categories: { title: string; links?: string[] }[] = (navData?.shopCategories?.length ? navData.shopCategories : DEFAULT_CATEGORIES);
  const seen = new Set<string>();
  const uniqueCats = categories.filter((c) => c?.title && !seen.has(c.title) && seen.add(c.title));

  const exploreLinks: string[] = [...(navData?.exploreCol1 || []), ...(navData?.exploreCol2 || [])];
  const supportLinks: string[] = navData?.supportLinks?.length
    ? navData.supportLinks
    : ['Repair & Replacement', 'Order Tracking', 'Check Warranty', 'Contact Us'];

  const navItems: NavItem[] = [
    { label: 'Mega Promo', href: '/shop?filter=sale' },
    ...uniqueCats.map((c) => {
      const href = `/shop?category=${slugify(c.title)}`;
      const kids = (c.links || []).filter(Boolean).map((l) => ({ label: l, href: makeUrl(l) }));
      return { label: c.title, href, children: kids.length ? [{ label: 'Semua', href }, ...kids] : undefined };
    }),
    ...(exploreLinks.length ? [{ label: 'Explore', href: `/explore/${slugify(exploreLinks[0])}`, children: exploreLinks.map((l) => ({ label: l, href: makeUrl(l) })) }] : []),
    { label: 'Layanan', href: '/service', children: supportLinks.map((l) => ({ label: l, href: makeUrl(l) })) },
  ];

  const isActive = (href: string) => {
    if (href === '/') return pathname === '/';
    const [p, q] = href.split('?');
    if (q) return activeHref === href || activeHref.startsWith(`${p}?${q}&`);
    return pathname === p || pathname.startsWith(`${p}/`);
  };

  const closeSearch = () => { setIsSearchOpen(false); setSearchQuery(''); setSearchSuggestions([]); };
  const goSearch = () => {
    if (!searchQuery.trim()) return;
    router.push(`/shop?q=${encodeURIComponent(searchQuery.trim())}`);
    closeSearch();
  };

  const pillBase = 'font-poppins whitespace-nowrap transition-colors';

  return (
    <>
      <header className="kr-ui relative z-50 w-full bg-[#191919] text-white">
        {/* ===== BARIS ATAS ===== */}
        <div className="relative h-[45px] md:h-[89px] flex items-center justify-between px-[10px] md:px-[20px]">
          {/* Kiri */}
          <div className="flex items-center gap-1 md:gap-0">
            <button type="button" aria-label="Buka menu" onClick={() => setDrawerOpen(true)} className="p-1.5 md:p-1 text-white hover:opacity-70 transition-opacity">
              <span className="md:hidden"><HamburgerIcon size={22} /></span>
              <span className="hidden md:block"><HamburgerIcon size={32} /></span>
            </button>
            <button type="button" aria-label="Cari" onClick={() => setIsSearchOpen((v) => !v)} className="md:hidden p-1.5 text-white hover:opacity-70">
              <Search size={19} strokeWidth={1.8} />
            </button>
          </div>

          {/* Logo tengah */}
          <Link href="/" aria-label="Bose Indonesia — Beranda" className="absolute left-1/2 -translate-x-1/2 block w-[112px] h-[24px] md:w-[192px] md:h-[42px]">
            <Image src="/bose-logo.png" alt="Bose" fill priority sizes="(max-width: 768px) 112px, 192px" className="object-contain brightness-0 invert" />
          </Link>

          {/* Kanan */}
          <div className="flex items-center gap-1 md:gap-0">
            <div className="hidden md:flex items-center text-[13px] leading-[22px] mr-[34px]">
              {currentUser ? (
                <>
                  <Link href="/account" className="hover:opacity-70">AKUN SAYA</Link>
                  <span className="mx-[18px] h-[11px] w-px bg-white/50" aria-hidden="true" />
                  <Link href="/wishlist" className="hover:opacity-70">WISHLIST{wishlistItems.length ? ` (${wishlistItems.length})` : ''}</Link>
                </>
              ) : (
                <>
                  <Link href="/login" className="hover:opacity-70">MASUK</Link>
                  <span className="mx-[18px] h-[11px] w-px bg-white/50" aria-hidden="true" />
                  <Link href="/login" className="hover:opacity-70">DAFTAR</Link>
                </>
              )}
            </div>
            <button type="button" aria-label="Cari" onClick={() => setIsSearchOpen((v) => !v)} className="hidden md:block p-1 mr-[22px] hover:opacity-70">
              <Search size={24} strokeWidth={1.6} />
            </button>
            <Link href={currentUser ? '/account' : '/login'} aria-label="Akun" className="md:hidden p-1.5 hover:opacity-70">
              <User size={21} strokeWidth={1.6} />
            </Link>
            <button type="button" aria-label={`Keranjang (${totalItems})`} onClick={toggleCart}
              className={`relative p-1.5 md:p-1 md:mr-[38px] transition-transform duration-300 ${isAnimating ? 'scale-125' : 'hover:opacity-70'}`}>
              <span className="md:hidden"><CartIcon size={21} /></span>
              <span className="hidden md:block"><CartIcon size={26} /></span>
              {cart.length > 0 && (
                <span className="absolute -top-0.5 -right-0.5 min-w-[16px] h-[16px] px-1 rounded-full bg-white text-[#191919] text-[10px] font-bold leading-[16px] text-center">
                  {cart.length}
                </span>
              )}
            </button>
          </div>
        </div>

        {/* ===== BARIS PIL KATEGORI — DESKTOP ===== */}
        <nav aria-label="Kategori" className="hidden md:block h-[50px]">
          <ul className="h-full flex items-start justify-center gap-[64px] pt-[7px]">
            <li>
              <Link href="/" className={`${pillBase} block text-[15px] leading-[21px] px-[15px] py-[7px] rounded-[50px] ${isActive('/') ? 'bg-white text-[#181818] font-bold' : 'text-white hover:text-white/70 !px-0'}`}>
                HOME
              </Link>
            </li>
            {navItems.map((item) => {
              const active = isActive(item.href);
              return (
                <li key={item.label} className="relative"
                  onMouseEnter={() => setOpenDropdown(item.label)} onMouseLeave={() => setOpenDropdown(null)}>
                  <Link href={item.href} onClick={() => setOpenDropdown(null)}
                    className={`${pillBase} block text-[15px] leading-[21px] py-[7px] rounded-[50px] ${active ? 'bg-white text-[#181818] font-bold px-[15px]' : 'text-white hover:text-white/70'}`}>
                    {item.label}
                  </Link>
                  {item.children && openDropdown === item.label && (
                    <ul className="absolute left-0 top-[35px] z-50 w-[160px] bg-white text-[#181818] shadow-[0_6px_12px_rgba(0,0,0,0.176)] py-0">
                      {item.children.map((c) => (
                        <li key={c.label}>
                          <Link href={c.href} onClick={() => setOpenDropdown(null)}
                            className="font-poppins block text-[14px] leading-[20px] px-[20px] py-[11px] hover:bg-[#f5f5f5] truncate">
                            {c.label}
                          </Link>
                        </li>
                      ))}
                    </ul>
                  )}
                </li>
              );
            })}
          </ul>
        </nav>

        {/* ===== BARIS PIL KATEGORI — HP (geser) ===== */}
        <nav aria-label="Kategori" className="md:hidden h-[40px]">
          <ul className="h-full flex items-center gap-[18px] overflow-x-auto hide-scrollbar px-[15px]">
            <li className="shrink-0">
              <Link href="/" className={`block text-[11px] leading-[19px] rounded-[15px] ${isActive('/') ? 'bg-white text-[#181818] font-bold px-[10px] py-[2px]' : 'text-white/70'}`}>HOME</Link>
            </li>
            {navItems.map((item) => (
              <li key={item.label} className="shrink-0">
                <Link href={item.href}
                  className={`block text-[11px] leading-[19px] rounded-[15px] ${isActive(item.href) ? 'bg-white text-[#181818] font-bold px-[10px] py-[2px]' : 'text-white/70'}`}>
                  {item.label}
                </Link>
              </li>
            ))}
          </ul>
        </nav>

        {/* ===== PANEL PENCARIAN ===== */}
        {isSearchOpen && (
          <div className="absolute top-full inset-x-0 bg-white text-[#181818] shadow-[0_6px_12px_rgba(0,0,0,0.176)] z-50">
            <div className="max-w-[1340px] mx-auto px-[15px] md:px-[20px] py-5 md:py-8">
              <div className="flex items-center gap-3 border-b-2 border-[#181818] pb-3">
                <Search size={22} className={isSearchingDb ? 'text-gray-400 animate-pulse' : ''} />
                <input
                  ref={searchInputRef}
                  type="search"
                  placeholder="Cari produk Bose..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter') goSearch(); if (e.key === 'Escape') closeSearch(); }}
                  className="flex-1 bg-transparent text-[16px] md:text-[20px] outline-none placeholder:text-gray-400"
                />
                <button type="button" aria-label="Tutup pencarian" onClick={closeSearch} className="p-1 hover:opacity-60"><X size={22} /></button>
              </div>
              {searchSuggestions.length > 0 && (
                <div className="mt-4 max-h-[60vh] overflow-y-auto">
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                    {searchSuggestions.map((prod) => (
                      <Link key={prod._id} href={`/product/${prod.slug || prod._id}`} onClick={closeSearch}
                        className="flex items-center gap-3 p-3 border border-[#e4e4e4] hover:border-[#181818] transition-colors">
                        <span className="w-14 h-14 bg-[#f4f4f4] shrink-0 flex items-center justify-center p-1.5">
                          {prod.imageUrl && <img src={`${prod.imageUrl}?w=120&auto=format`} alt="" className="w-full h-full object-contain mix-blend-multiply" />}
                        </span>
                        <span className="min-w-0">
                          <span className="font-poppins block text-[13px] leading-snug line-clamp-2">{prod.name}</span>
                          <span className="block text-[13px] font-bold mt-0.5">Rp {prod.price?.toLocaleString('id-ID')}</span>
                        </span>
                      </Link>
                    ))}
                  </div>
                  <button type="button" onClick={goSearch} className="mt-4 text-[13px] underline underline-offset-4">
                    Lihat semua hasil untuk &quot;{searchQuery}&quot;
                  </button>
                </div>
              )}
            </div>
          </div>
        )}
      </header>

      {/* ===== PANEL SAMPING (HAMBURGER) — hitam 300px seperti bose.co.kr ===== */}
      <div className={`kr-ui fixed inset-0 z-[100] ${drawerOpen ? 'visible' : 'invisible pointer-events-none'}`} aria-hidden={!drawerOpen}>
        <div className={`absolute inset-0 bg-black/50 transition-opacity duration-300 ${drawerOpen ? 'opacity-100' : 'opacity-0'}`} onClick={() => setDrawerOpen(false)} />
        <nav aria-label="Menu utama"
          className={`absolute left-0 top-0 h-full w-[300px] max-w-[85vw] bg-[#181818] text-white shadow-[0_2px_5px_rgba(0,0,0,0.16)] flex flex-col transition-transform duration-300 ${drawerOpen ? 'translate-x-0' : '-translate-x-full'}`}>
          <div className="flex items-center justify-between px-5 h-[60px] border-b border-white/10 shrink-0">
            <span className="relative block w-[110px] h-[24px]">
              <Image src="/bose-logo.png" alt="Bose" fill sizes="110px" className="object-contain object-left brightness-0 invert" />
            </span>
            <button type="button" aria-label="Tutup menu" onClick={() => setDrawerOpen(false)} className="p-1.5 hover:opacity-70"><X size={22} strokeWidth={1.6} /></button>
          </div>
          <div className="flex-1 overflow-y-auto py-3">
            <Link href="/" onClick={() => setDrawerOpen(false)} className="font-poppins block px-5 py-3 text-[17px] hover:bg-white/5">HOME</Link>
            {navItems.map((item) => (
              <div key={item.label} className="border-t border-white/5">
                {item.children ? (
                  <>
                    <button type="button" onClick={() => setDrawerTab(drawerTab === item.label ? null : item.label)}
                      aria-expanded={drawerTab === item.label}
                      className="font-poppins w-full flex items-center justify-between px-5 py-3 text-[17px] text-left hover:bg-white/5">
                      {item.label}
                      <ChevronDown size={18} className={`text-white/60 transition-transform ${drawerTab === item.label ? 'rotate-180' : ''}`} />
                    </button>
                    {drawerTab === item.label && (
                      <ul className="pb-2">
                        {item.children.map((c) => (
                          <li key={c.label}>
                            <Link href={c.href} onClick={() => setDrawerOpen(false)} className="block pl-8 pr-5 py-2 text-[14px] text-[#999] hover:text-white">{c.label}</Link>
                          </li>
                        ))}
                      </ul>
                    )}
                  </>
                ) : (
                  <Link href={item.href} onClick={() => setDrawerOpen(false)} className="font-poppins block px-5 py-3 text-[17px] hover:bg-white/5">{item.label}</Link>
                )}
              </div>
            ))}
          </div>
          <div className="shrink-0 border-t border-white/10 p-5 flex flex-col gap-3 text-[14px]">
            <Link href={currentUser ? '/account' : '/login'} onClick={() => setDrawerOpen(false)} className="flex items-center gap-3 hover:opacity-70">
              <User size={18} strokeWidth={1.6} /> {currentUser ? 'Akun Saya' : 'Masuk / Daftar'}
            </Link>
            <Link href="/wishlist" onClick={() => setDrawerOpen(false)} className="flex items-center gap-3 hover:opacity-70">
              <Heart size={18} strokeWidth={1.6} /> Wishlist ({wishlistItems.length})
            </Link>
          </div>
        </nav>
      </div>
    </>
  );
}
