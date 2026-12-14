"use client";

import { useState } from 'react';
import { Loader2, RefreshCw, ShieldCheck } from 'lucide-react';
import toast from 'react-hot-toast';
import { auth } from '@/lib/firebase';
import { togglePriorityWarranty } from '@/lib/ticketOps';
import { useAdminNav } from '@/components/admin/AdminNavContext';
import type { WarrantyResult } from '@/lib/warrantyEval';

type Result = WarrantyResult & { serial: string; lastSyncAt: number };

const tanggal = (iso: string) => new Date(`${iso}T00:00:00`).toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric' });

const HEADLINE = {
  ACTIVE: { text: 'Masih garansi', className: 'text-emerald-700' },
  EXPIRED: { text: 'Garansi sudah lewat', className: 'text-rose-700' },
  NOT_FOUND: { text: 'SN tidak ketemu di Accurate', className: 'text-amber-700' },
};

async function call(body: Record<string, string>) {
  const res = await fetch('/api/admin/warranty-check', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${await auth.currentUser?.getIdToken()}` },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({ ok: false, error: `HTTP ${res.status}` }));
  if (!data.ok) throw new Error(data.error || 'Gagal mengecek.');
  return data;
}

//eslint-disable-next-line @typescript-eslint/no-explicit-any
export default function WarrantyCheckCard({ ticket, agent, serial }: { ticket: any; agent: any; serial: string }) {
  const [sn, setSn] = useState(serial === '-' ? '' : serial);
  const [result, setResult] = useState<Result | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState<'check' | 'refresh' | null>(null);
  const marked = !!(ticket.isWarranty && ticket.isPriority);
  const { replacementOn } = useAdminNav();

  const check = async () => {
    setBusy('check'); setError(''); setResult(null);
    try { setResult(await call({ serial: sn })); }
    catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    setBusy(null);
  };

  const refresh = async () => {
    setBusy('refresh');
    try {
      let done = false;
      for (let round = 0; round < 15 && !done; round++) {
        const r = await call({ action: 'refresh' });
        done = r.done || !!r.skipped;
      }
      if (done) await check();
      else toast('Data belum selesai diperbarui, tekan Perbarui lagi.');
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    setBusy(null);
  };

  const mark = (next: boolean) => {
    const sale = result?.sale;
    togglePriorityWarranty(ticket, agent, next, next && sale ? {
      warrantyCheck: {
        serial: result.serial, company: sale.company, document: sale.number, saleDate: sale.date, until: result.until,
        checkedBy: agent?.name || agent?.email || 'Staff', checkedAt: new Date().toISOString(),
      },
    } : {});
  };

  return (
    <section className="bg-white border border-gray-200/80 rounded-2xl p-4 space-y-3">
      <h3 className="text-xs font-extrabold text-gray-900 flex items-center gap-1.5">
        <ShieldCheck size={14} className="text-gray-500" /> Cek garansi di Accurate
      </h3>

      <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); if (sn.trim()) check(); }}>
        <input
          value={sn}
          onChange={(e) => { setSn(e.target.value.toUpperCase()); setResult(null); setError(''); }}
          placeholder="Nomor seri unit"
          aria-label="Nomor seri unit"
          className="flex-1 min-w-0 px-3 py-2 rounded-xl border border-gray-200 text-base md:text-xs font-mono font-bold focus:outline-none focus:border-black"
        />
        <button type="submit" disabled={!sn.trim() || !!busy} className="shrink-0 px-4 py-2 rounded-xl bg-black text-white text-xs font-bold disabled:opacity-40 inline-flex items-center gap-1.5">
          {busy === 'check' && <Loader2 size={12} className="animate-spin" />} Cek
        </button>
      </form>

      {error && <p role="alert" className="text-xs font-semibold text-rose-700">{error}</p>}

      {result && (
        <div className="space-y-2.5">
          <p className={`text-sm font-extrabold ${HEADLINE[result.status].className}`}>
            {HEADLINE[result.status].text}
            {result.until ? ` · sampai ${tanggal(result.until)}` : ''}
          </p>

          {result.sale && (
            <dl className="grid grid-cols-[88px_1fr] gap-y-1 text-xs">
              <dt className="text-gray-500">Terjual</dt><dd className="font-bold">{tanggal(result.sale.date)}</dd>
              <dt className="text-gray-500">Dokumen</dt><dd className="font-bold">{result.sale.number} · {result.sale.company}</dd>
              <dt className="text-gray-500">Gudang</dt><dd className="font-bold">{result.sale.warehouse || '-'}</dd>
              <dt className="text-gray-500">Pembeli</dt><dd className="font-bold break-words">{result.sale.customer || '-'}</dd>
              <dt className="text-gray-500">Barang</dt><dd className="font-bold break-words">{result.sale.itemName || '-'}</dd>
              <dt className="text-gray-500">Garansi</dt><dd className="font-bold">{result.term || '1 tahun (standar)'}</dd>
            </dl>
          )}

          {result.notes.map((n) => (
            <p key={n} className="text-[11px] leading-relaxed text-amber-900 bg-amber-50 border border-amber-200 rounded-xl px-3 py-2">{n}</p>
          ))}

          {busy === 'refresh' && (
            <p role="status" className="text-[11px] font-semibold text-gray-700">Mengambil transaksi terbaru dari Accurate, bisa beberapa menit. Hasil di atas masih data lama.</p>
          )}

          <div className="flex items-center justify-between gap-2 text-[11px] text-gray-500">
            <span>Data s.d. {new Date(result.lastSyncAt).toLocaleString('id-ID', { dateStyle: 'medium', timeStyle: 'short' })}</span>
            <button type="button" onClick={refresh} disabled={!!busy} className="shrink-0 inline-flex items-center gap-1 font-bold text-gray-700 disabled:opacity-40">
              <RefreshCw size={11} className={busy === 'refresh' ? 'animate-spin' : ''} /> {busy === 'refresh' ? 'Memperbarui…' : 'Perbarui'}
            </button>
          </div>
        </div>
      )}

      {replacementOn && <a href={ticket.replacementId ? `/admin9726/ganti-unit?id=${ticket.replacementId}` : `/admin9726/ganti-unit?${new URLSearchParams({ ajukan: '1', ticket: ticket.id, sn: sn.trim(), nama: ticket.userName || '', hp: ticket.phone || '', produk: ticket.productName || '' })}`}
        className="flex items-center justify-center min-h-[44px] rounded-full border border-black text-xs font-bold text-black hover:bg-black hover:text-white transition-colors">
        {ticket.replacementId ? `Lihat ganti unit ${ticket.replacementId}` : 'Ajukan ganti unit baru'}
      </a>}

      {(marked || result?.status === 'ACTIVE') && (
        <label className="flex items-center gap-3 min-h-[44px] border-t border-gray-100 pt-2 cursor-pointer">
          <input type="checkbox" checked={marked} onChange={(e) => mark(e.target.checked)} className="w-5 h-5 accent-black" />
          <span className="text-xs font-bold text-gray-900">Garansi · jadikan prioritas</span>
        </label>
      )}
    </section>
  );
}
