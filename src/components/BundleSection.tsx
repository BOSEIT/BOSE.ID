"use client";

import { useState, useEffect } from 'react';
import Link from 'next/link';
import { useCartStore } from '@/store/cart';
import toast from 'react-hot-toast';
import { Check, X, ShoppingBag, ExternalLink, Package, ChevronDown } from 'lucide-react';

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

/* ─── Savings progress bar ─── */
function SavingsBar({ current, max }: { current: number; max: number }) {
  const pct = max > 0 ? Math.round((current / max) * 100) : 0;
  if (max === 0) return null;
  return (
    <div className="mt-3">
      <div className="flex justify-between items-center mb-1.5">
        <p className="text-[9px] font-black uppercase tracking-[0.2em] text-white/40">Potensi Penghematan</p>
        <p className="text-[9px] font-black text-white/60">{pct}% dari maks.</p>
      </div>
      <div className="h-1 bg-white/10 rounded-full overflow-hidden">
        <div className="h-full bg-white rounded-full transition-all duration-500" style={{ width: `${pct}%` }} />
      </div>
      <div className="flex justify-between mt-1">
        <p className="text-[9px] text-white/30">Rp 0</p>
        <p className="text-[9px] text-white/30">Hemat Rp {max.toLocaleString('id-ID')}</p>
      </div>
    </div>
  );
}

/* ─── Full-detail modal ─── */
function BundleModal({ bundle, onClose }: { bundle: Bundle; onClose: () => void }) {
  const [selected, setSelected] = useState<boolean[]>(bundle.bundleItems.map(() => true));
  const [focusedIdx, setFocusedIdx] = useState<number | null>(null); // null = main product
  const [imgIdx, setImgIdx] = useState(0);
  const [expandedIdx, setExpandedIdx] = useState<number | null>(null);
  const { addToCart } = useCartStore();
  const countdown = useCountdown(bundle.expiryDate);

  const focusedProduct = focusedIdx === null ? bundle.mainProduct : bundle.bundleItems[focusedIdx].product;
  const focusedDiscount = focusedIdx === null ? 0 : bundle.bundleItems[focusedIdx].discountAmount;
  const imgs = focusedProduct.images?.filter(Boolean) ?? (focusedProduct.imageUrl ? [focusedProduct.imageUrl] : []);

  const selectedItems = bundle.bundleItems.filter((_, i) => selected[i]);
  const bundleTotal = bundle.mainProduct.price + selectedItems.reduce((s, it) => s + (it.product.price - it.discountAmount), 0);
  const regularTotal = bundle.mainProduct.price + selectedItems.reduce((s, it) => s + it.product.price, 0);
  const totalSavings = selectedItems.reduce((s, it) => s + it.discountAmount, 0);
  const maxSavings = bundle.bundleItems.reduce((s, it) => s + it.discountAmount, 0);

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

  return (
    <div
      className="fixed inset-0 z-50 flex items-end md:items-center justify-center bg-black/70 backdrop-blur-sm p-0 md:p-6"
      onClick={onClose}
    >
      <div
        className="bg-white w-full md:max-w-5xl md:rounded-3xl overflow-hidden flex flex-col max-h-[96vh] md:max-h-[90vh]"
        onClick={e => e.stopPropagation()}
      >
        {/* Header */}
        <div className="bg-[#131317] px-5 md:px-8 py-5 shrink-0">
          <div className="flex items-start justify-between gap-4">
            <div className="min-w-0">
              <p className="text-white/30 text-[9px] font-black uppercase tracking-[0.3em] mb-1">Bundle Deal</p>
              <h2 className="text-white font-black text-xl md:text-2xl tracking-tight">{bundle.title}</h2>
              {bundle.description && <p className="text-white/40 text-[11px] font-medium mt-1">{bundle.description}</p>}
              {bundle.soldCount && bundle.soldCount > 0 && (
                <p className="text-white/30 text-[10px] font-bold mt-1.5 uppercase tracking-widest">
                  {bundle.soldCount.toLocaleString('id-ID')} bundle terjual minggu ini
                </p>
              )}
            </div>
            <div className="shrink-0 flex flex-col items-end gap-2">
              {bundle.badge && (
                <span className="bg-[#0255cc] text-white text-[9px] font-black uppercase tracking-widest px-3 py-1.5 rounded-none">
                  {bundle.badge}
                </span>
              )}
              {countdown && (
                <div className="text-right">
                  <p className="text-white/30 text-[8px] font-black uppercase tracking-widest mb-0.5">Berakhir dalam</p>
                  <p className="text-white font-black text-sm tabular-nums">
                    {String(countdown.h).padStart(2, '0')}<span className="text-white/30 mx-0.5">:</span>
                    {String(countdown.m).padStart(2, '0')}<span className="text-white/30 mx-0.5">:</span>
                    {String(countdown.s).padStart(2, '0')}
                  </p>
                </div>
              )}
              <button
                onClick={onClose}
                className="w-8 h-8 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center transition-colors"
              >
                <X size={14} className="text-white" />
              </button>
            </div>
          </div>
          <SavingsBar current={totalSavings} max={maxSavings} />
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto">
          <div className="flex flex-col md:flex-row">

            {/* Left — image viewer */}
            <div className="md:w-[360px] md:shrink-0 p-5 md:p-6 bg-[#fafafa] border-b md:border-b-0 md:border-r border-[#eeeeee] flex flex-col items-center">
              <div className="w-full max-w-[260px] aspect-square bg-white rounded-2xl border border-[#ebebeb] overflow-hidden flex items-center justify-center">
                {imgs[imgIdx]
                  ? <img src={`${imgs[imgIdx]}?w=600&q=90&auto=format`} alt={focusedProduct.name} className="w-full h-full object-contain p-6" />
                  : <Package size={48} className="text-[#ddd]" />}
              </div>
              {imgs.length > 1 && (
                <div className="flex gap-1.5 mt-2.5 flex-wrap justify-center">
                  {imgs.slice(0, 5).map((img, i) => (
                    <button
                      key={i}
                      onClick={() => setImgIdx(i)}
                      className={`w-10 h-10 rounded-xl border-2 overflow-hidden bg-white transition-all ${imgIdx === i ? 'border-[#131317] scale-105' : 'border-[#e8e8e8] opacity-50 hover:opacity-100'}`}
                    >
                      <img src={`${img}?w=80&q=80&auto=format`} alt="" className="w-full h-full object-contain p-1" />
                    </button>
                  ))}
                </div>
              )}
              <div className="mt-4 text-center w-full">
                <p className="text-[9px] font-black uppercase tracking-wider text-[#0255cc] mb-1">
                  {focusedIdx === null ? 'Produk Utama' : 'Add-On Bundle'}
                </p>
                <p className="font-black text-[#131317] text-base leading-tight">{focusedProduct.name}</p>
                {focusedProduct.tagline && <p className="text-[11px] text-[#888] mt-1 leading-relaxed">{focusedProduct.tagline}</p>}
                <div className="mt-2 flex items-center justify-center gap-2 flex-wrap">
                  {focusedDiscount > 0 ? (
                    <>
                      <span className="text-[12px] text-[#bbb] line-through">Rp {focusedProduct.price.toLocaleString('id-ID')}</span>
                      <span className="text-[16px] font-black text-[#131317]">Rp {(focusedProduct.price - focusedDiscount).toLocaleString('id-ID')}</span>
                      <span className="text-[9px] font-black text-emerald-600 bg-emerald-50 px-2 py-1 rounded-none">
                        Hemat Rp {focusedDiscount.toLocaleString('id-ID')}
                      </span>
                    </>
                  ) : (
                    <span className="text-[16px] font-black text-[#131317]">Rp {focusedProduct.price.toLocaleString('id-ID')}</span>
                  )}
                </div>
                {focusedProduct.miniFeatures && focusedProduct.miniFeatures.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 mt-3 justify-center">
                    {focusedProduct.miniFeatures.slice(0, 4).map((f, i) => (
                      <div key={i} className="bg-white border border-[#e8e8e8] rounded-lg px-2 py-1.5 text-left">
                        <p className="text-[10px] font-black text-[#131317]">{f.title}</p>
                        {f.subtitle && <p className="text-[9px] text-[#999]">{f.subtitle}</p>}
                      </div>
                    ))}
                  </div>
                )}
                <Link
                  href={`/product/${focusedProduct.slug}`}
                  target="_blank"
                  className="inline-flex items-center gap-1 mt-3 text-[9px] font-black uppercase tracking-widest text-[#0255cc] hover:text-[#131317] transition-colors"
                >
                  Lihat Halaman Produk <ExternalLink size={9} />
                </Link>
              </div>
            </div>

            {/* Right — item list + pricing + CTA */}
            <div className="flex-1 flex flex-col">
              <div className="p-5 md:p-6 flex-1 overflow-y-auto">

                {/* Main product row */}
                <p className="text-[9px] font-black uppercase tracking-[0.25em] text-[#aaa] mb-2">Produk Utama</p>
                <div
                  onClick={() => handleFocusItem(null)}
                  className={`flex items-center gap-3 p-3 rounded-2xl border-2 cursor-pointer transition-all mb-4 ${
                    focusedIdx === null ? 'border-[#131317] bg-[#131317]/[0.03]' : 'border-[#eee] hover:border-[#131317]/30'
                  }`}
                >
                  <div className="w-12 h-12 shrink-0 bg-[#f5f5f5] rounded-xl overflow-hidden flex items-center justify-center">
                    {bundle.mainProduct.imageUrl
                      ? <img src={`${bundle.mainProduct.imageUrl}?w=96&q=80&auto=format`} alt={bundle.mainProduct.name} className="w-full h-full object-contain p-1" />
                      : <Package size={20} className="text-[#ccc]" />}
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="font-black text-[#131317] text-sm leading-tight truncate">{bundle.mainProduct.name}</p>
                    <p className="text-sm font-black text-[#131317] mt-0.5">Rp {bundle.mainProduct.price.toLocaleString('id-ID')}</p>
                  </div>
                  <span className="shrink-0 bg-[#131317] text-white text-[8px] font-black uppercase tracking-wider px-2 py-1 rounded-none flex items-center gap-1">
                    <Check size={8} strokeWidth={3} /> Utama
                  </span>
                </div>

                {/* Add-on items */}
                {bundle.bundleItems.length > 0 && (
                  <>
                    <p className="text-[9px] font-black uppercase tracking-[0.25em] text-[#aaa] mb-2">Tambahkan ke Bundle</p>
                    <div className="flex flex-col gap-2 mb-5">
                      {bundle.bundleItems.map((item, i) => {
                        const isSelected = selected[i];
                        const isFocused = focusedIdx === i;
                        const isExpanded = expandedIdx === i;
                        return (
                          <div
                            key={i}
                            className={`rounded-2xl border-2 overflow-hidden transition-all duration-200 ${
                              isSelected
                                ? isFocused ? 'border-[#0255cc]' : 'border-[#e8e8e8]'
                                : 'border-[#f0f0f0] opacity-50'
                            }`}
                          >
                            <div
                              onClick={() => handleFocusItem(i)}
                              className={`flex items-center gap-3 p-3 cursor-pointer transition-colors ${
                                isSelected ? (isFocused ? 'bg-[#0255cc]/[0.03]' : 'bg-white') : 'bg-[#fafafa]'
                              }`}
                            >
                              <div className={`w-11 h-11 shrink-0 rounded-xl overflow-hidden flex items-center justify-center bg-[#f5f5f5] ${!isSelected ? 'grayscale' : ''}`}>
                                {item.product.imageUrl
                                  ? <img src={`${item.product.imageUrl}?w=88&q=80&auto=format`} alt={item.product.name} className="w-full h-full object-contain p-1" />
                                  : <Package size={18} className="text-[#ccc]" />}
                              </div>
                              <div className="flex-1 min-w-0">
                                <div className="flex items-center gap-1.5 flex-wrap">
                                  <p className="font-black text-[#131317] text-sm leading-tight truncate">{item.product.name}</p>
                                  {item.label && (
                                    <span className="shrink-0 bg-[#0255cc]/10 text-[#0255cc] text-[8px] font-black uppercase tracking-wider px-1.5 py-0.5 rounded-none">
                                      {item.label}
                                    </span>
                                  )}
                                </div>
                                <div className="flex items-center gap-2 mt-0.5 flex-wrap">
                                  <span className="text-[11px] text-[#bbb] line-through">Rp {item.product.price.toLocaleString('id-ID')}</span>
                                  <span className="text-[12px] font-black text-[#131317]">Rp {(item.product.price - item.discountAmount).toLocaleString('id-ID')}</span>
                                  <span className="text-[9px] font-black text-emerald-600">Hemat Rp {item.discountAmount.toLocaleString('id-ID')}</span>
                                </div>
                              </div>
                              {/* Actions — using div not button to avoid nesting */}
                              <div className="shrink-0 flex flex-col items-center gap-1.5">
                                <div
                                  role="checkbox"
                                  aria-checked={isSelected}
                                  tabIndex={0}
                                  onClick={e => { e.stopPropagation(); toggle(i); }}
                                  onKeyDown={e => { if (e.key === ' ' || e.key === 'Enter') { e.stopPropagation(); toggle(i); } }}
                                  className={`w-6 h-6 rounded-full border-2 flex items-center justify-center cursor-pointer select-none transition-all ${
                                    isSelected ? 'bg-[#131317] border-[#131317]' : 'bg-white border-[#ccc] hover:border-[#999]'
                                  }`}
                                >
                                  {isSelected && <Check size={11} strokeWidth={3} className="text-white" />}
                                </div>
                                <div
                                  role="button"
                                  tabIndex={0}
                                  onClick={e => { e.stopPropagation(); setExpandedIdx(prev => prev === i ? null : i); }}
                                  onKeyDown={e => { if (e.key === ' ' || e.key === 'Enter') { e.stopPropagation(); setExpandedIdx(prev => prev === i ? null : i); } }}
                                  className="cursor-pointer"
                                >
                                  <ChevronDown size={13} className={`text-[#bbb] transition-transform duration-200 ${isExpanded ? 'rotate-180' : ''}`} />
                                </div>
                              </div>
                            </div>
                            {isExpanded && item.product.miniFeatures && item.product.miniFeatures.length > 0 && (
                              <div className="px-3 pb-3 pt-2.5 border-t border-[#f0f0f0] bg-[#fafafa]">
                                <div className="flex flex-wrap gap-1.5">
                                  {item.product.miniFeatures.slice(0, 4).map((f, fi) => (
                                    <div key={fi} className="bg-white border border-[#e8e8e8] rounded-lg px-2 py-1.5">
                                      <p className="text-[10px] font-black text-[#131317]">{f.title}</p>
                                      {f.subtitle && <p className="text-[9px] text-[#999]">{f.subtitle}</p>}
                                    </div>
                                  ))}
                                </div>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </>
                )}

                {/* Pricing tier table */}
                {bundle.bundleItems.length > 0 && (
                  <div>
                    <p className="text-[9px] font-black uppercase tracking-[0.25em] text-[#aaa] mb-2">Detail Harga Paket</p>
                    <div className="rounded-2xl border border-[#ececec] overflow-hidden divide-y divide-[#ececec]">
                      {Array.from({ length: bundle.bundleItems.length + 1 }, (_, tierCount) => {
                        const tierItems = bundle.bundleItems.slice(0, tierCount);
                        const tierRegular = bundle.mainProduct.price + tierItems.reduce((s, it) => s + it.product.price, 0);
                        const tierBundle = bundle.mainProduct.price + tierItems.reduce((s, it) => s + (it.product.price - it.discountAmount), 0);
                        const tierSavings = tierItems.reduce((s, it) => s + it.discountAmount, 0);
                        const isAll = tierCount === bundle.bundleItems.length;
                        const label = tierCount === 0
                          ? 'Produk Utama Saja'
                          : isAll && bundle.bundleItems.length > 1
                          ? 'Semua Item (Best Deal)'
                          : `+ ${tierItems.map(it => it.product.name.split(' ')[0]).join(' + ')}`;
                        return (
                          <div key={tierCount} className={`flex items-center justify-between px-4 py-2.5 gap-3 ${isAll ? 'bg-[#131317]' : 'bg-white'}`}>
                            <div className="min-w-0">
                              <p className={`text-[10px] font-black leading-tight ${isAll ? 'text-white' : 'text-[#131317]'}`}>{label}</p>
                              {tierSavings > 0
                                ? <p className="text-[9px] font-bold text-emerald-500 mt-0.5">Hemat Rp {tierSavings.toLocaleString('id-ID')}</p>
                                : <p className={`text-[9px] mt-0.5 ${isAll ? 'text-white/30' : 'text-[#bbb]'}`}>Tanpa potongan</p>}
                            </div>
                            <div className="text-right shrink-0">
                              {tierSavings > 0 && (
                                <p className={`text-[10px] line-through leading-none ${isAll ? 'text-white/30' : 'text-[#ccc]'}`}>
                                  Rp {tierRegular.toLocaleString('id-ID')}
                                </p>
                              )}
                              <p className={`text-[12px] font-black ${isAll ? 'text-white' : 'text-[#131317]'}`}>
                                Rp {tierBundle.toLocaleString('id-ID')}
                              </p>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>

              {/* Sticky footer */}
              <div className="bg-[#131317] px-5 md:px-6 py-4 shrink-0">
                <div className="flex items-center justify-between gap-4">
                  <div>
                    <div className="flex items-center gap-2 mb-1 flex-wrap">
                      <p className="text-white/30 text-[9px] font-black uppercase tracking-wider">Total Bundle</p>
                      {totalSavings > 0 && (
                        <span className="bg-white/10 text-white text-[9px] font-black px-2 py-0.5 rounded-none">
                          Hemat <AnimatedSavings amount={totalSavings} />
                        </span>
                      )}
                    </div>
                    {totalSavings > 0 && (
                      <p className="text-white/20 text-[11px] font-bold line-through leading-none mb-0.5">
                        Rp {regularTotal.toLocaleString('id-ID')}
                      </p>
                    )}
                    <p className="text-white text-xl font-black tracking-tight leading-none">
                      Rp {bundleTotal.toLocaleString('id-ID')}
                    </p>
                  </div>
                  <button
                    onClick={handleAddBundle}
                    disabled={selectedItems.length === 0 && bundle.bundleItems.length > 0}
                    className="shrink-0 bg-white text-[#131317] px-5 py-3 rounded-xl font-black text-[11px] uppercase tracking-widest hover:bg-[#0255cc] hover:text-white transition-all duration-200 flex items-center gap-2 disabled:opacity-30"
                  >
                    <ShoppingBag size={13} />
                    Tambah Bundle
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

/* ─── Bundle card — matches ProductCard style ─── */
function BundleCard({ bundle }: { bundle: Bundle }) {
  const [showModal, setShowModal] = useState(false);

  const maxSavings = bundle.bundleItems.reduce((s, it) => s + it.discountAmount, 0);
  const regularTotal = bundle.mainProduct.price + bundle.bundleItems.reduce((s, it) => s + it.product.price, 0);
  const bundleTotal = regularTotal - maxSavings;

  return (
    <>
      <div
        className="group flex flex-col relative w-full bg-white pb-4 cursor-pointer"
        onClick={() => setShowModal(true)}
      >
        {/* Image area */}
        <div className="relative w-full aspect-square bg-white overflow-hidden mb-4">
          {/* Badges */}
          <span className="absolute top-3 left-3 z-10 bg-[#131317] text-white text-[8px] font-black uppercase tracking-widest px-2.5 py-1 rounded-none">
            Bundle
          </span>
          {bundle.badge && (
            <span className="absolute top-3 right-3 z-10 bg-[#0255cc] text-white text-[8px] font-black uppercase tracking-widest px-2.5 py-1 rounded-none">
              {bundle.badge}
            </span>
          )}

          {/* Main product image */}
          {bundle.mainProduct.imageUrl ? (
            <img
              src={`${bundle.mainProduct.imageUrl}?w=800&q=90&auto=format`}
              alt={bundle.mainProduct.name}
              className="absolute inset-0 w-full h-full object-contain p-10 md:p-14 transition-transform duration-700 group-hover:scale-105 mix-blend-multiply"
            />
          ) : (
            <div className="absolute inset-0 flex items-center justify-center">
              <Package size={48} className="text-[#ddd]" />
            </div>
          )}

          {/* Bundle item thumbnails */}
          {bundle.bundleItems.length > 0 && (
            <div className="absolute bottom-2 left-0 right-0 flex justify-center gap-1.5 z-10">
              {bundle.bundleItems.slice(0, 3).map((item, i) => (
                <div
                  key={i}
                  className="w-9 h-9 bg-white rounded-lg border border-[#e0e0e0] shadow-sm overflow-hidden flex items-center justify-center"
                >
                  {item.product.imageUrl
                    ? <img src={`${item.product.imageUrl}?w=72&q=80&auto=format`} alt={item.product.name} className="w-full h-full object-contain p-1 mix-blend-multiply" />
                    : <div className="w-4 h-4 bg-[#eee] rounded" />}
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Text area */}
        <div className="flex flex-col flex-grow px-1.5">
          <p className="text-[9px] md:text-[10px] font-bold uppercase tracking-[0.15em] text-[#0255cc] mb-1.5">
            {bundle.bundleItems.length + 1} Produk dalam Bundle
          </p>
          <h3 className="text-[13px] md:text-[16px] font-medium text-[#131317] mb-1 leading-snug line-clamp-2">
            {bundle.title}
          </h3>
          <p className="text-[11px] text-[#999] leading-relaxed line-clamp-2 mb-2">
            {[bundle.mainProduct.name, ...bundle.bundleItems.map(it => it.product.name)].join(' + ')}
          </p>

          <div className="mt-auto" />

          {/* Pricing */}
          <div className="pt-2">
            {maxSavings > 0 && (
              <span className="text-[11px] font-bold text-[#aaa] line-through block leading-none mb-0.5">
                Rp {regularTotal.toLocaleString('id-ID')}
              </span>
            )}
            <div className="flex items-baseline gap-2 flex-wrap">
              <span className="text-[14px] md:text-[16px] font-bold text-[#131317]">
                Rp {bundleTotal.toLocaleString('id-ID')}
              </span>
              {maxSavings > 0 && (
                <span className="text-[10px] font-black text-emerald-600">
                  Hemat Rp {maxSavings.toLocaleString('id-ID')}
                </span>
              )}
            </div>
          </div>

          {/* CTA — div not button to avoid nested interactive elements */}
          <div
            role="button"
            tabIndex={0}
            onClick={e => { e.stopPropagation(); setShowModal(true); }}
            onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') setShowModal(true); }}
            className="mt-3 w-full border border-[#131317] text-[#131317] text-[10px] font-black uppercase tracking-widest py-2 text-center hover:bg-[#131317] hover:text-white transition-colors duration-300 select-none"
          >
            Lihat Bundle →
          </div>
        </div>
      </div>

      {showModal && <BundleModal bundle={bundle} onClose={() => setShowModal(false)} />}
    </>
  );
}

/* ─── Section ─── */
export default function BundleSection({ bundles }: { bundles: Bundle[] }) {
  if (!bundles || bundles.length === 0) return null;

  return (
    <section className="max-w-[1440px] w-full mx-auto px-4 md:px-8 lg:px-10 pt-16 pb-8">
      <div className="flex items-end justify-between mb-10">
        <div>
          <p className="text-[11px] font-black uppercase tracking-[0.25em] text-[#0255cc] mb-2">
            Sering Dibeli Bersama
          </p>
          <h2 className="text-4xl md:text-[42px] font-headline font-black text-[#131317] tracking-tighter uppercase leading-none">
            Bundle Deals
          </h2>
        </div>
        <p className="text-sm text-[#888] font-medium max-w-xs text-right hidden md:block leading-relaxed">
          Pilih paket terbaik untuk Anda.<br />
          Klik bundle untuk lihat detail produk.
        </p>
      </div>

      <div className={`grid gap-x-4 gap-y-8 ${
        bundles.length === 1 ? 'grid-cols-1 max-w-xs' :
        bundles.length === 2 ? 'grid-cols-2 max-w-sm' :
        'grid-cols-2 md:grid-cols-3 lg:grid-cols-4'
      }`}>
        {bundles.map(b => <BundleCard key={b._id} bundle={b} />)}
      </div>
    </section>
  );
}
