"use client";

import { useEffect, useRef, useState } from 'react';

interface ProductOption {
  name: string;
  sku?: string;
  category?: string;
}

interface ServiceProductAutocompleteProps {
  products: ProductOption[];
  value: string;
  onChange: (name: string) => void;
  placeholder?: string;
  required?: boolean;
  strict?: boolean;
  maxResults?: number;
  inputClassName: string;
  dropdownClassName?: string;
  itemClassName?: string;
  autoFocus?: boolean;
}

function rankMatches(products: ProductOption[], rawQuery: string, limit: number): ProductOption[] {
  const q = rawQuery.trim().toLowerCase();
  if (!q) return products.slice(0, limit);

  const scored = products
    .map(p => {
      const name = p.name.toLowerCase();
      const sku = (p.sku || '').toLowerCase();
      let score = 0;
      if (name === q || (sku && sku === q)) score = 100;
      else if (name.startsWith(q) || (sku && sku.startsWith(q))) score = 80;
      else if (name.includes(q) || (sku && sku.includes(q))) score = 50;
      else if (name.split(/\s+/).some(token => token.startsWith(q))) score = 40;
      return { p, score };
    })
    .filter(x => x.score > 0);

  scored.sort((a, b) => b.score - a.score || a.p.name.localeCompare(b.p.name));
  return scored.slice(0, limit).map(x => x.p);
}

export default function ServiceProductAutocomplete({
  products,
  value,
  onChange,
  placeholder,
  required,
  strict = false,
  maxResults = 25,
  inputClassName,
  dropdownClassName = 'absolute z-30 top-full left-0 right-0 mt-1.5 bg-white border border-gray-200 rounded-xl shadow-lg max-h-56 overflow-y-auto',
  itemClassName = 'w-full text-left px-3.5 py-2.5 text-sm font-bold text-gray-700 hover:bg-blue-50 hover:text-blue-700 transition-colors flex items-center justify-between gap-2',
  autoFocus,
}: ServiceProductAutocompleteProps) {
  const [open, setOpen] = useState(false);
  const wrapperRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (wrapperRef.current && !wrapperRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, []);

  const trimmed = value.trim();
  const isMatchedInDb = trimmed
    ? products.some(p => p.name.trim().toLowerCase() === trimmed.toLowerCase())
    : false;
  const matches = rankMatches(products, value, maxResults);

  return (
    <div ref={wrapperRef} className="relative">
      <input
        type="text"
        required={required}
        autoFocus={autoFocus}
        value={value}
        onChange={e => { onChange(e.target.value); setOpen(true); }}
        onFocus={() => setOpen(true)}
        placeholder={placeholder}
        className={inputClassName}
        autoComplete="off"
      />
      {strict && trimmed.length > 0 && (
        <p className={`mt-1 text-[11px] font-bold ${isMatchedInDb ? 'text-emerald-600' : 'text-rose-600'}`}>
          {isMatchedInDb
            ? '✓ Sesuai database produk'
            : '✕ Wajib pilih dari daftar database produk (jika belum ada, tambahkan dulu di Pengaturan > Master Produk)'}
        </p>
      )}
      {open && matches.length > 0 && (
        <div className={dropdownClassName}>
          {matches.map((p, idx) => (
            <button
              type="button"
              key={`${p.name}-${idx}`}
              onMouseDown={e => e.preventDefault()}
              onClick={() => { onChange(p.name); setOpen(false); }}
              className={itemClassName}
            >
              <span className="truncate">{p.name}</span>
              <span className="flex items-center gap-1.5 shrink-0">
                {p.sku && (
                  <span className="text-[10px] font-mono font-bold px-1.5 py-0.5 rounded bg-slate-100 text-slate-600">
                    {p.sku}
                  </span>
                )}
                {p.category && (
                  <span className="text-[10px] font-black px-1.5 py-0.5 rounded bg-gray-100 text-gray-500">
                    {p.category}
                  </span>
                )}
              </span>
            </button>
          ))}
        </div>
      )}
      {open && strict && trimmed.length > 0 && matches.length === 0 && (
        <div className={dropdownClassName}>
          <div className="px-3.5 py-3 text-xs font-bold text-rose-600">
            &ldquo;{trimmed}&rdquo; belum ada di database produk. Tambahkan dulu lewat menu Pengaturan &gt; Master Produk.
          </div>
        </div>
      )}
    </div>
  );
}
