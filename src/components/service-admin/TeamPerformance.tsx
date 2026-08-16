"use client";

import { useState, useEffect, useMemo } from 'react';
import { db } from "@/lib/firebase";
import { collection, query, onSnapshot, where } from 'firebase/firestore';
import { Gauge, Wrench, Headset, ChevronLeft, Star, CheckCircle, Clock } from 'lucide-react';
import { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, Cell } from 'recharts';
import TechDashboard from './TechDashboard';
import CSDashboard from './CSDashboard';

const DIFFICULTY_POINTS: Record<number, number> = { 1: 1, 2: 3, 3: 5 };

interface TeamPerformanceProps {
  agent: any;
  activeBrandFilter: string;
}

// Buat modul "Team Performance" — atasan (siapapun dengan permission `teamPerformance`)
// bisa intip dashboard performa siapapun di role Teknisi & After Sales, plus
// perbandingan visual antar sesama teknisi dan antar sesama After Sales.
export default function TeamPerformance({ agent, activeBrandFilter }: TeamPerformanceProps) {
  const [roleTab, setRoleTab] = useState<'TECH' | 'AFTER_SALES'>('TECH');
  const [staffList, setStaffList] = useState<any[]>([]);
  const [allTickets, setAllTickets] = useState<any[]>([]);
  const [selectedStaff, setSelectedStaff] = useState<{ email: string; name: string; role: string } | null>(null);

  useEffect(() => {
    const unsubStaff = onSnapshot(
      query(collection(db, 'users'), where('role', 'in', ['TECH', 'AFTER_SALES'])),
      snap => setStaffList(snap.docs.map(d => ({ id: d.id, ...d.data() }))),
      (err) => console.warn("Supressed staff sync:", err.message)
    );
    const unsubTickets = onSnapshot(
      collection(db, 'tickets'),
      snap => setAllTickets(snap.docs.map(d => ({ id: d.id, ...d.data() as any }))),
      (err) => console.warn("Supressed tickets sync:", err.message)
    );
    return () => { unsubStaff(); unsubTickets(); };
  }, []);

  const brandFilteredTickets = useMemo(
    () => allTickets.filter(t => activeBrandFilter === 'All' || t.brand === activeBrandFilter),
    [allTickets, activeBrandFilter]
  );

  const now = new Date();
  const currentMonthKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  const monthKeyOf = (val: any) => {
    const d = val?.toDate ? val.toDate() : val ? new Date(val) : null;
    return d ? `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}` : null;
  };

  // Ringkasan per staff — dihitung sekali dari koleksi tiket penuh, dipakai
  // buat kolom list dan buat chart perbandingan.
  const techSummaries = useMemo(() => {
    return staffList.filter(s => s.role === 'TECH').map(s => {
      const mine = brandFilteredTickets.filter(t => t.agentEmail === s.email);
      // Void & Part Discontinued dikecualikan dari skor — otomatis kategori 1 tapi bukan repair beneran.
      const withDifficulty = mine.filter(t => typeof t.difficulty === 'number' && !t.voidCheck && !t.partDiscontinued);
      const scoreThisMonth = withDifficulty
        .filter(t => monthKeyOf(t.completedAt) === currentMonthKey)
        .reduce((sum, t) => sum + (DIFFICULTY_POINTS[t.difficulty] || 0), 0);
      const completed = mine.filter(t => ['Completed', 'Closed', 'Ready to Pickup', 'Ready to Ship', 'Shipped to Store'].includes(t.status)).length;
      return { email: s.email, name: s.fullName || s.firstName || s.email.split('@')[0], totalTickets: mine.length, completed, scoreThisMonth };
    }).sort((a, b) => b.scoreThisMonth - a.scoreThisMonth);
  }, [staffList, brandFilteredTickets, currentMonthKey]);

  const csSummaries = useMemo(() => {
    return staffList.filter(s => s.role === 'AFTER_SALES').map(s => {
      const mine = brandFilteredTickets.filter(t => t.closedByEmail === s.email);
      const withTimes = mine.filter(t => t.createdAt && t.closedAt);
      const avgHours = withTimes.length > 0
        ? withTimes.reduce((sum, t) => {
            const start = t.createdAt.toDate ? t.createdAt.toDate() : new Date(t.createdAt);
            const end = t.closedAt.toDate ? t.closedAt.toDate() : new Date(t.closedAt);
            return sum + (end.getTime() - start.getTime()) / 3_600_000;
          }, 0) / withTimes.length
        : null;
      const closedThisMonth = mine.filter(t => monthKeyOf(t.closedAt) === currentMonthKey).length;
      return { email: s.email, name: s.fullName || s.firstName || s.email.split('@')[0], totalClosed: mine.length, closedThisMonth, avgHours };
    }).sort((a, b) => b.totalClosed - a.totalClosed);
  }, [staffList, brandFilteredTickets, currentMonthKey]);

  const chartData = roleTab === 'TECH'
    ? techSummaries.map(s => ({ name: s.name, value: s.scoreThisMonth }))
    : csSummaries.map(s => ({ name: s.name, value: s.totalClosed }));

  // Drill-in ke dashboard individu staff yang dipilih.
  if (selectedStaff) {
    return (
      <div className="h-full flex flex-col overflow-hidden">
        <div className="px-8 pt-6 shrink-0">
          <button
            onClick={() => setSelectedStaff(null)}
            className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-widest text-gray-500 hover:text-black transition"
          >
            <ChevronLeft size={14}/> Kembali ke Team Performance
          </button>
        </div>
        {selectedStaff.role === 'TECH' ? (
          <TechDashboard agent={agent} activeBrandFilter={activeBrandFilter} setActiveTab={() => {}} setSelectedChatTicketId={() => {}} targetAgent={selectedStaff} />
        ) : (
          <CSDashboard agent={agent} activeBrandFilter={activeBrandFilter} setActiveTab={() => {}} setSelectedChatTicketId={() => {}} targetAgent={selectedStaff} />
        )}
      </div>
    );
  }

  return (
    <div className="h-full flex flex-col bg-[#F8FAFC] overflow-y-auto custom-scrollbar">
      <div className="px-8 pt-8 pb-6 shrink-0">
        <h1 className="text-2xl font-black uppercase tracking-widest text-black flex items-center gap-3">
          <Gauge className="text-violet-600" size={24}/> Team Performance
        </h1>
        <p className="text-xs text-gray-500 mt-1 font-bold uppercase tracking-widest">
          Performa &amp; perbandingan staff Teknisi &amp; After Sales
        </p>
      </div>

      <div className="px-8 pb-8 space-y-6">
        {/* ROLE TABS */}
        <div className="flex bg-gray-100 p-1 rounded-xl w-max">
          <button
            onClick={() => setRoleTab('TECH')}
            className={`flex items-center gap-2 px-5 py-2 rounded-lg text-xs font-bold uppercase tracking-widest transition ${roleTab === 'TECH' ? 'bg-white shadow-sm text-black' : 'text-gray-500'}`}
          >
            <Wrench size={14}/> Teknisi
          </button>
          <button
            onClick={() => setRoleTab('AFTER_SALES')}
            className={`flex items-center gap-2 px-5 py-2 rounded-lg text-xs font-bold uppercase tracking-widest transition ${roleTab === 'AFTER_SALES' ? 'bg-white shadow-sm text-black' : 'text-gray-500'}`}
          >
            <Headset size={14}/> After Sales
          </button>
        </div>

        {/* COMPARISON CHART */}
        <div className="bg-white rounded-2xl border border-gray-100 p-6 shadow-sm">
          <p className="text-sm font-black uppercase tracking-widest text-black mb-1">
            Perbandingan {roleTab === 'TECH' ? 'Skor Kinerja Bulan Ini' : 'Tiket Ditutup'}
          </p>
          <p className="text-[10px] text-gray-400 font-bold mb-5">
            {roleTab === 'TECH' ? 'Skor berbobot berdasarkan kategori kesulitan tiket yang diselesaikan bulan ini' : 'Total tiket yang sudah ditutup, sepanjang waktu'}
          </p>
          {chartData.length > 0 ? (
            <ResponsiveContainer width="100%" height={Math.max(120, chartData.length * 40)}>
              <BarChart data={chartData} layout="vertical" margin={{ left: 10, right: 30 }}>
                <XAxis type="number" allowDecimals={false} tick={{ fontSize: 11 }} />
                <YAxis type="category" dataKey="name" width={140} tick={{ fontSize: 11, fontWeight: 700 }} />
                <Tooltip contentStyle={{ background: '#fff', border: '1px solid #e5e7eb', borderRadius: 12, fontSize: 11, fontWeight: 700 }} cursor={{ fill: '#f9fafb' }} />
                <Bar dataKey="value" radius={[0, 6, 6, 0]}>
                  {chartData.map((_, idx) => <Cell key={idx} fill={roleTab === 'TECH' ? '#7c3aed' : '#0d9488'} />)}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          ) : (
            <p className="text-center py-10 text-[10px] font-bold text-gray-300 uppercase tracking-widest">Belum ada staff di role ini</p>
          )}
        </div>

        {/* STAFF LIST */}
        <div className="bg-white rounded-2xl border border-gray-100 shadow-sm overflow-hidden">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="text-[10px] text-gray-400 font-black uppercase tracking-widest border-b border-gray-100 bg-gray-50">
                <th className="px-6 py-3">Nama</th>
                {roleTab === 'TECH' ? (
                  <>
                    <th className="px-6 py-3 flex items-center gap-1"><Star size={11}/> Skor Bulan Ini</th>
                    <th className="px-6 py-3"><CheckCircle size={11} className="inline mr-1"/>Selesai / Total</th>
                  </>
                ) : (
                  <>
                    <th className="px-6 py-3"><CheckCircle size={11} className="inline mr-1"/>Total Ditutup</th>
                    <th className="px-6 py-3">Ditutup Bulan Ini</th>
                    <th className="px-6 py-3 flex items-center gap-1"><Clock size={11}/> Rata-rata Waktu</th>
                  </>
                )}
                <th className="px-6 py-3 text-right">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-50">
              {(roleTab === 'TECH' ? techSummaries : csSummaries).map((s: any) => (
                <tr key={s.email} className="hover:bg-gray-50/60 transition-colors">
                  <td className="px-6 py-3.5 font-bold text-black">{s.name}</td>
                  {roleTab === 'TECH' ? (
                    <>
                      <td className="px-6 py-3.5 font-black text-violet-600">{s.scoreThisMonth}</td>
                      <td className="px-6 py-3.5 text-gray-600">{s.completed} / {s.totalTickets}</td>
                    </>
                  ) : (
                    <>
                      <td className="px-6 py-3.5 font-black text-teal-600">{s.totalClosed}</td>
                      <td className="px-6 py-3.5 text-gray-600">{s.closedThisMonth}</td>
                      <td className="px-6 py-3.5 text-gray-600">{s.avgHours != null ? `${s.avgHours.toFixed(1)} jam` : '—'}</td>
                    </>
                  )}
                  <td className="px-6 py-3.5 text-right">
                    <button
                      onClick={() => setSelectedStaff({ email: s.email, name: s.name, role: roleTab })}
                      className="text-[10px] font-bold uppercase tracking-widest text-blue-600 hover:text-blue-800 transition"
                    >
                      Lihat Dashboard →
                    </button>
                  </td>
                </tr>
              ))}
              {(roleTab === 'TECH' ? techSummaries : csSummaries).length === 0 && (
                <tr><td colSpan={4} className="text-center py-10 text-[10px] font-bold text-gray-300 uppercase tracking-widest">Belum ada staff di role ini</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
