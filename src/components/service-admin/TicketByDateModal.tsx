"use client";

import React, { useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, X } from 'lucide-react';
import { isSLABreached } from '@/lib/slaCheck';
import { isTicketWaitingHumanReply } from '@/lib/ticketReplyPriority';
import { ticketTimestampMs } from '@/lib/serviceDeskHelpers';

export interface DateFilterSelection {
  key: string; // 'YYYY-MM-DD' atau 'YYYY-MM'
  includePreService: boolean;
}

type ByDateTicket = Record<string, unknown> & {
  id?: string;
  status?: string;
  mergedIntoTicketId?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
};

interface TicketByDateModalProps {
  isOpen: boolean;
  onClose: () => void;
  tickets: ByDateTicket[];
  activeSelection: DateFilterSelection | null;
  onApplyDateFilter: (selection: DateFilterSelection | null) => void;
  title?: string;
  subtitle?: string;
}

const MONTH_NAMES = [
  'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
  'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember',
];
const DAY_LABELS = ['Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab', 'Min'];
export const PRE_PHYSICAL_STATUSES = new Set(['Consultation', 'Awaiting Device']);

export function toLocalDateKey(ms: number): string {
  if (!ms) return '';
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function formatDateFilterLabel(key: string): string {
  if (!key) return '';
  const parts = key.split('-').map(Number);
  if (parts.length === 2) {
    const [y, m] = parts;
    return `${MONTH_NAMES[(m || 1) - 1]} ${y}`;
  }
  const [y, m, d] = parts;
  return new Date(y, (m || 1) - 1, d || 1).toLocaleDateString('id-ID', {
    day: 'numeric', month: 'short', year: 'numeric',
  });
}

export default function TicketByDateModal({
  isOpen,
  onClose,
  tickets,
  activeSelection,
  onApplyDateFilter,
  title = 'Filter Tiket Berdasarkan Tanggal',
  subtitle = 'Klik tanggal yang aktif untuk menampilkan tiket open-nya.',
}: TicketByDateModalProps) {
  const today = useMemo(() => new Date(), []);
  const [includePreService, setIncludePreService] = useState(() => activeSelection?.includePreService ?? false);
  const [viewYear, setViewYear] = useState(() => {
    if (activeSelection?.key) {
      const y = Number(activeSelection.key.split('-')[0]);
      if (y) return y;
    }
    return today.getFullYear();
  });
  const [viewMonth, setViewMonth] = useState(() => {
    if (activeSelection?.key) {
      const m = Number(activeSelection.key.split('-')[1]);
      if (m >= 1 && m <= 12) return m - 1;
    }
    return today.getMonth();
  });

  const { openTickets, preServiceCount, availableYears } = useMemo(() => {
    const activeAll = tickets.filter(t => !t.mergedIntoTicketId && !['Closed', 'Cancelled'].includes(String(t.status || '')));
    const preCnt = activeAll.filter(t => PRE_PHYSICAL_STATUSES.has(String(t.status || ''))).length;
    const filtered = includePreService
      ? activeAll
      : activeAll.filter(t => !PRE_PHYSICAL_STATUSES.has(String(t.status || '')));

    const years = new Set<number>([today.getFullYear()]);
    for (const t of filtered) {
      const ms = ticketTimestampMs(t.createdAt || t.updatedAt);
      if (ms) years.add(new Date(ms).getFullYear());
    }
    return {
      openTickets: filtered,
      preServiceCount: preCnt,
      availableYears: Array.from(years).sort((a, b) => b - a),
    };
  }, [tickets, includePreService, today]);

  const byDateMap = useMemo(() => {
    const map = new Map<string, ByDateTicket[]>();
    for (const t of openTickets) {
      const key = toLocalDateKey(ticketTimestampMs(t.createdAt || t.updatedAt));
      if (!key) continue;
      const arr = map.get(key) || [];
      arr.push(t);
      map.set(key, arr);
    }
    return map;
  }, [openTickets]);

  const monthPrefix = `${viewYear}-${String(viewMonth + 1).padStart(2, '0')}`;
  const monthOpenCount = useMemo(() => {
    let total = 0;
    byDateMap.forEach((list, k) => {
      if (k.startsWith(`${monthPrefix}-`)) total += list.length;
    });
    return total;
  }, [byDateMap, monthPrefix]);

  const oldestOpenDates = useMemo(() => {
    return Array.from(byDateMap.entries())
      .map(([key, list]) => ({ key, count: list.length }))
      .sort((a, b) => a.key.localeCompare(b.key))
      .slice(0, 3);
  }, [byDateMap]);

  const calendarCells = useMemo(() => {
    const firstDay = new Date(viewYear, viewMonth, 1);
    const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate();
    const startOffset = (firstDay.getDay() + 6) % 7;
    const cells: Array<{ day: number | null; key: string; list: ByDateTicket[] }> = [];
    for (let i = 0; i < startOffset; i++) cells.push({ day: null, key: `pad-s-${i}`, list: [] });
    for (let d = 1; d <= daysInMonth; d++) {
      const key = `${viewYear}-${String(viewMonth + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
      cells.push({ day: d, key, list: byDateMap.get(key) || [] });
    }
    while (cells.length % 7 !== 0) cells.push({ day: null, key: `pad-e-${cells.length}`, list: [] });
    return cells;
  }, [viewYear, viewMonth, byDateMap]);

  if (!isOpen) return null;

  const shiftMonth = (delta: number) => {
    const d = new Date(viewYear, viewMonth + delta, 1);
    setViewYear(d.getFullYear());
    setViewMonth(d.getMonth());
  };

  const pickAndClose = (key: string) => {
    onApplyDateFilter({ key, includePreService });
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-[120] bg-black/50 backdrop-blur-xs flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        onClick={e => e.stopPropagation()}
        className="w-full max-w-[440px] bg-white border border-black/15 rounded-xl overflow-hidden shadow-2xl"
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-black/10 flex items-start justify-between gap-3">
          <div>
            <h2 className="text-sm font-bold text-black">{title}</h2>
            <p className="text-[11px] text-black/50 mt-0.5">{subtitle}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup"
            className="w-7 h-7 rounded-md border border-black/15 hover:border-black flex items-center justify-center text-black/60 hover:text-black transition shrink-0"
          >
            <X size={14} />
          </button>
        </div>

        {/* Body */}
        <div className="p-4 space-y-3.5 bg-[#FAFAFA]">
          {/* Pilih Bulan & Tahun */}
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => shiftMonth(-1)}
                className="w-8 h-8 rounded-lg border border-black/15 bg-white hover:border-black flex items-center justify-center text-black transition"
                aria-label="Bulan sebelumnya"
              >
                <ChevronLeft size={14} />
              </button>
              <select
                value={viewMonth}
                onChange={e => setViewMonth(Number(e.target.value))}
                className="h-8 px-2.5 rounded-lg border border-black/15 bg-white text-xs font-semibold text-black outline-none focus:border-black cursor-pointer"
              >
                {MONTH_NAMES.map((m, idx) => (
                  <option key={m} value={idx}>{m}</option>
                ))}
              </select>
              <select
                value={viewYear}
                onChange={e => setViewYear(Number(e.target.value))}
                className="h-8 px-2 rounded-lg border border-black/15 bg-white text-xs font-mono font-semibold text-black outline-none focus:border-black cursor-pointer"
              >
                {availableYears.map(y => (
                  <option key={y} value={y}>{y}</option>
                ))}
              </select>
              <button
                type="button"
                onClick={() => shiftMonth(1)}
                className="w-8 h-8 rounded-lg border border-black/15 bg-white hover:border-black flex items-center justify-center text-black transition"
                aria-label="Bulan berikutnya"
              >
                <ChevronRight size={14} />
              </button>
            </div>

            <button
              type="button"
              onClick={() => { setViewYear(today.getFullYear()); setViewMonth(today.getMonth()); }}
              className="h-8 px-2.5 rounded-lg border border-black/15 bg-white hover:border-black text-[11px] font-semibold text-black transition"
            >
              Hari Ini
            </button>
          </div>

          {/* Grid Kalender */}
          <div className="bg-white border border-black/10 rounded-lg p-3">
            <div className="grid grid-cols-7 gap-1 mb-1.5">
              {DAY_LABELS.map(d => (
                <div key={d} className="text-center text-[10px] font-semibold text-black/40 py-0.5">{d}</div>
              ))}
            </div>
            <div className="grid grid-cols-7 gap-1">
              {calendarCells.map(cell => {
                if (cell.day === null) return <div key={cell.key} className="h-11" />;
                const count = cell.list.length;
                const disabled = count === 0;
                const selected = activeSelection?.key === cell.key;
                const hasBreach = cell.list.some(t => isSLABreached(t) || isTicketWaitingHumanReply(t));

                return (
                  <button
                    key={cell.key}
                    type="button"
                    disabled={disabled}
                    onClick={() => pickAndClose(cell.key)}
                    title={disabled ? 'Semua tiket selesai / tidak ada tiket open' : `Tampilkan ${count} tiket open di Kanban`}
                    className={`h-11 rounded-md border px-1.5 py-1 flex flex-col justify-between text-left transition ${
                      disabled
                        ? 'bg-neutral-50 border-transparent text-black/20 cursor-not-allowed'
                        : selected
                        ? 'bg-black text-white border-black cursor-pointer'
                        : 'bg-white border-black/15 text-black hover:border-black cursor-pointer'
                    }`}
                  >
                    <div className="flex items-center justify-between w-full">
                      <span className="text-[11px] font-semibold tabular-nums leading-none">{cell.day}</span>
                      {!disabled && hasBreach && (
                        <span className={`w-1.5 h-1.5 rounded-full ${selected ? 'bg-rose-400' : 'bg-rose-500'}`} />
                      )}
                    </div>
                    {!disabled && (
                      <span className={`text-[10px] font-mono font-bold tabular-nums self-end leading-none ${
                        selected ? 'text-white/80' : 'text-black/65'
                      }`}>
                        {count}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Toggle Konsultasi + Aksi Cepat Bulan */}
          <div className="flex items-center justify-between gap-2 flex-wrap text-xs">
            {preServiceCount > 0 ? (
              <label className="inline-flex items-center gap-1.5 font-medium text-black/70 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={includePreService}
                  onChange={e => setIncludePreService(e.target.checked)}
                  className="w-3.5 h-3.5 accent-black"
                />
                <span>Termasuk Konsultasi ({preServiceCount})</span>
              </label>
            ) : <span />}

            <button
              type="button"
              disabled={monthOpenCount === 0}
              onClick={() => pickAndClose(monthPrefix)}
              className="px-2.5 py-1 rounded-md border border-black/15 bg-white hover:border-black text-[11px] font-semibold text-black disabled:opacity-35 disabled:cursor-not-allowed transition"
            >
              Tampilkan sebulan penuh ({monthOpenCount})
            </button>
          </div>

          {/* Shortcut Tanggal Terlama */}
          {oldestOpenDates.length > 0 && (
            <div className="pt-2 border-t border-black/10 flex items-center justify-between gap-2 flex-wrap">
              <span className="text-[10px] font-semibold uppercase tracking-wider text-black/45">
                Terlama:
              </span>
              <div className="flex flex-wrap gap-1.5">
                {oldestOpenDates.map(item => (
                  <button
                    key={item.key}
                    type="button"
                    onClick={() => pickAndClose(item.key)}
                    className={`px-2 py-0.5 rounded-sm border text-[10px] font-mono font-semibold transition ${
                      activeSelection?.key === item.key
                        ? 'bg-black text-white border-black'
                        : 'bg-white border-black/15 text-black/70 hover:border-black'
                    }`}
                  >
                    {formatDateFilterLabel(item.key)} ({item.count})
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Footer Reset bila filter tanggal aktif */}
        {activeSelection && (
          <div className="px-4 py-3 bg-white border-t border-black/10 flex items-center justify-between">
            <span className="text-xs text-black/60">
              Aktif: <strong className="text-black">{formatDateFilterLabel(activeSelection.key)}</strong>
            </span>
            <button
              type="button"
              onClick={() => { onApplyDateFilter(null); onClose(); }}
              className="text-xs font-semibold text-rose-600 hover:underline"
            >
              Hapus Filter Tanggal
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
