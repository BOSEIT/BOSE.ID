"use client";

import { useEffect, useRef, useState } from 'react';
import { CalendarDays, ChevronDown, ChevronLeft, ChevronRight } from 'lucide-react';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
const MONTHS_LONG = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];

const toKey = (year: number, monthIndex: number) => `${year}-${String(monthIndex + 1).padStart(2, '0')}`;

// Pilih bulan tinggal klik: panah buat ganti tahun, lalu klik bulannya. value 'YYYY-MM', '' = semua bulan.
export default function MonthPicker({ value, onChange, label, emptyLabel = 'Semua Bulan' }: {
  value: string;
  onChange: (value: string) => void;
  label?: string;
  emptyLabel?: string;
}) {
  const now = new Date();
  const thisKey = toKey(now.getFullYear(), now.getMonth());
  const [open, setOpen] = useState(false);
  const [year, setYear] = useState(value ? Number(value.slice(0, 4)) : now.getFullYear());
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const handleClick = (e: MouseEvent) => { if (!rootRef.current?.contains(e.target as Node)) setOpen(false); };
    const handleKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', handleClick);
    document.addEventListener('keydown', handleKey);
    return () => { document.removeEventListener('mousedown', handleClick); document.removeEventListener('keydown', handleKey); };
  }, [open]);

  const toggle = () => {
    if (!open) setYear(value ? Number(value.slice(0, 4)) : now.getFullYear());
    setOpen(o => !o);
  };
  const pick = (next: string) => { onChange(next); setOpen(false); };
  const display = value ? `${MONTHS_LONG[Number(value.slice(5, 7)) - 1]} ${value.slice(0, 4)}` : emptyLabel;

  return (
    <div ref={rootRef} className="relative w-full sm:w-auto">
      <button type="button" onClick={toggle} aria-haspopup="dialog" aria-expanded={open} className="w-full flex items-center gap-2 bg-white px-3 py-2.5 rounded-xl border border-gray-200 hover:border-black transition cursor-pointer">
        <CalendarDays size={15} className="text-gray-400 shrink-0" />
        {label && <span className="text-[10px] font-black uppercase tracking-widest text-gray-400 whitespace-nowrap">{label}</span>}
        <span className="text-xs font-bold text-gray-800 whitespace-nowrap flex-1 text-left">{display}</span>
        <ChevronDown size={14} className={`text-gray-400 shrink-0 transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>

      {open && (
        <div role="dialog" aria-label="Pilih bulan" className="absolute right-0 top-full mt-2 z-50 w-72 max-w-[calc(100vw-2rem)] bg-white rounded-2xl border border-gray-200 shadow-xl p-3">
          <div className="flex items-center justify-between mb-3">
            <button type="button" onClick={() => setYear(y => y - 1)} aria-label="Tahun sebelumnya" className="w-9 h-9 rounded-lg flex items-center justify-center text-gray-600 hover:bg-gray-100 transition cursor-pointer"><ChevronLeft size={18} /></button>
            <span className="text-sm font-black text-black">{year}</span>
            <button type="button" onClick={() => setYear(y => y + 1)} disabled={year >= now.getFullYear()} aria-label="Tahun berikutnya" className="w-9 h-9 rounded-lg flex items-center justify-center text-gray-600 hover:bg-gray-100 transition cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed"><ChevronRight size={18} /></button>
          </div>

          <div className="grid grid-cols-3 gap-1.5">
            {MONTHS.map((name, index) => {
              const key = toKey(year, index);
              const isSelected = key === value;
              const isFuture = key > thisKey;
              return (
                <button
                  key={key}
                  type="button"
                  disabled={isFuture}
                  onClick={() => pick(key)}
                  aria-pressed={isSelected}
                  className={`py-2.5 rounded-lg text-xs font-bold transition ${isSelected ? 'bg-black text-white' : key === thisKey ? 'border border-gray-400 text-black hover:bg-gray-100 cursor-pointer' : 'text-gray-700 hover:bg-gray-100 cursor-pointer'} disabled:text-gray-300 disabled:hover:bg-transparent disabled:cursor-not-allowed`}
                >
                  {name}
                </button>
              );
            })}
          </div>

          <div className="flex items-center justify-between mt-3 pt-2.5 border-t border-gray-100">
            <button type="button" onClick={() => pick('')} className="text-[11px] font-bold text-gray-500 hover:text-black px-2 py-1.5 transition cursor-pointer">{emptyLabel}</button>
            <button type="button" onClick={() => pick(thisKey)} className="text-[11px] font-bold text-black hover:underline px-2 py-1.5 cursor-pointer">Bulan Ini</button>
          </div>
        </div>
      )}
    </div>
  );
}
