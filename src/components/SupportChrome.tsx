"use client";

import { useEffect, useState } from 'react';
import Link from '@/components/AppLink';

// Sampul + baris tab "Layanan Pelanggan" (pola 고객지원 bose.co.kr) — dipakai bersama oleh
// FAQ, Toko, Tentang PAI, Service, Hubungi Kami, Corporate Gifting, Lacak Pesanan, Cek Garansi, dan Bose Apps.
type SupportSettings = { hero?: string; title?: string; subtitle?: string; storeImages?: string[]; storePhotos?: { storeId?: string; url?: string }[]; openingHours?: string; serviceCenter?: { name?: string; address?: string; mapsUrl?: string } };
let cached: SupportSettings | null = null;

// Dibaca lewat API internal (/api/support-hero) agar tidak kena CORS dan ikut ter-cache.
export function useSupportSettings(): SupportSettings | null {
  const [s, setS] = useState<SupportSettings | null>(cached);
  useEffect(() => {
    if (cached) return;
    let alive = true;
    fetch('/api/support-hero').then((r) => r.json()).then((d) => { cached = d || {}; if (alive) setS(cached); }).catch(() => {});
    return () => { alive = false; };
  }, []);
  return s;
}

export const SUPPORT_TABS = [
  { label: 'FAQ', href: '/faq' },
  { label: 'Toko Kami', href: '/stores' },
  { label: 'Tentang PAI', href: '/about' },
  { label: 'Service Center', href: '/service' },
  { label: 'Hubungi Kami', href: '/contact-us' },
  { label: 'Corporate Gifting', href: '/corporate-gifting' },
  { label: 'Lacak Pesanan', href: '/track' },
  { label: 'Cek Garansi', href: '/warranty' },
  { label: 'Bose Apps', href: '/bose-apps' },
];

export function SupportHero({ subtitle }: { subtitle?: string }) {
  const s = useSupportSettings();
  return (
    <section className="kr-ui relative w-full h-[260px] md:h-[500px] bg-[#0b0b0f] overflow-hidden">
      {s?.hero && <img src={`${s.hero}?w=2880&q=85&auto=format`} alt="" className="absolute inset-0 w-full h-full object-cover" />}
      <div className="absolute inset-x-0 bottom-0 pb-[50px] md:pb-[70px] text-center text-white px-[20px]">
        <h1 className="text-[30px] md:text-[48px] leading-[1.2] font-medium">{s?.title || 'Layanan Pelanggan'}</h1>
        <p className="mt-[8px] text-[14px] md:text-[16px] opacity-90">{subtitle || s?.subtitle || 'Temukan jawaban dengan cepat.'}</p>
      </div>
    </section>
  );
}

export function SupportTabs({ active }: { active: string }) {
  return (
    <ul className="kr-ui flex w-full border border-[#181818] overflow-x-auto hide-scrollbar">
      {SUPPORT_TABS.map((t, i) => (
        <li key={t.href} className={`flex-1 min-w-[110px] ${i > 0 ? 'border-l border-[#181818]' : ''}`}>
          <Link href={t.href}
            className={`block h-[42px] md:h-[50px] leading-[42px] md:leading-[50px] text-center text-[13px] md:text-[15px] whitespace-nowrap px-[8px] ${active === t.href ? 'bg-[#181818] text-white' : 'bg-white text-[#181818] hover:bg-[#f4f4f4]'}`}>
            {t.label}
          </Link>
        </li>
      ))}
    </ul>
  );
}
