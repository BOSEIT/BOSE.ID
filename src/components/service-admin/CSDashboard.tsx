"use client";

import { useState, useEffect, useMemo } from 'react';
import { db } from "@/lib/firebase";
import { collection, query, onSnapshot, where } from 'firebase/firestore';
import {
  Ticket, ShieldCheck, Flame, CheckCircle, CalendarDays,
  Headset, TrendingUp, Award, Clock, Users, AlertTriangle, MessageCircle, X,
} from 'lucide-react';
import { getFrontDeskHandlingHours } from '@/lib/teamPerformanceExport';
import { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer } from 'recharts';
import { normalizePhone } from '@/lib/phone';
import { getWAReminderMessage } from '@/lib/waMessage';
import { canOpenChatRoom } from '@/lib/serviceRoles';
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
      query(collection(db, 'tickets'), where('status', 'not-in', ['Cancelled', 'Closed'])),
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
    <div className="h-full flex flex-col bg-[#F8FAFC] overflow-y-auto custom-scrollbar">
      {/* HEADER */}
      <div className="px-4 md:px-8 pt-5 md:pt-7 pb-4 shrink-0">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div>
            <h1 className="text-xl font-bold text-black flex items-center gap-3">
              <Headset className="text-teal-600" size={24} /> {isSelf ? 'Performa Saya (CS)' : 'Performa After Sales'}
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
                className="bg-white border border-gray-200 text-gray-700 text-xs font-bold py-2.5 px-3 rounded-xl outline-none focus:border-teal-500 transition cursor-pointer"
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
              className={`px-3 py-2.5 rounded-xl text-xs font-bold border transition ${selectedMonth === currentMonthKey ? 'bg-teal-50 border-teal-200 text-teal-700' : 'bg-white border-gray-200 text-gray-600 hover:text-black'}`}
            >
              {selectedMonth === currentMonthKey ? 'Semua Waktu' : 'Bulan Ini'}
            </button>
          </div>
        </div>
      </div>

      <div className="px-4 md:px-8 pb-8 space-y-5 shrink-0">
        {/* STAT CARDS */}
        <div className="grid grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-3.5">
          {[
            { label: 'Antrean Front Desk', value: frontDeskQueue.length, icon: Users, color: 'bg-indigo-50 text-indigo-600', border: 'border-gray-200/80' },
            { label: 'Nyangkut >48 Jam', value: staleQueueCount, icon: AlertTriangle, color: staleQueueCount > 0 ? 'bg-red-50 text-red-600' : 'bg-gray-100 text-gray-400', border: staleQueueCount > 0 ? 'border-red-300' : 'border-gray-200/80' },
            { label: `Ditutup (${monthTitle})`, value: totalClosed, icon: CheckCircle, color: 'bg-teal-50 text-teal-600', border: 'border-gray-200/80' },
            { label: 'Ditutup Bulan Ini', value: closedThisMonth, icon: Ticket, color: 'bg-blue-50 text-blue-600', border: 'border-gray-200/80' },
            { label: 'Klaim Garansi', value: warrantyCount, icon: ShieldCheck, color: 'bg-amber-50 text-amber-600', border: 'border-gray-200/80' },
            { label: 'Tiket Prioritas', value: priorityCount, icon: Flame, color: 'bg-rose-50 text-rose-600', border: 'border-gray-200/80' },
          ].map(({ label, value, icon: Icon, color, border }) => (
            <div key={label} className={`bg-white rounded-2xl border ${border} p-4 flex items-center gap-3.5 shadow-2xs`}>
              <div className={`p-2.5 rounded-xl ${color} shrink-0`}><Icon size={18} /></div>
              <div className="min-w-0">
                <p className="text-[10px] font-bold uppercase tracking-wider text-gray-400 truncate">{label}</p>
                <p className="text-2xl font-black text-black leading-tight">{value}</p>
              </div>
            </div>
          ))}
        </div>

        {/* MIDDLE ROW */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          <div className="bg-white rounded-2xl border border-gray-200/80 p-5 shadow-2xs flex flex-col justify-center items-center">
            <p className="text-[11px] font-bold uppercase tracking-wider text-gray-400 mb-2 flex items-center gap-1.5">
              <Clock size={12} /> Rata-rata Penanganan CS
            </p>
            <p className="text-3xl font-black text-black">{avgHandlingHours != null ? formatDuration(avgHandlingHours) : '—'}</p>
            <p className="text-xs text-gray-500 mt-2">{ticketsWithHandlingTime.length} dari {totalClosed} tiket tercatat waktunya</p>
          </div>

          <div className="bg-white rounded-2xl border border-gray-200/80 p-5 shadow-2xs flex flex-col justify-center gap-3">
            <p className="text-[11px] font-bold uppercase tracking-wider text-gray-400">Komposisi Tiket Ditutup</p>
            {[
              { label: 'Klaim Garansi', val: warrantyCount, total: totalClosed, color: 'bg-amber-400' },
              { label: 'Prioritas', val: priorityCount, total: totalClosed, color: 'bg-rose-400' },
            ].map(({ label, val, total, color }) => (
              <div key={label}>
                <div className="flex justify-between mb-1">
                  <span className="text-xs font-semibold text-gray-700">{label}</span>
                  <span className="text-xs font-black text-black">{val} ({total > 0 ? Math.round((val / total) * 100) : 0}%)</span>
                </div>
                <div className="h-2 bg-gray-100 rounded-full overflow-hidden">
                  <div className={`h-full ${color} rounded-full transition-all`} style={{ width: `${total > 0 ? (val / total) * 100 : 0}%` }} />
                </div>
              </div>
            ))}
          </div>

          <div className="bg-white rounded-2xl border border-gray-200/80 p-5 shadow-2xs flex flex-col gap-2.5">
            <p className="text-[11px] font-bold uppercase tracking-wider text-gray-400">Status Akhir Ditutup</p>
            {['Closed', 'Ready to Pickup', 'Ready to Ship', 'Shipped to Customer', 'Cancelled'].map(s => {
              const cnt = periodTickets.filter(t => t.status === s).length;
              return (
                <div key={s} className="flex items-center justify-between text-xs">
                  <span className="flex items-center gap-2 font-semibold text-gray-700">
                    <span className={`w-2 h-2 rounded-full shrink-0 ${s === 'Cancelled' ? 'bg-rose-400' : 'bg-teal-500'}`} />
                    {s}
                  </span>
                  <span className="font-black text-black">{cnt}</span>
                </div>
              );
            })}
          </div>
        </div>

        {/* WEEKLY CHART */}
        <div className="bg-white rounded-2xl border border-gray-200/80 p-5 shadow-2xs">
          <div className="flex items-center justify-between mb-4">
            <div>
              <p className="text-sm font-black text-black flex items-center gap-2">
                <TrendingUp size={16} className="text-teal-600" /> Aktivitas 7 Hari Terakhir
              </p>
              <p className="text-xs text-gray-500">Tiket ditutup per hari (WIB)</p>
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
              <Bar dataKey="ditutup" name="Ditutup" fill="#0d9488" radius={[4, 4, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>

        {/* ANTREAN FRONT DESK (KLIK BUKA DETAIL) */}
        <div className="bg-white rounded-2xl border border-gray-200/80 shadow-2xs overflow-hidden">
          <div className="px-5 py-3.5 border-b border-gray-100 flex items-center justify-between gap-2 bg-gray-50/70">
            <div className="flex items-center gap-2">
              <Users size={16} className="text-gray-500" />
              <h3 className="text-sm font-black text-black">Antrean Front Desk Bersama</h3>
            </div>
            <span className="text-xs font-bold text-gray-600 bg-white border border-gray-200 px-2.5 py-0.5 rounded-lg">{frontDeskQueue.length} tiket</span>
          </div>
          <div className="overflow-auto custom-scrollbar max-h-[55vh] md:max-h-[360px]">
            <table className="w-full min-w-[580px] text-left text-sm">
              <thead className="sticky top-0 bg-white z-10 border-b border-gray-100">
                <tr className="text-[11px] text-gray-500 font-bold uppercase tracking-wider">
                  <th className="px-5 py-3">Ticket ID</th>
                  <th className="px-5 py-3">Perangkat &amp; Pelanggan</th>
                  <th className="px-5 py-3">Status</th>
                  <th className="px-5 py-3">Sudah Menunggu</th>
                  <th className="px-5 py-3 text-right">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {frontDeskQueue.map(t => {
                  const ageHours = getStageAgeHours(t);
                  const isStale = ageHours >= 48;
                  const waPhone = t.phone ? normalizePhone(t.phone) : '';
                  return (
                    <tr
                      key={t.id}
                      onClick={() => setDetailTicket(t)}
                      className="hover:bg-gray-50 transition-colors cursor-pointer"
                    >
                      <td className="px-5 py-3.5">
                        <p className="text-xs font-mono font-bold text-black">{t.id.slice(0, 14)}</p>
                      </td>
                      <td className="px-5 py-3.5">
                        <p className="text-xs font-bold text-gray-900 line-clamp-1">{t.productName}</p>
                        <div className="flex flex-wrap gap-1 mt-1">
                          <span className="text-[10px] font-bold text-gray-500 uppercase bg-gray-100 px-1.5 py-0.5 rounded">{t.userName || t.guestName || 'Pelanggan'}</span>
                          {(t.voidCheck || t.status === 'Void') && <span className="text-[10px] font-bold bg-slate-900 text-white px-1.5 py-0.5 rounded">VOID</span>}
                          {t.brand && <span className="text-[10px] font-bold text-gray-500 uppercase bg-gray-100 px-1.5 py-0.5 rounded">{t.brand}</span>}
                        </div>
                      </td>
                      <td className="px-5 py-3.5">
                        <span className="text-[10px] font-bold uppercase px-2.5 py-1 rounded-lg border w-max block bg-indigo-50 border-indigo-200 text-indigo-700">{t.status}</span>
                      </td>
                      <td className="px-5 py-3.5">
                        <span className={`text-xs font-bold ${isStale ? 'text-rose-600' : 'text-gray-700'}`}>{formatDuration(ageHours)}</span>
                      </td>
                      <td className="px-5 py-3.5 text-right">
                        {waPhone ? (
                          <a
                            href={`https://wa.me/${waPhone}?text=${encodeURIComponent(getWAReminderMessage(t))}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            onClick={(e) => e.stopPropagation()}
                            className="inline-flex items-center gap-1.5 bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200 px-2.5 py-1.5 rounded-lg text-[10px] font-bold uppercase tracking-wider transition"
                          >
                            <MessageCircle size={11} /> Kirim WA
                          </a>
                        ) : (
                          <span className="text-[10px] font-semibold text-gray-400">No HP kosong</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
                {frontDeskQueue.length === 0 && (
                  <tr>
                    <td colSpan={5} className="text-center py-10 text-xs font-bold text-gray-400">Antrean kosong — semua terkendali!</td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>

        {/* RIWAYAT TABLE (KLIK BUKA DETAIL) */}
        <div className="bg-white rounded-2xl border border-gray-200/80 shadow-2xs overflow-hidden">
          <div className="px-5 py-3.5 border-b border-gray-100 flex items-center justify-between gap-2 bg-gray-50/70">
            <div className="flex items-center gap-2">
              <Award size={16} className="text-gray-500" />
              <h3 className="text-sm font-black text-black">Riwayat Tiket yang Saya Tutup ({monthTitle})</h3>
            </div>
            <span className="text-xs font-bold text-gray-600 bg-white border border-gray-200 px-2.5 py-0.5 rounded-lg">{periodTickets.length} tiket</span>
          </div>
          <div className="overflow-auto custom-scrollbar max-h-[55vh] md:max-h-[360px]">
            <table className="w-full min-w-[560px] text-left text-sm">
              <thead className="sticky top-0 bg-white z-10 border-b border-gray-100">
                <tr className="text-[11px] text-gray-500 font-bold uppercase tracking-wider">
                  <th className="px-5 py-3">Ticket ID</th>
                  <th className="px-5 py-3">Perangkat &amp; Pelanggan</th>
                  <th className="px-5 py-3">Waktu Penanganan</th>
                  <th className="px-5 py-3">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {periodTickets.map(t => {
                  const hasTimes = t.createdAt && t.closedAt;
                  const hours = hasTimes ? getFrontDeskHandlingHours(t) : null;
                  return (
                    <tr
                      key={t.id}
                      onClick={() => setDetailTicket(t)}
                      className="hover:bg-gray-50 transition-colors cursor-pointer"
                    >
                      <td className="px-5 py-3.5">
                        <p className="text-xs font-mono font-bold text-black">{t.id.slice(0, 14)}</p>
                        <p className="text-[11px] text-gray-400 mt-0.5">{toDateObj(t.closedAt)?.toLocaleDateString('id-ID') || ''}</p>
                      </td>
                      <td className="px-5 py-3.5">
                        <p className="text-xs font-bold text-gray-900 line-clamp-1">{t.productName}</p>
                        <div className="flex flex-wrap gap-1 mt-1">
                          <span className="text-[10px] font-bold text-gray-500 uppercase bg-gray-100 px-1.5 py-0.5 rounded">{t.userName || t.guestName || 'Pelanggan'}</span>
                          {(t.voidCheck || t.status === 'Void') && <span className="text-[10px] font-bold bg-slate-900 text-white px-1.5 py-0.5 rounded">VOID</span>}
                          {t.isWarranty && <span className="text-[10px] font-bold text-amber-700 bg-amber-50 px-1.5 py-0.5 rounded border border-amber-200">Garansi</span>}
                        </div>
                      </td>
                      <td className="px-5 py-3.5">
                        <p className="text-xs font-semibold text-gray-700">{hours != null ? formatDuration(hours) : '—'}</p>
                      </td>
                      <td className="px-5 py-3.5">
                        <span className="text-[10px] font-bold uppercase px-2.5 py-1 rounded-lg border w-max block bg-teal-50 border-teal-200 text-teal-700">{t.status}</span>
                      </td>
                    </tr>
                  );
                })}
                {periodTickets.length === 0 && (
                  <tr>
                    <td colSpan={4} className="text-center py-10 text-xs font-bold text-gray-400">Belum ada tiket ditutup pada periode ini</td>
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
