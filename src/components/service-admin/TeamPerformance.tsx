"use client";

import { useState, useEffect, useMemo } from 'react';
import { db } from "@/lib/firebase";
import { collection, query, onSnapshot, where, getDocs } from 'firebase/firestore';
import {
  Gauge, Wrench, Headset, ChevronLeft, ChevronRight, Star, CheckCircle, Clock,
  Users, Ticket, Ban, Trophy, Medal, AlertTriangle, Store, Zap, RefreshCw,
  TrendingUp, TrendingDown, ArrowUpDown, Calendar, Percent, Download
} from 'lucide-react';
import toast from 'react-hot-toast';
import * as XLSX from 'xlsx';
import { csExportRow, techExportRow } from '@/lib/teamPerformanceExport';
import { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer } from 'recharts';
import TechDashboard from './TechDashboard';
import CSDashboard from './CSDashboard';
import { isSLABreached, getTicketAgeDays } from '@/lib/slaCheck';

const DIFFICULTY_POINTS: Record<number, number> = { 1: 1, 2: 3, 3: 5 };
const DONE_STATUSES = ['Completed', 'Closed', 'Ready to Pickup', 'Ready to Ship', 'Shipped to Store', 'Arrived at Store'];

interface TeamPerformanceProps {
  agent: any;
  activeBrandFilter: string;
}

const initials = (name: string) => name.trim().split(/\s+/).map(w => w[0]).slice(0, 2).join('').toUpperCase();

const StatCard = ({ label, value, subtext, badge, icon: Icon, colorClass }: any) => (
  <div className="bg-white rounded-2xl border border-gray-100 p-5 shadow-sm flex items-center gap-4">
    <div className={`w-11 h-11 rounded-xl flex items-center justify-center shrink-0 ${colorClass}`}>
      <Icon size={20} />
    </div>
    <div className="min-w-0 flex-1">
      <div className="flex items-center justify-between gap-1">
        <p className="text-[9px] font-black text-gray-400 uppercase tracking-widest truncate">{label}</p>
        {badge && <div>{badge}</div>}
      </div>
      <p className="text-xl font-black text-black">{value}</p>
      {subtext && <p className="text-[10px] font-bold text-gray-400 mt-0.5">{subtext}</p>}
    </div>
  </div>
);

// Modul "Team Performance" — atasan (dengan permission `teamPerformance`)
// dapat memantau performa staff Teknisi & After Sales, perbandingan antar staff,
// filter per bulan, perbandingan bulanan (MoM), serta metrik persentase detail.
export default function TeamPerformance({ agent, activeBrandFilter }: TeamPerformanceProps) {
  const [roleTab, setRoleTab] = useState<'TECH' | 'AFTER_SALES'>('TECH');
  const [staffList, setStaffList] = useState<any[]>([]);
  const [allTickets, setAllTickets] = useState<any[]>([]);
  const [stores, setStores] = useState<any[]>([]);
  const [storeFilter, setStoreFilter] = useState('All');
  const [selectedStaff, setSelectedStaff] = useState<{ email: string; name: string; role: string } | null>(null);
  const [ticketsLoading, setTicketsLoading] = useState(false);
  const [ticketsUpdatedAt, setTicketsUpdatedAt] = useState<Date | null>(null);

  // Filter Bulan & Mode Bandingkan
  const now = new Date();
  const currentMonthKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  const [selectedMonth, setSelectedMonth] = useState<string>(currentMonthKey);
  const [compareMode, setCompareMode] = useState<boolean>(true);

  const monthKeyOf = (val: any) => {
    if (!val) return null;
    const d = val?.toDate ? val.toDate() : new Date(val);
    if (isNaN(d.getTime())) return null;
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  };

  const getPrevMonth = (mStr: string) => {
    if (!mStr || mStr === 'ALL') return currentMonthKey;
    const [y, m] = mStr.split('-').map(Number);
    const d = new Date(y, m - 2, 1);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  };

  const getNextMonth = (mStr: string) => {
    if (!mStr || mStr === 'ALL') return currentMonthKey;
    const [y, m] = mStr.split('-').map(Number);
    const d = new Date(y, m, 1);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  };

  const formatMonthLabel = (mStr: string) => {
    if (!mStr || mStr === 'ALL') return 'Semua Waktu';
    const [y, m] = mStr.split('-').map(Number);
    const date = new Date(y, m - 1, 1);
    return date.toLocaleDateString('id-ID', { month: 'short', year: 'numeric' });
  };

  const prevMonthKey = useMemo(() => getPrevMonth(selectedMonth), [selectedMonth]);

  const fetchTickets = async () => {
    setTicketsLoading(true);
    try {
      const snap = await getDocs(collection(db, 'tickets'));
      setAllTickets(snap.docs.map(d => ({ id: d.id, ...d.data() as any })));
      setTicketsUpdatedAt(new Date());
    } catch (err: any) {
      console.warn("Supressed tickets fetch:", err.message);
    } finally {
      setTicketsLoading(false);
    }
  };

  useEffect(() => {
    const unsubStaff = onSnapshot(
      query(collection(db, 'users'), where('role', 'in', ['TECH', 'AFTER_SALES'])),
      snap => setStaffList(snap.docs.map(d => ({ id: d.id, ...d.data() }))),
      (err) => console.warn("Supressed staff sync:", err.message)
    );
    fetchTickets();
    const unsubStores = onSnapshot(
      collection(db, 'stores'),
      snap => setStores(snap.docs.map(d => ({ id: d.id, ...d.data() as any }))),
      (err) => console.warn("Supressed stores sync:", err.message)
    );
    return () => { unsubStaff(); unsubStores(); };
  }, []);

  const brandFilteredTickets = useMemo(
    () => allTickets.filter(t => activeBrandFilter === 'All' || t.brand === activeBrandFilter),
    [allTickets, activeBrandFilter]
  );

  const storeFilteredStaff = useMemo(
    () => storeFilter === 'All' ? staffList : staffList.filter(s => s.storeId === storeFilter),
    [staffList, storeFilter]
  );

  const storeFilteredTickets = useMemo(
    () => storeFilter === 'All' ? brandFilteredTickets : brandFilteredTickets.filter(t => t.location === storeFilter),
    [brandFilteredTickets, storeFilter]
  );

  // Satu file berisi semua staff di tab aktif — ngikutin filter bulan, merk & cabang di
  // layar. Patokan periodenya sama dengan ringkasan: teknisi = tiket yang masuk/dikerjakan/
  // selesai di bulan itu, After Sales = tiket yang ditutup di bulan itu.
  const handleExportAll = () => {
    const isTech = roleTab === 'TECH';
    const staff = storeFilteredStaff.filter(s => s.role === roleTab);
    const emailKey = isTech ? 'agentEmail' : 'closedByEmail';
    const nameOf = (email: string) => {
      const s = staff.find(x => x.email === email);
      return s?.name || email.split('@')[0];
    };
    const inPeriod = (t: any) => {
      if (selectedMonth === 'ALL') return true;
      return isTech
        ? [t.techQueuedAt, t.createdAt, t.completedAt].some(v => monthKeyOf(v) === selectedMonth)
        : monthKeyOf(t.closedAt) === selectedMonth;
    };
    const emails = new Set(staff.map(s => s.email));
    const rows = storeFilteredTickets
      .filter(t => emails.has(t[emailKey]) && inPeriod(t))
      .sort((a, b) => nameOf(a[emailKey]).localeCompare(nameOf(b[emailKey])) || a.id.localeCompare(b.id))
      .map((t, i) => isTech ? techExportRow(t, i, nameOf(t.agentEmail)) : csExportRow(t, i, nameOf(t.closedByEmail)));

    if (rows.length === 0) {
      toast.error(`Tidak ada data di ${formatMonthLabel(selectedMonth)}.`);
      return;
    }
    const worksheet = XLSX.utils.json_to_sheet(rows);
    worksheet['!cols'] = Object.keys(rows[0]).map(k => ({ wch: k === 'No' ? 5 : ['Keluhan Awal', 'Diagnosa Teknisi'].includes(k) ? 35 : 20 }));
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, isTech ? 'Semua Teknisi' : 'Semua After Sales');
    XLSX.writeFile(workbook, `Kinerja_Semua_${isTech ? 'Teknisi' : 'After_Sales'}_${activeBrandFilter}_${selectedMonth === 'ALL' ? 'Semua_Waktu' : selectedMonth}.xlsx`);
    toast.success(`${rows.length} tiket berhasil diexport.`);
  };

  // Ringkasan per Teknisi
  const techSummaries = useMemo(() => {
    const isAllTime = selectedMonth === 'ALL';
    const summaries = storeFilteredStaff.filter(s => s.role === 'TECH').map(s => {
      const mine = storeFilteredTickets.filter(t => t.agentEmail === s.email);
      // Void & Part Discontinued dikecualikan dari skor
      const withDifficulty = mine.filter(t => typeof t.difficulty === 'number' && !t.voidCheck && !t.partDiscontinued);

      // Tiket scorable di periode terpilih
      const scorablePeriod = withDifficulty.filter(t => isAllTime || monthKeyOf(t.completedAt) === selectedMonth);
      const ownScorePeriod = scorablePeriod.reduce((sum, t) => sum + (DIFFICULTY_POINTS[t.difficulty] || 0), 0);

      // Tiket scorable di bulan sebelumnya (untuk MoM)
      const scorablePrev = isAllTime ? [] : withDifficulty.filter(t => monthKeyOf(t.completedAt) === prevMonthKey);
      const ownScorePrev = scorablePrev.reduce((sum, t) => sum + (DIFFICULTY_POINTS[t.difficulty] || 0), 0);

      // Tiket selesai
      const completedAll = mine.filter(t => DONE_STATUSES.includes(t.status)).length;
      const completedPeriod = isAllTime
        ? completedAll
        : mine.filter(t => DONE_STATUSES.includes(t.status) && monthKeyOf(t.completedAt) === selectedMonth).length;
      const completedPrev = isAllTime
        ? 0
        : mine.filter(t => DONE_STATUSES.includes(t.status) && monthKeyOf(t.completedAt) === prevMonthKey).length;

      // Tiket aktif
      const activeTickets = mine.filter(t => !DONE_STATUSES.includes(t.status) && !['Closed', 'Cancelled'].includes(t.status));
      const slaBreached = activeTickets.filter(isSLABreached).length;
      const staleActive = activeTickets.filter(t => getTicketAgeDays(t) >= 3).length;

      // Void / Part Disc
      const voidAll = mine.filter(t => t.voidCheck || t.partDiscontinued).length;
      const voidPeriod = isAllTime
        ? voidAll
        : mine.filter(t => (t.voidCheck || t.partDiscontinued) && monthKeyOf(t.completedAt) === selectedMonth).length;

      // Waktu Penyelesaian rata-rata di periode ini
      const withCompletionTime = scorablePeriod.filter(t => t.techQueuedAt && t.completedAt);
      const avgCompletionHoursPeriod = withCompletionTime.length > 0
        ? withCompletionTime.reduce((sum, t) => {
            const start = t.techQueuedAt.toDate ? t.techQueuedAt.toDate() : new Date(t.techQueuedAt);
            const end = t.completedAt.toDate ? t.completedAt.toDate() : new Date(t.completedAt);
            const waitingMs = (t.waitingApprovalMs || 0) + (t.waitingSparepartMs || 0);
            const activeMs = Math.max(0, (end.getTime() - start.getTime()) - waitingMs);
            return sum + activeMs / 3_600_000;
          }, 0) / withCompletionTime.length
        : null;

      // Total tiket yang ditangani/masuk di periode ini
      const assignedPeriod = isAllTime ? mine.length : mine.filter(t => {
        const mQueued = monthKeyOf(t.techQueuedAt);
        const mCreated = monthKeyOf(t.createdAt);
        const mCompleted = monthKeyOf(t.completedAt);
        return mQueued === selectedMonth || mCreated === selectedMonth || mCompleted === selectedMonth;
      }).length;

      const completionRate = assignedPeriod > 0
        ? Math.round((completedPeriod / assignedPeriod) * 100)
        : (completedPeriod > 0 ? 100 : 0);

      return {
        email: s.email,
        name: (s.fullName || s.firstName || s.email.split('@')[0]).trim(),
        isSupervisor: !!s.isSupervisor,
        totalTickets: mine.length,
        assignedPeriod,
        completed: completedAll,
        completedPeriod,
        completedPrev,
        completionRate,
        active: activeTickets.length,
        slaBreached,
        staleActive,
        scorePeriod: ownScorePeriod,
        prevScore: ownScorePrev,
        avgCompletionHoursPeriod,
        voidOrDiscontinued: voidAll,
        voidPeriod,
        scoreShare: 0,
        completedShare: 0,
        scoreGrowthPct: 0,
        completedGrowthPct: 0,
      };
    });

    // Redistribusi skor supervisor ke teknisi reguler
    const regulars = summaries.filter(s => !s.isSupervisor);
    if (regulars.length > 0) {
      // 1. Redistribusi periode terpilih
      const loadPeriod = new Map(regulars.map(s => [s.email, s.totalTickets]));
      for (const sup of summaries.filter(s => s.isSupervisor)) {
        const supTicket = storeFilteredTickets.filter(t => t.agentEmail === sup.email);
        const supScorable = supTicket.filter(t =>
          typeof t.difficulty === 'number' && !t.voidCheck && !t.partDiscontinued &&
          (isAllTime || monthKeyOf(t.completedAt) === selectedMonth)
        );
        for (const t of supScorable) {
          const target = regulars.reduce((min, s) => (loadPeriod.get(s.email)! < loadPeriod.get(min.email)!) ? s : min, regulars[0]);
          target.scorePeriod += DIFFICULTY_POINTS[t.difficulty] || 0;
          loadPeriod.set(target.email, loadPeriod.get(target.email)! + 1);
        }
        sup.scorePeriod = 0;
      }

      // 2. Redistribusi bulan sebelumnya untuk perbandingan MoM yang adil
      if (!isAllTime) {
        const loadPrev = new Map(regulars.map(s => [s.email, s.totalTickets]));
        for (const sup of summaries.filter(s => s.isSupervisor)) {
          const supTicket = storeFilteredTickets.filter(t => t.agentEmail === sup.email);
          const supPrevScorable = supTicket.filter(t =>
            typeof t.difficulty === 'number' && !t.voidCheck && !t.partDiscontinued &&
            monthKeyOf(t.completedAt) === prevMonthKey
          );
          for (const t of supPrevScorable) {
            const target = regulars.reduce((min, s) => (loadPrev.get(s.email)! < loadPrev.get(min.email)!) ? s : min, regulars[0]);
            target.prevScore += DIFFICULTY_POINTS[t.difficulty] || 0;
            loadPrev.set(target.email, loadPrev.get(target.email)! + 1);
          }
          sup.prevScore = 0;
        }
      }
    }

    // Hitung persentase share tim & MoM growth
    const teamTotalScorePeriod = summaries.reduce((sum, s) => sum + s.scorePeriod, 0);
    const teamTotalCompletedPeriod = summaries.reduce((sum, s) => sum + s.completedPeriod, 0);

    summaries.forEach(s => {
      s.scoreShare = teamTotalScorePeriod > 0 ? Math.round((s.scorePeriod / teamTotalScorePeriod) * 100) : 0;
      s.completedShare = teamTotalCompletedPeriod > 0 ? Math.round((s.completedPeriod / teamTotalCompletedPeriod) * 100) : 0;

      if (s.prevScore > 0) {
        s.scoreGrowthPct = Math.round(((s.scorePeriod - s.prevScore) / s.prevScore) * 100);
      } else if (s.scorePeriod > 0) {
        s.scoreGrowthPct = 100;
      } else {
        s.scoreGrowthPct = 0;
      }

      if (s.completedPrev > 0) {
        s.completedGrowthPct = Math.round(((s.completedPeriod - s.completedPrev) / s.completedPrev) * 100);
      } else if (s.completedPeriod > 0) {
        s.completedGrowthPct = 100;
      } else {
        s.completedGrowthPct = 0;
      }
    });

    return summaries.sort((a, b) => b.scorePeriod - a.scorePeriod);
  }, [storeFilteredStaff, storeFilteredTickets, selectedMonth, prevMonthKey]);

  // Ringkasan per CS / After Sales
  const csSummaries = useMemo(() => {
    const isAllTime = selectedMonth === 'ALL';
    const summaries = storeFilteredStaff.filter(s => s.role === 'AFTER_SALES').map(s => {
      const mine = storeFilteredTickets.filter(t => t.closedByEmail === s.email);

      const calcAvgHours = (ticketList: any[]) => {
        const valid = ticketList.filter(t => t.createdAt && t.closedAt);
        if (valid.length === 0) return null;
        return valid.reduce((sum, t) => {
          const start = t.createdAt.toDate ? t.createdAt.toDate() : new Date(t.createdAt);
          const end = t.closedAt.toDate ? t.closedAt.toDate() : new Date(t.closedAt);
          let techActiveMs = 0;
          if (t.techQueuedAt && t.completedAt) {
            const techStart = t.techQueuedAt.toDate ? t.techQueuedAt.toDate() : new Date(t.techQueuedAt);
            const techEnd = t.completedAt.toDate ? t.completedAt.toDate() : new Date(t.completedAt);
            techActiveMs = Math.max(0, techEnd.getTime() - techStart.getTime());
          }
          const handlingMs = Math.max(0, (end.getTime() - start.getTime()) - techActiveMs);
          return sum + handlingMs / 3_600_000;
        }, 0) / valid.length;
      };

      const closedPeriodTickets = mine.filter(t => isAllTime ? true : monthKeyOf(t.closedAt) === selectedMonth);
      const closedPrevTickets = isAllTime ? [] : mine.filter(t => monthKeyOf(t.closedAt) === prevMonthKey);

      const closedPeriod = closedPeriodTickets.length;
      const closedPrev = closedPrevTickets.length;
      const avgHours = calcAvgHours(closedPeriodTickets);

      return {
        email: s.email,
        name: (s.fullName || s.firstName || s.email.split('@')[0]).trim(),
        totalClosed: mine.length,
        closedPeriod,
        closedPrev,
        avgHours,
        closedShare: 0,
        closedGrowthPct: 0,
      };
    });

    const teamTotalClosedPeriod = summaries.reduce((sum, s) => sum + s.closedPeriod, 0);

    summaries.forEach(s => {
      s.closedShare = teamTotalClosedPeriod > 0 ? Math.round((s.closedPeriod / teamTotalClosedPeriod) * 100) : 0;
      if (s.closedPrev > 0) {
        s.closedGrowthPct = Math.round(((s.closedPeriod - s.closedPrev) / s.closedPrev) * 100);
      } else if (s.closedPeriod > 0) {
        s.closedGrowthPct = 100;
      } else {
        s.closedGrowthPct = 0;
      }
    });

    return summaries.sort((a, b) => b.closedPeriod - a.closedPeriod);
  }, [storeFilteredStaff, storeFilteredTickets, selectedMonth, prevMonthKey]);

  const activeList = roleTab === 'TECH' ? techSummaries : csSummaries;

  // Chart Data untuk BarChart perbandingan
  const chartData = useMemo(() => {
    if (roleTab === 'TECH') {
      return techSummaries.map(s => ({
        name: s.name,
        current: s.scorePeriod,
        prev: s.prevScore,
      }));
    }
    return csSummaries.map(s => ({
      name: s.name,
      current: s.closedPeriod,
      prev: s.closedPrev,
    }));
  }, [roleTab, techSummaries, csSummaries]);

  // Ringkasan Tim
  const teamStats: any = useMemo(() => {
    if (roleTab === 'TECH') {
      const totalStaff = techSummaries.length;
      const totalHandled = techSummaries.reduce((sum, s) => sum + s.totalTickets, 0);
      const totalScorePeriod = techSummaries.reduce((sum, s) => sum + s.scorePeriod, 0);
      const totalScorePrev = techSummaries.reduce((sum, s) => sum + s.prevScore, 0);
      const scoreGrowth = totalScorePrev > 0
        ? Math.round(((totalScorePeriod - totalScorePrev) / totalScorePrev) * 100)
        : (totalScorePeriod > 0 ? 100 : 0);

      const totalCompletedPeriod = techSummaries.reduce((sum, s) => sum + s.completedPeriod, 0);
      const totalCompletedPrev = techSummaries.reduce((sum, s) => sum + s.completedPrev, 0);
      const completedGrowth = totalCompletedPrev > 0
        ? Math.round(((totalCompletedPeriod - totalCompletedPrev) / totalCompletedPrev) * 100)
        : (totalCompletedPeriod > 0 ? 100 : 0);

      const totalActive = techSummaries.reduce((sum, s) => sum + s.active, 0);
      const totalSlaBreached = techSummaries.reduce((sum, s) => sum + s.slaBreached, 0);
      const slaBreachRate = totalActive > 0 ? Math.round((totalSlaBreached / totalActive) * 100) : 0;
      const totalVoidPeriod = techSummaries.reduce((sum, s) => sum + s.voidPeriod, 0);

      return {
        totalStaff,
        totalScorePeriod,
        totalScorePrev,
        scoreGrowth,
        totalHandled,
        totalCompletedPeriod,
        completedGrowth,
        totalActive,
        totalSlaBreached,
        slaBreachRate,
        totalVoidPeriod,
      };
    }

    const totalStaff = csSummaries.length;
    const totalClosed = csSummaries.reduce((sum, s) => sum + s.totalClosed, 0);
    const totalClosedPeriod = csSummaries.reduce((sum, s) => sum + s.closedPeriod, 0);
    const totalClosedPrev = csSummaries.reduce((sum, s) => sum + s.closedPrev, 0);
    const closedGrowth = totalClosedPrev > 0
      ? Math.round(((totalClosedPeriod - totalClosedPrev) / totalClosedPrev) * 100)
      : (totalClosedPeriod > 0 ? 100 : 0);

    const withAvg = csSummaries.filter(s => s.avgHours != null);
    const teamAvgHours = withAvg.length > 0 ? withAvg.reduce((sum, s) => sum + (s.avgHours || 0), 0) / withAvg.length : null;

    return {
      totalStaff,
      totalClosed,
      totalClosedPeriod,
      totalClosedPrev,
      closedGrowth,
      teamAvgHours,
    };
  }, [roleTab, techSummaries, csSummaries, selectedMonth]);

  const podium = activeList.slice(0, 3);
  const medalColors = ['bg-amber-400 text-amber-950', 'bg-gray-300 text-gray-800', 'bg-orange-300 text-orange-900'];

  // Drill-in ke dashboard individu staff yang dipilih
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
      <div className="px-8 pt-8 pb-6 shrink-0 bg-gradient-to-br from-violet-600 via-violet-600 to-indigo-700 text-white">
        <h1 className="text-2xl font-black uppercase tracking-widest flex items-center gap-3">
          <Gauge size={24}/> Team Performance
        </h1>
        <p className="text-xs text-violet-100 mt-1 font-bold uppercase tracking-widest">
          Performa &amp; perbandingan staff Teknisi &amp; After Sales bulanan &amp; persentase detail
        </p>
      </div>

      <div className="px-8 -mt-4 pb-8 space-y-6">
        {/* TOP CONTROLS: ROLE TABS + MONTH SELECTOR + STORE FILTER */}
        <div className="flex flex-wrap items-center justify-between gap-4">
          {/* Role Switcher */}
          <div className="flex bg-white p-1 rounded-xl w-max shadow-sm border border-gray-100">
            <button
              onClick={() => setRoleTab('TECH')}
              className={`flex items-center gap-2 px-5 py-2 rounded-lg text-xs font-bold uppercase tracking-widest transition ${roleTab === 'TECH' ? 'bg-violet-600 text-white shadow-sm' : 'text-gray-500 hover:text-black'}`}
            >
              <Wrench size={14}/> Teknisi
            </button>
            <button
              onClick={() => setRoleTab('AFTER_SALES')}
              className={`flex items-center gap-2 px-5 py-2 rounded-lg text-xs font-bold uppercase tracking-widest transition ${roleTab === 'AFTER_SALES' ? 'bg-teal-600 text-white shadow-sm' : 'text-gray-500 hover:text-black'}`}
            >
              <Headset size={14}/> After Sales
            </button>
          </div>

          {/* Month Picker & Compare Mode & Store Filter */}
          <div className="flex flex-wrap items-center gap-2.5">
            {/* Month Picker */}
            <div className="flex items-center bg-white rounded-xl border border-gray-100 shadow-sm p-1">
              <button
                onClick={() => {
                  if (selectedMonth === 'ALL') setSelectedMonth(currentMonthKey);
                  else setSelectedMonth(getPrevMonth(selectedMonth));
                }}
                title="Bulan Sebelumnya"
                className="p-1.5 text-gray-400 hover:text-black hover:bg-gray-100 rounded-lg transition"
              >
                <ChevronLeft size={14} />
              </button>

              <input
                type="month"
                value={selectedMonth === 'ALL' ? '' : selectedMonth}
                onChange={(e) => {
                  if (e.target.value) setSelectedMonth(e.target.value);
                }}
                className="bg-transparent text-xs font-bold text-gray-800 px-2 py-1 outline-none cursor-pointer"
              />

              <button
                onClick={() => {
                  if (selectedMonth === 'ALL') setSelectedMonth(currentMonthKey);
                  else setSelectedMonth(getNextMonth(selectedMonth));
                }}
                title="Bulan Berikutnya"
                className="p-1.5 text-gray-400 hover:text-black hover:bg-gray-100 rounded-lg transition"
              >
                <ChevronRight size={14} />
              </button>
            </div>

            {/* Quick buttons */}
            <button
              onClick={() => setSelectedMonth(currentMonthKey)}
              className={`px-3 py-2 rounded-xl text-xs font-bold uppercase tracking-wider border shadow-sm transition ${selectedMonth === currentMonthKey ? 'bg-indigo-50 border-indigo-200 text-indigo-700' : 'bg-white border-gray-100 text-gray-500 hover:text-black'}`}
            >
              Bulan Ini
            </button>

            <button
              onClick={() => setSelectedMonth('ALL')}
              className={`px-3 py-2 rounded-xl text-xs font-bold uppercase tracking-wider border shadow-sm transition ${selectedMonth === 'ALL' ? 'bg-indigo-50 border-indigo-200 text-indigo-700' : 'bg-white border-gray-100 text-gray-500 hover:text-black'}`}
            >
              Semua Waktu
            </button>

            {/* Bandingkan Bulan Toggle */}
            {selectedMonth !== 'ALL' && (
              <button
                onClick={() => setCompareMode(!compareMode)}
                className={`flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold uppercase tracking-wider border shadow-sm transition ${compareMode ? 'bg-violet-50 border-violet-200 text-violet-700' : 'bg-white border-gray-100 text-gray-400 hover:text-gray-700'}`}
                title="Bandingkan performa dengan bulan sebelumnya"
              >
                <ArrowUpDown size={13} />
                <span>Bandingkan vs {formatMonthLabel(prevMonthKey)}</span>
              </button>
            )}

            {/* Store filter */}
            <div className="flex items-center gap-2 bg-white px-3 py-2 rounded-xl border border-gray-100 shadow-sm">
              <Store size={14} className="text-gray-400"/>
              <select
                value={storeFilter}
                onChange={(e) => setStoreFilter(e.target.value)}
                className="bg-transparent text-xs font-bold text-gray-700 outline-none cursor-pointer"
              >
                <option value="All">Semua Cabang</option>
                {stores.map(st => <option key={st.id} value={st.id}>{st.name || st.id}</option>)}
              </select>
            </div>

            {/* Export semua staff di tab aktif */}
            <button
              onClick={handleExportAll}
              disabled={ticketsLoading}
              className="flex items-center gap-2 bg-black text-white px-3 py-2 rounded-xl shadow-sm text-xs font-bold hover:bg-gray-800 transition disabled:opacity-50"
            >
              <Download size={14}/>
              Export Semua {roleTab === 'TECH' ? 'Teknisi' : 'After Sales'}
            </button>

            {/* Refresh */}
            <button
              onClick={fetchTickets}
              disabled={ticketsLoading}
              title={ticketsUpdatedAt ? `Update terakhir: ${ticketsUpdatedAt.toLocaleTimeString('id-ID')}` : 'Refresh data'}
              className="flex items-center gap-2 bg-white px-3 py-2 rounded-xl border border-gray-100 shadow-sm text-xs font-bold text-gray-500 hover:text-black transition disabled:opacity-50"
            >
              <RefreshCw size={14} className={ticketsLoading ? 'animate-spin' : ''}/>
              {ticketsLoading ? 'Memuat...' : 'Refresh'}
            </button>
          </div>
        </div>

        {/* Status Indicator */}
        <div className="flex items-center justify-between text-[11px] font-bold text-gray-400 -mt-2">
          <span>
            Periode aktif: <strong className="text-gray-700">{formatMonthLabel(selectedMonth)}</strong>
            {compareMode && selectedMonth !== 'ALL' && (
              <span className="ml-2 text-violet-600 font-semibold">(Dibandingkan vs {formatMonthLabel(prevMonthKey)})</span>
            )}
          </span>
          {ticketsUpdatedAt && (
            <span>Data tiket per: {ticketsUpdatedAt.toLocaleTimeString('id-ID')}</span>
          )}
        </div>

        {/* STAT CARDS DENGAN PERSENTASE */}
        <div className={`grid grid-cols-2 lg:grid-cols-4 ${roleTab === 'TECH' ? 'xl:grid-cols-5' : ''} gap-4`}>
          {roleTab === 'TECH' ? (
            <>
              <StatCard
                label="Total Teknisi"
                value={teamStats.totalStaff}
                icon={Users}
                colorClass="bg-violet-50 text-violet-600"
                subtext="Staff teknisi cabang"
              />
              <StatCard
                label={`Skor Tim (${selectedMonth === 'ALL' ? 'Total' : formatMonthLabel(selectedMonth)})`}
                value={`${teamStats.totalScorePeriod} Poin`}
                icon={Star}
                colorClass="bg-amber-50 text-amber-600"
                badge={
                  compareMode && selectedMonth !== 'ALL' ? (
                    <span className={`text-[9px] font-black px-1.5 py-0.5 rounded flex items-center gap-0.5 ${teamStats.scoreGrowth >= 0 ? 'bg-emerald-50 text-emerald-600' : 'bg-rose-50 text-rose-600'}`}>
                      {teamStats.scoreGrowth >= 0 ? <TrendingUp size={10} /> : <TrendingDown size={10} />}
                      {teamStats.scoreGrowth >= 0 ? `+${teamStats.scoreGrowth}%` : `${teamStats.scoreGrowth}%`} MoM
                    </span>
                  ) : undefined
                }
                subtext={compareMode && selectedMonth !== 'ALL' ? `vs ${teamStats.totalScorePrev} poin bln lalu` : undefined}
              />
              <StatCard
                label={`Selesai (${selectedMonth === 'ALL' ? 'Total' : formatMonthLabel(selectedMonth)})`}
                value={`${teamStats.totalCompletedPeriod} Tiket`}
                icon={CheckCircle}
                colorClass="bg-emerald-50 text-emerald-600"
                badge={
                  compareMode && selectedMonth !== 'ALL' ? (
                    <span className={`text-[9px] font-black px-1.5 py-0.5 rounded flex items-center gap-0.5 ${teamStats.completedGrowth >= 0 ? 'bg-emerald-50 text-emerald-600' : 'bg-rose-50 text-rose-600'}`}>
                      {teamStats.completedGrowth >= 0 ? <TrendingUp size={10} /> : <TrendingDown size={10} />}
                      {teamStats.completedGrowth >= 0 ? `+${teamStats.completedGrowth}%` : `${teamStats.completedGrowth}%`} MoM
                    </span>
                  ) : undefined
                }
                subtext={`Total ditangani: ${teamStats.totalHandled}`}
              />
              <StatCard
                label="Sedang Dikerjakan"
                value={teamStats.totalActive}
                icon={Clock}
                colorClass="bg-blue-50 text-blue-600"
                subtext="Tiket aktif teknisi"
              />
              <StatCard
                label="SLA Breach (Aktif)"
                value={teamStats.totalSlaBreached}
                icon={AlertTriangle}
                colorClass={(teamStats.totalSlaBreached ?? 0) > 0 ? 'bg-red-50 text-red-600' : 'bg-gray-100 text-gray-400'}
                badge={
                  (teamStats.totalSlaBreached ?? 0) > 0 ? (
                    <span className="text-[9px] font-black bg-red-100 text-red-700 px-1.5 py-0.5 rounded">
                      {teamStats.slaBreachRate}% dari aktif
                    </span>
                  ) : undefined
                }
                subtext={(teamStats.totalSlaBreached ?? 0) > 0 ? 'Perlu tindakan segera' : 'Semua dalam SLA'}
              />
            </>
          ) : (
            <>
              <StatCard
                label="Total After Sales"
                value={teamStats.totalStaff}
                icon={Users}
                colorClass="bg-teal-50 text-teal-600"
                subtext="Staff front desk"
              />
              <StatCard
                label={`Ditutup (${selectedMonth === 'ALL' ? 'Total' : formatMonthLabel(selectedMonth)})`}
                value={`${teamStats.totalClosedPeriod} Tiket`}
                icon={CheckCircle}
                colorClass="bg-emerald-50 text-emerald-600"
                badge={
                  compareMode && selectedMonth !== 'ALL' ? (
                    <span className={`text-[9px] font-black px-1.5 py-0.5 rounded flex items-center gap-0.5 ${teamStats.closedGrowth >= 0 ? 'bg-emerald-50 text-emerald-600' : 'bg-rose-50 text-rose-600'}`}>
                      {teamStats.closedGrowth >= 0 ? <TrendingUp size={10} /> : <TrendingDown size={10} />}
                      {teamStats.closedGrowth >= 0 ? `+${teamStats.closedGrowth}%` : `${teamStats.closedGrowth}%`} MoM
                    </span>
                  ) : undefined
                }
                subtext={compareMode && selectedMonth !== 'ALL' ? `vs ${teamStats.totalClosedPrev} tiket bln lalu` : `Total histori: ${teamStats.totalClosed}`}
              />
              <StatCard
                label="Total Ditutup (Semua Waktu)"
                value={teamStats.totalClosed}
                icon={Ticket}
                colorClass="bg-blue-50 text-blue-600"
                subtext="Tiket closed permanen"
              />
              <StatCard
                label="Rata-rata Waktu Tim"
                value={teamStats.teamAvgHours != null ? `${teamStats.teamAvgHours.toFixed(1)} jam` : '—'}
                icon={Clock}
                colorClass="bg-amber-50 text-amber-600"
                subtext="Penanganan di luar perbaikan"
              />
            </>
          )}
        </div>

        {/* PODIUM TOP 3 DENGAN PERSENTASE KONTRIBUSI */}
        {podium.length > 0 && (
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            {podium.map((s: any, idx: number) => (
              <button
                key={s.email}
                onClick={() => setSelectedStaff({ email: s.email, name: s.name, role: roleTab })}
                className="text-left bg-white rounded-2xl border border-gray-100 shadow-sm p-5 hover:shadow-md hover:-translate-y-0.5 transition-all"
              >
                <div className="flex items-center justify-between mb-3">
                  <div className={`w-8 h-8 rounded-full flex items-center justify-center font-black text-xs shrink-0 ${medalColors[idx]}`}>
                    {idx === 0 ? <Trophy size={14}/> : <Medal size={14}/>}
                  </div>
                  <span className="text-[9px] font-black uppercase tracking-widest text-gray-300">#{idx + 1}</span>
                </div>
                <div className="flex items-center gap-3 mb-3">
                  <div className={`w-11 h-11 rounded-full flex items-center justify-center font-black text-sm shrink-0 ${roleTab === 'TECH' ? 'bg-violet-100 text-violet-700' : 'bg-teal-100 text-teal-700'}`}>
                    {initials(s.name)}
                  </div>
                  <div className="min-w-0">
                    <p className="font-black text-black text-sm truncate">{s.name}</p>
                    <p className="text-[10px] text-gray-400 font-bold">
                      Kontribusi Tim: <span className="font-extrabold text-gray-700">{roleTab === 'TECH' ? `${s.scoreShare}%` : `${s.closedShare}%`}</span>
                    </p>
                  </div>
                </div>
                {roleTab === 'TECH' ? (
                  <div className="flex items-center justify-between">
                    <span className="text-[9px] font-black text-gray-400 uppercase tracking-widest">
                      Skor {selectedMonth === 'ALL' ? 'Total' : 'Periode'}
                    </span>
                    <div className="text-right">
                      <span className="text-lg font-black text-violet-600 block">{s.scorePeriod}</span>
                      {compareMode && selectedMonth !== 'ALL' && (
                        <span className={`text-[9px] font-bold flex items-center justify-end gap-0.5 ${s.scoreGrowthPct >= 0 ? 'text-emerald-600' : 'text-rose-600'}`}>
                          {s.scoreGrowthPct >= 0 ? <TrendingUp size={9}/> : <TrendingDown size={9}/>}
                          {s.scoreGrowthPct >= 0 ? `+${s.scoreGrowthPct}%` : `${s.scoreGrowthPct}%`} MoM
                        </span>
                      )}
                    </div>
                  </div>
                ) : (
                  <div className="flex items-center justify-between">
                    <span className="text-[9px] font-black text-gray-400 uppercase tracking-widest">
                      Ditutup {selectedMonth === 'ALL' ? 'Total' : 'Periode'}
                    </span>
                    <div className="text-right">
                      <span className="text-lg font-black text-teal-600 block">{s.closedPeriod}</span>
                      {compareMode && selectedMonth !== 'ALL' && (
                        <span className={`text-[9px] font-bold flex items-center justify-end gap-0.5 ${s.closedGrowthPct >= 0 ? 'text-emerald-600' : 'text-rose-600'}`}>
                          {s.closedGrowthPct >= 0 ? <TrendingUp size={9}/> : <TrendingDown size={9}/>}
                          {s.closedGrowthPct >= 0 ? `+${s.closedGrowthPct}%` : `${s.closedGrowthPct}%`} MoM
                        </span>
                      )}
                    </div>
                  </div>
                )}
              </button>
            ))}
          </div>
        )}

        {/* COMPARISON CHART */}
        <div className="bg-white rounded-2xl border border-gray-100 p-6 shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
            <div>
              <p className="text-sm font-black uppercase tracking-widest text-black">
                Perbandingan {roleTab === 'TECH' ? 'Skor Kinerja Teknisi' : 'Tiket Ditutup After Sales'}
              </p>
              <p className="text-[10px] text-gray-400 font-bold mt-0.5">
                {roleTab === 'TECH'
                  ? `Skor berbobot kategori kesulitan repair (Void/Part Disc. dikecualikan). ${compareMode && selectedMonth !== 'ALL' ? 'Menampilkan ' + formatMonthLabel(selectedMonth) + ' vs ' + formatMonthLabel(prevMonthKey) : ''}`
                  : `Tiket yang berhasil ditutup CS. ${compareMode && selectedMonth !== 'ALL' ? 'Menampilkan ' + formatMonthLabel(selectedMonth) + ' vs ' + formatMonthLabel(prevMonthKey) : ''}`
                }
              </p>
            </div>
            {selectedMonth !== 'ALL' && (
              <div className="flex items-center gap-4 text-xs font-bold">
                <div className="flex items-center gap-1.5">
                  <span className={`w-3 h-3 rounded ${roleTab === 'TECH' ? 'bg-violet-600' : 'bg-teal-600'}`} />
                  <span>{formatMonthLabel(selectedMonth)}</span>
                </div>
                {compareMode && (
                  <div className="flex items-center gap-1.5 text-gray-500">
                    <span className="w-3 h-3 rounded bg-slate-400" />
                    <span>{formatMonthLabel(prevMonthKey)} (Bulan Lalu)</span>
                  </div>
                )}
              </div>
            )}
          </div>

          {chartData.length > 0 ? (
            <ResponsiveContainer width="100%" height={Math.max(140, chartData.length * 48)}>
              <BarChart data={chartData} layout="vertical" margin={{ left: 10, right: 30, top: 10, bottom: 10 }}>
                <XAxis type="number" allowDecimals={false} tick={{ fontSize: 11 }} />
                <YAxis type="category" dataKey="name" width={140} tick={{ fontSize: 11, fontWeight: 700 }} />
                <Tooltip
                  formatter={(value: any, name: any) => [
                    `${value} ${roleTab === 'TECH' ? 'Poin' : 'Tiket'}`,
                    name
                  ]}
                  contentStyle={{ background: '#fff', border: '1px solid #e5e7eb', borderRadius: 12, fontSize: 11, fontWeight: 700 }}
                  cursor={{ fill: '#f9fafb' }}
                />
                <Bar
                  dataKey="current"
                  name={selectedMonth === 'ALL' ? 'Semua Waktu' : formatMonthLabel(selectedMonth)}
                  fill={roleTab === 'TECH' ? '#7c3aed' : '#0d9488'}
                  radius={[0, 4, 4, 0]}
                />
                {compareMode && selectedMonth !== 'ALL' && (
                  <Bar
                    dataKey="prev"
                    name={formatMonthLabel(prevMonthKey)}
                    fill="#94a3b8"
                    radius={[0, 4, 4, 0]}
                  />
                )}
              </BarChart>
            </ResponsiveContainer>
          ) : (
            <p className="text-center py-10 text-[10px] font-bold text-gray-300 uppercase tracking-widest">Belum ada staff di role ini</p>
          )}
        </div>

        {/* STAFF LIST TABLE DENGAN PERSENTASE */}
        <div className="bg-white rounded-2xl border border-gray-100 shadow-sm overflow-hidden">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="text-[10px] text-gray-400 font-black uppercase tracking-widest border-b border-gray-100 bg-gray-50">
                <th className="px-6 py-3">Nama</th>
                {roleTab === 'TECH' ? (
                  <>
                    <th className="px-6 py-3"><Star size={11} className="inline mr-1"/>Skor Periode</th>
                    <th className="px-6 py-3"><Zap size={11} className="inline mr-1"/>Wkt Penyelesaian</th>
                    <th className="px-6 py-3"><CheckCircle size={11} className="inline mr-1"/>Selesai (Rate)</th>
                    <th className="px-6 py-3"><Percent size={11} className="inline mr-1"/>Share Beban</th>
                    <th className="px-6 py-3"><Clock size={11} className="inline mr-1"/>Aktif</th>
                    <th className="px-6 py-3"><AlertTriangle size={11} className="inline mr-1"/>SLA Breach</th>
                    <th className="px-6 py-3"><Ban size={11} className="inline mr-1"/>Void/Part Disc.</th>
                  </>
                ) : (
                  <>
                    <th className="px-6 py-3"><CheckCircle size={11} className="inline mr-1"/>Ditutup Periode</th>
                    <th className="px-6 py-3"><Percent size={11} className="inline mr-1"/>Share Tim</th>
                    <th className="px-6 py-3">Total Ditutup</th>
                    <th className="px-6 py-3"><Clock size={11} className="inline mr-1"/>Rata-rata Waktu</th>
                  </>
                )}
                <th className="px-6 py-3 text-right">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-50">
              {activeList.map((s: any) => (
                <tr key={s.email} className="hover:bg-gray-50/60 transition-colors">
                  <td className="px-6 py-3.5">
                    <div className="flex items-center gap-3">
                      <div className={`w-8 h-8 rounded-full flex items-center justify-center font-black text-[10px] shrink-0 ${roleTab === 'TECH' ? 'bg-violet-100 text-violet-700' : 'bg-teal-100 text-teal-700'}`}>
                        {initials(s.name)}
                      </div>
                      <div>
                        <span className="font-bold text-black block">{s.name}</span>
                        {s.isSupervisor && (
                          <span className="text-[9px] font-bold text-violet-600 bg-violet-50 px-1 rounded">Supervisor</span>
                        )}
                      </div>
                    </div>
                  </td>
                  {roleTab === 'TECH' ? (
                    <>
                      <td className="px-6 py-3.5">
                        <div className="flex items-center gap-2">
                          <span className="font-black text-violet-600 text-base">{s.scorePeriod}</span>
                          {compareMode && selectedMonth !== 'ALL' && (
                            <span className={`text-[10px] font-bold px-1 py-0.5 rounded flex items-center gap-0.5 ${s.scoreGrowthPct >= 0 ? 'text-emerald-700 bg-emerald-50' : 'text-rose-700 bg-rose-50'}`}>
                              {s.scoreGrowthPct >= 0 ? <TrendingUp size={10}/> : <TrendingDown size={10}/>}
                              {s.scoreGrowthPct >= 0 ? `+${s.scoreGrowthPct}%` : `${s.scoreGrowthPct}%`}
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="px-6 py-3.5 text-gray-600">{s.avgCompletionHoursPeriod != null ? `${s.avgCompletionHoursPeriod.toFixed(1)} jam` : '—'}</td>
                      <td className="px-6 py-3.5">
                        <span className="font-bold text-gray-800">{s.completedPeriod}</span>
                        <span className="text-gray-400 text-xs ml-1">({s.completionRate}%)</span>
                      </td>
                      <td className="px-6 py-3.5">
                        <div className="flex items-center gap-2">
                          <div className="w-16 bg-gray-100 rounded-full h-1.5 overflow-hidden">
                            <div className="bg-violet-500 h-1.5 rounded-full" style={{ width: `${Math.min(100, s.scoreShare)}%` }} />
                          </div>
                          <span className="text-xs font-bold text-gray-600">{s.scoreShare}%</span>
                        </div>
                      </td>
                      <td className="px-6 py-3.5 text-gray-600">
                        {s.active}
                        {s.staleActive > 0 && (
                          <span className="ml-1.5 text-[9px] font-black text-amber-600 bg-amber-50 border border-amber-100 px-1.5 py-0.5 rounded">
                            {s.staleActive} &gt;3hr
                          </span>
                        )}
                      </td>
                      <td className="px-6 py-3.5">
                        {s.slaBreached > 0 ? (
                          <span className="inline-flex items-center gap-1 text-[10px] font-black text-red-600 bg-red-50 border border-red-200 px-2 py-1 rounded-lg">
                            <AlertTriangle size={11}/> {s.slaBreached}
                          </span>
                        ) : <span className="text-gray-300">—</span>}
                      </td>
                      <td className="px-6 py-3.5 text-gray-400">{s.voidPeriod} <span className="text-[10px] text-gray-300">({s.voidOrDiscontinued})</span></td>
                    </>
                  ) : (
                    <>
                      <td className="px-6 py-3.5">
                        <div className="flex items-center gap-2">
                          <span className="font-black text-teal-600 text-base">{s.closedPeriod}</span>
                          {compareMode && selectedMonth !== 'ALL' && (
                            <span className={`text-[10px] font-bold px-1 py-0.5 rounded flex items-center gap-0.5 ${s.closedGrowthPct >= 0 ? 'text-emerald-700 bg-emerald-50' : 'text-rose-700 bg-rose-50'}`}>
                              {s.closedGrowthPct >= 0 ? <TrendingUp size={10}/> : <TrendingDown size={10}/>}
                              {s.closedGrowthPct >= 0 ? `+${s.closedGrowthPct}%` : `${s.closedGrowthPct}%`}
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="px-6 py-3.5">
                        <div className="flex items-center gap-2">
                          <div className="w-16 bg-gray-100 rounded-full h-1.5 overflow-hidden">
                            <div className="bg-teal-500 h-1.5 rounded-full" style={{ width: `${Math.min(100, s.closedShare)}%` }} />
                          </div>
                          <span className="text-xs font-bold text-gray-600">{s.closedShare}%</span>
                        </div>
                      </td>
                      <td className="px-6 py-3.5 text-gray-600">{s.totalClosed}</td>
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
              {activeList.length === 0 && (
                <tr><td colSpan={roleTab === 'TECH' ? 8 : 5} className="text-center py-10 text-[10px] font-bold text-gray-300 uppercase tracking-widest">Belum ada staff di role ini</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
