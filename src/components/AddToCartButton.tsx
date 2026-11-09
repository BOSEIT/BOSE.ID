"use client";

import { useCartStore, CartItem } from '../store/cart';
import { useRouter } from 'next/navigation';
import { PremiumToast } from '@/lib/premiumAlert'; // [+] Import Premium Toast

// TAMBAHAN: Terima props selectedColor dan selectedImage
export default function AddToCartButton({ product, selectedColor, selectedImage }: { product: any, selectedColor?: string, selectedImage?: string }) {
  const { addToCart } = useCartStore(); // [-] Hapus toggleCart & isOpen

  const handleAdd = () => {
    const item: CartItem = {
      id: selectedColor ? `${product._id}-${selectedColor}` : product._id,
      name: product.name,
      price: product.price,
      image: selectedImage || product.imageUrl,
      quantity: 1,
      color: selectedColor || 'Standard',
    };
    
    addToCart(item);
    
    const cartImage = selectedImage || product.imageUrl;
    
    // [+] Panggil Notifikasi Premium Custom HTML
    PremiumToast.fire({
      icon: undefined, toast: true, position: 'top-end', timer: 4000, showConfirmButton: false, background: '#131317',
      customClass: { popup: '!rounded-none !border !border-gray-800 !shadow-2xl !p-0 !mt-20 !mr-4 md:!mr-6 !w-[calc(100vw-2rem)] md:!w-[360px]' },
      html: `
        <div class="flex items-center justify-between w-full text-left font-sans p-3">
          <div class="flex items-center gap-3 min-w-0 flex-1 pr-3">
            <div class="w-10 h-10 bg-white shrink-0 flex items-center justify-center p-0.5">
              <img src="${cartImage}" class="w-full h-full object-contain mix-blend-multiply" />
            </div>
            <div class="flex-1 min-w-0">
              <p class="text-[8px] font-bold text-gray-400 uppercase tracking-widest mb-0.5">Added to Cart</p>
              <p class="text-[11px] font-black text-white leading-tight truncate uppercase tracking-wide">${product.name}</p>
            </div>
          </div>
          <a href="/cart" class="shrink-0 pl-3 border-l border-gray-700 text-[10px] font-black uppercase tracking-widest text-white hover:text-gray-300 transition-colors flex items-center gap-1">
            CART <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="m9 18 6-6-6-6"/></svg>
          </a>
        </div>
      `
    });

    // [+] EVENT TRACKING: Meta Pixel & Google Analytics
    if (typeof window !== 'undefined') {
      // 1. Meta (Facebook) Pixel Tracking
      // @ts-ignore
      if (window.fbq) {
        // @ts-ignore
        window.fbq('track', 'AddToCart', {
          content_ids: [product._id],
          content_name: product.name,
          content_type: 'product',
          value: product.price,
          currency: 'IDR'
        });
      }

      // 2. Google Analytics (GA4) Tracking
      // @ts-ignore
      if (window.gtag) {
        // @ts-ignore
        window.gtag('event', 'add_to_cart', {
          currency: 'IDR',
          value: product.price,
          items: [
            {
              item_id: product._id,
              item_name: product.name,
              price: product.price,
              quantity: 1
            }
          ]
        });
      }
    }
  };

  return (
    <button 
      onClick={handleAdd}
      className="w-full bg-[#191919] text-white py-4 rounded-none font-bold text-[15px] hover:bg-black transition-all active:scale-[0.98]"
    >
      Add to Cart
    </button>
  );
}