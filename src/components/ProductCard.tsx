"use client";

/**
 * Kartu produk — replika kartu bose.co.kr (ukuran diambil dari DOM-nya):
 * Desktop: foto persegi (303px pada lebar 1440), label pojok merah radius 3px,
 *   strip bawah rgba(33,33,33,.64) tinggi 33px / teks 12px, kotak warna kecil,
 *   nama Poppins 15px, harga coret 11.2px 50%, persen #fe5356 + harga 16px bold,
 *   hitung mundur 17px, label bawah setinggi 23px.
 * HP: nama 13px & harga 15px rata tengah, strip 28px.
 * Hover (desktop): foto kedua, label pojok & strip menghilang, ikon wishlist/keranjang muncul.
 */

import { PremiumToast } from '@/lib/premiumAlert';
import { useState, useEffect } from 'react';
import Link from '@/components/AppLink';
import { Heart, ShoppingCart, GitCompare } from 'lucide-react';
import { useCartStore } from '../store/cart';
import { useWishlistStore } from '../store/wishlist';
import { useCompareStore } from '../store/compare';
import { Product } from '../types';
import { canAddToCart, useHiddenProducts } from '@/lib/webStatus';
import { db } from '@/lib/firebase';
import { collection, query, where, getCountFromServer } from 'firebase/firestore';
import { cleanHighlight } from '@/lib/features';

function ClockIcon() {
  return (
    <svg width="17" height="17" viewBox="0 0 24 24" fill="none" aria-hidden="true" className="shrink-0">
      <circle cx="12" cy="12" r="9.5" stroke="currentColor" strokeWidth="1.6" />
      <path d="M12 6.5V12l3.5 2" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
    </svg>
  );
}

export const KR_TAG = {
  dark: 'bg-[#1a1a1a] border-[#1a1a1a] text-white',
  blue: 'bg-[#5b9fd6] border-[#5b9fd6] text-white',
  red: 'bg-white border-[#e60012] text-[#e60012]',
  gray: 'bg-[#9b9b9b] border-[#9b9b9b] text-white',
};

export function KrTag({ text, tone }: { text: string; tone: keyof typeof KR_TAG }) {
  return (
    <span className={`font-poppins inline-flex items-center h-[23px] px-[8px] border text-[12px] font-semibold leading-none uppercase tracking-[0.02em] ${KR_TAG[tone]}`}>
      {text}
    </span>
  );
}

/** Hitung ulasan (hanya varian "list" — seperti ikon komentar + angka di halaman kategori Korea) */
function useReviewCount(productId: string, enabled: boolean) {
  const [count, setCount] = useState<number | null>(null);
  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    getCountFromServer(query(collection(db, 'reviews'), where('productId', '==', productId)))
      .then((snap) => { if (alive) setCount(snap.data().count); })
      .catch(() => {});
    return () => { alive = false; };
  }, [productId, enabled]);
  return count;
}

/**
 * variant "home": kartu di homepage (NEW PRODUCT) — nama 15px, harga 16px.
 * variant "list": kartu di halaman kategori — merek "BOSE" 14.4px, nama Poppins 18px,
 *   harga 20px, persen #d70902, harga coret 14px, baris ulasan + keranjang; rata kiri juga di HP.
 */
export default function ProductCard({ product, variant = 'home' }: { product: Product; variant?: 'home' | 'list' }) {
  const isList = variant === 'list';
  const reviewCount = useReviewCount(product._id, isList);
  const { addToCart } = useCartStore();
  const { items: wishlistItems, toggleWishlist } = useWishlistStore();
  const { items: compareItems, toggle: toggleCompare } = useCompareStore();
  const [activeVariant, setActiveVariant] = useState(0);
  const hidden = useHiddenProducts();

  const currentVariant = product.variants?.[activeVariant];
  const rawDisplayImage = currentVariant?.imageUrls?.[0] || product.images?.[0] || product.imageUrl;
  const rawHoverImage = currentVariant?.imageUrls?.[1] || product.images?.[1] || rawDisplayImage;
  const displayImage = rawDisplayImage ? `${rawDisplayImage}?w=700&q=90&auto=format` : '';
  const hoverImage = rawHoverImage ? `${rawHoverImage}?w=700&q=90&auto=format` : '';

  const isPreorder = product.status === 'preorder';
  const validSlug = typeof product.slug === 'object' ? (product.slug as any)?.current : product.slug;
  const href = `/product/${validSlug || '#'}`;
  const isLiked = wishlistItems?.some((item) => item.id === product._id) || false;
  const isCompared = compareItems?.some((item) => item.id === product._id) || false;

  const isPromoValid = product.promoEndDate ? new Date(product.promoEndDate) > new Date() : true;
  const hasDiscount = Boolean(isPromoValid && product.originalPrice && product.originalPrice > product.price);
  const discountPercent = hasDiscount && product.originalPrice
    ? Math.round(((product.originalPrice - product.price) / product.originalPrice) * 100) : 0;

  // Hitung mundur hanya untuk promo yang berakhir ≤ 7 hari lagi (dihitung di client)
  const [countdown, setCountdown] = useState('');
  useEffect(() => {
    if (!hasDiscount || !product.promoEndDate) return;
    const end = new Date(product.promoEndDate).getTime();
    const tick = () => {
      const diff = end - Date.now();
      if (diff <= 0 || diff > 7 * 86400000) { setCountdown(''); return; }
      const d = Math.floor(diff / 86400000);
      const h = Math.floor((diff % 86400000) / 3600000);
      const m = Math.floor((diff % 3600000) / 60000);
      const s = Math.floor((diff % 60000) / 1000);
      const pad = (n: number) => String(n).padStart(2, '0');
      setCountdown(`${d > 0 ? `${d} hari ` : ''}${pad(h)}:${pad(m)}:${pad(s)}`);
    };
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [hasDiscount, product.promoEndDate]);
  const isFlashSale = countdown !== '';

  // Label pojok merah: hanya dari data asli produk
  const highlightText = cleanHighlight(product.cardHighlight);
  const cornerBadge = isPreorder ? 'PRE-ORDER' : product.isNewItem ? 'BARU' : null;

  const tags: { text: string; tone: keyof typeof KR_TAG }[] = [];
  if (product.isNewItem) tags.push({ text: 'NEW', tone: 'dark' });
  const isSoldOut = product.status === 'out-of-stock';
  if (isFlashSale) tags.push({ text: 'TIME SALE', tone: 'red' });
  (product.cardTags || []).forEach((t) => {
    if (t === 'best') tags.push({ text: 'BEST', tone: 'blue' });
    if (t === 'pick') tags.push({ text: 'PILIHAN', tone: 'red' });
    if (t === 'hot') tags.push({ text: 'HOT', tone: 'red' });
  });
  if (isSoldOut) tags.push({ text: 'SOLDOUT', tone: 'gray' });

  const handleAddToCart = async (e: React.MouseEvent) => {
    e.preventDefault();
    const colorName = currentVariant?.colorName || 'Standard';
    if (isSoldOut || !(await canAddToCart(product._id, colorName, product.status === 'preorder'))) {
      PremiumToast.fire({ icon: 'info', toast: true, position: 'top-end', timer: 3000, showConfirmButton: false, title: `${colorName} sedang tidak tersedia` });
      return;
    }
    addToCart({ id: `${product._id}-${colorName}`, name: product.name, price: product.price, image: displayImage, quantity: 1, color: colorName });
    PremiumToast.fire({
      icon: undefined, toast: true, position: 'top-end', timer: 3500, showConfirmButton: false, background: '#181818',
      customClass: { popup: '!rounded-none !p-0 !mt-24 !mr-4' },
      html: `<div style="display:flex;align-items:center;gap:10px;padding:12px;width:min(300px,calc(100vw - 2rem));box-sizing:border-box;color:#fff;font-size:12px;">
        <img src="${displayImage}" style="width:40px;height:40px;object-fit:contain;background:#f4f4f4;" alt="" />
        <span style="flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">Masuk keranjang: ${product.name}</span>
        <a href="/cart" style="color:#fff;font-weight:700;text-decoration:underline;white-space:nowrap;">Lihat</a></div>`,
    });
  };

  const handleCompare = (e: React.MouseEvent) => {
    e.preventDefault();
    if (!isCompared && compareItems.length >= 3) {
      PremiumToast.fire({ icon: undefined, toast: true, position: 'top-end', timer: 3000, showConfirmButton: false, background: '#181818',
        customClass: { popup: '!rounded-none !p-0 !mt-24 !mr-4' }, html: `<div style="padding:12px;color:#fff;font-size:12px;">Maksimal 3 produk untuk dibandingkan.</div>` });
      return;
    }
    toggleCompare({ id: product._id, name: product.name, price: product.price, originalPrice: product.originalPrice, image: displayImage,
      slug: validSlug || '', category: product.category, filterFeatures: (product.filterFeatures || []).map((f) => ({ title: f })) });
  };

  const iconBtn = 'w-[34px] h-[34px] flex items-center justify-center rounded-full bg-white/90 shadow-sm hover:bg-white transition';

  if (hidden.has(product._id)) return null;

  return (
    <div className="kr-ui group w-full">
      {/* FOTO */}
      <div className="relative w-full aspect-square bg-[#f4f4f4] overflow-hidden">
        <Link href={href} className="absolute inset-0" aria-label={product.name}>
          {displayImage ? (
            <>
              <img src={displayImage} alt={product.name} loading="lazy"
                className="absolute inset-0 w-full h-full object-contain p-[4%] mix-blend-multiply transition-opacity duration-500 md:group-hover:opacity-0" />
              <img src={hoverImage} alt="" loading="lazy" aria-hidden="true"
                className="absolute inset-0 w-full h-full object-contain p-[4%] mix-blend-multiply opacity-0 transition-opacity duration-500 md:group-hover:opacity-100" />
            </>
          ) : (
            <span className="absolute inset-0 flex items-center justify-center text-[12px] text-[#999]">Tidak ada foto</span>
          )}
        </Link>

        {cornerBadge && (
          <span className="absolute top-[3px] left-[3px] z-10 bg-[#ff0000] text-white text-[10px] md:text-[10.6px] leading-[17px] md:leading-[18px] p-[3px] md:p-[4.5px] rounded-[3px] pointer-events-none transition-opacity duration-300 md:group-hover:opacity-0">
            {cornerBadge}
          </span>
        )}

        {highlightText && (
          <div className="absolute inset-x-0 bottom-0 z-10 h-[28px] md:h-[33px] bg-[rgba(33,33,33,0.64)] text-white text-[12px] leading-[20px] md:leading-[20.6px] p-[4px] md:p-[6px] text-center truncate pointer-events-none transition-opacity duration-300 md:group-hover:opacity-0">
            {highlightText}
          </div>
        )}

        {/* Aksi cepat — muncul saat hover (desktop) */}
        <div className="hidden md:flex absolute top-[10px] right-[10px] z-20 flex-col gap-[6px] opacity-0 translate-x-1 group-hover:opacity-100 group-hover:translate-x-0 transition-all duration-300">
          <button type="button" aria-label={isLiked ? 'Hapus dari wishlist' : 'Simpan ke wishlist'} className={iconBtn}
            onClick={(e) => { e.preventDefault(); toggleWishlist?.({ id: product._id, name: product.name, price: product.price, originalPrice: product.originalPrice, image: displayImage, subtitle: currentVariant?.colorName || product.category }); }}>
            <Heart size={16} strokeWidth={1.6} className={isLiked ? 'fill-[#181818]' : ''} />
          </button>
          <button type="button" aria-label={isPreorder ? 'Pre-order' : 'Tambah ke keranjang'} className={iconBtn} onClick={handleAddToCart}>
            <ShoppingCart size={16} strokeWidth={1.6} />
          </button>
          <button type="button" aria-label={isCompared ? 'Hapus dari perbandingan' : 'Bandingkan'} className={`${iconBtn} ${isCompared ? '!bg-[#181818] text-white' : ''}`} onClick={handleCompare}>
            <GitCompare size={15} strokeWidth={1.6} />
          </button>
        </div>
      </div>

      {/* INFO */}
      {isList ? (
        <div className="text-left">
          {product.variants && product.variants.length > 0 && (
            <div className="flex flex-wrap gap-[5px] mt-[14px]">
              {product.variants.slice(0, 10).map((v, idx) => (
                <button key={idx} type="button" title={v.colorName} aria-label={`Warna ${v.colorName}`}
                  onClick={(e) => { e.preventDefault(); setActiveVariant(idx); }}
                  className={`w-[8px] h-[8px] border ${activeVariant === idx ? 'border-[#181818] outline outline-1 outline-offset-1 outline-[#181818]' : 'border-[#ccc]'}`}
                  style={{ backgroundColor: v.colorHex }} />
              ))}
            </div>
          )}
          <p className="text-[14.4px] leading-[14.4px] text-[#181818] mt-[20px]">BOSE</p>
          <Link href={href}>
            <h3 className="font-poppins text-[16px] leading-[22.4px] md:text-[18px] md:leading-[25.2px] text-[#181818] mt-[6px] line-clamp-2 hover:underline underline-offset-2">{product.name}</h3>
          </Link>
          {hasDiscount && product.originalPrice && (
            <p className="text-[14px] leading-[19.6px] text-[rgba(24,24,24,0.5)] line-through mt-[6px]">Rp {product.originalPrice.toLocaleString('id-ID')}</p>
          )}
          <p className={`text-[18px] md:text-[20px] leading-[26px] font-bold text-[#181818] ${hasDiscount ? '' : 'mt-[6px]'}`}>
            {discountPercent > 0 && <span className="text-[#d70902] mr-[5px]">{discountPercent}%</span>}
            Rp {product.price?.toLocaleString('id-ID')}
          </p>
          {isFlashSale && (
            <p className="flex items-center gap-[5px] text-[14px] md:text-[17px] leading-[27px] text-[#181818] mt-[6px]"><ClockIcon /> Berakhir {countdown}</p>
          )}
          {tags.length > 0 && (
            <div className="flex flex-wrap gap-[4px] mt-[10px]">
              {tags.map((t) => <KrTag key={t.text} text={t.text} tone={t.tone} />)}
            </div>
          )}
          <div className="flex items-center gap-[14px] mt-[24px] text-[#757575]">
            <Link href={`${href}#reviews`} className="flex items-center gap-[5px] text-[13px] leading-[15px] hover:text-[#181818]" aria-label={`${reviewCount ?? 0} ulasan`}>
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M12 21a9 9 0 1 0-8-4.9L3 21l4.9-1A9 9 0 0 0 12 21z" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" /></svg>
              {reviewCount ?? 0}
            </Link>
            {!isSoldOut && (
              <button type="button" onClick={handleAddToCart} aria-label={isPreorder ? 'Pre-order' : 'Tambah ke keranjang'} className="hover:text-[#181818]">
                <ShoppingCart size={16} strokeWidth={1.5} />
              </button>
            )}
          </div>
        </div>
      ) : (
      <div className="text-center md:text-left">
        {product.variants && product.variants.length > 0 && (
          <div className="flex justify-center md:justify-start flex-wrap gap-[5px] mt-[14px] md:mt-[14px]">
            {product.variants.slice(0, 10).map((v, idx) => (
              <button key={idx} type="button" title={v.colorName} aria-label={`Warna ${v.colorName}`}
                onClick={(e) => { e.preventDefault(); setActiveVariant(idx); }}
                className={`w-[8px] h-[8px] border ${activeVariant === idx ? 'border-[#181818] outline outline-1 outline-offset-1 outline-[#181818]' : 'border-[#ccc]'}`}
                style={{ backgroundColor: v.colorHex }} />
            ))}
          </div>
        )}

        <Link href={href}>
          <h3 className="font-poppins text-[13px] leading-[18.2px] md:text-[15px] md:leading-[21px] font-normal text-[#181818] mt-[16px] md:mt-[18px] line-clamp-2 hover:underline underline-offset-2">
            {product.name}
          </h3>
        </Link>

        {hasDiscount && product.originalPrice && (
          <p className="text-[11px] md:text-[11.2px] leading-[15.7px] text-[rgba(24,24,24,0.5)] line-through mt-[8px]">
            Rp {product.originalPrice.toLocaleString('id-ID')}
          </p>
        )}
        <p className={`text-[15px] md:text-[16px] leading-[20.8px] font-bold text-[#181818] ${hasDiscount ? 'mt-[1px]' : 'mt-[10px]'}`}>
          {discountPercent > 0 && <span className="text-[#fe5356] mr-[4px]">{discountPercent}%</span>}
          Rp {product.price?.toLocaleString('id-ID')}
        </p>

        {isFlashSale && (
          <p className="flex items-center justify-center md:justify-start gap-[5px] text-[13px] md:text-[17px] leading-[27px] text-[#181818] mt-[6px]">
            <ClockIcon /> Berakhir {countdown}
          </p>
        )}

        {tags.length > 0 && (
          <div className="flex flex-wrap gap-[4px] mt-[11px] md:mt-[12px] justify-start">
            {tags.map((t) => <KrTag key={t.text} text={t.text} tone={t.tone} />)}
          </div>
        )}
      </div>
      )}
    </div>
  );
}
