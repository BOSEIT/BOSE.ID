"use client";

import Link from '@/components/AppLink';
import { useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { onAuthStateChanged } from 'firebase/auth';
import { auth } from '@/lib/firebase';

export type WelcomePopupData = {
  enabled?: boolean;
  imageUrl?: string;
  badgeText?: string;
  title?: string;
  subtitle?: string;
  buttonText?: string;
  buttonLink?: string;
};

const HIDE_KEY = 'bose_welcome_popup_hide_until';

/**
 * Pop-up kupon sambutan (pola Bose Korea): gambar desain kupon di atas,
 * bar putih di bawah dengan tombol kuning + "Jangan tampilkan hari ini" / "Tutup".
 *
 * Tampil kalau: toggle LIVE di Sanity aktif, pengunjung belum login, dan belum
 * menekan "Jangan tampilkan hari ini". Selama toggle HIDE, tim bisa melihatnya
 * lewat ?popup=1 (dipaksa tampil, mengabaikan aturan lain).
 */
export default function WelcomePopup({ data }: { data: WelcomePopupData | null }) {
  const searchParams = useSearchParams();
  const forced = searchParams.get('popup') === '1';
  const [autoOpen, setAutoOpen] = useState(false);
  const [closed, setClosed] = useState(false);
  const open = !closed && (forced || autoOpen);
  const setOpen = (v: boolean) => { if (!v) setClosed(true); };

  useEffect(() => {
    if (forced || !data?.enabled) return;
    try {
      const until = Number(localStorage.getItem(HIDE_KEY) || 0);
      if (until > Date.now()) return;
    } catch { /* storage diblokir: tetap tampil */ }
    let timer: ReturnType<typeof setTimeout> | undefined;
    const unsub = onAuthStateChanged(auth, (user) => {
      clearTimeout(timer);
      if (user && !user.isAnonymous) { setAutoOpen(false); return; }
      timer = setTimeout(() => setAutoOpen(true), 1200);
    });
    return () => { unsub(); clearTimeout(timer); };
  }, [data?.enabled, forced]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    window.addEventListener('keydown', onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { window.removeEventListener('keydown', onKey); document.body.style.overflow = prev; };
  }, [open]);

  if (!open) return null;

  const hideToday = () => {
    try {
      const end = new Date(); end.setHours(23, 59, 59, 999);
      localStorage.setItem(HIDE_KEY, String(end.getTime()));
    } catch { /* abaikan */ }
    setOpen(false);
  };

  const d = data || {};
  return (
    <div className="fixed inset-0 z-[10001] flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-label={d.title || 'Kupon pelanggan baru'}>
      <div className="absolute inset-0 bg-black/55" onClick={() => setOpen(false)} />
      <div className="relative w-full max-w-[400px] max-h-[92vh] overflow-y-auto bg-white shadow-2xl">
        {d.imageUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={d.imageUrl} alt={d.title || 'Kupon pelanggan baru'} className="block w-full h-auto" />
        ) : (
          <div className="bg-black text-white text-center px-6 pt-9 pb-8">
            <p className="text-[12px] font-semibold tracking-wide text-white/90">{d.badgeText || 'Khusus pelanggan baru Bose Indonesia'}</p>
            <p className="text-[46px] font-black leading-none tracking-tight mt-2">{d.title || 'WELCOME!'}</p>
            <p className="text-[14px] leading-relaxed text-white/90 mt-3">
              {d.subtitle || 'Daftar akun sekarang dan dapatkan paket kupon yang langsung bisa dipakai untuk pesanan pertama Anda.'}
            </p>
            {/* Ilustrasi kupon sederhana sebagai pengganti selama gambar belum di-upload */}
            <div className="relative mx-auto mt-7 w-[78%] aspect-[16/9] -rotate-6 rounded-lg bg-gradient-to-br from-[#2a2a2a] to-[#111] ring-1 ring-[#ffd400]/60 shadow-[0_0_40px_rgba(255,212,0,0.25)] flex items-center justify-center">
              <span className="absolute -left-3 top-1/2 -translate-y-1/2 w-6 h-6 rounded-full bg-black" />
              <span className="absolute -right-3 top-1/2 -translate-y-1/2 w-6 h-6 rounded-full bg-black" />
              <span className="text-[34px] font-black tracking-tight">COUPON</span>
              <span className="absolute -top-4 -right-4 rotate-12 bg-[#ffd400] text-black text-[15px] font-black w-12 h-12 rounded-full flex items-center justify-center">x2</span>
            </div>
          </div>
        )}
        <div className="bg-white px-4 pt-4 pb-3">
          <Link href={d.buttonLink || '/login'} onClick={() => setOpen(false)}
            className="block w-full text-center bg-[#ffd400] hover:bg-[#f5cb00] text-[#131317] text-[14px] font-bold rounded-md py-3.5 transition-colors">
            {d.buttonText || 'Daftar sekarang & ambil kupon'}
          </Link>
          <div className="flex justify-between items-center mt-3 px-1">
            <button type="button" onClick={hideToday} className="text-[12px] text-gray-500 hover:text-[#131317] py-1">Jangan tampilkan hari ini</button>
            <button type="button" onClick={() => setOpen(false)} className="text-[12px] text-gray-700 font-medium hover:text-[#131317] py-1">Tutup</button>
          </div>
        </div>
      </div>
    </div>
  );
}
