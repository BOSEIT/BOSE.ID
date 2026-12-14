"use client";

import { useEffect, useState } from 'react';
import Link from '@/components/AppLink';
import { Trash2, ShoppingBag } from 'lucide-react';
import toast from 'react-hot-toast';
import { useWishlistStore } from '../../store/wishlist';
import { useCartStore } from '../../store/cart';
import Header from '@/components/Header';
import Footer from '@/components/Footer';

// Wishlist gaya Bose Korea: judul + jumlah, grid kartu produk (gambar, nama, harga),
// tombol "Masukkan keranjang" dan "Hapus". Semua teks Bahasa Indonesia.
export default function WishlistPage() {
  const { items, removeFromWishlist } = useWishlistStore();
  const { addToCart } = useCartStore();
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  const valid = items.filter((i) => i && typeof i === 'object' && i.name);
  if (!mounted) return <div className="min-h-screen bg-white" />;

  return (
    <div className="kr-ui w-full min-h-screen bg-white flex flex-col text-[#181818]">
      <Header navData={null} />

      <main className="flex-grow w-full max-w-[1340px] mx-auto px-[20px] md:px-[20px] pt-[40px] md:pt-[80px] pb-[80px] md:pb-[120px]">
        <h1 className="text-[28px] md:text-[40px] leading-[1.2] font-bold flex items-center gap-[10px]">
          Wishlist
          <span className="inline-flex items-center justify-center min-w-[22px] h-[22px] px-[6px] rounded-full bg-[#181818] text-white text-[13px] font-bold">{valid.length}</span>
        </h1>
        <p className="mt-[12px] text-[13px] md:text-[14px] text-[rgba(24,24,24,0.6)]">
          Wishlist tersimpan di perangkat ini. <Link href="/login" className="underline underline-offset-2">Masuk</Link> agar tersimpan di akun dan bisa dibuka dari perangkat lain.
        </p>

        {valid.length === 0 ? (
          <div className="py-[100px] md:py-[140px] text-center">
            <p className="text-[18px] md:text-[20px] font-medium">Wishlist Anda masih kosong</p>
            <p className="mt-[8px] text-[14px] text-[rgba(24,24,24,0.55)]">Simpan produk yang Anda suka dengan menekan tombol Simpan.</p>
            <Link href="/shop" className="inline-block mt-[24px] h-[44px] leading-[44px] px-[28px] bg-[#181818] text-white text-[14px] rounded-[6px] hover:bg-black/80">Lihat produk</Link>
          </div>
        ) : (
          <ul className="mt-[32px] md:mt-[48px] grid grid-cols-2 md:grid-cols-4 gap-x-[12px] md:gap-x-[24px] gap-y-[32px] md:gap-y-[48px]">
            {valid.map((item) => {
              const pct = item.originalPrice && item.originalPrice > item.price ? Math.round((1 - item.price / item.originalPrice) * 100) : 0;
              return (
                <li key={item.id}>
                  <div className="relative w-full aspect-square bg-[#f4f4f4]">
                    {item.image && <img src={item.image} alt={item.name} className="absolute inset-0 w-full h-full object-contain p-[10%] mix-blend-multiply" />}
                    <button type="button" aria-label={`Hapus ${item.name} dari wishlist`} onClick={() => removeFromWishlist(item.id)}
                      className="absolute top-[8px] right-[8px] w-[32px] h-[32px] rounded-full bg-white/90 flex items-center justify-center text-[#181818] hover:bg-white"><Trash2 size={15} strokeWidth={1.5} /></button>
                  </div>
                  <p className="mt-[14px] text-[11px] text-[rgba(24,24,24,0.6)]">BOSE</p>
                  <h2 className="mt-[2px] text-[14px] md:text-[15px] leading-[1.4] line-clamp-2">{item.name}</h2>
                  {item.subtitle && <p className="mt-[2px] text-[12px] text-[rgba(24,24,24,0.55)]">Warna: {item.subtitle}</p>}
                  {pct > 0 && <p className="mt-[8px] text-[12px] text-[rgba(24,24,24,0.5)] line-through">Rp {item.originalPrice!.toLocaleString('id-ID')}</p>}
                  <p className={`${pct > 0 ? 'mt-[1px]' : 'mt-[8px]'} text-[15px] md:text-[16px] font-bold`}>
                    {pct > 0 && <span className="text-[#fe5356] mr-[4px]">{pct}%</span>}
                    Rp {item.price.toLocaleString('id-ID')}
                  </p>
                  <button type="button"
                    onClick={() => { addToCart({ id: item.id, name: item.name, price: item.price, image: item.image, quantity: 1, color: item.subtitle }); toast.success('Masuk keranjang'); }}
                    className="mt-[12px] w-full h-[40px] bg-[#181818] text-white text-[13px] rounded-[6px] flex items-center justify-center gap-[6px] hover:bg-black/80">
                    <ShoppingBag size={14} strokeWidth={1.6} /> Masukkan keranjang
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </main>
      <Footer />
    </div>
  );
}
