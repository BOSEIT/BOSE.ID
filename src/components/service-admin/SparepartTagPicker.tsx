"use client";

import React, { useState, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';

// Dropdown cari-sambil-ketik generik — dipakai buat cari Sparepart (nama ATAU Product ID)
// dan COA (kode ATAU nama) di modal Pengajuan Harga. Native <datalist>/<select> nggak bisa
// dibatasi jumlah barisnya dan cuma nyocokin satu field doang, makanya dibikin custom.
export function SearchPickerInput({
  value, onTextChange, options, getLabel, getSubLabel, getSearchText, onSelect, placeholder, maxResults = 5,
}: {
  value: string;
  onTextChange: (val: string) => void;
  options: any[];
  getLabel: (o: any) => string;
  getSubLabel?: (o: any) => string;
  getSearchText: (o: any) => string;
  onSelect: (o: any) => void;
  placeholder?: string;
  maxResults?: number;
}) {
  const [open, setOpen] = useState(false);
  const [rect, setRect] = useState<{ top: number; left: number; width: number } | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  // Dropdown-nya dirender lewat portal ke document.body (position: fixed, dihitung
  // manual dari getBoundingClientRect) — bukan absolute di dalam form. Soalnya form-nya
  // ada di dalam container `overflow-y-auto` (daftar item bisa di-scroll), dan dropdown
  // absolute biasa bakal ketutup/kepotong sama container itu atau sama input di bawahnya.
  const updatePosition = () => {
    if (inputRef.current) {
      const r = inputRef.current.getBoundingClientRect();
      setRect({ top: r.bottom + 4, left: r.left, width: r.width });
    }
  };

  useEffect(() => {
    if (!open) return;
    updatePosition();
    const handler = () => updatePosition();
    window.addEventListener('scroll', handler, true);
    window.addEventListener('resize', handler);
    return () => {
      window.removeEventListener('scroll', handler, true);
      window.removeEventListener('resize', handler);
    };
  }, [open]);

  const q = value.trim().toLowerCase();
  const filtered = (q ? options.filter(o => getSearchText(o).toLowerCase().includes(q)) : options).slice(0, maxResults);

  return (
    <div className="relative w-full">
      <input
        ref={inputRef}
        type="text"
        value={value}
        placeholder={placeholder}
        onChange={(e) => { onTextChange(e.target.value); updatePosition(); setOpen(true); }}
        onFocus={() => { updatePosition(); setOpen(true); }}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        className="w-full px-4 py-2 bg-white border border-gray-200 rounded-xl text-xs font-bold focus:outline-none focus:border-black"
      />
      {open && filtered.length > 0 && rect && typeof document !== 'undefined' && createPortal(
        <div
          style={{ position: 'fixed', top: rect.top, left: rect.left, width: rect.width }}
          className="z-[300] bg-white border border-gray-200 rounded-xl shadow-lg max-h-56 overflow-y-auto"
        >
          {filtered.map((o, i) => (
            <button
              key={i}
              type="button"
              onMouseDown={() => { onSelect(o); setOpen(false); }}
              className="w-full text-left px-3 py-2 text-[11px] hover:bg-gray-50 border-b border-gray-50 last:border-b-0 flex flex-col"
            >
              <span className="font-bold text-black">{getLabel(o)}</span>
              {getSubLabel && <span className="text-[10px] text-gray-400 font-medium">{getSubLabel(o)}</span>}
            </button>
          ))}
        </div>,
        document.body
      )}
    </div>
  );
}

// Tag sparepart yang dipakai/dibutuhkan langsung dari diagnosa teknisi — dipakai
// biar sparepart-nya kebawa otomatis ke item "Ajukan Biaya" nanti (lihat openCostEditor),
// jadi Admin nggak perlu ngetik ulang, cukup isi harga kalau di master belum ada.
export function SparepartTagPicker({ tags, onChange, spareparts }: {
  tags: { sparepartId: string; name: string }[];
  onChange: (tags: { sparepartId: string; name: string }[]) => void;
  spareparts: any[];
}) {
  const [query, setQuery] = useState('');
  return (
    <div>
      <SearchPickerInput
        value={query}
        placeholder="Cari & tag sparepart yang dipakai/dibutuhkan..."
        options={spareparts}
        getLabel={sp => sp.name}
        getSubLabel={sp => [sp.partNumber, sp.brand].filter(Boolean).join(' · ') || undefined as any}
        getSearchText={sp => `${sp.name} ${sp.partNumber || ''} ${sp.productId || ''}`}
        onTextChange={setQuery}
        onSelect={(sp) => {
          if (!tags.some(t => t.sparepartId === sp.id)) {
            onChange([...tags, { sparepartId: sp.id, name: sp.name }]);
          }
          setQuery('');
        }}
      />
      {tags.length > 0 && (
        <div className="flex flex-wrap gap-1.5 mt-2">
          {tags.map(t => (
            <span key={t.sparepartId} className="inline-flex items-center gap-1 bg-blue-50 border border-blue-200 text-blue-700 text-[10px] font-bold px-2.5 py-1 rounded-full">
              {t.name}
              <button aria-label="Tutup" type="button" onClick={() => onChange(tags.filter(x => x.sparepartId !== t.sparepartId))} className="hover:text-red-600"><X size={11} /></button>
            </span>
          ))}
        </div>
      )}
    </div>
  );
}
