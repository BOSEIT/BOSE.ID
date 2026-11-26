"use client";

import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { Search, SlidersHorizontal, X } from 'lucide-react';

// Komponen khusus tampilan HP (md:hidden) untuk papan Ticket Manager & Workspace:
// satu kolom selebar layar, pindah kolom lewat tab atau geser, filter di bottom sheet.

// Kolom aktif ikut posisi scroll papan — geser jari dan ketuk tab tetap sinkron.
export function useBoardSwipe(boardRef: RefObject<HTMLDivElement | null>) {
  const [activeIndex, setActiveIndex] = useState(0);

  const handleBoardScroll = () => {
    const el = boardRef.current;
    if (!el || !el.clientWidth || window.innerWidth >= 768) return;
    setActiveIndex(Math.round(el.scrollLeft / el.clientWidth));
  };

  const goToColumn = (index: number) => {
    const el = boardRef.current;
    if (el) el.scrollTo({ left: index * el.clientWidth, behavior: 'smooth' });
  };

  return { activeIndex, goToColumn, handleBoardScroll };
}

export interface MobileStageTab {
  id: string;
  title: string;
  icon: any;
  count: number;
  unread?: number;
}

export function MobileStageTabs({ tabs, activeIndex, onSelect }: {
  tabs: MobileStageTab[];
  activeIndex: number;
  onSelect: (index: number) => void;
}) {
  const stripRef = useRef<HTMLDivElement>(null);

  // Tab aktif selalu kelihatan, termasuk saat pindah kolom dengan geser.
  useEffect(() => {
    const strip = stripRef.current;
    const tab = strip?.children[activeIndex] as HTMLElement | undefined;
    if (strip && tab) strip.scrollTo({ left: tab.offsetLeft - (strip.clientWidth - tab.offsetWidth) / 2, behavior: 'smooth' });
  }, [activeIndex]);

  return (
    <div ref={stripRef} role="tablist" className="md:hidden relative shrink-0 flex overflow-x-auto bg-white border-b border-gray-200 px-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
      {tabs.map((tab, i) => {
        const active = i === activeIndex;
        return (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onSelect(i)}
            className={`relative shrink-0 flex items-center gap-1.5 px-3 h-12 text-[13px] font-bold whitespace-nowrap transition-colors ${active ? 'text-black' : 'text-gray-500'}`}
          >
            <tab.icon size={15} className="shrink-0" />
            {tab.title}
            <span className={`min-w-5 h-5 px-1 rounded-full flex items-center justify-center text-xs font-bold tabular-nums ${tab.unread ? 'bg-rose-500 text-white' : active ? 'bg-black text-white' : 'bg-gray-100 text-gray-600'}`}>
              {tab.count}
            </span>
            {active && <span className="absolute inset-x-2 bottom-0 h-0.5 rounded-full bg-black" />}
          </button>
        );
      })}
    </div>
  );
}

export function MobileSearchBar({ value, onChange, placeholder, activeFilters, onOpenFilters, children }: {
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
  activeFilters: number;
  onOpenFilters: () => void;
  children?: ReactNode;
}) {
  return (
    <div className="md:hidden shrink-0 bg-white px-3 pt-2.5 pb-2 space-y-2">
      <div className="flex items-center gap-2">
        <div className="relative flex-1 min-w-0">
          <Search size={17} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-gray-400 pointer-events-none" />
          <input
            type="search"
            enterKeyHint="search"
            placeholder={placeholder}
            value={value}
            onChange={(e) => onChange(e.target.value)}
            className="w-full h-11 pl-10 pr-3 bg-gray-100 border border-transparent rounded-2xl font-medium placeholder:text-gray-500 focus:outline-none focus:bg-white focus:border-black transition"
          />
        </div>
        <button
          type="button"
          onClick={onOpenFilters}
          aria-label={activeFilters > 0 ? `Filter, ${activeFilters} aktif` : 'Filter & tampilan'}
          className="relative w-11 h-11 shrink-0 rounded-2xl bg-gray-100 text-gray-800 flex items-center justify-center active:bg-gray-200 transition"
        >
          <SlidersHorizontal size={18} />
          {activeFilters > 0 && (
            <span className="absolute -top-1 -right-1 min-w-5 h-5 px-1 rounded-full bg-black text-white text-xs font-bold flex items-center justify-center">{activeFilters}</span>
          )}
        </button>
      </div>
      {children && (
        <div className="flex items-center gap-2 overflow-x-auto -mx-3 px-3 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">{children}</div>
      )}
    </div>
  );
}

// Chip aksi cepat di bawah kolom pencarian.
export function MobileChip({ icon, label, count, tone = 'default', onClick }: {
  icon?: ReactNode;
  label: string;
  count?: number;
  tone?: 'default' | 'active' | 'alert';
  onClick: () => void;
}) {
  const toneClass = tone === 'active' ? 'bg-black text-white border-black' : tone === 'alert' ? 'bg-rose-50 text-rose-700 border-rose-200' : 'bg-white text-gray-800 border-gray-200';
  return (
    <button type="button" onClick={onClick} className={`shrink-0 h-9 px-3 rounded-full border text-[13px] font-semibold flex items-center gap-1.5 whitespace-nowrap active:opacity-70 transition ${toneClass}`}>
      {icon}
      {label}
      {count !== undefined && count > 0 && (
        <span className={`min-w-5 h-5 px-1 rounded-full text-xs font-bold flex items-center justify-center ${tone === 'active' ? 'bg-white text-black' : 'bg-rose-500 text-white'}`}>{count}</span>
      )}
    </button>
  );
}

export function MobileSheet({ title, onClose, children }: {
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  // Esc menutup, dan halaman di belakang sheet tidak ikut ter-scroll.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.removeEventListener('keydown', onKey); document.body.style.overflow = prev; };
  }, [onClose]);
  return (
    <div className="md:hidden svc-mobile fixed inset-0 z-[110]">
      <div className="absolute inset-0 bg-black/50 animate-in fade-in duration-200" onClick={onClose} aria-hidden="true" />
      <div role="dialog" aria-modal="true" aria-label={title} className="absolute inset-x-0 bottom-0 max-h-[85dvh] flex flex-col bg-white rounded-t-3xl shadow-2xl animate-in slide-in-from-bottom duration-200">
        <div className="flex items-center justify-between pl-5 pr-3 pt-3.5 pb-2 shrink-0">
          <h3 className="text-base font-bold text-black">{title}</h3>
          <button type="button" onClick={onClose} aria-label="Tutup" className="w-10 h-10 rounded-full flex items-center justify-center text-gray-500 active:bg-gray-100 transition">
            <X size={20} />
          </button>
        </div>
        <div className="overflow-y-auto px-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))] space-y-5">{children}</div>
      </div>
    </div>
  );
}

export function SheetField({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <p className="text-[13px] font-semibold text-gray-600 mb-2">{label}</p>
      {children}
    </div>
  );
}

export function SheetSegmented({ options, value, onChange }: {
  options: { id: string; label: string }[];
  value: string;
  onChange: (id: string) => void;
}) {
  return (
    <div className="flex gap-1 p-1 bg-gray-100 rounded-2xl">
      {options.map(opt => (
        <button
          key={opt.id}
          type="button"
          aria-pressed={value === opt.id}
          onClick={() => onChange(opt.id)}
          className={`flex-1 h-10 rounded-xl text-sm font-semibold transition ${value === opt.id ? 'bg-white text-black shadow-xs' : 'text-gray-500'}`}
        >
          {opt.label}
        </button>
      ))}
    </div>
  );
}

export function SheetToggle({ label, hint, checked, onChange }: {
  label: string;
  hint: string;
  checked: boolean;
  onChange: () => void;
}) {
  return (
    <button type="button" role="switch" aria-checked={checked} onClick={onChange} className="w-full flex items-center justify-between gap-4 py-2.5 text-left">
      <span className="min-w-0">
        <span className="block text-sm font-semibold text-black">{label}</span>
        <span className="block text-[13px] text-gray-500 mt-0.5">{hint}</span>
      </span>
      <span className={`relative w-11 h-6 rounded-full shrink-0 transition-colors ${checked ? 'bg-black' : 'bg-gray-300'}`}>
        <span className={`absolute top-0.5 left-0.5 w-5 h-5 bg-white rounded-full shadow transition-transform ${checked ? 'translate-x-5' : ''}`} />
      </span>
    </button>
  );
}
