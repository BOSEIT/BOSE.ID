"use client";

import React, { useMemo, useState } from 'react';
import {
  AlertTriangle, Calendar, ChevronLeft, ChevronRight, Clock, MessageSquare, Wrench, X, Package, UserCheck, DollarSign, ArrowRight,
} from 'lucide-react';
import { getTicketAgeDays, isSLABreached, SLA_DONE_STATUSES } from '@/lib/slaCheck';
import { isTicketWaitingHumanReply } from '@/lib/ticketReplyPriority';
import { getShortStatusLabel, ticketTimestampMs } from '@/lib/serviceDeskHelpers';
import { isTicketPendingPart } from '@/lib/serviceSummaryMetrics';

interface TicketByDateModalProps {
  isOpen: boolean;
  onClose: () => void;
  tickets: any[];
  getStoreName: (code: string) => string;
  onSelectTicket: (ticket: any) => void;
  onOpenChat: (ticket: any) => void;
}

type DateBasis = 'createdAt' | 'updatedAt';

const MONTH_NAMES = [
  'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
  'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember',
];
const DAY_LABELS = ['Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab', 'Min'];

function toLocalDateKey(ms: number): string {
  if (!ms) return '';
  const d = new Date(ms);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function formatDateKeyLabel(key: string): string {
  if (!key) return '-';
  const [y, m, d] = key.split('-').map(Number);
  const dt = new Date(y, (m || 1) - 1, d || 1);
  return dt.toLocaleDateString('id-ID', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
}

function formatAgeDuration(ms: number, nowMs: number): string {
  if (!ms) return '-';
  const hrs = Math.max(0, Math.floor((nowMs - ms) / 3_600_000));
  if (hrs < 24) return `${hrs} jam`;
  const days = Math.floor(hrs / 24);
  const rem = hrs % 24;
  return rem > 0 ? `${days}h ${rem}j` : `${days} hari`;
}

export interface BottleneckDiagnosis {
  pic: 'After Sales' | 'Teknisi' | 'Gudang' | 'Customer' | 'Front Desk';
  reason: string;
  severity: 'critical' | 'warn' | 'normal';
  stuckDuration: string;
}

export function diagnoseOpenTicket(ticket: any, nowMs: number, getStoreName: (code: string) => string): BottleneckDiagnosis {
  const status = String(ticket.status || '');
  const ageDays = getTicketAgeDays(ticket);
  const breached = isSLABreached(ticket);
  const stageSince =
    ticketTimestampMs(ticket.techQueuedAt) ||
    ticketTimestampMs(ticket.waitingApprovalStartedAt) ||
    ticketTimestampMs(ticket.updatedAt) ||
    ticketTimestampMs(ticket.createdAt);
  const stuckDuration = formatAgeDuration(stageSince, nowMs);

  // 1. Chat customer belum dijawab staf
  if (isTicketWaitingHumanReply(ticket)) {
    const chatSince = ticketTimestampMs(ticket.humanRequestedAt) || ticketTimestampMs(ticket.lastCustomerMessageAt) || ticketTimestampMs(ticket.updatedAt);
    const chatAge = formatAgeDuration(chatSince, nowMs);
    return {
      pic: 'After Sales',
      reason: ticket.humanRequested
        ? `Customer meminta balasan staf manusia (menunggu ${chatAge}).`
        : `Chat terakhir dari customer belum dibalas (${chatAge}).`,
      severity: ageDays >= 2 || breached ? 'critical' : 'warn',
      stuckDuration: chatAge,
    };
  }

  // 2. Part kosong / menunggu approval gudang / menunggu sparepart
  if (isTicketPendingPart(ticket)) {
    const pStatus = ticket.partApproval?.status;
    if (pStatus === 'OUT_OF_STOCK') {
      return {
        pic: 'Gudang',
        reason: `Stok sparepart dinyatakan KOSONG oleh gudang — perlu restock/PO (${stuckDuration}).`,
        severity: 'critical',
        stuckDuration,
      };
    }
    return {
      pic: 'Gudang',
      reason: ticket.partApprovalPending
        ? `Menunggu persetujuan & pengiriman sparepart dari Gudang (${stuckDuration}).`
        : `Sedang menunggu ketersediaan sparepart (${stuckDuration}).`,
      severity: breached || ageDays >= 5 ? 'critical' : 'warn',
      stuckDuration,
    };
  }

  // 3. Cancel Perbaikan (harus copot part)
  if (status === 'Cancel Perbaikan') {
    return {
      pic: 'Teknisi',
      reason: `Customer membatalkan biaya — teknisi perlu melepas sparepart terpasang lalu konfirmasi (${stuckDuration}).`,
      severity: 'critical',
      stuckDuration,
    };
  }

  // 4. Penawaran biaya ditolak / Waiting Pricing / Void
  if (ticket.costStatus === 'Offer Rejected' || ticket.costStatus === 'Rejected' || status === 'Waiting Cancel') {
    return {
      pic: 'After Sales',
      reason: `Penawaran biaya ditolak customer — perlu negosiasi ulang atau proses pembatalan (${stuckDuration}).`,
      severity: 'critical',
      stuckDuration,
    };
  }

  if (status === 'Waiting Pricing' || status === 'Void' || (status === 'Completed' && ticket.voidCheck)) {
    return {
      pic: 'After Sales',
      reason: status === 'Void'
        ? `Unit divonis Void / tidak dapat diperbaiki — menunggu tindak lanjut CS ke customer (${stuckDuration}).`
        : `Teknisi selesai diagnosa — After Sales belum menetapkan/mengirim rincian biaya (${stuckDuration}).`,
      severity: ageDays >= 2 || breached ? 'critical' : 'warn',
      stuckDuration,
    };
  }

  // 5. Menunggu ACC biaya oleh customer
  if (status === 'Waiting Approval' || ticket.costStatus === 'Awaiting Approval') {
    const waitSince = ticketTimestampMs(ticket.waitingApprovalStartedAt) || ticketTimestampMs(ticket.updatedAt);
    const waitText = formatAgeDuration(waitSince, nowMs);
    return {
      pic: 'Customer',
      reason: `Menunggu customer menyetujui/menolak estimasi biaya${ticket.totalCost ? ` Rp ${Number(ticket.totalCost).toLocaleString('id-ID')}` : ''} (${waitText}).`,
      severity: ageDays >= 7 ? 'warn' : 'normal',
      stuckDuration: waitText,
    };
  }

  // 6. Antrean teknisi & pengerjaan
  if (status === 'In Queue' && !ticket.agentEmail) {
    return {
      pic: 'Teknisi',
      reason: `Unit sudah di antrean masuk selama ${stuckDuration}, belum diambil oleh teknisi mana pun.`,
      severity: breached || ageDays >= 2 ? 'critical' : 'warn',
      stuckDuration,
    };
  }

  if (['In Queue', 'On Check', 'In Repair', 'Approved - Ready to Repair'].includes(status)) {
    const tech = ticket.agentName || (ticket.agentEmail ? ticket.agentEmail.split('@')[0] : 'Teknisi');
    return {
      pic: 'Teknisi',
      reason: `Sedang dipegang ${tech} (${getShortStatusLabel(ticket)}) selama ${stuckDuration}.`,
      severity: breached ? 'critical' : ageDays >= 3 ? 'warn' : 'normal',
      stuckDuration,
    };
  }

  // 7. Serah terima / Selesai service / Delivery
  if (['Completed', 'Ready to Pickup', 'Ready to Ship', 'Shipped to Store', 'Arrived at Store', 'Shipped to Customer', 'Cancelled - Pending Payment'].includes(status)) {
    const loc = ticket.location ? ` (${getStoreName(ticket.location)})` : '';
    return {
      pic: 'Front Desk',
      reason: `Unit berada di tahap ${getShortStatusLabel(ticket)}${loc} — belum ditutup/diserahkan sepenuhnya (${stuckDuration}).`,
      severity: ageDays >= 7 ? 'warn' : 'normal',
      stuckDuration,
    };
  }

  // 8. Menunggu unit / Transit cabang / Konsultasi
  if (status === 'In Transit to Center') {
    return {
      pic: 'Front Desk',
      reason: `Unit dalam transit kiriman cabang ke Service Center pusat (${stuckDuration}) — cek penerimaan paket cabang.`,
      severity: ageDays >= 3 ? 'critical' : 'warn',
      stuckDuration,
    };
  }

  if (status === 'Awaiting Device') {
    return {
      pic: 'Customer',
      reason: `Customer konfirmasi kirim, paket belum diterima di PIK (${stuckDuration}).`,
      severity: ageDays >= 7 ? 'warn' : 'normal',
      stuckDuration,
    };
  }

  return {
    pic: 'Customer',
    reason: `Masih di tahap Konsultasi awal tanpa unit fisik masuk (${stuckDuration}).`,
    severity: ageDays >= 14 ? 'warn' : 'normal',
    stuckDuration,
  };
}

export default function TicketByDateModal({
  isOpen,
  onClose,
  tickets,
  getStoreName,
  onSelectTicket,
  onOpenChat,
}: TicketByDateModalProps) {
  const [basis, setBasis] = useState<DateBasis>('createdAt');
  const [nowMs] = useState(() => Date.now());
  const today = useMemo(() => new Date(nowMs), [nowMs]);
  const [viewYear, setViewYear] = useState(today.getFullYear());
  const [viewMonth, setViewMonth] = useState(today.getMonth()); // 0-11
  const [selectedDateKey, setSelectedDateKey] = useState<string>('');

  // Hanya tiket OPEN (belum Closed/Cancelled/merged)
  const openTickets = useMemo(() => {
    return tickets.filter(t => !t.mergedIntoTicketId && !['Closed', 'Cancelled'].includes(t.status));
  }, [tickets]);

  // Kelompokkan tiket open berdasarkan tanggal
  const byDateMap = useMemo(() => {
    const map = new Map<string, any[]>();
    for (const t of openTickets) {
      const ms = ticketTimestampMs(t[basis] || t.createdAt);
      const key = toLocalDateKey(ms);
      if (!key) continue;
      const arr = map.get(key) || [];
      arr.push(t);
      map.set(key, arr);
    }
    // Sort tiap tanggal: SLA breach / kritis di atas, lalu paling tua
    map.forEach((arr, key) => {
      arr.sort((a, b) => {
        const aBreach = isSLABreached(a) ? 1 : 0;
        const bBreach = isSLABreached(b) ? 1 : 0;
        if (bBreach !== aBreach) return bBreach - aBreach;
        return ticketTimestampMs(a.createdAt) - ticketTimestampMs(b.createdAt);
      });
      map.set(key, arr);
    });
    return map;
  }, [openTickets, basis]);

  // Tanggal paling lama yang masih punya tiket open (untuk lompat cepat)
  const oldestOpenDates = useMemo(() => {
    return Array.from(byDateMap.entries())
      .map(([key, list]) => ({
        key,
        count: list.length,
        hasCritical: list.some(t => isSLABreached(t) || isTicketWaitingHumanReply(t) || t.status === 'Cancel Perbaikan'),
      }))
      .sort((a, b) => a.key.localeCompare(b.key))
      .slice(0, 5);
  }, [byDateMap]);

  // Tanggal yang valid terpilih di bulan aktif atau default tanggal terbaru di bulan itu
  const effectiveSelectedKey = useMemo(() => {
    if (selectedDateKey && byDateMap.has(selectedDateKey)) return selectedDateKey;
    const prefix = `${viewYear}-${String(viewMonth + 1).padStart(2, '0')}-`;
    const inMonth = Array.from(byDateMap.keys()).filter(k => k.startsWith(prefix)).sort();
    if (inMonth.length > 0) return inMonth[0];
    return oldestOpenDates[0]?.key || '';
  }, [selectedDateKey, byDateMap, viewYear, viewMonth, oldestOpenDates]);

  const monthPrefix = `${viewYear}-${String(viewMonth + 1).padStart(2, '0')}-`;
  const monthOpenStats = useMemo(() => {
    let dayCount = 0;
    let ticketCount = 0;
    let breachCount = 0;
    byDateMap.forEach((list, k) => {
      if (k.startsWith(monthPrefix)) {
        dayCount++;
        ticketCount += list.length;
        breachCount += list.filter(t => isSLABreached(t) && !SLA_DONE_STATUSES.includes(t.status)).length;
      }
    });
    return { dayCount, ticketCount, breachCount };
  }, [byDateMap, monthPrefix]);

  // Bangun grid kalender (Senin - Minggu)
  const calendarCells = useMemo(() => {
    const firstDay = new Date(viewYear, viewMonth, 1);
    const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate();
    // JS getDay(): 0=Min, 1=Sen ... 6=Sab -> konversi ke 0=Sen ... 6=Min
    const startOffset = (firstDay.getDay() + 6) % 7;
    const cells: Array<{ day: number | null; key: string; list: any[] }> = [];
    for (let i = 0; i < startOffset; i++) cells.push({ day: null, key: `pad-start-${i}`, list: [] });
    for (let d = 1; d <= daysInMonth; d++) {
      const key = `${viewYear}-${String(viewMonth + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
      cells.push({ day: d, key, list: byDateMap.get(key) || [] });
    }
    while (cells.length % 7 !== 0) {
      cells.push({ day: null, key: `pad-end-${cells.length}`, list: [] });
    }
    return cells;
  }, [viewYear, viewMonth, byDateMap]);

  const selectedTickets = useMemo(() => byDateMap.get(effectiveSelectedKey) || [], [byDateMap, effectiveSelectedKey]);

  const selectedDiagnoses = useMemo(() => {
    const picCounts: Record<string, number> = {};
    const items = selectedTickets.map(t => {
      const diag = diagnoseOpenTicket(t, nowMs, getStoreName);
      picCounts[diag.pic] = (picCounts[diag.pic] || 0) + 1;
      return { ticket: t, diag };
    });
    return { items, picCounts };
  }, [selectedTickets, nowMs, getStoreName]);

  if (!isOpen) return null;

  const shiftMonth = (delta: number) => {
    const d = new Date(viewYear, viewMonth + delta, 1);
    setViewYear(d.getFullYear());
    setViewMonth(d.getMonth());
  };

  const jumpToDate = (key: string) => {
    const [y, m] = key.split('-').map(Number);
    if (y && m) {
      setViewYear(y);
      setViewMonth(m - 1);
    }
    setSelectedDateKey(key);
  };

  const picIcon = (pic: BottleneckDiagnosis['pic']) => {
    if (pic === 'Teknisi') return <Wrench size={11} />;
    if (pic === 'Gudang') return <Package size={11} />;
    if (pic === 'After Sales') return <MessageSquare size={11} />;
    if (pic === 'Customer') return <DollarSign size={11} />;
    return <UserCheck size={11} />;
  };

  return (
    <div
      className="fixed inset-0 z-[120] bg-black/55 backdrop-blur-xs flex items-center justify-center p-3 md:p-6"
      onClick={onClose}
    >
      <div
        onClick={e => e.stopPropagation()}
        className="w-full max-w-5xl max-h-[90vh] bg-white border border-black/15 rounded-xl overflow-hidden flex flex-col shadow-2xl"
      >
        {/* TOP HEADER */}
        <div className="px-5 py-4 border-b border-black/10 flex flex-wrap items-center justify-between gap-3 bg-white shrink-0">
          <div>
            <p className="text-[10px] font-semibold uppercase tracking-[0.2em] text-black/45">
              Open Ticket Inspector · By Date
            </p>
            <h2 className="text-lg font-bold tracking-tight text-black">
              Kalender Tiket Open &amp; Diagnosa Kendala
            </h2>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            {/* Basis Tanggal */}
            <div className="inline-flex border border-black/15 rounded-lg p-0.5 bg-neutral-50 text-[11px] font-semibold">
              <button
                type="button"
                onClick={() => setBasis('createdAt')}
                className={`px-2.5 py-1 rounded-md transition ${basis === 'createdAt' ? 'bg-black text-white' : 'text-black/60 hover:text-black'}`}
              >
                Tgl Masuk
              </button>
              <button
                type="button"
                onClick={() => setBasis('updatedAt')}
                className={`px-2.5 py-1 rounded-md transition ${basis === 'updatedAt' ? 'bg-black text-white' : 'text-black/60 hover:text-black'}`}
              >
                Update Terakhir
              </button>
            </div>

            <button
              type="button"
              onClick={onClose}
              aria-label="Tutup kalender"
              className="w-8 h-8 rounded-lg border border-black/15 hover:border-black flex items-center justify-center text-black/60 hover:text-black transition"
            >
              <X size={16} />
            </button>
          </div>
        </div>

        {/* BODY SPLIT PANE */}
        <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-12 overflow-hidden">
          {/* LEFT: KALENDER */}
          <div className="lg:col-span-6 p-5 border-b lg:border-b-0 lg:border-r border-black/10 flex flex-col gap-4 overflow-y-auto custom-scrollbar bg-[#FAFAFA]">
            {/* Kontrol Bulan + Summary Strip */}
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => shiftMonth(-1)}
                  className="w-8 h-8 rounded-lg border border-black/15 bg-white hover:border-black flex items-center justify-center text-black transition"
                  aria-label="Bulan sebelumnya"
                >
                  <ChevronLeft size={15} />
                </button>
                <div className="min-w-[140px] text-center text-sm font-bold text-black">
                  {MONTH_NAMES[viewMonth]} {viewYear}
                </div>
                <button
                  type="button"
                  onClick={() => shiftMonth(1)}
                  className="w-8 h-8 rounded-lg border border-black/15 bg-white hover:border-black flex items-center justify-center text-black transition"
                  aria-label="Bulan berikutnya"
                >
                  <ChevronRight size={15} />
                </button>
              </div>

              <button
                type="button"
                onClick={() => { setViewYear(today.getFullYear()); setViewMonth(today.getMonth()); }}
                className="h-8 px-3 rounded-lg border border-black/15 bg-white hover:border-black text-xs font-semibold text-black transition"
              >
                Bulan Ini
              </button>
            </div>

            {/* Ringkasan Bulan */}
            <div className="grid grid-cols-3 bg-white border border-black/10 rounded-lg divide-x divide-black/10 text-center">
              <div className="py-2 px-2">
                <p className="text-[10px] font-semibold uppercase tracking-wider text-black/45">Tgl Aktif</p>
                <p className="text-sm font-bold text-black tabular-nums">{monthOpenStats.dayCount} hari</p>
              </div>
              <div className="py-2 px-2">
                <p className="text-[10px] font-semibold uppercase tracking-wider text-black/45">Open Bulan Ini</p>
                <p className="text-sm font-bold text-black tabular-nums">{monthOpenStats.ticketCount} tiket</p>
              </div>
              <div className="py-2 px-2">
                <p className="text-[10px] font-semibold uppercase tracking-wider text-black/45">SLA Breach</p>
                <p className={`text-sm font-bold tabular-nums ${monthOpenStats.breachCount > 0 ? 'text-rose-600' : 'text-black'}`}>
                  {monthOpenStats.breachCount} tiket
                </p>
              </div>
            </div>

            {/* Grid Hari */}
            <div className="bg-white border border-black/10 rounded-xl p-3">
              <div className="grid grid-cols-7 gap-1.5 mb-2">
                {DAY_LABELS.map(d => (
                  <div key={d} className="text-center text-[10px] font-semibold uppercase tracking-wider text-black/40 py-1">
                    {d}
                  </div>
                ))}
              </div>
              <div className="grid grid-cols-7 gap-1.5">
                {calendarCells.map(cell => {
                  if (cell.day === null) {
                    return <div key={cell.key} className="h-14" />;
                  }
                  const openCount = cell.list.length;
                  const isDisabled = openCount === 0;
                  const isSelected = effectiveSelectedKey === cell.key;
                  const hasCritical = cell.list.some(t => isSLABreached(t) || isTicketWaitingHumanReply(t) || t.status === 'Cancel Perbaikan');
                  const hasWarn = !hasCritical && cell.list.some(t => getTicketAgeDays(t) >= 3 || isTicketPendingPart(t));
                  const isToday = toLocalDateKey(nowMs) === cell.key;

                  return (
                    <button
                      key={cell.key}
                      type="button"
                      disabled={isDisabled}
                      onClick={() => setSelectedDateKey(cell.key)}
                      title={isDisabled ? 'Semua tiket selesai / tidak ada tiket open' : `${openCount} tiket masih open`}
                      className={`h-14 rounded-lg border p-1.5 flex flex-col justify-between text-left transition ${
                        isDisabled
                          ? 'bg-neutral-50 border-black/5 text-black/25 cursor-not-allowed'
                          : isSelected
                          ? 'bg-black text-white border-black shadow-xs cursor-pointer'
                          : 'bg-white border-black/15 text-black hover:border-black cursor-pointer'
                      }`}
                    >
                      <div className="flex items-center justify-between w-full">
                        <span className={`text-xs font-semibold tabular-nums ${isToday && !isSelected ? 'underline underline-offset-2' : ''}`}>
                          {cell.day}
                        </span>
                        {!isDisabled && (
                          <span
                            className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                              hasCritical ? 'bg-rose-500' : hasWarn ? 'bg-amber-500' : isSelected ? 'bg-white' : 'bg-black'
                            }`}
                          />
                        )}
                      </div>
                      {!isDisabled ? (
                        <div className="flex items-end justify-end w-full">
                          <span className={`text-[10px] font-mono font-bold px-1.5 py-0.5 rounded-sm tabular-nums ${
                            isSelected ? 'bg-white/20 text-white' : hasCritical ? 'bg-rose-50 text-rose-700' : 'bg-neutral-100 text-black'
                          }`}>
                            {openCount}
                          </span>
                        </div>
                      ) : (
                        <span className="text-[9px] text-black/20 text-right w-full">—</span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Legenda & Lompat Tanggal Terlama */}
            <div className="space-y-2">
              <div className="flex items-center justify-between text-[11px] text-black/50 flex-wrap gap-2">
                <span className="inline-flex items-center gap-1.5"><span className="w-2 h-2 rounded-full bg-rose-500" /> SLA / Chat / Kritis</span>
                <span className="inline-flex items-center gap-1.5"><span className="w-2 h-2 rounded-full bg-amber-500" /> &gt;3 hr / Tunggu Part</span>
                <span className="inline-flex items-center gap-1.5 text-black/35">Tanggal redup = selesai / kosong</span>
              </div>

              {oldestOpenDates.length > 0 && (
                <div className="pt-2 border-t border-black/10">
                  <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-black/45 mb-2">
                    Tanggal Paling Lama Masih Open (Lintas Bulan)
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    {oldestOpenDates.map(item => (
                      <button
                        key={item.key}
                        type="button"
                        onClick={() => jumpToDate(item.key)}
                        className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border text-[11px] font-mono font-semibold transition ${
                          effectiveSelectedKey === item.key
                            ? 'bg-black text-white border-black'
                            : 'bg-white border-black/15 text-black hover:border-black'
                        }`}
                      >
                        {item.hasCritical && <span className={`w-1.5 h-1.5 rounded-full ${effectiveSelectedKey === item.key ? 'bg-rose-400' : 'bg-rose-500'}`} />}
                        <span>{item.key}</span>
                        <span className="opacity-65">({item.count})</span>
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* RIGHT: DIAGNOSA BOTTLENECK TANGGAL TERPILIH */}
          <div className="lg:col-span-6 p-5 flex flex-col min-h-0 overflow-hidden bg-white">
            {!effectiveSelectedKey || selectedTickets.length === 0 ? (
              <div className="flex-1 flex flex-col items-center justify-center text-center py-12">
                <Calendar size={28} className="text-black/20 mb-2" />
                <p className="text-sm font-semibold text-black">Tidak ada tiket open</p>
                <p className="text-xs text-black/50 mt-1">Pilih tanggal yang aktif di kalender untuk melihat kendala tiket.</p>
              </div>
            ) : (
              <>
                <div className="pb-3.5 border-b border-black/10 space-y-2 shrink-0">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-sm font-bold text-black">{formatDateKeyLabel(effectiveSelectedKey)}</h3>
                    <span className="font-mono text-xs font-bold px-2 py-0.5 rounded-sm bg-black text-white tabular-nums">
                      {selectedTickets.length} Open
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {Object.entries(selectedDiagnoses.picCounts).map(([pic, cnt]) => (
                      <span
                        key={pic}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-sm border border-black/10 bg-neutral-50 text-[11px] font-medium text-black/75"
                      >
                        {picIcon(pic as BottleneckDiagnosis['pic'])}
                        <span>{pic}: <strong className="text-black">{cnt}</strong></span>
                      </span>
                    ))}
                  </div>
                </div>

                <div className="flex-1 overflow-y-auto custom-scrollbar divide-y divide-black/10 -mx-5 px-5">
                  {selectedDiagnoses.items.map(({ ticket, diag }) => {
                    const ageDays = getTicketAgeDays(ticket);
                    const breached = isSLABreached(ticket);
                    return (
                      <div key={ticket.id} className="py-4 space-y-2.5">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span className="font-mono text-[10px] font-semibold text-black/70 bg-neutral-100 px-1.5 py-0.5 rounded-sm">
                                #{ticket.id.slice(0, 12)}
                              </span>
                              <span className="text-[10px] font-semibold uppercase tracking-wider px-1.5 py-0.5 rounded-sm border border-black/15 text-black">
                                {getShortStatusLabel(ticket)}
                              </span>
                              {breached && (
                                <span className="inline-flex items-center gap-1 text-[10px] font-mono font-bold px-1.5 py-0.5 rounded-sm bg-rose-50 text-rose-700 border border-rose-200">
                                  <AlertTriangle size={10} /> SLA {ageDays}h
                                </span>
                              )}
                            </div>
                            <p className="text-sm font-semibold text-black mt-1 truncate">
                              {ticket.productName || 'Perangkat'}
                            </p>
                            <p className="text-xs text-black/55 truncate">
                              {ticket.userName || 'Walk-In'} · {getStoreName(ticket.location || ticket.originStore || 'Pusat')} · Umur <strong className="text-black font-semibold tabular-nums">{ageDays} hari</strong>
                            </p>
                          </div>
                        </div>

                        {/* Kotak Diagnosa Kenapa Lama */}
                        <div className={`p-2.5 rounded-lg border text-xs flex items-start gap-2 ${
                          diag.severity === 'critical'
                            ? 'bg-rose-50/70 border-rose-200 text-rose-900'
                            : diag.severity === 'warn'
                            ? 'bg-amber-50/70 border-amber-200 text-amber-950'
                            : 'bg-neutral-50 border-black/10 text-black/80'
                        }`}>
                          <span className="mt-0.5 shrink-0">
                            {diag.severity === 'critical' ? <AlertTriangle size={13} className="text-rose-600" /> : <Clock size={13} className="text-black/45" />}
                          </span>
                          <div className="min-w-0 flex-1">
                            <p className="font-semibold text-[11px] uppercase tracking-wider opacity-75">
                              Bola di: {diag.pic}
                            </p>
                            <p className="leading-snug mt-0.5">{diag.reason}</p>
                          </div>
                        </div>

                        <div className="flex items-center justify-end gap-2">
                          <button
                            type="button"
                            onClick={() => { onClose(); onOpenChat(ticket); }}
                            className="h-8 px-3 rounded-lg border border-black/15 bg-white hover:border-black text-xs font-semibold text-black transition inline-flex items-center gap-1.5"
                          >
                            <MessageSquare size={12} /> Chat / Detail
                          </button>
                          <button
                            type="button"
                            onClick={() => { onClose(); onSelectTicket(ticket); }}
                            className="h-8 px-3 rounded-lg bg-black hover:bg-neutral-800 text-white text-xs font-semibold transition inline-flex items-center gap-1"
                          >
                            <span>Proses</span>
                            <ArrowRight size={12} />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
