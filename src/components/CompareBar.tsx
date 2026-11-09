"use client";

import { useState } from 'react';
import Link from 'next/link';
import Image from 'next/image';
import { X, GitCompare, ChevronRight, Check, Minus } from 'lucide-react';
import { useCompareStore } from '@/store/compare';

export default function CompareBar() {
  const { items, isOpen, removeItem, clearAll, closePanel } = useCompareStore();
  const [modalOpen, setModalOpen] = useState(false);

  if (items.length === 0) return null;

  const allFeatures = Array.from(
    new Set(
      items.flatMap(p =>
        (p.filterFeatures || []).map(f => f.title)
      )
    )
  );

  return (
    <>
      {/* Floating bar */}
      <div className={`fixed bottom-0 left-0 right-0 z-50 bg-[#131317] text-white shadow-2xl transition-transform duration-300 ${isOpen ? 'translate-y-0' : 'translate-y-full'}`}>
        <div className="max-w-[1440px] mx-auto px-4 md:px-8 lg:px-10 py-3 flex items-center gap-4">
          <div className="flex items-center gap-2 shrink-0">
            <GitCompare className="w-4 h-4 text-gray-400" strokeWidth={2} />
            <span className="text-[11px] font-black uppercase tracking-widest text-gray-400">Compare</span>
          </div>

          {/* Product slots */}
          <div className="flex-1 flex items-center gap-3 overflow-x-auto hide-scrollbar">
            {items.map(p => (
              <div key={p.id} className="flex items-center gap-2 bg-white/10 px-3 py-1.5 shrink-0">
                <div className="w-8 h-8 bg-white rounded-sm overflow-hidden shrink-0">
                  <Image src={p.image} alt={p.name} width={32} height={32} className="w-full h-full object-contain mix-blend-multiply" />
                </div>
                <span className="text-[11px] font-bold text-white max-w-[120px] truncate">{p.name}</span>
                <button onClick={() => removeItem(p.id)} className="text-gray-400 hover:text-white transition-colors ml-1">
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
            {/* Empty slots */}
            {Array.from({ length: 3 - items.length }).map((_, i) => (
              <div key={i} className="w-28 h-10 border border-dashed border-gray-600 flex items-center justify-center shrink-0">
                <span className="text-[10px] text-gray-500">+ Add</span>
              </div>
            ))}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {items.length >= 2 && (
              <button
                onClick={() => setModalOpen(true)}
                className="px-5 py-2 bg-white text-[#131317] font-black text-[11px] uppercase tracking-widest hover:bg-gray-100 transition-colors"
              >
                Compare Now
              </button>
            )}
            <button onClick={clearAll} className="text-gray-400 hover:text-white transition-colors p-1">
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      </div>

      {/* Compare modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-[60] bg-black/80 backdrop-blur-sm flex items-start justify-center overflow-y-auto py-8 px-4">
          <div className="bg-white w-full max-w-5xl shadow-2xl">
            {/* Header */}
            <div className="flex items-center justify-between px-6 py-4 border-b border-gray-100">
              <div className="flex items-center gap-2">
                <GitCompare className="w-5 h-5" strokeWidth={2} />
                <span className="font-black text-[13px] uppercase tracking-widest">Perbandingan Produk</span>
              </div>
              <button onClick={() => setModalOpen(false)} className="p-2 hover:bg-gray-100 transition-colors">
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full min-w-[600px]">
                {/* Product headers */}
                <thead>
                  <tr className="border-b border-gray-100">
                    <th className="w-40 p-4 text-left text-[11px] font-black uppercase tracking-widest text-gray-400">Produk</th>
                    {items.map(p => (
                      <th key={p.id} className="p-4 text-center align-top">
                        <div className="flex flex-col items-center gap-3">
                          <div className="w-24 h-24 mx-auto bg-gray-50 flex items-center justify-center">
                            <Image src={p.image} alt={p.name} width={80} height={80} className="w-full h-full object-contain mix-blend-multiply" />
                          </div>
                          <div>
                            <p className="font-black text-[13px] text-[#131317] leading-tight">{p.name}</p>
                            <p className="text-[11px] text-gray-400 mt-0.5">{p.category || ''}</p>
                          </div>
                          <div className="text-center">
                            <p className="font-black text-[15px] text-[#131317]">
                              Rp {p.price.toLocaleString('id-ID')}
                            </p>
                            {p.originalPrice && (
                              <p className="text-[11px] text-gray-400 line-through">
                                Rp {p.originalPrice.toLocaleString('id-ID')}
                              </p>
                            )}
                          </div>
                          <Link
                            href={`/product/${typeof p.slug === 'object' ? (p.slug as any)?.current : p.slug}`}
                            className="px-4 py-2 bg-[#131317] text-white text-[10px] font-black uppercase tracking-widest hover:bg-black transition-colors flex items-center gap-1"
                          >
                            Lihat Produk <ChevronRight className="w-3 h-3" />
                          </Link>
                        </div>
                      </th>
                    ))}
                    {/* Pad empty columns to always show 3 */}
                    {Array.from({ length: 3 - items.length }).map((_, i) => (
                      <th key={i} className="p-4 text-center text-gray-200 align-top">
                        <div className="w-24 h-24 mx-auto border-2 border-dashed border-gray-100 flex items-center justify-center text-[11px] text-gray-300">
                          —
                        </div>
                      </th>
                    ))}
                  </tr>
                </thead>

                <tbody>
                  {/* Price row */}
                  <tr className="border-b border-gray-50 bg-gray-50/50">
                    <td className="p-4 text-[11px] font-black uppercase tracking-widest text-gray-500">Harga</td>
                    {items.map(p => (
                      <td key={p.id} className="p-4 text-center font-black text-[14px] text-[#131317]">
                        Rp {p.price.toLocaleString('id-ID')}
                      </td>
                    ))}
                    {Array.from({ length: 3 - items.length }).map((_, i) => <td key={i} />)}
                  </tr>

                  {/* Mini features */}
                  {(() => {
                    const allMini = Array.from(new Set(items.flatMap(p => (p.miniFeatures || []).map(f => f.title))));
                    return allMini.map(title => (
                      <tr key={title} className="border-b border-gray-50">
                        <td className="p-4 text-[11px] font-bold text-gray-600">{title}</td>
                        {items.map(p => {
                          const feat = (p.miniFeatures || []).find(f => f.title === title);
                          return (
                            <td key={p.id} className="p-4 text-center text-[12px] text-gray-700">
                              {feat ? (feat.subtitle || <Check className="w-4 h-4 text-green-500 mx-auto" strokeWidth={2.5} />) : <Minus className="w-4 h-4 text-gray-200 mx-auto" />}
                            </td>
                          );
                        })}
                        {Array.from({ length: 3 - items.length }).map((_, i) => <td key={i} />)}
                      </tr>
                    ));
                  })()}

                  {/* Filter features */}
                  {allFeatures.map(feat => (
                    <tr key={feat} className="border-b border-gray-50">
                      <td className="p-4 text-[11px] font-bold text-gray-600">{feat}</td>
                      {items.map(p => {
                        const has = (p.filterFeatures || []).some(f => f.title === feat);
                        return (
                          <td key={p.id} className="p-4 text-center">
                            {has
                              ? <Check className="w-4 h-4 text-green-500 mx-auto" strokeWidth={2.5} />
                              : <Minus className="w-4 h-4 text-gray-200 mx-auto" />}
                          </td>
                        );
                      })}
                      {Array.from({ length: 3 - items.length }).map((_, i) => <td key={i} />)}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
