"use client";

import AdminPageTitle from '@/components/admin/AdminPageTitle';
import { useEffect, useState } from 'react';
import Link from '@/components/AppLink';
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
    <div className="max-w-[1360px] mx-auto pb-28 text-black">
      {/* ── HEADER UTAMA ────────────────────────────────────────────────── */}
      <div className="mb-7 flex flex-col xl:flex-row justify-between items-start xl:items-end gap-5">
        <div>
          <div className="flex flex-wrap items-center gap-2.5 text-xs text-neutral-500 mb-1.5">
            <span className="inline-block w-2 h-2 rounded-full bg-emerald-600 animate-pulse" />
            <span>GA4 &amp; GTM Terhubung · <strong className="text-black tabular-nums">{realtimeUsers} pengunjung aktif</strong></span>
          </div>
          <AdminPageTitle title="Analitik Web & Tag" desc="Pantauan lalu lintas Google Analytics 4 dan pengaturan Pixel iklan bose.id." />
        </div>

        <div className="flex flex-wrap items-center gap-2 w-full xl:w-auto">
          <button
            onClick={() => loadData(true)}
            disabled={refreshing}
            className="flex items-center gap-2 bg-white border border-black/15 hover:border-black text-black px-4 h-10 text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50"
          >
            <RefreshCw size={13} className={refreshing ? 'animate-spin' : ''} />
            {refreshing ? 'Menyinkronkan...' : 'Perbarui Data'}
          </button>
          <a
            href="https://tagassistant.google.com/?url=https%3A%2F%2Fbose.id"
            target="_blank"
            rel="noopener noreferrer"
            className="flex items-center gap-1.5 bg-white border border-black/15 hover:border-black text-black px-4 h-10 text-xs font-semibold transition-colors"
          >
            Tag Assistant <ExternalLink size={12} className="text-neutral-400" />
          </a>
          <a
            href="https://tagmanager.google.com"
            target="_blank"
            rel="noopener noreferrer"
            className="flex items-center gap-1.5 bg-white border border-black/15 hover:border-black text-black px-4 h-10 text-xs font-semibold transition-colors"
          >
            GTM <ExternalLink size={12} className="text-neutral-400" />
          </a>
          <a
            href="https://analytics.google.com"
            target="_blank"
            rel="noopener noreferrer"
            className="flex items-center gap-1.5 bg-black hover:bg-neutral-800 text-white px-4 h-10 text-xs font-semibold transition-colors"
          >
            GA4 Console <ExternalLink size={12} className="opacity-70" />
          </a>
        </div>
      </div>

      {/* ── UNDERLINE TABS ───────────────────────────────────── */}
      <div className="flex items-center gap-7 mb-7 border-b border-black/10">
        <button
          onClick={() => setActiveTab('ANALYTICS')}
          className={`flex items-center gap-2 pb-3 text-xs border-b-2 -mb-px transition-colors cursor-pointer ${
            activeTab === 'ANALYTICS' ? 'border-black text-black font-semibold' : 'border-transparent text-neutral-400 hover:text-black font-medium'
          }`}
        >
          <Activity size={13} />
          Audiens &amp; Trafik
        </button>

        <button
          onClick={() => setActiveTab('TAG_MANAGER')}
          className={`flex items-center gap-2 pb-3 text-xs border-b-2 -mb-px transition-colors cursor-pointer ${
            activeTab === 'TAG_MANAGER' ? 'border-black text-black font-semibold' : 'border-transparent text-neutral-400 hover:text-black font-medium'
          }`}
        >
          <Sliders size={13} />
          Pixel &amp; Tag Iklan
        </button>
      </div>

      {/* ══════════════════════════════════════════════════════════════════
          TAB 1: LAPORAN AUDIENS & TRAFIK LENGKAP
      ══════════════════════════════════════════════════════════════════ */}
      {activeTab === 'ANALYTICS' && (
        <div className="space-y-6">
          {/* KPI STRIP */}
          <div className="grid grid-cols-2 lg:grid-cols-4 border border-black/10 bg-white divide-y lg:divide-y-0 divide-x divide-black/10">
            <div onClick={() => loadData(true)} className="p-6 cursor-pointer hover:bg-neutral-50 transition-colors">
              <div className="flex items-center justify-between">
                <span className="text-[10px] font-bold uppercase tracking-[0.14em] text-emerald-700">Live (30 Menit)</span>
                <span className="w-2 h-2 rounded-full bg-emerald-600 animate-pulse" />
              </div>
              <p className="text-3xl font-bold tabular-nums mt-2.5">{realtimeUsers}</p>
              <p className="text-xs text-neutral-400 mt-1">Klik untuk refresh</p>
            </div>

            <div className="p-6">
              <span className="text-[10px] font-bold uppercase tracking-[0.14em] text-neutral-400">Pengunjung (30H)</span>
              <p className="text-3xl font-bold tabular-nums mt-2.5">{loading ? '...' : totalUsers.toLocaleString('id-ID')}</p>
              <p className="text-xs text-neutral-400 mt-1">Pengguna aktif unik</p>
            </div>

            <div className="p-6">
              <span className="text-[10px] font-bold uppercase tracking-[0.14em] text-neutral-400">Tayangan Halaman</span>
              <p className="text-3xl font-bold tabular-nums mt-2.5">{loading ? '...' : totalViews.toLocaleString('id-ID')}</p>
              <p className="text-xs text-neutral-400 mt-1 tabular-nums">{avgViewsPerUser}x halaman / kunjungan</p>
            </div>

            <div className="p-6">
              <span className="text-[10px] font-bold uppercase tracking-[0.14em] text-neutral-400">Trafik Smartphone</span>
              <p className="text-3xl font-bold tabular-nums mt-2.5">{loading ? '...' : `${mobilePct}%`}</p>
              <p className="text-xs text-neutral-400 mt-1 tabular-nums">{mobileUsers.toLocaleString('id-ID')} pengguna via HP</p>
            </div>
          </div>

          {/* GRAFIK TREN HARIAN (30 HARI) */}
          <div className="bg-white p-6 md:p-7 border border-black/10">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-6">
              <div>
                <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-neutral-400">30 Hari Terakhir</p>
                <h3 className="text-base font-bold tracking-tight text-black">Tren Kunjungan Harian</h3>
              </div>
              <div className="flex items-center gap-5 text-xs font-medium text-neutral-600">
                <span className="flex items-center gap-2"><span className="w-2.5 h-2.5 bg-black inline-block" /> Page Views</span>
                <span className="flex items-center gap-2"><span className="w-2.5 h-2.5 bg-neutral-400 inline-block" /> Unique Users</span>
              </div>
            </div>

            {loading ? (
              <div className="h-[280px] flex items-center justify-center text-neutral-400 text-xs">Memuat grafik Google…</div>
            ) : errorMsg ? (
              <div className="p-6 border border-red-200 text-red-600 text-center text-sm">{errorMsg}</div>
            ) : (
              <div className="w-full h-[300px]">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={analytics?.traffic || []} margin={{ top: 10, right: 10, left: -20, bottom: 0 }}>
                    <defs>
                      <linearGradient id="gradientViews" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor="#111111" stopOpacity={0.18} />
                        <stop offset="95%" stopColor="#111111" stopOpacity={0} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#ececec" />
                    <XAxis dataKey="date" axisLine={false} tickLine={false} tick={{ fontSize: 10, fill: '#737373' }} dy={8} minTickGap={25} />
                    <YAxis axisLine={false} tickLine={false} tick={{ fontSize: 10, fill: '#737373' }} />
                    <Tooltip contentStyle={{ borderRadius: '0px', border: '1px solid #d4d4d4', fontSize: '12px' }} />
                    <Area type="monotone" dataKey="views" name="Page Views" stroke="#111111" strokeWidth={2} fillOpacity={1} fill="url(#gradientViews)" />
                    <Area type="monotone" dataKey="users" name="Unique Users" stroke="#737373" strokeWidth={1.5} strokeDasharray="4 4" fillOpacity={0} />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            )}
          </div>

          {/* KOTA & SALURAN TRAFIK */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-stretch">
            <div className="bg-white p-6 border border-black/10 flex flex-col justify-between">
              <div>
                <div className="flex items-center justify-between mb-4">
                  <div>
                    <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-neutral-400">Indonesia · 30 Hari</p>
                    <h3 className="text-base font-bold tracking-tight text-black">Demografi Kota (Top 5)</h3>
                  </div>
                </div>
                <div className="space-y-4">
                  {topCities.map((c: any, idx: number) => {
                    const maxUsers = topCities[0]?.users || 1;
                    const pct = Math.round((c.users / maxUsers) * 100);
                    return (
                      <div key={idx} className="space-y-1.5">
                        <div className="flex justify-between items-center text-xs">
                          <span className="font-semibold text-black"><span className="text-neutral-400 mr-2 tabular-nums">0{idx + 1}</span>{c.city}</span>
                          <span className="font-mono font-semibold text-black tabular-nums">{c.users.toLocaleString('id-ID')}</span>
                        </div>
                        <div className="w-full h-1.5 bg-neutral-100 overflow-hidden">
                          <div className="h-full bg-black transition-all duration-500" style={{ width: `${pct}%` }} />
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
              <div className="mt-6 pt-4 border-t border-black/10 flex items-center justify-between text-xs text-neutral-500">
                <span>Total 5 Kota Teratas</span>
                <span className="font-semibold text-black tabular-nums">{topCities.reduce((acc: number, curr: any) => acc + curr.users, 0).toLocaleString('id-ID')} pengunjung</span>
              </div>
            </div>

            <div className="bg-white p-6 border border-black/10 flex flex-col justify-between">
              <div>
                <div className="flex items-center justify-between mb-4">
                  <div>
                    <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-neutral-400">Akuisisi</p>
                    <h3 className="text-base font-bold tracking-tight text-black">Saluran Sumber Trafik</h3>
                  </div>
                  {allChannels.length > 5 && (
                    <button onClick={() => setShowAllChannels(!showAllChannels)} className="text-xs font-semibold text-black hover:underline underline-offset-4 flex items-center gap-1 cursor-pointer">
                      {showAllChannels ? 'Top 5' : `Semua (${allChannels.length})`}
                      {showAllChannels ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
                    </button>
                  )}
                </div>
                <div className={`divide-y divide-black/10 ${showAllChannels ? 'max-h-[300px] overflow-y-auto' : ''}`}>
                  {displayedChannels.map((ch: any, idx: number) => (
                    <div key={idx} className="py-3 flex items-center justify-between gap-3">
                      <div>
                        <p className="text-xs font-semibold text-black">{ch.channel}</p>
                        <p className="text-[11px] text-neutral-400 tabular-nums">{ch.users} pengguna aktif</p>
                      </div>
                      <span className="font-mono text-xs font-semibold text-black tabular-nums">{ch.sessions.toLocaleString('id-ID')} sesi</span>
                    </div>
                  ))}
                </div>
              </div>
              <div className="mt-4 pt-4 border-t border-black/10 flex items-center justify-between text-xs text-neutral-500">
                <span>Tampilan</span>
                <span className="font-semibold text-black">{showAllChannels ? `Semua (${allChannels.length})` : 'Top 5 Saluran'}</span>
              </div>
            </div>
          </div>

          {/* PERANGKAT & HALAMAN TERAMAI */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-stretch">
            <div className="bg-white p-6 border border-black/10 flex flex-col justify-between">
              <div>
                <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-neutral-400">Perangkat</p>
                <h3 className="text-base font-bold tracking-tight text-black mb-3">Distribusi Pengunjung</h3>
              </div>
              <div className="w-full h-[200px]">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie data={analytics?.devices || []} cx="50%" cy="50%" innerRadius={58} outerRadius={80} paddingAngle={3} dataKey="value" stroke="none">
                      {(analytics?.devices || []).map((_: any, index: number) => (
                        <Cell key={`cell-${index}`} fill={DEVICE_COLORS[index % DEVICE_COLORS.length]} />
                      ))}
                    </Pie>
                    <Tooltip contentStyle={{ borderRadius: '0px', border: '1px solid #d4d4d4', fontSize: '12px' }} />
                  </PieChart>
                </ResponsiveContainer>
              </div>
              <div className="grid grid-cols-3 border-t border-black/10 pt-4 divide-x divide-black/10 text-center">
                {(analytics?.devices || []).map((device: any, idx: number) => {
                  const pct = totalUsers > 0 ? Math.round((device.value / totalUsers) * 100) : 0;
                  return (
                    <div key={idx} className="px-2">
                      <span className="text-[10px] font-bold uppercase tracking-[0.12em] text-neutral-400">{device.name}</span>
                      <p className="text-base font-bold tabular-nums text-black mt-0.5">{pct}%</p>
                      <p className="text-[11px] text-neutral-400 tabular-nums">{device.value}</p>
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="bg-white p-6 border border-black/10 flex flex-col justify-between">
              <div>
                <div className="flex items-center justify-between mb-4">
                  <div>
                    <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-neutral-400">Halaman Populer</p>
                    <h3 className="text-base font-bold tracking-tight text-black">Top 5 Halaman Teramai</h3>
                  </div>
                </div>
                <div className="divide-y divide-black/10">
                  {topPages.map((page: any, idx: number) => (
                    <a
                      key={idx}
                      href={page.path}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex items-center justify-between py-3 hover:bg-neutral-50 transition-colors group"
                    >
                      <div className="flex items-center gap-3 overflow-hidden min-w-0">
                        <span className="text-xs font-bold text-neutral-400 tabular-nums shrink-0">0{idx + 1}</span>
                        <p className="text-xs font-mono font-semibold truncate text-black group-hover:underline">{page.path}</p>
                      </div>
                      <div className="flex items-center gap-2 shrink-0 pl-2">
                        <span className="text-xs font-semibold tabular-nums text-neutral-600">{page.views.toLocaleString('id-ID')}</span>
                        <ArrowUpRight size={13} className="text-neutral-400 group-hover:text-black" />
                      </div>
                    </a>
                  ))}
                </div>
              </div>
              <div className="mt-4 pt-4 border-t border-black/10 flex items-center justify-between text-xs text-neutral-500">
                <span>Rute Terbanyak</span>
                <span className="font-mono font-semibold text-black">{topPages[0]?.path || '/'}</span>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ══════════════════════════════════════════════════════════════════
          TAB 2: PENGATURAN PIXEL & TAG MANAGER MANDIRI
      ══════════════════════════════════════════════════════════════════ */}
      {activeTab === 'TAG_MANAGER' && (
        <div className="space-y-6">
          <div className="bg-white p-6 border border-black/10 flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
            <div className="max-w-2xl">
              <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-neutral-400">Pusat Kendali Tag</p>
              <h2 className="text-lg font-bold tracking-tight text-black mt-0.5">Kelola Tag &amp; Pixel Tanpa Edit Kode</h2>
              <p className="text-xs text-neutral-500 mt-1 leading-relaxed">
                Masukkan ID Pixel di bawah dan simpan perubahan. Pelacakan aktif otomatis untuk Meta Ads, TikTok Ads, Google Ads, dan GA4 di bose.id.
              </p>
            </div>
            <button
              onClick={saveTagSettings}
              disabled={savingSettings}
              className="flex items-center gap-2 bg-black text-white hover:bg-neutral-800 px-5 h-10 text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50 shrink-0"
            >
              <Save size={14} />
              {savingSettings ? 'Menyimpan...' : 'Simpan Perubahan'}
            </button>
          </div>

          {/* FORM GRID */}
          <div className="grid grid-cols-1 md:grid-cols-2 border border-black/10 bg-white divide-y md:divide-y-0 md:divide-x divide-black/10">
            {[
              {
                title: 'Google Tag Manager (GTM)',
                sub: 'Container induk script tracking',
                label: 'Container ID',
                placeholder: 'GTM-XXXXXXX',
                value: tagSettings.gtmId,
                enabled: tagSettings.gtmEnabled,
                onToggle: (v: boolean) => setTagSettings({ ...tagSettings, gtmEnabled: v }),
                onChange: (v: string) => setTagSettings({ ...tagSettings, gtmId: v }),
                note: 'Format: GTM-MMKW7WQ4. Terinjeksi di head & noscript body.',
              },
              {
                title: 'Google Analytics 4 (GA4)',
                sub: 'Pengukuran pengunjung & e-commerce',
                label: 'Measurement ID',
                placeholder: 'G-XXXXXXXXXX',
                value: tagSettings.gaId,
                enabled: tagSettings.gaEnabled,
                onToggle: (v: boolean) => setTagSettings({ ...tagSettings, gaEnabled: v }),
                onChange: (v: string) => setTagSettings({ ...tagSettings, gaId: v }),
                note: 'Format: G-YS0HYGZ8YG. Mendukung Google Consent Mode v2.',
              },
              {
                title: 'Meta (Facebook & IG) Pixel',
                sub: 'Retargeting iklan Instagram & Facebook',
                label: 'Pixel ID (Angka)',
                placeholder: 'Contoh: 123456789012345',
                value: tagSettings.metaPixelId,
                enabled: tagSettings.metaPixelEnabled,
                onToggle: (v: boolean) => setTagSettings({ ...tagSettings, metaPixelEnabled: v }),
                onChange: (v: string) => setTagSettings({ ...tagSettings, metaPixelId: v }),
                note: 'Mengirim event PageView, AddToCart, & Purchase.',
              },
              {
                title: 'TikTok Pixel',
                sub: 'Tracking kampanye TikTok Ads',
                label: 'TikTok Pixel ID',
                placeholder: 'Contoh: C9XXXXXXXXXXXXXXXXXX',
                value: tagSettings.tiktokPixelId,
                enabled: tagSettings.tiktokPixelEnabled,
                onToggle: (v: boolean) => setTagSettings({ ...tagSettings, tiktokPixelEnabled: v }),
                onChange: (v: string) => setTagSettings({ ...tagSettings, tiktokPixelId: v }),
                note: 'Ambil dari TikTok Ads Manager > Assets > Events.',
              },
            ].map((item, i) => (
              <div key={item.title} className={`p-6 flex flex-col justify-between ${i >= 2 ? 'border-t border-black/10' : ''}`}>
                <div>
                  <div className="flex items-center justify-between mb-4">
                    <div>
                      <h3 className="text-sm font-bold text-black">{item.title}</h3>
                      <p className="text-xs text-neutral-400">{item.sub}</p>
                    </div>
                    <label className="relative inline-flex items-center cursor-pointer">
                      <input type="checkbox" checked={item.enabled} onChange={e => item.onToggle(e.target.checked)} className="sr-only peer" />
                      <div className="w-10 h-5 bg-neutral-200 rounded-full peer peer-checked:after:translate-x-5 after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:bg-black" />
                    </label>
                  </div>
                  <label className="text-[10px] font-bold uppercase tracking-[0.14em] text-neutral-400 block mb-1.5">{item.label}</label>
                  <input
                    type="text"
                    value={item.value}
                    onChange={e => item.onChange(e.target.value.trim())}
                    placeholder={item.placeholder}
                    className="w-full bg-white border border-black/15 px-3.5 py-2.5 text-xs font-mono font-semibold text-black focus:border-black outline-none"
                  />
                </div>
                <p className="text-xs text-neutral-400 mt-3">{item.note}</p>
              </div>
            ))}
          </div>

          <div className="bg-white p-6 border border-black/10">
            <div className="flex items-center justify-between mb-4">
              <div>
                <h3 className="text-sm font-bold text-black">Google Ads Conversion</h3>
                <p className="text-xs text-neutral-400">Pelacakan konversi transaksi iklan pencarian Google</p>
              </div>
              <label className="relative inline-flex items-center cursor-pointer">
                <input type="checkbox" checked={tagSettings.googleAdsEnabled} onChange={e => setTagSettings({ ...tagSettings, googleAdsEnabled: e.target.checked })} className="sr-only peer" />
                <div className="w-10 h-5 bg-neutral-200 rounded-full peer peer-checked:after:translate-x-5 after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:bg-black" />
              </label>
            </div>
            <label className="text-[10px] font-bold uppercase tracking-[0.14em] text-neutral-400 block mb-1.5">Conversion ID (AW-XXXX)</label>
            <input
              type="text"
              value={tagSettings.googleAdsId}
              onChange={e => setTagSettings({ ...tagSettings, googleAdsId: e.target.value.trim() })}
              placeholder="AW-XXXXXXXXX"
              className="w-full max-w-md bg-white border border-black/15 px-3.5 py-2.5 text-xs font-mono font-semibold text-black focus:border-black outline-none"
            />
          </div>
        </div>
      )}
    </div>
  );
}
