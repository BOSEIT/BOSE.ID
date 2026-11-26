'use client';

import { useEffect, useState } from 'react';
import { auth } from '@/lib/firebase';
import { AreaChart, Area, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, PieChart, Pie, Cell } from 'recharts';
import { Activity, Users, Eye, Smartphone, Globe } from 'lucide-react';

const COLORS = ['#131317', '#6B7280', '#D1D5DB', '#F3F4F6'];

export default function AnalyticsChart() {
  const [analytics, setAnalytics] = useState<any>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const fetchAnalytics = async () => {
      try {
        const res = await fetch('/api/analytics', { headers: { Authorization: `Bearer ${await auth.currentUser?.getIdToken()}` } });
        const json = await res.json();
        if (json.data) {
          setAnalytics(json.data);
        }
      } catch (error) {
        console.error('Failed to load analytics:', error);
      } finally {
        setLoading(false);
      }
    };

    fetchAnalytics();
  }, []);

  if (loading) {
    return (
      <div className="w-full h-[400px] flex flex-col items-center justify-center bg-white rounded-3xl border border-gray-100 shadow-sm">
        <div className="w-10 h-10 border-4 border-gray-200 border-t-[#131317] rounded-full animate-spin mb-4"></div>
        <p className="text-xs font-bold tracking-widest text-gray-400 uppercase">Menyinkronkan dengan Google...</p>
      </div>
    );
  }

  // [+] UBAH BAGIAN INI AGAR MUNCUL PESAN ERROR JIKA GAGAL
  if (!analytics) {
    return (
      <div className="w-full p-8 bg-red-50 border border-red-200 rounded-3xl shadow-sm flex flex-col items-center justify-center text-center mb-8">
        <h3 className="text-red-600 font-black uppercase tracking-widest mb-2">⚠️ Grafik GA4 Disembunyikan</h3>
        <p className="text-red-500 text-sm font-medium">Gagal menarik data dari Google Analytics. Pastikan file API (src/app/api/analytics/route.ts) sudah dibuat dan file .env sudah terisi dengan benar.</p>
      </div>
    );
  }

  const gtmId = process.env.NEXT_PUBLIC_GTM_ID || 'GTM-MMKW7WQ4';
  const gaId = process.env.NEXT_PUBLIC_GA_MEASUREMENT_ID || 'G-YS0HYGZ8YG';

  return (
    <div className="space-y-6">
      {/* 0. LIVE TRACKING STATUS BADGE */}
      <div className="bg-white border border-gray-200/90 p-4 md:p-5 rounded-2xl flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 shadow-xs">
        <div className="flex items-center gap-3">
          <span className="flex h-2.5 w-2.5 relative">
            <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75"></span>
            <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-emerald-500"></span>
          </span>
          <div>
            <p className="text-xs font-black uppercase tracking-wider text-[#131317]">Google Tracking Engine Aktif</p>
            <p className="text-[11px] text-gray-400 font-medium">Data real-time sinkron via Google Analytics Data API</p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-xs font-mono">
          <span className="bg-blue-50 text-blue-700 px-3 py-1 rounded-lg border border-blue-200 font-bold">GTM: {gtmId}</span>
          <span className="bg-amber-50 text-amber-700 px-3 py-1 rounded-lg border border-amber-200 font-bold">GA4: {gaId}</span>
        </div>
      </div>

      {/* 1. KARTU SUMMARY (KPI) */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4 md:gap-6">
        <div className="bg-white p-6 rounded-3xl border border-gray-100 shadow-sm flex items-center gap-5">
          <div className="w-14 h-14 rounded-2xl bg-blue-50 text-blue-600 flex items-center justify-center shrink-0">
            <Users size={24} />
          </div>
          <div>
            <p className="text-[10px] font-black uppercase tracking-widest text-gray-400 mb-1">Total Pengunjung (30 Hari)</p>
            <h3 className="text-3xl font-black text-[#131317]">{analytics.summary.totalUsers.toLocaleString('id-ID')}</h3>
          </div>
        </div>
        <div className="bg-white p-6 rounded-3xl border border-gray-100 shadow-sm flex items-center gap-5">
          <div className="w-14 h-14 rounded-2xl bg-emerald-50 text-emerald-600 flex items-center justify-center shrink-0">
            <Eye size={24} />
          </div>
          <div>
            <p className="text-[10px] font-black uppercase tracking-widest text-gray-400 mb-1">Total Halaman Dilihat</p>
            <h3 className="text-3xl font-black text-[#131317]">{analytics.summary.totalViews.toLocaleString('id-ID')}</h3>
          </div>
        </div>
      </div>

      {/* 2. MAIN CHART: GRAFIK TRAFIK */}
      <div className="bg-white p-6 md:p-8 rounded-3xl border border-gray-100 shadow-sm">
        <div className="flex items-center gap-3 mb-8">
          <div className="p-2.5 bg-gray-100 text-[#131317] rounded-xl"><Activity size={18} /></div>
          <h3 className="text-sm font-black uppercase tracking-widest text-[#131317]">Tren Trafik Kunjungan</h3>
        </div>
        <div className="w-full h-[300px]">
          <ResponsiveContainer width="100%" height={250}>
            <AreaChart data={analytics.traffic} margin={{ top: 0, right: 0, left: -20, bottom: 0 }}>
              <defs>
                <linearGradient id="colorViews" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="#131317" stopOpacity={0.3} />
                  <stop offset="95%" stopColor="#131317" stopOpacity={0} />
                </linearGradient>
              </defs>
              <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#F3F4F6" />
              <XAxis dataKey="date" axisLine={false} tickLine={false} tick={{ fontSize: 10, fontWeight: 'bold', fill: '#9CA3AF' }} dy={10} minTickGap={30} />
              <YAxis axisLine={false} tickLine={false} tick={{ fontSize: 10, fontWeight: 'bold', fill: '#9CA3AF' }} />
              <Tooltip contentStyle={{ borderRadius: '16px', border: 'none', boxShadow: '0 20px 40px rgba(0,0,0,0.1)', fontWeight: 'bold' }} />
              <Area type="monotone" dataKey="views" name="Page Views" stroke="#131317" strokeWidth={3} fillOpacity={1} fill="url(#colorViews)" activeDot={{ r: 6, fill: '#131317', stroke: '#fff', strokeWidth: 2 }} />
            </AreaChart>
          </ResponsiveContainer>
        </div>
      </div>

      {/* 3. SPLIT SECTION: PERANGKAT & HALAMAN POPULER */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        
        {/* Grafik Donat (Device Category) */}
        <div className="bg-white p-6 md:p-8 rounded-3xl border border-gray-100 shadow-sm">
          <div className="flex items-center gap-3 mb-6">
            <div className="p-2.5 bg-purple-50 text-purple-600 rounded-xl"><Smartphone size={18} /></div>
            <h3 className="text-sm font-black uppercase tracking-widest text-[#131317]">Perangkat Pengunjung</h3>
          </div>
          <div className="w-full h-[250px]">
            <ResponsiveContainer width="100%" height={250}>
              <PieChart>
                <Pie data={analytics.devices} cx="50%" cy="50%" innerRadius={70} outerRadius={90} paddingAngle={5} dataKey="value" stroke="none">
                  {analytics.devices.map((entry: any, index: number) => (
                    <Cell key={`cell-${index}`} fill={COLORS[index % COLORS.length]} />
                  ))}
                </Pie>
                <Tooltip contentStyle={{ borderRadius: '12px', border: 'none', boxShadow: '0 10px 30px rgba(0,0,0,0.1)', fontWeight: 'bold', fontSize: '12px' }} />
              </PieChart>
            </ResponsiveContainer>
          </div>
          <div className="flex justify-center gap-6 mt-2">
            {analytics.devices.map((device: any, idx: number) => (
              <div key={idx} className="flex items-center gap-2">
                <div className="w-3 h-3 rounded-full" style={{ backgroundColor: COLORS[idx % COLORS.length] }}></div>
                <span className="text-[11px] font-bold text-gray-500 uppercase tracking-widest">{device.name}</span>
              </div>
            ))}
          </div>
        </div>

        {/* List Halaman Paling Populer */}
        <div className="bg-white p-6 md:p-8 rounded-3xl border border-gray-100 shadow-sm">
          <div className="flex items-center gap-3 mb-6">
            <div className="p-2.5 bg-orange-50 text-orange-600 rounded-xl"><Globe size={18} /></div>
            <h3 className="text-sm font-black uppercase tracking-widest text-[#131317]">Top 5 Halaman</h3>
          </div>
          <div className="flex flex-col gap-4">
            {analytics.topPages.map((page: any, idx: number) => (
              <div key={idx} className="flex items-center justify-between p-4 bg-gray-50 rounded-2xl hover:bg-gray-100 transition-colors">
                <div className="flex items-center gap-4 overflow-hidden">
                  <div className="w-8 h-8 rounded-full bg-white border border-gray-200 flex items-center justify-center text-[10px] font-black text-gray-400 shrink-0">
                    {idx + 1}
                  </div>
                  <p className="text-[12px] font-bold text-[#131317] truncate">{page.path}</p>
                </div>
                <div className="shrink-0 pl-4">
                  <span className="bg-white px-3 py-1.5 rounded-lg border border-gray-200 text-[10px] font-black tracking-widest">
                    {page.views.toLocaleString('id-ID')} Views
                  </span>
                </div>
              </div>
            ))}
          </div>
        </div>

      </div>
    </div>
  );
}