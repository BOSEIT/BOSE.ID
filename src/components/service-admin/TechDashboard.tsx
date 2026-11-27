"use client";

import { useState, useEffect, useMemo } from 'react';
import { db } from "@/lib/firebase";
import { collection, query, onSnapshot, where } from 'firebase/firestore';
import {
  Ticket, Wrench, CheckCircle, Timer, CalendarDays,
  ShieldCheck, TrendingUp, Award, Clock, Star, Ban, AlertTriangle, X,
} from 'lucide-react';
import { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer } from 'recharts';
import { isSLABreached } from '@/lib/slaCheck';
import { isCancelledTicket } from '@/lib/serviceBilling';
import { canOpenChatRoom } from '@/lib/serviceRoles';
import TicketDrawer from './TicketDrawer';

const DIFFICULTY_POINTS: Record<number, number> = { 1: 1, 2: 3, 3: 5 };
const DIFFICULTY_LABELS: Record<number, string> = { 1: 'Gampang', 2: 'Sedang', 3: 'Lama' };
const FINISHED_STATUSES = [
  'Completed',
  'Void',
  'Closed',
  'Ready to Pickup',
  'Ready to Ship',
  'Shipped to Store',
  'Arrived at Store',
  'Shipped to Customer',
];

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

interface TechDashboardProps {
  agent: any;
  activeBrandFilter: string;
  setActiveTab: (tab: string) => void;
  setSelectedChatTicketId: (id: string) => void;
  // Dipakai modul Team Performance untuk drill-in performa staff lain.
  targetAgent?: { email: string; name?: string };
  initialMonth?: string;
}

export default function TechDashboard({
  agent,
  activeBrandFilter,
  setActiveTab,
  setSelectedChatTicketId,
  targetAgent,
  initialMonth = '',
}: TechDashboardProps) {
  const viewAgent = targetAgent || agent;
  const isSelf = !targetAgent || targetAgent.email === agent?.email;
  const [tickets, setTickets] = useState<any[]>([]);
  const [brands, setBrands] = useState<any[]>([]);
  const [selectedMonth, setSelectedMonth] = useState(initialMonth);
  const [detailTicket, setDetailTicket] = useState<any | null>(null);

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

    const q = query(collection(db, "tickets"), where("agentEmail", "==", viewAgent.email));
    const unsubTickets = onSnapshot(q, (snapshot) => {
      const fetchedTickets = snapshot.docs
        .map(doc => ({ id: doc.id, ...doc.data() as any }))
        .filter((t: any) => !t.mergedIntoTicketId);
      fetchedTickets.sort((a, b) => (b.updatedAt?.toMillis?.() || 0) - (a.updatedAt?.toMillis?.() || 0));
      setTickets(fetchedTickets);
    }, (err) => console.warn("Supressed tech tickets sync:", err.message));

    const unsubBrands = onSnapshot(collection(db, 'brands'), snap => {
      setBrands(snap.docs.map(d => ({ id: d.id, ...d.data() })));
    }, (err) => console.warn("Supressed tech brands sync:", err.message));

    return () => { unsubTickets(); unsubBrands(); };
  }, [viewAgent?.email]);

  // Filter berdasarkan brand
  const brandFilteredTickets = useMemo(
    () => tickets.filter(t => activeBrandFilterLocal === 'All' || t.brand === activeBrandFilterLocal),
    [tickets, activeBrandFilterLocal]
  );

  // Antrean AKTIF saat ini (lintas bulan — tidak pernah tersembunyi filter bulan)
  const inProgress = brandFilteredTickets.filter(t => ['On Check', 'Approved - Ready to Repair', 'In Repair'].includes(t.status)).length;
  const waitingPart = brandFilteredTickets.filter(t => t.status === 'Waiting Sparepart').length;
  const waitingPricing = brandFilteredTickets.filter(t => t.status === 'Waiting Pricing').length;
  const cancelPerbaikanTickets = brandFilteredTickets.filter(t => t.status === 'Cancel Perbaikan');
  const cancelPerbaikanCount = cancelPerbaikanTickets.length;
  const slaBreachedTickets = brandFilteredTickets.filter(isSLABreached);
  const slaBreachCount = slaBreachedTickets.length;

  // Filter PERIODE (jika selectedMonth kosong = Semua Waktu)
  const periodTickets = useMemo(() => {
    if (!selectedMonth) return brandFilteredTickets;
    return brandFilteredTickets.filter(t =>
      [t.techQueuedAt, t.completedAt, t.createdAt, t.updatedAt].some(v => monthKeyOf(v) === selectedMonth)
    );
  }, [brandFilteredTickets, selectedMonth]);

  const now = new Date();
  const currentMonthKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  const scoreMonthKey = selectedMonth || currentMonthKey;

  const totalAssigned = periodTickets.length;
  const completedTickets = periodTickets.filter(t => !isCancelledTicket(t) && FINISHED_STATUSES.includes(t.status));
  const completed = completedTickets.length;
  const completionRate = totalAssigned > 0 ? Math.round((completed / totalAssigned) * 100) : 0;
  const warrantyCount = periodTickets.filter(t => t.isWarranty).length;
  const priorityCount = periodTickets.filter(t => t.isPriority).length;

  const voidCount = periodTickets.filter(t => t.voidCheck || t.status === 'Void' || t.partDiscontinued).length;
  const ticketsWithDifficulty = periodTickets.filter(t => typeof t.difficulty === 'number' && !t.voidCheck && t.status !== 'Void' && !t.partDiscontinued);
  const difficultyDistribution = [1, 2, 3].map(level => ({
    level,
    label: DIFFICULTY_LABELS[level],
    count: ticketsWithDifficulty.filter(t => t.difficulty === level).length,
  }));

  const weightedScorePeriod = brandFilteredTickets
    .filter(t => typeof t.difficulty === 'number' && !t.voidCheck && t.status !== 'Void' && !t.partDiscontinued && monthKeyOf(t.completedAt) === scoreMonthKey)
    .reduce((sum, t) => sum + (DIFFICULTY_POINTS[t.difficulty] || 0), 0);

  // Kurangi waktu tunggu di luar kendali teknisi (ACC biaya, sparepart, dan pengajuan harga admin).
  const avgTimeByDifficulty = [1, 2, 3].map(level => {
    const withTimes = ticketsWithDifficulty.filter(t => t.difficulty === level && t.techQueuedAt && t.completedAt);
    if (withTimes.length === 0) return { level, label: DIFFICULTY_LABELS[level], avgHours: null as number | null };
    const totalHours = withTimes.reduce((sum, t) => {
      const start = toDateObj(t.techQueuedAt);
      const end = toDateObj(t.completedAt);
      if (!start || !end) return sum;
      const waitingMs = (t.waitingApprovalMs || 0) + (t.waitingSparepartMs || 0) + (t.waitingPricingMs || 0);
      const activeMs = Math.max(0, (end.getTime() - start.getTime()) - waitingMs);
      return sum + activeMs / 3_600_000;
    }, 0);
    return { level, label: DIFFICULTY_LABELS[level], avgHours: totalHours / withTimes.length };
  });

  // Aktivitas 7 hari terakhir (memakai tanggal lokal WIB & mematuhi filter brand)
  const weeklyData = useMemo(() => {
    const days: { label: string; date: string; selesai: number; masuk: number }[] = [];
    const dayNames = ['Min', 'Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab'];
    for (let i = 6; i >= 0; i--) {
      const d = new Date();
      d.setDate(d.getDate() - i);
      const dateStr = toLocalDateStr(d);
      const selesai = brandFilteredTickets.filter(t => {
        if (isCancelledTicket(t) || !FINISHED_STATUSES.includes(t.status)) return false;
        const upd = toDateObj(t.completedAt || t.updatedAt);
        return upd && toLocalDateStr(upd) === dateStr;
      }).length;
      const masuk = brandFilteredTickets.filter(t => {
        const cr = toDateObj(t.techQueuedAt || t.createdAt);
        return cr && toLocalDateStr(cr) === dateStr;
      }).length;
      days.push({ label: i === 0 ? 'Hari ini' : dayNames[d.getDay()], date: dateStr, selesai, masuk });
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
              Service Center · Teknisi
            </p>
            <h1 className="text-[26px] md:text-[32px] font-bold tracking-[-0.03em] text-black leading-tight">
              {isSelf ? 'Performa Saya' : 'Performa Teknisi'}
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
        {/* ALERT CANCEL PERBAIKAN (KLIK BUKA DETAIL) */}
        {cancelPerbaikanCount > 0 && (
          <div className="bg-rose-50/70 border border-rose-300 rounded-xl p-4 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="p-2 bg-rose-600 text-white rounded-lg shrink-0">
                <AlertTriangle size={16} />
              </div>
              <div>
                <h3 className="text-xs font-semibold text-rose-900">
                  Ada {cancelPerbaikanCount} Tiket Cancel Perbaikan
                </h3>
                <p className="text-xs text-rose-700 mt-0.5">
                  Unit dibatalkan — segera copot sparepart yang terpasang lalu konfirmasi di Workspace.
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2 flex-wrap">
              {cancelPerbaikanTickets.slice(0, 3).map(t => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setDetailTicket(t)}
                  className="text-xs font-mono font-semibold bg-white hover:bg-rose-100 text-rose-800 border border-rose-200 px-3 py-1.5 rounded-lg transition"
                >
                  #{t.id.slice(0, 10)} →
                </button>
              ))}
            </div>
          </div>
        )}

        {/* STAT CARDS HAIRLINE GRID (2x4) */}
        <div className="grid grid-cols-2 lg:grid-cols-4 bg-white border border-black/10 rounded-xl overflow-hidden divide-y sm:divide-y-0 sm:divide-x divide-black/10">
          {[
            { label: `Total Tiket (${selectedMonth ? monthTitle : 'Semua'})`, value: totalAssigned, icon: Ticket },
            { label: 'Sedang Dikerjakan (Live)', value: inProgress, icon: Wrench },
            { label: 'Tunggu Part / Harga (Live)', value: waitingPart + waitingPricing, sub: `${waitingPart} part · ${waitingPricing} harga`, icon: Timer },
            { label: 'SLA Breach (Live)', value: slaBreachCount, icon: AlertTriangle, danger: slaBreachCount > 0 },
            { label: `Selesai (${completionRate}%)`, value: completed, icon: CheckCircle },
            { label: `Skor ${selectedMonth ? monthTitle : 'Bulan Ini'}`, value: `${weightedScorePeriod} pts`, icon: Star },
            { label: 'Void / Discontinued', value: voidCount, icon: Ban },
            { label: 'Klaim Garansi / Prioritas', value: `${warrantyCount} / ${priorityCount}`, icon: ShieldCheck },
          ].map(({ label, value, sub, icon: Icon, danger }) => (
            <div key={label} className="p-4 md:p-5 border-b border-black/10 flex flex-col justify-between gap-2">
              <div className="flex items-center justify-between gap-2">
                <p className="text-[10px] font-semibold uppercase tracking-[0.12em] text-black/45 truncate">{label}</p>
                <Icon size={13} className="text-black/35 shrink-0" />
              </div>
              <p className={`text-2xl font-bold tracking-tight tabular-nums leading-tight ${danger ? 'text-rose-600' : 'text-black'}`}>{value}</p>
              {sub && <p className="text-[11px] text-black/50 tabular-nums">{sub}</p>}
            </div>
          ))}
        </div>

        {/* MIDDLE ROW: Completion Rate + Kesulitan + Waktu */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          <div className="bg-white rounded-xl border border-black/10 p-5 flex flex-col justify-center items-center">
            <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-black/45 mb-3">Tingkat Penyelesaian</p>
            <div className="relative w-24 h-24">
              <svg viewBox="0 0 36 36" className="w-full h-full -rotate-90">
                <circle cx="18" cy="18" r="15.9" fill="none" stroke="#f0f0f2" strokeWidth="2.5" />
                <circle
                  cx="18"
                  cy="18"
                  r="15.9"
                  fill="none"
                  stroke="#111111"
                  strokeWidth="2.5"
                  strokeDasharray={`${completionRate} ${100 - completionRate}`}
                  strokeLinecap="round"
                />
              </svg>
              <div className="absolute inset-0 flex flex-col items-center justify-center">
                <span className="text-xl font-bold tracking-tight text-black tabular-nums">{completionRate}%</span>
              </div>
            </div>
            <p className="text-xs text-black/55 font-medium mt-2 tabular-nums">{completed} dari {totalAssigned} tiket selesai</p>
          </div>

          <div className="bg-white rounded-xl border border-black/10 p-5 flex flex-col justify-center gap-3.5">
            <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-black/45">Distribusi Kategori Kesulitan</p>
            {difficultyDistribution.map(({ level, label, count }) => (
              <div key={level}>
                <div className="flex justify-between mb-1.5 text-xs">
                  <span className="font-medium text-black/75">{level} · {label} ({DIFFICULTY_POINTS[level]} pts)</span>
                  <span className="font-semibold text-black tabular-nums">{count}</span>
                </div>
                <div className="h-1.5 bg-neutral-100 rounded-full overflow-hidden">
                  <div
                    className={`h-full rounded-full transition-all ${level === 1 ? 'bg-neutral-400' : level === 2 ? 'bg-neutral-600' : 'bg-black'}`}
                    style={{ width: `${ticketsWithDifficulty.length > 0 ? (count / ticketsWithDifficulty.length) * 100 : 0}%` }}
                  />
                </div>
              </div>
            ))}
            {ticketsWithDifficulty.length === 0 && (
              <p className="text-xs text-black/35 italic">Belum ada tiket dengan kategori kesulitan tercatat.</p>
            )}
          </div>

          <div className="bg-white rounded-xl border border-black/10 p-5 flex flex-col justify-between gap-3">
            <div>
              <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-black/45 mb-3 flex items-center gap-1.5">
                <Clock size={12} /> Rata-rata Waktu Kerja Aktif
              </p>
              <div className="space-y-2.5">
                {avgTimeByDifficulty.map(({ level, label, avgHours }) => (
                  <div key={level} className="flex items-center justify-between text-xs py-1 border-b border-black/5 last:border-b-0">
                    <span className="flex items-center gap-2 font-medium text-black/75">
                      <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${level === 1 ? 'bg-neutral-400' : level === 2 ? 'bg-neutral-600' : 'bg-black'}`} />
                      {level} · {label}
                    </span>
                    <span className="font-semibold text-black tabular-nums">{avgHours != null ? `${avgHours.toFixed(1)} jam` : '—'}</span>
                  </div>
                ))}
              </div>
            </div>
            <p className="text-[11px] text-black/45">*Tidak termasuk waktu tunggu harga, ACC biaya, maupun tunggu sparepart.</p>
          </div>
        </div>

        {/* WEEKLY CHART */}
        <div className="bg-white rounded-xl border border-black/10 p-5">
          <div className="flex items-center justify-between mb-4 flex-wrap gap-2">
            <div>
              <p className="text-sm font-semibold text-black">Aktivitas 7 Hari Terakhir</p>
              <p className="text-xs text-black/50 mt-0.5">Tiket masuk antrean vs selesai diperbaiki per hari (WIB)</p>
            </div>
            <div className="flex items-center gap-4 text-xs font-medium text-black/65">
              <span className="flex items-center gap-1.5"><span className="w-2.5 h-2 rounded-xs bg-black inline-block" />Selesai</span>
              <span className="flex items-center gap-1.5"><span className="w-2.5 h-2 rounded-xs bg-neutral-300 inline-block" />Masuk</span>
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
              <Bar dataKey="masuk" name="Masuk" fill="#D4D4D8" radius={[2, 2, 0, 0]} />
              <Bar dataKey="selesai" name="Selesai" fill="#111111" radius={[2, 2, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>

        {/* RIWAYAT TABLE (KLIK BARIS BUKA DRAWER) */}
        <div className="bg-white rounded-xl border border-black/10 overflow-hidden">
          <div className="px-5 py-4 border-b border-black/10 flex items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-black">Riwayat Tiket ({monthTitle})</h3>
            <span className="text-xs font-mono font-semibold text-black/70 bg-neutral-100 px-2.5 py-0.5 rounded-sm tabular-nums">{periodTickets.length} tiket</span>
          </div>
          <div className="overflow-auto custom-scrollbar max-h-[55vh] md:max-h-[380px]">
            <table className="w-full min-w-[600px] text-left text-xs">
              <thead className="sticky top-0 bg-neutral-50 z-10 border-b border-black/10">
                <tr className="text-[10px] text-black/45 font-semibold uppercase tracking-[0.12em]">
                  <th className="px-5 py-3">Ticket ID</th>
                  <th className="px-5 py-3">Customer</th>
                  <th className="px-5 py-3">Perangkat &amp; Lokasi</th>
                  <th className="px-5 py-3">Catatan Teknisi</th>
                  <th className="px-5 py-3">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-black/5">
                {periodTickets.map(t => {
                  const isCancelPerbaikan = t.status === 'Cancel Perbaikan';
                  const cancelled = isCancelledTicket(t) && !isCancelPerbaikan;
                  const statusLabel = isCancelPerbaikan ? 'Cancel Perbaikan'
                    : cancelled ? 'Dibatalkan'
                    : (t.voidCheck || t.status === 'Void') ? 'Void'
                    : t.partDiscontinued ? 'Part Discontinued'
                    : t.noFaultFound ? 'Unit Aman'
                    : FINISHED_STATUSES.includes(t.status) ? 'Selesai'
                    : t.status;
                  const statusClass = isCancelPerbaikan ? 'bg-rose-50 border-rose-200 text-rose-700 font-semibold'
                    : cancelled ? 'bg-rose-50 border-rose-200 text-rose-700'
                    : (t.voidCheck || t.status === 'Void') ? 'bg-black border-black text-white'
                    : t.partDiscontinued ? 'bg-rose-600 border-rose-600 text-white'
                    : t.noFaultFound ? 'bg-neutral-800 border-neutral-800 text-white'
                    : FINISHED_STATUSES.includes(t.status) ? 'bg-neutral-100 border-black/10 text-black'
                    : 'bg-white border-black/15 text-black/75';

                  return (
                    <tr
                      key={t.id}
                      onClick={() => setDetailTicket(t)}
                      className="hover:bg-neutral-50/80 transition-colors cursor-pointer"
                    >
                      <td className="px-5 py-3.5">
                        <p className="text-xs font-mono font-semibold text-black">{t.id.slice(0, 14)}</p>
                        <p className="text-[11px] text-black/40 mt-0.5 font-mono">{toDateObj(t.updatedAt)?.toLocaleDateString('id-ID') || ''}</p>
                      </td>
                      <td className="px-5 py-3.5">
                        <p className="text-xs font-semibold text-black line-clamp-1">{t.userName || t.guestName || 'Pelanggan'}</p>
                      </td>
                      <td className="px-5 py-3.5">
                        <p className="text-xs font-semibold text-black line-clamp-1">{t.productName}</p>
                        <div className="flex flex-wrap gap-1 mt-1">
                          {t.brand && <span className="text-[10px] font-medium text-black/60 uppercase bg-neutral-100 px-1.5 py-0.5 rounded-sm">{t.brand}</span>}
                          {t.location && <span className="text-[10px] font-medium text-black/65 uppercase border border-black/10 px-1.5 py-0.5 rounded-sm">{t.location}</span>}
                          {t.isWarranty && <span className="text-[10px] font-medium text-black/70 bg-neutral-100 px-1.5 py-0.5 rounded-sm border border-black/10">Garansi</span>}
                          {typeof t.difficulty === 'number' && !t.voidCheck && !t.partDiscontinued && (
                            <span className="text-[10px] font-mono font-medium uppercase px-1.5 py-0.5 rounded-sm border border-black/10 bg-white text-black/75">
                              {t.difficulty} · {DIFFICULTY_LABELS[t.difficulty]}
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="px-5 py-3.5 max-w-[220px]">
                        {t.techNotes
                          ? <p className="text-xs text-black/65 line-clamp-2">&ldquo;{t.techNotes}&rdquo;</p>
                          : <p className="text-xs italic text-black/30">Belum ada diagnosa</p>}
                      </td>
                      <td className="px-5 py-3.5">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className={`text-[10px] font-semibold uppercase px-2 py-0.5 rounded-sm border w-max ${statusClass}`}>{statusLabel}</span>
                          {isSLABreached(t) && (
                            <span className="flex items-center gap-1 text-[10px] font-mono font-semibold uppercase px-2 py-0.5 rounded-sm border border-rose-200 bg-rose-50 text-rose-700" title="Melewati batas SLA">
                              <AlertTriangle size={10} /> SLA
                            </span>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
                {periodTickets.length === 0 && (
                  <tr>
                    <td colSpan={5} className="text-center py-10 text-xs font-medium text-black/40">
                      Belum ada tiket pada periode ini
                    </td>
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
