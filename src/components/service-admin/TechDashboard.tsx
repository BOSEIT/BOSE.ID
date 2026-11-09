"use client";

import { useState, useEffect } from 'react';
import { db } from "@/lib/firebase";
import { collection, query, onSnapshot, where } from 'firebase/firestore';
import { Ticket, Wrench, CheckCircle, Timer, Download, CalendarDays, ShieldCheck, TrendingUp, Award, Clock, Star, Ban, AlertTriangle } from 'lucide-react';
import toast from 'react-hot-toast';
import * as XLSX from 'xlsx';
import { techExportRow } from '@/lib/teamPerformanceExport';
import { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer } from 'recharts';
import { isSLABreached } from '@/lib/slaCheck';

const DIFFICULTY_POINTS: Record<number, number> = { 1: 1, 2: 3, 3: 5 };
const DIFFICULTY_LABELS: Record<number, string> = { 1: 'Gampang', 2: 'Sedang', 3: 'Lama' };

interface TechDashboardProps {
  agent: any;
  activeBrandFilter: string;
  setActiveTab: (tab: string) => void;
  setSelectedChatTicketId: (id: string) => void;
  // Kalau dikasih, dashboard nampilin performa staff ini alih-alih staff yang
  // lagi login — dipakai modul Team Performance buat "intip" dashboard orang lain.
  targetAgent?: { email: string; name?: string };
}

export default function TechDashboard({ agent, activeBrandFilter, targetAgent }: TechDashboardProps) {
  const viewAgent = targetAgent || agent;
  const isSelf = !targetAgent || targetAgent.email === agent?.email;
  const [tickets, setTickets] = useState<any[]>([]);
  const [brands, setBrands] = useState<any[]>([]); 
  const [exportMonth, setExportMonth] = useState('');
  
  const [activeBrandFilterLocal, setActiveBrandFilterLocal] = useState(() => {
    return localStorage.getItem('dashboardBrandFilter') || 'All';
  });

  useEffect(() => {
    localStorage.setItem('dashboardBrandFilter', activeBrandFilterLocal);
  }, [activeBrandFilterLocal]);

  useEffect(() => {
    if (!viewAgent?.email) return; // [+] GUARD: Tunggu sampai agent tersedia

    // [+] EFISIENSI: dashboard ini cuma nampilin statistik milik teknisi ini sendiri,
    // jadi query-nya di-scope by agentEmail biar ga narik seluruh tiket toko.
    const q = query(collection(db, "tickets"), where("agentEmail", "==", viewAgent.email));
    const unsubTickets = onSnapshot(q, (snapshot) => {
      let fetchedTickets = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() as any }));
      fetchedTickets.sort((a, b) => (b.updatedAt?.toMillis() || 0) - (a.updatedAt?.toMillis() || 0));
      setTickets(fetchedTickets);
    }, (err) => console.warn("Supressed tech tickets sync:", err.message));

    const unsubBrands = onSnapshot(collection(db, 'brands'), snap => {
      setBrands(snap.docs.map(d => ({ id: d.id, ...d.data() })));
    }, (err) => console.warn("Supressed tech brands sync:", err.message));

    return () => { unsubTickets(); unsubBrands(); };
  }, [viewAgent?.email]); // [+] Tambahkan agent sebagai dependency

  const myTickets = tickets; // sudah di-scope by agentEmail lewat query
  const filteredTickets = myTickets.filter(t => activeBrandFilterLocal === 'All' || t.brand === activeBrandFilterLocal);
  
  const totalAssigned = filteredTickets.length;
  const inProgress = filteredTickets.filter(t => ['On Check', 'Approved - Ready to Repair', 'In Repair'].includes(t.status)).length;
  const waitingPart = filteredTickets.filter(t => t.status === 'Waiting Sparepart').length;
  // [+] Dulu numpang di 'waitingPart' — sekarang statusnya sendiri ('Waiting Pricing'),
  // jadi kelihatan jelas mana yang beneran nunggu part fisik vs nunggu Admin ngajuin harga.
  const waitingPricing = filteredTickets.filter(t => t.status === 'Waiting Pricing').length;
  const cancelPerbaikanTickets = filteredTickets.filter(t => t.status === 'Cancel Perbaikan');
  const cancelPerbaikanCount = cancelPerbaikanTickets.length;
  const completed = filteredTickets.filter(t => ['Completed', 'Closed', 'Ready to Pickup', 'Ready to Ship', 'Shipped to Store', 'Arrived at Store'].includes(t.status)).length;
  const completionRate = totalAssigned > 0 ? Math.round((completed / totalAssigned) * 100) : 0;
  const warrantyCount = filteredTickets.filter(t => t.isWarranty).length;
  const priorityCount = filteredTickets.filter(t => t.isPriority).length;
  // SLA breach — tiket AKTIF teknisi ini yang udah lewat ambang batas (sama
  // persis definisinya kayak Order Management), biar teknisi juga langsung
  // liat kalau ada tiketnya sendiri yang udah "telat", bukan cuma admin.
  const slaBreachedTickets = filteredTickets.filter(isSLABreached);
  const slaBreachCount = slaBreachedTickets.length;

  // Tiket yang punya kategori kesulitan (ditutup lewat alur baru) — tiket lama
  // sebelum fitur ini ada nggak punya field ini, jadi otomatis dikecualikan.
  // Void (dicek, ternyata nggak ada kerusakan) dan Part Discontinued (sparepart
  // nggak tersedia) juga dikecualikan dari skor/distribusi kesulitan — keduanya
  // otomatis kategori 1 tapi bukan repair beneran, jangan sampai nyampur/ngangkat
  // skor kayak perbaikan asli kategori Gampang.
  const voidCount = filteredTickets.filter(t => t.voidCheck).length;
  const ticketsWithDifficulty = filteredTickets.filter(t => typeof t.difficulty === 'number' && !t.voidCheck && !t.partDiscontinued);
  const difficultyDistribution = [1, 2, 3].map(level => ({
    level, label: DIFFICULTY_LABELS[level],
    count: ticketsWithDifficulty.filter(t => t.difficulty === level).length,
  }));

  const now = new Date();
  const currentMonthKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  const monthKeyOf = (val: any) => {
    const d = val?.toDate ? val.toDate() : val ? new Date(val) : null;
    return d ? `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}` : null;
  };
  const weightedScoreThisMonth = ticketsWithDifficulty
    .filter(t => monthKeyOf(t.completedAt) === currentMonthKey)
    .reduce((sum, t) => sum + (DIFFICULTY_POINTS[t.difficulty] || 0), 0);

  // Rentang techQueuedAt -> completedAt suka kepotong lama nunggu ACC biaya dari
  // pelanggan (waitingApprovalMs) atau nunggu sparepart datang (waitingSparepartMs)
  // — dua-duanya di luar kendali teknisi, jadi dikurangin biar yang keukur cuma
  // waktu kerja teknisi beneran. Tiket lama (sebelum field ini ada) nilainya 0,
  // otomatis balik ke perhitungan lama (durasi penuh) tanpa perlu migrasi data.
  const avgTimeByDifficulty = [1, 2, 3].map(level => {
    const withTimes = ticketsWithDifficulty.filter(t => t.difficulty === level && t.techQueuedAt && t.completedAt);
    if (withTimes.length === 0) return { level, label: DIFFICULTY_LABELS[level], avgHours: null as number | null };
    const totalHours = withTimes.reduce((sum, t) => {
      const start = t.techQueuedAt.toDate ? t.techQueuedAt.toDate() : new Date(t.techQueuedAt);
      const end = t.completedAt.toDate ? t.completedAt.toDate() : new Date(t.completedAt);
      const waitingMs = (t.waitingApprovalMs || 0) + (t.waitingSparepartMs || 0);
      const activeMs = Math.max(0, (end.getTime() - start.getTime()) - waitingMs);
      return sum + activeMs / 3_600_000;
    }, 0);
    return { level, label: DIFFICULTY_LABELS[level], avgHours: totalHours / withTimes.length };
  });

  // Weekly chart: berapa tiket selesai per hari, 7 hari terakhir
  const weeklyData = (() => {
    const days: { label: string; date: string; selesai: number; masuk: number }[] = [];
    const dayNames = ['Min', 'Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab'];
    for (let i = 6; i >= 0; i--) {
      const d = new Date();
      d.setDate(d.getDate() - i);
      const dateStr = d.toISOString().slice(0, 10);
      const selesai = myTickets.filter(t => {
        if (!['Completed', 'Closed', 'Ready to Pickup', 'Ready to Ship', 'Shipped to Store', 'Arrived at Store'].includes(t.status)) return false;
        // Pakai completedAt (kapan teknisi beneran kelar) — bukan updatedAt, yang
        // ke-overwrite belakangan pas Front Desk baru sempat proses "Set Ready".
        const raw = t.completedAt || t.updatedAt;
        const upd = raw?.toDate ? raw.toDate() : raw ? new Date(raw) : null;
        return upd && upd.toISOString().slice(0, 10) === dateStr;
      }).length;
      const masuk = myTickets.filter(t => {
        const cr = t.createdAt?.toDate ? t.createdAt.toDate() : t.createdAt ? new Date(t.createdAt) : null;
        return cr && cr.toISOString().slice(0, 10) === dateStr;
      }).length;
      days.push({ label: i === 0 ? 'Hari ini' : dayNames[d.getDay()], date: dateStr, selesai, masuk });
    }
    return days;
  })();

  const handleExportExcel = () => {
    const ticketsToExport = filteredTickets.filter(t => {
      if (!exportMonth) return true; 
      if (!t.updatedAt) return false;
      const date = t.updatedAt.toDate ? t.updatedAt.toDate() : new Date(t.updatedAt);
      const ticketMonthStr = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
      return ticketMonthStr === exportMonth;
    });

    if (ticketsToExport.length === 0) {
      toast.error("Tidak ada data pengerjaan di bulan tersebut.");
      return;
    }

    const dataForExcel = ticketsToExport.map((t, index) => techExportRow(t, index));

    const worksheet = XLSX.utils.json_to_sheet(dataForExcel);
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, "Kinerja Teknisi");

    const wscols = [{wch: 5}, {wch: 18}, {wch: 22}, {wch: 14}, {wch: 18}, {wch: 15}, {wch: 25}, {wch: 15}, {wch: 35}, {wch: 35}, {wch: 20}, {wch: 25}, {wch: 14}, {wch: 16}, {wch: 16}, {wch: 12}];
    worksheet['!cols'] = wscols;

    const fileName = `Kinerja_${viewAgent.email.split('@')[0]}_${activeBrandFilterLocal}_${exportMonth || 'Semua_Waktu'}.xlsx`;
    XLSX.writeFile(workbook, fileName);
    toast.success(`Laporan Kinerja berhasil diunduh!`);
  };

  return (
    <div className="h-full flex flex-col bg-[#F8FAFC] overflow-y-auto custom-scrollbar">
      {/* HEADER */}
      <div className="px-8 pt-8 pb-6 shrink-0">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-black uppercase tracking-widest text-black flex items-center gap-3">
              <ShieldCheck className="text-indigo-600" size={24}/> {isSelf ? 'My Performance' : 'Performa Teknisi'}
            </h1>
            <p className="text-xs text-gray-500 mt-1 font-bold uppercase tracking-widest">
              {viewAgent.name || viewAgent.email.split('@')[0]} · Produktivitas & Riwayat Pengerjaan
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <select value={activeBrandFilterLocal} onChange={(e) => setActiveBrandFilterLocal(e.target.value)} className="bg-white border border-gray-200 text-gray-700 text-xs font-bold py-2.5 px-3 rounded-xl outline-none focus:border-indigo-500 transition cursor-pointer">
              <option value="All">Semua Merk</option>
              {brands.map(b => <option key={b.id} value={b.name}>{b.name}</option>)}
            </select>
            <div className="flex items-center gap-2 bg-white px-3 py-2.5 rounded-xl border border-gray-200">
              <CalendarDays size={14} className="text-gray-400" />
              <input type="month" value={exportMonth} onChange={(e) => setExportMonth(e.target.value)} className="bg-transparent text-xs font-bold text-gray-700 outline-none cursor-pointer" />
            </div>
            <button onClick={handleExportExcel} className="flex items-center gap-2 bg-indigo-600 hover:bg-indigo-700 text-white px-4 py-2.5 rounded-xl text-[11px] font-bold uppercase tracking-widest transition active:scale-95">
              <Download size={14}/> Export
            </button>
          </div>
        </div>
      </div>

      <div className="px-8 pb-8 space-y-6 shrink-0">
        {/* ALERT CANCEL PERBAIKAN */}
        {cancelPerbaikanCount > 0 && (
          <div className="bg-red-50 border-2 border-red-500 rounded-2xl p-5 shadow-sm flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <div className="p-3 bg-red-600 text-white rounded-xl shadow shrink-0">
                <AlertTriangle size={24} />
              </div>
              <div>
                <h3 className="text-sm font-black text-red-800 uppercase tracking-widest flex items-center gap-2">
                  ⚠️ Perhatian: Ada {cancelPerbaikanCount} Tiket Cancel Perbaikan!
                </h3>
                <p className="text-xs font-bold text-red-600 mt-0.5">
                  Unit dibatalkan customer / After Sales. Harap segera copot sparepart yang sempat dipasang, lalu konfirmasi di Kanban Teknisi.
                </p>
              </div>
            </div>
            <span className="text-[10px] font-black uppercase tracking-widest bg-red-600 text-white px-3 py-1.5 rounded-lg shrink-0">
              {cancelPerbaikanCount} Unit Perlu Dicopot
            </span>
          </div>
        )}

        {/* STAT CARDS */}
        <div className="grid grid-cols-2 lg:grid-cols-4 xl:grid-cols-8 gap-4">
          {[
            { label: 'Total Tiket', value: totalAssigned, icon: Ticket, color: 'bg-blue-50 text-blue-600', border: 'border-blue-100' },
            { label: 'Sedang Dikerjakan', value: inProgress, icon: Wrench, color: 'bg-purple-50 text-purple-600', border: 'border-purple-100' },
            { label: 'Tunggu Sparepart', value: waitingPart, icon: Timer, color: 'bg-orange-50 text-orange-600', border: 'border-orange-100' },
            { label: 'Tunggu Harga', value: waitingPricing, icon: Timer, color: 'bg-amber-50 text-amber-600', border: 'border-amber-100' },
            { label: 'Selesai', value: completed, icon: CheckCircle, color: 'bg-emerald-50 text-emerald-600', border: 'border-emerald-100' },
            { label: 'Skor Bulan Ini', value: weightedScoreThisMonth, icon: Star, color: 'bg-indigo-50 text-indigo-600', border: 'border-indigo-100' },
            { label: 'Tiket Void', value: voidCount, icon: Ban, color: 'bg-slate-50 text-slate-600', border: 'border-slate-200' },
            { label: 'SLA Breach', value: slaBreachCount, icon: AlertTriangle, color: slaBreachCount > 0 ? 'bg-red-50 text-red-600' : 'bg-slate-50 text-slate-400', border: slaBreachCount > 0 ? 'border-red-200' : 'border-slate-200' },
          ].map(({ label, value, icon: Icon, color, border }) => (
            <div key={label} className={`bg-white rounded-2xl border ${border} p-5 flex items-center gap-4 shadow-sm`}>
              <div className={`p-3 rounded-xl ${color} shrink-0`}><Icon size={20}/></div>
              <div>
                <p className="text-[10px] font-black uppercase tracking-widest text-gray-400 mb-0.5">{label}</p>
                <p className="text-3xl font-black text-black leading-none">{value}</p>
              </div>
            </div>
          ))}
        </div>

        {/* MIDDLE ROW: Completion Rate + Breakdown pills */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          {/* Completion Rate */}
          <div className="bg-white rounded-2xl border border-gray-100 p-6 shadow-sm flex flex-col justify-center items-center">
            <p className="text-[10px] font-black uppercase tracking-widest text-gray-400 mb-3">Completion Rate</p>
            <div className="relative w-28 h-28">
              <svg viewBox="0 0 36 36" className="w-full h-full -rotate-90">
                <circle cx="18" cy="18" r="15.9" fill="none" stroke="#f3f4f6" strokeWidth="3"/>
                <circle cx="18" cy="18" r="15.9" fill="none" stroke="#6366f1" strokeWidth="3"
                  strokeDasharray={`${completionRate} ${100 - completionRate}`} strokeLinecap="round"/>
              </svg>
              <div className="absolute inset-0 flex flex-col items-center justify-center">
                <span className="text-2xl font-black text-black">{completionRate}%</span>
              </div>
            </div>
            <p className="text-[10px] text-gray-400 font-bold mt-2">{completed} dari {totalAssigned} tiket selesai</p>
          </div>

          {/* Breakdown pills */}
          <div className="bg-white rounded-2xl border border-gray-100 p-6 shadow-sm flex flex-col justify-center gap-3">
            <p className="text-[10px] font-black uppercase tracking-widest text-gray-400 mb-1">Komposisi Tiket</p>
            {[
              { label: 'Klaim Garansi', val: warrantyCount, total: totalAssigned, color: 'bg-amber-400' },
              { label: 'Prioritas', val: priorityCount, total: totalAssigned, color: 'bg-red-400' },
              { label: 'Selesai', val: completed, total: totalAssigned, color: 'bg-emerald-400' },
            ].map(({ label, val, total, color }) => (
              <div key={label}>
                <div className="flex justify-between mb-1">
                  <span className="text-[10px] font-bold text-gray-600">{label}</span>
                  <span className="text-[10px] font-black text-gray-800">{val}</span>
                </div>
                <div className="h-1.5 bg-gray-100 rounded-full overflow-hidden">
                  <div className={`h-full ${color} rounded-full transition-all`} style={{ width: `${total > 0 ? (val / total) * 100 : 0}%` }}/>
                </div>
              </div>
            ))}
          </div>

          {/* Active status snapshot */}
          <div className="bg-white rounded-2xl border border-gray-100 p-6 shadow-sm flex flex-col gap-3">
            <p className="text-[10px] font-black uppercase tracking-widest text-gray-400 mb-1">Status Sekarang</p>
            {[
              { s: 'In Queue', label: 'Antrean', color: 'bg-gray-400' },
              { s: 'On Check', label: 'Dicek', color: 'bg-blue-400' },
              { s: 'In Repair', label: 'Diperbaiki', color: 'bg-purple-400' },
              { s: 'Waiting Sparepart', label: 'Tunggu Part', color: 'bg-orange-400' },
            ].map(({ s, label, color }) => {
              const cnt = filteredTickets.filter(t => t.status === s).length;
              return (
                <div key={s} className="flex items-center gap-2">
                  <div className={`w-2 h-2 rounded-full shrink-0 ${color}`}/>
                  <span className="text-[11px] font-bold text-gray-700 flex-1">{label}</span>
                  <span className="text-[11px] font-black text-black">{cnt}</span>
                </div>
              );
            })}
          </div>
        </div>

        {/* KATEGORI KESULITAN */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="bg-white rounded-2xl border border-gray-100 p-6 shadow-sm flex flex-col justify-center gap-3">
            <p className="text-[10px] font-black uppercase tracking-widest text-gray-400 mb-1">Distribusi Kategori Kesulitan</p>
            {difficultyDistribution.map(({ level, label, count }) => (
              <div key={level}>
                <div className="flex justify-between mb-1">
                  <span className="text-[10px] font-bold text-gray-600">{level} · {label}</span>
                  <span className="text-[10px] font-black text-gray-800">{count}</span>
                </div>
                <div className="h-1.5 bg-gray-100 rounded-full overflow-hidden">
                  <div
                    className={`h-full rounded-full transition-all ${level === 1 ? 'bg-emerald-400' : level === 2 ? 'bg-amber-400' : 'bg-red-400'}`}
                    style={{ width: `${ticketsWithDifficulty.length > 0 ? (count / ticketsWithDifficulty.length) * 100 : 0}%` }}
                  />
                </div>
              </div>
            ))}
            {ticketsWithDifficulty.length === 0 && (
              <p className="text-[10px] text-gray-300 italic">Belum ada tiket dengan kategori tercatat.</p>
            )}
          </div>

          <div className="bg-white rounded-2xl border border-gray-100 p-6 shadow-sm flex flex-col gap-3">
            <p className="text-[10px] font-black uppercase tracking-widest text-gray-400 mb-1 flex items-center gap-1.5"><Clock size={12}/> Rata-rata Waktu Penyelesaian</p>
            {avgTimeByDifficulty.map(({ level, label, avgHours }) => (
              <div key={level} className="flex items-center gap-2">
                <div className={`w-2 h-2 rounded-full shrink-0 ${level === 1 ? 'bg-emerald-400' : level === 2 ? 'bg-amber-400' : 'bg-red-400'}`}/>
                <span className="text-[11px] font-bold text-gray-700 flex-1">{level} · {label}</span>
                <span className="text-[11px] font-black text-black">{avgHours != null ? `${avgHours.toFixed(1)} jam` : '—'}</span>
              </div>
            ))}
            <p className="text-[9px] text-gray-300 mt-1">*Tidak termasuk waktu nunggu ACC biaya & sparepart. Tiket yang ditutup sebelum fitur kategori ini aktif belum tercatat waktunya.</p>
          </div>
        </div>

        {/* WEEKLY CHART */}
        <div className="bg-white rounded-2xl border border-gray-100 p-6 shadow-sm">
          <div className="flex items-center justify-between mb-6">
            <div>
              <p className="text-sm font-black uppercase tracking-widest text-black flex items-center gap-2">
                <TrendingUp size={16} className="text-indigo-500"/> Aktivitas 7 Hari Terakhir
              </p>
              <p className="text-[10px] text-gray-400 font-bold mt-0.5">Tiket masuk vs selesai per hari</p>
            </div>
            <div className="flex items-center gap-4 text-[10px] font-bold text-gray-500 uppercase tracking-widest">
              <span className="flex items-center gap-1.5"><span className="w-3 h-1.5 rounded-full bg-indigo-500 inline-block"/>Selesai</span>
              <span className="flex items-center gap-1.5"><span className="w-3 h-1.5 rounded-full bg-gray-200 inline-block"/>Masuk</span>
            </div>
          </div>
          <ResponsiveContainer width="100%" height={160}>
            <BarChart data={weeklyData} barCategoryGap="30%" barGap={3}>
              <XAxis dataKey="label" tick={{ fontSize: 10, fontWeight: 700, fill: '#9ca3af' }} axisLine={false} tickLine={false}/>
              <YAxis allowDecimals={false} tick={{ fontSize: 10, fill: '#9ca3af' }} axisLine={false} tickLine={false} width={20}/>
              <Tooltip
                contentStyle={{ background: '#fff', border: '1px solid #e5e7eb', borderRadius: 12, fontSize: 11, fontWeight: 700 }}
                labelStyle={{ color: '#111', textTransform: 'uppercase', letterSpacing: 1 }}
                cursor={{ fill: '#f9fafb' }}
              />
              <Bar dataKey="masuk" name="Masuk" fill="#e5e7eb" radius={[4, 4, 0, 0]}/>
              <Bar dataKey="selesai" name="Selesai" fill="#6366f1" radius={[4, 4, 0, 0]}/>
            </BarChart>
          </ResponsiveContainer>
        </div>

        {/* RIWAYAT TABLE */}
        <div className="bg-white rounded-2xl border border-gray-100 shadow-sm overflow-hidden">
          <div className="px-6 py-4 border-b border-gray-50 flex items-center gap-2">
            <Award size={16} className="text-gray-400"/>
            <h3 className="text-sm font-black uppercase tracking-widest text-black">Riwayat Semua Tiket Saya</h3>
            <span className="ml-auto text-[10px] font-black text-gray-400 bg-gray-100 px-2 py-0.5 rounded-lg">{filteredTickets.length}</span>
          </div>
          <div className="overflow-auto custom-scrollbar" style={{ maxHeight: 360 }}>
            <table className="w-full text-left text-sm">
              <thead className="sticky top-0 bg-white z-10">
                <tr className="text-[10px] text-gray-400 font-black uppercase tracking-widest border-b border-gray-100">
                  <th className="px-6 py-3">Ticket ID</th>
                  <th className="px-6 py-3">Customer</th>
                  <th className="px-6 py-3">Perangkat & Lokasi</th>
                  <th className="px-6 py-3">Catatan Teknisi</th>
                  <th className="px-6 py-3">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-50">
                {filteredTickets.map(t => {
                  // Status mentah ("Completed"/"Closed") kepake sama-sama buat Void
                  // maupun repair beneran — dari tabel doang nggak kebedain. Turunin
                  // label yang jelas: Cancelled / Void / Part Discontinued / Selesai.
                  const isCancelPerbaikan = t.status === 'Cancel Perbaikan';
                  const isCancelledTicket = ['Cancelled', 'Waiting Cancel', 'Cancelled - Pending Payment'].includes(t.status);
                  const statusLabel = isCancelPerbaikan ? 'Cancel Perbaikan'
                    : isCancelledTicket ? 'Cancelled'
                    : t.voidCheck ? 'Void'
                    : t.partDiscontinued ? 'Part Discontinued'
                    : ['Completed', 'Closed', 'Ready to Pickup', 'Ready to Ship', 'Shipped to Store', 'Arrived at Store'].includes(t.status) ? 'Selesai'
                    : t.status;
                  const statusClass = isCancelPerbaikan ? 'bg-red-100 border-red-400 text-red-800 font-black'
                    : isCancelledTicket ? 'bg-red-50 border-red-200 text-red-700'
                    : t.voidCheck || t.partDiscontinued ? 'bg-gray-100 border-gray-300 text-gray-600'
                    : ['Completed', 'Closed', 'Ready to Pickup', 'Ready to Ship', 'Shipped to Store', 'Arrived at Store'].includes(t.status) ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                    : t.status === 'In Repair' ? 'bg-purple-50 border-purple-200 text-purple-700'
                    : t.status === 'On Check' ? 'bg-blue-50 border-blue-200 text-blue-700'
                    : 'bg-gray-100 border-gray-200 text-gray-600';
                  return (
                  <tr key={t.id} className="hover:bg-gray-50/60 transition-colors">
                    <td className="px-6 py-3.5">
                      <p className="text-[10px] font-black text-black">{t.id.slice(0, 14)}</p>
                      <p className="text-[9px] font-bold text-gray-400 mt-0.5">{t.updatedAt?.toDate ? t.updatedAt.toDate().toLocaleDateString('id-ID') : ''}</p>
                    </td>
                    <td className="px-6 py-3.5">
                      <p className="text-xs font-bold text-gray-800 line-clamp-1">{t.userName || t.guestName || 'Pelanggan'}</p>
                    </td>
                    <td className="px-6 py-3.5">
                      <p className="text-xs font-bold text-gray-800 line-clamp-1">{t.productName}</p>
                      <div className="flex flex-wrap gap-1 mt-1">
                        {t.brand && <span className="text-[8px] font-bold text-gray-500 uppercase bg-gray-100 px-1.5 py-0.5 rounded">{t.brand}</span>}
                        {t.location && <span className="text-[8px] font-bold text-blue-500 uppercase bg-blue-50 px-1.5 py-0.5 rounded">📍 {t.location}</span>}
                        {t.isPriority && <span className="text-[8px] font-black text-red-600 bg-red-50 px-1.5 py-0.5 rounded border border-red-100">🔥</span>}
                        {t.isWarranty && <span className="text-[8px] font-black text-amber-600 bg-amber-50 px-1.5 py-0.5 rounded border border-amber-100">Garansi</span>}
                        {typeof t.difficulty === 'number' && (
                          <span className={`text-[8px] font-black uppercase px-1.5 py-0.5 rounded border ${t.difficulty === 1 ? 'text-emerald-600 bg-emerald-50 border-emerald-100' : t.difficulty === 2 ? 'text-amber-600 bg-amber-50 border-amber-100' : 'text-red-600 bg-red-50 border-red-100'}`}>
                            {t.difficulty} · {DIFFICULTY_LABELS[t.difficulty]}
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="px-6 py-3.5 max-w-[200px]">
                      {t.techNotes
                        ? <p className="text-[10px] text-gray-600 line-clamp-2 leading-relaxed">"{t.techNotes}"</p>
                        : <p className="text-[10px] italic text-gray-300">Belum ada diagnosa</p>}
                    </td>
                    <td className="px-6 py-3.5">
                      <div className="flex items-center gap-1.5">
                        <span className={`text-[9px] font-black uppercase px-2.5 py-1.5 rounded-lg border w-max block ${statusClass}`}>{statusLabel}</span>
                        {isSLABreached(t) && (
                          <span className="flex items-center gap-1 text-[9px] font-black uppercase px-2 py-1.5 rounded-lg border border-red-200 bg-red-50 text-red-600" title="Sudah lewat batas SLA">
                            <AlertTriangle size={10}/> SLA
                          </span>
                        )}
                      </div>
                    </td>
                  </tr>
                  );
                })}
                {filteredTickets.length === 0 && (
                  <tr><td colSpan={5} className="text-center py-10 text-[10px] font-bold text-gray-300 uppercase tracking-widest">Belum ada tiket</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
}