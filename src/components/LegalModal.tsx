"use client";

/**
 * Pop-up legal gaya bose.co.kr (Bootstrap modal): overlay penuh + kotak putih 600px dari y=80,
 * judul 18px, tombol X, teks 17/28.9px; seluruh overlay bisa digulir. Terbuka lewat alamat
 * `/?mode=policy|privacy|sale|legal` (deep link seperti Korea) atau `openLegal(key)` dari footer/halaman produk.
 */

import { useEffect, useRef, useState } from 'react';
import { LEGAL_DEFAULTS, LEGAL_KEY_TO_MODE, LEGAL_MODE_TO_KEY, type LegalDoc, type LegalKey } from '@/lib/legalDefaults';

const EVENT = 'bose:open-legal';
export function openLegal(key: LegalKey) {
  window.dispatchEvent(new CustomEvent(EVENT, { detail: key }));
}

let cache: Partial<Record<LegalKey, LegalDoc>> | null = null;

export default function LegalModalHost() {
  const [key, setKey] = useState<LegalKey | null>(null);
  const [remote, setRemote] = useState<Partial<Record<LegalKey, LegalDoc>>>(cache || {});
  const overlayRef = useRef<HTMLDivElement>(null);

  // buka lewat event & alamat ?mode=
  useEffect(() => {
    const onEvt = (e: Event) => setKey((e as CustomEvent<LegalKey>).detail);
    window.addEventListener(EVENT, onEvt);
    const fromUrl = () => {
      const m = new URLSearchParams(window.location.search).get('mode');
      if (m && LEGAL_MODE_TO_KEY[m]) setKey(LEGAL_MODE_TO_KEY[m]);
    };
    fromUrl();
    window.addEventListener('popstate', fromUrl);
    return () => { window.removeEventListener(EVENT, onEvt); window.removeEventListener('popstate', fromUrl); };
  }, []);

  // isi dari Sanity (sekali)
  useEffect(() => {
    if (!key || cache) return;
    fetch('/api/legal-content').then((r) => r.json()).then((d) => {
      const m: Partial<Record<LegalKey, LegalDoc>> = {};
      (d?.pages || []).forEach((p: any) => { if (p?.key && p?.body) m[p.key as LegalKey] = { title: p.title || LEGAL_DEFAULTS[p.key as LegalKey]?.title, body: p.body }; });
      cache = m; setRemote(m);
    }).catch(() => { cache = {}; });
  }, [key]);

  const close = () => {
    setKey(null);
    // bersihkan ?mode= dari alamat tanpa memuat ulang
    const u = new URL(window.location.href);
    if (u.searchParams.has('mode')) { u.searchParams.delete('mode'); window.history.replaceState(null, '', u.pathname + (u.search || '') + u.hash); }
  };

  // ESC menutup, kunci gulir halaman
  useEffect(() => {
    if (!key) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') close(); };
    document.addEventListener('keydown', onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    overlayRef.current?.scrollTo(0, 0);
    return () => { document.removeEventListener('keydown', onKey); document.body.style.overflow = prev; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  if (!key) return null;
  const doc = remote[key] || LEGAL_DEFAULTS[key];

  return (
    <div ref={overlayRef} role="dialog" aria-modal="true" aria-label={doc.title}
      className="kr-ui fixed inset-0 z-[17000] overflow-y-auto bg-black/50" onMouseDown={(e) => { if (e.target === e.currentTarget) close(); }}>
      <div className="relative mx-0 md:mx-auto mt-[80px] mb-0 md:mb-[30px] w-full md:w-[600px] bg-white md:rounded-[3px] md:shadow-[0_5px_15px_rgba(0,0,0,0.2)] text-[#212121] min-h-[calc(100vh-80px)] md:min-h-0">
        <div className="flex items-start justify-between px-[24px] pt-[24px] pb-[24px]">
          <h4 className="font-poppins text-[18px] leading-[21.6px] font-medium">{doc.title}</h4>
          <button type="button" onClick={close} aria-label="Tutup" className="-mt-[4px] -mr-[4px] p-[4px] text-[#212121] hover:opacity-60">
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M3 3l18 18M21 3L3 21" stroke="currentColor" strokeWidth="1.2" /></svg>
          </button>
        </div>
        <div className="px-[24px] pb-[24px] pt-[17px] text-[17px] leading-[28.9px] font-light whitespace-pre-line">{doc.body}</div>
      </div>
    </div>
  );
}

/** Tautan yang membuka pop-up (tetap berupa <a href="/?mode=..."> agar bisa dibuka tanpa JS / di tab baru). */
export function LegalLink({ kind, className, children }: { kind: LegalKey; className?: string; children: React.ReactNode }) {
  return (
    <a href={`/?mode=${LEGAL_KEY_TO_MODE[kind]}`} className={className} onClick={(e) => { e.preventDefault(); openLegal(kind); }}>{children}</a>
  );
}
