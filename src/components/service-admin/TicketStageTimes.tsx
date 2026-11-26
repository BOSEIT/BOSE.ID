"use client";

import { ChevronDown, Clock } from 'lucide-react';
import { formatStageDuration, getTicketStages } from '@/lib/ticketStages';

const fmt = (ms: number) => new Date(ms).toLocaleString('id-ID', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Jakarta' });

// Rincian lama tiap tahap tiket — dipakai di Info & Cetak dan Arsip.
export default function TicketStageTimes({ ticket, collapsible = false }: { ticket: Record<string, unknown>; collapsible?: boolean }) {
  const { createdAt, rows, totalMs } = getTicketStages(ticket);

  const timelineBody = (
    <>
      <div className="divide-y divide-gray-100 border-y border-gray-100">
        {rows.map((r) => (
          <div key={r.key} className="flex items-start justify-between gap-3 py-1.5">
            <div className="min-w-0">
              <p className="text-[11px] font-semibold text-gray-700 leading-snug">{r.label}</p>
              {r.toAt && <p className="text-[10px] text-gray-400 leading-snug">{fmt(r.toAt)}</p>}
              {r.note && <p className="text-[10px] text-amber-700 leading-snug">{r.note}</p>}
            </div>
            <p className={`text-[11px] font-bold shrink-0 text-right ${r.running ? 'text-blue-600' : r.ms !== null ? 'text-gray-900' : 'text-gray-300'}`}>
              {r.ms === null ? '—' : formatStageDuration(r.ms)}
              {r.running && <span className="block text-[10px] font-semibold">berjalan</span>}
            </p>
          </div>
        ))}
      </div>
      {totalMs !== null && (
        <div className="flex justify-between gap-3 pt-1.5">
          <p className="text-[11px] font-black text-gray-900">Total</p>
          <p className="text-[11px] font-black text-gray-900">{formatStageDuration(totalMs)}</p>
        </div>
      )}
    </>
  );

  if (collapsible) {
    return (
      <details className="w-full group">
        <summary className="list-none cursor-pointer flex items-center justify-between gap-2 select-none">
          <span className="text-xs font-extrabold text-gray-700 flex items-center gap-1.5">
            <Clock size={13} className="text-gray-400" />
            <span>Riwayat Durasi Proses</span>
          </span>
          <span className="flex items-center gap-1.5 text-[11px] font-bold text-gray-500">
            <span>{totalMs !== null ? `Total ${formatStageDuration(totalMs)}` : `${rows.length} tahap`}</span>
            <ChevronDown size={13} className="text-gray-400 transition-transform group-open:rotate-180" />
          </span>
        </summary>
        <div className="mt-3">
          {createdAt && <p className="text-[10px] text-gray-400 font-medium mb-2">Tiket dibuat: {fmt(createdAt)}</p>}
          {timelineBody}
        </div>
      </details>
    );
  }

  return (
    <div className="w-full">
      <div className="flex items-center justify-between gap-2 mb-2">
        <p className="text-[10px] font-extrabold text-gray-400 uppercase tracking-widest flex items-center gap-1.5"><Clock size={11}/> Rincian Waktu</p>
        {createdAt && <p className="text-[10px] text-gray-400 font-medium">Dibuat {fmt(createdAt)}</p>}
      </div>
      {timelineBody}
    </div>
  );
}
