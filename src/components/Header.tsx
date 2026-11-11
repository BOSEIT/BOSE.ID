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
import { SUPPORT_TABS } from './SupportChrome';
import { Search, X, ChevronDown } from 'lucide-react';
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
  if (slug === 'why-buy-direct' || slug === 'why-buy-from-pai') return '/about#kenapa-beli';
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

// Ikon HP bose.co.kr (diukur dari screenshot 390px): hamburger tebal 15×13, siluet akun 18×18
function HamburgerBold() {
  return (
    <svg width="15" height="13" viewBox="0 0 15 13" fill="none" aria-hidden="true">
      <path d="M0 1.2h15M0 6.5h15M0 11.8h15" stroke="currentColor" strokeWidth="2.3" />
    </svg>
  );
}
function UserBust() {
  return (
    <svg width="19" height="18" viewBox="0 0 19 18" fill="none" aria-hidden="true">
      <path d="M9.5 1.2a4.3 4.3 0 0 1 4.3 4.3c0 1.9-1.1 3.4-2.6 4 3.5.6 6.2 3 6.6 6.6.1.6-.4 1-1 1H2.2c-.6 0-1.1-.4-1-1 .4-3.6 3.1-6 6.6-6.6-1.5-.6-2.6-2.1-2.6-4a4.3 4.3 0 0 1 4.3-4.3z" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" />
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

  const { cart } = useCartStore();
  const { items: wishlistItems } = useWishlistStore();
  const pathname = usePathname();
  // bose.co.kr menyembunyikan baris pil kategori di HP pada keranjang & pencarian (halaman lain tetap menampilkannya).
  const hideMobilePills = pathname === '/cart' || pathname.startsWith('/search');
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


  // Rapikan submenu: buang "All …"/"Semua" ganda & nama yang sama dengan induknya.
  const cleanKids = (parentTitle: string, parentHref: string, links: string[]) => {
    const used = new Set<string>([parentTitle.toLowerCase()]);
    return links.filter(Boolean).map((l) => ({ label: l, href: makeUrl(l) })).filter((k) => {
      const key = k.label.trim().toLowerCase();
      if (/^(all|semua)\b/.test(key) || k.href === parentHref || used.has(key)) return false;
      used.add(key);
      return true;
    });
  };

  // Amplifier tidak punya menu sendiri (seperti Korea) — dilipat ke Home Theater.
  const isAmp = (t: string) => /amplifier/i.test(t);
  const mainCats = uniqueCats.filter((c) => !isAmp(c.title));
  const hasAmp = uniqueCats.some((c) => isAmp(c.title));

  const navItems: NavItem[] = [
    { label: 'Mega Promo', href: '/shop?filter=sale' },
    ...mainCats.map((c) => {
      const href = `/shop?category=${slugify(c.title)}`;
      const kids = cleanKids(c.title, href, c.links || []);
      if (hasAmp && /home.?theater/i.test(c.title)) kids.push({ label: 'Amplifier', href: '/shop?category=amplifiers' });
      return { label: c.title, href, children: kids.length ? [{ label: 'Semua', href }, ...kids] : undefined };
    }),
    { label: 'Professional', href: 'https://pro.bettersound.id' },
    { label: 'Our Story', href: '/news', children: [
      { label: 'Berita', href: '/news' },
      { label: 'Tentang PAI', href: '/about' },
      { label: 'Toko Kami', href: '/stores' },
      { label: 'Bose Apps', href: '/bose-apps' },
    ] },
    { label: 'Layanan', href: '/faq', children: SUPPORT_TABS },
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
    router.push(`/search?keyword=${encodeURIComponent(searchQuery.trim())}`);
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
            {/* HP: glyph hamburger di (15,16), cari di (45,11) seperti bose.co.kr */}
            <button type="button" aria-label="Buka menu" onClick={() => setDrawerOpen(true)} className="md:hidden absolute left-[7px] top-[8px] p-[8px] text-white hover:opacity-70">
              <HamburgerBold />
            </button>
            <button type="button" aria-label="Cari" onClick={() => setIsSearchOpen((v) => !v)} className="md:hidden absolute left-[37px] top-[3px] p-[6px] text-white hover:opacity-70">
              <Search size={21} strokeWidth={2.2} />
            </button>
            <button type="button" aria-label="Buka menu" onClick={() => setDrawerOpen(true)} className="hidden md:block p-1 text-white hover:opacity-70 transition-opacity">
              <HamburgerIcon size={32} />
            </button>
          </div>

          {/* Logo tengah */}
          <Link href="/" aria-label="Bose Indonesia — Beranda" className="absolute left-1/2 -translate-x-1/2 block w-[135px] h-[16px] md:w-[246px] md:h-[30px]">
            <Image src="/bose-logo.png" alt="Bose" fill priority sizes="(max-width: 768px) 135px, 246px" className="object-contain brightness-0 invert" />
          </Link>

          {/* Kanan */}
          <div className="flex items-center gap-1 md:gap-0">
            <div className="hidden md:flex items-center text-[13px] leading-[22px] mr-[33px] relative top-[2px]">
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
                  <Link href="/join" className="hover:opacity-70">DAFTAR</Link>
                </>
              )}
            </div>
            <button type="button" aria-label="Cari" onClick={() => setIsSearchOpen((v) => !v)} className="hidden md:block p-1 mr-[13px] relative -top-[3px] hover:opacity-70">
              <Search size={24} strokeWidth={1.6} />
            </button>
            <Link href={currentUser ? '/account' : '/login'} aria-label="Akun" className="md:hidden absolute left-[328px] top-[9px] p-[6px] hover:opacity-70">
              <UserBust />
            </Link>
            <button type="button" aria-label={`Keranjang (${totalItems})`} onClick={() => router.push('/cart')}
              className={`absolute md:relative right-[3px] top-[5px] md:right-auto md:top-[2px] p-[6px] md:p-1 md:mr-[32px] transition-transform duration-300 ${isAnimating ? 'scale-125' : 'hover:opacity-70'}`}>
              <span className="md:hidden"><CartIcon size={26} /></span>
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
              const active = isActive(item.href) || (item.label === 'Our Story' && !!item.children?.some((c) => isActive(c.href)));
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
        <nav aria-label="Kategori" className={`md:hidden h-[40px] ${hideMobilePills ? 'hidden' : ''}`}>
          <ul className="h-full flex items-center gap-[17px] overflow-x-auto hide-scrollbar px-[21px]">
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

        {/* ===== PENCARIAN (overlay gaya bose.co.kr: layar redup, kotak cari di tengah y=200, garis bawah putih) ===== */}
        {isSearchOpen && (
          <div className="kr-ui fixed inset-0 z-[110] bg-black/75" role="dialog" aria-modal="true" aria-label="Pencarian"
            onMouseDown={(e) => { if (e.target === e.currentTarget) closeSearch(); }}>
            <button type="button" aria-label="Tutup pencarian" onClick={closeSearch}
              className="absolute top-[8px] right-0 w-[48px] h-[47px] flex items-center justify-center text-white hover:opacity-70">
              <X size={32} strokeWidth={1.1} />
            </button>
            <div className="absolute left-[15px] right-[15px] top-[200px] md:left-1/2 md:right-auto md:-translate-x-1/2 md:w-[740px]">
              <div className="relative">
                <input
                  ref={searchInputRef}
                  type="text"
                  placeholder="Cari"
                  aria-label="Cari produk Bose"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter') goSearch(); if (e.key === 'Escape') closeSearch(); }}
                  className="w-full h-[40px] md:h-[67px] bg-transparent border-0 border-b border-white text-white outline-none placeholder:text-white text-[16px] md:text-[25px] pr-[35px] rounded-none"
                />
                <button type="button" aria-label="Cari" onClick={goSearch} className={`absolute right-0 top-1/2 -translate-y-1/2 text-white hover:opacity-70 ${isSearchingDb ? 'animate-pulse' : ''}`}>
                  <Search size={24} strokeWidth={1.6} />
                </button>
              </div>
              {searchSuggestions.length > 0 && (
                <div className="mt-[18px] max-h-[48vh] overflow-y-auto">
                  <ul>
                    {searchSuggestions.map((prod) => (
                      <li key={prod._id}>
                        <Link href={`/product/${prod.slug || prod._id}`} onClick={closeSearch} className="flex items-center gap-[14px] py-[10px] border-b border-white/15 text-white hover:bg-white/10">
                          <span className="w-[48px] h-[48px] bg-white/90 shrink-0 flex items-center justify-center p-[4px]">
                            {prod.imageUrl && <img src={`${prod.imageUrl}?w=120&auto=format`} alt="" className="w-full h-full object-contain mix-blend-multiply" />}
                          </span>
                          <span className="min-w-0">
                            <span className="block text-[14px] leading-[1.4] line-clamp-1">{prod.name}</span>
                            <span className="block text-[13px] text-white/70 mt-[2px]">Rp {prod.price?.toLocaleString('id-ID')}</span>
                          </span>
                        </Link>
                      </li>
                    ))}
                  </ul>
                  <button type="button" onClick={goSearch} className="mt-[14px] text-[13px] text-white/80 underline underline-offset-4">
                    Lihat semua hasil untuk &quot;{searchQuery}&quot;
                  </button>
                </div>
              )}
            </div>
          </div>
        )}
      </header>

      {/* ===== PANEL SAMPING (HAMBURGER) — dua versi persis bose.co.kr =====
           Desktop (pc_slide_menu): hitam 300px, logo 150×40 (y50), menu rata tengah Poppins 18px ls 1px, putih 50%/aktif putih.
           HP (mobile_slide_menu): hitam 300px, baris login 69px, menu rata kiri 14px tinggi 33px, aktif latar #ddd, panah submenu,
           tombol X 32px di luar panel (x310, y17). */}
      <div className={`kr-ui fixed inset-0 z-[100] ${drawerOpen ? 'visible' : 'invisible pointer-events-none'}`} aria-hidden={!drawerOpen}>
        <div className={`absolute inset-0 bg-black/60 transition-opacity duration-300 ${drawerOpen ? 'opacity-100' : 'opacity-0'}`} onClick={() => setDrawerOpen(false)} />
        <button type="button" aria-label="Tutup menu" onClick={() => setDrawerOpen(false)}
          className={`md:hidden absolute left-[310px] top-[17px] w-[32px] h-[32px] flex items-center justify-center text-white transition-opacity duration-300 ${drawerOpen ? 'opacity-100' : 'opacity-0'}`}>
          <X size={24} strokeWidth={1.4} />
        </button>
        <nav aria-label="Menu utama"
          className={`absolute left-0 top-0 h-full w-[300px] max-w-[85vw] bg-[#181818] text-white overflow-y-auto transition-transform duration-300 ${drawerOpen ? 'translate-x-0' : '-translate-x-full'}`}>
          {/* --- versi HP --- */}
          <div className="md:hidden">
            <div className="h-[69px] px-[20px] flex items-center justify-between">
              <span className="text-[14px] leading-[19px] text-white">{currentUser ? `Halo, ${(currentUser.displayName || currentUser.email || 'Pelanggan').split(' ')[0]}` : 'Silakan masuk dulu.'}</span>
              <Link href={currentUser ? '/account' : '/login'} onClick={() => setDrawerOpen(false)}
                className="h-[24px] px-[12px] flex items-center text-[12px] leading-[12px] text-white">
                {currentUser ? 'Akun saya' : 'Masuk'}
              </Link>
            </div>
            <ul className="mt-[10px]">
              {[{ label: 'HOME', href: '/' } as { label: string; href: string; children?: { label: string; href: string }[] }, ...navItems].map((item) => {
                const active = isActive(item.href) || (item.label === 'Our Story' && !!item.children?.some((c) => isActive(c.href)));
                const open = drawerTab === item.label;
                return (
                  <li key={item.label}>
                    <div className={`relative flex items-center ${active ? 'bg-[#dddddd] text-[#181818]' : 'text-white'}`}>
                      <Link href={item.href} onClick={() => setDrawerOpen(false)} className="flex-1 block pt-[9px] pb-[10px] px-[20px] text-[14px] leading-[14px]">
                        {item.label}
                      </Link>
                      {item.children && item.children.length > 0 && (
                        <button type="button" aria-label={`Sub menu ${item.label}`} aria-expanded={open} onClick={() => setDrawerTab(open ? null : item.label)}
                          className="absolute right-[12px] top-0 h-full w-[36px] flex items-center justify-center">
                          <ChevronDown size={18} strokeWidth={1.3} className={`transition-transform ${open ? 'rotate-180' : ''}`} />
                        </button>
                      )}
                    </div>
                    {open && item.children && (
                      <ul className="bg-[#222] py-[4px]">
                        {item.children.map((c) => (
                          <li key={c.label}>
                            <Link href={c.href} onClick={() => setDrawerOpen(false)} className="block py-[8px] pl-[32px] pr-[20px] text-[13px] leading-[17px] text-[#aaa] hover:text-white">{c.label}</Link>
                          </li>
                        ))}
                      </ul>
                    )}
                  </li>
                );
              })}
            </ul>
          </div>

          {/* --- versi desktop --- */}
          <div className="hidden md:block pt-[40px] pb-[40px]">
            <button type="button" aria-label="Tutup menu" onClick={() => setDrawerOpen(false)}
              className="absolute right-0 top-[8px] w-[48px] h-[47px] flex items-center justify-center text-white/50 hover:text-white">
              <X size={24} strokeWidth={1.3} />
            </button>
            <Link href="/" onClick={() => setDrawerOpen(false)} aria-label="Bose — Beranda" className="relative block mx-auto mt-[10px] w-[150px] h-[40px]">
              <Image src="/bose-logo.png" alt="Bose" fill sizes="150px" className="object-contain brightness-0 invert" />
            </Link>
            <ul className="mt-[16px] text-center">
              {[{ label: 'HOME', href: '/' }, ...navItems].map((item) => (
                <li key={item.label}>
                  <Link href={item.href} onClick={() => setDrawerOpen(false)}
                    className={`font-poppins inline-block py-[6.5px] text-[18px] leading-[30.6px] tracking-[1px] transition-colors ${isActive(item.href) ? 'text-white' : 'text-white/50 hover:text-white'}`}>
                    {item.label}
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        </nav>
      </div>
    </>
  );
}
