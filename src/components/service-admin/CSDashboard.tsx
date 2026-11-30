"use client";

import { useState, useEffect, useMemo } from 'react';
import { db } from "@/lib/firebase";
import { collection, query, onSnapshot, where } from 'firebase/firestore';
import { activeTickets } from '@/lib/firestoreSaver';
import {
  Ticket, ShieldCheck, Flame, CheckCircle, CalendarDays,
  Headset, TrendingUp, Award, Clock, Users, AlertTriangle, MessageCircle, X,
} from 'lucide-react';
import { getFrontDeskHandlingHours } from '@/lib/teamPerformanceExport';
import { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer } from 'recharts';
import { normalizePhone } from '@/lib/phone';
import { getWAReminderMessage } from '@/lib/waMessage';
import { canOpenChatRoom } from '@/lib/serviceRoles';
import { RESPONSE_SCORE_RULE, collectResponses, formatMinutes, summarizeResponses } from '@/lib/staffResponseKpi';
import { getAllTickets } from '@/lib/firestoreSaver';
import TicketDrawer from './TicketDrawer';

const formatDuration = (hours: number) => (hours >= 48 ? `${(hours / 24).toFixed(1)} hari` : `${hours.toFixed(1)} jam`);

const toLocalDateStr = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

const toDateObj = (val: any): Date | null => {
  if (!val) return null;
  const d = val?.toDate ? val.toDate() : new Date(val);
  return isNaN(d.getTime()) ? null : d;
};

const monthKeyOf = (val: any): string | null => {
  const d = toDateObj(val);
  return d ? `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}` : null;
};

// Tiket yang menjadi tanggung jawab Front Desk / After Sales saat ini (tidak termasuk In Queue yang sedang antre teknisi).
const FRONTDESK_ACTIVE_STATUSES = [
  'Consultation',
  'Awaiting Device',
  'In Transit to Center',
  'Waiting Pricing',
  'Waiting Approval',
  'Waiting Cancel',
  'Cancelled - Pending Payment',
  'Completed',
  'Void',
  'Ready to Pickup',
  'Ready to Ship',
  'Shipped to Store',
  'Arrived at Store',
  'Shipped to Customer',
];

function getStageAgeHours(t: any): number {
  const postRepair = ['Completed', 'Void', 'Ready to Pickup', 'Ready to Ship', 'Shipped to Store', 'Arrived at Store', 'Shipped to Customer'].includes(t.status);
  const raw = (postRepair && t.completedAt) ? t.completedAt : (t.updatedAt || t.createdAt);
  const d = toDateObj(raw);
  return d ? Math.max(0, (Date.now() - d.getTime()) / 3_600_000) : 0;
}

interface CSDashboardProps {
  agent: any;
  activeBrandFilter: string;
  setActiveTab: (tab: string) => void;
  setSelectedChatTicketId: (id: string) => void;
  targetAgent?: { email: string; name?: string; storeId?: string };
  initialMonth?: string;
}

export default function CSDashboard({
  agent,
  activeBrandFilter,
  setActiveTab,
  setSelectedChatTicketId,
  targetAgent,
  initialMonth = '',
}: CSDashboardProps) {
  const viewAgent = targetAgent || agent;
  const isSelf = !targetAgent || targetAgent.email === agent?.email;
  const [tickets, setTickets] = useState<any[]>([]);
  const [brands, setBrands] = useState<any[]>([]);
  const [selectedMonth, setSelectedMonth] = useState(initialMonth);
  const [queueTickets, setQueueTickets] = useState<any[]>([]);
  const [detailTicket, setDetailTicket] = useState<any | null>(null);
  // Balasan bisa ada di tiket yang sudah ditutup orang lain, jadi dihitung dari semua tiket (cache bersama).
  const [kpiTickets, setKpiTickets] = useState<any[]>([]);
  useEffect(() => {
    let active = true;
    getAllTickets()
      .then((all) => { if (active) setKpiTickets(all.docs.map((d) => ({ id: d.id, ...(d.data as any) }))); })
      .catch(() => {});
    return () => { active = false; };
  }, []);

  const [brandSelection, setBrandSelection] = useState<{ parent: string; value: string }>(() => ({
    parent: activeBrandFilter || 'All',
    value: activeBrandFilter || 'All',
  }));
  const activeBrandFilterLocal = brandSelection.parent === (activeBrandFilter || 'All')
    ? brandSelection.value
    : (activeBrandFilter || 'All');
  const setActiveBrandFilterLocal = (value: string) =>
    setBrandSelection({ parent: activeBrandFilter || 'All', value });

  useEffect(() => {
    if (!viewAgent?.email) return;

    const q = query(collection(db, "tickets"), where("closedByEmail", "==", viewAgent.email));
    const unsubTickets = onSnapshot(q, (snapshot) => {
      const fetchedTickets = snapshot.docs
        .map(doc => ({ id: doc.id, ...doc.data() as any }))
        .filter((t: any) => !t.mergedIntoTicketId);
      fetchedTickets.sort((a, b) => (b.closedAt?.toMillis?.() || 0) - (a.closedAt?.toMillis?.() || 0));
      setTickets(fetchedTickets);
    }, (err) => console.warn("Supressed CS tickets sync:", err.message));

    const unsubBrands = onSnapshot(collection(db, 'brands'), snap => {
      setBrands(snap.docs.map(d => ({ id: d.id, ...d.data() })));
    }, (err) => console.warn("Supressed CS brands sync:", err.message));

    const unsubQueue = onSnapshot(
      activeTickets(),
      snap => {
        setQueueTickets(
          snap.docs
            .map(d => ({ id: d.id, ...d.data() as any }))
            .filter((t: any) => !t.mergedIntoTicketId)
        );
      },
      (err) => console.warn("Supressed CS queue sync:", err.message)
    );

    return () => { unsubTickets(); unsubBrands(); unsubQueue(); };
  }, [viewAgent?.email]);

  const brandFilteredTickets = useMemo(
    () => tickets.filter(t => activeBrandFilterLocal === 'All' || t.brand === activeBrandFilterLocal),
    [tickets, activeBrandFilterLocal]
  );

  const periodTickets = useMemo(() => {
    if (!selectedMonth) return brandFilteredTickets;
    return brandFilteredTickets.filter(t => monthKeyOf(t.closedAt) === selectedMonth);
  }, [brandFilteredTickets, selectedMonth]);

  const now = new Date();
  const currentMonthKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;

  const totalClosed = periodTickets.length;
  const warrantyCount = periodTickets.filter(t => t.isWarranty).length;
  const priorityCount = periodTickets.filter(t => t.isPriority).length;
  const closedThisMonth = brandFilteredTickets.filter(t => monthKeyOf(t.closedAt) === currentMonthKey).length;

  const ticketsWithHandlingTime = periodTickets.filter(t => t.createdAt && t.closedAt);
  const avgHandlingHours = ticketsWithHandlingTime.length > 0
    ? ticketsWithHandlingTime.reduce((sum, t) => sum + getFrontDeskHandlingHours(t), 0) / ticketsWithHandlingTime.length
    : null;

  // Gabungkan cache arsip dengan antrean aktif (realtime) supaya balasan terbaru langsung terhitung.
  const myResponses = useMemo(() => {
    const byId = new Map<string, any>(kpiTickets.map((t) => [t.id, t]));
    queueTickets.forEach((t) => byId.set(t.id, t));
    const scoped = [...byId.values()].filter(
      (t) => !t.mergedIntoTicketId && (activeBrandFilterLocal === 'All' || t.brand === activeBrandFilterLocal)
    );
    return summarizeResponses(collectResponses(scoped, { email: viewAgent?.email, month: selectedMonth }));
  }, [kpiTickets, queueTickets, activeBrandFilterLocal, viewAgent?.email, selectedMonth]);

  // Antrean aktif front desk bersama (lintas bulan)
  const viewStoreId = viewAgent?.storeId;
  const frontDeskQueue = useMemo(() => {
    return queueTickets
      .filter(t => activeBrandFilterLocal === 'All' || t.brand === activeBrandFilterLocal)
      .filter(t => !viewStoreId || t.location === viewStoreId || ['Waiting Pricing', 'Waiting Approval', 'Waiting Cancel'].includes(t.status))
      .filter(t => FRONTDESK_ACTIVE_STATUSES.includes(t.status) || t.costStatus === 'Offer Rejected')
      .sort((a, b) => getStageAgeHours(b) - getStageAgeHours(a));
  }, [queueTickets, activeBrandFilterLocal, viewStoreId]);

  const staleQueueCount = frontDeskQueue.filter(t => getStageAgeHours(t) >= 48).length;

  // Grafik 7 hari terakhir (WIB & mengikuti filter brand)
  const weeklyData = useMemo(() => {
    const days: { label: string; date: string; ditutup: number }[] = [];
    const dayNames = ['Min', 'Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab'];
    for (let i = 6; i >= 0; i--) {
      const d = new Date();
      d.setDate(d.getDate() - i);
      const dateStr = toLocalDateStr(d);
      const ditutup = brandFilteredTickets.filter(t => {
        const c = toDateObj(t.closedAt);
        return c && toLocalDateStr(c) === dateStr;
      }).length;
      days.push({ label: i === 0 ? 'Hari ini' : dayNames[d.getDay()], date: dateStr, ditutup });
    }
    return days;
  }, [brandFilteredTickets]);

  const monthTitle = selectedMonth
    ? new Date(Number(selectedMonth.split('-')[0]), Number(selectedMonth.split('-')[1]) - 1, 1).toLocaleDateString('id-ID', { month: 'short', year: 'numeric' })
    : 'Semua Waktu';

  return (
    <div className="h-full flex flex-col bg-[#FAFAFA] overflow-y-auto custom-scrollbar">
      {/* HEADER */}
      <div className="px-4 md:px-8 pt-6 md:pt-8 pb-5 max-w-[1360px] w-full mx-auto shrink-0 border-b border-black/10">
        <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
          <div className="space-y-1">
            <p className="text-[10px] font-semibold uppercase tracking-[0.22em] text-black/45">
              Service Center · After Sales
            </p>
            <h1 className="text-[26px] md:text-[32px] font-bold tracking-[-0.03em] text-black leading-tight">
              {isSelf ? 'Performa Saya (CS)' : 'Performa After Sales'}
            </h1>
            <p className="text-xs text-black/55">
              {viewAgent.name || viewAgent.email.split('@')[0]} · Periode: <strong className="text-black font-semibold">{monthTitle}</strong>
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {brands.length > 0 && (
              <select
                value={activeBrandFilterLocal}
                onChange={(e) => setActiveBrandFilterLocal(e.target.value)}
                className="h-9 bg-white border border-black/15 text-black text-xs font-semibold px-3 rounded-lg outline-none focus:border-black transition cursor-pointer"
              >
                <option value="All">Semua Merk</option>
                {brands.map(b => <option key={b.id} value={b.name}>{b.name}</option>)}
              </select>
            )}
            <div className="h-9 flex items-center gap-2 bg-white px-3 rounded-lg border border-black/15">
              <CalendarDays size={13} className="text-black/45" />
              <input
                type="month"
                value={selectedMonth}
                onChange={(e) => setSelectedMonth(e.target.value)}
                className="bg-transparent text-xs font-semibold text-black outline-none cursor-pointer tabular-nums"
              />
              {selectedMonth && (
                <button
                  type="button"
                  onClick={() => setSelectedMonth('')}
                  title="Tampilkan semua waktu"
                  className="text-black/40 hover:text-black"
                >
                  <X size={13} />
                </button>
              )}
            </div>
            <button
              type="button"
              onClick={() => setSelectedMonth(selectedMonth === currentMonthKey ? '' : currentMonthKey)}
              className={`h-9 px-3 rounded-lg text-xs font-semibold border transition ${selectedMonth === currentMonthKey ? 'bg-black border-black text-white' : 'bg-white border-black/15 text-black/70 hover:border-black hover:text-black'}`}
            >
              {selectedMonth === currentMonthKey ? 'Semua Waktu' : 'Bulan Ini'}
            </button>
          </div>
        </div>
      </div>

      <div className="px-4 md:px-8 py-6 max-w-[1360px] w-full mx-auto space-y-6 shrink-0">
        {/* STAT CARDS HAIRLINE STRIP */}
        <div className="grid grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 bg-white border border-black/10 rounded-xl overflow-hidden divide-y sm:divide-y-0 sm:divide-x divide-black/10">
          {[
            { label: 'Antrean Front Desk', value: frontDeskQueue.length, icon: Users, highlight: '' },
            { label: 'Nyangkut >48 Jam', value: staleQueueCount, icon: AlertTriangle, highlight: staleQueueCount > 0 ? 'text-rose-600' : '' },
            { label: `Ditutup (${monthTitle})`, value: totalClosed, icon: CheckCircle, highlight: '' },
            { label: 'Ditutup Bulan Ini', value: closedThisMonth, icon: Ticket, highlight: '' },
            { label: 'Klaim Garansi', value: warrantyCount, icon: ShieldCheck, highlight: '' },
            { label: 'Tiket Prioritas', value: priorityCount, icon: Flame, highlight: '' },
          ].map(({ label, value, icon: Icon, highlight }) => (
            <div key={label} className="p-4 md:p-5 flex flex-col justify-between gap-2">
              <div className="flex items-center justify-between gap-2">
                <p className="text-[10px] font-semibold uppercase tracking-[0.12em] text-black/45 truncate">{label}</p>
                <Icon size={13} className="text-black/35 shrink-0" />
              </div>
              <p className={`text-2xl font-bold tracking-tight tabular-nums leading-tight ${highlight || 'text-black'}`}>{value}</p>
            </div>
          ))}
        </div>

        {/* KPI RESPONS CHAT */}
        <div className="bg-white rounded-xl border border-black/10 p-5 space-y-3">
          <div>
            <p className="text-sm font-semibold text-black">KPI Balas &quot;Minta Dijawab Staf&quot;</p>
            <p className="text-xs text-black/50 mt-0.5">{RESPONSE_SCORE_RULE}</p>
          </div>
          <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
            {[
              ['Poin', myResponses.points],
              ['Skor (0–100)', myResponses.score ?? '—'],
              ['Dijawab', myResponses.count],
              ['Rata-rata Respons', formatMinutes(myResponses.avgMinutes)],
              ['Tepat ≤10 mnt', myResponses.onTimePct != null ? `${myResponses.onTimePct}%` : '—'],
            ].map(([label, value]) => (
              <div key={String(label)}>
                <p className="text-[10px] font-semibold uppercase tracking-[0.12em] text-black/45">{label}</p>
                <p className="text-2xl font-bold text-black tabular-nums">{value}</p>
              </div>
            ))}
          </div>
        </div>

        {/* MIDDLE ROW */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          <div className="bg-white rounded-xl border border-black/10 p-5 flex flex-col justify-center items-center">
            <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-black/45 mb-2 flex items-center gap-1.5">
              <Clock size={12} /> Rata-rata Penanganan CS
            </p>
            <p className="text-3xl font-bold tracking-tight text-black tabular-nums">{avgHandlingHours != null ? formatDuration(avgHandlingHours) : '—'}</p>
            <p className="text-xs text-black/50 mt-2 tabular-nums">{ticketsWithHandlingTime.length} dari {totalClosed} tiket tercatat waktunya</p>
          </div>

          <div className="bg-white rounded-xl border border-black/10 p-5 flex flex-col justify-center gap-3.5">
            <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-black/45">Komposisi Tiket Ditutup</p>
            {[
              { label: 'Klaim Garansi', val: warrantyCount, total: totalClosed, color: 'bg-black' },
              { label: 'Prioritas', val: priorityCount, total: totalClosed, color: 'bg-neutral-500' },
            ].map(({ label, val, total, color }) => (
              <div key={label}>
                <div className="flex justify-between mb-1.5 text-xs">
                  <span className="font-medium text-black/75">{label}</span>
                  <span className="font-semibold text-black tabular-nums">{val} ({total > 0 ? Math.round((val / total) * 100) : 0}%)</span>
                </div>
                <div className="h-1.5 bg-neutral-100 rounded-full overflow-hidden">
                  <div className={`h-full ${color} rounded-full transition-all`} style={{ width: `${total > 0 ? (val / total) * 100 : 0}%` }} />
                </div>
              </div>
            ))}
          </div>

          <div className="bg-white rounded-xl border border-black/10 p-5 flex flex-col gap-2.5">
            <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-black/45">Status Akhir Ditutup</p>
            {['Closed', 'Ready to Pickup', 'Ready to Ship', 'Shipped to Customer', 'Cancelled'].map(s => {
              const cnt = periodTickets.filter(t => t.status === s).length;
              return (
                <div key={s} className="flex items-center justify-between text-xs py-0.5">
                  <span className="flex items-center gap-2 font-medium text-black/75">
                    <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${s === 'Cancelled' ? 'bg-rose-500' : 'bg-black'}`} />
                    {s}
                  </span>
                  <span className="font-semibold text-black tabular-nums">{cnt}</span>
                </div>
              );
            })}
          </div>
        </div>

        {/* WEEKLY CHART */}
        <div className="bg-white rounded-xl border border-black/10 p-5">
          <div className="flex items-center justify-between mb-4">
            <div>
              <p className="text-sm font-semibold text-black">Aktivitas 7 Hari Terakhir</p>
              <p className="text-xs text-black/50 mt-0.5">Tiket ditutup per hari (WIB)</p>
            </div>
          </div>
          <ResponsiveContainer width="100%" height={160}>
            <BarChart data={weeklyData} barCategoryGap="30%" barGap={3}>
              <XAxis dataKey="label" tick={{ fontSize: 11, fontWeight: 500, fill: '#737373' }} axisLine={false} tickLine={false} />
              <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#737373' }} axisLine={false} tickLine={false} width={24} />
              <Tooltip
                contentStyle={{ background: '#fff', border: '1px solid #E5E5E7', borderRadius: 8, fontSize: 11, fontWeight: 600, boxShadow: 'none' }}
                cursor={{ fill: '#FAFAFA' }}
              />
              <Bar dataKey="ditutup" name="Ditutup" fill="#111111" radius={[2, 2, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>

        {/* ANTREAN FRONT DESK (KLIK BUKA DETAIL) */}
        <div className="bg-white rounded-xl border border-black/10 overflow-hidden">
          <div className="px-5 py-4 border-b border-black/10 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <h3 className="text-sm font-semibold text-black">Antrean Front Desk Bersama</h3>
            </div>
            <span className="text-xs font-mono font-semibold text-black/70 bg-neutral-100 px-2.5 py-0.5 rounded-sm tabular-nums">{frontDeskQueue.length} tiket</span>
          </div>
          <div className="overflow-auto custom-scrollbar max-h-[55vh] md:max-h-[360px]">
            <table className="w-full min-w-[580px] text-left text-xs">
              <thead className="sticky top-0 bg-neutral-50 z-10 border-b border-black/10">
                <tr className="text-[10px] text-black/45 font-semibold uppercase tracking-[0.12em]">
                  <th className="px-5 py-3">Ticket ID</th>
                  <th className="px-5 py-3">Perangkat &amp; Pelanggan</th>
                  <th className="px-5 py-3">Status</th>
                  <th className="px-5 py-3">Sudah Menunggu</th>
                  <th className="px-5 py-3 text-right">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-black/5">
                {frontDeskQueue.map(t => {
                  const ageHours = getStageAgeHours(t);
                  const isStale = ageHours >= 48;
                  const waPhone = t.phone ? normalizePhone(t.phone) : '';
                  return (
                    <tr
                      key={t.id}
                      onClick={() => setDetailTicket(t)}
                      className="hover:bg-neutral-50/80 transition-colors cursor-pointer"
                    >
                      <td className="px-5 py-3.5">
                        <p className="text-xs font-mono font-semibold text-black">{t.id.slice(0, 14)}</p>
                      </td>
                      <td className="px-5 py-3.5">
                        <p className="text-xs font-semibold text-black line-clamp-1">{t.productName}</p>
                        <div className="flex flex-wrap gap-1 mt-1">
                          <span className="text-[10px] font-medium text-black/60 uppercase bg-neutral-100 px-1.5 py-0.5 rounded-sm">{t.userName || t.guestName || 'Pelanggan'}</span>
                          {(t.voidCheck || t.status === 'Void') && <span className="text-[10px] font-mono font-bold bg-black text-white px-1.5 py-0.5 rounded-sm">VOID</span>}
                          {t.brand && <span className="text-[10px] font-medium text-black/55 uppercase border border-black/10 px-1.5 py-0.5 rounded-sm">{t.brand}</span>}
                        </div>
                      </td>
                      <td className="px-5 py-3.5">
                        <span className="text-[10px] font-semibold uppercase px-2 py-0.5 rounded-sm border border-black/15 bg-white text-black w-max block">{t.status}</span>
                      </td>
                      <td className="px-5 py-3.5 tabular-nums">
                        <span className={`text-xs font-semibold ${isStale ? 'text-rose-600' : 'text-black/75'}`}>{formatDuration(ageHours)}</span>
                      </td>
                      <td className="px-5 py-3.5 text-right">
                        {waPhone ? (
                          <a
                            href={`https://wa.me/${waPhone}?text=${encodeURIComponent(getWAReminderMessage(t))}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            onClick={(e) => e.stopPropagation()}
                            className="inline-flex items-center gap-1.5 bg-white hover:border-black text-black border border-black/15 px-2.5 py-1.5 rounded-md text-[10px] font-semibold uppercase tracking-wider transition"
                          >
                            <MessageCircle size={11} /> Kirim WA
                          </a>
                        ) : (
                          <span className="text-[10px] font-medium text-black/35">No HP kosong</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
                {frontDeskQueue.length === 0 && (
                  <tr>
                    <td colSpan={5} className="text-center py-10 text-xs font-medium text-black/40">Antrean kosong — semua terkendali!</td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>

        {/* RIWAYAT TABLE (KLIK BUKA DETAIL) */}
        <div className="bg-white rounded-xl border border-black/10 overflow-hidden">
          <div className="px-5 py-4 border-b border-black/10 flex items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-black">Riwayat Tiket yang Saya Tutup ({monthTitle})</h3>
            <span className="text-xs font-mono font-semibold text-black/70 bg-neutral-100 px-2.5 py-0.5 rounded-sm tabular-nums">{periodTickets.length} tiket</span>
          </div>
          <div className="overflow-auto custom-scrollbar max-h-[55vh] md:max-h-[360px]">
            <table className="w-full min-w-[560px] text-left text-xs">
              <thead className="sticky top-0 bg-neutral-50 z-10 border-b border-black/10">
                <tr className="text-[10px] text-black/45 font-semibold uppercase tracking-[0.12em]">
                  <th className="px-5 py-3">Ticket ID</th>
                  <th className="px-5 py-3">Perangkat &amp; Pelanggan</th>
                  <th className="px-5 py-3">Waktu Penanganan</th>
                  <th className="px-5 py-3">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-black/5">
                {periodTickets.map(t => {
                  const hasTimes = t.createdAt && t.closedAt;
                  const hours = hasTimes ? getFrontDeskHandlingHours(t) : null;
                  return (
                    <tr
                      key={t.id}
                      onClick={() => setDetailTicket(t)}
                      className="hover:bg-neutral-50/80 transition-colors cursor-pointer"
                    >
                      <td className="px-5 py-3.5">
                        <p className="text-xs font-mono font-semibold text-black">{t.id.slice(0, 14)}</p>
                        <p className="text-[11px] text-black/40 mt-0.5 font-mono">{toDateObj(t.closedAt)?.toLocaleDateString('id-ID') || ''}</p>
                      </td>
                      <td className="px-5 py-3.5">
                        <p className="text-xs font-semibold text-black line-clamp-1">{t.productName}</p>
                        <div className="flex flex-wrap gap-1 mt-1">
                          <span className="text-[10px] font-medium text-black/60 uppercase bg-neutral-100 px-1.5 py-0.5 rounded-sm">{t.userName || t.guestName || 'Pelanggan'}</span>
                          {(t.voidCheck || t.status === 'Void') && <span className="text-[10px] font-mono font-bold bg-black text-white px-1.5 py-0.5 rounded-sm">VOID</span>}
                          {t.isWarranty && <span className="text-[10px] font-medium text-black/70 bg-neutral-100 px-1.5 py-0.5 rounded-sm border border-black/10">Garansi</span>}
                        </div>
                      </td>
                      <td className="px-5 py-3.5 tabular-nums">
                        <p className="text-xs font-medium text-black/75">{hours != null ? formatDuration(hours) : '—'}</p>
                      </td>
                      <td className="px-5 py-3.5">
                        <span className="text-[10px] font-semibold uppercase px-2 py-0.5 rounded-sm border border-black/15 bg-white text-black w-max block">{t.status}</span>
                      </td>
                    </tr>
                  );
                })}
                {periodTickets.length === 0 && (
                  <tr>
                    <td colSpan={4} className="text-center py-10 text-xs font-medium text-black/40">Belum ada tiket ditutup pada periode ini</td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {detailTicket && (
        <TicketDrawer
          ticket={detailTicket}
          agent={agent}
          onClose={() => setDetailTicket(null)}
          onOpenFullChat={canOpenChatRoom(agent) ? () => {
            setSelectedChatTicketId(detailTicket.id);
            setDetailTicket(null);
            setActiveTab('admin_chat');
          } : undefined}
        />
      )}
    </div>
  );
}
