"use client";

import React, { useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, X } from 'lucide-react';
import { isSLABreached } from '@/lib/slaCheck';
import { isTicketWaitingHumanReply } from '@/lib/ticketReplyPriority';
import { ticketTimestampMs } from '@/lib/serviceDeskHelpers';

export type DateFieldMode = 'createdAt' | 'updatedAt' | 'completedAt' | 'scheduledShipDate';

export interface DateFilterSelection {
  key: string; // 'YYYY-MM-DD' | 'YYYY-MM' | 'YYYY-MM-DD..YYYY-MM-DD'
  includePreService: boolean;
  dateField?: DateFieldMode;
}

export const DATE_FIELD_OPTIONS: Array<{ id: DateFieldMode; label: string; shortLabel: string }> = [
  { id: 'createdAt', label: 'Tgl Masuk', shortLabel: 'Masuk' },
  { id: 'updatedAt', label: 'Update Terakhir', shortLabel: 'Update' },
  { id: 'completedAt', label: 'Selesai Teknisi', shortLabel: 'Selesai' },
  { id: 'scheduledShipDate', label: 'Jadwal Kirim', shortLabel: 'Jadwal' },
];

type ByDateTicket = Record<string, unknown> & {
  id?: string;
  status?: string;
  mergedIntoTicketId?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
  completedAt?: unknown;
  scheduledShipDate?: string;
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

export function getTicketDateKeyByMode(t: Record<string, unknown>, mode: DateFieldMode = 'createdAt'): string {
  if (!t) return '';
  if (mode === 'scheduledShipDate') {
    const raw = String(t.scheduledShipDate || '').trim();
    return /^\d{4}-\d{2}-\d{2}$/.test(raw) ? raw : '';
  }
  const raw =
    mode === 'completedAt'
      ? t.completedAt
      : mode === 'updatedAt'
      ? (t.updatedAt || t.createdAt)
      : (t.createdAt || t.updatedAt);
  return toLocalDateKey(ticketTimestampMs(raw));
}

export function matchesDateFilterSelection(t: Record<string, unknown>, filter: DateFilterSelection | null): boolean {
  if (!filter) return true;
  if (!filter.includePreService && PRE_PHYSICAL_STATUSES.has(String(t.status || ''))) return false;
  const dayKey = getTicketDateKeyByMode(t, filter.dateField || 'createdAt');
  if (!dayKey) return false;
  if (filter.key.includes('..')) {
    const [startKey, endKey] = filter.key.split('..');
    return !!startKey && !!endKey && dayKey >= startKey && dayKey <= endKey;
  }
  return filter.key.length === 7 ? dayKey.startsWith(`${filter.key}-`) : dayKey === filter.key;
}

export function formatDateFilterLabel(key: string, dateField?: DateFieldMode): string {
  if (!key) return '';
  let baseLabel = '';
  if (key.includes('..')) {
    const [a, b] = key.split('..');
    const fmtShort = (s: string) => {
      const [y, m, d] = s.split('-').map(Number);
      return new Date(y, (m || 1) - 1, d || 1).toLocaleDateString('id-ID', { day: 'numeric', month: 'short' });
    };
    baseLabel = a === b ? formatDateFilterLabel(a) : `${fmtShort(a)} – ${fmtShort(b)}`;
  } else {
    const parts = key.split('-').map(Number);
    if (parts.length === 2) {
      const [y, m] = parts;
      baseLabel = `${MONTH_NAMES[(m || 1) - 1]} ${y}`;
    } else {
      const [y, m, d] = parts;
      baseLabel = new Date(y, (m || 1) - 1, d || 1).toLocaleDateString('id-ID', {
        day: 'numeric', month: 'short', year: 'numeric',
      });
    }
  }
  if (dateField && dateField !== 'createdAt') {
    const opt = DATE_FIELD_OPTIONS.find(o => o.id === dateField);
    if (opt) return `${opt.shortLabel}: ${baseLabel}`;
  }
  return baseLabel;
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
  const [dateField, setDateField] = useState<DateFieldMode>(() => activeSelection?.dateField ?? 'createdAt');
  const [rangeMode, setRangeMode] = useState(() => Boolean(activeSelection?.key?.includes('..')));
  const [rangeStart, setRangeStart] = useState<string>(() =>
    activeSelection?.key?.includes('..') ? activeSelection.key.split('..')[0] : ''
  );
  const [rangeEnd, setRangeEnd] = useState<string>(() =>
    activeSelection?.key?.includes('..') ? activeSelection.key.split('..')[1] : ''
  );

  const [viewYear, setViewYear] = useState(() => {
    if (activeSelection?.key) {
      const firstPart = activeSelection.key.split('..')[0];
      const y = Number(firstPart.split('-')[0]);
      if (y) return y;
    }
    return today.getFullYear();
  });
  const [viewMonth, setViewMonth] = useState(() => {
    if (activeSelection?.key) {
      const firstPart = activeSelection.key.split('..')[0];
      const m = Number(firstPart.split('-')[1]);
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
      const k = getTicketDateKeyByMode(t, dateField);
      if (k) years.add(Number(k.slice(0, 4)));
    }
    return {
      openTickets: filtered,
      preServiceCount: preCnt,
      availableYears: Array.from(years).sort((a, b) => b - a),
    };
  }, [tickets, includePreService, dateField, today]);

  const byDateMap = useMemo(() => {
    const map = new Map<string, ByDateTicket[]>();
    for (const t of openTickets) {
      const key = getTicketDateKeyByMode(t, dateField);
      if (!key) continue;
      const arr = map.get(key) || [];
      arr.push(t);
      map.set(key, arr);
    }
    return map;
  }, [openTickets, dateField]);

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

  const applySelection = (key: string) => {
    onApplyDateFilter({ key, includePreService, dateField });
    onClose();
  };

  const handleCellClick = (cellKey: string) => {
    if (!rangeMode) {
      applySelection(cellKey);
      return;
    }
    if (!rangeStart || (rangeStart && rangeEnd)) {
      setRangeStart(cellKey);
      setRangeEnd('');
      return;
    }
    const [a, b] = cellKey >= rangeStart ? [rangeStart, cellKey] : [cellKey, rangeStart];
    setRangeStart(a);
    setRangeEnd(b);
  };

  const applyQuickDays = (daysBack: number) => {
    const end = new Date(today.getFullYear(), today.getMonth(), today.getDate());
    const start = new Date(end);
    start.setDate(start.getDate() - Math.max(0, daysBack - 1));
    const endKey = toLocalDateKey(end.getTime());
    const startKey = toLocalDateKey(start.getTime());
    applySelection(daysBack <= 1 ? endKey : `${startKey}..${endKey}`);
  };

  const applyYesterday = () => {
    const y = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1);
    applySelection(toLocalDateKey(y.getTime()));
  };

  const isKeyInActiveRange = (cellKey: string) => {
    if (rangeMode && rangeStart && rangeEnd) return cellKey >= rangeStart && cellKey <= rangeEnd;
    if (rangeMode && rangeStart) return cellKey === rangeStart;
    if (!activeSelection?.key) return false;
    if (activeSelection.key.includes('..')) {
      const [a, b] = activeSelection.key.split('..');
      return cellKey >= a && cellKey <= b;
    }
    return activeSelection.key === cellKey;
  };

  const rangeTicketCount = (() => {
    if (!rangeMode || !rangeStart) return 0;
    const s = rangeStart;
    const e = rangeEnd || rangeStart;
    let total = 0;
    byDateMap.forEach((list, k) => {
      if (k >= s && k <= e) total += list.length;
    });
    return total;
  })();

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
        <div className="p-4 space-y-3 bg-[#FAFAFA]">
          {/* Dasar Tanggal */}
          <div>
            <p className="text-[10px] font-semibold uppercase tracking-wider text-black/45 mb-1.5">Dasar Tanggal</p>
            <div className="grid grid-cols-4 gap-1 bg-white border border-black/10 p-1 rounded-lg">
              {DATE_FIELD_OPTIONS.map(opt => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setDateField(opt.id)}
                  className={`h-7 rounded-md text-[11px] font-semibold transition truncate px-1 ${
                    dateField === opt.id
                      ? 'bg-black text-white'
                      : 'text-black/60 hover:text-black hover:bg-neutral-100'
                  }`}
                >
                  {opt.shortLabel}
                </button>
              ))}
            </div>
          </div>

          {/* Preset Cepat */}
          <div className="flex items-center gap-1.5 flex-wrap">
            <button
              type="button"
              onClick={() => applyQuickDays(1)}
              className="h-7 px-2.5 rounded-md border border-black/15 bg-white hover:border-black text-[11px] font-semibold text-black transition"
            >
              Hari Ini
            </button>
            <button
              type="button"
              onClick={applyYesterday}
              className="h-7 px-2.5 rounded-md border border-black/15 bg-white hover:border-black text-[11px] font-semibold text-black transition"
            >
              Kemarin
            </button>
            <button
              type="button"
              onClick={() => applyQuickDays(7)}
              className="h-7 px-2.5 rounded-md border border-black/15 bg-white hover:border-black text-[11px] font-semibold text-black transition"
            >
              7 Hari Terakhir
            </button>
            <button
              type="button"
              onClick={() => applyQuickDays(30)}
              className="h-7 px-2.5 rounded-md border border-black/15 bg-white hover:border-black text-[11px] font-semibold text-black transition"
            >
              30 Hari
            </button>
            <button
              type="button"
              onClick={() => {
                setRangeMode(v => !v);
                setRangeStart('');
                setRangeEnd('');
              }}
              className={`ml-auto h-7 px-2.5 rounded-md border text-[11px] font-semibold transition ${
                rangeMode
                  ? 'bg-black text-white border-black'
                  : 'bg-white text-black/70 border-black/15 hover:border-black'
              }`}
            >
              {rangeMode ? '✓ Mode Rentang' : 'Pilih Rentang'}
            </button>
          </div>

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
              Bulan Ini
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
                const disabled = !rangeMode && count === 0;
                const selected = isKeyInActiveRange(cell.key);
                const hasBreach = cell.list.some(t => isSLABreached(t) || isTicketWaitingHumanReply(t));

                return (
                  <button
                    key={cell.key}
                    type="button"
                    disabled={disabled}
                    onClick={() => handleCellClick(cell.key)}
                    title={rangeMode ? `Pilih ${cell.key}` : disabled ? 'Tidak ada tiket open' : `Tampilkan ${count} tiket open di Kanban`}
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
                      {count > 0 && hasBreach && (
                        <span className={`w-1.5 h-1.5 rounded-full ${selected ? 'bg-rose-400' : 'bg-rose-500'}`} />
                      )}
                    </div>
                    {count > 0 && (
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

          {rangeMode && (
            <div className="bg-white border border-black/15 rounded-lg px-3 py-2 flex items-center justify-between gap-2">
              <span className="text-[11px] text-black/70">
                {rangeStart ? (
                  <>
                    Rentang: <strong className="text-black">{formatDateFilterLabel(rangeEnd ? `${rangeStart}..${rangeEnd}` : rangeStart)}</strong> ({rangeTicketCount} tiket)
                  </>
                ) : (
                  'Klik tanggal awal lalu tanggal akhir'
                )}
              </span>
              <button
                type="button"
                disabled={!rangeStart}
                onClick={() => applySelection(rangeEnd ? `${rangeStart}..${rangeEnd}` : rangeStart)}
                className="h-7 px-3 rounded-md bg-black text-white text-[11px] font-semibold disabled:opacity-35"
              >
                Terapkan
              </button>
            </div>
          )}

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
              onClick={() => applySelection(monthPrefix)}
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
                    onClick={() => applySelection(item.key)}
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
              Aktif: <strong className="text-black">{formatDateFilterLabel(activeSelection.key, activeSelection.dateField)}</strong>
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
