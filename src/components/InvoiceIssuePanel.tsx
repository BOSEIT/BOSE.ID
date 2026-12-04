"use client";

import { useState } from 'react';
import { ChevronLeft, ChevronRight, Printer } from 'lucide-react';

const MONTHS = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];
const DAYS = ['Min', 'Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab'];
const pad = (n: number) => String(n).padStart(2, '0');

// Staf memilih tanggal & jam invoice dulu; nomor baru terbit saat tombol ditekan.
export default function InvoiceIssuePanel({ busy, error, onIssue }: { busy: boolean; error: string; onIssue: (date: Date) => void }) {
  const [now] = useState(() => new Date());
  const [picked, setPicked] = useState(now);
  const [view, setView] = useState({ y: now.getFullYear(), m: now.getMonth() });
  const [time, setTime] = useState(`${pad(now.getHours())}:${pad(now.getMinutes())}`);

  const shift = (step: number) => {
    const d = new Date(view.y, view.m + step, 1);
    setView({ y: d.getFullYear(), m: d.getMonth() });
  };
  const blanks = new Date(view.y, view.m, 1).getDay();
  const total = new Date(view.y, view.m + 1, 0).getDate();
  const chosen = () => {
    const [h, min] = time.split(':').map(Number);
    return new Date(picked.getFullYear(), picked.getMonth(), picked.getDate(), h || 0, min || 0);
  };

  return (
    <div className="print:hidden fixed inset-0 z-20 bg-black/40 flex items-center justify-center p-4">
      <div role="dialog" aria-modal="true" aria-label="Terbitkan nomor invoice" className="w-full max-w-sm bg-white p-5 shadow-xl text-[#1d1d1f]">
        <h2 className="text-base font-semibold">Terbitkan nomor invoice</h2>
        <p className="text-xs text-gray-500 mt-1">Nomor mengikuti bulan yang dipilih dan tidak bisa diubah setelah terbit.</p>

        <div className="flex items-center justify-between mt-4">
          <button type="button" onClick={() => shift(-1)} aria-label="Bulan sebelumnya" className="w-9 h-9 flex items-center justify-center hover:bg-gray-100"><ChevronLeft size={16} /></button>
          <span className="text-sm font-semibold">{MONTHS[view.m]} {view.y}</span>
          <button type="button" onClick={() => shift(1)} aria-label="Bulan berikutnya" className="w-9 h-9 flex items-center justify-center hover:bg-gray-100"><ChevronRight size={16} /></button>
        </div>
        <div className="grid grid-cols-7 text-center text-[11px] text-gray-500 mt-2">
          {DAYS.map(d => <span key={d} className="py-1">{d}</span>)}
        </div>
        <div className="grid grid-cols-7 gap-1">
          {Array.from({ length: blanks }, (_, i) => <span key={`b${i}`} />)}
          {Array.from({ length: total }, (_, i) => {
            const day = new Date(view.y, view.m, i + 1);
            const selected = day.toDateString() === picked.toDateString();
            const future = day > now;
            return (
              <button key={i} type="button" disabled={future} aria-pressed={selected} onClick={() => setPicked(day)}
                className={`h-9 text-sm tabular-nums ${selected ? 'bg-blue-600 text-white font-semibold' : future ? 'text-gray-300' : 'hover:bg-blue-50'}`}>
                {i + 1}
              </button>
            );
          })}
        </div>

        <label className="flex items-center justify-between mt-4 text-sm">
          <span>Jam</span>
          <input type="time" value={time} onChange={e => setTime(e.target.value)} className="border border-gray-300 px-2 h-9" />
        </label>
        <p className="text-sm font-medium mt-3">
          {chosen().toLocaleDateString('id-ID', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}, {time}
        </p>
        {error && <p role="alert" className="text-xs text-red-600 mt-2">{error}</p>}

        <button type="button" disabled={busy} onClick={() => onIssue(chosen())}
          className="mt-4 w-full h-11 bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold flex items-center justify-center gap-2 disabled:opacity-50">
          <Printer size={15} /> {busy ? 'Menerbitkan…' : 'Terbitkan & Print'}
        </button>
        <button type="button" onClick={() => window.close()} className="mt-2 w-full h-9 text-sm text-gray-500 hover:text-black">Batal</button>
      </div>
    </div>
  );
}
