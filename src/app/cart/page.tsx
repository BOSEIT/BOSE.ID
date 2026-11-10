"use client";

/**
 * Keranjang — pola halaman shop_cart bose.co.kr:
 * Desktop: judul 32px + badge jumlah, tombol hapus terpilih/stok habis, tabel (centang · info produk
 *   dengan kotak opsi abu-abu + stepper · harga · pengiriman), kartu ringkasan kanan berbingkai r12
 *   dengan tombol hitam "Pesan (n)".
 * HP: pilih semua, kartu item bertumpuk, ringkasan & tombol di bawah.
 */

import { useCartStore } from '@/store/cart';
import { useRecentlyViewedStore } from '@/store/recentlyViewed';
import { useRouter } from 'next/navigation';
import Header from '@/components/Header';
import Footer from '@/components/Footer';
import Link from 'next/link';
import { Minus, Plus, X, Check } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { auth } from '@/lib/firebase';
import { onAuthStateChanged } from 'firebase/auth';
import { PremiumConfirm } from '@/lib/premiumAlert';
import { checkoutHref, ORDER_LOGIN_HREF } from '@/lib/authNav';
import KrRail from '@/components/home/KrRail';
import ProductCard from '@/components/ProductCard';

function TrashIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v6M14 11v6" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />
    </svg>
  );
}

function Box({ checked, onChange, label }: { checked: boolean; onChange: () => void; label: string }) {
  return (
    <button type="button" role="checkbox" aria-checked={checked} aria-label={label} onClick={onChange}
      className={`shrink-0 w-[20px] h-[20px] border flex items-center justify-center ${checked ? 'bg-[#181818] border-[#181818]' : 'bg-white border-[#bbb]'}`}>
      {checked && <Check size={14} strokeWidth={3} className="text-white" />}
    </button>
  );
}

export default function CartPage() {
  const { cart, removeFromCart, updateQuantity } = useCartStore();
  const { items: recentlyViewed } = useRecentlyViewedStore();
  const router = useRouter();
  const [isLoggedIn, setIsLoggedIn] = useState(false);
  const [unselected, setUnselected] = useState<Set<string>>(new Set());

  useEffect(() => onAuthStateChanged(auth, (user) => setIsLoggedIn(!!user && !user.isAnonymous)), []);

  const subtotal = cart.reduce((total, item) => total + item.price * item.quantity, 0);
  const totalQty = cart.reduce((n, item) => n + item.quantity, 0);
  const selectedIds = useMemo(() => cart.map((i) => i.id).filter((id) => !unselected.has(id)), [cart, unselected]);
  const allSelected = cart.length > 0 && selectedIds.length === cart.length;

  const toggleOne = (id: string) => setUnselected((prev) => {
    const next = new Set(prev);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });
  const toggleAll = () => setUnselected(allSelected ? new Set(cart.map((i) => i.id)) : new Set());

  const removeItem = async (id: string, name: string, bundleTitle?: string) => {
    if (bundleTitle) {
      const r = await PremiumConfirm.fire({ title: 'Hapus dari keranjang?', html: `<b>${name}</b> adalah bagian dari paket <b>${bundleTitle}</b>. Hapus item ini saja?`, icon: 'warning', confirmButtonText: 'Ya, hapus', cancelButtonText: 'Batal' });
      if (!r.isConfirmed) return;
    }
    removeFromCart(id);
  };
  const removeSelected = async () => {
    if (!selectedIds.length) return;
    const r = await PremiumConfirm.fire({ title: 'Hapus item terpilih?', text: `${selectedIds.length} item akan dihapus dari keranjang.`, icon: 'warning', confirmButtonText: 'Hapus', cancelButtonText: 'Batal' });
    if (!r.isConfirmed) return;
    selectedIds.forEach((id) => removeFromCart(id));
  };

  const rp = (n: number) => `Rp ${n.toLocaleString('id-ID')}`;

  return (
    <main className="kr-ui min-h-screen bg-white text-[#181818]">
      <Header navData={null} />

      <div className="max-w-[1240px] mx-auto px-[15px] md:px-[20px] pt-[24px] md:pt-[78px] pb-[80px]">
        {cart.length === 0 ? (
          <div className="py-[100px] text-center">
            <h1 className="text-[26px] md:text-[32px] font-bold">Keranjang</h1>
            <p className="text-[15px] text-[#757575] mt-[16px]">Keranjang Anda masih kosong.</p>
            <Link href="/shop" className="inline-flex items-center h-[48px] px-[40px] mt-[24px] bg-[#181818] text-white text-[15px] rounded-[8px]">Lanjut belanja</Link>
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,840px)_320px] gap-[24px] lg:gap-[40px] justify-between">
            {/* ===== DAFTAR ===== */}
            <div>
              <div className="flex items-center justify-between gap-3">
                <h1 className="hidden md:flex items-center gap-[10px] text-[32px] font-bold">
                  Keranjang <span className="w-[24px] h-[24px] rounded-full bg-[#181818] text-white text-[13px] leading-[24px] text-center">{cart.length}</span>
                </h1>
                <label className="md:hidden flex items-center gap-[8px] text-[16px] font-bold whitespace-nowrap">
                  <Box checked={allSelected} onChange={toggleAll} label="Pilih semua" /> Pilih semua
                </label>
                <div className="flex gap-[8px]">
                  <button type="button" onClick={removeSelected} disabled={!selectedIds.length}
                    className="h-[36px] md:h-[40px] px-[10px] md:px-[12px] border border-[rgba(24,24,24,0.2)] rounded-[4px] text-[13px] md:text-[14px] whitespace-nowrap disabled:opacity-40">Hapus terpilih</button>
                  <button type="button" disabled className="h-[36px] md:h-[40px] px-[10px] md:px-[12px] bg-[#f4f4f4] text-[#bbb] rounded-[4px] text-[13px] md:text-[14px] whitespace-nowrap">Stok habis</button>
                </div>
              </div>
              {!isLoggedIn && (
                <p className="text-[13px] text-[#757575] mt-[12px]">
                  Punya akun? <Link href={ORDER_LOGIN_HREF} className="text-[#181818] underline underline-offset-2">Masuk</Link> untuk mengumpulkan Bose Points dan checkout lebih cepat.
                </p>
              )}

              {/* Kepala tabel (desktop) */}
              <div className="hidden md:grid grid-cols-[44px_1fr_126px_126px] items-center h-[52px] mt-[24px] border-y border-[#e5e5e5] text-[14px] text-[#757575]">
                <span className="pl-[14px]"><Box checked={allSelected} onChange={toggleAll} label="Pilih semua" /></span>
                <span className="pl-[12px]">Info produk</span>
                <span className="text-center">Harga</span>
                <span className="text-center">Pengiriman</span>
              </div>

              <ul className="border-t border-[#e5e5e5] md:border-t-0 mt-[16px] md:mt-0">
                {cart.map((item) => (
                  <li key={item.id} className="md:grid md:grid-cols-[44px_1fr_126px_126px] border-b border-[#e5e5e5] py-[16px] md:py-0">
                    <div className="flex md:block gap-[12px] md:pl-[14px] md:pt-[16px]">
                      <Box checked={!unselected.has(item.id)} onChange={() => toggleOne(item.id)} label={`Pilih ${item.name}`} />
                      {/* HP: info di samping kotak centang */}
                      <div className="md:hidden flex gap-[12px] flex-1 min-w-0">
                        <span className="shrink-0 w-[60px] h-[60px] rounded-[8px] bg-[#f4f4f4] overflow-hidden">{item.image && <img src={item.image} alt="" className="w-full h-full object-contain mix-blend-multiply p-1" />}</span>
                        <p className="text-[16px] leading-[1.5] flex-1 min-w-0">{item.name}</p>
                      </div>
                    </div>

                    {/* Info produk */}
                    <div className="md:flex gap-[12px] md:px-[12px] md:py-[12px] md:border-r md:border-[#e5e5e5]">
                      <span className="hidden md:block shrink-0 w-[78px] h-[78px] rounded-[8px] bg-[#f4f4f4] overflow-hidden">{item.image && <img src={item.image} alt="" className="w-full h-full object-contain mix-blend-multiply p-1.5" />}</span>
                      <div className="flex-1 min-w-0">
                        <div className="hidden md:flex items-start justify-between gap-3">
                          <p className="text-[16px] leading-[1.5]">{item.name}</p>
                          <button type="button" aria-label={`Hapus ${item.name}`} onClick={() => removeItem(item.id, item.name, item.bundleTitle)} className="shrink-0 p-1 text-[#757575] hover:text-[#181818]"><TrashIcon /></button>
                        </div>
                        <div className="mt-[10px] bg-[#f8f8f8] rounded-[6px] p-[12px]">
                          <div className="flex items-center gap-[8px]">
                            <span className="shrink-0 text-[12px] text-[#757575] border border-[#ddd] bg-white rounded-[4px] px-[6px] py-[1px]">Wajib</span>
                            <span className="flex-1 min-w-0 text-[14px] font-medium truncate">Warna: {item.color || 'Standard'}</span>
                            <button type="button" aria-label="Hapus item" onClick={() => removeItem(item.id, item.name, item.bundleTitle)} className="shrink-0 p-0.5 text-[#757575] hover:text-[#181818]"><X size={16} /></button>
                          </div>
                          {item.bundleTitle && <p className="text-[12px] text-[#757575] mt-[4px]">Paket: {item.bundleTitle}</p>}
                          <div className="flex items-center justify-between mt-[12px]">
                            <div className="flex items-center h-[32px] border border-[#ddd] rounded-[4px] bg-white">
                              <button type="button" aria-label="Kurangi" onClick={() => updateQuantity(item.id, item.quantity - 1)} disabled={item.quantity <= 1} className="w-[34px] h-full flex items-center justify-center text-[#999] disabled:opacity-40"><Minus size={14} /></button>
                              <span className="w-[32px] text-center text-[14px] font-bold">{item.quantity}</span>
                              <button type="button" aria-label="Tambah" onClick={() => updateQuantity(item.id, item.quantity + 1)} className="w-[34px] h-full flex items-center justify-center text-[#181818]"><Plus size={14} /></button>
                            </div>
                            <span className="text-[15px] font-bold">{rp(item.price * item.quantity)}</span>
                          </div>
                        </div>
                      </div>
                    </div>

                    {/* Harga & pengiriman */}
                    <div className="hidden md:flex flex-col items-center justify-center md:border-r md:border-[#e5e5e5] text-[16px] font-bold">{rp(item.price * item.quantity)}</div>
                    <div className="hidden md:flex flex-col items-center justify-center text-center">
                      <span className="text-[15px] font-bold">Dihitung</span>
                      <span className="text-[13px] text-[#999]">di checkout</span>
                    </div>
                    {/* HP: ringkasan per item */}
                    <dl className="md:hidden mt-[14px] text-[14px]">
                      <div className="flex justify-between font-bold text-[16px] py-[6px] border-b border-[#eee]"><dt>Harga</dt><dd>{rp(item.price * item.quantity)}</dd></div>
                      <div className="flex justify-between text-[#757575] pt-[8px]"><dt>Pengiriman</dt><dd className="text-[#181818] font-bold">Dihitung di checkout</dd></div>
                    </dl>
                    <div className="md:hidden flex gap-[8px] mt-[12px]">
                      <button type="button" aria-label={`Hapus ${item.name}`} onClick={() => removeItem(item.id, item.name, item.bundleTitle)} className="w-[40px] h-[40px] border border-[#ddd] rounded-[4px] flex items-center justify-center"><TrashIcon /></button>
                    </div>
                  </li>
                ))}
              </ul>
            </div>

            {/* ===== RINGKASAN ===== */}
            <aside className="lg:sticky lg:top-[20px] h-max">
              <div className="border-t-[8px] border-[#f4f4f4] lg:border lg:border-[#181818] lg:rounded-[12px] pt-[20px] lg:p-[20px]">
                <p className="hidden lg:block text-[17px] font-bold">Ringkasan pesanan</p>
                <dl className="mt-[14px] text-[14px] space-y-[12px] pb-[16px] border-b border-[#e5e5e5]">
                  <div className="flex justify-between"><dt className="text-[#757575]">Total harga produk ({totalQty})</dt><dd className="font-bold">{rp(subtotal)}</dd></div>
                  <div className="flex justify-between"><dt className="text-[#757575]">Ongkos kirim</dt><dd className="font-bold">Dihitung di checkout</dd></div>
                  <div className="flex justify-between"><dt className="text-[#757575]">PPN</dt><dd className="font-bold">Sudah termasuk</dd></div>
                </dl>
                <div className="flex justify-between items-baseline pt-[16px]">
                  <span className="text-[18px] lg:text-[20px] font-bold">Total pesanan</span>
                  <span className="text-[20px] font-bold">{rp(subtotal)}</span>
                </div>
                <button type="button" onClick={async () => router.push(await checkoutHref())}
                  className="w-full h-[48px] mt-[16px] bg-[#181818] text-white text-[16px] rounded-[8px] flex items-center justify-center gap-[8px]">
                  Pesan <span className="w-[20px] h-[20px] rounded-full bg-white text-[#181818] text-[12px] leading-[20px] font-bold">{cart.length}</span>
                </button>
                <p className="text-[12px] text-[#757575] text-center mt-[10px] leading-[1.5]">Kode promo & Bose Points bisa dipakai di halaman checkout.<br />Pembayaran aman melalui Midtrans.</p>
              </div>
            </aside>
          </div>
        )}
      </div>

      {recentlyViewed.length > 0 && (
        <div className="pb-[60px]">
          <KrRail title="Terakhir Dilihat">
            {recentlyViewed.slice(0, 8).map((item: any) => <ProductCard key={item._id} product={item} />)}
          </KrRail>
        </div>
      )}

      <Footer />
    </main>
  );
}
