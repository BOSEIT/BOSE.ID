"use client";

import KrRail from '@/components/home/KrRail';
import { KrTag } from '@/components/ProductCard';
import { useState, useEffect } from 'react';
import Link from '@/components/AppLink';
import { useCartStore } from '@/store/cart';
import toast from 'react-hot-toast';
import { Check, X, ShoppingBag, ExternalLink, Package } from 'lucide-react';

interface ProductSnippet {
  name: string;
  price: number;
  slug: string;
  tagline?: string;
  imageUrl?: string;
  images?: string[];
  miniFeatures?: { title: string; subtitle?: string }[];
  filterFeatures?: { title: string }[];
}

interface BundleItemData {
  product: ProductSnippet;
  discountAmount: number;
  label?: string;
}

interface Bundle {
  _id: string;
  title: string;
  badge?: string;
  description?: string;
  expiryDate?: string;
  soldCount?: number;
  mainProduct: ProductSnippet;
  bundleItems: BundleItemData[];
}

/* ─── Countdown hook ─── */
function useCountdown(expiryDate?: string) {
  const calcRemaining = () => {
    if (!expiryDate) return null;
    const diff = new Date(expiryDate).getTime() - Date.now();
    if (diff <= 0) return null;
    return {
      h: Math.floor(diff / 3600000),
      m: Math.floor((diff % 3600000) / 60000),
      s: Math.floor((diff % 60000) / 1000),
    };
  };

  const [remaining, setRemaining] = useState<{ h: number; m: number; s: number } | null>(null);

  useEffect(() => {
    if (!expiryDate) return;
    setRemaining(calcRemaining());
    const id = setInterval(() => setRemaining(calcRemaining()), 1000);
    return () => clearInterval(id);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [expiryDate]);

  return remaining;
}

/* ─── Animated savings number ─── */
function AnimatedSavings({ amount }: { amount: number }) {
  return (
    <span key={amount} className="inline-block animate-in slide-in-from-bottom-1 fade-in duration-300">
      Rp {amount.toLocaleString('id-ID')}
    </span>
  );
}


/* ─── Full-detail modal ─── */
function BundleModal({ bundle, onClose }: { bundle: Bundle; onClose: () => void }) {
  const [selected, setSelected] = useState<boolean[]>(bundle.bundleItems.map(() => true));
  const [focusedIdx, setFocusedIdx] = useState<number | null>(null); // null = main product
  const [imgIdx, setImgIdx] = useState(0);
  const { addToCart } = useCartStore();
  const countdown = useCountdown(bundle.expiryDate);

  const focusedProduct = focusedIdx === null ? bundle.mainProduct : bundle.bundleItems[focusedIdx].product;
  const imgs = focusedProduct.images?.filter(Boolean) ?? (focusedProduct.imageUrl ? [focusedProduct.imageUrl] : []);

  const selectedItems = bundle.bundleItems.filter((_, i) => selected[i]);
  const bundleTotal = bundle.mainProduct.price + selectedItems.reduce((s, it) => s + (it.product.price - it.discountAmount), 0);
  const regularTotal = bundle.mainProduct.price + selectedItems.reduce((s, it) => s + it.product.price, 0);
  const totalSavings = selectedItems.reduce((s, it) => s + it.discountAmount, 0);

  const toggle = (i: number) => setSelected(prev => prev.map((v, idx) => idx === i ? !v : v));

  const handleFocusItem = (idx: number | null) => {
    setFocusedIdx(idx);
    setImgIdx(0);
  };

  const handleAddBundle = () => {
    addToCart({ id: `${bundle.mainProduct.slug}-main`, name: bundle.mainProduct.name, price: bundle.mainProduct.price, image: bundle.mainProduct.imageUrl ?? '', quantity: 1, bundleTitle: bundle.title });
    selectedItems.forEach(it => {
      addToCart({ id: `${it.product.slug}-bundle`, name: it.product.name, price: it.product.price - it.discountAmount, image: it.product.imageUrl ?? '', quantity: 1, bundleTitle: bundle.title });
    });
    toast.success(`${1 + selectedItems.length} item ditambahkan ke keranjang.`, { duration: 3000 });
    onClose();
  };

  useEffect(() => {
    const handler = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [onClose]);

  useEffect(() => {
    document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = ''; };
  }, []);

  const pct = regularTotal > 0 && totalSavings > 0 ? Math.round((totalSavings / regularTotal) * 100) : 0;
  const pad = (n: number) => String(n).padStart(2, '0');

  // Tampilan pola kotak beli bose.co.kr: galeri abu-abu + thumbnail, label, harga merah, kotak info #f5f5f5, tombol hitam 46px
  return (
    <div className="kr-ui fixed inset-0 z-[120] flex items-end md:items-center justify-center bg-black/50 p-0 md:p-6" onClick={onClose} role="dialog" aria-modal="true" aria-label={bundle.title}>
      <div className="bg-white w-full md:max-w-[1000px] max-h-[94vh] md:max-h-[90vh] flex flex-col shadow-[0_6px_24px_rgba(0,0,0,0.18)]" onClick={e => e.stopPropagation()}>
        {/* Kepala */}
        <div className="flex items-center justify-between gap-4 px-[20px] md:px-[30px] h-[60px] border-b border-[#e8e8e8] shrink-0">
          <p className="font-poppins text-[16px] md:text-[18px] text-[#181818] truncate">Paket Hemat</p>
          <button type="button" onClick={onClose} aria-label="Tutup" className="p-1.5 text-[#181818] hover:opacity-60"><X size={22} strokeWidth={1.6} /></button>
        </div>

        <div className="flex-1 overflow-y-auto">
          <div className="grid grid-cols-1 md:grid-cols-[380px_1fr] gap-[24px] md:gap-[40px] p-[20px] md:p-[30px]">
            {/* Galeri */}
            <div>
              <div className="relative w-full aspect-square bg-[#f4f4f4]">
                {imgs[imgIdx]
                  ? <img src={`${imgs[imgIdx]}?w=760&q=90&auto=format`} alt={focusedProduct.name} className="absolute inset-0 w-full h-full object-contain p-[6%] mix-blend-multiply" />
                  : <span className="absolute inset-0 flex items-center justify-center"><Package size={48} className="text-[#ccc]" /></span>}
                <span className="absolute top-[4px] left-[4px] bg-[#ff0000] text-white text-[12px] leading-[20px] px-[6px] py-[3px] rounded-[3px]">{focusedIdx === null ? 'UTAMA' : 'TAMBAHAN'}</span>
              </div>
              {imgs.length > 1 && (
                <div className="flex gap-[2px] mt-[8px] overflow-x-auto">
                  {imgs.slice(0, 6).map((img, i) => (
                    <button key={i} type="button" onClick={() => setImgIdx(i)} aria-label={`Foto ${i + 1}`}
                      className={`shrink-0 w-[56px] h-[56px] bg-[#f4f4f4] ${imgIdx === i ? 'outline outline-1 -outline-offset-1 outline-[#181818]' : 'opacity-70 hover:opacity-100'}`}>
                      <img src={`${img}?w=120&q=80&auto=format`} alt="" className="w-full h-full object-contain p-1 mix-blend-multiply" />
                    </button>
                  ))}
                </div>
              )}
              <p className="text-[14px] text-[#181818] mt-[12px]">{focusedProduct.name}</p>
              {focusedProduct.tagline && <p className="text-[13px] leading-[1.6] text-[rgba(24,24,24,0.6)] mt-[4px] line-clamp-3">{focusedProduct.tagline}</p>}
              <Link href={`/product/${focusedProduct.slug}`} target="_blank" className="inline-flex items-center gap-1 mt-[8px] text-[13px] text-[#181818] underline underline-offset-2">
                Lihat halaman produk <ExternalLink size={12} />
              </Link>
            </div>

            {/* Kotak beli */}
            <div>
              <div className="flex flex-wrap gap-[4px]">
                <KrTag text="PAKET" tone="dark" />
                {bundle.badge && <KrTag text={bundle.badge} tone="red" />}
              </div>
              <h2 className="font-poppins text-[22px] leading-[34px] md:text-[26px] md:leading-[40px] text-[#181818] mt-[10px]">{bundle.title}</h2>
              {bundle.description && <p className="text-[15px] leading-[1.7] text-[rgba(24,24,24,0.7)] mt-[6px]">{bundle.description}</p>}

              <div className="mt-[14px]">
                {totalSavings > 0 && <p className="text-[16px] text-[rgba(24,24,24,0.5)] line-through">Rp {regularTotal.toLocaleString('id-ID')}</p>}
                <p className="text-[24px] md:text-[26px] leading-[34px] font-bold text-[#181818]">
                  {pct > 0 && <span className="text-[#d70902] mr-[6px]">{pct}%</span>}
                  Rp {bundleTotal.toLocaleString('id-ID')}
                </p>
                {totalSavings > 0 && <p className="text-[13px] text-[#1665ea] mt-[2px]">Hemat <AnimatedSavings amount={totalSavings} /> dari harga satuan</p>}
                {countdown && (
                  <p className="flex items-center gap-[5px] text-[15px] text-[#181818] mt-[6px]">
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true"><circle cx="12" cy="12" r="9.5" stroke="currentColor" strokeWidth="1.6" /><path d="M12 6.5V12l3.5 2" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" /></svg>
                    Berakhir dalam {pad(countdown.h)}:{pad(countdown.m)}:{pad(countdown.s)}
                  </p>
                )}
                {bundle.soldCount && bundle.soldCount > 0 ? <p className="text-[13px] text-[#757575] mt-[4px]">{bundle.soldCount.toLocaleString('id-ID')} paket terjual minggu ini</p> : null}
              </div>

              {/* Daftar isi paket */}
              <p className="text-[14.45px] font-semibold text-[#181818] mt-[24px] pb-[8px]">Isi paket <span className="font-normal text-[#757575]">— centang item tambahan yang diinginkan</span></p>
              <div className="rounded-[8px] overflow-hidden bg-[#f5f5f5] divide-y divide-[#e8e8e8]">
                <button type="button" onClick={() => handleFocusItem(null)} className={`w-full flex items-center gap-[12px] p-[12px] text-left ${focusedIdx === null ? 'bg-[#ededed]' : 'hover:bg-[#efefef]'}`}>
                  <span className="shrink-0 w-[18px] h-[18px] bg-[#181818] flex items-center justify-center" aria-hidden="true"><Check size={12} strokeWidth={3} className="text-white" /></span>
                  <span className="shrink-0 w-[56px] h-[56px] bg-white">{bundle.mainProduct.imageUrl ? <img src={`${bundle.mainProduct.imageUrl}?w=120&q=80&auto=format`} alt="" className="w-full h-full object-contain p-1 mix-blend-multiply" /> : null}</span>
                  <span className="flex-1 min-w-0">
                    <span className="block text-[11px] text-white bg-[#181818] rounded-[12px] px-[8px] py-[1px] w-max mb-[4px]">Utama</span>
                    <span className="block text-[14px] text-[#181818] truncate">{bundle.mainProduct.name}</span>
                  </span>
                  <span className="shrink-0 text-[14px] font-bold text-[#181818]">Rp {bundle.mainProduct.price.toLocaleString('id-ID')}</span>
                </button>
                {bundle.bundleItems.map((item, i) => {
                  const isSelected = selected[i];
                  return (
                    <div key={i} className={`flex items-center gap-[12px] p-[12px] ${focusedIdx === i ? 'bg-[#ededed]' : ''} ${isSelected ? '' : 'opacity-60'}`}>
                      <button type="button" role="checkbox" aria-checked={isSelected} aria-label={`Sertakan ${item.product.name}`} onClick={() => toggle(i)}
                        className={`shrink-0 w-[18px] h-[18px] border flex items-center justify-center ${isSelected ? 'bg-[#181818] border-[#181818]' : 'bg-white border-[#999]'}`}>
                        {isSelected && <Check size={12} strokeWidth={3} className="text-white" />}
                      </button>
                      <button type="button" onClick={() => handleFocusItem(i)} className="flex-1 min-w-0 flex items-center gap-[12px] text-left">
                        <span className="shrink-0 w-[56px] h-[56px] bg-white">{item.product.imageUrl ? <img src={`${item.product.imageUrl}?w=120&q=80&auto=format`} alt="" className="w-full h-full object-contain p-1 mix-blend-multiply" /> : null}</span>
                        <span className="min-w-0">
                          {item.label && <span className="block text-[11px] text-[#181818] border border-[rgba(24,24,24,0.3)] rounded-[12px] px-[8px] py-[0px] w-max mb-[4px]">{item.label}</span>}
                          <span className="block text-[14px] text-[#181818] truncate">{item.product.name}</span>
                          <span className="block text-[12px] text-[#d70902]">Hemat Rp {item.discountAmount.toLocaleString('id-ID')}</span>
                        </span>
                      </button>
                      <span className="shrink-0 text-right">
                        <span className="block text-[12px] text-[rgba(24,24,24,0.5)] line-through">Rp {item.product.price.toLocaleString('id-ID')}</span>
                        <span className="block text-[14px] font-bold text-[#181818]">Rp {(item.product.price - item.discountAmount).toLocaleString('id-ID')}</span>
                      </span>
                    </div>
                  );
                })}
              </div>

              {/* Rincian harga per pilihan */}
              {bundle.bundleItems.length > 0 && (
                <dl className="mt-[20px] border-t border-[#e8e8e8]">
                  {Array.from({ length: bundle.bundleItems.length + 1 }, (_, tierCount) => {
                    const tierItems = bundle.bundleItems.slice(0, tierCount);
                    const tierBundle = bundle.mainProduct.price + tierItems.reduce((acc, it) => acc + (it.product.price - it.discountAmount), 0);
                    const tierSavings = tierItems.reduce((acc, it) => acc + it.discountAmount, 0);
                    const label = tierCount === 0 ? 'Produk utama saja' : tierCount === bundle.bundleItems.length && tierCount > 1 ? 'Semua item' : `Utama + ${tierCount} item`;
                    return (
                      <div key={tierCount} className="flex gap-[12px] py-[10px] border-b border-[#e8e8e8] text-[14px]">
                        <dt className="w-[150px] shrink-0 font-semibold text-[#717680]">{label}</dt>
                        <dd className="flex-1 text-[#15181e]">Rp {tierBundle.toLocaleString('id-ID')}{tierSavings > 0 && <span className="text-[#d70902] ml-2">hemat Rp {tierSavings.toLocaleString('id-ID')}</span>}</dd>
                      </div>
                    );
                  })}
                </dl>
              )}
            </div>
          </div>
        </div>

        {/* Kaki: tombol */}
        <div className="shrink-0 border-t border-[#e8e8e8] px-[20px] md:px-[30px] py-[14px] flex items-center gap-[12px]">
          <div className="hidden md:block flex-1">
            <p className="text-[13px] text-[#757575]">Total {1 + selectedItems.length} produk</p>
            <p className="text-[20px] font-bold text-[#181818]">Rp {bundleTotal.toLocaleString('id-ID')}</p>
          </div>
          <button type="button" onClick={onClose} className="h-[46px] px-[24px] border border-[rgba(24,24,24,0.2)] text-[14px] text-[#181818] hover:border-[#181818]">Tutup</button>
          <button type="button" onClick={handleAddBundle} disabled={selectedItems.length === 0 && bundle.bundleItems.length > 0}
            className="flex-1 md:flex-none md:min-w-[240px] h-[46px] bg-[#181818] text-white text-[14px] flex items-center justify-center gap-2 disabled:opacity-40">
            <ShoppingBag size={15} strokeWidth={1.6} /> Masukkan paket ke keranjang
          </button>
        </div>
      </div>
    </div>
  );
}

/* ─── Bundle card — pola kartu produk bose.co.kr (+ kotak "GIFT" berisi item bundle) ─── */
function BundleCard({ bundle }: { bundle: Bundle }) {
  const [showModal, setShowModal] = useState(false);

  const maxSavings = bundle.bundleItems.reduce((s, it) => s + it.discountAmount, 0);
  const regularTotal = bundle.mainProduct.price + bundle.bundleItems.reduce((s, it) => s + it.product.price, 0);
  const bundleTotal = regularTotal - maxSavings;
  const pct = regularTotal > 0 && maxSavings > 0 ? Math.round((maxSavings / regularTotal) * 100) : 0;

  return (
    <>
      <div
        role="button"
        tabIndex={0}
        onClick={() => setShowModal(true)}
        onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setShowModal(true); } }}
        className="kr-ui group w-full cursor-pointer text-center md:text-left"
      >
        <div className="relative w-full aspect-square bg-[#f4f4f4] overflow-hidden">
          {bundle.mainProduct.imageUrl ? (
            <img src={`${bundle.mainProduct.imageUrl}?w=700&q=90&auto=format`} alt={bundle.mainProduct.name} loading="lazy"
              className="absolute inset-0 w-full h-full object-contain p-[10%] mix-blend-multiply transition-transform duration-700 md:group-hover:scale-[1.04]" />
          ) : (
            <span className="absolute inset-0 flex items-center justify-center"><Package size={44} className="text-[#ccc]" /></span>
          )}

          <span className="absolute top-[3px] left-[3px] z-10 bg-[#ff0000] text-white text-[10px] md:text-[10.6px] leading-[17px] md:leading-[18px] p-[3px] md:p-[4.5px] rounded-[3px]">
            PAKET
          </span>

          {/* Kotak item bundle di kanan bawah — seperti kotak "+ GIFT" bose.co.kr */}
          {bundle.bundleItems.length > 0 && (
            <div className="absolute right-[6%] bottom-[38px] md:bottom-[44px] z-10 flex items-center gap-[4px]">
              <span className="w-[14px] h-[14px] rounded-full bg-[#181818] text-white text-[11px] leading-[14px] font-bold text-center">+</span>
              {bundle.bundleItems.slice(0, 2).map((item, i) => (
                <span key={i} className="w-[44px] h-[44px] md:w-[64px] md:h-[64px] bg-white rounded-[8px] border border-[#ddd] flex items-center justify-center overflow-hidden">
                  {item.product.imageUrl
                    ? <img src={`${item.product.imageUrl}?w=140&q=80&auto=format`} alt={item.product.name} className="w-full h-full object-contain p-[4px] mix-blend-multiply" />
                    : <Package size={18} className="text-[#ccc]" />}
                </span>
              ))}
            </div>
          )}

          <div className="absolute inset-x-0 bottom-0 z-10 h-[28px] md:h-[33px] bg-[rgba(33,33,33,0.64)] text-white text-[12px] leading-[20px] md:leading-[20.6px] p-[4px] md:p-[6px] text-center truncate">
            {bundle.bundleItems.length + 1} produk{maxSavings > 0 ? ` · Hemat Rp ${maxSavings.toLocaleString('id-ID')}` : ''}
          </div>
        </div>

        <h3 className="font-poppins text-[13px] leading-[18.2px] md:text-[15px] md:leading-[21px] text-[#181818] mt-[16px] md:mt-[18px] line-clamp-2">
          {bundle.title}
        </h3>
        {maxSavings > 0 && (
          <p className="text-[11px] md:text-[11.2px] leading-[15.7px] text-[rgba(24,24,24,0.5)] line-through mt-[8px]">
            Rp {regularTotal.toLocaleString('id-ID')}
          </p>
        )}
        <p className={`text-[15px] md:text-[16px] leading-[20.8px] font-bold text-[#181818] ${maxSavings > 0 ? 'mt-[1px]' : 'mt-[10px]'}`}>
          {pct > 0 && <span className="text-[#fe5356] mr-[4px]">{pct}%</span>}
          Rp {bundleTotal.toLocaleString('id-ID')}
        </p>
        <div className="flex flex-wrap gap-[4px] mt-[11px] md:mt-[12px]">
          <KrTag text="PAKET" tone="dark" />
          {bundle.badge && <KrTag text={bundle.badge} tone="red" />}
        </div>
      </div>

      {showModal && <BundleModal bundle={bundle} onClose={() => setShowModal(false)} />}
    </>
  );
}

/* ─── Section ─── */
export default function BundleSection({ bundles, title = 'Paket Hemat' }: { bundles: Bundle[]; title?: string }) {
  if (!bundles || bundles.length === 0) return null;
  return (
    <KrRail title={title}>
      {bundles.map(b => <BundleCard key={b._id} bundle={b} />)}
    </KrRail>
  );
}
