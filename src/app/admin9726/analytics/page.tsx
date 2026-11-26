"use client";

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { db, auth } from '@/lib/firebase';
import { doc, getDoc, setDoc } from 'firebase/firestore';
import { onAuthStateChanged } from 'firebase/auth';
import { useRouter } from 'next/navigation';
import { PremiumAlert } from '@/lib/premiumAlert';
import {
  Activity, Globe, Tag, CheckCircle2, ExternalLink, RefreshCw,
  Users, Eye, Smartphone, ShieldCheck, Radio, MapPin,
  Compass, Save, Sliders, Flame, ArrowUpRight, ChevronDown, ChevronUp,
  HelpCircle, Info
} from 'lucide-react';
import {
  AreaChart, Area, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer,
  PieChart, Pie, Cell
} from 'recharts';

const DEVICE_COLORS = ['#131317', '#4B5563', '#9CA3AF', '#E5E7EB'];
const CHANNEL_COLORS = ['#3B82F6', '#10B981', '#8B5CF6', '#F59E0B', '#EF4444', '#6B7280', '#EC4899', '#6366F1'];

type TagSettings = {
  gtmId: string;
  gtmEnabled: boolean;
  gaId: string;
  gaEnabled: boolean;
  metaPixelId: string;
  metaPixelEnabled: boolean;
  tiktokPixelId: string;
  tiktokPixelEnabled: boolean;
  googleAdsId: string;
  googleAdsEnabled: boolean;
};

export default function WebAnalyticsDashboard() {
  const [activeTab, setActiveTab] = useState<'ANALYTICS' | 'TAG_MANAGER'>('ANALYTICS');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [savingSettings, setSavingSettings] = useState(false);
  const [analytics, setAnalytics] = useState<any>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Toggle untuk melihat semua saluran trafik
  const [showAllChannels, setShowAllChannels] = useState(false);

  // Form State untuk Tag & Pixel Manager
  const [tagSettings, setTagSettings] = useState<TagSettings>({
    gtmId: process.env.NEXT_PUBLIC_GTM_ID || 'GTM-MMKW7WQ4',
    gtmEnabled: true,
    gaId: process.env.NEXT_PUBLIC_GA_MEASUREMENT_ID || 'G-YS0HYGZ8YG',
    gaEnabled: true,
    metaPixelId: '',
    metaPixelEnabled: false,
    tiktokPixelId: '',
    tiktokPixelEnabled: false,
    googleAdsId: '',
    googleAdsEnabled: false,
  });

  const router = useRouter();

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (user) => {
      if (!user) {
        router.push('/admin9726/login');
        return;
      }
      const userDoc = await getDoc(doc(db, "users", user.uid));
      const role = userDoc.exists() ? userDoc.data().role : null;
      if (role === 'SUPERADMIN' || role === 'ADMIN') {
        loadData();
        loadTagSettings();
      } else {
        PremiumAlert.fire({
          title: 'Akses Ditolak',
          text: 'Hanya Admin atau Superadmin yang memiliki akses ke Web & Tag Analytics.',
          icon: 'error'
        });
        router.push('/admin9726');
      }
    });
    return () => unsubscribe();
  }, []);

  const loadData = async (isManual = false) => {
    if (isManual) setRefreshing(true);
    else setLoading(true);
    setErrorMsg(null);

    try {
      const res = await fetch('/api/analytics', { headers: { Authorization: `Bearer ${await auth.currentUser?.getIdToken()}` } });
      const json = await res.json();
      if (json.data) {
        setAnalytics(json.data);
      } else {
        setErrorMsg(json.error || 'Gagal memuat data dari Google Analytics.');
      }
    } catch (err: any) {
      console.error('Error fetching analytics:', err);
      setErrorMsg(err.message || 'Terjadi kesalahan jaringan.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  };

  const loadTagSettings = async () => {
    try {
      const snap = await getDoc(doc(db, 'settings', 'marketing_tags'));
      if (snap.exists()) {
        const d = snap.data();
        setTagSettings(prev => ({
          gtmId: d.gtmId || prev.gtmId,
          gtmEnabled: d.gtmEnabled ?? true,
          gaId: d.gaId || prev.gaId,
          gaEnabled: d.gaEnabled ?? true,
          metaPixelId: d.metaPixelId ?? '',
          metaPixelEnabled: d.metaPixelEnabled ?? false,
          tiktokPixelId: d.tiktokPixelId ?? '',
          tiktokPixelEnabled: d.tiktokPixelEnabled ?? false,
          googleAdsId: d.googleAdsId ?? '',
          googleAdsEnabled: d.googleAdsEnabled ?? false,
        }));
      }
    } catch (err) {
      console.error('Gagal membaca marketing tags dari Firestore:', err);
    }
  };

  const saveTagSettings = async () => {
    setSavingSettings(true);
    try {
      await setDoc(doc(db, 'settings', 'marketing_tags'), {
        ...tagSettings,
        updatedAt: new Date().toISOString(),
        updatedBy: auth.currentUser?.email || 'admin',
      }, { merge: true });

      PremiumAlert.fire({
        title: 'Pengaturan Disimpan!',
        text: 'Konfigurasi Pixel & Tag pelacak berhasil diperbarui dan langsung aktif untuk semua pengunjung.',
        icon: 'success',
      });
    } catch (err: any) {
      PremiumAlert.fire({
        title: 'Gagal Menyimpan',
        text: err.message || 'Terjadi kesalahan saat menyimpan pengaturan.',
        icon: 'error',
      });
    } finally {
      setSavingSettings(false);
    }
  };

  const totalUsers = analytics?.summary?.totalUsers || 0;
  const totalViews = analytics?.summary?.totalViews || 0;
  const realtimeUsers = analytics?.realtime?.activeUsers || 0;
  const avgViewsPerUser = totalUsers > 0 ? (totalViews / totalUsers).toFixed(1) : '0';

  const mobileUsers = analytics?.devices?.find((d: any) => d.name.toLowerCase() === 'mobile')?.value || 0;
  const mobilePct = totalUsers > 0 ? Math.round((mobileUsers / totalUsers) * 100) : 0;

  // Filter 5 teratas untuk tampilan bersih dan simetris
  const topCities = (analytics?.cities || []).slice(0, 5);
  const allChannels = analytics?.channels || [];
  const displayedChannels = showAllChannels ? allChannels : allChannels.slice(0, 5);
  const topPages = (analytics?.topPages || []).slice(0, 5);

  return (
    <div className="pb-28 font-sans text-[#131317]">
      {/* ── HEADER UTAMA ────────────────────────────────────────────────── */}
      <div className="mb-6 flex flex-col xl:flex-row justify-between items-start xl:items-center gap-6">
        <div>
          <div className="flex flex-wrap items-center gap-2 mb-2">
            <button
              onClick={() => loadData(true)}
              title="Klik untuk menyinkronkan data real-time"
              className="flex items-center gap-1.5 bg-[#131317] hover:bg-black text-white px-3 py-1 rounded-full text-[10px] font-black uppercase tracking-wider shadow-sm transition hover:scale-105 cursor-pointer"
            >
              <Flame size={12} className="text-orange-400 fill-orange-400 animate-pulse" />
              <span>{realtimeUsers} Pengunjung Aktif</span>
              <span className="text-white/40 text-[9px] ml-1">↺ sync</span>
            </button>

            <span className="text-[10px] font-black uppercase tracking-[0.2em] text-emerald-700 bg-emerald-50 px-2.5 py-1 rounded-full border border-emerald-200">
              Live GA4 &amp; GTM Connected
            </span>
          </div>

          <h1 className="text-3xl md:text-4xl font-black uppercase tracking-tight text-[#131317]">
            Web &amp; Tag Analytics
          </h1>
          <p className="text-xs md:text-sm text-gray-500 font-medium mt-1">
            Pantauan lalu lintas Google Analytics 4 dan manajemen Pixel iklan bose.id terpadu.
          </p>
        </div>

        {/* Action Buttons */}
        <div className="flex flex-wrap items-center gap-2 w-full xl:w-auto">
          <button
            onClick={() => loadData(true)}
            disabled={refreshing}
            className="flex items-center gap-2 bg-white border border-gray-200 hover:border-black text-[#131317] px-4 py-2.5 rounded-xl font-bold text-[11px] uppercase tracking-wider transition shadow-xs hover:shadow-sm cursor-pointer disabled:opacity-50"
          >
            <RefreshCw size={13} className={refreshing ? 'animate-spin' : ''} />
            {refreshing ? 'Menyinkronkan...' : 'Perbarui Data'}
          </button>

          <a
            href="https://tagassistant.google.com/?url=https%3A%2F%2Fbose.id"
            target="_blank"
            rel="noopener noreferrer"
            className="flex items-center gap-2 bg-white border border-blue-200 hover:border-blue-500 text-blue-600 px-4 py-2.5 rounded-xl font-bold text-[11px] uppercase tracking-wider transition shadow-xs hover:bg-blue-50/50 cursor-pointer"
          >
            <Radio size={13} />
            Tag Assistant
            <ExternalLink size={12} className="opacity-60" />
          </a>

          <a
            href="https://tagmanager.google.com"
            target="_blank"
            rel="noopener noreferrer"
            className="flex items-center gap-1.5 bg-[#131317] hover:bg-black text-white px-4 py-2.5 rounded-xl font-bold text-[11px] uppercase tracking-wider transition shadow-sm hover:-translate-y-0.5 cursor-pointer"
          >
            <Tag size={13} />
            GTM Console
            <ExternalLink size={11} className="opacity-60" />
          </a>

          <a
            href="https://analytics.google.com"
            target="_blank"
            rel="noopener noreferrer"
            className="flex items-center gap-1.5 bg-[#131317] hover:bg-black text-white px-4 py-2.5 rounded-xl font-bold text-[11px] uppercase tracking-wider transition shadow-sm hover:-translate-y-0.5 cursor-pointer"
          >
            <Activity size={13} />
            GA4 Console
            <ExternalLink size={11} className="opacity-60" />
          </a>
        </div>
      </div>

      {/* ── 2 TAB SAJA: BERSIH & FOKUS ───────────────────────────────────── */}
      <div className="flex items-center gap-1.5 mb-8 bg-black/5 p-1.5 rounded-2xl w-fit">
        <button
          onClick={() => setActiveTab('ANALYTICS')}
          className={`flex items-center gap-2 px-5 py-2.5 text-[11px] font-black uppercase tracking-wider rounded-xl transition-all cursor-pointer ${
            activeTab === 'ANALYTICS'
              ? 'bg-white text-[#131317] shadow-sm'
              : 'text-gray-500 hover:text-gray-900 hover:bg-white/50'
          }`}
        >
          <Activity size={14} />
          Laporan Audiens &amp; Trafik
        </button>

        <button
          onClick={() => setActiveTab('TAG_MANAGER')}
          className={`flex items-center gap-2 px-5 py-2.5 text-[11px] font-black uppercase tracking-wider rounded-xl transition-all cursor-pointer ${
            activeTab === 'TAG_MANAGER'
              ? 'bg-white text-[#131317] shadow-sm'
              : 'text-gray-500 hover:text-gray-900 hover:bg-white/50'
          }`}
        >
          <Sliders size={14} />
          Pengaturan Pixel &amp; Tag Iklan
        </button>
      </div>

      {/* ══════════════════════════════════════════════════════════════════
          TAB 1: LAPORAN AUDIENS & TRAFIK LENGKAP
      ══════════════════════════════════════════════════════════════════ */}
      {activeTab === 'ANALYTICS' && (
        <div className="space-y-8">
          {/* KPI METRIC CARDS (Hoverable & Clickable) */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            {/* Realtime Live */}
            <div 
              onClick={() => loadData(true)}
              className="bg-gradient-to-br from-[#131317] to-[#24242d] text-white p-5 rounded-2xl shadow-sm hover:shadow-md border border-white/10 flex flex-col justify-between transition-all hover:-translate-y-0.5 cursor-pointer group"
            >
              <div className="flex items-center justify-between mb-3">
                <span className="text-[10px] font-black uppercase tracking-wider text-emerald-400">Live Saat Ini (30m)</span>
                <span className="flex h-2.5 w-2.5 relative">
                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75"></span>
                  <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-emerald-400"></span>
                </span>
              </div>
              <div>
                <p className="text-3xl font-black text-white group-hover:scale-105 transition-transform origin-left">{realtimeUsers}</p>
                <p className="text-[11px] text-gray-400 mt-1 font-medium">Klik untuk refresh</p>
              </div>
            </div>

            {/* Total Users 30 Hari */}
            <div className="bg-white p-5 rounded-2xl border border-gray-100 shadow-sm hover:shadow-md transition-all hover:border-gray-200 flex flex-col justify-between">
              <div className="flex items-center justify-between mb-3">
                <span className="text-[10px] font-black uppercase tracking-wider text-gray-400">Total Pengunjung (30 Hari)</span>
                <div className="w-8 h-8 rounded-lg bg-blue-50 text-blue-600 flex items-center justify-center">
                  <Users size={16} />
                </div>
              </div>
              <div>
                <p className="text-3xl font-black text-[#131317]">
                  {loading ? '...' : totalUsers.toLocaleString('id-ID')}
                </p>
                <p className="text-[11px] text-gray-400 mt-1 font-medium">Pengguna aktif unik</p>
              </div>
            </div>

            {/* Total Page Views 30 Hari */}
            <div className="bg-white p-5 rounded-2xl border border-gray-100 shadow-sm hover:shadow-md transition-all hover:border-gray-200 flex flex-col justify-between">
              <div className="flex items-center justify-between mb-3">
                <span className="text-[10px] font-black uppercase tracking-wider text-gray-400">Total Tayangan Halaman</span>
                <div className="w-8 h-8 rounded-lg bg-emerald-50 text-emerald-600 flex items-center justify-center">
                  <Eye size={16} />
                </div>
              </div>
              <div>
                <p className="text-3xl font-black text-[#131317]">
                  {loading ? '...' : totalViews.toLocaleString('id-ID')}
                </p>
                <p className="text-[11px] text-gray-400 mt-1 font-medium">{avgViewsPerUser}x halaman per kunjungan</p>
              </div>
            </div>

            {/* Mobile Traffic % */}
            <div className="bg-white p-5 rounded-2xl border border-gray-100 shadow-sm hover:shadow-md transition-all hover:border-gray-200 flex flex-col justify-between">
              <div className="flex items-center justify-between mb-3">
                <span className="text-[10px] font-black uppercase tracking-wider text-gray-400">Trafik Smartphone</span>
                <div className="w-8 h-8 rounded-lg bg-purple-50 text-purple-600 flex items-center justify-center">
                  <Smartphone size={16} />
                </div>
              </div>
              <div>
                <p className="text-3xl font-black text-[#131317]">
                  {loading ? '...' : `${mobilePct}%`}
                </p>
                <p className="text-[11px] text-gray-400 mt-1 font-medium">{mobileUsers.toLocaleString('id-ID')} pengguna via HP</p>
              </div>
            </div>
          </div>

          {/* GRAFIK TREN HARIAN (30 HARI) */}
          <div className="bg-white p-6 md:p-8 rounded-2xl border border-gray-100 shadow-sm">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-6">
              <div>
                <div className="flex items-center gap-2 mb-1">
                  <Activity size={18} className="text-emerald-500" />
                  <h3 className="text-base font-black uppercase tracking-tight text-[#131317]">
                    Grafik Tren Trafik Kunjungan (30 Hari Terakhir)
                  </h3>
                </div>
                <p className="text-xs text-gray-400 font-medium">
                  Arahkan kursor ke grafik untuk melihat detail harian Page Views vs Unique Users
                </p>
              </div>
              <div className="flex items-center gap-4 text-xs font-bold">
                <div className="flex items-center gap-2">
                  <div className="w-3 h-3 rounded-full bg-[#131317]" />
                  <span className="text-gray-600">Page Views</span>
                </div>
                <div className="flex items-center gap-2">
                  <div className="w-3 h-3 rounded-full bg-blue-500" />
                  <span className="text-gray-600">Users</span>
                </div>
              </div>
            </div>

            {loading ? (
              <div className="h-[280px] flex flex-col items-center justify-center text-gray-400">
                <div className="w-8 h-8 border-3 border-gray-200 border-t-[#131317] rounded-full animate-spin mb-3" />
                <p className="text-xs font-bold tracking-widest uppercase">Memuat grafik Google...</p>
              </div>
            ) : errorMsg ? (
              <div className="p-8 bg-red-50 text-red-600 rounded-xl text-center text-sm font-semibold">
                {errorMsg}
              </div>
            ) : (
              <div className="w-full h-[320px]">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={analytics?.traffic || []} margin={{ top: 10, right: 10, left: -20, bottom: 0 }}>
                    <defs>
                      <linearGradient id="gradientViews" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor="#131317" stopOpacity={0.25} />
                        <stop offset="95%" stopColor="#131317" stopOpacity={0} />
                      </linearGradient>
                      <linearGradient id="gradientUsers" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor="#3B82F6" stopOpacity={0.25} />
                        <stop offset="95%" stopColor="#3B82F6" stopOpacity={0} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#F3F4F6" />
                    <XAxis
                      dataKey="date"
                      axisLine={false}
                      tickLine={false}
                      tick={{ fontSize: 10, fontWeight: 'bold', fill: '#9CA3AF' }}
                      dy={10}
                      minTickGap={25}
                    />
                    <YAxis
                      axisLine={false}
                      tickLine={false}
                      tick={{ fontSize: 10, fontWeight: 'bold', fill: '#9CA3AF' }}
                    />
                    <Tooltip
                      contentStyle={{
                        borderRadius: '14px',
                        border: '1px solid #E5E7EB',
                        boxShadow: '0 10px 30px rgba(0,0,0,0.08)',
                        fontSize: '12px',
                        fontWeight: 'bold',
                      }}
                    />
                    <Area
                      type="monotone"
                      dataKey="views"
                      name="Page Views"
                      stroke="#131317"
                      strokeWidth={2.5}
                      fillOpacity={1}
                      fill="url(#gradientViews)"
                    />
                    <Area
                      type="monotone"
                      dataKey="users"
                      name="Unique Users"
                      stroke="#3B82F6"
                      strokeWidth={2}
                      fillOpacity={1}
                      fill="url(#gradientUsers)"
                    />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            )}
          </div>

          {/* ── PASANGAN 1: KOTA (TOP 5) & SALURAN TRAFIK (TOP 5 + SCROLL) ── */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-stretch">
            {/* Kolom Kiri: Demografi Kota (Persis Top 5) */}
            <div className="bg-white p-6 md:p-8 rounded-2xl border border-gray-100 shadow-sm flex flex-col justify-between">
              <div>
                <div className="flex items-center justify-between mb-1">
                  <div className="flex items-center gap-2">
                    <MapPin size={18} className="text-red-500" />
                    <h3 className="text-base font-black uppercase tracking-tight text-[#131317]">
                      Demografi Kota (Top 5)
                    </h3>
                  </div>
                  <span className="text-[10px] font-bold text-gray-400 uppercase tracking-widest">Indonesia</span>
                </div>
                <p className="text-xs text-gray-400 font-medium mb-6">
                  Kota dengan sebaran pengguna terbanyak dalam 30 hari terakhir
                </p>

                <div className="space-y-4">
                  {topCities.map((c: any, idx: number) => {
                    const maxUsers = topCities[0]?.users || 1;
                    const pct = Math.round((c.users / maxUsers) * 100);
                    return (
                      <div key={idx} className="space-y-1.5 group">
                        <div className="flex justify-between items-center text-xs font-bold">
                          <span className="flex items-center gap-2 text-gray-800 group-hover:text-black transition-colors">
                            <span className="w-5 h-5 rounded-full bg-gray-100 flex items-center justify-center text-[10px] font-black text-gray-400 font-mono">
                              #{idx + 1}
                            </span>
                            {c.city}
                          </span>
                          <span className="font-mono text-gray-900 font-black">{c.users.toLocaleString('id-ID')} users</span>
                        </div>
                        <div className="w-full h-2 bg-gray-100 rounded-full overflow-hidden">
                          <div
                            className="h-full bg-[#131317] rounded-full transition-all duration-700 group-hover:bg-blue-600"
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              <div className="mt-6 pt-4 border-t border-gray-100 flex items-center justify-between text-[11px] text-gray-400 font-medium">
                <span>Total 5 Kota Teratas:</span>
                <span className="font-mono font-bold text-gray-700">
                  {topCities.reduce((acc: number, curr: any) => acc + curr.users, 0).toLocaleString('id-ID')} Pengunjung
                </span>
              </div>
            </div>

            {/* Kolom Kanan: Saluran Sumber Trafik (Top 5 + Scroll/Lihat Semua) */}
            <div className="bg-white p-6 md:p-8 rounded-2xl border border-gray-100 shadow-sm flex flex-col justify-between">
              <div>
                <div className="flex items-center justify-between mb-1">
                  <div className="flex items-center gap-2">
                    <Compass size={18} className="text-blue-500" />
                    <h3 className="text-base font-black uppercase tracking-tight text-[#131317]">
                      Saluran Sumber Trafik
                    </h3>
                  </div>
                  {allChannels.length > 5 && (
                    <button
                      onClick={() => setShowAllChannels(!showAllChannels)}
                      className="text-[11px] font-bold text-blue-600 hover:text-blue-800 flex items-center gap-1 transition cursor-pointer"
                    >
                      {showAllChannels ? 'Tampilkan 5 Saja' : `Lihat Semua (${allChannels.length})`}
                      {showAllChannels ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
                    </button>
                  )}
                </div>
                <p className="text-xs text-gray-400 font-medium mb-4">
                  Dari mana pengunjung menemukan dan mengakses situs bose.id
                </p>

                {/* Box scrollable yang rapi jika diperluas */}
                <div className={`space-y-2.5 transition-all duration-300 ${showAllChannels ? 'max-h-[310px] overflow-y-auto pr-1' : ''}`}>
                  {displayedChannels.map((ch: any, idx: number) => (
                    <div
                      key={idx}
                      className="flex items-center justify-between p-3 bg-gray-50/80 hover:bg-gray-100/80 rounded-xl border border-gray-100 transition-colors"
                    >
                      <div className="flex items-center gap-3">
                        <span
                          className="w-2.5 h-2.5 rounded-full shrink-0"
                          style={{ backgroundColor: CHANNEL_COLORS[idx % CHANNEL_COLORS.length] }}
                        />
                        <div>
                          <p className="text-[12px] font-black uppercase tracking-wider text-[#131317]">{ch.channel}</p>
                          <p className="text-[10px] text-gray-400 font-medium">{ch.users} pengguna aktif</p>
                        </div>
                      </div>
                      <span className="font-mono text-[11px] font-bold bg-white px-2.5 py-1 rounded-lg border border-gray-200 text-gray-800 shadow-2xs">
                        {ch.sessions.toLocaleString('id-ID')} Sesi
                      </span>
                    </div>
                  ))}
                </div>
              </div>

              <div className="mt-4 pt-4 border-t border-gray-100 flex items-center justify-between text-[11px] text-gray-400 font-medium">
                <span>Mode Tampilan:</span>
                <span className="text-gray-600 font-bold">
                  {showAllChannels ? `Menampilkan semua (${allChannels.length})` : 'Top 5 Saluran Terbesar'}
                </span>
              </div>
            </div>
          </div>

          {/* ── PASANGAN 2: PERANGKAT & TOP 5 HALAMAN TERAMAI (CLICKABLE!) ── */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-stretch">
            {/* Donut Perangkat */}
            <div className="bg-white p-6 md:p-8 rounded-2xl border border-gray-100 shadow-sm flex flex-col justify-between">
              <div>
                <div className="flex items-center gap-2 mb-1">
                  <Smartphone size={18} className="text-purple-600" />
                  <h3 className="text-base font-black uppercase tracking-tight text-[#131317]">
                    Distribusi Perangkat Pengunjung
                  </h3>
                </div>
                <p className="text-xs text-gray-400 font-medium mb-4">
                  Perbandingan Mobile, Desktop, dan Tablet
                </p>
              </div>

              <div className="w-full h-[200px] flex items-center justify-center my-2">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie
                      data={analytics?.devices || []}
                      cx="50%"
                      cy="50%"
                      innerRadius={60}
                      outerRadius={82}
                      paddingAngle={4}
                      dataKey="value"
                      stroke="none"
                    >
                      {(analytics?.devices || []).map((entry: any, index: number) => (
                        <Cell key={`cell-${index}`} fill={DEVICE_COLORS[index % DEVICE_COLORS.length]} />
                      ))}
                    </Pie>
                    <Tooltip
                      contentStyle={{
                        borderRadius: '12px',
                        border: 'none',
                        boxShadow: '0 10px 30px rgba(0,0,0,0.1)',
                        fontWeight: 'bold',
                        fontSize: '12px'
                      }}
                    />
                  </PieChart>
                </ResponsiveContainer>
              </div>

              <div className="grid grid-cols-3 gap-2.5 pt-4 border-t border-gray-100">
                {(analytics?.devices || []).map((device: any, idx: number) => {
                  const pct = totalUsers > 0 ? Math.round((device.value / totalUsers) * 100) : 0;
                  return (
                    <div key={idx} className="p-2.5 bg-gray-50 rounded-xl text-center">
                      <div className="flex items-center justify-center gap-1.5 mb-0.5">
                        <span className="w-2 h-2 rounded-full" style={{ backgroundColor: DEVICE_COLORS[idx % DEVICE_COLORS.length] }} />
                        <span className="text-[10px] font-black uppercase tracking-wider text-gray-500">{device.name}</span>
                      </div>
                      <p className="text-sm font-black text-[#131317]">{pct}%</p>
                      <p className="text-[10px] text-gray-400 font-mono">{device.value} users</p>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Top 5 Halaman Teramai (SUPER CLICKABLE!) */}
            <div className="bg-white p-6 md:p-8 rounded-2xl border border-gray-100 shadow-sm flex flex-col justify-between">
              <div>
                <div className="flex items-center justify-between mb-1">
                  <div className="flex items-center gap-2">
                    <Globe size={18} className="text-orange-500" />
                    <h3 className="text-base font-black uppercase tracking-tight text-[#131317]">
                      Top 5 Halaman Teramai
                    </h3>
                  </div>
                  <span className="text-[10px] font-bold text-gray-400 uppercase tracking-widest">Klik untuk buka</span>
                </div>
                <p className="text-xs text-gray-400 font-medium mb-4">
                  Klik halaman untuk membuka langsung di tab baru
                </p>

                <div className="space-y-2.5">
                  {topPages.map((page: any, idx: number) => (
                    <a
                      key={idx}
                      href={page.path}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex items-center justify-between p-3 bg-gray-50 hover:bg-[#131317] text-[#131317] hover:text-white rounded-xl transition-all duration-200 border border-gray-100 group cursor-pointer shadow-2xs hover:shadow-sm hover:-translate-y-0.5"
                    >
                      <div className="flex items-center gap-3 overflow-hidden min-w-0">
                        <span className="w-6 h-6 rounded-lg bg-white border border-gray-200 group-hover:border-white/20 group-hover:bg-white/10 group-hover:text-white flex items-center justify-center text-[10px] font-black text-gray-400 shrink-0 transition-colors">
                          #{idx + 1}
                        </span>
                        <p className="text-[12px] font-mono font-bold truncate group-hover:text-white transition-colors">
                          {page.path}
                        </p>
                      </div>

                      <div className="flex items-center gap-2 shrink-0 pl-2">
                        <span className="bg-white group-hover:bg-white/20 group-hover:text-white px-2.5 py-1 rounded-lg border border-gray-200 group-hover:border-white/20 text-[10px] font-black tracking-wide text-[#131317] transition-colors font-mono">
                          {page.views.toLocaleString('id-ID')} views
                        </span>
                        <ArrowUpRight size={14} className="opacity-40 group-hover:opacity-100 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 transition-all" />
                      </div>
                    </a>
                  ))}
                </div>
              </div>

              <div className="mt-4 pt-4 border-t border-gray-100 flex items-center justify-between text-[11px] text-gray-400 font-medium">
                <span>Rute Terbanyak:</span>
                <span className="font-mono font-bold text-gray-800">{topPages[0]?.path || '/'}</span>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ══════════════════════════════════════════════════════════════════
          TAB 2: PENGATURAN PIXEL & TAG MANAGER MANDIRI
      ══════════════════════════════════════════════════════════════════ */}
      {activeTab === 'TAG_MANAGER' && (
        <div className="space-y-8">
          {/* BANNER EDUKASI YANG SANGAT JELAS */}
          <div className="bg-gradient-to-r from-[#131317] via-[#1e1e28] to-[#131317] text-white p-6 md:p-8 rounded-3xl shadow-lg border border-white/10 flex flex-col md:flex-row items-start md:items-center justify-between gap-6">
            <div className="max-w-2xl">
              <span className="text-[10px] font-black uppercase tracking-widest text-emerald-400 bg-emerald-500/10 px-3 py-1 rounded-full border border-emerald-500/20">
                Pusat Kendali Pixel Iklan &amp; GTM
              </span>
              <h2 className="text-2xl font-black uppercase tracking-tight text-white mt-2">
                Kelola Semua Tag Iklan Tanpa Buka Web Luar
              </h2>
              <p className="text-xs text-gray-300 mt-1 leading-relaxed">
                Tinggal masukkan ID Pixel di bawah ini dan klik <strong>Simpan Perubahan</strong>. Website bose.id akan otomatis mengaktifkan pelacakan iklan untuk semua pengunjung tanpa perlu mengedit kodingan atau buka Google Tag Manager eksternal.
              </p>
            </div>
            <button
              onClick={saveTagSettings}
              disabled={savingSettings}
              className="flex items-center gap-2 bg-white text-[#131317] hover:bg-gray-100 px-6 py-3.5 rounded-xl font-black text-xs uppercase tracking-wider transition shadow-md hover:-translate-y-0.5 cursor-pointer disabled:opacity-50 shrink-0"
            >
              <Save size={16} />
              {savingSettings ? 'Menyimpan...' : 'Simpan Semua Perubahan'}
            </button>
          </div>

          {/* KOTAK PENJELASAN KEMANA DATA PERGI */}
          <div className="bg-blue-50/60 border border-blue-200/80 rounded-2xl p-4 md:p-5 flex items-start gap-3.5">
            <Info size={20} className="text-blue-600 shrink-0 mt-0.5" />
            <div className="text-xs text-blue-900 leading-relaxed font-medium">
              <p className="font-bold mb-1">Ke mana data dikirim setelah Anda memasukkan Pixel ID?</p>
              <ul className="list-disc list-inside space-y-1 text-blue-800">
                <li><strong>Meta Pixel (Facebook/IG):</strong> Data pengunjung akan otomatis masuk ke <em>Facebook Ads Manager</em> Anda untuk retargeting iklan di Instagram &amp; Facebook.</li>
                <li><strong>TikTok Pixel:</strong> Data pengunjung akan otomatis masuk ke <em>TikTok Ads Manager</em> Anda untuk retargeting video iklan.</li>
                <li><strong>Google Ads:</strong> Mencatat hasil penjualan yang berasal dari iklan pencarian Google.</li>
                <li><strong>Laporan Trafik &amp; Pengunjung di Tab 1:</strong> Ditarik dari <em>Google Analytics</em> (menampilkan siapa saja yang membuka web dari semua sumber).</li>
              </ul>
            </div>
          </div>

          {/* FORM GRID */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            {/* 1. GOOGLE TAG MANAGER */}
            <div className="bg-white p-6 rounded-2xl border border-gray-200/90 shadow-sm flex flex-col justify-between">
              <div>
                <div className="flex items-center justify-between mb-4">
                  <div className="flex items-center gap-2.5">
                    <div className="w-9 h-9 rounded-xl bg-blue-50 text-blue-600 flex items-center justify-center font-bold">
                      <Tag size={18} />
                    </div>
                    <div>
                      <h3 className="text-sm font-black uppercase tracking-wider text-[#131317]">Google Tag Manager (GTM)</h3>
                      <p className="text-[11px] text-gray-400">Container induk script tracking</p>
                    </div>
                  </div>
                  <label className="relative inline-flex items-center cursor-pointer">
                    <input
                      type="checkbox"
                      checked={tagSettings.gtmEnabled}
                      onChange={e => setTagSettings({ ...tagSettings, gtmEnabled: e.target.checked })}
                      className="sr-only peer"
                    />
                    <div className="w-11 h-6 bg-gray-200 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-emerald-600"></div>
                  </label>
                </div>
                <div className="space-y-2">
                  <label className="text-[11px] font-black uppercase tracking-wider text-gray-500">Container ID</label>
                  <input
                    type="text"
                    value={tagSettings.gtmId}
                    onChange={e => setTagSettings({ ...tagSettings, gtmId: e.target.value.trim() })}
                    placeholder="GTM-XXXXXXX"
                    className="w-full bg-gray-50 border border-gray-200 rounded-xl px-4 py-2.5 text-xs font-mono font-bold text-[#131317] focus:bg-white focus:border-black outline-none transition"
                  />
                </div>
              </div>
              <p className="text-[11px] text-gray-400 mt-4 pt-3 border-t border-gray-100">
                Format: <code className="font-bold text-gray-700">GTM-MMKW7WQ4</code>. Terinjeksi otomatis di head &amp; noscript body.
              </p>
            </div>

            {/* 2. GOOGLE ANALYTICS 4 */}
            <div className="bg-white p-6 rounded-2xl border border-gray-200/90 shadow-sm flex flex-col justify-between">
              <div>
                <div className="flex items-center justify-between mb-4">
                  <div className="flex items-center gap-2.5">
                    <div className="w-9 h-9 rounded-xl bg-amber-50 text-amber-600 flex items-center justify-center font-bold">
                      <Activity size={18} />
                    </div>
                    <div>
                      <h3 className="text-sm font-black uppercase tracking-wider text-[#131317]">Google Analytics 4 (GA4)</h3>
                      <p className="text-[11px] text-gray-400">Pengukuran pengunjung &amp; e-commerce</p>
                    </div>
                  </div>
                  <label className="relative inline-flex items-center cursor-pointer">
                    <input
                      type="checkbox"
                      checked={tagSettings.gaEnabled}
                      onChange={e => setTagSettings({ ...tagSettings, gaEnabled: e.target.checked })}
                      className="sr-only peer"
                    />
                    <div className="w-11 h-6 bg-gray-200 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-emerald-600"></div>
                  </label>
                </div>
                <div className="space-y-2">
                  <label className="text-[11px] font-black uppercase tracking-wider text-gray-500">Measurement ID</label>
                  <input
                    type="text"
                    value={tagSettings.gaId}
                    onChange={e => setTagSettings({ ...tagSettings, gaId: e.target.value.trim() })}
                    placeholder="G-XXXXXXXXXX"
                    className="w-full bg-gray-50 border border-gray-200 rounded-xl px-4 py-2.5 text-xs font-mono font-bold text-[#131317] focus:bg-white focus:border-black outline-none transition"
                  />
                </div>
              </div>
              <p className="text-[11px] text-gray-400 mt-4 pt-3 border-t border-gray-100">
                Format: <code className="font-bold text-gray-700">G-YS0HYGZ8YG</code>. Mendukung Google Consent Mode v2.
              </p>
            </div>

            {/* 3. META (FACEBOOK) PIXEL */}
            <div className="bg-white p-6 rounded-2xl border border-gray-200/90 shadow-sm flex flex-col justify-between">
              <div>
                <div className="flex items-center justify-between mb-4">
                  <div className="flex items-center gap-2.5">
                    <div className="w-9 h-9 rounded-xl bg-blue-100 text-blue-700 flex items-center justify-center font-bold">
                      <span className="text-sm font-black">f</span>
                    </div>
                    <div>
                      <h3 className="text-sm font-black uppercase tracking-wider text-[#131317]">Meta (Facebook &amp; IG) Pixel</h3>
                      <p className="text-[11px] text-gray-400">Tracking iklan Instagram &amp; Facebook Ads</p>
                    </div>
                  </div>
                  <label className="relative inline-flex items-center cursor-pointer">
                    <input
                      type="checkbox"
                      checked={tagSettings.metaPixelEnabled}
                      onChange={e => setTagSettings({ ...tagSettings, metaPixelEnabled: e.target.checked })}
                      className="sr-only peer"
                    />
                    <div className="w-11 h-6 bg-gray-200 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-emerald-600"></div>
                  </label>
                </div>
                <div className="space-y-2">
                  <label className="text-[11px] font-black uppercase tracking-wider text-gray-500">Pixel ID (Angka)</label>
                  <input
                    type="text"
                    value={tagSettings.metaPixelId}
                    onChange={e => setTagSettings({ ...tagSettings, metaPixelId: e.target.value.trim() })}
                    placeholder="Contoh: 123456789012345"
                    className="w-full bg-gray-50 border border-gray-200 rounded-xl px-4 py-2.5 text-xs font-mono font-bold text-[#131317] focus:bg-white focus:border-black outline-none transition"
                  />
                </div>
              </div>
              <p className="text-[11px] text-gray-400 mt-4 pt-3 border-t border-gray-100">
                Ambil dari Facebook Events Manager. Otomatis kirim event PageView, AddToCart, &amp; Purchase.
              </p>
            </div>

            {/* 4. TIKTOK PIXEL */}
            <div className="bg-white p-6 rounded-2xl border border-gray-200/90 shadow-sm flex flex-col justify-between">
              <div>
                <div className="flex items-center justify-between mb-4">
                  <div className="flex items-center gap-2.5">
                    <div className="w-9 h-9 rounded-xl bg-gray-900 text-white flex items-center justify-center font-bold">
                      <span className="text-xs font-black">TT</span>
                    </div>
                    <div>
                      <h3 className="text-sm font-black uppercase tracking-wider text-[#131317]">TikTok Pixel</h3>
                      <p className="text-[11px] text-gray-400">Tracking kampanye TikTok Ads</p>
                    </div>
                  </div>
                  <label className="relative inline-flex items-center cursor-pointer">
                    <input
                      type="checkbox"
                      checked={tagSettings.tiktokPixelEnabled}
                      onChange={e => setTagSettings({ ...tagSettings, tiktokPixelEnabled: e.target.checked })}
                      className="sr-only peer"
                    />
                    <div className="w-11 h-6 bg-gray-200 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-emerald-600"></div>
                  </label>
                </div>
                <div className="space-y-2">
                  <label className="text-[11px] font-black uppercase tracking-wider text-gray-500">TikTok Pixel ID</label>
                  <input
                    type="text"
                    value={tagSettings.tiktokPixelId}
                    onChange={e => setTagSettings({ ...tagSettings, tiktokPixelId: e.target.value.trim() })}
                    placeholder="Contoh: C9XXXXXXXXXXXXXXXXXX"
                    className="w-full bg-gray-50 border border-gray-200 rounded-xl px-4 py-2.5 text-xs font-mono font-bold text-[#131317] focus:bg-white focus:border-black outline-none transition"
                  />
                </div>
              </div>
              <p className="text-[11px] text-gray-400 mt-4 pt-3 border-t border-gray-100">
                Ambil dari TikTok Ads Manager &gt; Assets &gt; Events.
              </p>
            </div>

            {/* 5. GOOGLE ADS CONVERSION */}
            <div className="bg-white p-6 rounded-2xl border border-gray-200/90 shadow-sm flex flex-col justify-between md:col-span-2">
              <div>
                <div className="flex items-center justify-between mb-4">
                  <div className="flex items-center gap-2.5">
                    <div className="w-9 h-9 rounded-xl bg-emerald-50 text-emerald-600 flex items-center justify-center font-bold">
                      <span className="text-xs font-black">Ads</span>
                    </div>
                    <div>
                      <h3 className="text-sm font-black uppercase tracking-wider text-[#131317]">Google Ads Conversion</h3>
                      <p className="text-[11px] text-gray-400">Pelacakan konversi transaksi iklan Google</p>
                    </div>
                  </div>
                  <label className="relative inline-flex items-center cursor-pointer">
                    <input
                      type="checkbox"
                      checked={tagSettings.googleAdsEnabled}
                      onChange={e => setTagSettings({ ...tagSettings, googleAdsEnabled: e.target.checked })}
                      className="sr-only peer"
                    />
                    <div className="w-11 h-6 bg-gray-200 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-emerald-600"></div>
                  </label>
                </div>
                <div className="space-y-2">
                  <label className="text-[11px] font-black uppercase tracking-wider text-gray-500">Conversion ID (AW-XXXX)</label>
                  <input
                    type="text"
                    value={tagSettings.googleAdsId}
                    onChange={e => setTagSettings({ ...tagSettings, googleAdsId: e.target.value.trim() })}
                    placeholder="AW-XXXXXXXXX"
                    className="w-full bg-gray-50 border border-gray-200 rounded-xl px-4 py-2.5 text-xs font-mono font-bold text-[#131317] focus:bg-white focus:border-black outline-none transition"
                  />
                </div>
              </div>
              <p className="text-[11px] text-gray-400 mt-4 pt-3 border-t border-gray-100">
                Format: <code className="font-bold text-gray-700">AW-123456789</code>. Mengirimkan konversi purchase transaksi lunas secara otomatis.
              </p>
            </div>
          </div>

          <div className="flex justify-end pt-2">
            <button
              onClick={saveTagSettings}
              disabled={savingSettings}
              className="flex items-center gap-2 bg-[#131317] hover:bg-black text-white px-8 py-4 rounded-2xl font-black text-xs uppercase tracking-wider transition shadow-lg hover:-translate-y-0.5 cursor-pointer disabled:opacity-50"
            >
              <Save size={16} />
              {savingSettings ? 'Menyimpan ke Cloud...' : 'Simpan Semua Konfigurasi Tag'}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
