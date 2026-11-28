"use client";

import EnterSearchInput from '@/components/admin/EnterSearchInput';
import { useEffect, useMemo, useState } from 'react';
import { addDoc, collection, doc, serverTimestamp, updateDoc } from 'firebase/firestore';
import { db } from '@/lib/firebase';
import {
  AlertTriangle, Barcode, CheckCircle2, CheckSquare, ClipboardCheck,
  Clock, ExternalLink, Search, Square, Store, Truck, Wrench, X,
} from 'lucide-react';
import toast from 'react-hot-toast';
import { executeTechQuickFinish } from '@/lib/techQuickFinish';
import { buildHandoffSignal } from '@/lib/ticketHandoff';
import { isPartApprovalPending } from '@/lib/partApproval';
import { resolveReadyTargetForTicket } from '@/lib/techOutcome';

const TECH_ACTIVE_STATUSES = new Set([
  'In Queue',
  'On Check',
  'Approved - Ready to Repair',
  'In Repair',
]);

const READY_OUT_STATUSES = new Set([
  'Completed',
  'Void',
  'Ready to Pickup',
  'Ready to Ship',
]);

interface DispatchTicket {
  id: string;
  status: string;
  productName?: string;
  userName?: string;
  guestName?: string;
  trackingPin?: string;
  serialNumber?: string;
  originStoreId?: string;
  createdByStoreId?: string;
  location?: string;
  updatedAt?: unknown;
  createdAt?: unknown;
  completedAt?: unknown;
  mergedIntoTicketId?: string;
  agentName?: string;
  agentEmail?: string;
  techCompletedBy?: string;
  isWarranty?: boolean;
  isWarrantyClaim?: boolean;
  techNotes?: string;
  assignedTechName?: string;
  partApprovalPending?: boolean;
  partApproval?: { status?: string; items?: Array<{ name?: string; qty?: number }> };
  [key: string]: unknown;
}

interface DispatchAgent {
  email?: string;
  uid?: string;
  name?: string;
  role?: string;
  [key: string]: unknown;
}

const toMs = (ts: unknown): number => {
  if (!ts) return 0;
  if (typeof ts === 'object' && ts !== null) {
    const rec = ts as { toMillis?: () => number; toDate?: () => Date; seconds?: number };
    if (typeof rec.toMillis === 'function') return rec.toMillis();
    if (typeof rec.toDate === 'function') return rec.toDate().getTime();
    if (typeof rec.seconds === 'number') return rec.seconds * 1000;
  }
  const parsed = Date.parse(String(ts));
  return Number.isNaN(parsed) ? 0 : parsed;
};

interface BatchDispatchModalProps {
  isOpen: boolean;
  initialTab?: 'dispatch' | 'audit';
  onClose: () => void;
  tickets: DispatchTicket[];
  stores: Array<{ id: string; name?: string; isServiceCenter?: boolean }>;
  agent: DispatchAgent | null | undefined;
  onOpenTicket?: (ticket: DispatchTicket) => void;
}

export default function BatchDispatchModal({
  isOpen,
  initialTab = 'dispatch',
  onClose,
  tickets,
  stores,
  agent,
  onOpenTicket,
}: BatchDispatchModalProps) {
  const [tab, setTab] = useState<'dispatch' | 'audit'>(initialTab);
  const [searchQuery, setSearchQuery] = useState('');
  const [barcodeInput, setBarcodeInput] = useState('');
  const [targetAction, setTargetAction] = useState<'AUTO_READY' | 'Ready to Pickup' | 'Shipped to Store' | 'Closed'>('AUTO_READY');
  const [checkedIds, setCheckedIds] = useState<Record<string, boolean>>({});
  const [submitting, setSubmitting] = useState(false);
  const [quickFinishingId, setQuickFinishingId] = useState<string | null>(null);
  const [nowClockMs, setNowClockMs] = useState(0);

  useEffect(() => {
    if (!isOpen) return;
    const t = setTimeout(() => setNowClockMs(Date.now()), 0);
    return () => clearTimeout(t);
  }, [isOpen, tab]);

  const storeMap = useMemo(() => {
    const m = new Map<string, { name: string; isSC: boolean }>();
    for (const s of stores) {
      m.set(s.id, { name: s.name || s.id, isSC: Boolean(s.isServiceCenter) });
    }
    return m;
  }, [stores]);

  const dispatchPool = useMemo(() => {
    return tickets.filter((t) => !t.mergedIntoTicketId && (READY_OUT_STATUSES.has(t.status) || TECH_ACTIVE_STATUSES.has(t.status)));
  }, [tickets]);

  const filteredDispatch = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return dispatchPool
      .filter((t) => {
        if (!q) return READY_OUT_STATUSES.has(t.status) || checkedIds[t.id];
        return (
          t.id.toLowerCase().includes(q) ||
          String(t.trackingPin || '').toLowerCase().includes(q) ||
          String(t.userName || t.guestName || '').toLowerCase().includes(q) ||
          String(t.productName || '').toLowerCase().includes(q) ||
          String(t.serialNumber || '').toLowerCase().includes(q)
        );
      })
      .sort((a, b) => {
        const aChecked = checkedIds[a.id] ? 1 : 0;
        const bChecked = checkedIds[b.id] ? 1 : 0;
        if (aChecked !== bChecked) return bChecked - aChecked;
        const aTech = TECH_ACTIVE_STATUSES.has(a.status) ? 0 : 1;
        const bTech = TECH_ACTIVE_STATUSES.has(b.status) ? 0 : 1;
        if (aTech !== bTech) return aTech - bTech;
        return toMs(a.updatedAt || a.createdAt) - toMs(b.updatedAt || b.createdAt);
      });
  }, [dispatchPool, searchQuery, checkedIds]);

  const selectedTickets = useMemo(
    () => dispatchPool.filter((t) => checkedIds[t.id]),
    [dispatchPool, checkedIds]
  );

  const blockedTechTickets = useMemo(
    () => selectedTickets.filter((t) => TECH_ACTIVE_STATUSES.has(t.status)),
    [selectedTickets]
  );

  const readySelectedTickets = useMemo(
    () => selectedTickets.filter((t) => !TECH_ACTIVE_STATUSES.has(t.status)),
    [selectedTickets]
  );

  // Tab Audit Rak & Meja Teknisi
  const { staleTechUnits, completedPendingMove } = useMemo(() => {
    const stale: Array<{ ticket: DispatchTicket; days: number }> = [];
    const completedPending: DispatchTicket[] = [];
    for (const t of tickets) {
      if (t.mergedIntoTicketId) continue;
      if (t.status === 'Completed') {
        completedPending.push(t);
      } else if (['On Check', 'In Repair', 'Approved - Ready to Repair'].includes(t.status)) {
        const refMs = toMs(t.updatedAt) || toMs(t.createdAt);
        const days = refMs && nowClockMs > 0 ? Math.floor((nowClockMs - refMs) / 86400000) : 0;
        if (days >= 3) stale.push({ ticket: t, days });
      }
    }
    stale.sort((a, b) => b.days - a.days);
    completedPending.sort((a, b) => toMs(a.completedAt || a.updatedAt) - toMs(b.completedAt || b.updatedAt));
    return { staleTechUnits: stale, completedPendingMove: completedPending };
  }, [tickets, nowClockMs]);

  if (!isOpen) return null;

  const handleScanMatch = (raw: string) => {
    const code = raw.trim().toUpperCase();
    if (!code) return;
    const match = tickets.find(
      (t) =>
        t.id.toUpperCase() === code ||
        t.id.toUpperCase().includes(code) ||
        String(t.trackingPin || '').toUpperCase() === code ||
        String(t.serialNumber || '').toUpperCase() === code
    );
    if (!match) {
      toast.error(`Tiket "${raw}" tidak ditemukan.`);
      return;
    }
    setCheckedIds((prev) => ({ ...prev, [match.id]: true }));
    setBarcodeInput('');
    if (TECH_ACTIVE_STATUSES.has(match.status)) {
      toast.error(`PERINGATAN: ${match.productName || match.id} masih status "${match.status}" (belum di-Completed teknisi)!`, { duration: 5000 });
    } else {
      toast.success(`Ditambahkan ke daftar keluar: ${match.productName || match.id}`);
    }
  };

  const handleQuickFinishOverride = async (ticket: DispatchTicket) => {
    setQuickFinishingId(ticket.id);
    try {
      await executeTechQuickFinish({
        ticket,
        agent,
        preset: ticket.isWarranty || ticket.isWarrantyClaim ? 'WARRANTY' : 'NORMAL',
      });
    } finally {
      setQuickFinishingId(null);
    }
  };

  const handleMoveSingleCompleted = async (ticket: DispatchTicket) => {
    setQuickFinishingId(ticket.id);
    try {
      const { readyStatus, fromBranch, storeName } = resolveReadyTargetForTicket(ticket, stores);
      const actor = String(agent?.name || agent?.email || 'Admin');
      await updateDoc(doc(db, 'tickets', ticket.id), {
        status: readyStatus,
        updatedAt: serverTimestamp(),
        ...(readyStatus === 'Ready to Pickup' ? { readyAt: serverTimestamp(), readyStatus } : {}),
        unreadAdmin: false,
        ...buildHandoffSignal({
          target: 'ADMIN',
          byRole: 'ADMIN',
          byName: actor,
          note: fromBranch ? `Siap dikirim ke ${storeName}` : 'Siap diambil pelanggan',
          timestampValue: serverTimestamp(),
        }),
      });
      await addDoc(collection(db, `tickets/${ticket.id}/logs`), {
        text: `Dipindah dari Completed ke ${readyStatus} via Audit Rak oleh ${actor}.`,
        createdAt: serverTimestamp(),
      });
      toast.success(`${ticket.productName || ticket.id} → ${readyStatus}`);
    } catch {
      toast.error('Gagal memindahkan status tiket.');
    } finally {
      setQuickFinishingId(null);
    }
  };

  const handleConfirmBatchDispatch = async () => {
    if (blockedTechTickets.length > 0) {
      toast.error(`Masih ada ${blockedTechTickets.length} unit belum di-Completed teknisi! Klik "Selesaikan Cepat" dulu.`);
      return;
    }
    if (readySelectedTickets.length === 0) {
      toast.error('Pilih minimal 1 unit yang siap diproses.');
      return;
    }
    setSubmitting(true);
    const actor = String(agent?.name || agent?.email || 'Admin');
    let okCount = 0;
    try {
      for (const t of readySelectedTickets) {
        const { readyStatus, fromBranch, storeName } = resolveReadyTargetForTicket(t, stores);
        const nextStatus = targetAction === 'AUTO_READY' ? readyStatus : targetAction;
        const patch: Record<string, unknown> = {
          status: nextStatus,
          exitVerifiedAt: serverTimestamp(),
          exitVerifiedBy: agent?.email || agent?.uid || 'staff',
          exitVerifiedName: actor,
          updatedAt: serverTimestamp(),
          unreadAdmin: false,
          ...buildHandoffSignal({
            target: 'ADMIN',
            byRole: 'ADMIN',
            byName: actor,
            note: `Serah/Kirim Massal → ${nextStatus}`,
            timestampValue: serverTimestamp(),
          }),
        };
        if (nextStatus === 'Ready to Pickup') {
          patch.readyAt = serverTimestamp();
          patch.readyStatus = nextStatus;
        }
        if (nextStatus === 'Shipped to Store') {
          patch.shippedToStoreAt = serverTimestamp();
        }
        if (nextStatus === 'Closed') {
          patch.closedAt = serverTimestamp();
        }
        await updateDoc(doc(db, 'tickets', t.id), patch);
        await addDoc(collection(db, `tickets/${t.id}/logs`), {
          text: `Pintu Gerbang Keluar (${actor}): status diubah menjadi ${nextStatus}${fromBranch && nextStatus === 'Shipped to Store' ? ` (${storeName})` : ''}.`,
          createdAt: serverTimestamp(),
        });
        okCount++;
      }
      toast.success(`${okCount} unit berhasil diproses keluar!`);
      setCheckedIds({});
      onClose();
    } catch (err) {
      console.error(err);
      toast.error('Sebagian unit gagal diproses.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[130] bg-black/60 backdrop-blur-xs flex items-end md:items-center justify-center md:p-4">
      <div className="bg-white rounded-3xl max-md:rounded-b-none max-md:max-h-[92dvh] w-full max-w-4xl max-h-[90vh] flex flex-col shadow-2xl border border-gray-200 overflow-hidden">
        {/* Header */}
        <div className="px-6 py-4 border-b border-gray-100 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-2xl bg-black text-white flex items-center justify-center shrink-0">
              {tab === 'dispatch' ? <Truck size={18} /> : <ClipboardCheck size={18} />}
            </div>
            <div className="min-w-0">
              <h2 className="text-base font-black text-black truncate">
                {tab === 'dispatch' ? 'Pintu Gerbang Keluar & Kirim Massal' : 'Audit Harian Rak & Meja Teknisi'}
              </h2>
              <p className="text-xs text-gray-500 truncate">
                {tab === 'dispatch'
                  ? 'Anti unit keluar tanpa update status — validasi status teknisi sebelum serah / kirim'
                  : 'Cek unit mandek di meja teknisi (≥3 hari) & unit Completed yang belum pindah ke Ready'}
              </p>
            </div>
          </div>
          <button
            type="button"
            aria-label="Tutup"
            onClick={onClose}
            className="w-9 h-9 rounded-xl text-gray-400 hover:text-black hover:bg-gray-100 flex items-center justify-center shrink-0"
          >
            <X size={18} />
          </button>
        </div>

        {/* Sub-tab switch */}
        <div className="px-6 pt-3 pb-2 border-b border-gray-100 flex items-center gap-2 shrink-0 bg-gray-50/70">
          <button
            type="button"
            onClick={() => setTab('dispatch')}
            className={`px-3.5 py-1.5 rounded-xl text-xs font-bold transition flex items-center gap-1.5 ${
              tab === 'dispatch' ? 'bg-black text-white' : 'bg-white text-gray-600 border border-gray-200 hover:border-black'
            }`}
          >
            <Truck size={13} /> Kirim / Serah Massal
          </button>
          <button
            type="button"
            onClick={() => setTab('audit')}
            className={`px-3.5 py-1.5 rounded-xl text-xs font-bold transition flex items-center gap-1.5 ${
              tab === 'audit' ? 'bg-black text-white' : 'bg-white text-gray-600 border border-gray-200 hover:border-black'
            }`}
          >
            <ClipboardCheck size={13} /> Audit Rak Teknisi
            {(staleTechUnits.length + completedPendingMove.length) > 0 && (
              <span className="px-1.5 min-w-[18px] h-4 rounded-full bg-rose-500 text-white text-[10px] font-black inline-flex items-center justify-center">
                {staleTechUnits.length + completedPendingMove.length}
              </span>
            )}
          </button>
        </div>

        {/* Content */}
        {tab === 'dispatch' ? (
          <>
            <div className="px-6 py-3 border-b border-gray-100 bg-white space-y-2.5 shrink-0">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    handleScanMatch(barcodeInput);
                  }}
                  className="relative flex items-center"
                >
                  <Barcode size={15} className="absolute left-3 text-gray-400 pointer-events-none" />
                  <input
                    type="text"
                    value={barcodeInput}
                    onChange={(e) => setBarcodeInput(e.target.value)}
                    placeholder="Scan QR / ketik ID tiket atau PIN lalu Enter..."
                    className="w-full h-10 pl-9 pr-20 rounded-xl border border-gray-200 bg-gray-50 focus:bg-white focus:border-black text-xs font-bold outline-none"
                  />
                  <button
                    type="submit"
                    className="absolute right-1.5 h-7 px-2.5 rounded-lg bg-black text-white text-[11px] font-bold hover:bg-gray-800"
                  >
                    Cek
                  </button>
                </form>

                <div className="relative flex items-center">
                  <Search size={15} className="absolute left-3 text-gray-400 pointer-events-none" />
                  <EnterSearchInput
                    value={searchQuery}
                    onSearch={(v) => setSearchQuery(v)}
                    placeholder="Cari unit di daftar / cek tiket teknisi..."
                    className="w-full h-10 pl-9 pr-3 rounded-xl border border-gray-200 bg-gray-50 focus:bg-white focus:border-black text-xs font-medium outline-none"
                  />
                </div>
              </div>

              {blockedTechTickets.length > 0 && (
                <div className="rounded-2xl bg-rose-50 border border-rose-200 p-3 flex items-start gap-2.5">
                  <AlertTriangle size={16} className="text-rose-600 shrink-0 mt-0.5" />
                  <div className="text-xs text-rose-900 leading-relaxed">
                    <p className="font-black">
                      {blockedTechTickets.length} unit yang dicentang masih di tahap TEKNISI (belum di-Completed)!
                    </p>
                    <p className="text-[11px] text-rose-700">
                      Selesaikan dulu pakai tombol <strong>Selesaikan Cepat</strong> di masing-masing kartu di bawah sebelum menyerahkan / mengirim barang.
                    </p>
                  </div>
                </div>
              )}
            </div>

            <div className="flex-1 overflow-y-auto p-6 space-y-2 bg-[#F8FAFC] custom-scrollbar">
              {filteredDispatch.length === 0 ? (
                <div className="py-12 text-center text-xs text-gray-400 font-semibold">
                  Tidak ada unit siap keluar atau cocok dengan pencarian. Ketik ID/PIN di atas untuk cek unit apa pun.
                </div>
              ) : (
                filteredDispatch.map((t) => {
                  const checked = Boolean(checkedIds[t.id]);
                  const isTechStuck = TECH_ACTIVE_STATUSES.has(t.status);
                  const partPending = isPartApprovalPending(t);
                  const storeInfo = storeMap.get(t.originStoreId || t.createdByStoreId || t.location || '');

                  return (
                    <div
                      key={t.id}
                      onClick={() => setCheckedIds((prev) => ({ ...prev, [t.id]: !prev[t.id] }))}
                      className={`rounded-2xl border p-3.5 transition cursor-pointer flex flex-col sm:flex-row sm:items-center gap-3 ${
                        checked && isTechStuck
                          ? 'bg-rose-50/90 border-rose-300 ring-1 ring-rose-300'
                          : checked
                          ? 'bg-emerald-50/70 border-emerald-300'
                          : isTechStuck
                          ? 'bg-amber-50/50 border-amber-200 hover:border-amber-400'
                          : 'bg-white border-gray-200 hover:border-black'
                      }`}
                    >
                      <div className="flex items-start gap-3 flex-1 min-w-0">
                        <span className="mt-0.5 text-gray-700 shrink-0">
                          {checked ? <CheckSquare size={18} className={isTechStuck ? 'text-rose-600' : 'text-emerald-600'} /> : <Square size={18} className="text-gray-300" />}
                        </span>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="font-mono text-[11px] font-bold text-gray-400">#{t.id.slice(0, 12)}</span>
                            <span className={`px-2 py-0.5 rounded-full text-[10px] font-black ${
                              isTechStuck ? 'bg-rose-100 text-rose-700' : 'bg-emerald-100 text-emerald-700'
                            }`}>
                              {t.status}
                            </span>
                            {storeInfo && !storeInfo.isSC && (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700 text-[10px] font-bold">
                                <Store size={10} /> {storeInfo.name}
                              </span>
                            )}
                          </div>
                          <p className="text-xs font-black text-black truncate mt-0.5">
                            {t.productName || '-'} <span className="font-semibold text-gray-500">· {t.userName || t.guestName || 'Pelanggan'}</span>
                          </p>
                          {isTechStuck && (
                            <p className="text-[11px] font-bold text-rose-600 mt-1">
                              ⚠ Teknisi ({t.agentName || t.agentEmail?.split('@')[0] || 'Belum diambil'}) belum klik Completed!
                              {partPending ? ' (Masih tunggu ACC Warehouse)' : ''}
                            </p>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0" onClick={(e) => e.stopPropagation()}>
                        {isTechStuck && !partPending && (
                          <button
                            type="button"
                            disabled={quickFinishingId === t.id}
                            onClick={() => handleQuickFinishOverride(t)}
                            className="px-3 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-bold transition disabled:opacity-50"
                          >
                            {quickFinishingId === t.id ? 'Menyimpan...' : 'Selesaikan Cepat → Completed'}
                          </button>
                        )}
                        {onOpenTicket && (
                          <button
                            type="button"
                            onClick={() => onOpenTicket(t)}
                            className="px-2.5 py-1.5 rounded-xl bg-white border border-gray-200 hover:border-black text-[11px] font-bold text-gray-700 inline-flex items-center gap-1"
                          >
                            Buka <ExternalLink size={11} />
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            {/* Footer Actions */}
            <div className="px-6 py-4 border-t border-gray-100 bg-white flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 shrink-0">
              <div className="flex items-center gap-2">
                <span className="text-xs font-bold text-gray-500 shrink-0">Status tujuan:</span>
                <select
                  value={targetAction}
                  onChange={(e) => setTargetAction(e.target.value as 'AUTO_READY' | 'Ready to Pickup' | 'Shipped to Store' | 'Closed')}
                  className="h-9 px-3 rounded-xl border border-gray-200 text-xs font-bold text-black bg-gray-50 outline-none focus:border-black"
                >
                  <option value="AUTO_READY">Otomatis (Siap Ambil / Kirim Cabang)</option>
                  <option value="Ready to Pickup">Siap Diambil (Pusat)</option>
                  <option value="Shipped to Store">Dikirim ke Toko Cabang</option>
                  <option value="Closed">Serahkan &amp; Tutup (Closed)</option>
                </select>
              </div>
              <button
                type="button"
                disabled={submitting || readySelectedTickets.length === 0 || blockedTechTickets.length > 0}
                onClick={handleConfirmBatchDispatch}
                className="h-10 px-5 rounded-xl bg-black hover:bg-gray-800 text-white text-xs font-bold transition disabled:opacity-40 inline-flex items-center justify-center gap-2"
              >
                <CheckCircle2 size={15} />
                <span>
                  {submitting
                    ? 'Memproses...'
                    : `Proses ${readySelectedTickets.length} Unit Keluar`}
                </span>
              </button>
            </div>
          </>
        ) : (
          /* TAB AUDIT MEJA TEKNISI */
          <div className="flex-1 overflow-y-auto p-6 space-y-6 bg-[#F8FAFC] custom-scrollbar">
            {/* Section 1: Completed menunggu dipindah ke Ready */}
            <section className="space-y-2.5">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-black uppercase tracking-wider text-emerald-700 flex items-center gap-1.5">
                  <CheckCircle2 size={14} /> Selesai Teknisi · Belum Dipindah ke Ready ({completedPendingMove.length})
                </h3>
              </div>
              {completedPendingMove.length === 0 ? (
                <div className="rounded-2xl bg-white border border-gray-200 p-4 text-xs text-gray-400 font-medium text-center">
                  Semua unit Completed sudah dipindahkan ke Ready / Dikirim.
                </div>
              ) : (
                <div className="space-y-2">
                  {completedPendingMove.map((t) => {
                    const { readyStatus, storeName, fromBranch } = resolveReadyTargetForTicket(t, stores);
                    return (
                      <div key={t.id} className="rounded-2xl bg-white border border-emerald-200 p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="font-mono text-[11px] font-bold text-gray-400">#{t.id.slice(0, 12)}</span>
                            <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 text-[10px] font-bold">Completed</span>
                          </div>
                          <p className="text-xs font-black text-black truncate mt-0.5">
                            {t.productName || '-'} · <span className="font-semibold text-gray-500">{t.userName || t.guestName || 'Pelanggan'}</span>
                          </p>
                          <p className="text-[11px] text-gray-500">Teknisi: {t.techCompletedBy || t.agentName || '-'}</p>
                        </div>
                        <button
                          type="button"
                          disabled={quickFinishingId === t.id}
                          onClick={() => handleMoveSingleCompleted(t)}
                          className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold shrink-0 transition disabled:opacity-50"
                        >
                          {fromBranch ? `Siapkan Kirim (${storeName})` : `Pindah → ${readyStatus}`}
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>

            {/* Section 2: Unit mandek di meja teknisi >= 3 hari */}
            <section className="space-y-2.5">
              <h3 className="text-xs font-black uppercase tracking-wider text-rose-700 flex items-center gap-1.5">
                <Clock size={14} /> Unit Mandek di Meja Teknisi ≥ 3 Hari ({staleTechUnits.length})
              </h3>
              {staleTechUnits.length === 0 ? (
                <div className="rounded-2xl bg-white border border-gray-200 p-4 text-xs text-gray-400 font-medium text-center">
                  Tidak ada unit mandek ≥ 3 hari di meja teknisi.
                </div>
              ) : (
                <div className="space-y-2">
                  {staleTechUnits.map(({ ticket: t, days }) => (
                    <div key={t.id} className="rounded-2xl bg-white border border-rose-200 p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-mono text-[11px] font-bold text-gray-400">#{t.id.slice(0, 12)}</span>
                          <span className="px-2 py-0.5 rounded-full bg-rose-100 text-rose-700 text-[10px] font-black">{days} hari</span>
                          <span className="px-2 py-0.5 rounded-full bg-gray-100 text-gray-700 text-[10px] font-bold">{t.status}</span>
                        </div>
                        <p className="text-xs font-black text-black truncate mt-0.5">
                          {t.productName || '-'} · <span className="font-semibold text-gray-500">{t.userName || t.guestName || 'Pelanggan'}</span>
                        </p>
                        <p className="text-[11px] text-gray-500 flex items-center gap-1">
                          <Wrench size={11} /> Teknisi: {t.agentName || t.agentEmail || 'Belum diambil'}
                        </p>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        {!isPartApprovalPending(t) && (
                          <button
                            type="button"
                            disabled={quickFinishingId === t.id}
                            onClick={() => handleQuickFinishOverride(t)}
                            className="px-3 py-1.5 rounded-xl bg-black hover:bg-gray-800 text-white text-[11px] font-bold transition disabled:opacity-50"
                          >
                            Beres · Completed
                          </button>
                        )}
                        {onOpenTicket && (
                          <button
                            type="button"
                            onClick={() => onOpenTicket(t)}
                            className="px-2.5 py-1.5 rounded-xl bg-white border border-gray-200 hover:border-black text-[11px] font-bold text-gray-700"
                          >
                            Buka
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>
        )}
      </div>
    </div>
  );
}
