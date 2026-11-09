"use client";

import { useCartStore } from '@/store/cart';
import { useRecentlyViewedStore } from '@/store/recentlyViewed';
import { useRouter } from 'next/navigation';
import Header from '@/components/Header';
import Footer from '@/components/Footer';
import Link from 'next/link';
import { Trash2, Minus, Plus, ChevronRight } from 'lucide-react';
import { useEffect, useState } from 'react';
import { auth } from '@/lib/firebase';
import { onAuthStateChanged } from 'firebase/auth';
import { PremiumConfirm } from '@/lib/premiumAlert';

export default function CartPage() {
  const { cart, removeFromCart, updateQuantity } = useCartStore();
  const { items: recentlyViewed } = useRecentlyViewedStore();
  const router = useRouter();
  const [isLoggedIn, setIsLoggedIn] = useState(false);

  useEffect(() => {
    return onAuthStateChanged(auth, (user) => {
      setIsLoggedIn(!!user && !user.isAnonymous);
    });
  }, []);

  const subtotal = cart.reduce((total, item) => total + (item.price * item.quantity), 0);

  return (
    <main className="min-h-screen bg-white text-[#191919] font-sans">
      {/* Header Statis untuk Cart (karena Header utama butuh fetch CMS, 
          idealnya kamu lempar prop navData dari layout atau bikin HeaderCart terpisah.
          Disini kita asumsikan Header tetap bisa dipanggil atau diganti versi ringan) */}
      <Header navData={null} />

      <div className="max-w-[1440px] mx-auto px-4 md:px-8 lg:px-12 pt-16 pb-32">
        
        {/* --- BANNER LOGIN --- hanya muncul kalau belum login */}
        {!isLoggedIn && (
          <div className="bg-[#f3f3f3] p-4 flex flex-col sm:flex-row justify-center items-center gap-2 mb-10 text-sm">
            <span className="font-bold">Do you have a My Bose Account?</span>
            <span>Enjoy member benefits and faster checkout</span>
            <Link href="/login" className="font-bold underline underline-offset-4 ml-2">Sign-in</Link>
          </div>
        )}

        {/* --- PERKS HEADER --- */}
        <div className="flex flex-col md:flex-row justify-center gap-8 md:gap-16 mb-16 text-center text-sm">
          <div className="flex flex-col items-center max-w-[250px]">
            <svg className="w-8 h-8 mb-3 opacity-70" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
              <path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
              <polyline points="9 22 9 12 15 12 15 22" />
            </svg>
            <p className="font-medium text-gray-600">Try it for 90 days to make sure it's right for you. <span className="underline font-bold text-black cursor-pointer">90-day return policy</span></p>
          </div>
          <div className="flex flex-col items-center max-w-[250px]">
            <svg className="w-8 h-8 mb-3 opacity-70" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
              <path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z" />
            </svg>
            <p className="font-medium text-gray-600">Shop confidently, knowing we'll match a lower price. <span className="underline font-bold text-black cursor-pointer">Price match promise</span></p>
          </div>
        </div>

        <h1 className="text-3xl md:text-[42px] font-black tracking-tighter uppercase mb-10 border-b border-gray-200 pb-4">
          Products ({cart.length})
        </h1>

        {cart.length === 0 ? (
          <div className="text-center py-20">
            <h2 className="text-2xl font-bold mb-4">Your cart is empty</h2>
            <Link href="/" className="inline-block bg-[#131317] text-white px-8 py-3 font-bold uppercase tracking-widest text-sm hover:bg-gray-800 transition">
              Continue Shopping
            </Link>
          </div>
        ) : (
          <div className="flex flex-col lg:flex-row gap-12 lg:gap-16">
            
            {/* =========================================
                KOLOM KIRI: DAFTAR PRODUK
                ========================================= */}
            <div className="flex-1 space-y-10">
              {cart.map((item) => (
                <div key={item.id} className="flex flex-col md:flex-row gap-6 border-b border-gray-200 pb-10">
                  
                  {/* Gambar Produk */}
                  <div className="w-full md:w-[220px] h-[220px] bg-[#f8f8f8] rounded-2xl flex-shrink-0 p-4 relative group cursor-pointer overflow-hidden">
                    <img src={item.image} alt={item.name} className="w-full h-full object-contain mix-blend-multiply group-hover:scale-105 transition-transform duration-500" />
                  </div>

                  {/* Detail Produk */}
                  <div className="flex-1 flex flex-col">
                    <div className="flex justify-between items-start mb-2">
                      <div>
                        <h3 className="text-xl font-bold leading-tight">{item.name}</h3>
                        {item.bundleTitle && (
                          <span className="inline-block mt-1.5 px-2.5 py-0.5 bg-amber-50 border border-amber-200 text-amber-700 text-[10px] font-black uppercase tracking-widest">
                            Bundle: {item.bundleTitle}
                          </span>
                        )}
                      </div>
                      <button
                        onClick={async () => {
                          if (item.bundleTitle) {
                            const result = await PremiumConfirm.fire({
                              title: 'Hapus dari Keranjang?',
                              html: `<b>${item.name}</b> adalah bagian dari bundle <b>${item.bundleTitle}</b>. Hapus item ini saja?`,
                              icon: 'warning',
                              confirmButtonText: 'Ya, Hapus',
                              cancelButtonText: 'Batal',
                            });
                            if (!result.isConfirmed) return;
                          }
                          removeFromCart(item.id);
                        }}
                        className="text-gray-400 hover:text-black transition shrink-0 ml-4"
                      >
                        <Trash2 className="w-5 h-5" />
                      </button>
                    </div>

                    <p className="text-sm text-gray-500 mb-6 font-medium">Color: {item.color || 'Standard'}</p>

                    <div className="flex flex-col sm:flex-row justify-between items-start sm:items-end mt-auto gap-4">
                      
                      {/* Kontrol Kuantitas */}
                      <div className="flex items-center border border-gray-300 rounded-none px-2 py-1">
                        <button onClick={() => updateQuantity(item.id, item.quantity - 1)} className="p-2 hover:bg-gray-100 transition">
                          <Minus className="w-4 h-4" />
                        </button>
                        <span className="w-8 text-center font-bold text-sm">{item.quantity}</span>
                        <button onClick={() => updateQuantity(item.id, item.quantity + 1)} className="p-2 hover:bg-gray-100 transition">
                          <Plus className="w-4 h-4" />
                        </button>
                      </div>

                      {/* Harga */}
                      <div className="text-right">
                        {/* Jika ada diskon, tampilkan harga coret disini (Statis dulu sesuai request UI) */}
                        <div className="text-2xl font-black tracking-tighter">
                          Rp {(item.price * item.quantity).toLocaleString('id-ID')}
                        </div>
                      </div>

                    </div>


                  </div>
                </div>
              ))}
            </div>

            {/* =========================================
                KOLOM KANAN: ORDER SUMMARY
                ========================================= */}
            <div className="w-full lg:w-[380px]">
              <div className="bg-[#f8f8f8] p-8 sticky top-32">
                <h2 className="text-[13px] font-black uppercase tracking-[0.2em] text-gray-400 mb-6">Order Summary</h2>

                {/* Item count */}
                <div className="flex justify-between items-baseline mb-6 pb-6 border-b border-gray-200">
                  <span className="text-[22px] font-black tracking-tighter">
                    {cart.length} item{cart.length !== 1 ? 's' : ''}
                  </span>
                  <span className="text-xl font-black tracking-tighter">Rp {subtotal.toLocaleString('id-ID')}</span>
                </div>

                {/* Breakdown */}
                <div className="space-y-3 mb-6 text-sm">
                  <div className="flex justify-between">
                    <span className="text-gray-500 font-medium">Subtotal</span>
                    <span className="font-bold">Rp {subtotal.toLocaleString('id-ID')}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-gray-500 font-medium">Pengiriman</span>
                    <span className="font-medium text-gray-400 italic">Dihitung di checkout</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-gray-500 font-medium">Pajak (PPN)</span>
                    <span className="font-medium text-gray-400 italic">Sudah termasuk harga</span>
                  </div>
                </div>

                {/* Promo note */}
                <div className="bg-white border border-dashed border-gray-300 rounded px-4 py-3 mb-6 flex items-center gap-3">
                  <svg className="w-4 h-4 text-gray-400 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M9 14.25l6-6m4.5-3.493V21.75l-3.75-1.5-3.75 1.5-3.75-1.5-3.75 1.5V4.757c0-1.108.806-2.057 1.907-2.185a48.507 48.507 0 0111.186 0c1.1.128 1.907 1.077 1.907 2.185z" />
                  </svg>
                  <p className="text-[11px] text-gray-500 font-medium leading-snug">
                    Punya kode promo? Kamu bisa memasukkannya di halaman <span className="font-bold text-gray-700">Checkout</span>.
                  </p>
                </div>

                {/* Estimasi total */}
                <div className="flex justify-between items-baseline mb-1">
                  <span className="text-sm font-bold uppercase tracking-widest text-gray-500">Estimasi Total</span>
                  <span className="text-2xl font-black tracking-tighter">Rp {subtotal.toLocaleString('id-ID')}</span>
                </div>
                <p className="text-[10px] text-gray-400 font-medium mb-8">Sudah termasuk PPN 11% — belum termasuk ongkos kirim</p>

                <button
                  onClick={() => router.push('/checkout')}
                  className="w-full bg-[#131317] text-white py-4 font-bold tracking-widest text-[13px] uppercase hover:bg-black transition-all active:scale-[0.98] shadow-lg mb-4"
                >
                  Lanjut ke Checkout
                </button>

                {/* Security note */}
                <div className="flex items-center justify-center gap-1.5 mb-8">
                  <svg className="w-3.5 h-3.5 text-gray-400" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
                  </svg>
                  <span className="text-[10px] font-bold text-gray-400 uppercase tracking-widest">Pembayaran aman & terenkripsi</span>
                </div>

                {/* Accepted payments */}
                <div>
                  <p className="text-[10px] font-bold text-gray-400 uppercase tracking-widest mb-3">Metode Pembayaran</p>
                  <div className="flex flex-wrap gap-1.5">
                    {['Visa', 'Mastercard', 'QRIS', 'GoPay', 'OVO', 'BCA VA'].map((m) => (
                      <span key={m} className="px-2 py-1 border border-gray-200 rounded text-[9px] font-black text-gray-400 uppercase tracking-wider">
                        {m}
                      </span>
                    ))}
                  </div>
                </div>

              </div>
            </div>

          </div>
        )}
      </div>

      {/* Recently Viewed */}
      {recentlyViewed.length > 0 && (
        <div className="max-w-[1440px] mx-auto px-4 md:px-8 lg:px-12 pb-20">
          <div className="flex items-center justify-between mb-6">
            <h2 className="text-xl font-black uppercase tracking-tight">Recently Viewed</h2>
            <Link href="/shop" className="flex items-center gap-1 text-xs font-bold text-gray-400 hover:text-black transition-colors uppercase tracking-widest">
              Lihat Semua <ChevronRight size={13} />
            </Link>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-4">
            {recentlyViewed.slice(0, 5).map((item) => (
              <Link key={item._id} href={`/product/${typeof item.slug === 'object' ? (item.slug as any)?.current : item.slug}`} className="group flex flex-col gap-2">
                <div className="aspect-square bg-[#f8f8f8] rounded-lg overflow-hidden flex items-center justify-center p-3">
                  <img
                    src={`${item.imageUrl}?w=300&q=80`}
                    alt={item.name}
                    className="w-full h-full object-contain mix-blend-multiply group-hover:scale-105 transition-transform duration-300"
                  />
                </div>
                <div>
                  <p className="text-[12px] font-bold text-[#131317] line-clamp-2 leading-tight">{item.name}</p>
                  <p className="text-[12px] font-black text-[#131317] mt-1">Rp {item.price?.toLocaleString('id-ID')}</p>
                </div>
              </Link>
            ))}
          </div>
        </div>
      )}

      <Footer />
    </main>
  );
}