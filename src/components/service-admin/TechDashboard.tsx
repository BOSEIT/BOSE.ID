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
    <div className="h-full flex flex-col bg-[#F8FAFC] overflow-y-auto custom-scrollbar">
      {/* HEADER */}
      <div className="px-4 md:px-8 pt-5 md:pt-7 pb-4 shrink-0">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div>
            <h1 className="text-xl font-bold text-black flex items-center gap-3">
              <ShieldCheck className="text-indigo-600" size={24} /> {isSelf ? 'Performa Saya' : 'Performa Teknisi'}
            </h1>
            <p className="text-sm text-gray-500 mt-1">
              {viewAgent.name || viewAgent.email.split('@')[0]} · Periode: <b className="text-black">{monthTitle}</b>
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {brands.length > 0 && (
              <select
                value={activeBrandFilterLocal}
                onChange={(e) => setActiveBrandFilterLocal(e.target.value)}
                className="bg-white border border-gray-200 text-gray-700 text-xs font-bold py-2.5 px-3 rounded-xl outline-none focus:border-indigo-500 transition cursor-pointer"
              >
                <option value="All">Semua Merk</option>
                {brands.map(b => <option key={b.id} value={b.name}>{b.name}</option>)}
              </select>
            )}
            <div className="flex items-center gap-2 bg-white px-3 py-2 rounded-xl border border-gray-200">
              <CalendarDays size={14} className="text-gray-400" />
              <input
                type="month"
                value={selectedMonth}
                onChange={(e) => setSelectedMonth(e.target.value)}
                className="bg-transparent text-xs font-bold text-gray-700 outline-none cursor-pointer"
              />
              {selectedMonth && (
                <button
                  type="button"
                  onClick={() => setSelectedMonth('')}
                  title="Tampilkan semua waktu"
                  className="text-gray-400 hover:text-black"
                >
                  <X size={13} />
                </button>
              )}
            </div>
            <button
              type="button"
              onClick={() => setSelectedMonth(selectedMonth === currentMonthKey ? '' : currentMonthKey)}
              className={`px-3 py-2.5 rounded-xl text-xs font-bold border transition ${selectedMonth === currentMonthKey ? 'bg-indigo-50 border-indigo-200 text-indigo-700' : 'bg-white border-gray-200 text-gray-600 hover:text-black'}`}
            >
              {selectedMonth === currentMonthKey ? 'Semua Waktu' : 'Bulan Ini'}
            </button>
          </div>
        </div>
      </div>

      <div className="px-4 md:px-8 pb-8 space-y-5 shrink-0">
        {/* ALERT CANCEL PERBAIKAN (KLIK BUKA DETAIL) */}
        {cancelPerbaikanCount > 0 && (
          <div className="bg-red-50 border-2 border-red-400 rounded-2xl p-4 shadow-2xs flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="p-2.5 bg-red-600 text-white rounded-xl shrink-0">
                <AlertTriangle size={20} />
              </div>
              <div>
                <h3 className="text-sm font-black text-red-800">
                  Ada {cancelPerbaikanCount} Tiket Cancel Perbaikan
                </h3>
                <p className="text-xs text-red-700 mt-0.5">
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
                  className="text-xs font-bold bg-white hover:bg-red-100 text-red-800 border border-red-200 px-3 py-1.5 rounded-xl transition"
                >
                  #{t.id.slice(0, 10)} →
                </button>
              ))}
            </div>
          </div>
        )}

        {/* STAT CARDS: LIVE + PERIODE */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
          {[
            { label: `Total Tiket (${selectedMonth ? monthTitle : 'Semua'})`, value: totalAssigned, icon: Ticket, color: 'bg-blue-50 text-blue-600', border: 'border-gray-200/80' },
            { label: 'Sedang Dikerjakan (Live)', value: inProgress, icon: Wrench, color: 'bg-purple-50 text-purple-600', border: 'border-gray-200/80' },
            { label: 'Tunggu Part / Harga (Live)', value: waitingPart + waitingPricing, sub: `${waitingPart} part · ${waitingPricing} harga`, icon: Timer, color: 'bg-orange-50 text-orange-600', border: 'border-gray-200/80' },
            { label: `SLA Breach (Live)`, value: slaBreachCount, icon: AlertTriangle, color: slaBreachCount > 0 ? 'bg-red-50 text-red-600' : 'bg-gray-100 text-gray-400', border: slaBreachCount > 0 ? 'border-red-300' : 'border-gray-200/80' },
            { label: `Selesai (${completionRate}%)`, value: completed, icon: CheckCircle, color: 'bg-emerald-50 text-emerald-600', border: 'border-gray-200/80' },
            { label: `Skor ${selectedMonth ? monthTitle : 'Bulan Ini'}`, value: `${weightedScorePeriod} pts`, icon: Star, color: 'bg-indigo-50 text-indigo-600', border: 'border-gray-200/80' },
            { label: 'Void / Part Discontinued', value: voidCount, icon: Ban, color: 'bg-slate-100 text-slate-600', border: 'border-gray-200/80' },
            { label: 'Klaim Garansi / Prioritas', value: `${warrantyCount} / ${priorityCount}`, icon: ShieldCheck, color: 'bg-amber-50 text-amber-600', border: 'border-gray-200/80' },
          ].map(({ label, value, sub, icon: Icon, color, border }) => (
            <div key={label} className={`bg-white rounded-2xl border ${border} p-4 flex items-center gap-3.5 shadow-2xs`}>
              <div className={`p-2.5 rounded-xl ${color} shrink-0`}><Icon size={18} /></div>
              <div className="min-w-0">
                <p className="text-[10px] font-bold uppercase tracking-wider text-gray-400 truncate">{label}</p>
                <p className="text-2xl font-black text-black leading-tight">{value}</p>
                {sub && <p className="text-[10px] text-gray-500 mt-0.5">{sub}</p>}
              </div>
            </div>
          ))}
        </div>

        {/* MIDDLE ROW: Completion Rate + Kesulitan + Waktu */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          <div className="bg-white rounded-2xl border border-gray-200/80 p-5 shadow-2xs flex flex-col justify-center items-center">
            <p className="text-[11px] font-bold uppercase tracking-wider text-gray-400 mb-3">Tingkat Penyelesaian</p>
            <div className="relative w-24 h-24">
              <svg viewBox="0 0 36 36" className="w-full h-full -rotate-90">
                <circle cx="18" cy="18" r="15.9" fill="none" stroke="#f3f4f6" strokeWidth="3" />
                <circle
                  cx="18"
                  cy="18"
                  r="15.9"
                  fill="none"
                  stroke="#6366f1"
                  strokeWidth="3"
                  strokeDasharray={`${completionRate} ${100 - completionRate}`}
                  strokeLinecap="round"
                />
              </svg>
              <div className="absolute inset-0 flex flex-col items-center justify-center">
                <span className="text-xl font-black text-black">{completionRate}%</span>
              </div>
            </div>
            <p className="text-xs text-gray-500 font-medium mt-2">{completed} dari {totalAssigned} tiket selesai</p>
          </div>

          <div className="bg-white rounded-2xl border border-gray-200/80 p-5 shadow-2xs flex flex-col justify-center gap-3">
            <p className="text-[11px] font-bold uppercase tracking-wider text-gray-400">Distribusi Kategori Kesulitan</p>
            {difficultyDistribution.map(({ level, label, count }) => (
              <div key={level}>
                <div className="flex justify-between mb-1">
                  <span className="text-xs font-semibold text-gray-700">{level} · {label} ({DIFFICULTY_POINTS[level]} pts)</span>
                  <span className="text-xs font-black text-black">{count}</span>
                </div>
                <div className="h-2 bg-gray-100 rounded-full overflow-hidden">
                  <div
                    className={`h-full rounded-full transition-all ${level === 1 ? 'bg-emerald-500' : level === 2 ? 'bg-amber-400' : 'bg-rose-500'}`}
                    style={{ width: `${ticketsWithDifficulty.length > 0 ? (count / ticketsWithDifficulty.length) * 100 : 0}%` }}
                  />
                </div>
              </div>
            ))}
            {ticketsWithDifficulty.length === 0 && (
              <p className="text-xs text-gray-400 italic">Belum ada tiket dengan kategori kesulitan tercatat.</p>
            )}
          </div>

          <div className="bg-white rounded-2xl border border-gray-200/80 p-5 shadow-2xs flex flex-col justify-between gap-3">
            <div>
              <p className="text-[11px] font-bold uppercase tracking-wider text-gray-400 mb-3 flex items-center gap-1.5">
                <Clock size={12} /> Rata-rata Waktu Kerja Aktif
              </p>
              <div className="space-y-2.5">
                {avgTimeByDifficulty.map(({ level, label, avgHours }) => (
                  <div key={level} className="flex items-center justify-between text-xs py-1 border-b border-gray-50 last:border-b-0">
                    <span className="flex items-center gap-2 font-semibold text-gray-700">
                      <span className={`w-2 h-2 rounded-full shrink-0 ${level === 1 ? 'bg-emerald-500' : level === 2 ? 'bg-amber-400' : 'bg-rose-500'}`} />
                      {level} · {label}
                    </span>
                    <span className="font-black text-black">{avgHours != null ? `${avgHours.toFixed(1)} jam` : '—'}</span>
                  </div>
                ))}
              </div>
            </div>
            <p className="text-[11px] text-gray-400">*Tidak termasuk waktu tunggu harga, ACC biaya, maupun tunggu sparepart.</p>
          </div>
        </div>

        {/* WEEKLY CHART */}
        <div className="bg-white rounded-2xl border border-gray-200/80 p-5 shadow-2xs">
          <div className="flex items-center justify-between mb-4 flex-wrap gap-2">
            <div>
              <p className="text-sm font-black text-black flex items-center gap-2">
                <TrendingUp size={16} className="text-indigo-600" /> Aktivitas 7 Hari Terakhir
              </p>
              <p className="text-xs text-gray-500">Tiket masuk antrean vs selesai diperbaiki per hari (WIB)</p>
            </div>
            <div className="flex items-center gap-4 text-xs font-semibold text-gray-500">
              <span className="flex items-center gap-1.5"><span className="w-3 h-2 rounded-full bg-indigo-500 inline-block" />Selesai</span>
              <span className="flex items-center gap-1.5"><span className="w-3 h-2 rounded-full bg-gray-200 inline-block" />Masuk</span>
            </div>
          </div>
          <ResponsiveContainer width="100%" height={160}>
            <BarChart data={weeklyData} barCategoryGap="30%" barGap={3}>
              <XAxis dataKey="label" tick={{ fontSize: 11, fontWeight: 600, fill: '#6b7280' }} axisLine={false} tickLine={false} />
              <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#9ca3af' }} axisLine={false} tickLine={false} width={24} />
              <Tooltip
                contentStyle={{ background: '#fff', border: '1px solid #e5e7eb', borderRadius: 12, fontSize: 11, fontWeight: 700 }}
                cursor={{ fill: '#f9fafb' }}
              />
              <Bar dataKey="masuk" name="Masuk" fill="#e5e7eb" radius={[4, 4, 0, 0]} />
              <Bar dataKey="selesai" name="Selesai" fill="#6366f1" radius={[4, 4, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>

        {/* RIWAYAT TABLE (KLIK BARIS BUKA DRAWER) */}
        <div className="bg-white rounded-2xl border border-gray-200/80 shadow-2xs overflow-hidden">
          <div className="px-5 py-3.5 border-b border-gray-100 flex items-center justify-between gap-2 bg-gray-50/70">
            <div className="flex items-center gap-2">
              <Award size={16} className="text-gray-500" />
              <h3 className="text-sm font-black text-black">Riwayat Tiket ({monthTitle})</h3>
            </div>
            <span className="text-xs font-bold text-gray-600 bg-white border border-gray-200 px-2.5 py-0.5 rounded-lg">{periodTickets.length} tiket</span>
          </div>
          <div className="overflow-auto custom-scrollbar max-h-[55vh] md:max-h-[380px]">
            <table className="w-full min-w-[600px] text-left text-sm">
              <thead className="sticky top-0 bg-white z-10 border-b border-gray-100">
                <tr className="text-[11px] text-gray-500 font-bold uppercase tracking-wider">
                  <th className="px-5 py-3">Ticket ID</th>
                  <th className="px-5 py-3">Customer</th>
                  <th className="px-5 py-3">Perangkat &amp; Lokasi</th>
                  <th className="px-5 py-3">Catatan Teknisi</th>
                  <th className="px-5 py-3">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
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
                  const statusClass = isCancelPerbaikan ? 'bg-red-100 border-red-300 text-red-800 font-bold'
                    : cancelled ? 'bg-rose-50 border-rose-200 text-rose-700'
                    : (t.voidCheck || t.status === 'Void') ? 'bg-slate-900 border-slate-900 text-white'
                    : t.partDiscontinued ? 'bg-rose-600 border-rose-600 text-white'
                    : t.noFaultFound ? 'bg-teal-600 border-teal-600 text-white'
                    : FINISHED_STATUSES.includes(t.status) ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                    : t.status === 'In Repair' ? 'bg-purple-50 border-purple-200 text-purple-700'
                    : t.status === 'On Check' ? 'bg-blue-50 border-blue-200 text-blue-700'
                    : 'bg-gray-100 border-gray-200 text-gray-700';

                  return (
                    <tr
                      key={t.id}
                      onClick={() => setDetailTicket(t)}
                      className="hover:bg-gray-50 transition-colors cursor-pointer"
                    >
                      <td className="px-5 py-3.5">
                        <p className="text-xs font-mono font-bold text-black">{t.id.slice(0, 14)}</p>
                        <p className="text-[11px] text-gray-400 mt-0.5">{toDateObj(t.updatedAt)?.toLocaleDateString('id-ID') || ''}</p>
                      </td>
                      <td className="px-5 py-3.5">
                        <p className="text-xs font-bold text-gray-900 line-clamp-1">{t.userName || t.guestName || 'Pelanggan'}</p>
                      </td>
                      <td className="px-5 py-3.5">
                        <p className="text-xs font-bold text-gray-900 line-clamp-1">{t.productName}</p>
                        <div className="flex flex-wrap gap-1 mt-1">
                          {t.brand && <span className="text-[10px] font-bold text-gray-500 uppercase bg-gray-100 px-1.5 py-0.5 rounded">{t.brand}</span>}
                          {t.location && <span className="text-[10px] font-bold text-blue-600 uppercase bg-blue-50 px-1.5 py-0.5 rounded">📍 {t.location}</span>}
                          {t.isWarranty && <span className="text-[10px] font-bold text-amber-700 bg-amber-50 px-1.5 py-0.5 rounded border border-amber-200">Garansi</span>}
                          {typeof t.difficulty === 'number' && !t.voidCheck && !t.partDiscontinued && (
                            <span className={`text-[10px] font-bold uppercase px-1.5 py-0.5 rounded border ${t.difficulty === 1 ? 'text-emerald-700 bg-emerald-50 border-emerald-200' : t.difficulty === 2 ? 'text-amber-700 bg-amber-50 border-amber-200' : 'text-rose-700 bg-rose-50 border-rose-200'}`}>
                              {t.difficulty} · {DIFFICULTY_LABELS[t.difficulty]}
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="px-5 py-3.5 max-w-[220px]">
                        {t.techNotes
                          ? <p className="text-xs text-gray-600 line-clamp-2">&ldquo;{t.techNotes}&rdquo;</p>
                          : <p className="text-xs italic text-gray-300">Belum ada diagnosa</p>}
                      </td>
                      <td className="px-5 py-3.5">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className={`text-[10px] font-bold uppercase px-2.5 py-1 rounded-lg border w-max ${statusClass}`}>{statusLabel}</span>
                          {isSLABreached(t) && (
                            <span className="flex items-center gap-1 text-[10px] font-bold uppercase px-2 py-1 rounded-lg border border-red-200 bg-red-50 text-red-600" title="Melewati batas SLA">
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
                    <td colSpan={5} className="text-center py-10 text-xs font-bold text-gray-400">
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
