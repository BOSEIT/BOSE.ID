"use client";

import { useEffect, useRef, useState } from 'react';

interface ProductOption {
  name: string;
}

interface ServiceProductAutocompleteProps {
  products: ProductOption[];
  value: string;
  onChange: (name: string) => void;
  placeholder?: string;
  required?: boolean;
  inputClassName: string;
  dropdownClassName?: string;
  itemClassName?: string;
  autoFocus?: boolean;
}

function rankMatches(products: ProductOption[], rawQuery: string): ProductOption[] {
  const q = rawQuery.trim().toLowerCase();
  if (!q) return products.slice(0, 5);

  const scored = products
    .map(p => {
      const name = p.name.toLowerCase();
      let score = 0;
      if (name === q) score = 100;
      else if (name.startsWith(q)) score = 80;
      else if (name.includes(q)) score = 50;
      else if (name.split(/\s+/).some(token => token.startsWith(q))) score = 40;
      return { p, score };
    })
    .filter(x => x.score > 0);

  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, 5).map(x => x.p);
}

export default function ServiceProductAutocomplete({
  products,
  value,
  onChange,
  placeholder,
  required,
  inputClassName,
  dropdownClassName = 'absolute z-30 top-full left-0 right-0 mt-1.5 bg-white border border-gray-200 rounded-xl shadow-lg max-h-56 overflow-y-auto',
  itemClassName = 'w-full text-left px-3.5 py-2.5 text-sm font-bold text-gray-700 hover:bg-blue-50 hover:text-blue-700 transition-colors',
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

  const matches = rankMatches(products, value);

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
              {p.name}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
