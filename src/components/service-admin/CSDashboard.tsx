"use client";

import { useState, useEffect } from 'react';
import { db } from "@/lib/firebase";
import { collection, query, onSnapshot, where } from 'firebase/firestore';
import { Ticket, ShieldCheck, Flame, CheckCircle, Download, CalendarDays, Headset, TrendingUp, Award, Clock, Users, AlertTriangle, MessageCircle } from 'lucide-react';
import toast from 'react-hot-toast';
import * as XLSX from 'xlsx';
import { csExportRow, getFrontDeskHandlingHours } from '@/lib/teamPerformanceExport';
import { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer } from 'recharts';
import { normalizePhone } from '@/lib/phone';
import { getWAReminderMessage } from '@/lib/waMessage';

// Format jam mentah jadi label yang gampang dibaca — di atas 48 jam ditampilkan
// dalam hari, karena tiket CS (nunggu approval/pengiriman) wajar makan waktu lebih lama
// dibanding tiket teknisi.
const formatDuration = (hours: number) => hours >= 48 ? `${(hours / 24).toFixed(1)} hari` : `${hours.toFixed(1)} jam`;

// Tiket front desk itu KOLAM BERSAMA — nggak ada field "diklaim oleh X" kayak
// tiket teknisi, siapa aja di CS bisa proses tiket manapun yang lagi di tahap
// ini. Makanya "workload aktif" CS bukan "tiket saya", tapi tiket yang lagi di
// tahap-tahap yang jadi tanggung jawab front desk (bukan lagi di tangan
// teknisi, dan belum kelar/ditutup).
const FRONTDESK_ACTIVE_STATUSES = [
  'Consultation', 'Awaiting Device', 'In Transit to Center', 'In Queue',
  'Waiting Approval', 'Waiting Cancel',
  'Completed', 'Ready to Pickup', 'Ready to Ship', 'Shipped to Store', 'Arrived at Store', 'Shipped to Customer',
];

// Umur tiket di tahap saat ini — dari kapan tiket masuk fase (createdAt buat
// tahap awal, completedAt buat tahap pasca-repair yang tinggal nunggu CS
// koordinasi pickup/kirim), bukan dari kapan tiket pertama kali dibuat.
function getStageAgeHours(t: any): number {
  const postRepair = ['Completed', 'Ready to Pickup', 'Ready to Ship', 'Shipped to Store', 'Shipped to Customer'].includes(t.status);
  const raw = (postRepair && t.completedAt) ? t.completedAt : (t.updatedAt || t.createdAt);
  const ms = raw?.toDate ? raw.toDate().getTime() : raw ? new Date(raw).getTime() : null;
  return ms ? (Date.now() - ms) / 3_600_000 : 0;
}

interface CSDashboardProps {
  agent: any;
  activeBrandFilter: string;
  setActiveTab: (tab: string) => void;
  setSelectedChatTicketId: (id: string) => void;
  // Kalau dikasih, dashboard nampilin performa staff ini alih-alih staff yang
  // lagi login — dipakai modul Team Performance buat "intip" dashboard orang lain.
  targetAgent?: { email: string; name?: string };
}

export default function CSDashboard({ agent, targetAgent }: CSDashboardProps) {
  const viewAgent = targetAgent || agent;
  const isSelf = !targetAgent || targetAgent.email === agent?.email;
  const [tickets, setTickets] = useState<any[]>([]);
  const [brands, setBrands] = useState<any[]>([]);
  const [exportMonth, setExportMonth] = useState('');
  const [queueTickets, setQueueTickets] = useState<any[]>([]);

  const [activeBrandFilterLocal, setActiveBrandFilterLocal] = useState(() => {
    return localStorage.getItem('csDashboardBrandFilter') || 'All';
  });

  useEffect(() => {
    localStorage.setItem('csDashboardBrandFilter', activeBrandFilterLocal);
  }, [activeBrandFilterLocal]);

  useEffect(() => {
    if (!viewAgent?.email) return;

    // Cuma tiket yang PERNAH DITUTUP staff ini yang bisa diatribusikan — closedByEmail
    // baru mulai tercatat sejak fitur ini aktif, jadi tiket lama nggak akan muncul di sini.
    const q = query(collection(db, "tickets"), where("closedByEmail", "==", viewAgent.email));
    const unsubTickets = onSnapshot(q, (snapshot) => {
      let fetchedTickets = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() as any }));
      fetchedTickets.sort((a, b) => (b.closedAt?.toMillis() || 0) - (a.closedAt?.toMillis() || 0));
      setTickets(fetchedTickets);
    }, (err) => console.warn("Supressed CS tickets sync:", err.message));

    const unsubBrands = onSnapshot(collection(db, 'brands'), snap => {
      setBrands(snap.docs.map(d => ({ id: d.id, ...d.data() })));
    }, (err) => console.warn("Supressed CS brands sync:", err.message));

    // Kolam bersama front desk — SEMUA tiket AKTIF (bukan cuma punya viewAgent),
    // difilter ke status yang jadi tanggung jawab front desk di useMemo bawah.
    // Di-scope ke status not-in [Cancelled, Closed] di query-nya (bukan cuma di
    // JS) — tanpa ini, listener-nya narik SELURUH histori tiket dari awal berdiri
    // (termasuk yang udah lama Closed/Cancelled) tiap kali ada 1 tiket manapun
    // berubah, boros read Firestore banget padahal frontDeskQueue di bawah cuma
    // butuh status aktif doang.
    const unsubQueue = onSnapshot(
      query(collection(db, 'tickets'), where('status', 'not-in', ['Cancelled', 'Closed'])),
      snap => {
        setQueueTickets(snap.docs.map(d => ({ id: d.id, ...d.data() as any })));
      },
      (err) => console.warn("Supressed CS queue sync:", err.message)
    );

    return () => { unsubTickets(); unsubBrands(); unsubQueue(); };
  }, [viewAgent?.email]);

  const myTickets = tickets; // sudah di-scope by closedByEmail lewat query
  const filteredTickets = myTickets.filter(t => activeBrandFilterLocal === 'All' || t.brand === activeBrandFilterLocal);

  const totalClosed = filteredTickets.length;
  const warrantyCount = filteredTickets.filter(t => t.isWarranty).length;
  const priorityCount = filteredTickets.filter(t => t.isPriority).length;

  const now = new Date();
  const currentMonthKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  const monthKeyOf = (val: any) => {
    const d = val?.toDate ? val.toDate() : val ? new Date(val) : null;
    return d ? `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}` : null;
  };
  const closedThisMonth = filteredTickets.filter(t => monthKeyOf(t.closedAt) === currentMonthKey).length;

  // Rata-rata waktu penanganan: seluruh umur tiket DIKURANGI jendela aktif
  // perbaikan teknisi (techQueuedAt -> completedAt) — yang keukur cuma bagian
  // yang beneran dikendalikan front desk (terima, koordinasi approval, closing),
  // bukan lama teknisi ngerjain yang di luar kendali CS.
  const ticketsWithHandlingTime = filteredTickets.filter(t => t.createdAt && t.closedAt);
  const avgHandlingHours = ticketsWithHandlingTime.length > 0
    ? ticketsWithHandlingTime.reduce((sum, t) => sum + getFrontDeskHandlingHours(t), 0) / ticketsWithHandlingTime.length
    : null;

  // Kolam bersama front desk — discope ke cabang staff ini (kalau ada) & merk
  // yang lagi difilter, biar yang muncul relevan sama tempat kerjanya, bukan
  // seluruh tiket semua cabang.
  const frontDeskQueue = queueTickets
    .filter(t => activeBrandFilterLocal === 'All' || t.brand === activeBrandFilterLocal)
    .filter(t => !viewAgent?.storeId || t.location === viewAgent.storeId)
    .filter(t => FRONTDESK_ACTIVE_STATUSES.includes(t.status))
    .sort((a, b) => getStageAgeHours(b) - getStageAgeHours(a));
  const staleQueueCount = frontDeskQueue.filter(t => getStageAgeHours(t) >= 48).length;

  // Weekly chart: berapa tiket ditutup per hari, 7 hari terakhir
  const weeklyData = (() => {
    const days: { label: string; date: string; ditutup: number }[] = [];
    const dayNames = ['Min', 'Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab'];
    for (let i = 6; i >= 0; i--) {
      const d = new Date();
      d.setDate(d.getDate() - i);
      const dateStr = d.toISOString().slice(0, 10);
      const ditutup = myTickets.filter(t => {
        const c = t.closedAt?.toDate ? t.closedAt.toDate() : t.closedAt ? new Date(t.closedAt) : null;
        return c && c.toISOString().slice(0, 10) === dateStr;
      }).length;
      days.push({ label: i === 0 ? 'Hari ini' : dayNames[d.getDay()], date: dateStr, ditutup });
    }
    return days;
  })();

  const handleExportExcel = () => {
    const ticketsToExport = filteredTickets.filter(t => {
      if (!exportMonth) return true;
      if (!t.closedAt) return false;
      const date = t.closedAt.toDate ? t.closedAt.toDate() : new Date(t.closedAt);
      const ticketMonthStr = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
      return ticketMonthStr === exportMonth;
    });

    if (ticketsToExport.length === 0) {
      toast.error("Tidak ada data penanganan di bulan tersebut.");
      return;
    }

    const dataForExcel = ticketsToExport.map((t, index) => csExportRow(t, index));

    const worksheet = XLSX.utils.json_to_sheet(dataForExcel);
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, "Kinerja After Sales");

    const wscols = [{wch: 5}, {wch: 18}, {wch: 14}, {wch: 14}, {wch: 15}, {wch: 20}, {wch: 25}, {wch: 15}, {wch: 18}, {wch: 18}, {wch: 14}, {wch: 12}];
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
              <Headset className="text-teal-600" size={24}/> {isSelf ? 'My Performance' : 'Performa After Sales'}
            </h1>
            <p className="text-xs text-gray-500 mt-1 font-bold uppercase tracking-widest">
              {viewAgent.name || viewAgent.email.split('@')[0]} · Produktivitas & Riwayat Penanganan Tiket
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <select value={activeBrandFilterLocal} onChange={(e) => setActiveBrandFilterLocal(e.target.value)} className="bg-white border border-gray-200 text-gray-700 text-xs font-bold py-2.5 px-3 rounded-xl outline-none focus:border-teal-500 transition cursor-pointer">
              <option value="All">Semua Merk</option>
              {brands.map(b => <option key={b.id} value={b.name}>{b.name}</option>)}
            </select>
            <div className="flex items-center gap-2 bg-white px-3 py-2.5 rounded-xl border border-gray-200">
              <CalendarDays size={14} className="text-gray-400" />
              <input type="month" value={exportMonth} onChange={(e) => setExportMonth(e.target.value)} className="bg-transparent text-xs font-bold text-gray-700 outline-none cursor-pointer" />
            </div>
            <button onClick={handleExportExcel} className="flex items-center gap-2 bg-teal-600 hover:bg-teal-700 text-white px-4 py-2.5 rounded-xl text-[11px] font-bold uppercase tracking-widest transition active:scale-95">
              <Download size={14}/> Export
            </button>
          </div>
        </div>
      </div>

      <div className="px-8 pb-8 space-y-6 shrink-0">
        {/* STAT CARDS */}
        <div className="grid grid-cols-2 xl:grid-cols-6 gap-4">
          {[
            { label: 'Antrean Front Desk', value: frontDeskQueue.length, icon: Users, color: 'bg-indigo-50 text-indigo-600', border: 'border-indigo-100' },
            { label: 'Nyangkut >48 Jam', value: staleQueueCount, icon: AlertTriangle, color: staleQueueCount > 0 ? 'bg-red-50 text-red-600' : 'bg-gray-100 text-gray-400', border: staleQueueCount > 0 ? 'border-red-200' : 'border-gray-200' },
            { label: 'Total Tiket Ditutup', value: totalClosed, icon: CheckCircle, color: 'bg-teal-50 text-teal-600', border: 'border-teal-100' },
            { label: 'Ditutup Bulan Ini', value: closedThisMonth, icon: Ticket, color: 'bg-blue-50 text-blue-600', border: 'border-blue-100' },
            { label: 'Tiket Garansi', value: warrantyCount, icon: ShieldCheck, color: 'bg-amber-50 text-amber-600', border: 'border-amber-100' },
            { label: 'Tiket Prioritas', value: priorityCount, icon: Flame, color: 'bg-red-50 text-red-600', border: 'border-red-100' },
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

        {/* MIDDLE ROW: Avg handling time + composition */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          <div className="bg-white rounded-2xl border border-gray-100 p-6 shadow-sm flex flex-col justify-center items-center">
            <p className="text-[10px] font-black uppercase tracking-widest text-gray-400 mb-3 flex items-center gap-1.5"><Clock size={12}/> Rata-rata Waktu Penanganan</p>
            <p className="text-3xl font-black text-black">{avgHandlingHours != null ? formatDuration(avgHandlingHours) : '—'}</p>
            <p className="text-[10px] text-gray-400 font-bold mt-2">{ticketsWithHandlingTime.length} dari {totalClosed} tiket tercatat waktunya</p>
          </div>

          <div className="bg-white rounded-2xl border border-gray-100 p-6 shadow-sm flex flex-col justify-center gap-3">
            <p className="text-[10px] font-black uppercase tracking-widest text-gray-400 mb-1">Komposisi Tiket Ditutup</p>
            {[
              { label: 'Klaim Garansi', val: warrantyCount, total: totalClosed, color: 'bg-amber-400' },
              { label: 'Prioritas', val: priorityCount, total: totalClosed, color: 'bg-red-400' },
              { label: 'Bulan Ini', val: closedThisMonth, total: totalClosed, color: 'bg-blue-400' },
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

          <div className="bg-white rounded-2xl border border-gray-100 p-6 shadow-sm flex flex-col gap-3">
            <p className="text-[10px] font-black uppercase tracking-widest text-gray-400 mb-1">Status Akhir Tiket</p>
            {['Closed', 'Ready to Pickup', 'Shipped to Customer'].map(s => {
              const cnt = filteredTickets.filter(t => t.status === s).length;
              return (
                <div key={s} className="flex items-center gap-2">
                  <div className="w-2 h-2 rounded-full shrink-0 bg-teal-400"/>
                  <span className="text-[11px] font-bold text-gray-700 flex-1">{s}</span>
                  <span className="text-[11px] font-black text-black">{cnt}</span>
                </div>
              );
            })}
          </div>
        </div>

        {/* WEEKLY CHART */}
        <div className="bg-white rounded-2xl border border-gray-100 p-6 shadow-sm">
          <div className="flex items-center justify-between mb-6">
            <div>
              <p className="text-sm font-black uppercase tracking-widest text-black flex items-center gap-2">
                <TrendingUp size={16} className="text-teal-500"/> Aktivitas 7 Hari Terakhir
              </p>
              <p className="text-[10px] text-gray-400 font-bold mt-0.5">Tiket ditutup per hari</p>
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
              <Bar dataKey="ditutup" name="Ditutup" fill="#0d9488" radius={[4, 4, 0, 0]}/>
            </BarChart>
          </ResponsiveContainer>
        </div>

        {/* ANTREAN FRONT DESK — kolam bersama, bukan "tiket saya" */}
        <div className="bg-white rounded-2xl border border-gray-100 shadow-sm overflow-hidden">
          <div className="px-6 py-4 border-b border-gray-50 flex items-center gap-2">
            <Users size={16} className="text-gray-400"/>
            <h3 className="text-sm font-black uppercase tracking-widest text-black">Antrean Front Desk (Bersama)</h3>
            <span className="ml-auto text-[10px] font-black text-gray-400 bg-gray-100 px-2 py-0.5 rounded-lg">{frontDeskQueue.length}</span>
          </div>
          <p className="px-6 pt-3 text-[10px] text-gray-400 font-bold">Semua tiket yang lagi jadi tanggung jawab front desk (bukan lagi di tangan teknisi) — bisa diproses siapa aja, bukan cuma yang nampilin dashboard ini.</p>
          <div className="overflow-auto custom-scrollbar" style={{ maxHeight: 320 }}>
            <table className="w-full text-left text-sm">
              <thead className="sticky top-0 bg-white z-10">
                <tr className="text-[10px] text-gray-400 font-black uppercase tracking-widest border-b border-gray-100">
                  <th className="px-6 py-3">Ticket ID</th>
                  <th className="px-6 py-3">Perangkat & Pelanggan</th>
                  <th className="px-6 py-3">Status</th>
                  <th className="px-6 py-3">Sudah Menunggu</th>
                  <th className="px-6 py-3 text-right">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-50">
                {frontDeskQueue.map(t => {
                  const ageHours = getStageAgeHours(t);
                  const isStale = ageHours >= 48;
                  const waPhone = t.phone ? normalizePhone(t.phone) : '';
                  return (
                    <tr key={t.id} className="hover:bg-gray-50/60 transition-colors">
                      <td className="px-6 py-3.5">
                        <p className="text-[10px] font-black text-black">{t.id.slice(0, 14)}</p>
                      </td>
                      <td className="px-6 py-3.5">
                        <p className="text-xs font-bold text-gray-800 line-clamp-1">{t.productName}</p>
                        <div className="flex flex-wrap gap-1 mt-1">
                          <span className="text-[8px] font-bold text-gray-500 uppercase bg-gray-100 px-1.5 py-0.5 rounded">{t.userName || t.guestName || 'Pelanggan'}</span>
                          {t.brand && <span className="text-[8px] font-bold text-gray-500 uppercase bg-gray-100 px-1.5 py-0.5 rounded">{t.brand}</span>}
                        </div>
                      </td>
                      <td className="px-6 py-3.5">
                        <span className="text-[9px] font-black uppercase px-2.5 py-1.5 rounded-lg border w-max block bg-indigo-50 border-indigo-200 text-indigo-700">{t.status}</span>
                      </td>
                      <td className="px-6 py-3.5">
                        <span className={`text-[10px] font-black ${isStale ? 'text-red-600' : 'text-gray-600'}`}>{formatDuration(ageHours)}</span>
                      </td>
                      <td className="px-6 py-3.5 text-right">
                        {waPhone ? (
                          <a
                            href={`https://wa.me/${waPhone}?text=${encodeURIComponent(getWAReminderMessage(t))}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1.5 bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200 px-2.5 py-1.5 rounded-lg text-[9px] font-black uppercase tracking-widest transition"
                          >
                            <MessageCircle size={11}/> Kirim WA
                          </a>
                        ) : (
                          <span className="text-[9px] font-bold text-gray-300 uppercase">No HP kosong</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
                {frontDeskQueue.length === 0 && (
                  <tr><td colSpan={5} className="text-center py-10 text-[10px] font-bold text-gray-300 uppercase tracking-widest">Antrean kosong — mantap!</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </div>

        {/* RIWAYAT TABLE */}
        <div className="bg-white rounded-2xl border border-gray-100 shadow-sm overflow-hidden">
          <div className="px-6 py-4 border-b border-gray-50 flex items-center gap-2">
            <Award size={16} className="text-gray-400"/>
            <h3 className="text-sm font-black uppercase tracking-widest text-black">Riwayat Tiket yang Saya Tutup</h3>
            <span className="ml-auto text-[10px] font-black text-gray-400 bg-gray-100 px-2 py-0.5 rounded-lg">{filteredTickets.length}</span>
          </div>
          <div className="overflow-auto custom-scrollbar" style={{ maxHeight: 360 }}>
            <table className="w-full text-left text-sm">
              <thead className="sticky top-0 bg-white z-10">
                <tr className="text-[10px] text-gray-400 font-black uppercase tracking-widest border-b border-gray-100">
                  <th className="px-6 py-3">Ticket ID</th>
                  <th className="px-6 py-3">Perangkat & Pelanggan</th>
                  <th className="px-6 py-3">Waktu Penanganan</th>
                  <th className="px-6 py-3">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-50">
                {filteredTickets.map(t => {
                  const hasTimes = t.createdAt && t.closedAt;
                  const hours = hasTimes ? getFrontDeskHandlingHours(t) : null;
                  return (
                    <tr key={t.id} className="hover:bg-gray-50/60 transition-colors">
                      <td className="px-6 py-3.5">
                        <p className="text-[10px] font-black text-black">{t.id.slice(0, 14)}</p>
                        <p className="text-[9px] font-bold text-gray-400 mt-0.5">{t.closedAt?.toDate ? t.closedAt.toDate().toLocaleDateString('id-ID') : ''}</p>
                      </td>
                      <td className="px-6 py-3.5">
                        <p className="text-xs font-bold text-gray-800 line-clamp-1">{t.productName}</p>
                        <div className="flex flex-wrap gap-1 mt-1">
                          <span className="text-[8px] font-bold text-gray-500 uppercase bg-gray-100 px-1.5 py-0.5 rounded">{t.userName || t.guestName || 'Pelanggan'}</span>
                          {t.isPriority && <span className="text-[8px] font-black text-red-600 bg-red-50 px-1.5 py-0.5 rounded border border-red-100">🔥</span>}
                          {t.isWarranty && <span className="text-[8px] font-black text-amber-600 bg-amber-50 px-1.5 py-0.5 rounded border border-amber-100">Garansi</span>}
                        </div>
                      </td>
                      <td className="px-6 py-3.5">
                        <p className="text-[10px] font-bold text-gray-600">{hours != null ? formatDuration(hours) : '—'}</p>
                      </td>
                      <td className="px-6 py-3.5">
                        <span className="text-[9px] font-black uppercase px-2.5 py-1.5 rounded-lg border w-max block bg-teal-50 border-teal-200 text-teal-700">{t.status}</span>
                      </td>
                    </tr>
                  );
                })}
                {filteredTickets.length === 0 && (
                  <tr><td colSpan={4} className="text-center py-10 text-[10px] font-bold text-gray-300 uppercase tracking-widest">Belum ada tiket ditutup</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
}
