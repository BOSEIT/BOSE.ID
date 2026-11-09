"use client";

import { PremiumToast } from '@/lib/premiumAlert';
import { useState, useEffect } from 'react';
import Link from 'next/link';
import Image from 'next/image';

import { Heart, Star, ShoppingCart, GitCompare, Clock } from 'lucide-react';
import { useCartStore } from '../store/cart';
import { useWishlistStore } from '../store/wishlist';
import { useCompareStore } from '../store/compare';
import { Product } from '../types';
import { db } from '@/lib/firebase';
import { collection, query, where, getAggregateFromServer, average, count } from 'firebase/firestore';

export default function ProductCard({ product }: { product: Product }) {
  const { addToCart } = useCartStore();
  const { items: wishlistItems, toggleWishlist } = useWishlistStore();
  const { items: compareItems, toggle: toggleCompare } = useCompareStore();
  
  const [activeVariant, setActiveVariant] = useState(0);
  
  const [avgRating, setAvgRating] = useState(0);
  const [reviewCount, setReviewCount] = useState(0);

  const currentVariant = product.variants?.[activeVariant];
  
  // Ambil URL mentahan dulu
  const rawDisplayImage = currentVariant?.imageUrls?.[0] || product.images?.[0] || product.imageUrl;
  const rawHoverImage = currentVariant?.imageUrls?.[1] || product.images?.[1] || rawDisplayImage;
  
  // FIX: Trik Sanity CDN! Resize 800px sudah sangat tajam untuk thumbnail card
  const displayImage = rawDisplayImage ? `${rawDisplayImage}?w=800&q=100&auto=format` : '';
  const hoverImage = rawHoverImage ? `${rawHoverImage}?w=800&q=100&auto=format` : '';
  
  const isPreorder = product.status === 'preorder';
  const buttonText = isPreorder ? 'PRE-ORDER' : 'TAMBAH KE KERANJANG';
  
  // FIX: Mengekstrak string dari object slug agar tidak jadi [object Object]
  const validSlug = typeof product.slug === 'object' ? (product.slug as any)?.current : product.slug;
  
  const isLiked = wishlistItems?.some((item) => item.id === product._id) || false;
  const isCompared = compareItems?.some((item) => item.id === product._id) || false;

  const isPromoValid = product.promoEndDate ? new Date(product.promoEndDate) > new Date() : true;
  const hasDiscount = isPromoValid && product.originalPrice && product.originalPrice > product.price;

  const discountPercent = hasDiscount && product.originalPrice
    ? Math.round(((product.originalPrice - product.price) / product.originalPrice) * 100)
    : 0;

  const [countdown, setCountdown] = useState('');
  const isFlashSale = hasDiscount && product.promoEndDate && (() => {
    const diff = new Date(product.promoEndDate!).getTime() - Date.now();
    return diff > 0 && diff < 7 * 24 * 60 * 60 * 1000; // within 7 days
  })();

  useEffect(() => {
    if (!isFlashSale || !product.promoEndDate) return;
    const tick = () => {
      const diff = new Date(product.promoEndDate!).getTime() - Date.now();
      if (diff <= 0) { setCountdown('Berakhir'); return; }
      const h = Math.floor(diff / 3600000);
      const m = Math.floor((diff % 3600000) / 60000);
      const s = Math.floor((diff % 60000) / 1000);
      setCountdown(h >= 24 ? `${Math.floor(h/24)} hari ${String(h%24).padStart(2,'0')}:${String(m).padStart(2,'0')}:${String(s).padStart(2,'0')}` : `${String(h).padStart(2,'0')}:${String(m).padStart(2,'0')}:${String(s).padStart(2,'0')}`);
    };
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [isFlashSale, product.promoEndDate]);

  useEffect(() => {
    const fetchRating = async () => {
      try {
        const q = query(collection(db, 'reviews'), where('productId', '==', product._id));
        const snapshot = await getAggregateFromServer(q, {
          averageRating: average('rating'),
          totalReviews: count()
        });
        const data = snapshot.data();
        setAvgRating(data.averageRating || 0);
        setReviewCount(data.totalReviews || 0);
      } catch (error) {
        console.error("Gagal menarik rating", error);
      }
    };
    fetchRating();
  }, [product._id]);

  // Label pojok kiri-atas foto: hanya dari data asli produk (tidak ada label palsu).
  const cornerBadge = isPreorder
    ? { text: 'PRE-ORDER', cls: 'bg-[#131317]' }
    : product.isNewItem
      ? { text: 'BARU', cls: 'bg-[#e4002b]' }
      : hasDiscount
        ? { text: 'SALE', cls: 'bg-[#e4002b]' }
        : null;

  // Baris label di bawah harga: BARU & TIME SALE otomatis, sisanya diset manual di Sanity.
  const tagDefs: Record<string, { text: string; cls: string }> = {
    best: { text: 'BEST', cls: 'bg-[#4a90d9] text-white border-[#4a90d9]' },
    pick: { text: 'PILIHAN', cls: 'text-[#e4002b] border-[#e4002b]' },
    hot: { text: 'HOT', cls: 'text-[#e4002b] border-[#e4002b]' },
  };
  const tags: { text: string; cls: string }[] = [];
  if (product.isNewItem) tags.push({ text: 'BARU', cls: 'bg-[#131317] text-white border-[#131317]' });
  if (isFlashSale) tags.push({ text: 'TIME SALE', cls: 'text-[#e4002b] border-[#e4002b]' });
  (product.cardTags || []).forEach((t) => { if (tagDefs[t]) tags.push(tagDefs[t]); });

  const handleAddToCart = (e: React.MouseEvent) => {
    e.preventDefault();
    const colorName = currentVariant?.colorName || 'Standard';
    addToCart({ id: `${product._id}-${colorName}`, name: product.name, price: product.price, image: displayImage, quantity: 1, color: colorName });
    PremiumToast.fire({
      icon: undefined, toast: true, position: 'top-end', timer: 4000, showConfirmButton: false, background: '#131317',
      customClass: { popup: '!rounded-none !border !border-gray-800 !shadow-2xl !p-0 !mt-20 !mr-4' },
      html: `
        <div style="display:flex;align-items:center;gap:10px;padding:12px;width:min(300px,calc(100vw - 2rem));box-sizing:border-box;">
          <div style="width:40px;height:40px;background:white;flex-shrink:0;display:flex;align-items:center;justify-content:center;padding:2px;">
            <img src="${displayImage}" style="width:100%;height:100%;object-fit:contain;mix-blend-mode:multiply;" />
          </div>
          <div style="flex:1;min-width:0;overflow:hidden;">
            <p style="font-size:8px;font-weight:700;color:#9ca3af;text-transform:uppercase;letter-spacing:0.2em;margin-bottom:2px;">Masuk keranjang</p>
            <p style="font-size:11px;font-weight:900;color:white;line-height:1.3;text-transform:uppercase;letter-spacing:0.05em;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${product.name}</p>
          </div>
          <a href="/cart" style="padding-left:12px;border-left:1px solid #374151;flex-shrink:0;font-size:9px;font-weight:900;text-transform:uppercase;letter-spacing:0.1em;color:white;text-decoration:none;display:flex;align-items:center;gap:4px;white-space:nowrap;">
            KERANJANG <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="m9 18 6-6-6-6"/></svg>
          </a>
        </div>
      `
    });
  };

  return (
    <div className="group flex flex-col relative w-full bg-white">

      {/* FOTO — latar abu-abu muda seperti Bose Korea */}
      <div className="relative w-full aspect-square bg-[#f4f4f4] overflow-hidden">

        {/* Label pojok kiri-atas (hilang saat hover di desktop, seperti Bose Korea) */}
        {cornerBadge && (
          <span className={`absolute top-2 left-2 z-20 ${cornerBadge.cls} text-white text-[9px] md:text-[10px] font-bold px-1.5 py-0.5 leading-tight pointer-events-none transition-opacity duration-300 md:group-hover:opacity-0`}>
            {cornerBadge.text}
          </span>
        )}

        {/* Wishlist + Bandingkan (kanan-atas) */}
        <div className="absolute top-2 right-2 z-20 flex flex-col gap-1">
          <button
            type="button"
            aria-label={isLiked ? 'Hapus dari wishlist' : 'Simpan ke wishlist'}
            onClick={(e) => {
              e.preventDefault();
              toggleWishlist?.({
                id: product._id,
                name: product.name,
                price: product.price,
                originalPrice: product.originalPrice,
                image: displayImage,
                subtitle: currentVariant?.colorName || product.category
              });
            }}
            className="p-1.5 rounded-full hover:bg-white/70 active:scale-90 transition"
          >
            <Heart className={`w-[17px] h-[17px] transition-colors ${isLiked ? 'fill-black text-black' : 'text-gray-400 hover:text-black'}`} strokeWidth={1.5} />
          </button>
          <button
            type="button"
            onClick={(e) => {
              e.preventDefault();
              if (!isCompared && compareItems.length >= 3) {
                PremiumToast.fire({
                  icon: undefined, toast: true, position: 'top-end', timer: 3000, showConfirmButton: false, background: '#131317',
                  customClass: { popup: '!rounded-none !border !border-gray-800 !shadow-2xl !p-0 !mt-20 !mr-2 md:!mr-6 !w-auto !max-w-[90vw]' },
                  html: `<div class="p-3 text-[11px] font-bold text-white">Maksimal 3 produk untuk dibandingkan.</div>`
                });
                return;
              }
              toggleCompare({
                id: product._id,
                name: product.name,
                price: product.price,
                originalPrice: product.originalPrice,
                image: displayImage,
                slug: validSlug || '',
                category: product.category,
                filterFeatures: (product.filterFeatures || []).map(f => ({ title: f })),
              });
            }}
            title={isCompared ? 'Hapus dari perbandingan' : 'Bandingkan produk ini'}
            aria-label={isCompared ? 'Hapus dari perbandingan' : 'Bandingkan produk ini'}
            className={`p-1.5 rounded-full hover:bg-white/70 active:scale-90 transition md:opacity-0 md:group-hover:opacity-100 ${isCompared ? '!opacity-100 text-black' : 'text-gray-400 hover:text-black'}`}
          >
            <GitCompare className="w-[17px] h-[17px]" strokeWidth={1.5} />
          </button>
        </div>

        {/* Gambar utama + gambar kedua saat hover */}
        <Link href={`/product/${validSlug || '#'}`} className="absolute inset-0 flex items-center justify-center p-6 md:p-8">
          {displayImage ? (
            <>
              <Image
                key={`main-${displayImage}`}
                src={displayImage}
                alt={product.name}
                fill
                unoptimized
                sizes="(max-width: 768px) 50vw, 25vw"
                className="object-contain mix-blend-multiply p-6 md:p-8 transition-opacity duration-500 opacity-100 md:group-hover:opacity-0"
              />
              <Image
                key={`hover-${hoverImage}`}
                src={hoverImage}
                alt=""
                fill
                unoptimized
                sizes="(max-width: 768px) 50vw, 25vw"
                className="object-contain mix-blend-multiply p-6 md:p-8 transition-all duration-500 opacity-0 md:group-hover:opacity-100 md:group-hover:scale-[1.04]"
              />
            </>
          ) : (
            <div className="text-gray-400 text-sm">Tidak ada foto</div>
          )}
        </Link>

        {/* Strip abu-abu bawah (teks dari Sanity: cardHighlight). Hilang saat hover di desktop. */}
        {product.cardHighlight && (
          <div className="absolute inset-x-0 bottom-0 z-10 bg-[#6b6b6b]/90 text-white text-center text-[10px] md:text-[11px] font-medium py-1 px-2 truncate pointer-events-none transition-opacity duration-300 md:group-hover:opacity-0">
            {product.cardHighlight}
          </div>
        )}

        {/* Tombol keranjang: desktop muncul saat hover, HP ikon bulat */}
        <button
          type="button"
          onClick={handleAddToCart}
          className="hidden md:block absolute inset-x-0 bottom-0 z-20 bg-[#131317] text-white text-[11px] font-bold tracking-widest py-2.5 opacity-0 translate-y-full group-hover:opacity-100 group-hover:translate-y-0 transition-all duration-300 hover:bg-black"
        >
          {buttonText}
        </button>
        <button
          type="button"
          aria-label={buttonText}
          onClick={handleAddToCart}
          className={`md:hidden absolute right-2 z-20 bg-white/95 border border-gray-200 text-black p-2 rounded-full shadow active:scale-90 transition-transform ${product.cardHighlight ? 'bottom-8' : 'bottom-2'}`}
        >
          <ShoppingCart size={15} strokeWidth={2} />
        </button>
      </div>

      {/* INFO */}
      <div className="flex flex-col flex-grow pt-2.5">

        {/* Kotak warna kecil */}
        {product.variants && product.variants.length > 0 && (
          <div className="flex gap-1 mb-2 items-center min-h-[12px]">
            {product.variants.slice(0, 8).map((variant, idx) => (
              <button
                type="button"
                key={idx}
                onClick={(e) => { e.preventDefault(); e.stopPropagation(); setActiveVariant(idx); }}
                className={`w-[10px] h-[10px] border transition ${activeVariant === idx ? 'border-black ring-1 ring-black ring-offset-1' : 'border-gray-300 hover:border-gray-500'}`}
                style={{ backgroundColor: variant.colorHex }}
                title={variant.colorName}
                aria-label={`Warna ${variant.colorName}`}
              />
            ))}
            {product.variants.length > 8 && <span className="text-[9px] text-gray-400 ml-0.5">+{product.variants.length - 8}</span>}
          </div>
        )}

        <Link href={`/product/${validSlug || '#'}`}>
          <h3 className="text-[12px] md:text-[13px] text-[#131317] leading-snug line-clamp-2 hover:underline underline-offset-2">
            {product.name}
          </h3>
        </Link>

        {reviewCount > 0 && (
          <div className="flex items-center gap-1 mt-1">
            <Star className="w-3 h-3 fill-black text-black" strokeWidth={1.5} />
            <span className="text-[11px] font-semibold text-[#131317]">{avgRating.toFixed(1)}</span>
            <span className="text-[10px] text-gray-400">({reviewCount})</span>
          </div>
        )}

        {/* Harga */}
        <div className="mt-1.5">
          {hasDiscount && product.originalPrice && (
            <p className="text-[10px] md:text-[11px] text-gray-400 line-through leading-tight">Rp {product.originalPrice.toLocaleString('id-ID')}</p>
          )}
          <p className="text-[13px] md:text-[14px] font-bold text-[#131317] leading-tight">
            {discountPercent > 0 && <span className="text-[#e4002b] mr-1">{discountPercent}%</span>}
            Rp {product.price?.toLocaleString('id-ID')}
          </p>
        </div>

        {isFlashSale && countdown && (
          <p className="flex items-center gap-1 text-[11px] text-[#131317] mt-1.5">
            <Clock size={12} strokeWidth={2} /> Berakhir {countdown}
          </p>
        )}

        {tags.length > 0 && (
          <div className="flex flex-wrap gap-1 mt-2">
            {tags.map((t) => (
              <span key={t.text} className={`border text-[9px] font-bold leading-none px-1.5 py-[3px] ${t.cls}`}>{t.text}</span>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
