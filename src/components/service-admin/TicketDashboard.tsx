"use client";

import { useState, useEffect, useMemo } from 'react';
import { db } from "@/lib/firebase";
import { collection, query, getDocs } from 'firebase/firestore';
import { getAllTickets } from '@/lib/firestoreSaver';
import {
  Ticket,
  Wrench,
  CheckCircle2,
  CalendarDays,
  Activity,
  MapPin,
  Clock,
  DollarSign,
  RefreshCw,
  AlertTriangle,
  MessageCircle,
  TrendingUp,
  TrendingDown,
  ChevronLeft,
  ChevronRight,
  Layers,
  Ban,
  ShieldCheck,
  FileSpreadsheet,
  BarChart3,
  Store,
  Headphones,
  Wallet,
  FileBarChart2,
} from 'lucide-react';
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
} from 'recharts';
import TicketDrawer from './TicketDrawer';
import SummaryServiceView from './SummaryServiceView';
import ServicePaymentMonitor from './ServicePaymentMonitor';
import ServiceReportsHub from './ServiceReportsHub';
import {
  billedRepairAmount,
  createdMonthKey,
  invoiceDateOf,
  invoiceMonthKey,
  isCancelledTicket,
} from '@/lib/serviceBilling';
import { isSLABreached, getTicketAgeDays } from '@/lib/slaCheck';
import { outstandingCancelFee } from '@/lib/ticketCancel';
import { canOpenChatRoom } from '@/lib/serviceRoles';
import {
  FINISHED_STATUSES,
  NOT_BILLED_COST_STATUSES,
  WORKSHOP_STATUSES,
  getProgressDays,
  inferServiceCategory,
  isTicketDone,
  isTicketPendingPart,
  isTicketVoid,
  toDateObj,
  type ServiceCategory,
  type ServiceTicketRecord,
} from '@/lib/serviceSummaryMetrics';

interface DashboardAgent {
  uid?: string;
  email?: string;
  name?: string;
  role?: string;
  permissions?: Record<string, boolean>;
}

export type DashboardSubTab = 'overview' | 'summary_service' | 'payment_monitor' | 'reports';

interface TicketDashboardProps {
  agent: DashboardAgent | null;
  activeBrandFilter: string;
  setActiveTab: (tab: string) => void;
  setSelectedChatTicketId: (id: string) => void;
  brands?: Array<{ id: string; name: string }>;
  canAccessOverview?: boolean;
  canAccessPayment?: boolean;
  canAccessReports?: boolean;
  paidPendingHandoverCount?: number;
  initialSubTab?: DashboardSubTab;
}

const STATUS_BADGE_LABELS: Record<string, string> = {
  Consultation: 'Konsultasi',
  'Awaiting Device': 'Menunggu Unit',
  'In Transit to Center': 'Dikirim ke Pusat',
  'In Queue': 'Antre Teknisi',
  'On Check': 'Sedang Dicek',
  'Waiting Pricing': 'Menunggu Harga',
  'Waiting Sparepart': 'Tunggu Sparepart',
  'Waiting Approval': 'Tunggu ACC',
  'Approved - Ready to Repair': 'Siap Repair',
  'In Repair': 'Sedang Repair',
  'Cancel Perbaikan': 'Copot Part',
  'Waiting Cancel': 'Menunggu Batal',
  'Cancelled - Pending Payment': 'Batal - Tunggu Bayar',
  Completed: 'Selesai Service',
  Void: 'Void',
  'Ready to Pickup': 'Siap Diambil',
  'Ready to Ship': 'Siap Dikirim',
  'Shipped to Store': 'Dikirim ke Toko',
  'Arrived at Store': 'Tiba di Toko',
  'Shipped to Customer': 'Dikirim ke Pelanggan',
  Closed: 'Diarsipkan',
  Cancelled: 'Dibatalkan',
};

const STORE_LABEL_ALIASES: Record<string, string> = {
  pusat: 'PIK',
  pik: 'PIK',
  'bose-pik': 'PIK',
  'bose-the-hudson': 'HUDSON',
  hudson: 'HUDSON',
  'pascal-hyper-square': 'PASCAL',
  pascal: 'PASCAL',
  lodan: 'LODAN',
};

function normalizeStoreLabel(raw: unknown): string {
  const s = String(raw || '').trim();
  if (!s) return 'PIK';
  return STORE_LABEL_ALIASES[s.toLowerCase()] || s.toUpperCase();
}

type ActionQueueKey = 'sla' | 'waiting_part' | 'rejected' | 'cancel_repair' | 'cancel_fee' | 'scheduled';

export default function TicketDashboard({
  agent,
  activeBrandFilter,
  setActiveTab,
  setSelectedChatTicketId,
  brands = [],
  canAccessOverview = true,
  canAccessPayment = true,
  canAccessReports = true,
  paidPendingHandoverCount = 0,
  initialSubTab,
}: TicketDashboardProps) {
  const allowedSubTabs: DashboardSubTab[] = [
    ...(canAccessOverview ? (['overview', 'summary_service'] as DashboardSubTab[]) : []),
    ...(canAccessPayment ? (['payment_monitor'] as DashboardSubTab[]) : []),
    ...(canAccessReports ? (['reports'] as DashboardSubTab[]) : []),
  ];
  const defaultSubTab: DashboardSubTab =
    initialSubTab && allowedSubTabs.includes(initialSubTab)
      ? initialSubTab
      : allowedSubTabs[0] || 'overview';
  const [subTabOverride, setSubTabOverride] = useState<{ parent?: DashboardSubTab; value: DashboardSubTab }>({
    parent: initialSubTab,
    value: defaultSubTab,
  });
  const rawSubTab = subTabOverride.parent === initialSubTab ? subTabOverride.value : defaultSubTab;
  const subTab: DashboardSubTab = allowedSubTabs.includes(rawSubTab)
    ? rawSubTab
    : (allowedSubTabs[0] || 'overview');
  const setSubTab = (val: DashboardSubTab) => setSubTabOverride({ parent: initialSubTab, value: val });

  const [tickets, setTickets] = useState<ServiceTicketRecord[]>([]);
  const now = new Date();
  const currentMonthStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  const todayStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  const [selectedMonth, setSelectedMonth] = useState<string>(currentMonthStr);
  const [isLoading, setIsLoading] = useState(false);
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);
  const [activeQueueTab, setActiveQueueTab] = useState<ActionQueueKey | null>(null);
  const [showAllStores, setShowAllStores] = useState(false);
  const [detailTicket, setDetailTicket] = useState<ServiceTicketRecord | null>(null);

  const fetchTickets = async () => {
    if (!agent) return;
    setIsLoading(true);
    try {
      const all = await getAllTickets({ force: true }); // tombol Perbarui: selalu data terbaru
      const fetched: ServiceTicketRecord[] = all.docs.map(d => ({
        id: d.id,
        ...(d.data as Omit<ServiceTicketRecord, 'id'>),
      }));
      fetched.sort((a, b) => (toDateObj(b.updatedAt)?.getTime() || 0) - (toDateObj(a.updatedAt)?.getTime() || 0));
      setTickets(fetched.filter(t => !t.mergedIntoTicketId));
      setLastUpdated(new Date());
    } catch (err: unknown) {
      console.warn('Dashboard fetch error:', err instanceof Error ? err.message : err);
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    if (!agent) return;
    let cancelled = false;
    getAllTickets()
      .then(all => {
        if (cancelled) return;
        const fetched: ServiceTicketRecord[] = all.docs.map(d => ({
          id: d.id,
          ...(d.data as Omit<ServiceTicketRecord, 'id'>),
        }));
        fetched.sort((a, b) => (toDateObj(b.updatedAt)?.getTime() || 0) - (toDateObj(a.updatedAt)?.getTime() || 0));
        setTickets(fetched.filter(t => !t.mergedIntoTicketId));
        setLastUpdated(new Date(all.fetchedAt)); // jam data diambil, bukan jam layar dibuka
      })
      .catch(err => console.warn('Dashboard fetch error:', err instanceof Error ? err.message : err));
    return () => { cancelled = true; };
  }, [agent]);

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

  const brandFilteredTickets = useMemo(() => {
    return tickets.filter(t => activeBrandFilter === 'All' || t.brand === activeBrandFilter);
  }, [tickets, activeBrandFilter]);

  const filteredTickets = useMemo(() => {
    if (!selectedMonth) return brandFilteredTickets;
    return brandFilteredTickets.filter(t => createdMonthKey(t) === selectedMonth);
  }, [brandFilteredTickets, selectedMonth]);

  const prevMonthKey = useMemo(() => getPrevMonthKey(selectedMonth), [selectedMonth]);
  const prevMonthTickets = useMemo(() => {
    if (!prevMonthKey) return [];
    return brandFilteredTickets.filter(t => createdMonthKey(t) === prevMonthKey);
  }, [brandFilteredTickets, prevMonthKey]);

  // --- KPI 1: VOLUME INBOUND ---
  const totalTickets = filteredTickets.length;
  const prevTotalTickets = prevMonthTickets.length;
  const ticketGrowthPct = prevTotalTickets > 0 ? ((totalTickets - prevTotalTickets) / prevTotalTickets) * 100 : null;
  const customerCount = filteredTickets.filter(t => !t.ticketType || t.ticketType === 'CUSTOMER').length;
  const internalCount = filteredTickets.filter(t => t.ticketType === 'INTERNAL_STOCK_REPAIR').length;
  const repeatEntryCount = filteredTickets.filter(t => !!t.isRepeatEntry).length;

  // --- KPI 2: PENYELESAIAN & TURNAROUND ---
  const completedTickets = useMemo(
    () => filteredTickets.filter(t => isTicketDone(t)),
    [filteredTickets]
  );
  const cancelledCount = useMemo(
    () => filteredTickets.filter(t => isCancelledTicket(t)).length,
    [filteredTickets]
  );
  const completed = completedTickets.length;
  const completionRate = totalTickets > 0 ? (completed / totalTickets) * 100 : 0;

  const avgTurnaroundDays = useMemo(() => {
    const days = completedTickets.map(getProgressDays).filter((n): n is number => n !== null && n > 0);
    if (days.length === 0) return null;
    return days.reduce((s, d) => s + d, 0) / days.length;
  }, [completedTickets]);

  // --- KPI 3: BEBAN LIVE WORKSHOP (LINTAS BULAN) ---
  const liveActiveTickets = useMemo(
    () => brandFilteredTickets.filter(t => !isCancelledTicket(t) && !!t.status && !FINISHED_STATUSES.includes(t.status)),
    [brandFilteredTickets]
  );
  const unassignedWorkshop = useMemo(
    () => liveActiveTickets.filter(t => !t.agentEmail && !!t.status && WORKSHOP_STATUSES.includes(t.status)).length,
    [liveActiveTickets]
  );
  const waitingPartLive = useMemo(
    () => liveActiveTickets.filter(t => isTicketPendingPart(t)).length,
    [liveActiveTickets]
  );
  const myActiveLive = useMemo(
    () => liveActiveTickets.filter(t => t.agentEmail === agent?.email).length,
    [liveActiveTickets, agent?.email]
  );

  // --- KPI 4: FINANSIAL (BASIS TGL SELESAI / BATAL) ---
  const revenueTicketsFor = (monthKey: string) =>
    brandFilteredTickets.filter(t => invoiceDateOf(t) && (!monthKey || invoiceMonthKey(t) === monthKey));
  const sumRepair = (list: ServiceTicketRecord[]) =>
    list
      .filter(t => !isCancelledTicket(t) && (!t.costStatus || !NOT_BILLED_COST_STATUSES.includes(t.costStatus)))
      .reduce((sum, t) => sum + billedRepairAmount(t), 0);
  const sumCancelFee = (list: ServiceTicketRecord[]) =>
    list
      .filter(t => isCancelledTicket(t))
      .reduce((sum, t) => sum + (Number(t.cancelFee) || 0), 0);

  const revenueTickets = revenueTicketsFor(selectedMonth);
  const totalRevenue = sumRepair(revenueTickets);
  const totalCancelFee = sumCancelFee(revenueTickets);
  const grandTotalRevenue = totalRevenue + totalCancelFee;

  const prevRevenueTickets = prevMonthKey ? revenueTicketsFor(prevMonthKey) : [];
  const prevRevenue = sumRepair(prevRevenueTickets) + sumCancelFee(prevRevenueTickets);
  const revenueGrowthPct = prevRevenue > 0 ? ((grandTotalRevenue - prevRevenue) / prevRevenue) * 100 : null;

  const confirmedPaymentTotal = revenueTickets
    .filter(t => t.paymentConfirmed)
    .reduce((sum, t) => sum + (Number(t.paymentConfirmedAmount) || 0), 0);
  const unpaidAmount = Math.max(0, grandTotalRevenue - confirmedPaymentTotal);
  const collectionRatePct = grandTotalRevenue > 0 ? (confirmedPaymentTotal / grandTotalRevenue) * 100 : 0;

  // --- TREN GRAFIK (HARIAN JIKA PILIH BULAN, BULANAN JIKA SEMUA WAKTU) ---
  const trendData = useMemo(() => {
    if (selectedMonth) {
      const [y, m] = selectedMonth.split('-').map(Number);
      const daysInMonth = new Date(y, m, 0).getDate();
      const map = new Map<number, { masuk: number; selesai: number; batal: number }>();
      for (let d = 1; d <= daysInMonth; d++) {
        map.set(d, { masuk: 0, selesai: 0, batal: 0 });
      }
      brandFilteredTickets.forEach(t => {
        const cr = toDateObj(t.createdAt || t.updatedAt);
        if (cr && `${cr.getFullYear()}-${String(cr.getMonth() + 1).padStart(2, '0')}` === selectedMonth) {
          const row = map.get(cr.getDate());
          if (row) row.masuk++;
        }
        const inv = invoiceDateOf(t);
        if (inv && `${inv.getFullYear()}-${String(inv.getMonth() + 1).padStart(2, '0')}` === selectedMonth) {
          const row = map.get(inv.getDate());
          if (row) {
            if (isCancelledTicket(t)) row.batal++;
            else row.selesai++;
          }
        }
      });
      return Array.from(map.entries()).map(([day, vals]) => ({
        label: String(day),
        ...vals,
      }));
    }

    // Semua waktu: 12 bulan terakhir berdasarkan data atau kalender berjalan
    const months: string[] = [];
    const base = new Date();
    for (let i = 11; i >= 0; i--) {
      const d = new Date(base.getFullYear(), base.getMonth() - i, 1);
      months.push(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`);
    }
    return months.map(mk => {
      const [y, m] = mk.split('-').map(Number);
      const label = new Date(y, m - 1, 1).toLocaleDateString('id-ID', { month: 'short', year: '2-digit' });
      const masuk = brandFilteredTickets.filter(t => createdMonthKey(t) === mk).length;
      const selesai = brandFilteredTickets.filter(t => !isCancelledTicket(t) && invoiceMonthKey(t) === mk).length;
      const batal = brandFilteredTickets.filter(t => isCancelledTicket(t) && invoiceMonthKey(t) === mk).length;
      return { label, masuk, selesai, batal };
    });
  }, [brandFilteredTickets, selectedMonth]);

  // --- KOMPOSISI KATEGORI (CE / PRO / BRV) & OUTCOME ---
  const categoryBreakdown = useMemo(() => {
    const cats: ServiceCategory[] = ['CE', 'PRO', 'BRV'];
    return cats.map(cat => {
      const list = filteredTickets.filter(t => inferServiceCategory(t) === cat);
      const done = list.filter(isTicketDone).length;
      const warranty = list.filter(t => !!t.isWarranty).length;
      const voidCnt = list.filter(isTicketVoid).length;
      return {
        category: cat,
        total: list.length,
        sharePct: totalTickets > 0 ? (list.length / totalTickets) * 100 : 0,
        done,
        finishPct: list.length > 0 ? (done / list.length) * 100 : 0,
        warranty,
        voidCnt,
      };
    });
  }, [filteredTickets, totalTickets]);

  const outcomeComposition = useMemo(() => {
    const warranty = filteredTickets.filter(t => !!t.isWarranty);
    const replace = warranty.filter(t => !!t.isExchange).length;
    const serviceParts = Math.max(0, warranty.length - replace);
    const nonWarranty = filteredTickets.filter(t => !t.isWarranty);
    const voidCnt = nonWarranty.filter(isTicketVoid).length;
    const repairable = Math.max(0, nonWarranty.length - voidCnt);
    const local = filteredTickets.filter(t => t.unitOrigin !== 'LN').length;
    const overseas = filteredTickets.filter(t => t.unitOrigin === 'LN').length;
    return {
      warranty: warranty.length,
      replace,
      serviceParts,
      nonWarranty: nonWarranty.length,
      voidCnt,
      repairable,
      local,
      overseas,
    };
  }, [filteredTickets]);

  // --- PERFORMA PER CABANG / LOKASI ---
  const storeBreakdown = useMemo(() => {
    const map = new Map<
      string,
      { store: string; inbound: number; done: number; activeLive: number; days: number[]; revenue: number }
    >();
    const ensure = (store: string) => {
      let entry = map.get(store);
      if (!entry) {
        entry = { store, inbound: 0, done: 0, activeLive: 0, days: [], revenue: 0 };
        map.set(store, entry);
      }
      return entry;
    };

    filteredTickets.forEach(t => {
      const store = normalizeStoreLabel(t.location || t.originStore || t.createdByStoreId || t.storeId);
      const e = ensure(store);
      e.inbound++;
      if (isTicketDone(t)) {
        e.done++;
        const d = getProgressDays(t);
        if (d !== null && d > 0) e.days.push(d);
      }
    });

    liveActiveTickets.forEach(t => {
      const store = normalizeStoreLabel(t.location || t.originStore || t.createdByStoreId || t.storeId);
      ensure(store).activeLive++;
    });

    revenueTickets.forEach(t => {
      const store = normalizeStoreLabel(t.location || t.originStore || t.createdByStoreId || t.storeId);
      const rev = isCancelledTicket(t)
        ? Number(t.cancelFee) || 0
        : t.costStatus && NOT_BILLED_COST_STATUSES.includes(t.costStatus)
        ? 0
        : billedRepairAmount(t);
      ensure(store).revenue += rev;
    });

    return Array.from(map.values())
      .map(e => ({
        ...e,
        avgDays: e.days.length > 0 ? e.days.reduce((a, b) => a + b, 0) / e.days.length : null,
      }))
      .sort((a, b) => b.inbound - a.inbound || b.activeLive - a.activeLive);
  }, [filteredTickets, liveActiveTickets, revenueTickets]);

  // --- PIPELINE 5 TAHAP (SALING EKSKLUSIF) ---
  const statusStats = useMemo(() => {
    let sDone = 0;
    let sWorkshop = 0;
    let sPricing = 0;
    let sCancelled = 0;
    let sConsult = 0;

    filteredTickets.forEach(t => {
      const status = t.status || '';
      const costStatus = t.costStatus || '';
      if (isCancelledTicket(t)) sCancelled++;
      else if (['Waiting Pricing', 'Waiting Approval'].includes(status) || NOT_BILLED_COST_STATUSES.includes(costStatus)) sPricing++;
      else if (FINISHED_STATUSES.includes(status)) sDone++;
      else if (WORKSHOP_STATUSES.includes(status)) sWorkshop++;
      else sConsult++;
    });

    const pct = (n: number) => (totalTickets > 0 ? (n / totalTickets) * 100 : 0);
    return {
      done: { count: sDone, pct: pct(sDone) },
      workshop: { count: sWorkshop, pct: pct(sWorkshop) },
      pricing: { count: sPricing, pct: pct(sPricing) },
      consult: { count: sConsult, pct: pct(sConsult) },
      cancelled: { count: sCancelled, pct: pct(sCancelled) },
    };
  }, [filteredTickets, totalTickets]);

  // --- ACTION ALERTS (LIVE LINTAS BULAN, COMPACT) ---
  const breachedTickets = useMemo(
    () => brandFilteredTickets.filter(t => isSLABreached(t)).sort((a, b) => getTicketAgeDays(b) - getTicketAgeDays(a)),
    [brandFilteredTickets]
  );
  const rejectedOffers = useMemo(
    () =>
      brandFilteredTickets.filter(
        t => t.costStatus === 'Offer Rejected' && t.status !== 'Cancel Perbaikan' && !['Closed', 'Cancelled', 'Cancelled - Pending Payment'].includes(t.status || '')
      ),
    [brandFilteredTickets]
  );
  const cancelPerbaikanTickets = useMemo(
    () => brandFilteredTickets.filter(t => t.status === 'Cancel Perbaikan'),
    [brandFilteredTickets]
  );
  const refMs = lastUpdated ? lastUpdated.getTime() : 0;
  const unpaidCancelFees = useMemo(() => {
    return brandFilteredTickets
      .filter(t => t.status === 'Cancelled - Pending Payment' || (outstandingCancelFee(t) > 0 && !['Cancelled', 'Closed'].includes(t.status || '')))
      .map(t => {
        const upd = toDateObj(t.updatedAt);
        return {
          ...t,
          _ageDays: upd && refMs ? Math.max(0, Math.floor((refMs - upd.getTime()) / 86400000)) : 0,
        };
      })
      .sort((a, b) => b._ageDays - a._ageDays);
  }, [brandFilteredTickets, refMs]);

  const scheduledShipments = useMemo(
    () =>
      brandFilteredTickets
        .filter(t => t.scheduledShipDate && t.status === 'Ready to Pickup')
        .sort((a, b) => String(a.scheduledShipDate).localeCompare(String(b.scheduledShipDate))),
    [brandFilteredTickets]
  );

  const waitingPartQueueItems = useMemo(
    () =>
      liveActiveTickets
        .filter(t => isTicketPendingPart(t))
        .sort((a, b) => getTicketAgeDays(b) - getTicketAgeDays(a)),
    [liveActiveTickets]
  );

  const actionQueues: { key: ActionQueueKey; label: string; count: number; items: Array<ServiceTicketRecord & { _ageDays?: number }>; activePill: string }[] = [
    { key: 'sla', label: 'SLA Terlewat', count: breachedTickets.length, items: breachedTickets, activePill: 'bg-rose-600 text-white border-rose-600' },
    { key: 'waiting_part', label: 'Tunggu Part', count: waitingPartQueueItems.length, items: waitingPartQueueItems, activePill: 'bg-amber-600 text-white border-amber-600' },
    { key: 'rejected', label: 'Biaya Ditolak', count: rejectedOffers.length, items: rejectedOffers, activePill: 'bg-red-600 text-white border-red-600' },
    { key: 'cancel_repair', label: 'Copot Part', count: cancelPerbaikanTickets.length, items: cancelPerbaikanTickets, activePill: 'bg-amber-700 text-white border-amber-700' },
    { key: 'cancel_fee', label: 'Cancel Fee', count: unpaidCancelFees.length, items: unpaidCancelFees, activePill: 'bg-orange-600 text-white border-orange-600' },
    { key: 'scheduled', label: 'Kirim Terjadwal', count: scheduledShipments.length, items: scheduledShipments, activePill: 'bg-indigo-600 text-white border-indigo-600' },
  ];

  const totalActionAlerts = actionQueues.reduce((sum, q) => sum + q.count, 0);
  const currentQueue =
    actionQueues.find(q => q.key === activeQueueTab && q.count > 0) ||
    actionQueues.find(q => q.count > 0) ||
    actionQueues[0];

  // --- TOP PRODUK MASUK SERVICE ---
  const topProducts = useMemo(() => {
    const map = new Map<string, { name: string; category: ServiceCategory; count: number; warranty: number; voidCnt: number }>();
    filteredTickets.forEach(t => {
      const name = String(t.productName || 'Perangkat Lainnya').trim();
      const cat = inferServiceCategory(t);
      const existing = map.get(name) || { name, category: cat, count: 0, warranty: 0, voidCnt: 0 };
      existing.count++;
      if (t.isWarranty) existing.warranty++;
      if (isTicketVoid(t)) existing.voidCnt++;
      map.set(name, existing);
    });
    return Array.from(map.values())
      .sort((a, b) => b.count - a.count)
      .slice(0, 6);
  }, [filteredTickets]);

  const getStatusBadge = (t: ServiceTicketRecord) => {
    const status = t.status || '';
    const label = STATUS_BADGE_LABELS[status] || status || '-';
    if (isCancelledTicket(t)) {
      return <span className="bg-rose-50 text-rose-700 border border-rose-200 px-2 py-0.5 rounded-md text-[10px] font-bold inline-flex items-center gap-1 whitespace-nowrap"><Ban size={10} /> {label}</span>;
    }
    if (FINISHED_STATUSES.includes(status)) {
      return <span className="bg-emerald-50 text-emerald-700 border border-emerald-200 px-2 py-0.5 rounded-md text-[10px] font-bold inline-flex items-center gap-1 whitespace-nowrap"><CheckCircle2 size={10} /> {label}</span>;
    }
    if (['Waiting Pricing', 'Waiting Approval'].includes(status) || (t.costStatus && NOT_BILLED_COST_STATUSES.includes(t.costStatus))) {
      return <span className="bg-purple-50 text-purple-700 border border-purple-200 px-2 py-0.5 rounded-md text-[10px] font-bold inline-flex items-center gap-1 whitespace-nowrap"><Clock size={10} /> {label}</span>;
    }
    if (WORKSHOP_STATUSES.includes(status)) {
      return <span className="bg-sky-50 text-sky-700 border border-sky-200 px-2 py-0.5 rounded-md text-[10px] font-bold inline-flex items-center gap-1 whitespace-nowrap"><Wrench size={10} /> {label}</span>;
    }
    return <span className="bg-gray-100 text-gray-700 border border-gray-200 px-2 py-0.5 rounded-md text-[10px] font-bold whitespace-nowrap">{label}</span>;
  };

  const subtitleByTab: Record<DashboardSubTab, string> = {
    overview: `Ringkasan performa operasional, cabang, tren, dan finansial${lastUpdated ? ` · Diperbarui ${lastUpdated.toLocaleTimeString('id-ID')}` : ''}`,
    summary_service: 'Rekap bulanan CE, PRO, BRV & produktivitas teknisi selaras tab Summary Service Google Sheets',
    payment_monitor: 'Pantau kas masuk, tagihan belum lunas, transaksi DOKU, dan serah terima unit',
    reports: 'Pusat laporan & export Excel terpadu (Principal, XERO, Open/All Tiket, Tim, Sparepart)',
  };

  return (
    <div className="p-3 md:p-6 space-y-5 h-full overflow-y-auto custom-scrollbar bg-[#F8FAFC]">
      {/* HEADER + SUB-TAB SWITCHER */}
      <div className="bg-white p-4 md:p-5 rounded-2xl border border-gray-200/80 shadow-2xs space-y-4">
        <div className="flex flex-col lg:flex-row justify-between items-start lg:items-center gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="max-md:hidden w-10 h-10 rounded-xl bg-black text-white flex items-center justify-center shrink-0">
              <Activity size={20} />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-lg md:text-xl font-black text-black">Service Center Dashboard</h2>
                <span className="text-[11px] font-bold text-blue-700 bg-blue-50 border border-blue-100 px-2.5 py-0.5 rounded-full">
                  {activeBrandFilter === 'All' ? 'Semua Brand' : activeBrandFilter}
                  {subTab === 'overview' ? ` · ${formatMonthLabel(selectedMonth)}` : ''}
                </span>
              </div>
              <p className="text-xs text-gray-500 mt-0.5">{subtitleByTab[subTab]}</p>
            </div>
          </div>

          {/* KONTROL PERIODE (KHUSUS OVERVIEW) */}
          {subTab === 'overview' && (
            <div className="flex items-center gap-2 w-full lg:w-auto flex-wrap">
              <button
                onClick={fetchTickets}
                disabled={isLoading}
                title="Refresh data"
                className="sm:w-auto max-md:flex-1 h-9 bg-white hover:bg-gray-50 border border-gray-200 text-gray-700 px-3 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 transition disabled:opacity-50 shrink-0"
              >
                <RefreshCw size={13} className={isLoading ? 'animate-spin' : ''} /> {isLoading ? 'Memuat...' : 'Refresh'}
              </button>

              <div className="max-md:basis-full max-md:order-first h-9 max-md:justify-between sm:w-auto flex items-center gap-1 bg-gray-50 px-1 rounded-xl border border-gray-200">
                <button
                  aria-label="Bulan Sebelumnya"
                  onClick={() => setSelectedMonth(getPrevMonthKey(selectedMonth || currentMonthStr))}
                  title="Bulan Sebelumnya"
                  className="p-1.5 hover:bg-white rounded-lg text-gray-500 hover:text-black transition"
                >
                  <ChevronLeft size={15} />
                </button>
                <div className="flex items-center gap-1.5 px-2 min-w-0">
                  <CalendarDays size={13} className="text-blue-600 shrink-0" />
                  <input
                    type="month"
                    value={selectedMonth}
                    onChange={(e) => setSelectedMonth(e.target.value)}
                    className="bg-transparent text-xs font-bold text-gray-800 outline-none cursor-pointer min-w-0 w-full"
                  />
                </div>
                <button
                  aria-label="Bulan Berikutnya"
                  onClick={() => setSelectedMonth(getNextMonthKey(selectedMonth || currentMonthStr))}
                  title="Bulan Berikutnya"
                  className="p-1.5 hover:bg-white rounded-lg text-gray-500 hover:text-black transition"
                >
                  <ChevronRight size={15} />
                </button>
              </div>

              {selectedMonth ? (
                <button
                  onClick={() => setSelectedMonth('')}
                  className="max-md:flex-1 sm:w-auto h-9 px-3 bg-gray-100 hover:bg-gray-200 text-gray-700 rounded-xl text-xs font-bold transition whitespace-nowrap"
                >
                  Semua Waktu
                </button>
              ) : (
                <button
                  onClick={() => setSelectedMonth(currentMonthStr)}
                  className="max-md:flex-1 sm:w-auto h-9 px-3 bg-blue-50 hover:bg-blue-100 text-blue-700 rounded-xl text-xs font-bold transition whitespace-nowrap"
                >
                  Bulan Ini
                </button>
              )}
            </div>
          )}
        </div>

        {/* SUB-TAB NAVIGATION */}
        <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-gray-100">
          {canAccessOverview && (
            <button
              type="button"
              onClick={() => setSubTab('overview')}
              className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-bold transition ${
                subTab === 'overview'
                  ? 'bg-black text-white shadow-2xs'
                  : 'bg-gray-100 text-gray-600 hover:bg-gray-200 hover:text-black'
              }`}
            >
              <BarChart3 size={14} />
              Overview
            </button>
          )}

          {canAccessOverview && (
            <button
              type="button"
              onClick={() => setSubTab('summary_service')}
              className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-bold transition ${
                subTab === 'summary_service'
                  ? 'bg-emerald-600 text-white shadow-2xs'
                  : 'bg-gray-100 text-gray-600 hover:bg-gray-200 hover:text-black'
              }`}
            >
              <FileSpreadsheet size={14} />
              Summary Service
              <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded-md ${
                subTab === 'summary_service' ? 'bg-white/20 text-white' : 'bg-emerald-100 text-emerald-800'
              }`}>
                CE · PRO · BRV
              </span>
            </button>
          )}

          {canAccessPayment && (
            <button
              type="button"
              onClick={() => setSubTab('payment_monitor')}
              className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-bold transition ${
                subTab === 'payment_monitor'
                  ? 'bg-black text-white shadow-2xs'
                  : 'bg-gray-100 text-gray-600 hover:bg-gray-200 hover:text-black'
              }`}
            >
              <Wallet size={14} />
              Pembayaran
              {paidPendingHandoverCount > 0 && (
                <span className={`text-[10px] font-bold px-1.5 min-w-[18px] h-[18px] rounded-full inline-flex items-center justify-center ${
                  subTab === 'payment_monitor' ? 'bg-white text-black' : 'bg-rose-500 text-white'
                }`}>
                  {paidPendingHandoverCount > 99 ? '99+' : paidPendingHandoverCount}
                </span>
              )}
            </button>
          )}

          {canAccessReports && (
            <button
              type="button"
              onClick={() => setSubTab('reports')}
              className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-bold transition ${
                subTab === 'reports'
                  ? 'bg-indigo-600 text-white shadow-2xs'
                  : 'bg-gray-100 text-gray-600 hover:bg-gray-200 hover:text-black'
              }`}
            >
              <FileBarChart2 size={14} />
              Laporan &amp; Export
            </button>
          )}
        </div>
      </div>

      {/* KONTEN SUB-TAB SUMMARY SERVICE */}
      {subTab === 'summary_service' && (
        <SummaryServiceView
          tickets={tickets}
          activeBrandFilter={activeBrandFilter}
          onOpenTicket={ticket => setDetailTicket(ticket)}
        />
      )}

      {/* KONTEN SUB-TAB PEMBAYARAN */}
      {subTab === 'payment_monitor' && (
        <ServicePaymentMonitor
          agent={agent}
          activeBrandFilter={activeBrandFilter}
          setActiveTab={setActiveTab}
          setSelectedChatTicketId={setSelectedChatTicketId}
          embedded={true}
        />
      )}

      {/* KONTEN SUB-TAB LAPORAN */}
      {subTab === 'reports' && (
        <ServiceReportsHub activeBrandFilter={activeBrandFilter} brands={brands} embedded={true} />
      )}

      {/* KONTEN SUB-TAB OVERVIEW (ROMBAK TOTAL: BERBOBOT & TANPA OVERLAP) */}
      {subTab === 'overview' && (
        <>
          {/* BARIS 1: 4 KPI EKSEKUTIF (MASING-MASING PUNYA DOMAIN UNIK) */}
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3 md:gap-4">
            <div className="bg-white p-4 md:p-5 rounded-2xl border border-gray-200/80 shadow-2xs flex flex-col justify-between gap-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-bold text-gray-500 uppercase tracking-wider">Tiket Masuk (Inbound)</span>
                <span className="p-2 rounded-xl bg-blue-50 text-blue-600 shrink-0"><Ticket size={16} /></span>
              </div>
              <div className="flex items-baseline justify-between gap-2">
                <p className="text-2xl sm:text-3xl font-black text-black tabular-nums">{totalTickets}</p>
                {selectedMonth && ticketGrowthPct != null && (
                  <span className={`inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full shrink-0 ${ticketGrowthPct >= 0 ? 'bg-emerald-50 text-emerald-700 border border-emerald-200' : 'bg-rose-50 text-rose-700 border border-rose-200'}`}>
                    {ticketGrowthPct >= 0 ? <TrendingUp size={11} /> : <TrendingDown size={11} />}
                    {ticketGrowthPct >= 0 ? `+${ticketGrowthPct.toFixed(1)}%` : `${ticketGrowthPct.toFixed(1)}%`} MoM
                  </span>
                )}
              </div>
              <p className="text-xs text-gray-500 truncate">
                <b className="text-gray-800">{customerCount}</b> Customer · <b className="text-gray-800">{internalCount}</b> Internal · <b className="text-gray-800">{repeatEntryCount}</b> 2x Masuk
              </p>
            </div>

            <div className="bg-white p-4 md:p-5 rounded-2xl border border-gray-200/80 shadow-2xs flex flex-col justify-between gap-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-bold text-gray-500 uppercase tracking-wider">Penyelesaian &amp; SLA</span>
                <span className="p-2 rounded-xl bg-emerald-50 text-emerald-600 shrink-0"><CheckCircle2 size={16} /></span>
              </div>
              <div className="flex items-baseline justify-between gap-2">
                <p className="text-2xl sm:text-3xl font-black text-emerald-700 tabular-nums">{completionRate.toFixed(1)}%</p>
                <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 shrink-0">
                  {completed} selesai
                </span>
              </div>
              <p className="text-xs text-gray-500 truncate">
                Avg selesai: <b className="text-gray-800">{avgTurnaroundDays != null ? `${avgTurnaroundDays.toFixed(1)} hr` : '-'}</b> · Batal: <b className="text-rose-700">{cancelledCount}</b>
              </p>
            </div>

            <div className="bg-white p-4 md:p-5 rounded-2xl border border-gray-200/80 shadow-2xs flex flex-col justify-between gap-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-bold text-gray-500 uppercase tracking-wider">Beban Aktif (Live)</span>
                <span className="p-2 rounded-xl bg-amber-50 text-amber-600 shrink-0"><Clock size={16} /></span>
              </div>
              <div className="flex items-baseline justify-between gap-2">
                <p className="text-2xl sm:text-3xl font-black text-amber-700 tabular-nums">{liveActiveTickets.length}</p>
                <span className={`text-[11px] font-bold px-2 py-0.5 rounded-full border shrink-0 ${breachedTickets.length > 0 ? 'bg-rose-50 text-rose-700 border-rose-200' : 'bg-gray-50 text-gray-600 border-gray-200'}`}>
                  {breachedTickets.length} breach SLA
                </span>
              </div>
              <p className="text-xs text-gray-500 truncate">
                <b className={unassignedWorkshop > 0 ? 'text-rose-600' : 'text-gray-800'}>{unassignedWorkshop} belum diambil</b>
                {' · '}
                <button
                  type="button"
                  onClick={() => {
                    if (waitingPartLive > 0) {
                      setActiveQueueTab('waiting_part');
                      document.getElementById('action-queues-panel')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
                    } else {
                      setSubTab('summary_service');
                    }
                  }}
                  className={`font-bold underline decoration-amber-400/70 underline-offset-2 hover:text-amber-800 ${waitingPartLive > 0 ? 'text-amber-700' : 'text-gray-600'}`}
                  title={waitingPartLive > 0 ? 'Lihat daftar tiket tunggu sparepart' : 'Buka Summary Service'}
                >
                  {waitingPartLive} tunggu part
                </button>
                {' · '}Saya: {myActiveLive}
              </p>
            </div>

            <div className="bg-white p-4 md:p-5 rounded-2xl border border-gray-200/80 shadow-2xs flex flex-col justify-between gap-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-bold text-gray-500 uppercase tracking-wider">Pendapatan (Tgl Selesai)</span>
                <span className="p-2 rounded-xl bg-teal-50 text-teal-600 shrink-0"><DollarSign size={16} /></span>
              </div>
              <div className="flex items-baseline justify-between gap-2">
                <p className="text-xl sm:text-2xl font-black text-black tabular-nums truncate">Rp {grandTotalRevenue.toLocaleString('id-ID')}</p>
                {selectedMonth && revenueGrowthPct != null && (
                  <span className={`inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full shrink-0 ${revenueGrowthPct >= 0 ? 'bg-emerald-50 text-emerald-700 border border-emerald-200' : 'bg-rose-50 text-rose-700 border border-rose-200'}`}>
                    {revenueGrowthPct >= 0 ? `+${revenueGrowthPct.toFixed(1)}%` : `${revenueGrowthPct.toFixed(1)}%`} MoM
                  </span>
                )}
              </div>
              <p className="text-xs text-gray-500 truncate">
                Kas masuk: <b className="text-teal-700">{collectionRatePct.toFixed(0)}%</b> · Piutang: <b className="text-gray-800">Rp {unpaidAmount.toLocaleString('id-ID')}</b>
              </p>
            </div>
          </div>

          {/* BARIS 2: TREN GRAFIK VOLUME & KOMPOSISI KATEGORI (CE / PRO / BRV + GARANSI) */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            {/* Tren Tiket Masuk vs Selesai */}
            <div className="lg:col-span-7 bg-white border border-gray-200/80 rounded-2xl p-5 shadow-2xs flex flex-col justify-between gap-4">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div>
                  <h3 className="text-sm font-black text-black flex items-center gap-2">
                    <BarChart3 size={16} className="text-blue-600" />
                    {selectedMonth ? `Tren Harian (${formatMonthLabel(selectedMonth)})` : 'Tren 12 Bulan Terakhir'}
                  </h3>
                  <p className="text-xs text-gray-500">Perbandingan tiket masuk vs unit selesai service</p>
                </div>
                <div className="flex items-center gap-3 text-[11px] font-bold">
                  <span className="inline-flex items-center gap-1.5 text-gray-700"><span className="w-2.5 h-2.5 rounded-xs bg-blue-600" /> Masuk</span>
                  <span className="inline-flex items-center gap-1.5 text-gray-700"><span className="w-2.5 h-2.5 rounded-xs bg-emerald-500" /> Selesai</span>
                </div>
              </div>

              <div className="h-[230px] w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={trendData} margin={{ top: 6, right: 8, left: -18, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#F1F5F9" />
                    <XAxis dataKey="label" tick={{ fontSize: 10, fill: '#64748B' }} axisLine={false} tickLine={false} />
                    <YAxis allowDecimals={false} tick={{ fontSize: 10, fill: '#64748B' }} axisLine={false} tickLine={false} />
                    <Tooltip
                      contentStyle={{ borderRadius: 12, borderColor: '#E2E8F0', fontSize: 12 }}
                      cursor={{ fill: '#F8FAFC' }}
                    />
                    <Bar dataKey="masuk" name="Tiket Masuk" fill="#2563EB" radius={[4, 4, 0, 0]} maxBarSize={18} />
                    <Bar dataKey="selesai" name="Selesai" fill="#10B981" radius={[4, 4, 0, 0]} maxBarSize={18} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>

            {/* Komposisi Kategori CE/PRO/BRV & Garansi/Non-Garansi */}
            <div className="lg:col-span-5 bg-white border border-gray-200/80 rounded-2xl p-5 shadow-2xs flex flex-col justify-between gap-4">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-black text-black flex items-center gap-2">
                    <Headphones size={16} className="text-emerald-600" /> Komposisi Layanan
                  </h3>
                  <p className="text-xs text-gray-500">Breakdown kategori CE, PRO, BRV &amp; tipe klaim</p>
                </div>
                <button
                  type="button"
                  onClick={() => setSubTab('summary_service')}
                  className="text-[11px] font-bold text-emerald-700 hover:text-emerald-900 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 px-2.5 py-1 rounded-lg transition"
                >
                  Matriks Lengkap →
                </button>
              </div>

              <div className="space-y-3">
                {categoryBreakdown.map(cat => (
                  <div key={cat.category} className="space-y-1">
                    <div className="flex items-center justify-between text-xs">
                      <div className="flex items-center gap-2">
                        <span className="font-black text-black bg-gray-100 px-2 py-0.5 rounded-md w-11 text-center">
                          {cat.category}
                        </span>
                        <span className="font-bold text-gray-800 tabular-nums">{cat.total} unit</span>
                        <span className="text-[11px] text-gray-400">({cat.sharePct.toFixed(0)}%)</span>
                      </div>
                      <span className="text-[11px] font-bold text-emerald-700 tabular-nums">
                        {cat.finishPct.toFixed(0)}% selesai
                      </span>
                    </div>
                    <div className="w-full h-2 bg-gray-100 rounded-full overflow-hidden">
                      <div
                        className={`h-full rounded-full transition-all ${
                          cat.category === 'CE' ? 'bg-blue-600' : cat.category === 'PRO' ? 'bg-violet-600' : 'bg-amber-500'
                        }`}
                        style={{ width: `${cat.sharePct}%` }}
                      />
                    </div>
                  </div>
                ))}
              </div>

              <div className="grid grid-cols-3 gap-2 pt-3 border-t border-gray-100 text-xs">
                <div className="p-2.5 rounded-xl bg-amber-50/70 border border-amber-100">
                  <p className="text-[10px] font-bold text-amber-800 uppercase">Garansi</p>
                  <p className="text-base font-black text-amber-950 tabular-nums">{outcomeComposition.warranty}</p>
                  <p className="text-[10px] text-amber-800 truncate">{outcomeComposition.replace} Replace · {outcomeComposition.serviceParts} Part</p>
                </div>
                <div className="p-2.5 rounded-xl bg-emerald-50/70 border border-emerald-100">
                  <p className="text-[10px] font-bold text-emerald-800 uppercase">Non-Garansi</p>
                  <p className="text-base font-black text-emerald-950 tabular-nums">{outcomeComposition.nonWarranty}</p>
                  <p className="text-[10px] text-emerald-800 truncate">{outcomeComposition.repairable} Repair · {outcomeComposition.voidCnt} Void</p>
                </div>
                <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200/80">
                  <p className="text-[10px] font-bold text-slate-600 uppercase">Asal Unit</p>
                  <p className="text-base font-black text-slate-900 tabular-nums">{outcomeComposition.local}/{outcomeComposition.overseas}</p>
                  <p className="text-[10px] text-slate-600 truncate">Lokal / Overseas</p>
                </div>
              </div>
            </div>
          </div>

          {/* BARIS 3: PERFORMA CABANG & PIPELINE + ACTION ALERTS */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
            {/* Performa per Cabang / Lokasi */}
            <div className="lg:col-span-6 bg-white border border-gray-200/80 rounded-2xl shadow-2xs overflow-hidden flex flex-col">
              <div className="px-5 py-3.5 border-b border-gray-100 flex items-center justify-between gap-2 bg-gray-50/70">
                <div>
                  <h3 className="text-sm font-black text-black flex items-center gap-2">
                    <Store size={16} className="text-indigo-600" /> Beban &amp; Performa per Cabang
                  </h3>
                  <p className="text-xs text-gray-500">Distribusi volume masuk, antrean live, &amp; revenue cabang</p>
                </div>
                {storeBreakdown.length > 6 && (
                  <button
                    type="button"
                    onClick={() => setShowAllStores(v => !v)}
                    className="text-[11px] font-bold text-gray-700 hover:text-black bg-white border border-gray-200 px-2.5 py-1 rounded-lg transition shrink-0"
                  >
                    {showAllStores ? 'Ringkas (6)' : `Semua (${storeBreakdown.length})`}
                  </button>
                )}
              </div>

              <div className={`overflow-x-auto flex-1 ${showAllStores ? 'max-h-[340px] overflow-y-auto custom-scrollbar' : ''}`}>
                <table className="w-full text-xs">
                  <thead className="sticky top-0 bg-gray-50 z-10">
                    <tr className="border-b border-gray-100 text-gray-500">
                      <th className="text-left px-4 py-2.5 font-bold">Cabang</th>
                      <th className="text-right px-3 py-2.5 font-bold">Masuk</th>
                      <th className="text-right px-3 py-2.5 font-bold">Selesai</th>
                      <th className="text-right px-3 py-2.5 font-bold">Aktif Live</th>
                      <th className="text-right px-3 py-2.5 font-bold">Avg Hari</th>
                      <th className="text-right px-4 py-2.5 font-bold">Revenue</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {storeBreakdown.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="text-center py-8 text-gray-400 font-semibold">Belum ada data cabang</td>
                      </tr>
                    ) : (
                      (showAllStores ? storeBreakdown : storeBreakdown.slice(0, 6)).map(row => (
                        <tr key={row.store} className="hover:bg-gray-50">
                          <td className="px-4 py-2.5 font-bold text-black flex items-center gap-1.5 whitespace-nowrap">
                            <MapPin size={12} className="text-blue-600 shrink-0" />
                            <span>{row.store}</span>
                          </td>
                          <td className="px-3 py-2.5 text-right font-bold tabular-nums">{row.inbound}</td>
                          <td className="px-3 py-2.5 text-right text-emerald-700 font-bold tabular-nums">{row.done}</td>
                          <td className="px-3 py-2.5 text-right tabular-nums">
                            <span className={`px-1.5 py-0.5 rounded font-bold ${row.activeLive > 0 ? 'bg-amber-50 text-amber-800' : 'text-gray-400'}`}>
                              {row.activeLive}
                            </span>
                          </td>
                          <td className="px-3 py-2.5 text-right text-gray-600 tabular-nums">
                            {row.avgDays != null ? `${row.avgDays.toFixed(1)} hr` : '-'}
                          </td>
                          <td className="px-4 py-2.5 text-right font-bold text-black tabular-nums whitespace-nowrap">
                            Rp {row.revenue.toLocaleString('id-ID')}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Pipeline Tahap & Action Alerts Ringkas */}
            <div className="lg:col-span-6 bg-white border border-gray-200/80 rounded-2xl shadow-2xs p-5 flex flex-col justify-between gap-4">
              {/* Pipeline Bar */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-sm font-black text-black flex items-center gap-2">
                    <Layers size={16} className="text-violet-600" /> Pipeline Tahap Periode
                  </h3>
                  <span className="text-[11px] font-bold text-gray-500">{totalTickets} tiket</span>
                </div>

                <div className="w-full h-2.5 bg-gray-100 rounded-full overflow-hidden flex">
                  <div style={{ width: `${statusStats.done.pct}%` }} title={`Selesai: ${statusStats.done.count}`} className="h-full bg-emerald-500" />
                  <div style={{ width: `${statusStats.workshop.pct}%` }} title={`Teknisi: ${statusStats.workshop.count}`} className="h-full bg-sky-500" />
                  <div style={{ width: `${statusStats.pricing.pct}%` }} title={`Harga/ACC: ${statusStats.pricing.count}`} className="h-full bg-purple-500" />
                  <div style={{ width: `${statusStats.consult.pct}%` }} title={`Konsultasi/Transit: ${statusStats.consult.count}`} className="h-full bg-blue-400" />
                  <div style={{ width: `${statusStats.cancelled.pct}%` }} title={`Batal: ${statusStats.cancelled.count}`} className="h-full bg-rose-400" />
                </div>

                <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-gray-600">
                  <span className="inline-flex items-center gap-1.5"><span className="w-2 h-2 rounded-full bg-emerald-500" /> Selesai <b>{statusStats.done.count}</b></span>
                  <span className="inline-flex items-center gap-1.5"><span className="w-2 h-2 rounded-full bg-sky-500" /> Teknisi <b>{statusStats.workshop.count}</b></span>
                  <span className="inline-flex items-center gap-1.5"><span className="w-2 h-2 rounded-full bg-purple-500" /> Harga/ACC <b>{statusStats.pricing.count}</b></span>
                  <span className="inline-flex items-center gap-1.5"><span className="w-2 h-2 rounded-full bg-blue-400" /> Konsultasi <b>{statusStats.consult.count}</b></span>
                  <span className="inline-flex items-center gap-1.5"><span className="w-2 h-2 rounded-full bg-rose-400" /> Batal <b>{statusStats.cancelled.count}</b></span>
                </div>
              </div>

              {/* Action Alerts Compact */}
              <div id="action-queues-panel" className="pt-3 border-t border-gray-100 space-y-3 flex-1 flex flex-col">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    {totalActionAlerts > 0 ? (
                      <AlertTriangle size={15} className="text-rose-600 shrink-0" />
                    ) : (
                      <ShieldCheck size={15} className="text-emerald-600 shrink-0" />
                    )}
                    <h4 className="text-xs font-black text-black">Prioritas Tindak Lanjut (Live)</h4>
                  </div>
                  <button
                    type="button"
                    onClick={() => setActiveTab('kanban')}
                    className="text-[11px] font-bold text-gray-700 hover:text-black underline underline-offset-2"
                  >
                    Buka Ticket Manager →
                  </button>
                </div>

                {totalActionAlerts === 0 ? (
                  <div className="px-3.5 py-3 rounded-xl bg-emerald-50/60 border border-emerald-100 text-xs text-emerald-700 font-semibold flex items-center gap-2">
                    <CheckCircle2 size={14} /> Tidak ada SLA terlewat, penawaran ditolak, atau antrean tertunda.
                  </div>
                ) : (
                  <>
                    <div className="flex flex-wrap gap-1.5">
                      {actionQueues.map(q => {
                        const isActive = currentQueue.key === q.key;
                        return (
                          <button
                            key={q.key}
                            type="button"
                            onClick={() => setActiveQueueTab(q.key)}
                            disabled={q.count === 0}
                            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-bold border transition ${
                              isActive
                                ? q.activePill
                                : q.count > 0
                                ? 'bg-white border-gray-200 text-gray-700 hover:border-gray-400'
                                : 'bg-gray-50 border-gray-100 text-gray-300 cursor-not-allowed'
                            }`}
                          >
                            <span>{q.label}</span>
                            <span className={`px-1 rounded text-[10px] font-black ${isActive ? 'bg-white/20 text-white' : 'bg-gray-100 text-gray-700'}`}>
                              {q.count}
                            </span>
                          </button>
                        );
                      })}
                    </div>

                    <div className="divide-y divide-gray-100 border border-gray-100 rounded-xl overflow-hidden">
                      {currentQueue.items.slice(0, 5).map(t => (
                        <div
                          key={t.id}
                          onClick={() => setDetailTicket(t)}
                          role="button"
                          tabIndex={0}
                          onKeyDown={(e) => { if (e.key === 'Enter') setDetailTicket(t); }}
                          className="px-3 py-2 flex items-center justify-between gap-2 hover:bg-gray-50 cursor-pointer text-xs"
                        >
                          <div className="min-w-0 flex items-center gap-2">
                            <span className="font-mono text-[10px] font-bold text-gray-600 bg-gray-100 px-1.5 py-0.5 rounded shrink-0">
                              #{t.id.slice(0, 10)}
                            </span>
                            <span className="font-bold text-black truncate">{t.productName || 'Perangkat'}</span>
                            <span className="text-gray-400 truncate max-sm:hidden">· {t.userName || 'Walk-In'}</span>
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0">
                            <span className="text-[10px] font-bold text-rose-700 bg-rose-50 px-1.5 py-0.5 rounded">
                              {currentQueue.key === 'cancel_fee'
                                ? `Rp ${Number(t.cancelFee || 0).toLocaleString('id-ID')}`
                                : currentQueue.key === 'scheduled'
                                ? ((t.scheduledShipDate || '') < todayStr ? 'Terlewat' : t.scheduledShipDate === todayStr ? 'Hari Ini' : (t.scheduledShipDate || '-'))
                                : `${getTicketAgeDays(t)} hr`}
                            </span>
                            {canOpenChatRoom(agent) && (
                              <button
                                type="button"
                                aria-label="Buka chat"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setSelectedChatTicketId(t.id);
                                  setActiveTab('admin_chat');
                                }}
                                className="p-1 rounded-md bg-gray-100 hover:bg-gray-200 text-gray-700"
                              >
                                <MessageCircle size={12} />
                              </button>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  </>
                )}
              </div>
            </div>
          </div>

          {/* BARIS 4: TOP PRODUK MASUK SERVICE & AKTIVITAS TERBARU */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
            {/* Top Produk Masuk Service */}
            <div className="lg:col-span-5 bg-white border border-gray-200/80 rounded-2xl overflow-hidden shadow-2xs flex flex-col">
              <div className="px-5 py-3.5 border-b border-gray-100 bg-gray-50/70">
                <h3 className="font-black text-black text-sm">Top Produk Masuk Service</h3>
                <p className="text-xs text-gray-500">Model paling sering ditangani pada periode ini</p>
              </div>
              <div className="divide-y divide-gray-100 flex-1">
                {topProducts.length === 0 ? (
                  <p className="text-center py-10 text-xs text-gray-400 font-semibold">Belum ada data produk</p>
                ) : (
                  topProducts.map((p, idx) => (
                    <div key={p.name} className="px-5 py-3 flex items-center justify-between gap-3">
                      <div className="min-w-0 flex items-center gap-2.5">
                        <span className="w-5 h-5 rounded-full bg-gray-100 text-[10px] font-black text-gray-700 flex items-center justify-center shrink-0">
                          {idx + 1}
                        </span>
                        <div className="min-w-0">
                          <p className="text-xs font-bold text-black truncate">{p.name}</p>
                          <p className="text-[11px] text-gray-500">
                            {p.category} · {p.warranty} garansi · {p.voidCnt} void
                          </p>
                        </div>
                      </div>
                      <span className="text-xs font-black text-black bg-gray-100 px-2.5 py-1 rounded-lg tabular-nums shrink-0">
                        {p.count} unit
                      </span>
                    </div>
                  ))
                )}
              </div>
            </div>

            {/* Aktivitas Tiket Terbaru */}
            <div className="lg:col-span-7 bg-white border border-gray-200/80 rounded-2xl overflow-hidden shadow-2xs flex flex-col">
              <div className="px-5 py-3.5 border-b border-gray-100 flex justify-between items-center bg-gray-50/70">
                <div>
                  <h3 className="font-black text-black text-sm">Aktivitas Tiket Terbaru</h3>
                  <p className="text-xs text-gray-500">Klik baris untuk membuka detail tiket</p>
                </div>
                {canAccessPayment && (
                  <button
                    type="button"
                    onClick={() => setSubTab('payment_monitor')}
                    className="text-xs font-bold text-emerald-700 hover:text-emerald-900 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 px-3 py-1.5 rounded-xl transition shrink-0"
                  >
                    Monitor Pembayaran →
                  </button>
                )}
              </div>

              <div className="divide-y divide-gray-100 flex-1">
                {filteredTickets.length === 0 ? (
                  <div className="text-center py-12">
                    <p className="text-gray-400 font-bold text-xs">Belum ada tiket pada periode ini</p>
                  </div>
                ) : (
                  filteredTickets.slice(0, 6).map(t => (
                    <div
                      key={t.id}
                      onClick={() => setDetailTicket(t)}
                      role="button"
                      tabIndex={0}
                      onKeyDown={(e) => { if (e.key === 'Enter') setDetailTicket(t); }}
                      className="px-5 py-3 flex items-center justify-between gap-3 hover:bg-gray-50 transition cursor-pointer"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <span className="font-mono text-[10px] font-bold text-gray-600 bg-gray-100 px-1.5 py-0.5 rounded shrink-0">
                            #{t.id.slice(0, 10)}
                          </span>
                          <span className="text-xs font-bold text-black truncate">
                            {t.userName || t.userEmail || 'Pelanggan'}
                          </span>
                          <span className="text-[10px] font-bold text-gray-500 bg-gray-100 px-1.5 py-0.5 rounded shrink-0">
                            {inferServiceCategory(t)}
                          </span>
                        </div>
                        <p className="text-[11px] text-gray-500 truncate mt-0.5">
                          <b className="text-gray-700">{t.productName || 'Perangkat'}</b>
                          {t.location ? ` · ${normalizeStoreLabel(t.location)}` : ''}
                        </p>
                      </div>

                      <div className="flex items-center gap-2.5 shrink-0">
                        <span className="text-[11px] text-gray-400 max-sm:hidden">
                          {toDateObj(t.updatedAt)?.toLocaleDateString('id-ID', { day: 'numeric', month: 'short' }) || '-'}
                        </span>
                        {getStatusBadge(t)}
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        </>
      )}

      {detailTicket && (
        <TicketDrawer
          ticket={detailTicket}
          agent={agent}
          onClose={() => setDetailTicket(null)}
          onOpenFullChat={
            canOpenChatRoom(agent)
              ? () => {
                  setSelectedChatTicketId(detailTicket.id);
                  setDetailTicket(null);
                  setActiveTab('admin_chat');
                }
              : undefined
          }
        />
      )}
    </div>
  );
}
