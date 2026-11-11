"use client";

import { useState } from 'react';
import Image from 'next/image';
import { X, GitCompare } from 'lucide-react';
import { useCompareStore } from '@/store/compare';
import CompareModal from '@/components/CompareModal';

/** Bilah mengambang "Bandingkan" (maks. 3 produk) + modal perbandingan lengkap (CompareModal). */
export default function CompareBar() {
  const { items, isOpen, removeItem, clearAll } = useCompareStore();
  const [modalOpen, setModalOpen] = useState(false);

  if (items.length === 0) return null;

  return (
    <>
      <div className={`kr-ui fixed bottom-0 left-0 right-0 z-50 bg-[#181818] text-white shadow-2xl transition-transform duration-300 ${isOpen ? 'translate-y-0' : 'translate-y-full'}`}>
        <div className="max-w-[1440px] mx-auto px-4 md:px-8 lg:px-10 py-3 flex items-center gap-4">
          <div className="flex items-center gap-2 shrink-0">
            <GitCompare className="w-4 h-4 text-gray-400" strokeWidth={1.8} />
            <span className="text-[13px] font-medium text-gray-300 hidden sm:inline">Bandingkan</span>
          </div>

          <div className="flex-1 flex items-center gap-3 overflow-x-auto hide-scrollbar">
            {items.map((p) => (
              <div key={p.id} className="flex items-center gap-2 bg-white/10 px-3 py-1.5 shrink-0">
                <div className="w-8 h-8 bg-white rounded-sm overflow-hidden shrink-0">
                  <Image src={p.image} alt={p.name} width={32} height={32} className="w-full h-full object-contain mix-blend-multiply" />
                </div>
                <span className="text-[12px] text-white max-w-[120px] truncate">{p.name}</span>
                <button onClick={() => removeItem(p.id)} aria-label={`Hapus ${p.name}`} className="text-gray-400 hover:text-white transition-colors ml-1">
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
            {Array.from({ length: 3 - items.length }).map((_, i) => (
              <div key={i} className="w-28 h-10 border border-dashed border-gray-600 hidden sm:flex items-center justify-center shrink-0">
                <span className="text-[11px] text-gray-500">+ Tambah</span>
              </div>
            ))}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {items.length >= 2 ? (
              <button onClick={() => setModalOpen(true)} className="h-[38px] px-5 bg-white text-[#181818] font-semibold text-[13px] hover:bg-gray-100 transition-colors">
                Bandingkan sekarang
              </button>
            ) : (
              <span className="text-[12px] text-gray-400">Pilih 1 produk lagi</span>
            )}
            <button onClick={clearAll} aria-label="Kosongkan perbandingan" className="text-gray-400 hover:text-white transition-colors p-1">
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      </div>

      {modalOpen && <CompareModal items={items} onClose={() => setModalOpen(false)} />}
    </>
  );
}
