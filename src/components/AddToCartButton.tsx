"use client";

import { useCartStore, CartItem } from '../store/cart';
import { useRouter } from 'next/navigation';

// TAMBAHAN: Terima props selectedColor dan selectedImage
export default function AddToCartButton({ product, selectedColor, selectedImage }: { product: any, selectedColor?: string, selectedImage?: string }) {
  const { addToCart, toggleCart, isOpen } = useCartStore(); 

  const handleAdd = () => {
    const item: CartItem = {
      // Ubah ID agar produk yang sama tapi beda warna tidak saling menimpa jumlahnya
      id: selectedColor ? `${product._id}-${selectedColor}` : product._id,
      name: product.name,
      price: product.price,
      image: selectedImage || product.imageUrl, // Gunakan gambar varian jika ada
      quantity: 1,
      color: selectedColor || 'Standard', // Simpan warnanya!
    };
    
    addToCart(item);
    
    if (!isOpen) {
      toggleCart(); 
    }
  };

  return (
    <button 
      onClick={handleAdd}
      className="w-full bg-[#191919] text-white py-4 rounded-full font-bold text-[15px] hover:bg-black transition-all active:scale-[0.98]"
    >
      Add to Cart
    </button>
  );
}