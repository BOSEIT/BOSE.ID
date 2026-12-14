"use client";

/**
 * Kotak cari + tab + urutan halaman /search (pola sw2-search bose.co.kr):
 * kotak putih 48px radius 8 dengan ikon kaca pembesar, tab "Produk | Berita" 14px, urutan 12px di kanan.
 */

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import Link from '@/components/AppLink';

export const SORTS: { value: string; label: string }[] = [
  { value: 'relevance', label: 'Paling relevan' },
  { value: 'new', label: 'Terbaru' },
  { value: 'price_asc', label: 'Harga terendah' },
  { value: 'price_desc', label: 'Harga tertinggi' },
];

const href = (keyword: string, tab: string, sort: string) => {
  const p = new URLSearchParams();
  if (keyword) p.set('keyword', keyword);
  if (tab !== 'shop') p.set('tab', tab);
  if (sort !== 'relevance') p.set('sort', sort);
  const q = p.toString();
  return `/search${q ? `?${q}` : ''}`;
};

export default function SearchControls({ keyword, tab, sort, counts }: { keyword: string; tab: 'shop' | 'news'; sort: string; counts: { shop: number; news: number } }) {
  const router = useRouter();
  const [value, setValue] = useState(keyword);

  return (
    <>
      <form onSubmit={(e) => { e.preventDefault(); router.push(href(value.trim(), tab, sort)); }}
        className="mx-[15px] md:mx-auto md:w-[900px] h-[48px] bg-white rounded-[8px] px-[16px] flex items-center gap-[10px]" role="search">
        <button type="submit" aria-label="Cari" className="shrink-0 text-[#131517]">
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5" stroke="currentColor" strokeWidth="1.5" /><path d="M15.5 15.5L21 21" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" /></svg>
        </button>
        <input type="search" value={value} onChange={(e) => setValue(e.target.value)} placeholder="Cari produk" aria-label="Kata kunci"
          className="flex-1 min-w-0 bg-transparent outline-none text-[16px] leading-[24px] text-[#131517] placeholder:text-[#999]" />
      </form>

      <div className="mt-[24px] md:mt-[24px] mx-[15px] md:mx-auto md:w-[900px] flex items-center justify-between">
        <div className="flex items-center gap-[20px]">
          <Link href={href(keyword, 'shop', sort)} className={`relative h-[32px] flex items-center text-[14px] leading-[22px] ${tab === 'shop' ? 'font-semibold text-[#131517]' : 'font-medium text-[#6c737c]'}`}>
            Produk{tab === 'shop' && <span className="absolute left-0 right-0 -bottom-[1px] h-[2px] bg-[#131517]" />}
          </Link>
          <Link href={href(keyword, 'news', sort)} className={`relative h-[32px] flex items-center text-[14px] leading-[22px] ${tab === 'news' ? 'font-semibold text-[#131517]' : 'font-medium text-[#6c737c]'}`}>
            Berita{tab === 'news' && <span className="absolute left-0 right-0 -bottom-[1px] h-[2px] bg-[#131517]" />}
          </Link>
          <span className="text-[12px] text-[#6c737c]">{tab === 'shop' ? counts.shop : counts.news} hasil</span>
        </div>
        {tab === 'shop' && (
          <label className="relative flex items-center text-[12px] leading-[18px] font-medium text-[#3b4046]">
            <span className="sr-only">Urutkan</span>
            <select value={sort} onChange={(e) => router.push(href(keyword, tab, e.target.value))}
              className="appearance-none bg-transparent outline-none cursor-pointer pr-[18px] text-[12px] font-medium text-[#3b4046]">
              {SORTS.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
            </select>
            <svg className="pointer-events-none absolute right-0 top-1/2 -translate-y-1/2" width="12" height="12" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M6 9l6 6 6-6" stroke="currentColor" strokeWidth="2" /></svg>
          </label>
        )}
      </div>
    </>
  );
}
