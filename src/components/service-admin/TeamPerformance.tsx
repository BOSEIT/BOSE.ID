"use client";

import { useState, useEffect, useMemo } from 'react';
import { PageHeader } from './ui';
import { db } from "@/lib/firebase";
import { collection, query, onSnapshot, where, getDocs } from 'firebase/firestore';
import { getAllTickets } from '@/lib/firestoreSaver';
import {
  Gauge, Wrench, Headset, ChevronLeft, ChevronRight, Star, CheckCircle, Clock,
  Users, Ticket, Ban, Trophy, Medal, AlertTriangle, Store, Zap, RefreshCw,
  TrendingUp, TrendingDown, ArrowUpDown, Percent
} from 'lucide-react';
import { getFrontDeskHandlingHours, getTechActiveHours } from '@/lib/teamPerformanceExport';
import { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer } from 'recharts';
import { RESPONSE_SCORE_RULE, SLA_RESPONSE_MINUTES, collectResponses, summarizePendingChats, formatMinutes, summarizeResponses } from '@/lib/staffResponseKpi';
import TechDashboard from './TechDashboard';
import CSDashboard from './CSDashboard';
import { isSLABreached, getTicketAgeDays } from '@/lib/slaCheck';
import { isCancelledTicket } from '@/lib/serviceBilling';

const DIFFICULTY_POINTS: Record<number, number> = { 1: 1, 2: 3, 3: 5 };
const DONE_STATUSES = ['Completed', 'Void', 'Closed', 'Ready to Pickup', 'Ready to Ship', 'Shipped to Store', 'Arrived at Store', 'Shipped to Customer'];

interface TeamPerformanceProps {
  agent: any;
  activeBrandFilter: string;
}

const initials = (name: string) => name.trim().split(/\s+/).map(w => w[0]).slice(0, 2).join('').toUpperCase();

const StatCard = ({ label, value, subtext, badge, icon: Icon, valueClass = 'text-black' }: any) => (
  <div className="bg-white p-4 md:p-5 flex flex-col justify-between gap-2 min-w-0">
    <div className="flex items-center justify-between gap-2">
      <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-black/45 truncate">{label}</p>
      {Icon && <Icon size={14} className="text-black/35 shrink-0" />}
    </div>
    <div className="flex items-baseline justify-between gap-2 flex-wrap">
      <p className={`text-2xl font-bold tracking-tight tabular-nums ${valueClass}`}>{value}</p>
      {badge && <div>{badge}</div>}
    </div>
    {subtext && <p className="text-[11px] text-black/50 truncate">{subtext}</p>}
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
  const [selectedStaff, setSelectedStaff] = useState<{ email: string; name: string; role: string; storeId?: string } | null>(null);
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

  const fetchTickets = async (force = true) => {
    setTicketsLoading(true);
    try {
      const all = await getAllTickets({ force });
      setAllTickets(all.docs.map(d => ({ id: d.id, ...d.data as any })).filter((t: any) => !t.mergedIntoTicketId));
      setTicketsUpdatedAt(new Date(all.fetchedAt));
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
    fetchTickets(false);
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

  // Ringkasan per Teknisi
  const techSummaries = useMemo(() => {
    const isAllTime = selectedMonth === 'ALL';
    const summaries = storeFilteredStaff.filter(s => s.role === 'TECH').map(s => {
      const mine = storeFilteredTickets.filter(t => t.agentEmail === s.email);
      // Void, Part Discontinued & Cancelled dikecualikan dari skor agar poin selaras dengan unit selesai
      const withDifficulty = mine.filter(
        t => !isCancelledTicket(t) && typeof t.difficulty === 'number' && !t.voidCheck && t.status !== 'Void' && !t.partDiscontinued
      );

      // Tiket scorable di periode terpilih
      const scorablePeriod = withDifficulty.filter(t => isAllTime || monthKeyOf(t.completedAt) === selectedMonth);
      const ownScorePeriod = scorablePeriod.reduce((sum, t) => sum + (DIFFICULTY_POINTS[t.difficulty] || 0), 0);

      // Tiket scorable di bulan sebelumnya (untuk MoM)
      const scorablePrev = isAllTime ? [] : withDifficulty.filter(t => monthKeyOf(t.completedAt) === prevMonthKey);
      const ownScorePrev = scorablePrev.reduce((sum, t) => sum + (DIFFICULTY_POINTS[t.difficulty] || 0), 0);

      // Tiket selesai (tidak termasuk tiket batal/cancel yang lagi proses retur)
      const isFinishedRepair = (t: any) => !isCancelledTicket(t) && DONE_STATUSES.includes(t.status);
      const completedAll = mine.filter(isFinishedRepair).length;
      const completedPeriod = isAllTime
        ? completedAll
        : mine.filter(t => isFinishedRepair(t) && monthKeyOf(t.completedAt) === selectedMonth).length;
      const completedPrev = isAllTime
        ? 0
        : mine.filter(t => isFinishedRepair(t) && monthKeyOf(t.completedAt) === prevMonthKey).length;

      // Tiket aktif (yang masih butuh pengerjaan teknisi atau copot part)
      const activeTickets = mine.filter(t => !DONE_STATUSES.includes(t.status) && !['Cancelled', 'Cancelled - Pending Payment', 'Closed'].includes(t.status) && !t.isCancelled);
      const slaBreached = activeTickets.filter(isSLABreached).length;
      const staleActive = activeTickets.filter(t => getTicketAgeDays(t) >= 3).length;

      // Void / Part Disc (kecuali batal)
      const voidAll = mine.filter(t => !isCancelledTicket(t) && (t.voidCheck || t.status === 'Void' || t.partDiscontinued)).length;
      const voidPeriod = isAllTime
        ? voidAll
        : mine.filter(t => !isCancelledTicket(t) && (t.voidCheck || t.status === 'Void' || t.partDiscontinued) && monthKeyOf(t.completedAt) === selectedMonth).length;

      // Waktu Penyelesaian rata-rata di periode ini (pakai helper seragam getTechActiveHours)
      const completionHoursList = scorablePeriod
        .map(t => getTechActiveHours(t))
        .filter((h): h is number => h !== null);
      const completionHoursSum = completionHoursList.reduce((sum, h) => sum + h, 0);
      const completionHoursCount = completionHoursList.length;
      const avgCompletionHoursPeriod = completionHoursCount > 0 ? completionHoursSum / completionHoursCount : null;

      // Total tiket yang ditangani/masuk di periode ini
      const matchesMonth = (t: any, mk: string) =>
        [t.firstQueuedAt, t.techQueuedAt, t.assignedAt, t.createdAt, t.completedAt].some(v => monthKeyOf(v) === mk);
      const assignedPeriod = isAllTime ? mine.length : mine.filter(t => matchesMonth(t, selectedMonth)).length;
      const assignedPrev = isAllTime ? 0 : mine.filter(t => matchesMonth(t, prevMonthKey)).length;

      const completionRate = assignedPeriod > 0
        ? Math.round((completedPeriod / assignedPeriod) * 100)
        : (completedPeriod > 0 ? 100 : 0);

      return {
        email: s.email,
        name: (s.fullName || s.firstName || s.email.split('@')[0]).trim(),
        storeId: s.storeId || '',
        isSupervisor: !!s.isSupervisor,
        totalTickets: mine.length,
        assignedPeriod,
        assignedPrev,
        completed: completedAll,
        completedPeriod,
        completedPrev,
        completionRate,
        active: activeTickets.length,
        slaBreached,
        staleActive,
        scorePeriod: ownScorePeriod,
        ownScorePeriodRaw: ownScorePeriod,
        prevScore: ownScorePrev,
        avgCompletionHoursPeriod,
        completionHoursSum,
        completionHoursCount,
        voidOrDiscontinued: voidAll,
        voidPeriod,
        scoreShare: 0,
        completedShare: 0,
        scoreGrowthPct: 0,
        completedGrowthPct: 0,
      };
    });

    // Redistribusi skor supervisor ke teknisi reguler sesuai beban periode masing-masing
    const regulars = summaries.filter(s => !s.isSupervisor);
    if (regulars.length > 0) {
      // 1. Redistribusi periode terpilih
      const loadPeriod = new Map(regulars.map(s => [s.email, s.assignedPeriod]));
      for (const sup of summaries.filter(s => s.isSupervisor)) {
        const supTicket = storeFilteredTickets.filter(t => t.agentEmail === sup.email);
        const supScorable = supTicket.filter(t =>
          !isCancelledTicket(t) && typeof t.difficulty === 'number' && !t.voidCheck && t.status !== 'Void' && !t.partDiscontinued &&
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
        const loadPrev = new Map(regulars.map(s => [s.email, s.assignedPrev]));
        for (const sup of summaries.filter(s => s.isSupervisor)) {
          const supTicket = storeFilteredTickets.filter(t => t.agentEmail === sup.email);
          const supPrevScorable = supTicket.filter(t =>
            !isCancelledTicket(t) && typeof t.difficulty === 'number' && !t.voidCheck && t.status !== 'Void' && !t.partDiscontinued &&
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

      const calcHoursStats = (ticketList: any[]) => {
        const valid = ticketList.filter(t => t.createdAt && t.closedAt);
        if (valid.length === 0) return { avgHours: null as number | null, sumHours: 0, count: 0 };
        const sumHours = valid.reduce((sum, t) => sum + getFrontDeskHandlingHours(t), 0);
        return { avgHours: sumHours / valid.length, sumHours, count: valid.length };
      };

      const closedPeriodTickets = mine.filter(t => isAllTime ? true : monthKeyOf(t.closedAt) === selectedMonth);
      const closedPrevTickets = isAllTime ? [] : mine.filter(t => monthKeyOf(t.closedAt) === prevMonthKey);

      const closedPeriod = closedPeriodTickets.length;
      const closedPrev = closedPrevTickets.length;
      const hoursStats = calcHoursStats(closedPeriodTickets);

      // KPI utama After Sales: kecepatan membalas permintaan "Minta Dijawab Staf" (semua tiket, bukan hanya yang ditutup).
      const resp = summarizeResponses(collectResponses(storeFilteredTickets, { email: s.email, month: selectedMonth }));
      const respPrev = summarizeResponses(isAllTime ? [] : collectResponses(storeFilteredTickets, { email: s.email, month: prevMonthKey }));

      return {
        resp,
        respPrev,
        respShare: 0,
        respGrowthPct: 0,
        email: s.email,
        name: (s.fullName || s.firstName || s.email.split('@')[0]).trim(),
        storeId: s.storeId || '',
        totalClosed: mine.length,
        closedPeriod,
        closedPrev,
        avgHours: hoursStats.avgHours,
        handlingHoursSum: hoursStats.sumHours,
        handlingHoursCount: hoursStats.count,
        closedShare: 0,
        closedGrowthPct: 0,
      };
    });

    const teamTotalClosedPeriod = summaries.reduce((sum, s) => sum + s.closedPeriod, 0);
    const teamPoints = summaries.reduce((sum, s) => sum + s.resp.points, 0);

    summaries.forEach(s => {
      s.respShare = teamPoints > 0 ? Math.round((s.resp.points / teamPoints) * 100) : 0;
      s.respGrowthPct = s.respPrev.points > 0
        ? Math.round(((s.resp.points - s.respPrev.points) / s.respPrev.points) * 100)
        : s.resp.points > 0 ? 100 : 0;
      s.closedShare = teamTotalClosedPeriod > 0 ? Math.round((s.closedPeriod / teamTotalClosedPeriod) * 100) : 0;
      if (s.closedPrev > 0) {
        s.closedGrowthPct = Math.round(((s.closedPeriod - s.closedPrev) / s.closedPrev) * 100);
      } else if (s.closedPeriod > 0) {
        s.closedGrowthPct = 100;
      } else {
        s.closedGrowthPct = 0;
      }
    });

    return summaries.sort((a, b) => b.resp.points - a.resp.points || (b.resp.score ?? 0) - (a.resp.score ?? 0) || b.closedPeriod - a.closedPeriod);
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
      current: s.resp.points,
      prev: s.respPrev.points,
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

    const handlingSum = csSummaries.reduce((sum, s) => sum + (s.handlingHoursSum || 0), 0);
    const handlingCnt = csSummaries.reduce((sum, s) => sum + (s.handlingHoursCount || 0), 0);
    const teamAvgHours = handlingCnt > 0 ? handlingSum / handlingCnt : null;

    const teamResp = summarizeResponses(
      csSummaries.flatMap(s => collectResponses(storeFilteredTickets, { email: s.email, month: selectedMonth }))
    );

    return {
      teamResp,
      pendingStaff: summarizePendingChats(storeFilteredTickets),
      totalStaff,
      totalClosed,
      totalClosedPeriod,
      totalClosedPrev,
      closedGrowth,
      teamAvgHours,
    };
  }, [roleTab, techSummaries, csSummaries, storeFilteredTickets, selectedMonth]);

  const podium = activeList.slice(0, 3);
  const medalColors = ['bg-amber-400 text-amber-950', 'bg-gray-300 text-gray-800', 'bg-orange-300 text-orange-900'];

  // Drill-in ke dashboard individu staff yang dipilih
  if (selectedStaff) {
    return (
      <div className="h-full flex flex-col overflow-hidden">
        <div className="px-8 pt-6 shrink-0">
          <button
            onClick={() => setSelectedStaff(null)}
            className="flex items-center gap-1.5 text-xs font-bold text-gray-500 hover:text-black transition"
          >
            <ChevronLeft size={14}/> Kembali ke Team Performance
          </button>
        </div>
        {selectedStaff.role === 'TECH' ? (
          <TechDashboard
            agent={agent}
            activeBrandFilter={activeBrandFilter}
            setActiveTab={() => {}}
            setSelectedChatTicketId={() => {}}
            targetAgent={selectedStaff}
            initialMonth={selectedMonth === 'ALL' ? '' : selectedMonth}
          />
        ) : (
          <CSDashboard
            agent={agent}
            activeBrandFilter={activeBrandFilter}
            setActiveTab={() => {}}
            setSelectedChatTicketId={() => {}}
            targetAgent={selectedStaff}
            initialMonth={selectedMonth === 'ALL' ? '' : selectedMonth}
          />
        )}
      </div>
    );
  }

  return (
    <div className="h-full flex flex-col bg-[#FAFAFA] overflow-y-auto custom-scrollbar">
      <div className="px-4 md:px-8 pt-6 md:pt-8 max-w-[1360px] w-full mx-auto shrink-0">
        <PageHeader icon={Gauge} title="Team Performance" description="Performa dan perbandingan staf Teknisi & After Sales per bulan, lengkap dengan persentase." />
      </div>

      <div className="px-4 md:px-8 pb-8 max-w-[1360px] w-full mx-auto space-y-6">
        {/* TOP CONTROLS: ROLE TABS + MONTH SELECTOR + STORE FILTER */}
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-black/10 pt-2">
          {/* Underline Role Switcher */}
          <div className="flex items-center gap-6 -mb-px">
            <button
              onClick={() => setRoleTab('TECH')}
              className={`flex items-center gap-2 pb-3 text-xs font-semibold border-b-2 transition ${roleTab === 'TECH' ? 'border-black text-black' : 'border-transparent text-black/45 hover:text-black'}`}
            >
              <Wrench size={14} /> Teknisi
            </button>
            <button
              onClick={() => setRoleTab('AFTER_SALES')}
              className={`flex items-center gap-2 pb-3 text-xs font-semibold border-b-2 transition ${roleTab === 'AFTER_SALES' ? 'border-black text-black' : 'border-transparent text-black/45 hover:text-black'}`}
            >
              <Headset size={14} /> After Sales
            </button>
          </div>

          {/* Month Picker & Compare Mode & Store Filter */}
          <div className="flex flex-wrap items-center gap-2 pb-2.5">
            {/* Month Picker */}
            <div className="flex items-center bg-white rounded-lg border border-black/15 p-0.5 h-9">
              <button aria-label="Bulan Sebelumnya"
                onClick={() => {
                  if (selectedMonth === 'ALL') setSelectedMonth(currentMonthKey);
                  else setSelectedMonth(getPrevMonth(selectedMonth));
                }}
                title="Bulan Sebelumnya"
                className="p-1.5 text-black/45 hover:text-black hover:bg-neutral-100 rounded transition"
              >
                <ChevronLeft size={14} />
              </button>

              <input
                type="month"
                value={selectedMonth === 'ALL' ? '' : selectedMonth}
                onChange={(e) => {
                  if (e.target.value) setSelectedMonth(e.target.value);
                }}
                className="bg-transparent text-xs font-semibold text-black px-2 py-1 outline-none cursor-pointer tabular-nums"
              />

              <button aria-label="Bulan Berikutnya"
                onClick={() => {
                  if (selectedMonth === 'ALL') setSelectedMonth(currentMonthKey);
                  else setSelectedMonth(getNextMonth(selectedMonth));
                }}
                title="Bulan Berikutnya"
                className="p-1.5 text-black/45 hover:text-black hover:bg-neutral-100 rounded transition"
              >
                <ChevronRight size={14} />
              </button>
            </div>

            {/* Quick buttons */}
            <button
              onClick={() => setSelectedMonth(currentMonthKey)}
              className={`h-9 px-3 rounded-lg text-xs font-semibold border transition ${selectedMonth === currentMonthKey ? 'bg-black border-black text-white' : 'bg-white border-black/15 text-black/65 hover:border-black hover:text-black'}`}
            >
              Bulan Ini
            </button>

            <button
              onClick={() => setSelectedMonth('ALL')}
              className={`h-9 px-3 rounded-lg text-xs font-semibold border transition ${selectedMonth === 'ALL' ? 'bg-black border-black text-white' : 'bg-white border-black/15 text-black/65 hover:border-black hover:text-black'}`}
            >
              Semua Waktu
            </button>

            {/* Bandingkan Bulan Toggle */}
            {selectedMonth !== 'ALL' && (
              <button
                onClick={() => setCompareMode(!compareMode)}
                className={`h-9 flex items-center gap-1.5 px-3 rounded-lg text-xs font-semibold border transition ${compareMode ? 'bg-black border-black text-white' : 'bg-white border-black/15 text-black/60 hover:border-black hover:text-black'}`}
                title="Bandingkan performa dengan bulan sebelumnya"
              >
                <ArrowUpDown size={13} />
                <span>vs {formatMonthLabel(prevMonthKey)}</span>
              </button>
            )}

            {/* Store filter */}
            <div className="h-9 flex items-center gap-2 bg-white px-3 rounded-lg border border-black/15">
              <Store size={13} className="text-black/45" />
              <select
                value={storeFilter}
                onChange={(e) => setStoreFilter(e.target.value)}
                className="bg-transparent text-xs font-semibold text-black outline-none cursor-pointer"
              >
                <option value="All">Semua Cabang</option>
                {stores.map(st => <option key={st.id} value={st.id}>{st.name || st.id}</option>)}
              </select>
            </div>

            {/* Refresh */}
            <button
              onClick={() => fetchTickets()}
              disabled={ticketsLoading}
              title={ticketsUpdatedAt ? `Update terakhir: ${ticketsUpdatedAt.toLocaleTimeString('id-ID')}` : 'Refresh data'}
              className="h-9 flex items-center gap-1.5 bg-white px-3 rounded-lg border border-black/15 text-xs font-semibold text-black/75 hover:border-black hover:text-black transition disabled:opacity-50"
            >
              <RefreshCw size={13} className={ticketsLoading ? 'animate-spin' : ''} />
              {ticketsLoading ? 'Memuat...' : 'Refresh'}
            </button>
          </div>
        </div>

        {/* Status Indicator */}
        <div className="flex items-center justify-between text-[11px] font-medium text-black/50 -mt-3">
          <span>
            Periode aktif: <strong className="text-black font-semibold">{formatMonthLabel(selectedMonth)}</strong>
            {compareMode && selectedMonth !== 'ALL' && (
              <span className="ml-2 text-black/70">(vs {formatMonthLabel(prevMonthKey)})</span>
            )}
          </span>
          {ticketsUpdatedAt && (
            <span className="font-mono text-[10px]">Data tiket per: {ticketsUpdatedAt.toLocaleTimeString('id-ID')}</span>
          )}
        </div>

        {/* STAT CARDS HAIRLINE STRIP */}
        <div className={`grid grid-cols-2 lg:grid-cols-4 xl:grid-cols-5 bg-white border border-black/10 rounded-xl overflow-hidden divide-y md:divide-y-0 md:divide-x divide-black/10`}>
          {roleTab === 'TECH' ? (
            <>
              <StatCard
                label="Total Teknisi"
                value={teamStats.totalStaff}
                icon={Users}
                subtext="Staff teknisi cabang"
              />
              <StatCard
                label={`Skor Tim (${selectedMonth === 'ALL' ? 'Total' : formatMonthLabel(selectedMonth)})`}
                value={`${teamStats.totalScorePeriod} Poin`}
                icon={Star}
                badge={
                  compareMode && selectedMonth !== 'ALL' ? (
                    <span className={`text-[10px] font-mono font-semibold flex items-center gap-0.5 ${teamStats.scoreGrowth >= 0 ? 'text-emerald-700' : 'text-rose-600'}`}>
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
                badge={
                  compareMode && selectedMonth !== 'ALL' ? (
                    <span className={`text-[10px] font-mono font-semibold flex items-center gap-0.5 ${teamStats.completedGrowth >= 0 ? 'text-emerald-700' : 'text-rose-600'}`}>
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
                subtext="Tiket aktif teknisi"
              />
              <StatCard
                label="SLA Breach (Aktif)"
                value={teamStats.totalSlaBreached}
                icon={AlertTriangle}
                valueClass={(teamStats.totalSlaBreached ?? 0) > 0 ? 'text-rose-600' : 'text-black'}
                badge={
                  (teamStats.totalSlaBreached ?? 0) > 0 ? (
                    <span className="text-[10px] font-mono font-semibold bg-rose-50 border border-rose-200 text-rose-700 px-1.5 py-0.5 rounded-sm">
                      {teamStats.slaBreachRate}% aktif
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
                subtext="Staff front desk"
              />
              <StatCard
                label="Rata-rata Respons"
                value={formatMinutes(teamStats.teamResp?.avgMinutes ?? null)}
                icon={Clock}
                subtext={`${teamStats.teamResp?.count ?? 0} permintaan staf dijawab`}
              />
              <StatCard
                label={`Tepat ≤${SLA_RESPONSE_MINUTES} Menit`}
                value={teamStats.teamResp?.onTimePct != null ? `${teamStats.teamResp.onTimePct}%` : '—'}
                icon={Zap}
                subtext={`${teamStats.teamResp?.onTime ?? 0} dari ${teamStats.teamResp?.count ?? 0} balasan`}
              />
              <StatCard
                label="Menunggu Dibalas"
                value={teamStats.pendingStaff?.waiting ?? 0}
                icon={AlertTriangle}
                valueClass={(teamStats.pendingStaff?.overdue ?? 0) > 0 ? 'text-rose-600' : 'text-black'}
                subtext={`${teamStats.pendingStaff?.overdue ?? 0} sudah lewat ${SLA_RESPONSE_MINUTES} menit`}
              />
              <StatCard
                label={`Ditutup (${selectedMonth === 'ALL' ? 'Total' : formatMonthLabel(selectedMonth)})`}
                value={`${teamStats.totalClosedPeriod} Tiket`}
                icon={CheckCircle}
                subtext="Info tambahan, tidak masuk skor"
              />
            </>
          )}
        </div>

        {/* PODIUM TOP 3 DENGAN PERSENTASE KONTRIBUSI */}
        {podium.length > 0 && (
          <div className="grid grid-cols-1 sm:grid-cols-3 bg-white border border-black/10 rounded-xl overflow-hidden divide-y sm:divide-y-0 sm:divide-x divide-black/10">
            {podium.map((s: any, idx: number) => (
              <button
                key={s.email}
                onClick={() => setSelectedStaff({ email: s.email, name: s.name, role: roleTab, storeId: s.storeId })}
                className="text-left p-5 hover:bg-neutral-50/80 transition flex flex-col justify-between gap-4"
              >
                <div className="flex items-center justify-between w-full">
                  <div className={`w-7 h-7 rounded-sm flex items-center justify-center font-mono font-bold text-xs shrink-0 ${idx === 0 ? 'bg-black text-white' : 'bg-neutral-100 text-black/70 border border-black/10'}`}>
                    {idx === 0 ? <Trophy size={13} /> : <Medal size={13} />}
                  </div>
                  <span className="font-mono text-xs font-semibold text-black/35">#{String(idx + 1).padStart(2, '0')}</span>
                </div>
                <div className="flex items-center gap-3">
                  <div className={`w-10 h-10 rounded-full flex items-center justify-center font-semibold text-xs shrink-0 ${idx === 0 ? 'bg-black text-white' : 'bg-neutral-100 text-black'}`}>
                    {initials(s.name)}
                  </div>
                  <div className="min-w-0">
                    <p className="font-semibold text-black text-sm truncate">{s.name}</p>
                    <p className="text-[11px] text-black/50 tabular-nums">
                      Kontribusi: <strong className="font-semibold text-black">{roleTab === 'TECH' ? `${s.scoreShare}%` : `${s.respShare}%`}</strong>
                    </p>
                  </div>
                </div>
                {roleTab === 'TECH' ? (
                  <div className="flex items-center justify-between pt-3 border-t border-black/5 w-full">
                    <span className="text-[11px] font-medium text-black/50">
                      Skor {selectedMonth === 'ALL' ? 'Total' : 'Periode'}
                    </span>
                    <div className="text-right">
                      <span className="text-lg font-bold text-black tabular-nums block">{s.scorePeriod}</span>
                      {compareMode && selectedMonth !== 'ALL' && (
                        <span className={`text-[10px] font-mono font-semibold flex items-center justify-end gap-0.5 ${s.scoreGrowthPct >= 0 ? 'text-emerald-700' : 'text-rose-600'}`}>
                          {s.scoreGrowthPct >= 0 ? <TrendingUp size={9} /> : <TrendingDown size={9} />}
                          {s.scoreGrowthPct >= 0 ? `+${s.scoreGrowthPct}%` : `${s.scoreGrowthPct}%`} MoM
                        </span>
                      )}
                    </div>
                  </div>
                ) : (
                  <div className="flex items-center justify-between pt-3 border-t border-black/5 w-full">
                    <span className="text-[11px] font-medium text-black/50">
                      Poin Respons · skor {s.resp?.score ?? '—'}
                    </span>
                    <div className="text-right">
                      <span className="text-lg font-bold text-black tabular-nums block">{s.resp.points}</span>
                      {compareMode && selectedMonth !== 'ALL' && (
                        <span className={`text-[10px] font-mono font-semibold flex items-center justify-end gap-0.5 ${s.respGrowthPct >= 0 ? 'text-emerald-700' : 'text-rose-600'}`}>
                          {s.respGrowthPct >= 0 ? <TrendingUp size={9} /> : <TrendingDown size={9} />}
                          {s.respGrowthPct >= 0 ? `+${s.respGrowthPct}%` : `${s.respGrowthPct}%`} MoM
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
        <div className="bg-white rounded-xl border border-black/10 p-6">
          <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-black">
                Perbandingan {roleTab === 'TECH' ? 'Skor Kinerja Teknisi' : 'Poin Respons After Sales'}
              </p>
              <p className="text-xs text-black/50 mt-0.5">
                {roleTab === 'TECH'
                  ? `Skor berbobot kategori kesulitan repair (Void/Part Disc. dikecualikan). ${compareMode && selectedMonth !== 'ALL' ? 'Menampilkan ' + formatMonthLabel(selectedMonth) + ' vs ' + formatMonthLabel(prevMonthKey) : ''}`
                  : `Poin dari tiap balasan "Minta Dijawab Staf": ${RESPONSE_SCORE_RULE}. ${compareMode && selectedMonth !== 'ALL' ? 'Menampilkan ' + formatMonthLabel(selectedMonth) + ' vs ' + formatMonthLabel(prevMonthKey) : ''}`
                }
              </p>
            </div>
            {selectedMonth !== 'ALL' && (
              <div className="flex items-center gap-4 text-xs font-medium text-black/70">
                <div className="flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-xs bg-black" />
                  <span>{formatMonthLabel(selectedMonth)}</span>
                </div>
                {compareMode && (
                  <div className="flex items-center gap-1.5 text-black/50">
                    <span className="w-2.5 h-2.5 rounded-xs bg-neutral-400" />
                    <span>{formatMonthLabel(prevMonthKey)} (Bulan Lalu)</span>
                  </div>
                )}
              </div>
            )}
          </div>

          {chartData.length > 0 ? (
            <ResponsiveContainer width="100%" height={Math.max(140, chartData.length * 48)}>
              <BarChart data={chartData} layout="vertical" margin={{ left: 10, right: 30, top: 10, bottom: 10 }}>
                <XAxis type="number" allowDecimals={false} tick={{ fontSize: 11, fill: '#737373' }} axisLine={false} tickLine={false} />
                <YAxis type="category" dataKey="name" width={140} tick={{ fontSize: 11, fontWeight: 600, fill: '#111111' }} axisLine={false} tickLine={false} />
                <Tooltip
                  formatter={(value: any, name: any) => [
                    `${value} ${roleTab === 'TECH' ? 'Poin' : 'Poin Respons'}`,
                    name
                  ]}
                  contentStyle={{ background: '#fff', border: '1px solid #E5E5E7', borderRadius: 8, fontSize: 11, fontWeight: 600, boxShadow: 'none' }}
                  cursor={{ fill: '#FAFAFA' }}
                />
                <Bar
                  dataKey="current"
                  name={selectedMonth === 'ALL' ? 'Semua Waktu' : formatMonthLabel(selectedMonth)}
                  fill="#111111"
                  radius={[0, 2, 2, 0]}
                />
                {compareMode && selectedMonth !== 'ALL' && (
                  <Bar
                    dataKey="prev"
                    name={formatMonthLabel(prevMonthKey)}
                    fill="#A3A3A3"
                    radius={[0, 2, 2, 0]}
                  />
                )}
              </BarChart>
            </ResponsiveContainer>
          ) : (
            <p className="text-center py-10 text-xs font-medium text-black/35">Belum ada staff di role ini</p>
          )}
        </div>

        {/* STAFF LIST TABLE DENGAN PERSENTASE */}
        <div className="bg-white rounded-xl border border-black/10 overflow-x-auto">
          <table className="w-full min-w-[640px] text-left text-xs">
            <thead>
              <tr className="text-[10px] uppercase tracking-[0.12em] text-black/45 font-semibold border-b border-black/10 bg-neutral-50">
                <th className="px-5 py-3">Nama</th>
                {roleTab === 'TECH' ? (
                  <>
                    <th className="px-5 py-3"><Star size={11} className="inline mr-1" />Skor Periode</th>
                    <th className="px-5 py-3"><Zap size={11} className="inline mr-1" />Wkt Selesai</th>
                    <th className="px-5 py-3"><CheckCircle size={11} className="inline mr-1" />Selesai (Rate)</th>
                    <th className="px-5 py-3"><Percent size={11} className="inline mr-1" />Share Beban</th>
                    <th className="px-5 py-3"><Clock size={11} className="inline mr-1" />Aktif</th>
                    <th className="px-5 py-3"><AlertTriangle size={11} className="inline mr-1" />SLA Breach</th>
                    <th className="px-5 py-3"><Ban size={11} className="inline mr-1" />Void/Disc.</th>
                  </>
                ) : (
                  <>
                    <th className="px-5 py-3"><Star size={11} className="inline mr-1" />Poin Respons</th>
                    <th className="px-5 py-3">Skor (0–100)</th>
                    <th className="px-5 py-3"><CheckCircle size={11} className="inline mr-1" />Dijawab</th>
                    <th className="px-5 py-3"><Clock size={11} className="inline mr-1" />Rata-rata / Median</th>
                    <th className="px-5 py-3"><Zap size={11} className="inline mr-1" />Tepat ≤10 mnt</th>
                    <th className="px-5 py-3">Tiket Ditutup</th>
                  </>
                )}
                <th className="px-5 py-3 text-right">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-black/5">
              {activeList.map((s: any) => (
                <tr key={s.email} className="hover:bg-neutral-50/80 transition-colors">
                  <td className="px-5 py-3.5">
                    <div className="flex items-center gap-3">
                      <div className="w-8 h-8 rounded-full bg-neutral-100 text-black flex items-center justify-center font-semibold text-[10px] shrink-0">
                        {initials(s.name)}
                      </div>
                      <div>
                        <span className="font-semibold text-black block text-xs">{s.name}</span>
                        {s.isSupervisor && (
                          <span
                            className="text-[10px] font-mono text-black/60 bg-neutral-100 px-1.5 py-0.5 rounded-sm inline-block mt-0.5"
                            title="Poin supervisor diredistribusi secara adil ke teknisi reguler sesuai beban periode"
                          >
                            Supervisor{s.ownScorePeriodRaw > 0 ? ` · ${s.ownScorePeriodRaw} pts diredistribusi` : ''}
                          </span>
                        )}
                      </div>
                    </div>
                  </td>
                  {roleTab === 'TECH' ? (
                    <>
                      <td className="px-5 py-3.5 tabular-nums">
                        <div className="flex items-center gap-2">
                          <span className="font-bold text-black text-sm">{s.scorePeriod}</span>
                          {compareMode && selectedMonth !== 'ALL' && (
                            <span className={`text-[10px] font-mono font-semibold px-1 py-0.5 rounded-sm flex items-center gap-0.5 ${s.scoreGrowthPct >= 0 ? 'text-emerald-700 bg-emerald-50' : 'text-rose-700 bg-rose-50'}`}>
                              {s.scoreGrowthPct >= 0 ? <TrendingUp size={10} /> : <TrendingDown size={10} />}
                              {s.scoreGrowthPct >= 0 ? `+${s.scoreGrowthPct}%` : `${s.scoreGrowthPct}%`}
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="px-5 py-3.5 text-black/65 tabular-nums">{s.avgCompletionHoursPeriod != null ? `${s.avgCompletionHoursPeriod.toFixed(1)} jam` : '—'}</td>
                      <td className="px-5 py-3.5 tabular-nums">
                        <span className="font-semibold text-black">{s.completedPeriod}</span>
                        <span className="text-black/45 ml-1">({s.completionRate}%)</span>
                      </td>
                      <td className="px-5 py-3.5 tabular-nums">
                        <div className="flex items-center gap-2">
                          <div className="w-16 bg-neutral-100 rounded-full h-1.5 overflow-hidden">
                            <div className="bg-black h-1.5 rounded-full" style={{ width: `${Math.min(100, s.scoreShare)}%` }} />
                          </div>
                          <span className="text-xs font-medium text-black/70">{s.scoreShare}%</span>
                        </div>
                      </td>
                      <td className="px-5 py-3.5 text-black/65 tabular-nums">
                        {s.active}
                        {s.staleActive > 0 && (
                          <span className="ml-1.5 text-[10px] font-mono font-semibold text-amber-800 bg-amber-50 border border-amber-200 px-1.5 py-0.5 rounded-sm">
                            {s.staleActive} &gt;3 hr
                          </span>
                        )}
                      </td>
                      <td className="px-5 py-3.5 tabular-nums">
                        {s.slaBreached > 0 ? (
                          <span className="inline-flex items-center gap-1 text-[10px] font-mono font-semibold text-rose-700 bg-rose-50 border border-rose-200 px-2 py-0.5 rounded-sm">
                            <AlertTriangle size={11} /> {s.slaBreached}
                          </span>
                        ) : <span className="text-black/25">—</span>}
                      </td>
                      <td className="px-5 py-3.5 text-black/50 tabular-nums">{s.voidPeriod} <span className="text-[10px] text-black/35">({s.voidOrDiscontinued})</span></td>
                    </>
                  ) : (
                    <>
                      <td className="px-5 py-3.5 tabular-nums"><span className="font-bold text-black text-sm">{s.resp.points}</span></td>
                      <td className="px-5 py-3.5 text-black/65 tabular-nums">{s.resp.score ?? '—'}</td>
                      <td className="px-5 py-3.5 text-black/65 tabular-nums">{s.resp.count}</td>
                      <td className="px-5 py-3.5 text-black/65 tabular-nums">{formatMinutes(s.resp.avgMinutes)} / {formatMinutes(s.resp.medianMinutes)}</td>
                      <td className="px-5 py-3.5 text-black/65 tabular-nums">{s.resp.onTimePct != null ? `${s.resp.onTimePct}%` : '—'}</td>
                      <td className="px-5 py-3.5 text-black/65 tabular-nums">{s.closedPeriod}</td>
                    </>
                  )}
                  <td className="px-5 py-3.5 text-right">
                    <button
                      onClick={() => setSelectedStaff({ email: s.email, name: s.name, role: roleTab, storeId: s.storeId })}
                      className="text-xs font-semibold text-black hover:underline underline-offset-4 transition"
                    >
                      Lihat Dashboard →
                    </button>
                  </td>
                </tr>
              ))}
              {activeList.length === 0 && (
                <tr><td colSpan={roleTab === 'TECH' ? 9 : 8} className="text-center py-10 text-xs font-medium text-black/35">Belum ada staff di role ini</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
