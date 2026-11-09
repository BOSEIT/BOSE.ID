"use client";

import { useState, useEffect, useMemo } from 'react';
import { db } from "@/lib/firebase";
import { collection, query, getDocs } from 'firebase/firestore';
import { 
  Ticket, 
  Wrench, 
  CheckCircle2, 
  UserCheck, 
  User, 
  Download, 
  CalendarDays, 
  Activity, 
  MapPin, 
  Tag, 
  Clock, 
  DollarSign, 
  RefreshCw, 
  Truck, 
  AlertTriangle, 
  MessageCircle,
  TrendingUp,
  TrendingDown,
  ChevronLeft,
  ChevronRight,
  Percent,
  Layers,
  ArrowUpRight,
  Check
} from 'lucide-react';
import toast from 'react-hot-toast';
import * as XLSX from 'xlsx';
import { exportUnifiedTicketsExcel } from '@/lib/ticketExportHelper';
import { billedRepairAmount, invoiceDateOf, invoiceMonthKey, isCancelledTicket } from '@/lib/serviceBilling';
import { isSLABreached, getTicketAgeDays } from '@/lib/slaCheck';
import { outstandingCancelFee } from '@/lib/ticketCancel';

interface TicketDashboardProps {
  agent: any;
  activeBrandFilter: string;
  setActiveTab: (tab: string) => void;
  setSelectedChatTicketId: (id: string) => void;
}

export default function TicketDashboard({ agent, activeBrandFilter, setActiveTab, setSelectedChatTicketId }: TicketDashboardProps) {
  const [tickets, setTickets] = useState<any[]>([]);
  const now = new Date();
  const currentMonthStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  const [selectedMonth, setSelectedMonth] = useState<string>(currentMonthStr);
  const [isLoading, setIsLoading] = useState(false);
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);

  const fetchTickets = async () => {
    if (!agent) return;
    setIsLoading(true);
    try {
      const q = query(collection(db, "tickets"));
      const snapshot = await getDocs(q);
      let fetchedTickets = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() as any }));
      fetchedTickets.sort((a, b) => (b.updatedAt?.toMillis() || 0) - (a.updatedAt?.toMillis() || 0));
      setTickets(fetchedTickets.filter((t: any) => !t.mergedIntoTicketId));
      setLastUpdated(new Date());
    } catch (err: any) {
      console.warn("Dashboard fetch error:", err.message);
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    fetchTickets();
  }, [agent]);

  // Helper tanggal & bulan
  const getTicketMonth = (t: any): string | null => {
    const d = t.createdAt?.toDate ? t.createdAt.toDate() : t.createdAt ? new Date(t.createdAt) : null;
    if (!d || isNaN(d.getTime())) return null;
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  };

  const formatMonthLabel = (monthKey: string) => {
    if (!monthKey) return 'Semua Waktu';
    const [year, month] = monthKey.split('-').map(Number);
    return new Date(year, month - 1, 1).toLocaleDateString('id-ID', { month: 'long', year: 'numeric' });
  };

  const getPrevMonthKey = (monthKey: string): string => {
    if (!monthKey) return '';
    const [year, month] = monthKey.split('-').map(Number);
    const prevDate = new Date(year, month - 2, 1);
    return `${prevDate.getFullYear()}-${String(prevDate.getMonth() + 1).padStart(2, '0')}`;
  };

  const getNextMonthKey = (monthKey: string): string => {
    if (!monthKey) return '';
    const [year, month] = monthKey.split('-').map(Number);
    const nextDate = new Date(year, month, 1);
    return `${nextDate.getFullYear()}-${String(nextDate.getMonth() + 1).padStart(2, '0')}`;
  };

  // Filter dasar berdasarkan brand
  const brandFilteredTickets = useMemo(() => {
    return tickets.filter(t => activeBrandFilter === 'All' || t.brand === activeBrandFilter);
  }, [tickets, activeBrandFilter]);

  // Filter periode bulan yang dipilih (jika kosong = semua waktu)
  const filteredTickets = useMemo(() => {
    if (!selectedMonth) return brandFilteredTickets;
    return brandFilteredTickets.filter(t => getTicketMonth(t) === selectedMonth);
  }, [brandFilteredTickets, selectedMonth]);

  // Tiket bulan sebelumnya untuk pembanding MoM
  const prevMonthKey = useMemo(() => getPrevMonthKey(selectedMonth), [selectedMonth]);
  const prevMonthTickets = useMemo(() => {
    if (!prevMonthKey) return [];
    return brandFilteredTickets.filter(t => getTicketMonth(t) === prevMonthKey);
  }, [brandFilteredTickets, prevMonthKey]);

  // --- STATISTIK & PERSENTASE ---
  const totalTickets = filteredTickets.length;
  const prevTotalTickets = prevMonthTickets.length;
  const ticketGrowthPct = prevTotalTickets > 0 ? ((totalTickets - prevTotalTickets) / prevTotalTickets) * 100 : null;

  const unassigned = filteredTickets.filter(t => !t.agentEmail && !['Completed', 'Closed', 'Cancelled'].includes(t.status)).length;
  const unassignedRate = totalTickets > 0 ? (unassigned / totalTickets) * 100 : 0;

  const activeTotal = filteredTickets.filter(t => !['Completed', 'Closed', 'Cancelled'].includes(t.status)).length;
  const myActive = filteredTickets.filter(t => t.agentEmail === agent?.email && !['Completed', 'Closed', 'Cancelled'].includes(t.status)).length;
  const myActiveShare = activeTotal > 0 ? (myActive / activeTotal) * 100 : 0;

  const completed = filteredTickets.filter(t => ['Completed', 'Closed', 'Ready to Pickup', 'Ready to Ship', 'Shipped to Store', 'Arrived at Store', 'Shipped to Customer'].includes(t.status)).length;
  const completionRate = totalTickets > 0 ? (completed / totalTickets) * 100 : 0;

  // Tiket belum selesai (pending / pengerjaan aktif) & persentasenya
  const uncompleted = totalTickets - completed;
  const uncompletedRate = totalTickets > 0 ? (uncompleted / totalTickets) * 100 : 0;

  // Penilaian Rata-rata Efektivitas Penyelesaian (Grade A - D)
  const getPerformanceEvaluation = (rate: number) => {
    if (rate >= 85) {
      return {
        grade: 'A',
        label: 'Sangat Baik (A)',
        color: 'emerald',
        badgeClass: 'bg-emerald-100 text-emerald-800 border-emerald-300',
        textClass: 'text-emerald-700',
        description: 'Performa sangat optimal, laju penyelesaian melampaui target operasional.'
      };
    } else if (rate >= 70) {
      return {
        grade: 'B',
        label: 'Baik (B)',
        color: 'blue',
        badgeClass: 'bg-blue-100 text-blue-800 border-blue-300',
        textClass: 'text-blue-700',
        description: 'Kinerja operasional solid dan memenuhi standar penanganan servis.'
      };
    } else if (rate >= 50) {
      return {
        grade: 'C',
        label: 'Cukup (C)',
        color: 'amber',
        badgeClass: 'bg-amber-100 text-amber-800 border-amber-300',
        textClass: 'text-amber-700',
        description: 'Perlu akselerasi pengerjaan unit dan tindak lanjut persetujuan biaya.'
      };
    } else {
      return {
        grade: 'D',
        label: 'Perlu Perhatian (D)',
        color: 'rose',
        badgeClass: 'bg-rose-100 text-rose-800 border-rose-300',
        textClass: 'text-rose-700',
        description: 'Beban tiket aktif tinggi, butuh evaluasi antrean dan ketersediaan part.'
      };
    }
  };

  const performanceEval = getPerformanceEvaluation(completionRate);

  // Breakdown status pengerjaan untuk progress bar detail
  const statusStats = useMemo(() => {
    const sDone = filteredTickets.filter(t => !t.isCancelled && ['Completed', 'Closed', 'Ready to Pickup', 'Ready to Ship', 'Shipped to Store', 'Arrived at Store', 'Shipped to Customer'].includes(t.status)).length;
    const sWorkshop = filteredTickets.filter(t => ['In Queue', 'On Check', 'Waiting Sparepart', 'Approved - Ready to Repair', 'In Repair'].includes(t.status)).length;
    const sPricing = filteredTickets.filter(t => ['Waiting Pricing', 'Waiting Approval', 'Waiting Cancel'].includes(t.status) || ['Needs Pricing', 'Awaiting Approval', 'Offer Rejected'].includes(t.costStatus)).length;
    const sCancelled = filteredTickets.filter(t => t.isCancelled || ['Cancelled', 'Cancel Perbaikan', 'Cancelled - Pending Payment'].includes(t.status)).length;
    const sConsult = filteredTickets.filter(t => ['Consultation', 'Awaiting Device', 'In Transit to Center'].includes(t.status)).length;

    return {
      done: { count: sDone, pct: totalTickets > 0 ? (sDone / totalTickets) * 100 : 0 },
      workshop: { count: sWorkshop, pct: totalTickets > 0 ? (sWorkshop / totalTickets) * 100 : 0 },
      pricing: { count: sPricing, pct: totalTickets > 0 ? (sPricing / totalTickets) * 100 : 0 },
      cancelled: { count: sCancelled, pct: totalTickets > 0 ? (sCancelled / totalTickets) * 100 : 0 },
      consult: { count: sConsult, pct: totalTickets > 0 ? (sConsult / totalTickets) * 100 : 0 },
    };
  }, [filteredTickets, totalTickets]);

  const todayStr = new Date().toISOString().slice(0, 10);
  const scheduledShipments = filteredTickets
    .filter(t => t.scheduledShipDate && t.status === 'Ready to Pickup')
    .sort((a, b) => a.scheduledShipDate.localeCompare(b.scheduledShipDate));

  const unpaidCancelFees = filteredTickets
    .filter(t => t.status === 'Cancelled - Pending Payment' || (outstandingCancelFee(t) > 0 && !['Cancelled', 'Closed'].includes(t.status)))
    .map(t => ({ ...t, _ageDays: t.updatedAt?.toDate ? Math.floor((Date.now() - t.updatedAt.toDate().getTime()) / 86400000) : 0 }))
    .sort((a, b) => b._ageDays - a._ageDays);

  const rejectedOffers = filteredTickets
    .filter(t => t.costStatus === 'Offer Rejected' && t.status !== 'Cancel Perbaikan' && !['Closed', 'Cancelled', 'Cancelled - Pending Payment'].includes(t.status));

  const cancelPerbaikanTickets = filteredTickets.filter(t => t.status === 'Cancel Perbaikan');

  // Tiket Melewati Batas SLA (dipindahkan dari Dispatcher Center ke Master Dashboard)
  const breachedTickets = useMemo(() => {
    return brandFilteredTickets.filter(t => isSLABreached(t));
  }, [brandFilteredTickets]);

  const customerTickets = filteredTickets.filter(t => !t.ticketType || t.ticketType === 'CUSTOMER');
  const internalTickets = filteredTickets.filter(t => t.ticketType === 'INTERNAL_STOCK_REPAIR');
  const activeInternalTickets = internalTickets.filter(t => !['Completed', 'Closed', 'Cancelled'].includes(t.status));
  const customerPct = totalTickets > 0 ? (customerTickets.length / totalTickets) * 100 : 0;
  const internalPct = totalTickets > 0 ? (internalTickets.length / totalTickets) * 100 : 0;

  // --- KEUANGAN & PENDAPATAN ---
  // Revenue dikelompokkan per bulan SELESAI / BATAL (sama dengan bulan di invoice & export
  // XERO), bukan bulan tiket masuk. Dulu: (1) pakai bulan masuk, (2) tiket yang udah lanjut
  // ke Ready to Pickup/Ship/Shipped hilang dari revenue sampai Closed, (3) tiket batal
  // ikut kehitung biaya perbaikannya + cancel fee sekaligus, (4) penawaran yang belum di-ACC
  // / ditolak ikut kehitung.
  const NOT_BILLED_COST_STATUSES = ['Awaiting Approval', 'Offer Rejected', 'Needs Pricing', 'Rejected'];
  const revenueTicketsFor = (monthKey: string) =>
    brandFilteredTickets.filter(t => invoiceDateOf(t) && (!monthKey || invoiceMonthKey(t) === monthKey));
  const sumRepair = (list: any[]) => list
    .filter(t => !isCancelledTicket(t) && !NOT_BILLED_COST_STATUSES.includes(t.costStatus))
    .reduce((sum, t) => sum + billedRepairAmount(t), 0);
  const sumCancelFee = (list: any[]) => list
    .filter(t => isCancelledTicket(t))
    .reduce((sum, t) => sum + (Number(t.cancelFee) || 0), 0);

  const revenueTickets = revenueTicketsFor(selectedMonth);
  const closedTickets = revenueTickets.filter(t => !isCancelledTicket(t));
  const warrantyTickets = closedTickets.filter(t => t.isWarranty);
  const paidTickets = closedTickets.filter(t => !t.isWarranty);

  const totalRevenue = sumRepair(revenueTickets);
  const totalCancelFee = sumCancelFee(revenueTickets);
  const grandTotalRevenue = totalRevenue + totalCancelFee;

  // Pembanding revenue bulan sebelumnya
  const prevRevenueTickets = prevMonthKey ? revenueTicketsFor(prevMonthKey) : [];
  const prevRevenue = sumRepair(prevRevenueTickets) + sumCancelFee(prevRevenueTickets);
  const revenueGrowthPct = prevRevenue > 0 ? ((grandTotalRevenue - prevRevenue) / prevRevenue) * 100 : null;

  const confirmedPaymentTotal = revenueTickets
    .filter(t => t.paymentConfirmed)
    .reduce((sum, t) => sum + (Number(t.paymentConfirmedAmount) || 0), 0);
  const collectionRatePct = grandTotalRevenue > 0 ? (confirmedPaymentTotal / grandTotalRevenue) * 100 : 0;

  const warrantyPct = closedTickets.length > 0 ? (warrantyTickets.length / closedTickets.length) * 100 : 0;
  const paidPct = closedTickets.length > 0 ? (paidTickets.length / closedTickets.length) * 100 : 0;

  const getStatusBadge = (status: string) => {
    const s = (status || '').toLowerCase();
    if (s === 'cancel perbaikan') {
        return <span className="bg-red-100 text-red-800 px-3 py-1.5 rounded-lg text-[10px] font-black uppercase tracking-widest flex items-center gap-1.5 w-fit border border-red-300"><AlertTriangle size={12}/> Cancel Perbaikan</span>;
    }
    if (s.includes('open') || s.includes('pending') || s.includes('waiting') || s.includes('queue')) {
        return <span className="bg-orange-100 text-orange-700 px-3 py-1.5 rounded-lg text-[10px] font-black uppercase tracking-widest flex items-center gap-1.5 w-fit"><Clock size={12}/> {status}</span>;
    }
    if (s.includes('progress') || s.includes('repair') || s.includes('check')) {
        return <span className="bg-blue-100 text-blue-700 px-3 py-1.5 rounded-lg text-[10px] font-black uppercase tracking-widest flex items-center gap-1.5 w-fit "><Activity size={12}/> {status}</span>;
    }
    if (s.includes('close') || s.includes('ready') || s.includes('complet')) {
        return <span className="bg-emerald-100 text-emerald-700 px-3 py-1.5 rounded-lg text-[10px] font-black uppercase tracking-widest flex items-center gap-1.5 w-fit"><CheckCircle2 size={12}/> {status}</span>;
    }
    return <span className="bg-gray-100 text-gray-700 px-3 py-1.5 rounded-lg text-[10px] font-black uppercase tracking-widest w-fit">{status}</span>;
  };

  const StatCard = ({ title, count, subtitle, icon: Icon, colorClass, badge }: any) => (
    <div className="bg-white p-4 md:p-6 rounded-2xl shadow-sm border border-gray-100 flex max-md:flex-col items-start justify-between gap-4 max-md:gap-2.5 transition-all hover:shadow-md hover:-translate-y-0.5">
      <div className="flex items-start gap-4 min-w-0">
        <div className={`max-md:hidden p-3.5 rounded-xl shrink-0 ${colorClass}`}>
          <Icon size={22} />
        </div>
        <div className="min-w-0">
          <h3 className="text-[10px] font-extrabold text-gray-400 uppercase tracking-widest mb-1 truncate">{title}</h3>
          <p className="text-xl sm:text-3xl font-black text-black">{count}</p>
          {subtitle && <p className="text-[10px] font-bold text-gray-500 mt-1 max-md:line-clamp-2">{subtitle}</p>}
        </div>
      </div>
      {badge && (
        <div className="shrink-0">{badge}</div>
      )}
    </div>
  );

  return (
    <div className="p-3 md:p-8 space-y-3 md:space-y-6 h-full overflow-y-auto custom-scrollbar">
      {/* HEADER SECTION DENGAN KONTROL FILTER BULAN & AKSI */}
      <div className="flex flex-col lg:flex-row justify-between items-start lg:items-center gap-6 max-md:gap-3 bg-white p-6 max-md:p-4 rounded-2xl border border-gray-100 shadow-sm">
        <div>
          <div className="flex items-center gap-3">
            <div className="max-md:hidden w-10 h-10 rounded-xl bg-blue-50 text-blue-600 flex items-center justify-center shrink-0">
              <Activity size={22}/>
            </div>
            <div>
              <h2 className="text-lg md:text-2xl font-black text-black">
                Analytics Dashboard
              </h2>
              <p className="max-md:hidden text-xs font-bold text-gray-500 uppercase tracking-widest">
                Ringkasan &amp; Statistik Operasional Service Center
              </p>
            </div>
          </div>
          {lastUpdated && (
            <p className="text-[10px] font-bold text-gray-400 mt-2 max-md:mt-0.5">
              Update data terakhir: {lastUpdated.toLocaleTimeString('id-ID')}
            </p>
          )}
        </div>

        <div className="flex items-center gap-2 sm:gap-2.5 w-full lg:w-auto flex-wrap max-md:order-last">
          <button 
            onClick={fetchTickets} 
            disabled={isLoading} 
            title="Refresh data" 
            className="sm:w-auto max-md:flex-1 max-md:h-11 bg-gray-50 hover:bg-gray-100 border border-gray-200 text-gray-700 px-3.5 py-2.5 rounded-xl text-xs font-black flex items-center justify-center gap-2 transition-all active:scale-95 uppercase tracking-wider disabled:opacity-50 shrink-0 shadow-xs"
          >
            <RefreshCw size={14} className={isLoading ? 'animate-spin' : ''}/> {isLoading ? 'Memuat...' : 'Refresh'}
          </button>

          {/* Month Navigation Controls */}
          <div className="max-md:basis-full max-md:order-first max-md:h-11 max-md:justify-between sm:w-auto flex items-center gap-1 bg-gray-50 p-1 rounded-xl border border-gray-200">
            <button
              onClick={() => setSelectedMonth(getPrevMonthKey(selectedMonth || currentMonthStr))}
              title="Bulan Sebelumnya"
              className="p-1.5 hover:bg-white rounded-lg text-gray-500 hover:text-black transition"
            >
              <ChevronLeft size={16} />
            </button>
            <div className="flex items-center gap-1.5 px-2 min-w-0">
              <CalendarDays size={15} className="text-blue-600 shrink-0" />
              <input
                type="month"
                value={selectedMonth}
                onChange={(e) => setSelectedMonth(e.target.value)}
                className="bg-transparent text-xs max-md:!text-sm font-black text-gray-800 outline-none cursor-pointer min-w-0 w-full"
              />
            </div>
            <button
              onClick={() => setSelectedMonth(getNextMonthKey(selectedMonth || currentMonthStr))}
              title="Bulan Berikutnya"
              className="p-1.5 hover:bg-white rounded-lg text-gray-500 hover:text-black transition"
            >
              <ChevronRight size={16} />
            </button>
          </div>

          {selectedMonth ? (
            <button
              onClick={() => setSelectedMonth('')}
              className="max-md:flex-1 sm:w-auto px-3.5 py-2.5 max-md:h-11 bg-gray-100 hover:bg-gray-200 text-gray-700 rounded-xl text-xs font-bold transition whitespace-nowrap"
            >
              Semua Waktu
            </button>
          ) : (
            <button
              onClick={() => setSelectedMonth(currentMonthStr)}
              className="max-md:flex-1 sm:w-auto px-3.5 py-2.5 max-md:h-11 bg-blue-50 hover:bg-blue-100 text-blue-700 rounded-xl text-xs font-bold transition whitespace-nowrap"
            >
              Bulan Ini
            </button>
          )}
        </div>
      </div>

      {/* Periode Banner Indikator */}
      <div className="flex flex-wrap items-center justify-between gap-3 max-md:gap-2 bg-blue-50/70 border border-blue-100 px-5 max-md:px-4 py-3 rounded-xl text-xs">
        <div className="flex items-center gap-2">
          <span className="w-2 h-2 rounded-full bg-blue-600 shrink-0" />
          <p className="font-bold text-blue-900">
            Menampilkan Analitik: <b className="font-black text-blue-950 uppercase">{formatMonthLabel(selectedMonth)}</b>
            {selectedMonth && prevMonthKey && (
              <span className="text-blue-700 font-medium ml-1.5 hidden sm:inline">
                (Dibandingkan dengan {formatMonthLabel(prevMonthKey)})
              </span>
            )}
          </p>
        </div>
        <div className="flex items-center gap-3 text-[11px] font-black uppercase tracking-wider text-blue-800 flex-wrap">
          <span>{totalTickets} Tiket Terdata</span>
          <span>•</span>
          <span>{completionRate.toFixed(1)}% Tingkat Selesai</span>
          {breachedTickets.length > 0 && (
            <>
              <span>•</span>
              <span className="text-rose-600 bg-rose-50 border border-rose-200 px-2 py-0.5 rounded-full flex items-center gap-1">
                <AlertTriangle size={11} /> {breachedTickets.length} Melewati Batas SLA
              </span>
            </>
          )}
        </div>
      </div>

      {/* STAT CARDS DENGAN PERSENTASE & PENILAIAN RATA-RATA */}
      <div className="grid grid-cols-2 xl:grid-cols-4 gap-3 md:gap-4">
        {/* 1. Total Tiket */}
        <StatCard 
          title="Total Tiket" 
          count={totalTickets} 
          subtitle={selectedMonth ? `Masuk di ${formatMonthLabel(selectedMonth)} (100%)` : 'Total Keseluruhan (100%)'} 
          badge={
            selectedMonth && ticketGrowthPct != null ? (
              <span className={`inline-flex items-center gap-1 text-[10px] font-black px-2.5 py-1 rounded-full ${ticketGrowthPct >= 0 ? 'bg-emerald-50 text-emerald-700 border border-emerald-200' : 'bg-rose-50 text-rose-700 border border-rose-200'}`}>
                {ticketGrowthPct >= 0 ? <TrendingUp size={12}/> : <TrendingDown size={12}/>}
                {ticketGrowthPct >= 0 ? `+${ticketGrowthPct.toFixed(1)}%` : `${ticketGrowthPct.toFixed(1)}%`} MoM
              </span>
            ) : (
              <span className="text-[10px] font-black px-2.5 py-1 rounded-full bg-blue-50 text-blue-700 border border-blue-200">
                100% Terdata
              </span>
            )
          }
          icon={Ticket} 
          colorClass="bg-blue-50 text-blue-600 border border-blue-100" 
        />

        {/* 2. Tiket Sudah Selesai */}
        <StatCard 
          title="Sudah Selesai" 
          count={`${completed} Tiket`} 
          subtitle={`${completionRate.toFixed(1)}% dari total tiket masuk`} 
          badge={
            <span className="inline-flex items-center gap-1 text-[10px] font-black px-2.5 py-1 rounded-full bg-emerald-100 text-emerald-800 border border-emerald-200">
              <CheckCircle2 size={12}/> {completionRate.toFixed(1)}% Selesai
            </span>
          }
          icon={CheckCircle2} 
          colorClass="bg-emerald-50 text-emerald-600 border border-emerald-100" 
        />

        {/* 3. Tiket Belum Selesai */}
        <StatCard 
          title="Belum Selesai" 
          count={`${uncompleted} Tiket`} 
          subtitle={`${uncompletedRate.toFixed(1)}% dalam antrean & pengerjaan`} 
          badge={
            <span className={`inline-flex items-center gap-1 text-[10px] font-black px-2.5 py-1 rounded-full ${uncompleted > 0 ? 'bg-amber-100 text-amber-800 border border-amber-200' : 'bg-gray-100 text-gray-500'}`}>
              <Clock size={12}/> {uncompletedRate.toFixed(1)}% Pending
            </span>
          }
          icon={Clock} 
          colorClass="bg-amber-50 text-amber-600 border border-amber-100" 
        />

        {/* 4. Penilaian Rata-rata */}
        <StatCard 
          title="Penilaian Rata-rata" 
          count={performanceEval.label} 
          subtitle={`Skor: ${completionRate.toFixed(1)}/100 • Grade ${performanceEval.grade}`} 
          badge={
            <span className={`inline-flex items-center gap-1 text-[10px] font-black px-2.5 py-1 rounded-full border ${performanceEval.badgeClass}`}>
              <Activity size={12}/> Grade {performanceEval.grade}
            </span>
          }
          icon={Activity} 
          colorClass="bg-indigo-50 text-indigo-600 border border-indigo-100" 
        />
      </div>

      {/* [+] RINGKASAN PENILAIAN RATA-RATA & RASIO SUDAH VS BELUM SELESAI */}
      <div className="bg-gradient-to-r from-slate-900 via-indigo-950 to-slate-900 text-white p-6 max-md:p-4 rounded-2xl shadow-sm border border-slate-800">
        <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4 mb-4">
          <div>
            <div className="flex flex-wrap items-center gap-2 mb-1.5">
              <span className={`text-[10px] font-black uppercase tracking-wider px-2.5 py-0.5 rounded-md border ${performanceEval.badgeClass}`}>
                Penilaian Kinerja: {performanceEval.label}
              </span>
              <span className="text-xs text-indigo-200 font-bold bg-white/10 px-2.5 py-0.5 rounded-md border border-white/10">
                Skor Efektivitas: <strong className="text-white">{completionRate.toFixed(1)} / 100</strong>
              </span>
            </div>
            <h3 className="text-base font-black text-white">Rasio Evaluasi Tiket: Sudah Selesai vs Belum Selesai</h3>
            <p className="text-xs text-slate-300 mt-1">{performanceEval.description}</p>
          </div>
          <div className="flex items-center gap-4 shrink-0 bg-white/10 px-4 py-2.5 rounded-xl border border-white/10 backdrop-blur-sm">
            <div className="text-right">
              <span className="text-[10px] text-emerald-300 font-extrabold uppercase tracking-wider block">Sudah Selesai</span>
              <span className="text-base font-black text-emerald-400">{completed} ({completionRate.toFixed(1)}%)</span>
            </div>
            <div className="h-7 w-px bg-white/20" />
            <div>
              <span className="text-[10px] text-amber-300 font-extrabold uppercase tracking-wider block">Belum Selesai</span>
              <span className="text-base font-black text-amber-400">{uncompleted} ({uncompletedRate.toFixed(1)}%)</span>
            </div>
          </div>
        </div>

        {/* Visual Dual Progress Bar */}
        <div className="space-y-2">
          <div className="w-full h-3.5 bg-white/10 rounded-full overflow-hidden flex p-0.5 border border-white/10">
            <div
              style={{ width: `${completionRate}%` }}
              title={`Sudah Selesai: ${completionRate.toFixed(1)}%`}
              className="h-full bg-emerald-500 rounded-full transition-all"
            />
            <div
              style={{ width: `${uncompletedRate}%` }}
              title={`Belum Selesai: ${uncompletedRate.toFixed(1)}%`}
              className="h-full bg-amber-500 rounded-full transition-all ml-1"
            />
          </div>
          <div className="flex flex-wrap justify-between items-center text-[11px] font-bold text-slate-300 px-1 gap-2">
            <span className="flex items-center gap-1.5 text-emerald-400">
              <span className="w-2.5 h-2.5 rounded-full bg-emerald-500 shrink-0" />
              Sudah Selesai: <strong>{completionRate.toFixed(1)}%</strong> ({completed} dari {totalTickets} tiket)
            </span>
            <span className="flex items-center gap-1.5 text-amber-400">
              <span className="w-2.5 h-2.5 rounded-full bg-amber-500 shrink-0" />
              Belum Selesai: <strong>{uncompletedRate.toFixed(1)}%</strong> ({uncompleted} dari {totalTickets} tiket)
            </span>
          </div>
        </div>

        {/* Sub-status operasional antrean & tugas aktif */}
        <div className="mt-4 pt-3.5 border-t border-white/10 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
          <div className="flex items-center justify-between bg-white/5 px-3.5 py-2 rounded-xl border border-white/10">
            <span className="text-slate-300">Antrean Belum Ada Teknisi:</span>
            <span className={`font-black ${unassigned > 0 ? 'text-red-400' : 'text-slate-300'}`}>
              {unassigned} tiket ({unassignedRate.toFixed(1)}%)
            </span>
          </div>
          <div className="flex items-center justify-between bg-white/5 px-3.5 py-2 rounded-xl border border-white/10">
            <span className="text-slate-300">Beban Tiket Aktif Saya:</span>
            <span className="font-black text-orange-400">
              {myActive} tiket ({myActiveShare.toFixed(1)}% tim)
            </span>
          </div>
          <div className="flex items-center justify-between bg-white/5 px-3.5 py-2 rounded-xl border border-white/10">
            <span className="text-slate-300">Total Basis Tiket:</span>
            <span className="font-black text-indigo-300">
              {totalTickets} unit (100.0%)
            </span>
          </div>
        </div>
      </div>

      {/* [+] RINCIAN STATUS & DISTRIBUSI PERSENTASE */}
      <div className="bg-white border border-gray-100 rounded-2xl shadow-sm p-6">
        <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-2 mb-4">
          <div>
            <h3 className="text-sm font-black uppercase tracking-widest text-black flex items-center gap-2">
              <Layers size={16} className="text-violet-600" /> Distribusi Alur Status Tiket
            </h3>
            <p className="text-xs text-gray-400 font-medium">Persentase pengerjaan di setiap tahap operasional</p>
          </div>
          <span className="text-xs font-black text-violet-700 bg-violet-50 border border-violet-100 px-3 py-1 rounded-lg">
            Total {totalTickets} Tiket
          </span>
        </div>

        <div className="w-full h-3 bg-gray-100 rounded-full overflow-hidden flex mb-4">
          <div style={{ width: `${statusStats.done.pct}%` }} title={`Selesai: ${statusStats.done.pct.toFixed(1)}%`} className="h-full bg-emerald-500 transition-all" />
          <div style={{ width: `${statusStats.workshop.pct}%` }} title={`Teknisi: ${statusStats.workshop.pct.toFixed(1)}%`} className="h-full bg-sky-500 transition-all" />
          <div style={{ width: `${statusStats.pricing.pct}%` }} title={`Konfirmasi Biaya: ${statusStats.pricing.pct.toFixed(1)}%`} className="h-full bg-purple-500 transition-all" />
          <div style={{ width: `${statusStats.consult.pct}%` }} title={`Konsultasi & Transit: ${statusStats.consult.pct.toFixed(1)}%`} className="h-full bg-blue-400 transition-all" />
          <div style={{ width: `${statusStats.cancelled.pct}%` }} title={`Dibatalkan: ${statusStats.cancelled.pct.toFixed(1)}%`} className="h-full bg-red-400 transition-all" />
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3 pt-1">
          <div className="bg-emerald-50/70 border border-emerald-100 p-3 rounded-xl">
            <span className="text-[10px] font-black uppercase tracking-wider text-emerald-700 block">Selesai / Pickup</span>
            <div className="flex items-baseline gap-1.5 mt-1">
              <span className="text-lg font-black text-emerald-900">{statusStats.done.count}</span>
              <span className="text-xs font-bold text-emerald-600">({statusStats.done.pct.toFixed(1)}%)</span>
            </div>
          </div>
          <div className="bg-sky-50/70 border border-sky-100 p-3 rounded-xl">
            <span className="text-[10px] font-black uppercase tracking-wider text-sky-700 block">Pengerjaan Teknisi</span>
            <div className="flex items-baseline gap-1.5 mt-1">
              <span className="text-lg font-black text-sky-900">{statusStats.workshop.count}</span>
              <span className="text-xs font-bold text-sky-600">({statusStats.workshop.pct.toFixed(1)}%)</span>
            </div>
          </div>
          <div className="bg-purple-50/70 border border-purple-100 p-3 rounded-xl">
            <span className="text-[10px] font-black uppercase tracking-wider text-purple-700 block">Konfirmasi Biaya</span>
            <div className="flex items-baseline gap-1.5 mt-1">
              <span className="text-lg font-black text-purple-900">{statusStats.pricing.count}</span>
              <span className="text-xs font-bold text-purple-600">({statusStats.pricing.pct.toFixed(1)}%)</span>
            </div>
          </div>
          <div className="bg-blue-50/70 border border-blue-100 p-3 rounded-xl">
            <span className="text-[10px] font-black uppercase tracking-wider text-blue-700 block">Konsultasi / Transit</span>
            <div className="flex items-baseline gap-1.5 mt-1">
              <span className="text-lg font-black text-blue-900">{statusStats.consult.count}</span>
              <span className="text-xs font-bold text-blue-600">({statusStats.consult.pct.toFixed(1)}%)</span>
            </div>
          </div>
          <div className="bg-red-50/70 border border-red-100 p-3 rounded-xl">
            <span className="text-[10px] font-black uppercase tracking-wider text-red-700 block">Batal / Ditolak</span>
            <div className="flex items-baseline gap-1.5 mt-1">
              <span className="text-lg font-black text-red-900">{statusStats.cancelled.count}</span>
              <span className="text-xs font-bold text-red-600">({statusStats.cancelled.pct.toFixed(1)}%)</span>
            </div>
          </div>
        </div>
      </div>

      {/* [+] TIKET MELEWATI BATAS SLA — DIPINDAHKAN DARI DISPATCHER CENTER */}
      {breachedTickets.length > 0 && (
        <div className="bg-white border-2 border-rose-300 rounded-2xl shadow-sm overflow-hidden">
          <div className="p-4 sm:p-5 border-b border-rose-200 bg-rose-50 flex items-center justify-between flex-wrap gap-2">
            <div className="flex items-center gap-2.5">
              <AlertTriangle size={18} className="text-rose-600" />
              <div>
                <h3 className="font-black text-rose-800 text-sm uppercase tracking-widest flex items-center gap-2">
                  Tiket Melewati Batas SLA — Butuh Perhatian Segera
                  <span className="text-[10px] font-black bg-rose-600 text-white px-2 py-0.5 rounded-full">
                    {breachedTickets.length} Unit
                  </span>
                </h3>
                <p className="text-[11px] text-rose-700/80 font-medium mt-0.5">
                  Tiket aktif yang total umurnya &ge; 48 jam atau fase pengerjaan teknisi &ge; 24 jam belum selesai.
                </p>
              </div>
            </div>
            <button
              onClick={() => setActiveTab('kanban')}
              className="text-xs font-bold text-rose-700 hover:text-rose-900 bg-white border border-rose-200 px-3.5 py-2 rounded-xl hover:bg-rose-100 transition shadow-xs flex items-center gap-1.5"
            >
              <span>Buka di Dispatcher Center</span>
              <span>→</span>
            </button>
          </div>
          <div className="p-4 grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3">
            {breachedTickets.slice(0, 12).map(t => {
              const ageDays = getTicketAgeDays(t);
              return (
                <div
                  key={t.id}
                  className="p-4 rounded-xl border border-rose-200 bg-rose-50/50 hover:bg-rose-100/60 transition flex flex-col justify-between gap-3 shadow-2xs"
                >
                  <div>
                    <div className="flex items-center justify-between mb-1.5">
                      <span className="font-mono text-[10px] font-black text-rose-700 bg-white border border-rose-200 px-2 py-0.5 rounded">
                        #{t.id.slice(0, 10)}
                      </span>
                      <span className="text-[9px] font-black uppercase tracking-wider px-2 py-0.5 rounded bg-rose-600 text-white">
                        {ageDays > 0 ? `Umur: ${ageDays} Hari` : 'SLA Terlewat'}
                      </span>
                    </div>
                    <h4 className="font-bold text-xs text-gray-900 truncate">
                      {t.productName}
                    </h4>
                    <div className="text-[11px] text-gray-500 font-medium flex items-center gap-1.5 mt-0.5 flex-wrap">
                      <span>{t.userName || 'Walk-In'}</span>
                      <span>·</span>
                      <span className="text-gray-700 font-bold">📍 {t.location || t.originStore || 'Pusat'}</span>
                      {t.serialNumber && t.serialNumber !== '-' && (
                        <>
                          <span>·</span>
                          <span className="font-mono text-gray-400">SN: {t.serialNumber}</span>
                        </>
                      )}
                    </div>
                    <div className="mt-2 text-[10px] text-rose-800 font-semibold flex items-center gap-1 bg-white/80 border border-rose-100 rounded-lg px-2 py-1 flex-wrap">
                      <Clock size={11} className="text-rose-600" />
                      <span>Status: <strong className="font-black text-black">{t.status}</strong></span>
                      {t.agentEmail && (
                        <>
                          <span>·</span>
                          <span>Teknisi: <strong className="text-indigo-600">{t.agentName || t.agentEmail.split('@')[0]}</strong></span>
                        </>
                      )}
                    </div>
                  </div>

                  <div className="pt-2 border-t border-rose-200/60 flex items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedChatTicketId(t.id);
                        setActiveTab('admin_chat');
                      }}
                      className="flex-1 text-center py-1.5 bg-white hover:bg-gray-50 border border-rose-200 text-rose-700 rounded-lg text-[10px] font-black uppercase tracking-wider transition"
                    >
                      Buka Chat
                    </button>
                    <button
                      type="button"
                      onClick={() => setActiveTab('kanban')}
                      className="flex-1 text-center py-1.5 bg-rose-600 hover:bg-rose-700 text-white rounded-lg text-[10px] font-black uppercase tracking-wider transition shadow-xs"
                    >
                      Buka di Papan
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
          {breachedTickets.length > 12 && (
            <div className="p-3 bg-rose-50/50 border-t border-rose-200 text-center">
              <button
                type="button"
                onClick={() => setActiveTab('kanban')}
                className="text-xs font-bold text-rose-700 hover:underline"
              >
                + Lihat {breachedTickets.length - 12} tiket lainnya di Dispatcher Center →
              </button>
            </div>
          )}
        </div>
      )}

      {/* [+] Penawaran Ditolak — Butuh Negosiasi CS */}
      {rejectedOffers.length > 0 && (
        <div className="bg-white border-2 border-red-300 rounded-2xl shadow-sm overflow-hidden">
          <div className="p-5 border-b border-red-200 bg-red-50 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <AlertTriangle size={18} className="text-red-600" />
              <h3 className="font-black text-red-800 text-sm uppercase tracking-widest">Penawaran Ditolak — Butuh Negosiasi CS</h3>
              <span className="text-[10px] font-black bg-red-600 text-white px-2 py-0.5 rounded-full">{rejectedOffers.length}</span>
            </div>
            <span className="text-[10px] font-black uppercase tracking-widest text-red-700">Perlu Tindakan After Sales</span>
          </div>
          <div className="p-4 grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3">
            {rejectedOffers.map(t => (
              <button
                key={t.id}
                onClick={() => { setSelectedChatTicketId(t.id); setActiveTab('admin_chat'); }}
                className="text-left p-4 rounded-xl border border-red-200 bg-red-50/60 hover:bg-red-100/70 hover:border-red-400 transition hover:-translate-y-0.5"
              >
                <div className="flex items-center justify-between mb-1.5">
                  <span className="text-[10px] font-black uppercase tracking-widest bg-white text-red-700 px-2 py-0.5 rounded-md border border-red-200">#{t.id.slice(-6)}</span>
                  <span className="text-[9px] font-black uppercase tracking-widest text-red-600 bg-red-100 px-2 py-0.5 rounded border border-red-200">Ditolak Customer</span>
                </div>
                <p className="text-sm font-bold text-black truncate">{t.userName || t.userEmail || 'Pelanggan'}</p>
                <p className="text-xs text-red-700 font-bold mt-0.5">Penawaran: Rp {Number(t.totalCost || t.repairCost || t.cost || 0).toLocaleString('id-ID')}</p>
                {t.rejectionReason && (
                  <p className="text-[11px] text-gray-600 italic mt-1 line-clamp-1">Alasan: "{t.rejectionReason}"</p>
                )}
                <div className="mt-2.5 pt-2 border-t border-red-200 flex items-center justify-between text-[10px] font-black uppercase text-red-700">
                  <span className="flex items-center gap-1"><MessageCircle size={12}/> Klik untuk Negosiasi CS</span>
                  <span>→</span>
                </div>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* [+] Cancel Perbaikan — Sedang di Teknisi untuk Copot Part */}
      {cancelPerbaikanTickets.length > 0 && (
        <div className="bg-white border-2 border-amber-300 rounded-2xl shadow-sm overflow-hidden">
          <div className="p-5 border-b border-amber-200 bg-amber-50 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Wrench size={18} className="text-amber-600" />
              <h3 className="font-black text-amber-800 text-sm uppercase tracking-widest">Cancel Perbaikan — Unit di Teknisi (Copot Part)</h3>
              <span className="text-[10px] font-black bg-amber-600 text-white px-2 py-0.5 rounded-full">{cancelPerbaikanTickets.length}</span>
            </div>
            <span className="text-[10px] font-black uppercase tracking-widest text-amber-700">Menunggu Konfirmasi Teknisi</span>
          </div>
          <div className="p-4 grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3">
            {cancelPerbaikanTickets.map(t => (
              <button
                key={t.id}
                onClick={() => { setSelectedChatTicketId(t.id); setActiveTab('admin_chat'); }}
                className="text-left p-4 rounded-xl border border-amber-200 bg-amber-50/60 hover:bg-amber-100/70 hover:border-amber-400 transition hover:-translate-y-0.5"
              >
                <div className="flex items-center justify-between mb-1.5">
                  <span className="text-[10px] font-black uppercase tracking-widest bg-white text-amber-800 px-2 py-0.5 rounded-md border border-amber-200">#{t.id.slice(-6)}</span>
                  <span className="text-[9px] font-black uppercase tracking-widest text-amber-700 bg-amber-100 px-2 py-0.5 rounded border border-amber-300">Copot Sparepart</span>
                </div>
                <p className="text-sm font-bold text-black truncate">{t.userName || t.userEmail || 'Pelanggan'}</p>
                <p className="text-xs text-gray-600 font-medium mt-0.5">{t.productName || 'Perangkat'}</p>
                <p className="text-[10px] text-amber-800 font-bold mt-1">Teknisi: {t.agentName || (t.agentEmail ? t.agentEmail.split('@')[0] : 'Belum Ditugaskan')}</p>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* [+] Reminder Pengiriman Terjadwal ke Cabang */}
      {scheduledShipments.length > 0 && (
        <div className="bg-white border border-amber-200 rounded-2xl shadow-sm overflow-hidden">
          <div className="p-5 border-b border-amber-100 bg-amber-50 flex items-center gap-2">
            <Truck size={18} className="text-amber-600" />
            <h3 className="font-black text-amber-700 text-sm uppercase tracking-widest">Pengiriman Terjadwal ke Cabang</h3>
            <span className="text-[10px] font-black bg-amber-100 text-amber-700 px-2 py-0.5 rounded-full">{scheduledShipments.length}</span>
          </div>
          <div className="p-4 grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3">
            {scheduledShipments.map(t => {
              const isOverdue = t.scheduledShipDate < todayStr;
              const isToday = t.scheduledShipDate === todayStr;
              const dateLabel = new Date(t.scheduledShipDate).toLocaleDateString('id-ID', { day: '2-digit', month: 'short', year: 'numeric' });
              return (
                <button
                  key={t.id}
                  onClick={() => { setSelectedChatTicketId(t.id); setActiveTab('admin_chat'); }}
                  className={`text-left p-4 rounded-xl border transition hover:-translate-y-0.5 ${isOverdue ? 'bg-red-50 border-red-200 hover:border-red-400' : isToday ? 'bg-amber-50 border-amber-300 hover:border-amber-500' : 'bg-gray-50 border-gray-200 hover:border-gray-400'}`}
                >
                  <div className="flex items-center justify-between mb-1.5">
                    <span className="text-[10px] font-black uppercase tracking-widest bg-white px-2 py-0.5 rounded-md border border-gray-200">#{t.id.slice(-6)}</span>
                    <span className={`text-[9px] font-black uppercase tracking-widest ${isOverdue ? 'text-red-600' : isToday ? 'text-amber-600' : 'text-gray-500'}`}>
                      {isOverdue ? 'Terlewat' : isToday ? 'Hari Ini' : dateLabel}
                    </span>
                  </div>
                  <p className="text-sm font-bold text-black truncate">{t.userName || t.userEmail || 'Pelanggan'}</p>
                  <p className="text-xs text-gray-500 font-medium flex items-center gap-1 mt-0.5"><MapPin size={11}/> {t.scheduledShipStore}{isOverdue || isToday ? ` · ${dateLabel}` : ''}</p>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* [+] Cancel Fee Belum Dibayar — dulu nggak ada tempat mana pun yang nunjukin
          ini, tiket bisa nyangkut berminggu-minggu tanpa ada yang follow-up customer. */}
      {unpaidCancelFees.length > 0 && (
        <div className="bg-white border border-red-200 rounded-2xl shadow-sm overflow-hidden">
          <div className="p-5 border-b border-red-100 bg-red-50 flex items-center gap-2">
            <DollarSign size={18} className="text-red-600" />
            <h3 className="font-black text-red-700 text-sm uppercase tracking-widest">Cancel Fee Belum Dibayar</h3>
            <span className="text-[10px] font-black bg-red-100 text-red-700 px-2 py-0.5 rounded-full">{unpaidCancelFees.length}</span>
          </div>
          <div className="p-4 grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3">
            {unpaidCancelFees.map(t => (
              <button
                key={t.id}
                onClick={() => { setSelectedChatTicketId(t.id); setActiveTab('admin_chat'); }}
                className={`text-left p-4 rounded-xl border transition hover:-translate-y-0.5 ${t._ageDays >= 7 ? 'bg-red-50 border-red-200 hover:border-red-400' : 'bg-gray-50 border-gray-200 hover:border-gray-400'}`}
              >
                <div className="flex items-center justify-between mb-1.5">
                  <span className="text-[10px] font-black uppercase tracking-widest bg-white px-2 py-0.5 rounded-md border border-gray-200">#{t.id.slice(-6)}</span>
                  <span className={`text-[9px] font-black uppercase tracking-widest ${t._ageDays >= 7 ? 'text-red-600' : 'text-gray-500'}`}>{t._ageDays} hari</span>
                </div>
                <p className="text-sm font-bold text-black truncate">{t.userName || t.userEmail || 'Pelanggan'}</p>
                <p className="text-xs text-gray-500 font-medium mt-0.5">Cancel Fee: Rp {Number(t.cancelFee || 0).toLocaleString('id-ID')}</p>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Breakdown Kustomer vs Stok Internal */}
      <div className="bg-white border border-gray-100 rounded-2xl shadow-sm p-5 flex flex-col sm:flex-row items-start sm:items-center gap-4">
        <p className="text-[10px] font-black uppercase tracking-widest text-gray-400 shrink-0">Komposisi Tiket</p>
        <div className="flex-1 flex flex-wrap gap-3 items-center">
          <div className="flex items-center gap-2 bg-blue-50 border border-blue-100 px-4 py-2 rounded-xl">
            <span className="text-[10px] font-black uppercase tracking-widest text-blue-600">Tiket Kustomer</span>
            <span className="text-lg font-black text-blue-700">{customerTickets.length}</span>
            <span className="text-xs font-bold text-blue-600">({customerPct.toFixed(1)}%)</span>
          </div>
          <div className="flex items-center gap-2 bg-red-50 border border-red-100 px-4 py-2 rounded-xl">
            <span className="text-[10px] font-black uppercase tracking-widest text-red-600">Stok Internal</span>
            <span className="text-lg font-black text-red-700">{internalTickets.length}</span>
            <span className="text-xs font-bold text-red-600">({internalPct.toFixed(1)}%)</span>
            {activeInternalTickets.length > 0 && (
              <span className="text-[9px] font-black uppercase text-red-500 bg-red-100 border border-red-200 px-1.5 py-0.5 rounded-full">{activeInternalTickets.length} aktif</span>
            )}
          </div>
          <div className="flex-1 h-3 bg-gray-100 rounded-full overflow-hidden flex min-w-[100px]">
            <div style={{ width: `${totalTickets > 0 ? customerPct : 50}%` }} title={`Kustomer: ${customerPct.toFixed(1)}%`} className="h-full bg-blue-400 transition-all" />
            <div style={{ width: `${totalTickets > 0 ? internalPct : 50}%` }} title={`Internal: ${internalPct.toFixed(1)}%`} className="h-full bg-red-400 transition-all" />
          </div>
        </div>
      </div>

      {/* [+] FINANCE ANALYTICS SECTION */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 bg-white border border-gray-100 rounded-2xl shadow-sm p-6">
           <div className="flex justify-between items-center mb-6">
             <h3 className="text-sm font-black uppercase tracking-widest text-black flex items-center gap-2">
               <DollarSign size={18} className="text-emerald-500"/> Ringkasan Pendapatan &amp; Finansial
               <span className="text-[9px] font-bold text-gray-400 normal-case tracking-normal">(berdasarkan tgl selesai / batal)</span>
             </h3>
             {selectedMonth && revenueGrowthPct != null && (
               <span className={`inline-flex items-center gap-1 text-[10px] font-black px-2.5 py-1 rounded-full ${revenueGrowthPct >= 0 ? 'bg-emerald-50 text-emerald-700 border border-emerald-200' : 'bg-rose-50 text-rose-700 border border-rose-200'}`}>
                 {revenueGrowthPct >= 0 ? <TrendingUp size={12}/> : <TrendingDown size={12}/>}
                 {revenueGrowthPct >= 0 ? `+${revenueGrowthPct.toFixed(1)}%` : `${revenueGrowthPct.toFixed(1)}%`} MoM
               </span>
             )}
           </div>

           <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4 mb-6">
              <div className="p-4 bg-emerald-50 rounded-xl border border-emerald-100">
                 <p className="text-[10px] font-bold text-emerald-600 uppercase tracking-widest mb-1">Total Revenue (Berbayar)</p>
                 <p className="text-xl sm:text-2xl font-black text-emerald-700">Rp {grandTotalRevenue.toLocaleString('id-ID')}</p>
                 {revenueGrowthPct != null && (
                   <p className={`text-[10px] font-bold mt-1 ${revenueGrowthPct >= 0 ? 'text-emerald-600' : 'text-rose-600'}`}>
                     {revenueGrowthPct >= 0 ? `▲ +${revenueGrowthPct.toFixed(1)}%` : `▼ ${revenueGrowthPct.toFixed(1)}%`} vs bln lalu
                   </p>
                 )}
              </div>
              <div className="p-4 bg-teal-50 rounded-xl border border-teal-100" title="Nilai yang sudah beneran diterima kasir saat serah terima/pickup unit.">
                 <p className="text-[10px] font-bold text-teal-600 uppercase tracking-widest mb-1">Kas Diterima (Real)</p>
                 <p className="text-xl sm:text-2xl font-black text-teal-700">Rp {confirmedPaymentTotal.toLocaleString('id-ID')}</p>
                 <p className="text-[10px] font-bold text-teal-600 mt-1">
                   Realisasi: {collectionRatePct.toFixed(1)}% dari total
                 </p>
              </div>
              <div className="p-4 bg-red-50 rounded-xl border border-red-100">
                 <p className="text-[10px] font-bold text-red-600 uppercase tracking-widest mb-1">Pemasukan Cancel Fee</p>
                 <p className="text-xl sm:text-2xl font-black text-red-700">Rp {totalCancelFee.toLocaleString('id-ID')}</p>
                 <p className="text-[10px] font-bold text-red-500 mt-1">
                   {grandTotalRevenue > 0 ? `${((totalCancelFee / grandTotalRevenue) * 100).toFixed(1)}% dari revenue` : '0%'}
                 </p>
              </div>
              <div className="p-4 bg-amber-50 rounded-xl border border-amber-100">
                 <p className="text-[10px] font-bold text-amber-600 uppercase tracking-widest mb-1">Tiket Klaim Garansi</p>
                 <p className="text-xl sm:text-2xl font-black text-amber-700">{warrantyTickets.length} <span className="text-sm font-bold">Unit</span></p>
                 <p className="text-[10px] font-bold text-amber-600 mt-1">
                   Porsi: {warrantyPct.toFixed(1)}% pekerjaan selesai
                 </p>
              </div>
           </div>
           
           {/* Visual Ratio Bar */}
           <div className="mt-4">
              <div className="flex justify-between items-end mb-2">
                 <span className="text-[10px] font-bold text-gray-500 uppercase tracking-widest">Rasio Pekerjaan Selesai: Berbayar vs Garansi</span>
                 <span className="text-[10px] font-black text-gray-700 uppercase">
                   {paidPct.toFixed(1)}% Berbayar · {warrantyPct.toFixed(1)}% Garansi
                 </span>
              </div>
              <div className="w-full h-4 bg-gray-100 rounded-full overflow-hidden flex">
                 <div style={{ width: `${closedTickets.length > 0 ? paidPct : 50}%` }} title={`Berbayar: ${paidPct.toFixed(1)}%`} className="h-full bg-emerald-500 transition-all"></div>
                 <div style={{ width: `${closedTickets.length > 0 ? warrantyPct : 50}%` }} title={`Garansi: ${warrantyPct.toFixed(1)}%`} className="h-full bg-amber-400 transition-all"></div>
              </div>
              <div className="flex justify-between mt-2 text-[10px] font-bold uppercase tracking-widest">
                 <span className="text-emerald-600 flex items-center gap-1"><div className="w-2 h-2 rounded-full bg-emerald-500"></div> Berbayar: {paidTickets.length} unit ({paidPct.toFixed(1)}%)</span>
                 <span className="text-amber-600 flex items-center gap-1">Garansi: {warrantyTickets.length} unit ({warrantyPct.toFixed(1)}%) <div className="w-2 h-2 rounded-full bg-amber-400"></div></span>
              </div>
           </div>
        </div>

        <div className="bg-white border border-gray-100 rounded-2xl shadow-sm p-6 flex flex-col justify-center items-center text-center">
           <div className="w-16 h-16 bg-blue-50 text-blue-600 rounded-full flex items-center justify-center mb-4"><Activity size={32}/></div>
           <h4 className="text-sm font-black uppercase tracking-widest text-black mb-1">Performa Periode</h4>
           <p className="text-xs text-blue-600 font-black uppercase tracking-wider mb-2">
             {formatMonthLabel(selectedMonth)}
           </p>
           <div className="w-full bg-gray-50 p-3 rounded-xl mb-4 text-left text-xs space-y-1.5 border border-gray-100">
             <div className="flex justify-between text-gray-500 font-medium">
               <span>Total Tiket Terdata:</span>
               <b className="text-black font-black">{totalTickets}</b>
             </div>
             <div className="flex justify-between text-gray-500 font-medium">
               <span>Tingkat Selesai:</span>
               <b className="text-emerald-600 font-black">{completionRate.toFixed(1)}%</b>
             </div>
             <div className="flex justify-between text-gray-500 font-medium">
               <span>Realisasi Kas:</span>
               <b className="text-teal-600 font-black">{collectionRatePct.toFixed(1)}%</b>
             </div>
           </div>
        </div>
      </div>

      <div className="bg-white border border-gray-100 rounded-2xl overflow-hidden shadow-sm">
        <div className="p-6 border-b border-gray-50 flex justify-between items-center bg-gray-50/50">
            <h3 className="font-black text-black text-lg flex items-center gap-2"><Ticket size={18} className="text-blue-500"/> Tiket Terbaru</h3>
        </div>

        <div className="p-6 grid grid-cols-1 gap-4">
          {filteredTickets.length === 0 ? (
             <div className="text-center py-16 bg-gray-50 rounded-2xl border-2 border-dashed border-gray-200">
                <p className="text-gray-400 font-bold text-sm uppercase tracking-widest">Belum Ada Data</p>
             </div>
          ) : (
             filteredTickets.slice(0, 10).map(t => (
                <div key={t.id} className="bg-white border border-gray-100 rounded-xl p-5 flex flex-col md:flex-row md:items-center justify-between gap-5 hover:border-black transition-all group">
                    <div className="flex-1 flex flex-col gap-2">
                        <div className="flex flex-wrap items-center gap-3 mb-1">
                            <span className="text-[10px] font-black text-black uppercase tracking-widest bg-gray-100 px-2.5 py-1 rounded-md">#{t.id.slice(-6)}</span>
                            {t.ticketType === 'INTERNAL_STOCK_REPAIR' && (
                              <span className="text-[9px] font-black uppercase tracking-widest bg-red-100 text-red-700 border border-red-200 px-2 py-1 rounded-md">STOK INTERNAL</span>
                            )}
                            <span className="text-[10px] font-bold text-gray-400 flex items-center gap-1.5"><CalendarDays size={12}/> {t.updatedAt?.toDate ? t.updatedAt.toDate().toLocaleDateString('id-ID') : ''}</span>
                        </div>
                        <div className="flex items-center gap-2.5">
                            <div className="w-8 h-8 rounded-full bg-gray-100 text-gray-500 flex items-center justify-center shrink-0"><User size={14} /></div>
                            <h4 className="text-sm font-bold text-black truncate">{t.userName || t.userEmail || 'Pelanggan'}</h4>
                        </div>
                    </div>
                    <div className="flex-1 flex flex-col gap-2 border-t md:border-t-0 border-gray-100 pt-4 md:pt-0">
                        <p className="text-sm font-black text-black line-clamp-1">{t.productName}</p>
                        <div className="flex flex-wrap items-center gap-2">
                            {t.brand && <span className="text-[9px] font-bold text-gray-500 uppercase bg-gray-50 px-2 py-1 rounded border border-gray-200 flex items-center gap-1"><Tag size={10}/> {t.brand}</span>}
                            {t.location && <span className="text-[9px] font-bold text-blue-600 uppercase bg-blue-50 px-2 py-1 rounded border border-blue-100 flex items-center gap-1"><MapPin size={10}/> {t.location}</span>}
                        </div>
                    </div>
                    <div className="flex-1 flex justify-start md:justify-end border-t md:border-t-0 border-gray-100 pt-4 md:pt-0 mt-1 md:mt-0">
                        {getStatusBadge(t.status)}
                    </div>
                </div>
             ))
          )}
        </div>
      </div>
    </div>
  );
}