"use client";

import { useEffect, useRef } from 'react';
import Image from 'next/image';
import { QRCodeSVG } from 'qrcode.react';
import { getWATrackUrl } from '@/lib/waMessage';
import { PRINT_SHEET_ATTR } from '@/lib/qzPrint';
import { HANDOVER_TERMS } from '@/lib/serviceTerms';
import { UNCLAIMED_DAYS, UNCLAIMED_POLICY_VERSION, unclaimedPolicyHandover } from '@/lib/unclaimedPolicy';

// Satu lembar A4 surat serah terima. Gaya disamakan dengan ServiceInvoiceView: minimal,
// hairline divider — tapi teks ketentuannya sengaja lebih besar & gelap karena ini yang
// ditandatangani customer. Tinggi sengaja di bawah A4 biar ada cadangan; item banyak:
// kartu di-zoom pas print biar tetap 1 halaman.
const PAGE_PX = (285 / 25.4) * 96;

const dateOf = (t: any) => {
  const raw = t?.deviceArrivedAt || t?.createdAt;
  return raw?.toDate ? raw.toDate() : new Date();
};

export default function ServiceHandoverDocument({ tickets, storeName }: { tickets: any[]; storeName: string }) {
  const first = tickets[0];
  const isBreville = first.brand === 'Breville';
  const brandName = isBreville ? 'Breville' : 'Bose';
  const customerName = first.userName || first.guestName || 'Pelanggan';
  const email = first.userEmail && !String(first.userEmail).endsWith('.local') ? first.userEmail : '';
  const trackUrl = getWATrackUrl(first);
  const receivedBy = first.deviceReceivedBy || first.createdByName || '';
  const policy = unclaimedPolicyHandover();

  const meta: [string, string][] = [
    ['Tanggal / Date', dateOf(first).toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Jakarta' })],
    ['Cabang / Branch', storeName || 'Service Center Pusat'],
    ...(receivedBy ? [['Petugas / Officer', receivedBy] as [string, string]] : []),
  ];

  const cardRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const fit = () => {
      const el = cardRef.current;
      if (!el) return;
      const prev = el.style.cssText;
      el.style.width = '210mm'; el.style.minHeight = '0';
      const h = el.scrollHeight;
      el.style.cssText = prev;
      // 3% cadangan — hasil zoom dibulatkan browser, footer bisa tumpah ke halaman baru.
      el.style.setProperty('--fit', String(h > PAGE_PX ? (PAGE_PX / h) * 0.97 : 1));
    };
    fit();
    window.addEventListener('beforeprint', fit);
    return () => window.removeEventListener('beforeprint', fit);
  }, [tickets, storeName]);

  return (
    <div ref={cardRef} {...{ [PRINT_SHEET_ATTR]: '' }} className="bg-white w-[210mm] min-h-[285mm] print:[zoom:var(--fit,1)] print:min-h-[calc(285mm/var(--fit,1))] shadow-[0_12px_40px_rgba(0,0,0,0.08)] print:shadow-none flex flex-col font-sans text-[12px] text-[#1d1d1f] leading-normal">
      <div className="px-10 pt-8 pb-4 flex-1 flex flex-col">

        {/* HEADER */}
        <div className="flex justify-between items-start gap-6">
          <div className="min-w-0">
            <Image src={isBreville ? '/breville-logo.png' : '/bose-logo.png'} alt={brandName} width={100} height={12} priority className="object-contain object-left" />
            <p className="text-[10px] text-[#6e6e73] mt-3 leading-relaxed">
              PT Prima Prestasi Indonesia · NPWP 86.264.523.1-044.000<br />
              Rukan Theme Park Blok E 181, PIK, Jakarta Utara 14470<br />
              021-6918384 · support@bettersound.id
            </p>
          </div>
          <div className="text-right shrink-0">
            <h1 className="text-[22px] font-medium tracking-tight leading-tight">Surat Serah Terima Unit</h1>
            <p className="text-[11px] text-[#6e6e73] mt-0.5">Unit Handover Receipt · {brandName} Service Center</p>
          </div>
        </div>

        {/* META */}
        <div className="grid grid-flow-col auto-cols-fr gap-x-6 mt-4 py-2.5 border-y border-[#d2d2d7]">
          {meta.map(([k, v]) => (
            <div key={k} className="min-w-0">
              <p className="text-[10.5px] text-[#6e6e73]">{k}</p>
              <p className="font-medium mt-0.5 break-words">{v}</p>
            </div>
          ))}
        </div>

        {/* PELANGGAN & AKSES TRACKING */}
        <div className="grid grid-cols-2 gap-6 mt-4">
          <div className="min-w-0">
            <p className="text-[10.5px] text-[#6e6e73] mb-1">Data Pelanggan / Customer</p>
            <p className="font-semibold text-[14px]">{customerName}</p>
            {first.phone && <p className="text-[#3a3a3c] mt-0.5">+{String(first.phone).replace(/^\+/, '')}</p>}
            {email && <p className="text-[#3a3a3c] break-all">{email}</p>}
          </div>
          <div className="flex items-center justify-between gap-4 rounded-xl border border-[#d2d2d7] px-4 py-2.5">
            <div className="min-w-0">
              <p className="text-[10.5px] text-[#6e6e73]">PIN Tracking</p>
              <p className="text-[24px] font-bold tracking-[0.18em] leading-tight">{first.trackingPin || '-'}</p>
              <p className="text-[10.5px] font-medium mt-1 break-all">{isBreville ? 'bose.id/breville/service' : 'bose.id/service'}</p>
            </div>
            <div className="shrink-0 text-center">
              <QRCodeSVG value={trackUrl} size={64} level="M" />
              <p className="text-[8.5px] text-[#6e6e73] mt-1">Scan untuk cek status / Scan to track</p>
            </div>
          </div>
        </div>

        {/* DAFTAR UNIT */}
        <table className="w-full mt-4 text-left border-collapse text-[11px] leading-snug">
          <thead>
            <tr className="border-b border-[#1d1d1f] text-[10.5px] text-[#6e6e73]">
              <th className="font-normal py-1 pr-3 w-[22%]">No. Tiket / Ticket</th>
              <th className="font-normal py-1 pr-3 w-[28%]">Unit / Device</th>
              <th className="font-normal py-1 pr-3">Keluhan / Issue</th>
              <th className="font-normal py-1.5 w-[22%]">Kelengkapan / Accessories</th>
            </tr>
          </thead>
          <tbody>
            {tickets.map((t) => {
              const serial = t.serialNumber && t.serialNumber !== '-' ? t.serialNumber : '';
              return (
                <tr key={t.id} className="border-b border-[#e5e5ea] align-top break-inside-avoid">
                  <td className="py-1 pr-3 font-semibold break-all">{t.id}</td>
                  <td className="py-1 pr-3">
                    <p className="font-medium leading-snug">{t.productName || '-'}</p>
                    {serial && <p className="text-[10px] text-[#3a3a3c]">S/N {serial}</p>}
                  </td>
                  <td className="py-1 pr-3 whitespace-pre-wrap break-words">{t.issueSummary || '-'}</td>
                  <td className="py-1 whitespace-pre-wrap break-words">{t.kelengkapan || '-'}</td>
                </tr>
              );
            })}
          </tbody>
        </table>

        {/* KONFIRMASI 90 HARI & TANDA TANGAN — didorong ke bawah halaman */}
        <div className="mt-auto pt-4">
          <div className="rounded-xl border-[1.5px] border-[#1d1d1f] px-4 py-2.5">
            <p className="text-[11.5px] font-bold">Batas Pengambilan Unit {UNCLAIMED_DAYS} Hari <span className="font-medium">/ {UNCLAIMED_DAYS}-Day Pickup Deadline</span></p>
            <div className="grid grid-cols-2 gap-5 mt-1.5 text-[9.5px] leading-[1.45]">
              <p>{policy.id}</p>
              <p>{policy.en}</p>
            </div>
          </div>

          <div className="mt-3">
            <p className="text-[10px] font-semibold mb-1">Syarat &amp; Ketentuan <span className="font-normal">/ Terms &amp; Conditions</span></p>
            <div className="grid grid-cols-2 gap-5 text-[9px] text-[#3a3a3c] leading-[1.4]">
              <ol className="list-decimal pl-3.5 space-y-0.5">
                {HANDOVER_TERMS.map((term) => <li key={term.id}>{term.id}</li>)}
              </ol>
              <ol className="list-decimal pl-3.5 space-y-0.5">
                {HANDOVER_TERMS.map((term) => <li key={term.en}>{term.en}</li>)}
              </ol>
            </div>
            <div className="grid grid-cols-2 gap-5 mt-2 text-[9.5px] font-semibold leading-[1.4]">
              <p>Dengan menandatangani surat ini, Pelanggan menyetujui seluruh ketentuan di atas.</p>
              <p>By signing this form, the Customer agrees to all terms above.</p>
            </div>
          </div>

          <div className="mt-4 flex justify-between gap-10">
            <div className="w-[38%]"><Signature label="Pelanggan / Customer" name={customerName} /></div>
            <div className="w-[38%]"><Signature label="Petugas Penerima / Received by" name={receivedBy} /></div>
          </div>
        </div>
      </div>

      <div className="px-10 py-2 border-t border-[#e5e5ea] flex justify-between text-[9px] text-[#6e6e73]">
        <span>{brandName} Service Center · Ketentuan versi {UNCLAIMED_POLICY_VERSION}</span>
        <span className="tracking-[0.2em]">SOUND IS POWER</span>
      </div>
    </div>
  );
}

function Signature({ label, name }: { label: string; name: string }) {
  return (
    <div className="min-w-0">
      <p className="text-[10px] text-[#3a3a3c]">{label}</p>
      <div className="h-12 border-b border-[#1d1d1f]" />
      <p className="text-[11px] font-medium mt-1.5 min-h-[16px] truncate">{name}</p>
      <p className="text-[9.5px] text-[#6e6e73] mt-0.5">Tanggal / Date&nbsp;&nbsp;____ / ____ / ______</p>
    </div>
  );
}
