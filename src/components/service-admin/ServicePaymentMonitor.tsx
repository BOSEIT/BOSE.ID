"use client";

import EnterSearchInput from '@/components/admin/EnterSearchInput';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { collection, getDocs, query } from 'firebase/firestore';
import { getAllTickets } from '@/lib/firestoreSaver';
import {
  AlertCircle,
  Ban,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Copy,
  ExternalLink,
  PackageCheck,
  QrCode,
  RefreshCw,
  Search,
  Wallet,
  X,
} from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import toast from 'react-hot-toast';
import { db } from '@/lib/firebase';
import {
  billedRepairAmount,
  createdMonthKey,
  invoiceDateOf,
  isCancelledTicket,
} from '@/lib/serviceBilling';
import { canOpenChatRoom, isFrontlinerAgent } from '@/lib/serviceRoles';
import { authHeaders } from '@/lib/ticketAccess';
import { isDokuClientEnabled } from '@/lib/dokuConfig';
import MonthPicker from './MonthPicker';
import TicketDrawer from './TicketDrawer';

interface TimestampLike {
  toDate?: () => Date;
  toMillis?: () => number;
}

interface DokuPaymentMeta {
  invoiceNumber?: string;
  url?: string;
  amount?: number;
  env?: string;
  purpose?: string;
  status?: string;
  channelLabel?: string;
  paidAt?: string;
}

export interface PaymentMonitorTicket {
  id: string;
  brand?: string;
  productName?: string;
  userName?: string;
  userEmail?: string;
  guestName?: string;
  phone?: string;
  location?: string;
  originStore?: string;
  status?: string;
  costStatus?: string;
  ticketType?: string;
  mergedIntoTicketId?: string;
  isWarranty?: boolean;
  voidCheck?: boolean;
  partDiscontinued?: boolean;
  noFaultFound?: boolean;
  isCancelled?: boolean;
  cancelFee?: number;
  cancelFeePaid?: boolean;
  costDetails?: Array<Record<string, unknown>>;
  costDiscount?: number;
  totalCost?: number;
  repairCost?: number;
  paymentConfirmed?: boolean;
  paymentConfirmedAmount?: number;
  paymentStatus?: string;
  paymentMethod?: string;
  paymentPreference?: string;
  paymentConfirmedAt?: TimestampLike | string;
  dokuPayment?: DokuPaymentMeta;
  invoiceNumber?: string;
  serialNumber?: string;
  snReference?: { sn?: string };
  createdAt?: TimestampLike | string;
  updatedAt?: TimestampLike | string;
  [key: string]: unknown;
}

interface MonitorAgent {
  uid?: string;
  email?: string;
  name?: string;
  role?: string;
  permissions?: Record<string, boolean>;
}

interface ServicePaymentMonitorProps {
  agent: MonitorAgent | null;
  activeBrandFilter: string;
  setActiveTab: (tab: string) => void;
  setSelectedChatTicketId: (id: string) => void;
  embedded?: boolean;
}

type PaymentBucket =
  | 'PAID_PENDING_HANDOVER'
  | 'UNPAID_READY'
  | 'UNPAID_IN_PROGRESS'
  | 'SETTLED_HANDED_OVER';

interface ClassifiedTicket {
  ticket: PaymentMonitorTicket;
  bucket: PaymentBucket;
  totalBill: number;
  recordedPaid: number;
  effectivePaid: number;
  outstanding: number;
  isHandedOver: boolean;
  isPaidRecord: boolean;
  isPartialPaid: boolean;
  isLegacyClosedAssumption: boolean;
  isDokuSandbox: boolean;
  methodLabel: string;
  sortMs: number;
}

const PRE_BILLING_STATUSES = new Set([
  'Consultation',
  'Awaiting Device',
  'In Transit to Center',
  'Waiting Pricing',
  'Waiting Approval',
  'Waiting Cancel',
]);

const READY_FOR_PAYMENT_STATUSES = new Set([
  'Completed',
  'Void',
  'Ready to Pickup',
  'Ready to Ship',
  'Shipped to Store',
  'Arrived at Store',
  'Shipped to Customer',
  'Cancelled - Pending Payment',
]);

const UNBILLED_COST_STATUSES = new Set([
  'Needs Pricing',
  'Awaiting Approval',
  'Offer Rejected',
  'Rejected',
]);

function timestampMs(val: unknown): number {
  if (!val) return 0;
  if (typeof val === 'object' && val !== null) {
    const obj = val as TimestampLike;
    if (typeof obj.toMillis === 'function') return obj.toMillis();
    if (typeof obj.toDate === 'function') return obj.toDate().getTime();
  }
  const parsed = new Date(String(val)).getTime();
  return Number.isNaN(parsed) ? 0 : parsed;
}

function formatDateShort(val: unknown): string {
  const ms = timestampMs(val);
  if (!ms) return '-';
  return new Date(ms).toLocaleDateString('id-ID', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

function classifyTicket(t: PaymentMonitorTicket): ClassifiedTicket | null {
  if (t.mergedIntoTicketId || t.ticketType === 'INTERNAL_STOCK_REPAIR') {
    return null;
  }

  const status = String(t.status || '');
  const cancelled = isCancelledTicket(t);
  const isHandedOver = status === 'Closed' || status === 'Cancelled';
  const totalBill = cancelled
    ? Math.max(0, Number(t.cancelFee) || 0)
    : Math.max(0, billedRepairAmount(t));

  const paidByFlag = !!(t.paymentConfirmed || t.cancelFeePaid || t.paymentStatus === 'PAID');
  const rawPaidAmt = Number(t.paymentConfirmedAmount) || 0;
  const recordedPaid = paidByFlag
    ? Math.max(rawPaidAmt, totalBill > 0 && (t.cancelFeePaid || status === 'Closed') ? totalBill : rawPaidAmt)
    : t.paymentStatus === 'PARTIAL'
    ? Math.max(0, rawPaidAmt)
    : 0;

  // Abaikan tiket prabayar/konsultasi/penawaran yg belum punya tagihan disetujui dan belum pernah bayar
  const hasRealBill =
    totalBill > 0 &&
    (paidByFlag ||
      recordedPaid > 0 ||
      isHandedOver ||
      status === 'Cancelled - Pending Payment' ||
      (!PRE_BILLING_STATUSES.has(status) && !UNBILLED_COST_STATUSES.has(String(t.costStatus || ''))));

  if (!hasRealBill && recordedPaid <= 0) {
    return null;
  }

  const isPartialPaid =
    totalBill > 0 && recordedPaid > 0 && recordedPaid < totalBill && !isHandedOver;
  const isPaidRecord =
    (paidByFlag && !isPartialPaid) || (totalBill > 0 && recordedPaid >= totalBill);
  const isLegacyClosedAssumption = status === 'Closed' && !isPaidRecord && totalBill > 0;
  const effectivePaid = isPaidRecord
    ? Math.max(recordedPaid, totalBill)
    : isLegacyClosedAssumption
    ? totalBill
    : recordedPaid;
  const outstanding =
    isPaidRecord || isHandedOver ? 0 : Math.max(0, totalBill - recordedPaid);

  let bucket: PaymentBucket;
  if (isHandedOver) {
    bucket = 'SETTLED_HANDED_OVER';
  } else if (isPaidRecord) {
    bucket = 'PAID_PENDING_HANDOVER';
  } else if (READY_FOR_PAYMENT_STATUSES.has(status)) {
    bucket = 'UNPAID_READY';
  } else {
    bucket = 'UNPAID_IN_PROGRESS';
  }

  const methodLabel =
    String(t.paymentMethod || t.dokuPayment?.channelLabel || '').trim() ||
    (isLegacyClosedAssumption ? 'Sudah Serah Terima (Arsip)' : t.paymentPreference === 'PAY_AT_PICKUP' ? 'Bayar di Toko' : '-');

  return {
    ticket: t,
    bucket,
    totalBill,
    recordedPaid,
    effectivePaid,
    outstanding,
    isHandedOver,
    isPaidRecord,
    isPartialPaid,
    isLegacyClosedAssumption,
    isDokuSandbox: t.dokuPayment?.env === 'sandbox',
    methodLabel,
    sortMs: timestampMs(t.updatedAt) || timestampMs(t.createdAt),
  };
}

export default function ServicePaymentMonitor({
  agent,
  activeBrandFilter,
  setActiveTab,
  setSelectedChatTicketId,
  embedded = false,
}: ServicePaymentMonitorProps) {
  const [tickets, setTickets] = useState<PaymentMonitorTicket[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);
  const [activeBucket, setActiveBucket] = useState<'ALL' | PaymentBucket>('UNPAID_READY');
  const [methodFilter, setMethodFilter] = useState<'ALL' | 'DOKU' | 'MANUAL' | 'LEGACY'>('ALL');
  const [selectedMonth, setSelectedMonth] = useState<string>('');
  const [searchQuery, setSearchQuery] = useState('');
  const [currentPage, setCurrentPage] = useState(1);
  const [detailTicket, setDetailTicket] = useState<PaymentMonitorTicket | null>(null);

  const [dokuLinkModal, setDokuLinkModal] = useState<{
    ticket: PaymentMonitorTicket;
    invoiceNumber: string;
    url: string;
    amount: number;
    env: string;
  } | null>(null);
  const [busyTicketId, setBusyTicketId] = useState<string | null>(null);

  const itemsPerPage = 10;
  const isReadOnly = isFrontlinerAgent(agent);
  const dokuEnabled = isDokuClientEnabled();

  const fetchTickets = useCallback(async () => {
    if (!agent) return;
    setIsLoading(true);
    try {
      const all = await getAllTickets({ force: true });
      const rows = all.docs.map(
        d => ({ id: d.id, ...(d.data as Record<string, unknown>) }) as PaymentMonitorTicket
      );
      setTickets(rows);
      setLastUpdated(new Date());
    } catch (err) {
      console.warn('Payment monitor fetch error:', err);
      toast.error('Gagal memuat data pembayaran servis.');
    } finally {
      setIsLoading(false);
    }
  }, [agent]);

  useEffect(() => {
    if (!agent) return;
    let cancelled = false;
    getAllTickets({ maxAgeMs: 2 * 60_000 }) // angka pembayaran: hanya pakai ulang data yang sangat baru
      .then(all => {
        if (cancelled) return;
        const rows = all.docs.map(
          d => ({ id: d.id, ...(d.data as Record<string, unknown>) }) as PaymentMonitorTicket
        );
        setTickets(rows);
        setLastUpdated(new Date(all.fetchedAt));
      })
      .catch(err => console.warn('Payment monitor sync error:', err));
    return () => {
      cancelled = true;
    };
  }, [agent]);

  const classifiedAll = useMemo(() => {
    const out: ClassifiedTicket[] = [];
    for (const t of tickets) {
      if (activeBrandFilter !== 'All' && t.brand !== activeBrandFilter) continue;
      if (selectedMonth) {
        const invDate = invoiceDateOf(t);
        const invMonth = invDate ? invDate.toISOString().slice(0, 7) : createdMonthKey(t);
        if (invMonth !== selectedMonth) continue;
      }
      const c = classifyTicket(t);
      if (c) out.push(c);
    }
    out.sort((a, b) => b.sortMs - a.sortMs);
    return out;
  }, [tickets, activeBrandFilter, selectedMonth]);

  const stats = useMemo(() => {
    const groups: Record<PaymentBucket, { count: number; bill: number; paid: number; outstanding: number }> = {
      PAID_PENDING_HANDOVER: { count: 0, bill: 0, paid: 0, outstanding: 0 },
      UNPAID_READY: { count: 0, bill: 0, paid: 0, outstanding: 0 },
      UNPAID_IN_PROGRESS: { count: 0, bill: 0, paid: 0, outstanding: 0 },
      SETTLED_HANDED_OVER: { count: 0, bill: 0, paid: 0, outstanding: 0 },
    };
    let dokuPaidTotal = 0;
    let legacyClosedCount = 0;
    for (const item of classifiedAll) {
      const g = groups[item.bucket];
      g.count += 1;
      g.bill += item.totalBill;
      g.paid += item.effectivePaid;
      g.outstanding += item.outstanding;
      if ((item.isPaidRecord || item.isPartialPaid) && item.methodLabel.toUpperCase().includes('DOKU')) {
        dokuPaidTotal += item.recordedPaid;
      }
      if (item.isLegacyClosedAssumption) {
        legacyClosedCount += 1;
      }
    }
    const totalCollected =
      groups.PAID_PENDING_HANDOVER.paid +
      groups.SETTLED_HANDED_OVER.paid +
      groups.UNPAID_READY.paid +
      groups.UNPAID_IN_PROGRESS.paid;
    const totalOutstanding = groups.UNPAID_READY.outstanding + groups.UNPAID_IN_PROGRESS.outstanding;
    return { groups, totalCollected, totalOutstanding, dokuPaidTotal, legacyClosedCount };
  }, [classifiedAll]);

  const filteredList = useMemo(() => {
    const q = searchQuery.toLowerCase().trim();
    return classifiedAll.filter(item => {
      if (activeBucket !== 'ALL' && item.bucket !== activeBucket) return false;
      if (methodFilter === 'DOKU' && !item.methodLabel.toUpperCase().includes('DOKU')) return false;
      if (
        methodFilter === 'MANUAL' &&
        (item.methodLabel.toUpperCase().includes('DOKU') || item.isLegacyClosedAssumption || !item.isPaidRecord)
      ) {
        return false;
      }
      if (methodFilter === 'LEGACY' && !item.isLegacyClosedAssumption) return false;
      if (!q) return true;
      const t = item.ticket;
      return (
        t.id.toLowerCase().includes(q) ||
        String(t.userName || '').toLowerCase().includes(q) ||
        String(t.guestName || '').toLowerCase().includes(q) ||
        String(t.phone || '').toLowerCase().includes(q) ||
        String(t.productName || '').toLowerCase().includes(q) ||
        String(t.invoiceNumber || '').toLowerCase().includes(q) ||
        String(t.dokuPayment?.invoiceNumber || '').toLowerCase().includes(q)
      );
    });
  }, [classifiedAll, activeBucket, methodFilter, searchQuery]);

  const totalPages = Math.max(1, Math.ceil(filteredList.length / itemsPerPage));
  const safePage = Math.min(currentPage, totalPages);
  const paginatedList = useMemo(() => {
    const start = (safePage - 1) * itemsPerPage;
    return filteredList.slice(start, start + itemsPerPage);
  }, [filteredList, safePage]);

  const handleGenerateDokuLink = async (item: ClassifiedTicket) => {
    const tid = item.ticket.id;
    setBusyTicketId(tid);
    const toastId = toast.loading('Menyiapkan link/QR DOKU...');
    try {
      const res = await fetch('/api/service/doku/checkout', {
        method: 'POST',
        headers: await authHeaders(),
        body: JSON.stringify({ ticketId: tid, mode: 'store_pos' }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.status === 409 && data.alreadyPaid) {
        toast.success('Tiket ini sudah terverifikasi lunas di DOKU!', { id: toastId });
        await fetchTickets();
        return;
      }
      if (!res.ok || !data.paymentUrl) {
        throw new Error(data.error || 'Gagal membuat link DOKU.');
      }
      toast.success(data.reused ? 'Link DOKU aktif ditemukan.' : 'Link DOKU berhasil dibuat!', { id: toastId });
      setDokuLinkModal({
        ticket: item.ticket,
        invoiceNumber: String(data.invoiceNumber || ''),
        url: String(data.paymentUrl),
        amount: Number(data.amount || item.outstanding),
        env: String(data.env || 'production'),
      });
      await fetchTickets();
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : 'Gagal menghubungi DOKU', { id: toastId });
    } finally {
      setBusyTicketId(null);
    }
  };

  const handleCheckDokuStatus = async (ticketId: string, invoiceNumber?: string) => {
    setBusyTicketId(ticketId);
    const toastId = toast.loading('Mengecek status di DOKU...');
    try {
      const res = await fetch('/api/service/doku/status', {
        method: 'POST',
        headers: await authHeaders(),
        body: JSON.stringify({ ticketId, invoiceNumber }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Gagal cek status DOKU');
      if (data.paid) {
        toast.success(`Pembayaran Lunas (${data.paymentMethod || 'DOKU'})!`, { id: toastId });
        setDokuLinkModal(null);
        await fetchTickets();
      } else {
        toast(`Status DOKU saat ini: ${data.status || 'PENDING'}`, { id: toastId, icon: '⏳' });
      }
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : 'Gagal cek status DOKU', { id: toastId });
    } finally {
      setBusyTicketId(null);
    }
  };

  const bucketTabs: Array<{ id: 'ALL' | PaymentBucket; label: string; count: number; tone: string }> = [
    {
      id: 'UNPAID_READY',
      label: 'Belum Bayar (Siap / Selesai)',
      count: stats.groups.UNPAID_READY.count,
      tone: 'text-rose-700',
    },
    {
      id: 'PAID_PENDING_HANDOVER',
      label: 'Sudah Bayar · Belum Serah Terima',
      count: stats.groups.PAID_PENDING_HANDOVER.count,
      tone: 'text-emerald-700',
    },
    {
      id: 'UNPAID_IN_PROGRESS',
      label: 'Belum Bayar (Dalam Pengerjaan)',
      count: stats.groups.UNPAID_IN_PROGRESS.count,
      tone: 'text-amber-700',
    },
    {
      id: 'SETTLED_HANDED_OVER',
      label: 'Sudah Serah Terima / Lunas (Arsip)',
      count: stats.groups.SETTLED_HANDED_OVER.count,
      tone: 'text-slate-700',
    },
    {
      id: 'ALL',
      label: 'Semua Tagihan',
      count: classifiedAll.length,
      tone: 'text-black',
    },
  ];

  return (
    <div className={embedded ? 'space-y-4' : 'p-3 md:p-6 space-y-4 h-full overflow-y-auto custom-scrollbar bg-[#F8FAFC]'}>
      {/* Header */}
      <div className="bg-white rounded-2xl border border-gray-200/80 p-4 md:p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4 shadow-2xs">
        <div className="flex items-center gap-3 min-w-0">
          {!embedded && (
            <div className="w-10 h-10 rounded-xl bg-black text-white flex items-center justify-center shrink-0">
              <Wallet size={20} />
            </div>
          )}
          <div className="min-w-0">
            <h2 className="text-base md:text-lg font-black text-gray-900">Monitor Pembayaran &amp; Serah Terima</h2>
            <p className="text-xs text-gray-500 mt-0.5">
              Pantau tiket yang belum dibayar, yang sudah lunas DOKU tapi belum serah terima, serta arsip yang sudah serah terima
              {lastUpdated ? ` · Diperbarui ${lastUpdated.toLocaleTimeString('id-ID')}` : ''}.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <MonthPicker
            value={selectedMonth}
            onChange={(m) => { setSelectedMonth(m); setCurrentPage(1); }}
          />
          {selectedMonth && (
            <button
              type="button"
              onClick={() => { setSelectedMonth(''); setCurrentPage(1); }}
              className="h-9 px-3 rounded-xl bg-gray-100 hover:bg-gray-200 text-xs font-bold text-gray-700 transition"
            >
              Semua Waktu
            </button>
          )}
          <button
            type="button"
            onClick={fetchTickets}
            disabled={isLoading}
            className="h-9 px-3.5 rounded-xl bg-black hover:bg-gray-800 text-white text-xs font-bold flex items-center gap-1.5 transition disabled:opacity-50"
          >
            <RefreshCw size={14} className={isLoading ? 'animate-spin' : ''} /> Refresh
          </button>
        </div>
      </div>

      {/* KPI Ringkas */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <button
          type="button"
          onClick={() => { setActiveBucket('PAID_PENDING_HANDOVER'); setCurrentPage(1); }}
          className={`text-left bg-white p-4 rounded-2xl border transition shadow-2xs ${
            activeBucket === 'PAID_PENDING_HANDOVER' ? 'border-emerald-500 ring-1 ring-emerald-500/20' : 'border-gray-200/80 hover:border-emerald-300'
          }`}
        >
          <div className="flex items-center justify-between gap-2 mb-1.5">
            <span className="text-[11px] font-bold text-emerald-700 uppercase tracking-wider">Sudah Bayar · Belum Serah</span>
            <PackageCheck size={16} className="text-emerald-600 shrink-0" />
          </div>
          <p className="text-lg sm:text-xl font-black text-emerald-900">
            Rp {stats.groups.PAID_PENDING_HANDOVER.paid.toLocaleString('id-ID')}
          </p>
          <p className="text-xs text-gray-500 mt-1">
            <b className="text-emerald-700">{stats.groups.PAID_PENDING_HANDOVER.count} tiket</b> lunas — jangan ditagih lagi saat pickup
          </p>
        </button>

        <button
          type="button"
          onClick={() => { setActiveBucket('UNPAID_READY'); setCurrentPage(1); }}
          className={`text-left bg-white p-4 rounded-2xl border transition shadow-2xs ${
            activeBucket === 'UNPAID_READY' ? 'border-rose-500 ring-1 ring-rose-500/20' : 'border-gray-200/80 hover:border-rose-300'
          }`}
        >
          <div className="flex items-center justify-between gap-2 mb-1.5">
            <span className="text-[11px] font-bold text-rose-700 uppercase tracking-wider">Belum Bayar · Unit Siap</span>
            <AlertCircle size={16} className="text-rose-600 shrink-0" />
          </div>
          <p className="text-lg sm:text-xl font-black text-rose-900">
            Rp {stats.groups.UNPAID_READY.outstanding.toLocaleString('id-ID')}
          </p>
          <p className="text-xs text-gray-500 mt-1">
            <b className="text-rose-700">{stats.groups.UNPAID_READY.count} unit</b> selesai / siap ambil / di toko
          </p>
        </button>

        <button
          type="button"
          onClick={() => { setActiveBucket('UNPAID_IN_PROGRESS'); setCurrentPage(1); }}
          className={`text-left bg-white p-4 rounded-2xl border transition shadow-2xs ${
            activeBucket === 'UNPAID_IN_PROGRESS' ? 'border-amber-500 ring-1 ring-amber-500/20' : 'border-gray-200/80 hover:border-amber-300'
          }`}
        >
          <div className="flex items-center justify-between gap-2 mb-1.5">
            <span className="text-[11px] font-bold text-amber-700 uppercase tracking-wider">Belum Bayar · Pengerjaan</span>
            <Clock size={16} className="text-amber-600 shrink-0" />
          </div>
          <p className="text-lg sm:text-xl font-black text-amber-900">
            Rp {stats.groups.UNPAID_IN_PROGRESS.outstanding.toLocaleString('id-ID')}
          </p>
          <p className="text-xs text-gray-500 mt-1">
            <b className="text-amber-700">{stats.groups.UNPAID_IN_PROGRESS.count} unit</b> sudah ACC, sedang dikerjakan
          </p>
        </button>

        <button
          type="button"
          onClick={() => { setActiveBucket('SETTLED_HANDED_OVER'); setCurrentPage(1); }}
          className={`text-left bg-white p-4 rounded-2xl border transition shadow-2xs ${
            activeBucket === 'SETTLED_HANDED_OVER' ? 'border-black ring-1 ring-black/15' : 'border-gray-200/80 hover:border-gray-400'
          }`}
        >
          <div className="flex items-center justify-between gap-2 mb-1.5">
            <span className="text-[11px] font-bold text-gray-500 uppercase tracking-wider">Sudah Serah Terima (Arsip)</span>
            <CheckCircle2 size={16} className="text-gray-700 shrink-0" />
          </div>
          <p className="text-lg sm:text-xl font-black text-gray-900">
            Rp {stats.groups.SETTLED_HANDED_OVER.paid.toLocaleString('id-ID')}
          </p>
          <p className="text-xs text-gray-500 mt-1">
            <b className="text-gray-800">{stats.groups.SETTLED_HANDED_OVER.count} tiket</b> selesai ({stats.legacyClosedCount} arsip lama dianggap lunas)
          </p>
        </button>
      </div>

      {/* Filter Bar & Tabs */}
      <div className="bg-white rounded-2xl border border-gray-200/80 p-3.5 space-y-3 shadow-2xs">
        <div className="flex flex-wrap items-center gap-1.5">
          {bucketTabs.map(tab => {
            const active = activeBucket === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => { setActiveBucket(tab.id); setCurrentPage(1); }}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition flex items-center gap-1.5 ${
                  active
                    ? 'bg-black text-white border-black'
                    : 'bg-gray-50 text-gray-700 border-gray-200 hover:bg-gray-100'
                }`}
              >
                <span>{tab.label}</span>
                <span
                  className={`px-1.5 py-0.5 rounded-md text-[10px] font-black ${
                    active ? 'bg-white/20 text-white' : 'bg-white text-gray-700 border border-gray-200'
                  }`}
                >
                  {tab.count}
                </span>
              </button>
            );
          })}
        </div>

        <div className="flex flex-col sm:flex-row gap-2.5">
          <div className="relative flex-1">
            <Search size={14} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-gray-400" />
            <EnterSearchInput
              value={searchQuery}
              onSearch={(term) => { setSearchQuery(term); setCurrentPage(1); }}
              placeholder="Cari ID Tiket, nama pelanggan, produk, no. HP, atau Ref DOKU ↵"
              className="w-full h-9 pl-9 pr-3 rounded-xl border border-gray-200 bg-gray-50 text-xs font-medium outline-none focus:bg-white focus:border-black transition"
            />
          </div>
          <div className="flex items-center gap-1.5 bg-gray-100 p-1 rounded-xl shrink-0">
            {[
              { id: 'ALL', label: 'Semua Metode' },
              { id: 'DOKU', label: 'DOKU' },
              { id: 'MANUAL', label: 'Kasir Manual' },
              { id: 'LEGACY', label: 'Arsip Serah Terima' },
            ].map(opt => (
              <button
                key={opt.id}
                type="button"
                onClick={() => { setMethodFilter(opt.id as typeof methodFilter); setCurrentPage(1); }}
                className={`px-2.5 h-7 rounded-lg text-[11px] font-bold transition ${
                  methodFilter === opt.id ? 'bg-white text-black shadow-2xs' : 'text-gray-500 hover:text-black'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Table */}
      <div className="bg-white rounded-2xl border border-gray-200/80 shadow-2xs overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-gray-50 border-b border-gray-100 text-[11px] font-bold text-gray-500 uppercase tracking-wider">
                <th className="py-3 px-4">Tiket &amp; Pelanggan</th>
                <th className="py-3 px-3">Unit / Status</th>
                <th className="py-3 px-3 text-right">Total Tagihan</th>
                <th className="py-3 px-3 text-right">Terbayar / Sisa</th>
                <th className="py-3 px-3">Status Bayar &amp; Serah Terima</th>
                <th className="py-3 px-4 text-right">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100 text-xs">
              {paginatedList.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-12 text-center text-gray-400 font-semibold">
                    Tidak ada tiket pada kategori ini.
                  </td>
                </tr>
              ) : (
                paginatedList.map(item => {
                  const t = item.ticket;
                  const canManage = !isReadOnly;
                  const canGenerateDoku =
                    dokuEnabled && canManage && !item.isHandedOver && item.outstanding > 0;
                  const canCheckDoku =
                    dokuEnabled && canManage && !item.isHandedOver && t.dokuPayment?.status === 'PENDING';

                  return (
                    <tr key={t.id} className="hover:bg-slate-50/80 transition-colors">
                      <td className="py-3 px-4 align-top">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="font-mono font-bold text-gray-900">#{t.id}</span>
                          {t.brand && (
                            <span className="px-1.5 py-0.5 rounded bg-gray-100 text-gray-600 text-[10px] font-bold">
                              {t.brand}
                            </span>
                          )}
                          {item.isDokuSandbox && (
                            <span className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 text-[10px] font-bold">
                              SANDBOX TEST
                            </span>
                          )}
                        </div>
                        <p className="font-bold text-gray-800 mt-1 truncate max-w-[220px]">
                          {t.userName || t.guestName || 'Pelanggan'}
                        </p>
                        {t.phone && <p className="text-[11px] text-gray-400">{t.phone}</p>}
                      </td>

                      <td className="py-3 px-3 align-top">
                        <p className="font-semibold text-gray-800 max-w-[200px] truncate">{t.productName || '-'}</p>
                        <div className="flex items-center gap-1.5 mt-1 flex-wrap">
                          <span className="px-2 py-0.5 rounded-md bg-gray-100 text-gray-700 text-[11px] font-semibold">
                            {t.status}
                          </span>
                          {t.location && (
                            <span className="text-[11px] text-gray-400">· {String(t.location).toUpperCase()}</span>
                          )}
                        </div>
                        <p className="text-[10px] text-gray-400 mt-0.5">
                          Update: {formatDateShort(t.updatedAt || t.createdAt)}
                        </p>
                      </td>

                      <td className="py-3 px-3 text-right align-top font-bold text-gray-900 whitespace-nowrap">
                        Rp {item.totalBill.toLocaleString('id-ID')}
                        {isCancelledTicket(t) && (
                          <span className="block text-[10px] font-semibold text-rose-600">Cancel Fee</span>
                        )}
                      </td>

                      <td className="py-3 px-3 text-right align-top whitespace-nowrap">
                        <p className={`font-black ${item.effectivePaid > 0 ? 'text-emerald-700' : 'text-gray-400'}`}>
                          Rp {item.effectivePaid.toLocaleString('id-ID')}
                        </p>
                        {item.outstanding > 0 && (
                          <p className="text-[11px] font-bold text-rose-600 mt-0.5">
                            Kurang: Rp {item.outstanding.toLocaleString('id-ID')}
                          </p>
                        )}
                      </td>

                      <td className="py-3 px-3 align-top">
                        {item.bucket === 'PAID_PENDING_HANDOVER' ? (
                          <div>
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 text-[11px] font-bold">
                              <CheckCircle2 size={11} /> Sudah Bayar · Belum Serah
                            </span>
                            <p className="text-[11px] text-gray-600 font-medium mt-1">{item.methodLabel}</p>
                          </div>
                        ) : item.bucket === 'SETTLED_HANDED_OVER' ? (
                          <div>
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 border border-slate-200 text-[11px] font-bold">
                              {t.status === 'Cancelled' ? <Ban size={11} /> : <CheckCircle2 size={11} />}
                              {item.isLegacyClosedAssumption
                                ? 'Sudah Serah Terima (Lunas)'
                                : t.status === 'Cancelled'
                                ? 'Cancelled (Selesai)'
                                : 'Lunas & Serah Terima'}
                            </span>
                            <p className="text-[11px] text-gray-500 mt-1">{item.methodLabel}</p>
                          </div>
                        ) : item.isPartialPaid ? (
                          <div>
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-200 text-[11px] font-bold">
                              <Clock size={11} /> Kurang Bayar (Partial)
                            </span>
                            <p className="text-[11px] text-gray-500 mt-1">{item.methodLabel}</p>
                          </div>
                        ) : (
                          <div>
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-rose-50 text-rose-700 border border-rose-200 text-[11px] font-bold">
                              <AlertCircle size={11} /> Belum Bayar · Belum Serah
                            </span>
                            <p className="text-[11px] text-gray-500 mt-1">
                              {t.dokuPayment?.status === 'PENDING'
                                ? `Link DOKU aktif (${t.dokuPayment.invoiceNumber})`
                                : t.paymentPreference === 'PAY_AT_PICKUP'
                                ? 'Pelanggan pilih: Bayar di Toko'
                                : 'Menunggu pembayaran'}
                            </p>
                          </div>
                        )}
                      </td>

                      <td className="py-3 px-4 text-right align-top">
                        <div className="flex items-center justify-end gap-1.5 flex-wrap">
                          {canGenerateDoku && (
                            <button
                              type="button"
                              disabled={busyTicketId === t.id}
                              onClick={() => handleGenerateDokuLink(item)}
                              className="h-8 px-2.5 rounded-lg bg-blue-50 hover:bg-blue-100 text-blue-700 border border-blue-200 text-[11px] font-bold inline-flex items-center gap-1 transition disabled:opacity-50"
                            >
                              <QrCode size={12} /> Link/QR DOKU
                            </button>
                          )}
                          {canCheckDoku && (
                            <button
                              type="button"
                              disabled={busyTicketId === t.id}
                              onClick={() => handleCheckDokuStatus(t.id, t.dokuPayment?.invoiceNumber)}
                              className="h-8 px-2.5 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200 text-[11px] font-bold inline-flex items-center gap-1 transition disabled:opacity-50"
                            >
                              <RefreshCw size={12} className={busyTicketId === t.id ? 'animate-spin' : ''} /> Cek DOKU
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => setDetailTicket(t)}
                            className="h-8 px-2.5 rounded-lg bg-white border border-gray-200 hover:border-black text-gray-700 text-[11px] font-bold transition"
                          >
                            Detail
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {totalPages > 1 && (
          <div className="px-4 py-3 bg-gray-50/70 border-t border-gray-100 flex items-center justify-between text-xs">
            <span className="font-semibold text-gray-500">
              Halaman {safePage} dari {totalPages} ({filteredList.length} tiket)
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={safePage <= 1}
                onClick={() => setCurrentPage(p => Math.max(1, p - 1))}
                className="p-1.5 rounded-lg border border-gray-200 bg-white text-gray-600 hover:text-black disabled:opacity-30 transition"
                aria-label="Sebelumnya"
              >
                <ChevronLeft size={15} />
              </button>
              <button
                type="button"
                disabled={safePage >= totalPages}
                onClick={() => setCurrentPage(p => Math.min(totalPages, p + 1))}
                className="p-1.5 rounded-lg border border-gray-200 bg-white text-gray-600 hover:text-black disabled:opacity-30 transition"
                aria-label="Berikutnya"
              >
                <ChevronRight size={15} />
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Modal QR & Link DOKU */}
      {dokuLinkModal && (
        <div
          className="fixed inset-0 z-[200] bg-black/60 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setDokuLinkModal(null)}
        >
          <div
            className="bg-white rounded-3xl w-full max-w-sm p-6 shadow-2xl space-y-4 text-center"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <div className="text-left">
                <p className="text-[10px] font-bold uppercase tracking-widest text-blue-600">
                  DOKU {dokuLinkModal.env === 'sandbox' ? 'Sandbox' : 'Payment'}
                </p>
                <h3 className="text-sm font-black text-gray-900">
                  #{dokuLinkModal.ticket.id} · {dokuLinkModal.ticket.userName || 'Pelanggan'}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setDokuLinkModal(null)}
                className="p-1.5 rounded-full text-gray-400 hover:text-black hover:bg-gray-100 transition"
              >
                <X size={18} />
              </button>
            </div>

            <div className="inline-block p-3 bg-white border border-gray-200 rounded-2xl">
              <QRCodeSVG value={dokuLinkModal.url} size={172} />
            </div>

            <div>
              <p className="text-[11px] font-mono text-gray-400">{dokuLinkModal.invoiceNumber}</p>
              <p className="text-lg font-black text-gray-900 mt-0.5">
                Rp {dokuLinkModal.amount.toLocaleString('id-ID')}
              </p>
            </div>

            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => {
                  navigator.clipboard.writeText(dokuLinkModal.url);
                  toast.success('Link DOKU disalin!');
                }}
                className="flex-1 h-10 rounded-xl bg-gray-100 hover:bg-gray-200 text-gray-800 text-xs font-bold flex items-center justify-center gap-1.5 transition"
              >
                <Copy size={13} /> Salin Link
              </button>
              <a
                href={dokuLinkModal.url}
                target="_blank"
                rel="noreferrer"
                className="flex-1 h-10 rounded-xl bg-black hover:bg-gray-800 text-white text-xs font-bold flex items-center justify-center gap-1.5 transition"
              >
                <ExternalLink size={13} /> Buka Link
              </a>
            </div>

            <button
              type="button"
              disabled={busyTicketId === dokuLinkModal.ticket.id}
              onClick={() => handleCheckDokuStatus(dokuLinkModal.ticket.id, dokuLinkModal.invoiceNumber)}
              className="w-full h-10 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center justify-center gap-1.5 transition disabled:opacity-50"
            >
              <RefreshCw size={13} className={busyTicketId === dokuLinkModal.ticket.id ? 'animate-spin' : ''} /> Cek Status Lunas Sekarang
            </button>
          </div>
        </div>
      )}

      {detailTicket && (
        <TicketDrawer
          ticket={detailTicket}
          agent={agent}
          onClose={() => {
            setDetailTicket(null);
            fetchTickets();
          }}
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
