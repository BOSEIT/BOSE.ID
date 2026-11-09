"use client";

import { PremiumToast } from '@/lib/premiumAlert';
import { useState, useEffect } from 'react';
import Link from 'next/link';
import Image from 'next/image';

import { Heart, Star, ShoppingCart, GitCompare } from 'lucide-react';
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
  const buttonText = isPreorder ? 'PREORDER' : 'ADD TO CART';
  
  // FIX: Mengekstrak string dari object slug agar tidak jadi [object Object]
  const validSlug = typeof product.slug === 'object' ? (product.slug as any)?.current : product.slug;
  
  const isLiked = wishlistItems?.some((item) => item.id === product._id) || false;
  const isCompared = compareItems?.some((item) => item.id === product._id) || false;

  const isPromoValid = product.promoEndDate ? new Date(product.promoEndDate) > new Date() : true;
  const hasDiscount = isPromoValid && product.originalPrice && product.originalPrice > product.price;

  const formatPromoDate = (dateString?: string) => {
    if (!dateString) return '';
    return new Date(dateString).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
  };

  const [countdown, setCountdown] = useState('');
  const isFlashSale = hasDiscount && product.promoEndDate && (() => {
    const diff = new Date(product.promoEndDate!).getTime() - Date.now();
    return diff > 0 && diff < 7 * 24 * 60 * 60 * 1000; // within 7 days
  })();

  useEffect(() => {
    if (!isFlashSale || !product.promoEndDate) return;
    const tick = () => {
      const diff = new Date(product.promoEndDate!).getTime() - Date.now();
      if (diff <= 0) { setCountdown('Expired'); return; }
      const h = Math.floor(diff / 3600000);
      const m = Math.floor((diff % 3600000) / 60000);
      const s = Math.floor((diff % 60000) / 1000);
      setCountdown(h > 24 ? `${Math.floor(h/24)}h ${h%24}j ${m}m` : `${h}j ${m}m ${s}s`);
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

  return (
    <div className="group flex flex-col relative transition-all duration-500 w-full bg-white pb-4">
      
      {/* mb-4 agar jarak gambar ke area teks lebih rapat */}
      {/* FIX: Ubah bg-[#f4f4f5] jadi bg-white agar latarnya bersih dan putih mulus */}
      <div className="relative w-full aspect-square bg-white rounded-none overflow-hidden mb-4">
        
        {/* Ikon Wishlist diperkecil agar lebih elegan & minimalis */}
        <button
          onClick={(e) => {
            e.preventDefault();
            if(toggleWishlist) {
              toggleWishlist({
                id: product._id,
                name: product.name,
                price: product.price,
                originalPrice: product.originalPrice,
                image: displayImage,
                subtitle: currentVariant?.colorName || product.category
              });
            }
          }}
          className="absolute top-3 right-3 md:top-4 md:right-4 z-20 transition-transform active:scale-90 p-1.5 hover:bg-white/50 rounded-full"
        >
          <Heart
            className={`w-[18px] h-[18px] transition-colors ${isLiked ? 'fill-black text-black' : 'text-gray-400 hover:text-black'}`}
            strokeWidth={1.5}
          />
        </button>

        <button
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
          className={`absolute top-3 left-3 md:top-4 md:left-4 z-20 transition-transform active:scale-90 p-1.5 hover:bg-white/50 rounded-full ${isCompared ? 'text-black' : 'text-gray-400 hover:text-black'}`}
        >
          <GitCompare className={`w-[18px] h-[18px] transition-colors ${isCompared ? 'stroke-black' : ''}`} strokeWidth={1.5} />
        </button>

        <button 
          onClick={(e) => {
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
                    <p style="font-size:8px;font-weight:700;color:#9ca3af;text-transform:uppercase;letter-spacing:0.2em;margin-bottom:2px;">Added to Cart</p>
                    <p style="font-size:11px;font-weight:900;color:white;line-height:1.3;text-transform:uppercase;letter-spacing:0.05em;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${product.name}</p>
                  </div>
                  <a href="/cart" style="padding-left:12px;border-left:1px solid #374151;flex-shrink:0;font-size:9px;font-weight:900;text-transform:uppercase;letter-spacing:0.1em;color:white;text-decoration:none;display:flex;align-items:center;gap:4px;white-space:nowrap;">
                    CART <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="m9 18 6-6-6-6"/></svg>
                  </a>
                </div>
              `
            });
          }}
          className="md:hidden absolute bottom-3 right-3 z-20 bg-white/90 backdrop-blur-md border border-gray-200 text-black p-2.5 rounded-full shadow-md active:scale-90 transition-transform"
        >
          <ShoppingCart size={16} strokeWidth={2} />
        </button>

        {/* FIX: Padding bungkus diperbesar agar gambar di dalamnya mengecil dan terasa lega */}
        <Link href={`/product/${validSlug || '#'}`} className="absolute inset-0 flex items-center justify-center p-10 md:p-14">
          {displayImage ? (
            <>
              <Image 
                key={`main-${displayImage}`}
                src={displayImage} 
                alt={product.name}
                fill
                unoptimized
                quality={100}
                sizes="(max-width: 768px) 100vw, (max-width: 1200px) 50vw, 33vw"
                placeholder="blur"
                blurDataURL="data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII="
                // Hapus p-8 di sini karena padding sudah dikontrol penuh oleh bungkus di atas
                className="object-contain mix-blend-multiply transition-all duration-700 ease-in-out transform scale-100 opacity-100 md:group-hover:opacity-0" 
              />
              <Image 
                key={`hover-${hoverImage}`}
                src={hoverImage} 
                alt={`${product.name} hover`}
                fill
                unoptimized
                quality={100}
                sizes="(max-width: 768px) 100vw, (max-width: 1200px) 50vw, 33vw"
                placeholder="blur"
                blurDataURL="data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII="
                className="object-contain mix-blend-multiply transition-all duration-700 ease-in-out transform opacity-0 scale-100 md:group-hover:opacity-100 md:group-hover:scale-105" 
              />
            </>
          ) : (
            <div className="text-gray-400 text-sm">No Image</div>
          )}
        </Link>
      </div>

      {/* Padding kiri-kanan dikontrol agar rapi */}
      <div className="flex flex-col flex-grow px-1.5">
        
        {/* Swatches diperkecil ukurannya dan dirapatkan gap-nya */}
        <div className="flex gap-1.5 mb-2.5 h-5 items-center">
          {product.variants?.slice(0, 5).map((variant, idx) => (
            <button 
              key={idx}
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                setActiveVariant(idx);
              }}
              className={`w-3.5 h-3.5 md:w-4 md:h-4 rounded-full border border-gray-300 ring-1 ring-offset-2 transition-all duration-300 ${activeVariant === idx ? 'ring-gray-400 scale-110' : 'ring-transparent hover:scale-110 hover:ring-gray-200'}`}
              style={{ backgroundColor: variant.colorHex }}
              title={variant.colorName}
            />
          ))}
          {product.variants && product.variants.length > 5 && <span className="text-[9px] font-bold text-gray-400 ml-1">+{product.variants.length - 5}</span>}
        </div>

        <p className="text-[9px] md:text-[10px] font-bold uppercase tracking-[0.15em] text-gray-400 mb-1.5">
          {currentVariant?.colorName || 'Default'}
        </p>

        <Link href={`/product/${validSlug || '#'}`}>
          {/* FIX: Ganti font-black jadi font-medium. decoration-2 jadi decoration-1 */}
          <h3 className="text-[13px] md:text-[16px] font-medium text-[#131317] mb-1.5 leading-snug hover:underline decoration-1 underline-offset-4 line-clamp-2">
            {product.name}
          </h3>
        </Link>

        {/* Rating dirapatkan agar terlihat compact */}
        <div className="flex items-center gap-1 mb-1">
          <div className="flex text-black">
            {[1, 2, 3, 4, 5].map((star) => (
              <Star key={star} className={`w-3 h-3 ${star <= Math.round(avgRating) ? 'fill-black text-black' : 'fill-transparent text-gray-300'}`} strokeWidth={1.5} />
            ))}
          </div>
          <span className="text-[11px] font-bold text-[#131317] ml-0.5">
            {avgRating > 0 ? avgRating.toFixed(1) : 'New'}
          </span>
          <span className="text-[10px] font-medium text-gray-400">
            ({reviewCount})
          </span>
        </div>
        
        <div className="mt-auto"></div>

        {/* Tinggi area animasi diperkecil menjadi 38px */}
        <div className="pt-2 h-[38px] relative overflow-hidden mt-1.5">
          
          <div className="absolute inset-0 flex items-center gap-2 md:gap-2.5 transition-transform duration-500 ease-[cubic-bezier(0.16,1,0.3,1)] translate-y-0 opacity-100 md:group-hover:-translate-y-full md:group-hover:opacity-0">
            {/* FIX: font-black diganti ke font-bold, dan tracking-tighter dihapus agar spasi angkanya normal */}
            <span className="text-[14px] md:text-[16px] font-bold text-[#131317]">Rp {product.price?.toLocaleString('id-ID')}</span>
            {hasDiscount && product.originalPrice && (
              <div className="flex flex-col">
                <span className="text-[11px] font-bold text-gray-400 line-through leading-none mt-0.5">Rp {product.originalPrice.toLocaleString('id-ID')}</span>
              </div>
            )}
          </div>

          {hasDiscount && product.promoEndDate && (
            <div className="hidden md:flex absolute inset-0 items-center transition-transform duration-500 ease-[cubic-bezier(0.16,1,0.3,1)] translate-y-full opacity-0 md:group-hover:translate-y-0 md:group-hover:opacity-100 pl-32">
              <span className="bg-red-600 text-white text-[8px] font-black uppercase tracking-widest px-2 py-1 whitespace-nowrap">
                {isFlashSale && countdown ? `⚡ ${countdown}` : `Ends ${formatPromoDate(product.promoEndDate)}`}
              </span>
            </div>
          )}
          <div className="hidden md:flex absolute inset-0 items-center pl-[1px] transition-transform duration-500 ease-[cubic-bezier(0.16,1,0.3,1)] translate-y-full opacity-0 md:group-hover:translate-y-0 md:group-hover:opacity-100">
             {/* Diberikan efek glassmorphism yang lebih terasa dengan bg-white/80 */}
             <button
                onClick={(e) => {
                  e.preventDefault();
                  const colorName = currentVariant?.colorName || 'Standard';
                  addToCart({ 
                    id: `${product._id}-${colorName}`, 
                    name: product.name, 
                    price: product.price, 
                    image: displayImage, 
                    quantity: 1,
                    color: colorName
                  });
                  PremiumToast.fire({
                    icon: undefined, toast: true, position: 'top-end', timer: 4000, showConfirmButton: false, background: '#131317',
                    customClass: { popup: '!rounded-none !border !border-gray-800 !shadow-2xl !p-0 !mt-20 !mr-4' },
                    html: `
                      <div style="display:flex;align-items:center;gap:10px;padding:12px;width:300px;box-sizing:border-box;">
                        <div style="width:40px;height:40px;background:white;flex-shrink:0;display:flex;align-items:center;justify-content:center;padding:2px;">
                          <img src="${displayImage}" style="width:100%;height:100%;object-fit:contain;mix-blend-mode:multiply;" />
                        </div>
                        <div style="flex:1;min-width:0;overflow:hidden;">
                          <p style="font-size:8px;font-weight:700;color:#9ca3af;text-transform:uppercase;letter-spacing:0.2em;margin-bottom:2px;">Added to Cart</p>
                          <p style="font-size:11px;font-weight:900;color:white;line-height:1.3;text-transform:uppercase;letter-spacing:0.05em;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${product.name}</p>
                        </div>
                        <div style="padding-left:12px;border-left:1px solid #374151;flex-shrink:0;">
                          <a href="/cart" style="font-size:9px;font-weight:900;text-transform:uppercase;letter-spacing:0.1em;color:white;text-decoration:none;display:flex;align-items:center;gap:4px;white-space:nowrap;">
                            View Cart <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="m9 18 6-6-6-6"/></svg>
                          </a>
                        </div>
                      </div>
                    `
                  });
                }}
                className="w-max bg-white/80 backdrop-blur-md border border-[#131317] text-[#131317] px-5 py-1.5 font-bold text-[10px] tracking-widest uppercase hover:bg-[#131317] hover:text-white transition-colors duration-300 rounded-none shadow-sm"
             >
                {buttonText}
             </button>
          </div>
          
        </div>

      </div>
    </div>
  );
}