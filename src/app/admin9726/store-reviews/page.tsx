"use client";

import { useEffect, useMemo, useState } from 'react';
import { db, auth } from '@/lib/firebase';
import { doc, getDoc } from 'firebase/firestore';
import { onAuthStateChanged } from 'firebase/auth';
import { useRouter } from 'next/navigation';
import { PremiumAlert } from '@/lib/premiumAlert';
import { Star, RefreshCw, Search, TrendingUp, TrendingDown, Minus, ExternalLink, Trophy, MessageSquareText, CheckCircle2, AlertTriangle, Quote, Download } from 'lucide-react';
import { LineChart, Line, BarChart, Bar, Cell, XAxis, YAxis, Tooltip, ResponsiveContainer } from 'recharts';
import * as XLSX from 'xlsx';
import { formatIndoDate, formatIndoDateTime } from '@/lib/ticketExportHelper';

type ReviewSample = { rating: number | null; text: string; authorName: string; relativeTime: string; publishTime: string | null };
type StoreReview = {
  id: string;
  name: string;
  address: string;
  mapsLink: string;
  reviewPlaceId: string | null;
  reviewRating: number | null;
  reviewCount: number | null;
  reviewLastUpdated: string | null;
  reviewHistory: { date: string; rating: number | null; reviewCount: number | null }[];
  reviewSamples: ReviewSample[];
  monthlyGrowth: number | null;
};

const RATING_TARGET = 4.8;
const GROWTH_TARGET = 20;

export default function StoreReviewsPage() {
  const [stores, setStores] = useState<StoreReview[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [selectedStoreId, setSelectedStoreId] = useState<string | null>(null);
  const [bulkProgress, setBulkProgress] = useState<{ done: number; total: number } | null>(null);
  const [chartMetric, setChartMetric] = useState<'rating' | 'reviewCount'>('rating');
  const [reviewSort, setReviewSort] = useState<'newest' | 'best' | 'worst'>('newest');
  const router = useRouter();

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (user) => {
      if (!user) { router.push('/admin9726/login'); return; }
      const userDoc = await getDoc(doc(db, "users", user.uid));
      const role = userDoc.exists() ? userDoc.data().role : null;
      if (role === 'SUPERADMIN' || role === 'ADMIN') {
        fetchStores();
      } else {
        PremiumAlert.fire({ title: 'Akses Ditolak', text: 'Hanya Admin/Superadmin yang bisa melihat halaman ini.', icon: 'error' });
        router.push('/admin9726');
      }
    });
    return () => unsubscribe();
  }, []);

  // silent=true skips the full-page loading flash — used for background refreshes
  // after a single-store action so the whole page doesn't blink.
  const fetchStores = async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const token = await auth.currentUser?.getIdToken();
      const res = await fetch('/api/admin/store-reviews', { headers: { Authorization: `Bearer ${token}` } });
      const data = await res.json();
      if (res.ok) {
        setStores(data.stores);
        if (!selectedStoreId && data.stores.length > 0) setSelectedStoreId(data.stores[0].id);
      }
    } finally {
      if (!silent) setLoading(false);
    }
  };

  const runAction = async (storeId: string, action: 'resolve' | 'refresh', { silent = false } = {}) => {
    setBusyId(storeId);
    try {
      const token = await auth.currentUser?.getIdToken();
      const res = await fetch('/api/admin/store-reviews', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ storeId, action }),
      });
      const data = await res.json();
      if (!res.ok) {
        if (!silent) PremiumAlert.fire({ title: 'Gagal', text: data.error || 'Terjadi kesalahan.', icon: 'error' });
        return { ok: false };
      }
      if (!silent) {
        PremiumAlert.fire({ title: 'Berhasil', text: data.message, icon: 'success', timer: 1800 });
        fetchStores(true);
      }
      return { ok: true };
    } catch {
      if (!silent) PremiumAlert.fire({ title: 'Gagal', text: 'Tidak dapat terhubung ke server.', icon: 'error' });
      return { ok: false };
    } finally {
      setBusyId(null);
    }
  };

  // Bulk refresh: runs quietly (no per-item popup, no full-page loading flash),
  // shows one progress indicator, and reloads the table once at the end.
  const refreshAll = async () => {
    const resolved = stores.filter(s => s.reviewPlaceId);
    if (resolved.length === 0) return;
    setBulkProgress({ done: 0, total: resolved.length });
    let failedCount = 0;
    for (let i = 0; i < resolved.length; i++) {
      const result = await runAction(resolved[i].id, 'refresh', { silent: true });
      if (!result.ok) failedCount++;
      setBulkProgress({ done: i + 1, total: resolved.length });
    }
    await fetchStores(true);
    setBulkProgress(null);
    PremiumAlert.fire({
      title: 'Refresh Selesai',
      text: failedCount > 0 ? `${resolved.length - failedCount} berhasil, ${failedCount} gagal.` : `${resolved.length} cabang berhasil diperbarui.`,
      icon: failedCount > 0 ? 'warning' : 'success',
      timer: 2200,
    });
  };

  const trendOf = (store: StoreReview) => {
    const h = store.reviewHistory;
    if (h.length < 2) return null;
    const prev = h[h.length - 2]?.rating;
    const curr = h[h.length - 1]?.rating;
    if (typeof prev !== 'number' || typeof curr !== 'number') return null;
    return curr - prev;
  };

  const selectedStore = stores.find(s => s.id === selectedStoreId);
  const ratedStores = stores.filter(s => typeof s.reviewRating === 'number');
  const avgRating = ratedStores.length > 0 ? ratedStores.reduce((sum, s) => sum + (s.reviewRating || 0), 0) / ratedStores.length : null;
  const totalReviews = ratedStores.reduce((sum, s) => sum + (s.reviewCount || 0), 0);
  const bestStore = ratedStores.length > 0 ? [...ratedStores].sort((a, b) => (b.reviewRating || 0) - (a.reviewRating || 0))[0] : null;
  const worstStore = ratedStores.length > 0 ? [...ratedStores].sort((a, b) => (a.reviewRating || 0) - (b.reviewRating || 0))[0] : null;
  const rankingData = [...ratedStores].sort((a, b) => (b.reviewRating || 0) - (a.reviewRating || 0)).map(s => ({ name: s.name, rating: s.reviewRating || 0 }));
  const meetingBothTargets = ratedStores.filter(s => (s.reviewRating || 0) >= RATING_TARGET && typeof s.monthlyGrowth === 'number' && s.monthlyGrowth >= GROWTH_TARGET).length;

  const sortedReviews = useMemo(() => {
    const list = [...(selectedStore?.reviewSamples || [])];
    if (reviewSort === 'best') return list.sort((a, b) => (b.rating || 0) - (a.rating || 0));
    if (reviewSort === 'worst') return list.sort((a, b) => (a.rating || 0) - (b.rating || 0));
    return list.sort((a, b) => new Date(b.publishTime || 0).getTime() - new Date(a.publishTime || 0).getTime());
  }, [selectedStore, reviewSort]);

  // Export 3 sheet: Ringkasan Cabang (KPI + tabel utama), Riwayat Rating (time series
  // per cabang), dan Review Pelanggan (isi review per cabang) — biar satu file bisa
  // dipakai buat laporan cepat maupun analisa detail (pivot table dll).
  const handleExportExcel = () => {
    if (stores.length === 0) {
      PremiumAlert.fire({ title: 'Tidak Ada Data', text: 'Belum ada data cabang untuk diekspor.', icon: 'warning' });
      return;
    }

    const now = new Date();
    const exportedAt = formatIndoDateTime(now);
    const workbook = XLSX.utils.book_new();

    // ---------- Sheet 1: Ringkasan Cabang ----------
    const summaryRows = stores.map((store, index) => {
      const trend = trendOf(store);
      const ratingOk = typeof store.reviewRating === 'number' && store.reviewRating >= RATING_TARGET;
      const growthOk = typeof store.monthlyGrowth === 'number' && store.monthlyGrowth >= GROWTH_TARGET;
      return {
        "No": index + 1,
        "Cabang": store.name,
        "Alamat": store.address || '-',
        "Rating": store.reviewRating ?? null,
        "Status Rating": store.reviewRating == null ? '-' : (ratingOk ? `Tercapai (>= ${RATING_TARGET})` : `Di Bawah Target (< ${RATING_TARGET})`),
        "Jumlah Review": store.reviewCount ?? null,
        "Pertumbuhan Review/Bulan": typeof store.monthlyGrowth === 'number' ? store.monthlyGrowth : null,
        "Status Pertumbuhan": typeof store.monthlyGrowth !== 'number' ? 'Data Belum Cukup' : (growthOk ? `Tercapai (>= ${GROWTH_TARGET})` : `Di Bawah Target (< ${GROWTH_TARGET})`),
        "Tren Rating (vs Periode Sebelumnya)": trend == null ? '-' : (trend > 0 ? `Naik ${trend.toFixed(1)}` : trend < 0 ? `Turun ${Math.abs(trend).toFixed(1)}` : 'Stabil'),
        "Capai 2 Target Sekaligus": store.reviewRating == null ? '-' : (ratingOk && growthOk ? 'Ya' : 'Belum'),
        "Status Place ID": store.reviewPlaceId ? 'Sudah Resolve' : 'Belum Resolve',
        "Terakhir Update": store.reviewLastUpdated ? formatIndoDateTime(store.reviewLastUpdated) : 'Belum Pernah',
        "Link Google Maps": store.mapsLink || '-',
      };
    });

    const summarySheet = XLSX.utils.aoa_to_sheet([
      ["LAPORAN STORE REVIEWS — BOSE INDONESIA"],
      [`Diekspor pada: ${exportedAt}`],
      [`Target: rating >= ${RATING_TARGET} · pertumbuhan review >= ${GROWTH_TARGET}/bulan`],
      [],
      ["Rata-rata Rating", "Total Review (Semua Cabang)", "Cabang Terpantau", "Cabang Capai 2 Target", "Rating Tertinggi", "Rating Terendah"],
      [
        avgRating != null ? Number(avgRating.toFixed(2)) : '-',
        totalReviews,
        ratedStores.length,
        `${meetingBothTargets}/${ratedStores.length}`,
        bestStore ? `${bestStore.reviewRating?.toFixed(1)} (${bestStore.name})` : '-',
        worstStore ? `${worstStore.reviewRating?.toFixed(1)} (${worstStore.name})` : '-',
      ],
      [],
    ]);
    XLSX.utils.sheet_add_json(summarySheet, summaryRows, { origin: 'A8' });

    summarySheet['!cols'] = [
      { wch: 5 }, { wch: 24 }, { wch: 34 }, { wch: 9 }, { wch: 24 }, { wch: 14 },
      { wch: 22 }, { wch: 24 }, { wch: 26 }, { wch: 20 }, { wch: 16 }, { wch: 20 }, { wch: 42 },
    ];
    summarySheet['!merges'] = [
      { s: { r: 0, c: 0 }, e: { r: 0, c: 12 } },
      { s: { r: 1, c: 0 }, e: { r: 1, c: 12 } },
      { s: { r: 2, c: 0 }, e: { r: 2, c: 12 } },
    ];
    summarySheet['!autofilter'] = { ref: `A8:M${8 + summaryRows.length}` };
    XLSX.utils.book_append_sheet(workbook, summarySheet, "Ringkasan Cabang");

    // ---------- Sheet 2: Riwayat Rating ----------
    const rawHistory: { cabang: string; tanggalRaw: string | null; tanggal: string; rating: number | null; reviewCount: number | null }[] = [];
    stores.forEach(store => {
      (store.reviewHistory || []).forEach(h => {
        rawHistory.push({
          cabang: store.name,
          tanggalRaw: h.date,
          tanggal: formatIndoDate(h.date),
          rating: h.rating ?? null,
          reviewCount: h.reviewCount ?? null,
        });
      });
    });
    rawHistory.sort((a, b) => a.cabang.localeCompare(b.cabang) || new Date(a.tanggalRaw || 0).getTime() - new Date(b.tanggalRaw || 0).getTime());

    const historySheet = XLSX.utils.aoa_to_sheet([["No", "Cabang", "Tanggal", "Rating", "Jumlah Review"]]);
    XLSX.utils.sheet_add_json(historySheet, rawHistory.map((r, i) => ({
      "No": i + 1, "Cabang": r.cabang, "Tanggal": r.tanggal, "Rating": r.rating, "Jumlah Review": r.reviewCount,
    })), { origin: 'A2', skipHeader: true });
    historySheet['!cols'] = [{ wch: 5 }, { wch: 24 }, { wch: 18 }, { wch: 10 }, { wch: 14 }];
    historySheet['!autofilter'] = { ref: `A1:E${Math.max(1, rawHistory.length) + 1}` };
    XLSX.utils.book_append_sheet(workbook, historySheet, "Riwayat Rating");

    // ---------- Sheet 3: Review Pelanggan ----------
    const rawReviews: { cabang: string; nama: string; rating: number | null; waktuRelatif: string; publishRaw: string | null; tanggalPublish: string; isi: string }[] = [];
    stores.forEach(store => {
      (store.reviewSamples || []).forEach(r => {
        rawReviews.push({
          cabang: store.name,
          nama: r.authorName || 'Anonim',
          rating: r.rating ?? null,
          waktuRelatif: r.relativeTime || '-',
          publishRaw: r.publishTime,
          tanggalPublish: formatIndoDate(r.publishTime),
          isi: r.text || '(Tidak ada teks — pelanggan hanya memberi bintang)',
        });
      });
    });
    rawReviews.sort((a, b) => a.cabang.localeCompare(b.cabang) || new Date(b.publishRaw || 0).getTime() - new Date(a.publishRaw || 0).getTime());

    const reviewSheet = XLSX.utils.aoa_to_sheet([["No", "Cabang", "Nama Reviewer", "Rating", "Waktu Relatif", "Tanggal Publish", "Isi Review"]]);
    XLSX.utils.sheet_add_json(reviewSheet, rawReviews.map((r, i) => ({
      "No": i + 1, "Cabang": r.cabang, "Nama Reviewer": r.nama, "Rating": r.rating,
      "Waktu Relatif": r.waktuRelatif, "Tanggal Publish": r.tanggalPublish, "Isi Review": r.isi,
    })), { origin: 'A2', skipHeader: true });
    reviewSheet['!cols'] = [{ wch: 5 }, { wch: 24 }, { wch: 22 }, { wch: 8 }, { wch: 16 }, { wch: 18 }, { wch: 70 }];
    reviewSheet['!autofilter'] = { ref: `A1:G${Math.max(1, rawReviews.length) + 1}` };
    XLSX.utils.book_append_sheet(workbook, reviewSheet, "Review Pelanggan");

    XLSX.writeFile(workbook, `Store_Reviews_Bose_${now.toISOString().slice(0, 10)}.xlsx`);
    PremiumAlert.fire({ title: 'Berhasil', text: 'Laporan Store Reviews Excel berhasil diunduh.', icon: 'success', timer: 1800 });
  };

  if (loading) {
    return <div className="p-10 text-center text-sm font-bold uppercase tracking-widest text-gray-400 animate-pulse">Memuat data toko...</div>;
  }

  return (
    <div className="max-w-6xl">
      <div className="flex items-start justify-between mb-6">
        <div>
          <h1 className="text-2xl font-black tracking-tighter uppercase">Store Reviews</h1>
          <p className="text-sm text-gray-500 mt-1">Rating &amp; jumlah review Google per cabang — target: rating ≥ {RATING_TARGET}, pertumbuhan review ≥ {GROWTH_TARGET}/bulan.</p>
        </div>
        <div className="flex items-center gap-3 shrink-0">
          <button
            onClick={handleExportExcel}
            disabled={!!bulkProgress || stores.length === 0}
            className="flex items-center gap-2 bg-white border border-gray-200 text-gray-700 px-4 py-2.5 rounded-xl text-xs font-bold uppercase tracking-widest hover:bg-gray-50 hover:border-gray-300 transition-colors disabled:opacity-50"
          >
            <Download size={14} />
            Export Excel
          </button>
          <button
            onClick={refreshAll}
            disabled={!!bulkProgress}
            className="flex items-center gap-2 bg-black text-white px-4 py-2.5 rounded-xl text-xs font-bold uppercase tracking-widest hover:bg-gray-800 transition-colors disabled:opacity-50"
          >
            <RefreshCw size={14} className={bulkProgress ? 'animate-spin' : ''} />
            {bulkProgress ? `Refreshing ${bulkProgress.done}/${bulkProgress.total}...` : 'Refresh Semua'}
          </button>
        </div>
      </div>

      {/* Ringkasan KPI */}
      {ratedStores.length > 0 && (
        <div className="grid grid-cols-2 md:grid-cols-5 gap-4 mb-8">
          <div className="bg-white border border-gray-200 rounded-2xl p-5 shadow-sm">
            <p className="text-[10px] uppercase tracking-widest text-gray-400 font-bold mb-1.5">Rata-rata Rating</p>
            <p className="text-2xl font-black flex items-center gap-1.5">
              <Star size={17} className="fill-amber-400 text-amber-400" /> {avgRating?.toFixed(2) ?? '—'}
            </p>
            <p className="text-[11px] text-gray-400 mt-1">dari {ratedStores.length} cabang terpantau</p>
          </div>
          <div className="bg-white border border-gray-200 rounded-2xl p-5 shadow-sm">
            <p className="text-[10px] uppercase tracking-widest text-gray-400 font-bold mb-1.5">Total Review</p>
            <p className="text-2xl font-black flex items-center gap-1.5">
              <MessageSquareText size={16} className="text-gray-400" /> {totalReviews.toLocaleString('id-ID')}
            </p>
            <p className="text-[11px] text-gray-400 mt-1">gabungan semua cabang</p>
          </div>
          <div className="bg-white border border-gray-200 rounded-2xl p-5 shadow-sm">
            <p className="text-[10px] uppercase tracking-widest text-gray-400 font-bold mb-1.5">Rating Tertinggi</p>
            <p className="text-lg font-black flex items-center gap-1.5 text-emerald-600">
              <Trophy size={16} /> {bestStore?.reviewRating?.toFixed(1)}
            </p>
            <p className="text-[11px] text-gray-500 mt-1 truncate">{bestStore?.name}</p>
          </div>
          <div className="bg-white border border-gray-200 rounded-2xl p-5 shadow-sm">
            <p className="text-[10px] uppercase tracking-widest text-gray-400 font-bold mb-1.5">Perlu Perhatian</p>
            <p className="text-lg font-black flex items-center gap-1.5 text-red-500">
              <Star size={15} /> {worstStore?.reviewRating?.toFixed(1)}
            </p>
            <p className="text-[11px] text-gray-500 mt-1 truncate">{worstStore?.name}</p>
          </div>
          <div className="bg-white border border-gray-200 rounded-2xl p-5 shadow-sm">
            <p className="text-[10px] uppercase tracking-widest text-gray-400 font-bold mb-1.5">Capai 2 Target</p>
            <p className="text-2xl font-black flex items-center gap-1.5 text-[#131317]">
              <CheckCircle2 size={17} className="text-emerald-600" /> {meetingBothTargets}/{ratedStores.length}
            </p>
            <p className="text-[11px] text-gray-400 mt-1">rating &amp; pertumbuhan review</p>
          </div>
        </div>
      )}

      <div className="bg-white border border-gray-200 rounded-2xl overflow-hidden shadow-sm mb-8 overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="bg-gray-50 text-left text-[11px] uppercase tracking-widest text-gray-400">
              <th className="px-5 py-3">Cabang</th>
              <th className="px-5 py-3">Rating</th>
              <th className="px-5 py-3">Jumlah Review</th>
              <th className="px-5 py-3">Pertumbuhan/Bulan</th>
              <th className="px-5 py-3">Target</th>
              <th className="px-5 py-3">Tren</th>
              <th className="px-5 py-3">Terakhir Update</th>
              <th className="px-5 py-3 text-right">Aksi</th>
            </tr>
          </thead>
          <tbody>
            {stores.map(store => {
              const trend = trendOf(store);
              const ratingOk = typeof store.reviewRating === 'number' && store.reviewRating >= RATING_TARGET;
              const growthOk = typeof store.monthlyGrowth === 'number' && store.monthlyGrowth >= GROWTH_TARGET;
              return (
                <tr key={store.id} className="border-t border-gray-100 hover:bg-gray-50/60 transition-colors">
                  <td className="px-5 py-3.5">
                    <div className="font-bold text-[#131317]">{store.name}</div>
                    <div className="text-[11px] text-gray-400 truncate max-w-[220px]">{store.address}</div>
                  </td>
                  <td className="px-5 py-3.5">
                    {store.reviewRating != null ? (
                      <span className="flex items-center gap-1 font-bold">
                        <Star size={13} className="fill-amber-400 text-amber-400" /> {store.reviewRating.toFixed(1)}
                      </span>
                    ) : (
                      <span className="text-gray-300 text-xs">—</span>
                    )}
                  </td>
                  <td className="px-5 py-3.5 text-gray-600">{store.reviewCount ?? '—'}</td>
                  <td className="px-5 py-3.5 text-gray-600">
                    {typeof store.monthlyGrowth === 'number' ? (
                      <span className={store.monthlyGrowth >= GROWTH_TARGET ? 'text-emerald-600 font-bold' : 'text-red-500 font-bold'}>
                        {store.monthlyGrowth >= 0 ? '+' : ''}{store.monthlyGrowth}
                      </span>
                    ) : (
                      <span className="text-gray-300 text-xs" title="Butuh data ~30 hari lagi">belum cukup data</span>
                    )}
                  </td>
                  <td className="px-5 py-3.5">
                    {store.reviewRating != null ? (
                      <div className="flex items-center gap-1">
                        <span title={`Rating ${ratingOk ? 'memenuhi' : 'di bawah'} target ${RATING_TARGET}`}>
                          {ratingOk ? <CheckCircle2 size={15} className="text-emerald-600" /> : <AlertTriangle size={15} className="text-red-500" />}
                        </span>
                        <span title={`Pertumbuhan review ${growthOk ? 'memenuhi' : 'di bawah'} target ${GROWTH_TARGET}/bulan`}>
                          {typeof store.monthlyGrowth !== 'number' ? <Minus size={15} className="text-gray-300" /> : growthOk ? <CheckCircle2 size={15} className="text-emerald-600" /> : <AlertTriangle size={15} className="text-red-500" />}
                        </span>
                      </div>
                    ) : <span className="text-gray-300 text-xs">—</span>}
                  </td>
                  <td className="px-5 py-3.5">
                    {trend == null ? (
                      <Minus size={14} className="text-gray-300" />
                    ) : trend > 0 ? (
                      <span className="flex items-center gap-1 text-emerald-600 text-xs font-bold"><TrendingUp size={13} /> +{trend.toFixed(1)}</span>
                    ) : trend < 0 ? (
                      <span className="flex items-center gap-1 text-red-500 text-xs font-bold"><TrendingDown size={13} /> {trend.toFixed(1)}</span>
                    ) : (
                      <Minus size={14} className="text-gray-300" />
                    )}
                  </td>
                  <td className="px-5 py-3.5 text-[11px] text-gray-400">
                    {store.reviewLastUpdated ? formatIndoDateTime(store.reviewLastUpdated) : 'Belum pernah'}
                  </td>
                  <td className="px-5 py-3.5 text-right">
                    {store.reviewPlaceId ? (
                      <button
                        disabled={busyId === store.id || !!bulkProgress}
                        onClick={() => runAction(store.id, 'refresh')}
                        className="text-xs font-bold uppercase tracking-widest text-gray-600 hover:text-black disabled:opacity-40 flex items-center gap-1.5 ml-auto"
                      >
                        <RefreshCw size={12} className={busyId === store.id ? 'animate-spin' : ''} /> Refresh
                      </button>
                    ) : (
                      <button
                        disabled={busyId === store.id || !!bulkProgress}
                        onClick={() => runAction(store.id, 'resolve')}
                        className="text-xs font-bold uppercase tracking-widest text-blue-600 hover:text-blue-800 disabled:opacity-40 flex items-center gap-1.5 ml-auto"
                      >
                        <Search size={12} /> {busyId === store.id ? 'Mencari...' : 'Resolve Place ID'}
                      </button>
                    )}
                  </td>
                </tr>
              );
            })}
            {stores.length === 0 && (
              <tr><td colSpan={8} className="px-5 py-10 text-center text-gray-400 text-sm">Belum ada data cabang.</td></tr>
            )}
          </tbody>
        </table>
      </div>

      {/* Perbandingan rating antar cabang */}
      {rankingData.length > 1 && (
        <div className="bg-white border border-gray-200 rounded-2xl p-6 shadow-sm mb-8">
          <h2 className="font-bold text-sm uppercase tracking-widest text-gray-600 mb-4">Perbandingan Rating Antar Cabang</h2>
          <ResponsiveContainer width="100%" height={Math.max(120, rankingData.length * 30)}>
            <BarChart data={rankingData} layout="vertical" margin={{ left: 10, right: 20 }}>
              <XAxis type="number" domain={[0, 5]} tick={{ fontSize: 11 }} />
              <YAxis type="category" dataKey="name" width={160} tick={{ fontSize: 11 }} />
              <Tooltip />
              <Bar dataKey="rating" radius={[0, 4, 4, 0]}>
                {rankingData.map((entry, idx) => (
                  <Cell key={idx} fill={entry.rating >= RATING_TARGET ? '#059669' : entry.rating >= 4 ? '#131317' : entry.rating >= 3 ? '#d97706' : '#dc2626'} />
                ))}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>
      )}

      {/* Tren rating / jumlah review per cabang */}
      <div className="bg-white border border-gray-200 rounded-2xl p-6 shadow-sm mb-8">
        <div className="flex items-center justify-between mb-4 gap-4 flex-wrap">
          <div className="flex items-center gap-3">
            <h2 className="font-bold text-sm uppercase tracking-widest text-gray-600">Tren per Cabang</h2>
            <div className="flex bg-gray-100 rounded-lg p-0.5">
              <button onClick={() => setChartMetric('rating')} className={`text-[11px] font-bold px-3 py-1.5 rounded-md transition-colors ${chartMetric === 'rating' ? 'bg-white shadow-sm text-black' : 'text-gray-500'}`}>Rating</button>
              <button onClick={() => setChartMetric('reviewCount')} className={`text-[11px] font-bold px-3 py-1.5 rounded-md transition-colors ${chartMetric === 'reviewCount' ? 'bg-white shadow-sm text-black' : 'text-gray-500'}`}>Jumlah Review</button>
            </div>
          </div>
          <div className="flex items-center gap-3">
            <select
              value={selectedStoreId ?? ''}
              onChange={(e) => setSelectedStoreId(e.target.value)}
              className="text-xs font-bold border border-gray-200 rounded-lg px-3 py-2 bg-white outline-none focus:border-black"
            >
              {stores.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
            {selectedStore?.mapsLink && (
              <a href={selectedStore.mapsLink} target="_blank" rel="noreferrer" className="text-[11px] text-gray-400 hover:text-black flex items-center gap-1 shrink-0">
                Lihat di Maps <ExternalLink size={11} />
              </a>
            )}
          </div>
        </div>

        {selectedStore && selectedStore.reviewHistory.length > 1 ? (
          <ResponsiveContainer width="100%" height={220}>
            <LineChart data={selectedStore.reviewHistory.map(h => ({ ...h, dateLabel: new Date(h.date).toLocaleDateString('id-ID', { day: '2-digit', month: 'short' }) }))}>
              <XAxis dataKey="dateLabel" tick={{ fontSize: 11 }} />
              <YAxis domain={chartMetric === 'rating' ? [0, 5] : ['auto', 'auto']} tick={{ fontSize: 11 }} />
              <Tooltip />
              <Line type="monotone" dataKey={chartMetric} stroke="#131317" strokeWidth={2} dot={{ r: 3 }} />
            </LineChart>
          </ResponsiveContainer>
        ) : (
          <div className="h-[160px] flex items-center justify-center text-center text-sm text-gray-400">
            {selectedStore?.reviewPlaceId
              ? 'Baru ada 1 titik data — refresh sekali lagi (lain hari) untuk mulai melihat tren.'
              : 'Cabang ini belum di-resolve Place ID-nya.'}
          </div>
        )}
      </div>

      {/* Isi review — untuk cabang yang sedang dipilih di dropdown di atas */}
      <div className="bg-white border border-gray-200 rounded-2xl p-6 shadow-sm">
        <div className="flex items-center justify-between mb-4 gap-4 flex-wrap">
          <h2 className="font-bold text-sm uppercase tracking-widest text-gray-600">Review Terbaru — {selectedStore?.name || '—'}</h2>
          <div className="flex bg-gray-100 rounded-lg p-0.5">
            <button onClick={() => setReviewSort('newest')} className={`text-[11px] font-bold px-3 py-1.5 rounded-md transition-colors ${reviewSort === 'newest' ? 'bg-white shadow-sm text-black' : 'text-gray-500'}`}>Terbaru</button>
            <button onClick={() => setReviewSort('best')} className={`text-[11px] font-bold px-3 py-1.5 rounded-md transition-colors ${reviewSort === 'best' ? 'bg-white shadow-sm text-black' : 'text-gray-500'}`}>Rating Tertinggi</button>
            <button onClick={() => setReviewSort('worst')} className={`text-[11px] font-bold px-3 py-1.5 rounded-md transition-colors ${reviewSort === 'worst' ? 'bg-white shadow-sm text-black' : 'text-gray-500'}`}>Rating Terendah</button>
          </div>
        </div>

        {sortedReviews.length > 0 ? (
          <div className="space-y-3">
            {sortedReviews.map((r, idx) => (
              <div key={idx} className="border border-gray-100 rounded-xl p-4 bg-gray-50/50">
                <div className="flex items-center justify-between mb-1.5">
                  <span className="font-bold text-sm">{r.authorName}</span>
                  <div className="flex items-center gap-2">
                    {r.rating != null && (
                      <span className="flex items-center gap-0.5 text-xs font-bold">
                        <Star size={11} className="fill-amber-400 text-amber-400" /> {r.rating}
                      </span>
                    )}
                    <span className="text-[11px] text-gray-400">{r.relativeTime}</span>
                  </div>
                </div>
                {r.text ? (
                  <p className="text-sm text-gray-600 leading-relaxed flex gap-1.5">
                    <Quote size={13} className="text-gray-300 shrink-0 mt-0.5" /> {r.text}
                  </p>
                ) : (
                  <p className="text-xs text-gray-400 italic">(Tidak ada teks — pelanggan hanya memberi bintang)</p>
                )}
              </div>
            ))}
          </div>
        ) : (
          <div className="h-[100px] flex items-center justify-center text-center text-sm text-gray-400">
            {selectedStore?.reviewPlaceId
              ? 'Belum ada review tersimpan — tekan Refresh pada cabang ini untuk menariknya.'
              : 'Cabang ini belum di-resolve Place ID-nya.'}
          </div>
        )}
        <p className="text-[10px] text-gray-300 mt-4">*Google hanya menyediakan maks. ~5 review "paling relevan" lewat API ini, bukan seluruh riwayat review toko.</p>
      </div>
    </div>
  );
}
