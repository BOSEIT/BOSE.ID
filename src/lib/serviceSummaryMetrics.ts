import { billedRepairAmount, invoiceDateOf, isCancelledTicket } from '@/lib/serviceBilling';
import { isPartApprovalPending } from '@/lib/partApproval';

export interface TimestampLike {
  toDate?: () => Date;
  toMillis?: () => number;
  _seconds?: number;
  seconds?: number;
}

export interface ServiceTicketRecord {
  id: string;
  brand?: string;
  productName?: string;
  productCategory?: string;
  userName?: string;
  userEmail?: string;
  guestName?: string;
  status?: string;
  costStatus?: string;
  ticketType?: string;
  mergedIntoTicketId?: string;
  location?: string;
  originStore?: string;
  createdByStoreId?: string;
  storeId?: string;
  agentEmail?: string;
  agentName?: string;
  isWarranty?: boolean;
  isExchange?: boolean;
  unitOrigin?: string;
  voidCheck?: boolean;
  partDiscontinued?: boolean;
  noFaultFound?: boolean;
  isRepeatEntry?: boolean;
  isCancelled?: boolean;
  cancelFee?: number;
  repairCost?: number;
  totalCost?: number;
  cost?: number;
  costDiscount?: number;
  costDetails?: Array<Record<string, unknown>>;
  paymentConfirmed?: boolean;
  paymentConfirmedAmount?: number;
  partApprovalPending?: boolean;
  partApproval?: { status?: string; items?: Array<{ name?: string; qty?: number }> };
  manualPendingPart?: boolean;
  manualPendingPartNote?: string | null;
  manualPendingPartAt?: TimestampLike | string;
  manualPendingPartBy?: string | null;
  scheduledShipDate?: string;
  rejectionReason?: string;
  waitingApprovalMs?: number;
  waitingApprovalStartedAt?: TimestampLike | string;
  techQueuedAt?: TimestampLike | string;
  assignedAt?: TimestampLike | string;
  completedAt?: TimestampLike | string;
  cancelledAt?: TimestampLike | string;
  closedAt?: TimestampLike | string;
  createdAt?: TimestampLike | string;
  updatedAt?: TimestampLike | string;
  [key: string]: unknown;
}

export const FINISHED_STATUSES = [
  'Completed',
  'Void',
  'Closed',
  'Ready to Pickup',
  'Ready to Ship',
  'Shipped to Store',
  'Arrived at Store',
  'Shipped to Customer',
];

export const WORKSHOP_STATUSES = [
  'In Queue',
  'On Check',
  'Waiting Sparepart',
  'Approved - Ready to Repair',
  'In Repair',
];

export const NOT_BILLED_COST_STATUSES = ['Awaiting Approval', 'Offer Rejected', 'Needs Pricing', 'Rejected'];

export const PRO_PRODUCT_RE =
  /\b(l1|s1|f1|t4|t8|b1|b2|sub1|sub2|ma12|msa12|panaray|designmax|freespace|powerspace|controlspace|showmatch|packlite|videobar)\b/i;

export type ServiceCategory = 'CE' | 'PRO' | 'BRV';

export function toDateObj(val: unknown): Date | null {
  if (!val) return null;
  if (typeof val === 'object' && val !== null) {
    const ts = val as TimestampLike;
    if (typeof ts.toDate === 'function') return ts.toDate();
    if (typeof ts._seconds === 'number') return new Date(ts._seconds * 1000);
    if (typeof ts.seconds === 'number') return new Date(ts.seconds * 1000);
  }
  const d = val instanceof Date ? val : new Date(String(val));
  return isNaN(d.getTime()) ? null : d;
}

export function inferServiceCategory(t: Partial<ServiceTicketRecord>): ServiceCategory {
  const rawCat = String(t?.productCategory || '').trim().toUpperCase();
  const brand = String(t?.brand || '').trim().toLowerCase();
  if (brand === 'breville' || rawCat.includes('BREVILLE') || rawCat === 'BRV') {
    return 'BRV';
  }
  if (rawCat === 'PRO' || rawCat.includes('PRO')) return 'PRO';
  if (rawCat === 'CE') return 'CE';
  return PRO_PRODUCT_RE.test(String(t?.productName || '')) ? 'PRO' : 'CE';
}

export function isTicketDone(t: ServiceTicketRecord): boolean {
  return !isCancelledTicket(t) && !!t?.status && FINISHED_STATUSES.includes(t.status);
}

/**
 * Tiket yang masih berada di antrean masuk / belum diambil teknisi
 * (tidak tumpang tindih dengan Pending Sparepart atau Waiting Approval).
 */
export function isTicketPendingQueue(t: Partial<ServiceTicketRecord>): boolean {
  if (!t || isTicketDone(t as ServiceTicketRecord) || isCancelledTicket(t)) return false;
  if (isTicketPendingPart(t as ServiceTicketRecord) || isTicketWaitingApproval(t)) return false;
  const status = String(t.status || '');
  if (status === 'In Queue') return true;
  return (
    !t.agentEmail &&
    !t.agentName &&
    !['In Transit to Center', 'Completed', 'Waiting Pricing', 'Approved - Ready to Repair', 'In Repair', 'Cancel Perbaikan'].includes(status)
  );
}

export function isTicketVoid(t: ServiceTicketRecord): boolean {
  return !!(t?.voidCheck || t?.status === 'Void');
}

export function isTicketWaitingApproval(t: Partial<ServiceTicketRecord>): boolean {
  if (!t || isCancelledTicket(t)) return false;
  if (t.status && FINISHED_STATUSES.includes(t.status)) return false;
  return t.status === 'Waiting Approval' || t.costStatus === 'Awaiting Approval';
}

/** Menunggu Admin mengajukan harga (di luar Pending Sparepart, Waiting Approval, dan Pending Queue). */
export function isTicketWaitingPricing(t: ServiceTicketRecord): boolean {
  if (!t || isTicketDone(t) || isCancelledTicket(t)) return false;
  if (isTicketPendingPart(t) || isTicketWaitingApproval(t) || isTicketPendingQueue(t)) return false;
  return t.status === 'Waiting Pricing' || t.costStatus === 'Needs Pricing';
  // Catatan: Pending Sparepart yang juga butuh harga tetap dihitung di baris Pending Sparepart.
}

export const PRE_SERVICE_STATUSES = new Set(['Consultation', 'Awaiting Device']);
const FINAL_CANCEL_RETURN_STATUSES = new Set(['Cancelled', ...FINISHED_STATUSES]);

/**
 * Tiket yang masuk perhitungan Summary Service & daftar belum 100% selesai:
 * - Mengecualikan tiket hasil merge & tahap pre-service (Consultation, Awaiting Device).
 * - Mengecualikan tiket yang sudah final Cancelled (atau isCancelled yang unitnya sudah siap ambil/dikirim).
 * - Tetap menyertakan Cancel Perbaikan, Waiting Cancel, & Cancelled - Pending Payment karena unit masih ditangani tim kita.
 */
export function isSummaryIncludedTicket(t: Partial<ServiceTicketRecord>): boolean {
  if (!t || t.mergedIntoTicketId) return false;
  const status = String(t.status || '');
  if (PRE_SERVICE_STATUSES.has(status)) return false;
  if (status === 'Cancelled') return false;
  if (t.isCancelled && FINAL_CANCEL_RETURN_STATUSES.has(status)) return false;
  return true;
}

export function isTicketPendingPart(t: ServiceTicketRecord): boolean {
  if (!t || isTicketDone(t) || isCancelledTicket(t)) return false;
  return (
    isPartApprovalPending(t) ||
    t.status === 'Waiting Sparepart' ||
    !!t.partDiscontinued ||
    !!t.manualPendingPart
  );
}

export interface PendingPartReason {
  code: 'OUT_OF_STOCK' | 'WAREHOUSE_PENDING' | 'WAITING_SPAREPART' | 'DISCONTINUED' | 'MANUAL';
  label: string;
  detail?: string;
}

export function getPendingPartReasons(t: Partial<ServiceTicketRecord>): PendingPartReason[] {
  const reasons: PendingPartReason[] = [];
  if (!t) return reasons;
  const partItems = Array.isArray(t.partApproval?.items)
    ? t.partApproval.items.map(i => `${i.name || ''}${i.qty && i.qty > 1 ? ` x${i.qty}` : ''}`).filter(Boolean).join(', ')
    : '';
  if (isPartApprovalPending(t)) {
    if (t.partApproval?.status === 'OUT_OF_STOCK') {
      reasons.push({ code: 'OUT_OF_STOCK', label: 'Gudang: Stok Kosong', detail: partItems || undefined });
    } else {
      reasons.push({ code: 'WAREHOUSE_PENDING', label: 'Gudang: Tunggu ACC', detail: partItems || undefined });
    }
  }
  if (t.status === 'Waiting Sparepart') {
    reasons.push({ code: 'WAITING_SPAREPART', label: 'Status: Waiting Sparepart' });
  }
  if (t.partDiscontinued) {
    reasons.push({ code: 'DISCONTINUED', label: 'Part Discontinued', detail: String(t.partDiscontinuedNote || '') || undefined });
  }
  if (t.manualPendingPart) {
    reasons.push({ code: 'MANUAL', label: 'Ditautkan Manual', detail: String(t.manualPendingPartNote || '') || undefined });
  }
  return reasons;
}

/**
 * Menghitung durasi penyelesaian servis (dalam hari, inklusif +1 sesuai rumus `Y - B + 1` di GSheet).
 */
export function getProgressDays(t: ServiceTicketRecord): number | null {
  const start = toDateObj(t?.createdAt || t?.updatedAt);
  const end = toDateObj(invoiceDateOf(t) || (isTicketDone(t) ? t?.updatedAt : null));
  if (!start || !end) return null;
  const startDay = new Date(start.getFullYear(), start.getMonth(), start.getDate()).getTime();
  const endDay = new Date(end.getFullYear(), end.getMonth(), end.getDate()).getTime();
  const diffDays = Math.round((endDay - startDay) / 86_400_000) + 1;
  return diffDays > 0 ? diffDays : null;
}

export interface SummaryRowVM {
  label: string;
  level: 'primary' | 'sub' | 'footer';
  months: (number | string | null)[];
  ytd: number | string | null;
}

export interface SummarySectionVM {
  category: ServiceCategory;
  monthLabels: string[];
  rows: SummaryRowVM[];
}

export interface SummaryTechRowVM {
  name: string;
  months: number[];
  total: number;
  isTotal?: boolean;
  isBalance?: boolean;
}

export interface SummaryTechTableVM {
  title: string;
  monthLabels: string[];
  rows: SummaryTechRowVM[];
}

export interface SummaryDashboardDataVM {
  sourceLabel: string;
  spreadsheetId?: string;
  fetchedAt: string;
  monthLabels: string[];
  sections: SummarySectionVM[];
  overallStats: {
    totalInbound: number | null;
    avgPerMonth: number | null;
    avgPer20Days: number | null;
    targetPerTech: number | null;
    monthlyFinishPct: (string | null)[];
  };
  technicianTables: SummaryTechTableVM[];
}

const MONTH_SHORT_EN = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONTH_FULL_ID = [
  'JANUARI', 'FEBRUARI', 'MARET', 'APRIL', 'MEI', 'JUNI',
  'JULI', 'AGUSTUS', 'SEPTEMBER', 'OKTOBER', 'NOVEMBER', 'DESEMBER',
];

/**
 * Menghitung tabel Summary Service (CE, PRO, BRV + Teknisi) langsung dari tiket Firestore
 * menggunakan aturan yang identik dengan template Google Sheets.
 */
export function buildSummaryFromTickets(tickets: ServiceTicketRecord[], year: number): SummaryDashboardDataVM {
  const monthLabels = MONTH_SHORT_EN.map(m => `${m} ${year}`);
  // Hanya tiket yang sudah masuk service center & bukan Consultation / Awaiting Device / Cancelled
  const activeTickets = tickets.filter(isSummaryIncludedTicket);

  const ticketsByYear = activeTickets.filter(t => {
    const d = toDateObj(t.createdAt || t.updatedAt);
    return d && d.getFullYear() === year;
  });

  const categories: ServiceCategory[] = ['CE', 'PRO', 'BRV'];
  const sections: SummarySectionVM[] = categories.map(cat => {
    const catTickets = ticketsByYear.filter(t => inferServiceCategory(t) === cat);
    const buckets: ServiceTicketRecord[][] = Array.from({ length: 12 }, () => []);
    for (const t of catTickets) {
      const d = toDateObj(t.createdAt || t.updatedAt);
      if (d) buckets[d.getMonth()].push(t);
    }

    const countMonth = (fn: (t: ServiceTicketRecord) => boolean) => buckets.map(list => list.filter(fn).length);
    const sumArr = (arr: number[]) => arr.reduce((a, b) => a + b, 0);

    const totalInbound = buckets.map(list => list.length);
    const inboundLocal = countMonth(t => t.unitOrigin !== 'LN');
    const inboundOverseas = countMonth(t => t.unitOrigin === 'LN');

    const warranty = countMonth(t => !!t.isWarranty);
    const replace = countMonth(t => !!t.isWarranty && !!t.isExchange);
    const serviceParts = warranty.map((w, i) => Math.max(0, w - replace[i]));

    const nonWarranty = countMonth(t => !t.isWarranty);
    const voidArr = countMonth(t => !t.isWarranty && isTicketVoid(t));
    const repairable = nonWarranty.map((nw, i) => Math.max(0, nw - voidArr[i]));

    const completed = countMonth(t => isTicketDone(t));
    // Selesai dikerjakan tapi harga belum diajukan: tetap dihitung Completed, ditampilkan terpisah supaya tidak terlewat ditagih.
    const unbilled = countMonth(t => t.status === 'Completed' && t.costStatus === 'Needs Pricing' && !t.voidCheck && !t.partDiscontinued);
    const pendingQueue = countMonth(t => isTicketPendingQueue(t));
    const waitingApproval = countMonth(
      t => !isTicketDone(t) && !isCancelledTicket(t) && !isTicketPendingPart(t) && isTicketWaitingApproval(t)
    );
    const pendingSparepart = countMonth(t => !isTicketDone(t) && !isCancelledTicket(t) && isTicketPendingPart(t));
    const waitingPricing = countMonth(isTicketWaitingPricing);
    const onProcessPricing = countMonth(
      t =>
        !isTicketDone(t) &&
        !isTicketWaitingPricing(t) &&
        !isTicketPendingQueue(t) &&
        !( !isCancelledTicket(t) && isTicketPendingPart(t) ) &&
        !( !isCancelledTicket(t) && !isTicketPendingPart(t) && isTicketWaitingApproval(t) )
    );
    const returnArr = countMonth(t => !!t.isRepeatEntry);

    const avgDays = buckets.map(list => {
      const days = list.map(getProgressDays).filter((n): n is number => n !== null && n > 0);
      if (days.length === 0) return '0.0';
      return (days.reduce((a, b) => a + b, 0) / days.length).toFixed(1);
    });
    const allDays = catTickets.map(getProgressDays).filter((n): n is number => n !== null && n > 0);
    const ytdAvgDay = allDays.length > 0 ? (allDays.reduce((a, b) => a + b, 0) / allDays.length).toFixed(1) : '0.0';

    const pctFinish = totalInbound.map((tot, i) =>
      tot > 0 ? `${((completed[i] / tot) * 100).toFixed(1)}%` : '0.0%'
    );
    const ytdTot = sumArr(totalInbound);
    const ytdComp = sumArr(completed);
    const ytdFinish = ytdTot > 0 ? `${((ytdComp / ytdTot) * 100).toFixed(1)}%` : '0.0%';

    const rows: SummaryRowVM[] = [
      { label: 'Total Inbound', level: 'primary', months: totalInbound, ytd: ytdTot },
      { label: '  - Inbound Local', level: 'sub', months: inboundLocal, ytd: sumArr(inboundLocal) },
      { label: '  - Inbound Overseas', level: 'sub', months: inboundOverseas, ytd: sumArr(inboundOverseas) },
      { label: 'Service Warranty', level: 'primary', months: warranty, ytd: sumArr(warranty) },
      { label: '  - Replace', level: 'sub', months: replace, ytd: sumArr(replace) },
      { label: '  - Service Parts', level: 'sub', months: serviceParts, ytd: sumArr(serviceParts) },
      { label: 'Service Non Warranty', level: 'primary', months: nonWarranty, ytd: sumArr(nonWarranty) },
      { label: '  - Void', level: 'sub', months: voidArr, ytd: sumArr(voidArr) },
      { label: '  - Repairable', level: 'sub', months: repairable, ytd: sumArr(repairable) },
      { label: 'Completed', level: 'primary', months: completed, ytd: ytdComp },
      { label: '  - Belum Ditagih', level: 'sub', months: unbilled, ytd: sumArr(unbilled) },
      { label: 'Pending Queue', level: 'sub', months: pendingQueue, ytd: sumArr(pendingQueue) },
      { label: 'Waiting Approval', level: 'sub', months: waitingApproval, ytd: sumArr(waitingApproval) },
      { label: 'Pending Sparepart', level: 'sub', months: pendingSparepart, ytd: sumArr(pendingSparepart) },
      { label: 'Waiting Pricing (Admin)', level: 'sub', months: waitingPricing, ytd: sumArr(waitingPricing) },
      { label: 'On Process / Pricing', level: 'sub', months: onProcessPricing, ytd: sumArr(onProcessPricing) },
      { label: 'Return', level: 'sub', months: returnArr, ytd: sumArr(returnArr) },
      { label: 'Avg Service Day (Sparepart Ready)', level: 'footer', months: avgDays, ytd: ytdAvgDay },
      { label: '% Finish', level: 'footer', months: pctFinish, ytd: ytdFinish },
    ];

    return { category: cat, monthLabels, rows };
  });

  // Combined summary stats
  const monthlyTotals = Array.from({ length: 12 }, (_, m) =>
    sections.reduce((s, sec) => s + Number(sec.rows.find(r => r.label.trim() === 'Total Inbound')?.months[m] || 0), 0)
  );
  const monthlyCompleted = Array.from({ length: 12 }, (_, m) =>
    sections.reduce((s, sec) => s + Number(sec.rows.find(r => r.label.trim() === 'Completed')?.months[m] || 0), 0)
  );
  const monthlyFinishPct = monthlyTotals.map((tot, m) =>
    tot > 0 ? `${((monthlyCompleted[m] / tot) * 100).toFixed(1)}%` : '0.0%'
  );
  const activeMonthsCount = Math.max(1, monthlyTotals.filter(n => n > 0).length);
  const totalInboundAll = monthlyTotals.reduce((a, b) => a + b, 0);
  const avgPerMonth = totalInboundAll > 0 ? Number((totalInboundAll / activeMonthsCount).toFixed(2)) : 0;
  const avgPer20Days = avgPerMonth > 0 ? Number((avgPerMonth / 20).toFixed(2)) : 0;
  const targetPerTech = avgPer20Days > 0 ? Number((avgPer20Days / 5).toFixed(2)) : 0;

  // Build technician breakdown tables (CE & PRO vs BRV)
  const buildTechTable = (
    title: string,
    filterFn: (t: ServiceTicketRecord) => boolean,
    normalizeTech?: (raw: string) => string | null
  ): SummaryTechTableVM => {
    const map = new Map<string, number[]>();
    const subset = ticketsByYear.filter(filterFn);
    for (const t of subset) {
      const rawTech = (t.agentName || (t.agentEmail ? String(t.agentEmail).split('@')[0] : '')).trim().toUpperCase();
      const tech = normalizeTech ? normalizeTech(rawTech) : rawTech;
      if (!tech) continue;
      const d = toDateObj(t.createdAt || t.updatedAt);
      if (!d) continue;
      const arr = map.get(tech) || Array(12).fill(0);
      arr[d.getMonth()]++;
      map.set(tech, arr);
    }

    const techRows: SummaryTechRowVM[] = Array.from(map.entries())
      .map(([name, months]) => ({
        name,
        months,
        total: months.reduce((a, b) => a + b, 0),
      }))
      .sort((a, b) => b.total - a.total);

    const monthTotals = Array.from({ length: 12 }, (_, m) => subset.filter(t => toDateObj(t.createdAt || t.updatedAt)?.getMonth() === m).length);
    const assignedTotals = Array.from({ length: 12 }, (_, m) => techRows.reduce((s, r) => s + r.months[m], 0));
    const balanceRow: SummaryTechRowVM = {
      name: 'Unassigned / Selisih',
      months: monthTotals.map((tot, m) => tot - assignedTotals[m]),
      total: subset.length - techRows.reduce((s, r) => s + r.total, 0),
      isBalance: true,
    };

    return {
      title,
      monthLabels: MONTH_FULL_ID,
      rows: [
        ...techRows,
        {
          name: 'Total Inbound',
          months: monthTotals,
          total: subset.length,
          isTotal: true,
        },
        balanceRow,
      ],
    };
  };

  return {
    sourceLabel: `Live App (Firestore · ${year})`,
    fetchedAt: new Date().toISOString(),
    monthLabels,
    sections,
    overallStats: {
      totalInbound: totalInboundAll,
      avgPerMonth,
      avgPer20Days,
      targetPerTech,
      monthlyFinishPct,
    },
    technicianTables: [
      buildTechTable('Total yang diservice oleh teknisi CE & PRO', t => inferServiceCategory(t) !== 'BRV'),
      buildTechTable(
        'Teknisi BRV',
        t => inferServiceCategory(t) === 'BRV',
        raw => {
          if (!raw) return null;
          if (raw.includes('HERLAMBANG')) return null;
          if (raw.includes('TRI') || raw.includes('DUL')) return 'TRI / DUL';
          return raw;
        }
      ),
    ],
  };
}

export function getTicketRevenue(t: ServiceTicketRecord): number {
  if (isCancelledTicket(t)) return Number(t.cancelFee) || 0;
  if (t.costStatus && NOT_BILLED_COST_STATUSES.includes(t.costStatus)) return 0;
  return billedRepairAmount(t);
}
