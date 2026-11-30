import {
  billedRepairAmount,
  buildServiceInvoice,
  createdMonthKey,
  invoiceDateOf,
  invoiceIssuedDateOf,
  invoiceIssuedMonthKey,
  invoiceMonthKey,
  isBillable,
  isCancelledTicket,
} from '@/lib/serviceBilling';
import { formatTicketForExcel, TICKET_EXCEL_COL_WIDTHS } from '@/lib/ticketExportHelper';
import { csExportRow, techExportRow } from '@/lib/teamPerformanceExport';
import { getTicketAgeDays, isSLABreached } from '@/lib/slaCheck';
import { BOSE_SYMPTOM_CODES, matchBoseSymptomCode } from '@/lib/boseSymptomCodes';
import {
  FINISHED_STATUSES,
  PRO_PRODUCT_RE,
  inferServiceCategory,
  isTicketDone,
  isTicketVoid,
  toDateObj,
  type ServiceTicketRecord,
  type SummaryDashboardDataVM,
} from '@/lib/serviceSummaryMetrics';

export type ReportColumnAlign = 'left' | 'right' | 'center';

export interface ReportColumnDef {
  key: string;
  label: string;
  align?: ReportColumnAlign;
  width?: number;
}

export interface ReportSummaryStat {
  label: string;
  value: string;
  tone?: 'default' | 'emerald' | 'amber' | 'rose' | 'blue';
}

export interface BuiltReportDataset {
  columns: ReportColumnDef[];
  rows: Array<Record<string, string | number>>;
  summaryStats: ReportSummaryStat[];
  sheetName: string;
  fileName: string;
  extraSheets?: Array<{
    sheetName: string;
    rows: Array<Record<string, string | number>>;
    colWidths?: Array<{ wch: number }>;
  }>;
}

const CONSULTATION_ONLY_STATUSES = new Set(['Consultation', 'Awaiting Device']);

function formatSlashDate(d: Date | null): string {
  if (!d) return '';
  return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`;
}

/**
 * Memetakan produk & kategori ke 6 pilihan resmi dropdown Product Family Principal Bose:
 * Audio for Video | Headphones | Speakers | Professional | Wellness | Wearables
 */
function inferPrincipalFamily(productName: string, category: string): string {
  const name = productName.toLowerCase();
  if (category === 'PRO' || PRO_PRODUCT_RE.test(name)) return 'Professional';
  if (/\b(sleepbuds?|sleep\s?buds?|hearphones?|wellness)\b/i.test(name)) return 'Wellness';
  if (/\b(frames|wearables?|soundwear|tempo|tenors?|soprano|rondo|alto)\b/i.test(name)) return 'Wearables';
  if (/\b(soundbars?|smart ultra|tv speaker|cine|lifestyle|solo\s?\d+|bass module|acoustimass|videowave|surround|virtually invisible)\b/i.test(name)) {
    return 'Audio for Video';
  }
  if (/\b(earbuds?|ultra open|sport open|sport earbuds?|soundsport|freestyle|headphones?|quietcomfort|qc\s?\d*|nc\s?700|700|ae2|oe2|ie2|mie2|soundtrue|triport|aviation|a20|a30|ahx|ear\s?cushion)\b/i.test(name)) {
    return 'Headphones';
  }
  return 'Speakers';
}

function extractMaterialCodes(t: ServiceTicketRecord): string[] {
  const codes: string[] = [];
  const add = (val: unknown) => {
    const s = String(val || '').trim();
    if (s && !codes.includes(s)) codes.push(s);
  };
  const walk = (arr: unknown) => {
    if (!Array.isArray(arr)) return;
    for (const item of arr) {
      if (typeof item === 'string') add(item);
      else if (item && typeof item === 'object') {
        const obj = item as Record<string, unknown>;
        add(obj.partNumber || obj.sku || obj.productId || obj.name);
      }
    }
  };
  walk(t.partApprovedItems);
  walk(t.neededSpareparts);
  if (codes.length === 0) {
    walk(t.costDetails);
  }
  return codes.slice(0, 8);
}

/**
 * 1. Laporan Principal Bose (format sheet `Services` pada template Principal).
 * Hanya tiket yang benar-benar masuk proses servis & sudah selesai/closed (tiket konsultasi saja tidak masuk).
 */
export function buildPrincipalReport(
  tickets: ServiceTicketRecord[],
  monthKey: string,
  dateBasis: 'selesai' | 'masuk',
  brandFilter: string
): BuiltReportDataset {
  const closedSet = new Set(FINISHED_STATUSES);
  const filtered = tickets
    .filter(t => !t.mergedIntoTicketId)
    .filter(t => brandFilter === 'All' || t.brand === brandFilter)
    .filter(t => {
      const status = String(t.status || '');
      if (isCancelledTicket(t) || CONSULTATION_ONLY_STATUSES.has(status)) return false;
      return closedSet.has(status);
    })
    .filter(t => {
      if (!monthKey) return true;
      return dateBasis === 'masuk' ? createdMonthKey(t) === monthKey : invoiceMonthKey(t) === monthKey;
    })
    .sort((a, b) => (toDateObj(a.createdAt)?.getTime() || 0) - (toDateObj(b.createdAt)?.getTime() || 0));

  let autoHighOrSaved = 0;
  let lowConfidenceCnt = 0;
  const auditRows: Array<Record<string, string | number>> = [];

  const rows = filtered.map((t, idx) => {
    const received = toDateObj(t.createdAt || t.updatedAt);
    const complete = invoiceDateOf(t) || toDateObj(t.updatedAt);
    const cat = inferServiceCategory(t);
    const productName = String(t.productName || '').trim();
    const snRef = t.snReference as { sn?: string } | undefined;
    const sn = t.serialNumber && t.serialNumber !== '-' ? String(t.serialNumber) : String(snRef?.sn || '');
    const materials = extractMaterialCodes(t);
    const serviceOutcome = isTicketVoid(t) ? 'VOID' : t.isExchange ? 'REPLACE' : 'REPAIR';
    const symptomMatch = matchBoseSymptomCode(t);

    if (symptomMatch.confidence === 'low') lowConfidenceCnt++;
    else autoHighOrSaved++;

    auditRows.push({
      No: idx + 1,
      'Ticket ID': t.id,
      'Product Name': productName.toUpperCase(),
      'Keluhan Customer': String(t.issueSummary || t.issue || '').trim() || '-',
      'Diagnosa / Catatan Teknisi': String(t.techNotes || t.voidReason || '').trim() || '-',
      'Product Symptom (Principal Code)': symptomMatch.code,
      'Arti Indonesia': symptomMatch.labelId,
      'Sumber Mapping':
        symptomMatch.source === 'saved'
          ? 'Disimpan di Tiket'
          : symptomMatch.source === 'auto'
          ? `Auto-Match (${symptomMatch.confidence === 'high' ? 'Tinggi' : 'Sedang'})`
          : 'Default (Cek Manual)',
      'Kata Kunci Cocok': symptomMatch.matchedTerms.join(', ') || '-',
    });

    return {
      'Account Number': idx + 1,
      'Product Received': formatSlashDate(received),
      'Service Complete': formatSlashDate(complete),
      'Product Serial Number': sn,
      'Product Family': inferPrincipalFamily(productName, cat),
      'Product Name': productName.toUpperCase(),
      'Product Symptom': symptomMatch.code,
      'Type': t.unitOrigin === 'LN' ? 'LN' : t.isWarranty ? 'W' : 'NW',
      'Service': serviceOutcome,
      'Material': materials[0] || '',
      'Material used #2': materials[1] || '',
      'Material used #3': materials[2] || '',
      'Material used #4': materials[3] || '',
      'Material used #5': materials[4] || '',
      'Material used #6': materials[5] || '',
      'Material used #7': materials[6] || '',
      'Material used #8': materials[7] || '',
      '2nd Time In': t.isRepeatEntry ? 'Yes' : '',
      'No Fault Found': t.noFaultFound ? 'Yes' : '',
    };
  });

  const warrantyCnt = filtered.filter(t => !!t.isWarranty).length;
  const replaceCnt = filtered.filter(t => !!t.isExchange).length;
  const voidCnt = filtered.filter(isTicketVoid).length;

  const columns: ReportColumnDef[] = [
    { key: 'Account Number', label: 'No', align: 'right', width: 6 },
    { key: 'Product Received', label: 'Product Received', width: 14 },
    { key: 'Service Complete', label: 'Service Complete', width: 14 },
    { key: 'Product Serial Number', label: 'Serial Number', width: 22 },
    { key: 'Product Family', label: 'Product Family', width: 16 },
    { key: 'Product Name', label: 'Product Name', width: 26 },
    { key: 'Product Symptom', label: 'Product Symptom (Code)', width: 34 },
    { key: 'Type', label: 'Type (W/NW)', align: 'center', width: 10 },
    { key: 'Service', label: 'Service', align: 'center', width: 12 },
    { key: 'Material', label: 'Material #1', width: 16 },
    { key: 'Material used #2', label: 'Material #2', width: 14 },
    { key: 'Material used #3', label: 'Material #3', width: 14 },
    { key: '2nd Time In', label: '2nd Time In', align: 'center', width: 12 },
    { key: 'No Fault Found', label: 'No Fault Found', align: 'center', width: 14 },
  ];

  const symptomRefRows = BOSE_SYMPTOM_CODES.map((c, idx) => ({
    No: idx + 1,
    'Symptom Code (Principal)': c.code,
    'Penjelasan Indonesia': c.labelId,
    'Kata Kunci Auto-Match': [...(c.strongPhrases || []).slice(0, 4), ...c.keywords.slice(0, 6)].join(', '),
  }));

  return {
    columns,
    rows,
    summaryStats: [
      { label: 'Total Unit Selesai', value: String(rows.length), tone: 'blue' },
      { label: 'Symptom Cocok Auto/Tersimpan', value: String(autoHighOrSaved), tone: 'emerald' },
      { label: 'Perlu Cek Symptom', value: String(lowConfidenceCnt), tone: lowConfidenceCnt > 0 ? 'amber' : 'emerald' },
      { label: 'Garansi (W) / Replace / Void', value: `${warrantyCnt} / ${replaceCnt} / ${voidCnt}`, tone: 'default' },
    ],
    sheetName: 'Services',
    fileName: `Principal_Bose_Services_${brandFilter}_${monthKey || 'Semua_Waktu'}.xlsx`,
    extraSheets: [
      ...(auditRows.length > 0
        ? [{
            sheetName: 'Audit Mapping Symptom',
            rows: auditRows,
            colWidths: [{ wch: 6 }, { wch: 16 }, { wch: 28 }, { wch: 36 }, { wch: 36 }, { wch: 36 }, { wch: 36 }, { wch: 22 }, { wch: 26 }],
          }]
        : []),
      {
        sheetName: 'Daftar Symptom Codes',
        rows: symptomRefRows,
        colWidths: [{ wch: 6 }, { wch: 40 }, { wch: 46 }, { wch: 48 }],
      },
    ],
  };
}

/**
 * 2. Master / Open / Archive Tickets (33 kolom standar, atau Open dengan Umur & SLA).
 */
export function buildTicketScopeReport(
  tickets: ServiceTicketRecord[],
  scope: 'all' | 'open' | 'archive',
  monthKey: string,
  dateBasis: 'selesai' | 'masuk',
  brandFilter: string
): BuiltReportDataset {
  const base = tickets
    .filter(t => !t.mergedIntoTicketId)
    .filter(t => brandFilter === 'All' || t.brand === brandFilter)
    .filter(t => {
      if (scope === 'open') {
        return !isCancelledTicket(t) && !!t.status && !FINISHED_STATUSES.includes(t.status);
      }
      if (scope === 'archive') {
        return isCancelledTicket(t) || (!!t.status && FINISHED_STATUSES.includes(t.status));
      }
      return true;
    })
    .filter(t => {
      if (!monthKey) return true;
      return dateBasis === 'selesai' ? invoiceMonthKey(t) === monthKey : createdMonthKey(t) === monthKey;
    })
    .sort((a, b) => (toDateObj(b.createdAt || b.updatedAt)?.getTime() || 0) - (toDateObj(a.createdAt || a.updatedAt)?.getTime() || 0));

  const rows = base.map((t, idx) => {
    const formatted = formatTicketForExcel(t, idx) as Record<string, string | number>;
    if (scope === 'open') {
      return {
        ...formatted,
        'Umur Aktif (Hari)': getTicketAgeDays(t),
        'Status SLA': isSLABreached(t) ? 'BREACH SLA' : 'Aman',
      };
    }
    return formatted;
  });

  const columns: ReportColumnDef[] = [
    { key: 'No', label: 'No', align: 'right', width: 6 },
    { key: 'Ticket ID', label: 'Ticket ID', width: 16 },
    { key: 'No. Invoice', label: 'No. Invoice', width: 16 },
    { key: 'Tgl Masuk (Dibuat)', label: 'Tgl Masuk', width: 18 },
    { key: 'Tgl Selesai / Ditutup', label: 'Tgl Selesai', width: 22 },
    { key: 'Status Terakhir', label: 'Status', width: 18 },
    { key: 'Pelanggan', label: 'Pelanggan', width: 22 },
    { key: 'Merk', label: 'Merk', width: 12 },
    { key: 'Perangkat', label: 'Perangkat', width: 24 },
    { key: 'Toko/Cabang', label: 'Cabang', width: 14 },
    { key: 'Teknisi Penanggung Jawab', label: 'Teknisi', width: 18 },
    { key: 'Total Tagihan / Pendapatan (Rp)', label: 'Tagihan (Rp)', align: 'right', width: 20 },
    { key: 'Status Pembayaran', label: 'Pembayaran', width: 20 },
    ...(scope === 'open'
      ? [
          { key: 'Umur Aktif (Hari)', label: 'Umur (Hari)', align: 'right' as const, width: 12 },
          { key: 'Status SLA', label: 'SLA', align: 'center' as const, width: 14 },
        ]
      : []),
  ];

  const slaCount = base.filter(isSLABreached).length;
  const doneCount = base.filter(isTicketDone).length;
  const totalBill = base.reduce((s, t) => s + (isCancelledTicket(t) ? Number(t.cancelFee) || 0 : billedRepairAmount(t)), 0);

  const labelMap = {
    all: { sheet: 'Semua Tiket', file: 'Semua_Tiket_Service' },
    open: { sheet: 'Tiket Aktif Open', file: 'Tiket_Aktif_Open' },
    archive: { sheet: 'Arsip Tiket', file: 'Arsip_Tiket_Service' },
  }[scope];

  return {
    columns,
    rows,
    summaryStats:
      scope === 'open'
        ? [
            { label: 'Tiket Open', value: String(base.length), tone: 'amber' },
            { label: 'Breach SLA', value: String(slaCount), tone: 'rose' },
            { label: 'Belum Diambil Teknisi', value: String(base.filter(t => !t.agentEmail).length), tone: 'blue' },
          ]
        : [
            { label: 'Total Tiket', value: String(base.length), tone: 'blue' },
            { label: 'Selesai', value: String(doneCount), tone: 'emerald' },
            { label: 'Total Tagihan', value: `Rp ${totalBill.toLocaleString('id-ID')}`, tone: 'default' },
          ],
    sheetName: labelMap.sheet,
    fileName: `${labelMap.file}_${brandFilter}_${monthKey || 'Semua_Waktu'}.xlsx`,
    extraSheets: [],
  };
}

export { TICKET_EXCEL_COL_WIDTHS };

/**
 * 3. Summary Service Matrix Export (CE / PRO / BRV + Rekap Teknisi).
 */
export function buildSummaryMatrixReport(summary: SummaryDashboardDataVM | null): BuiltReportDataset {
  if (!summary) {
    return {
      columns: [
        { key: 'Kategori', label: 'Kategori', width: 10 },
        { key: 'Metrik', label: 'Metrik', width: 32 },
      ],
      rows: [],
      summaryStats: [{ label: 'Status', value: 'Data belum tersedia', tone: 'amber' }],
      sheetName: 'Summary Service',
      fileName: 'Summary_Service_Bulanan.xlsx',
    };
  }

  const mLabels = summary.monthLabels;
  const rows: Array<Record<string, string | number>> = [];

  summary.sections.forEach(sec => {
    sec.rows.forEach(r => {
      const rowObj: Record<string, string | number> = {
        Kategori: sec.category,
        Metrik: r.label.trim(),
      };
      mLabels.forEach((ml, idx) => {
        const val = r.months[idx];
        rowObj[ml] = val === null || val === undefined ? '-' : val;
      });
      rowObj['Total / YTD'] = r.ytd === null || r.ytd === undefined ? '-' : r.ytd;
      rows.push(rowObj);
    });
  });

  const techRows: Array<Record<string, string | number>> = [];
  summary.technicianTables.forEach(tbl => {
    tbl.rows.forEach(tr => {
      const obj: Record<string, string | number> = {
        Kelompok: tbl.title,
        Teknisi: tr.name,
      };
      tbl.monthLabels.forEach((ml, idx) => {
        obj[ml] = tr.months[idx] ?? 0;
      });
      obj['TOTAL'] = tr.total;
      techRows.push(obj);
    });
  });

  const columns: ReportColumnDef[] = [
    { key: 'Kategori', label: 'Kategori', width: 8 },
    { key: 'Metrik', label: 'Metrik', width: 32 },
    ...mLabels.map(ml => ({ key: ml, label: ml, align: 'right' as const, width: 11 })),
    { key: 'Total / YTD', label: 'Total / YTD', align: 'right', width: 13 },
  ];

  return {
    columns,
    rows,
    summaryStats: [
      {
        label: 'Total Inbound Gabungan',
        value: summary.overallStats.totalInbound != null ? summary.overallStats.totalInbound.toLocaleString('id-ID') : '-',
        tone: 'blue',
      },
      {
        label: 'Rata-rata / Bulan',
        value: summary.overallStats.avgPerMonth != null ? String(summary.overallStats.avgPerMonth) : '-',
        tone: 'emerald',
      },
      {
        label: 'Sumber Data',
        value: summary.sourceLabel,
        tone: 'default',
      },
    ],
    sheetName: 'Summary Service',
    fileName: `Summary_Service_${new Date().toISOString().slice(0, 10)}.xlsx`,
    extraSheets: techRows.length > 0 ? [{ sheetName: 'Rekap Teknisi', rows: techRows }] : undefined,
  };
}

const STORE_SHORT_ALIASES: Record<string, string> = {
  pusat: 'PIK',
  pik: 'PIK',
  'bose-pik': 'PIK',
  sc_pik: 'PIK',
  'bose-the-hudson': 'HUDSON',
  hudson: 'HUDSON',
  'pascal-hyper-square': 'PASCAL',
  pascal: 'PASCAL',
  lodan: 'LODAN',
  'grand indonesia': 'GI',
  'plaza indonesia': 'PI',
  'pondok indah mall': 'PIM',
  'plaza senayan': 'PS',
  'mall of indonesia': 'MOI',
  'lippo mall puri': 'LMP',
  'summarecon mall bekasi': 'SMB',
  'summarecon mall serpong': 'SMS',
};

function shortStoreLabel(t: ServiceTicketRecord): string {
  const raw = String(t.location || t.storeLocation || t.originStore || 'PIK').trim();
  if (!raw) return 'PIK';
  const lower = raw.toLowerCase();
  if (STORE_SHORT_ALIASES[lower]) return STORE_SHORT_ALIASES[lower];
  const cleaned = raw.replace(/^bose\s+/i, '').trim();
  return STORE_SHORT_ALIASES[cleaned.toLowerCase()] || cleaned.toUpperCase();
}

function staffInitials(nameRaw: unknown): string {
  const words = String(nameRaw || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (words.length === 0) return '';
  if (words.length === 1) return words[0].slice(0, 3).toUpperCase();
  return words.map(w => w[0]).join('').slice(0, 3).toUpperCase();
}

function buildXeroReference(t: ServiceTicketRecord): string {
  const storeCode = shortStoreLabel(t);
  const picInit = staffInitials(t.agentName);
  const headerPart = picInit ? `${storeCode} / ${picInit}` : storeCode;
  const snRef = t.snReference as { sn?: string } | undefined;
  const sn = String(t.serialNumber || snRef?.sn || '').trim();
  const product = String(t.productName || '').trim();
  const unitPart = [
    product,
    sn && sn !== 'NO-SN' && sn !== '-' ? `SN ${sn}` : '',
  ]
    .filter(Boolean)
    .join(' ');
  const kelengkapan = String(t.kelengkapan || t.accessories || '').trim() || 'UNIT ONLY';
  const ticketTag = t.id ? `[${t.id}]` : '';

  return [headerPart, [ticketTag, unitPart].filter(Boolean).join(' '), kelengkapan]
    .filter(Boolean)
    .join(', ');
}

function roundTo(val: number, decimals: number): number {
  const factor = Math.pow(10, decimals);
  return Math.round((val + Number.EPSILON) * factor) / factor;
}

/**
 * 4. Export Sales Invoices XERO sesuai struktur SalesInvoices PT Prima Prestasi Indonesia,
 * dengan InvoiceNumber di kolom pertama dan Reference memuat kelengkapan unit.
 */
export function buildXeroInvoiceReport(
  tickets: ServiceTicketRecord[],
  monthKey: string,
  dateBasis: 'selesai' | 'masuk',
  brandFilter: string,
  assignedNumbers?: Record<string, string>
): { dataset: BuiltReportDataset; billableTicketIds: string[] } {
  const formatXeroDate = (d: Date) => {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Jakarta',
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
    }).formatToParts(d);
    const dd = parts.find(p => p.type === 'day')?.value || '01';
    const mm = parts.find(p => p.type === 'month')?.value || '01';
    const yyyy = parts.find(p => p.type === 'year')?.value || '2026';
    return `${dd}/${mm}/${yyyy}`;
  };

  const source = tickets
    .filter(t => !t.mergedIntoTicketId)
    .filter(t => isBillable(t) && !!invoiceIssuedDateOf(t))
    .filter(t => brandFilter === 'All' || t.brand === brandFilter)
    .filter(t => {
      if (!monthKey) return true;
      return dateBasis === 'selesai' ? invoiceIssuedMonthKey(t) === monthKey : createdMonthKey(t) === monthKey;
    })
    .sort((a, b) => (invoiceIssuedDateOf(a)?.getTime() || 0) - (invoiceIssuedDateOf(b)?.getTime() || 0));

  const rows: Array<Record<string, string | number>> = [];
  let totalAmount = 0;

  source.forEach(t => {
    const finishedDate = invoiceIssuedDateOf(t)!;
    const dateStr = formatXeroDate(finishedDate);
    const invoiceNumber = assignedNumbers?.[t.id] || String(t.invoiceNumber || t.id);
    const rawName = String(t.userName || t.guestName || t.userEmail || 'Pelanggan').trim();
    const phone = String(t.phone || t.userPhone || '').trim();
    const contactName = phone && !rawName.includes(phone) ? `${rawName} - ${phone}` : rawName;
    const rawEmail = String(t.userEmail || t.email || '').trim();
    const emailAddress =
      rawEmail && rawEmail.includes('@') && !/@(guest\.local|placeholder\.local|example\.com)$/i.test(rawEmail)
        ? rawEmail
        : '';
    const poAddress1 = String(t.customerAddress || t.address || '').trim();
    const poCity = String(t.city || '').trim();
    const reference = buildXeroReference(t);

    const cat = inferServiceCategory(t);
    const cancelled = isCancelledTicket(t);
    const dokuPaid = (t.dokuPayment as { status?: string } | undefined)?.status === 'PAID';
    const isPaid = Boolean(t.paymentConfirmed || dokuPaid || (cancelled && t.cancelFeePaid));
    const inv = buildServiceInvoice(t);
    totalAmount += inv.total;

    const paidAmount =
      inv.total <= 0
        ? 0
        : isPaid
        ? Number(t.paymentConfirmedAmount) > 0
          ? Math.min(inv.total, Number(t.paymentConfirmedAmount))
          : inv.total
        : 0;
    const dueAmount = Math.max(0, roundTo(inv.total - paidAmount, 2));
    const statusText = dueAmount === 0 && (isPaid || inv.total === 0) ? 'Paid' : 'Awaiting Payment';
    const sentText = t.invoiceEmailSentAt ? 'Sent' : 'Unsent';

    const items = inv.lines.map(l => {
      const nameLower = l.name.toLowerCase();
      const isServiceLine =
        l.productId?.toUpperCase() === 'SC' ||
        nameLower.includes('service charge') ||
        nameLower.includes('jasa') ||
        nameLower.includes('pembatalan') ||
        nameLower.includes('pengecekan');
      const fallbackCoa =
        cat === 'BRV'
          ? isServiceLine
            ? '4.00.16'
            : '4.00.15'
          : isServiceLine
          ? '4.00.04'
          : cat === 'PRO'
          ? '4.00.12'
          : '4.00.11';
      const accountCode = l.coaCode || fallbackCoa;
      const isExempt = accountCode === '1.06.03' || accountCode === '2.05.01';
      const tracking1 = t.isExchange ? 'Product (Service)' : isServiceLine ? 'Service' : 'Sparepart';
      const tracking2 =
        t.isWarranty || l.isFree
          ? cat === 'BRV'
            ? 'Warranty BRV'
            : cat === 'PRO'
            ? 'Warranty Pro'
            : 'Warranty CE'
          : 'Service';

      return {
        itemCode: l.productId || (isServiceLine ? 'SC' : ''),
        name: l.isFree ? `${l.name} (GRATIS - Garansi)` : l.name,
        unitPrice: Number(l.unitPrice) || 0,
        quantity: Number(l.qty || 1),
        isFree: l.isFree,
        accountCode,
        isExempt,
        tracking1,
        tracking2,
      };
    });

    const chargeableIndexes = items
      .map((it, idx) => (!it.isFree && it.unitPrice * it.quantity > 0 ? idx : -1))
      .filter(idx => idx >= 0);
    const chargeableGrossSum = chargeableIndexes.reduce(
      (sum, idx) => sum + items[idx].unitPrice * items[idx].quantity,
      0
    );

    let remainingDiscount = inv.discount;
    const lineMetrics = items.map((item, idx) => {
      const grossLine = item.unitPrice * item.quantity;
      const taxDivisor = item.isExempt ? 1 : 1.11;
      const unitAmount = roundTo(item.unitPrice / taxDivisor, 4);

      if (item.isFree) {
        return {
          unitAmount,
          discount: 100 as number | '',
          lineAmount: 0,
          taxAmount: 0,
          taxType: item.unitPrice > 0 ? (item.isExempt ? 'Tax Exempt' : 'PPN') : '',
        };
      }

      let lineDiscRp = 0;
      if (inv.discount > 0 && chargeableGrossSum > 0 && grossLine > 0) {
        const isLastChargeable = idx === chargeableIndexes[chargeableIndexes.length - 1];
        lineDiscRp = isLastChargeable
          ? remainingDiscount
          : Math.round((grossLine / chargeableGrossSum) * inv.discount);
        remainingDiscount = Math.max(0, remainingDiscount - lineDiscRp);
      }

      const netGross = Math.max(0, grossLine - lineDiscRp);
      const discountPct = lineDiscRp > 0 && grossLine > 0 ? roundTo((lineDiscRp / grossLine) * 100, 2) : '';
      const lineAmount = roundTo(netGross / taxDivisor, 2);
      const taxAmount = item.isExempt ? 0 : roundTo(lineAmount * 0.11, 2);

      return {
        unitAmount,
        discount: discountPct as number | '',
        lineAmount,
        taxAmount,
        taxType: grossLine > 0 ? (item.isExempt ? 'Tax Exempt' : 'PPN') : '',
      };
    });

    const taxTotal = roundTo(
      lineMetrics.reduce((sum, m) => sum + m.taxAmount, 0),
      2
    );

    items.forEach((item, idx) => {
      const m = lineMetrics[idx];
      rows.push({
        InvoiceNumber: invoiceNumber,
        ContactName: contactName,
        EmailAddress: emailAddress,
        POAddressLine1: poAddress1,
        POAddressLine2: '',
        POAddressLine3: '',
        POAddressLine4: '',
        POCity: poCity,
        PORegion: '',
        POPostalCode: '',
        POCountry: '',
        SAAddressLine1: '',
        SAAddressLine2: '',
        SAAddressLine3: '',
        SAAddressLine4: '',
        SACity: '',
        SARegion: '',
        SAPostalCode: '',
        SACountry: '',
        Reference: reference,
        InvoiceDate: dateStr,
        DueDate: dateStr,
        PlannedDate: '',
        Total: roundTo(inv.total, 2),
        TaxTotal: taxTotal,
        InvoiceAmountPaid: roundTo(paidAmount, 2),
        InvoiceAmountDue: dueAmount,
        InventoryItemCode: item.itemCode,
        Description: item.name,
        Quantity: item.quantity,
        UnitAmount: m.unitAmount,
        Discount: m.discount,
        LineAmount: m.lineAmount,
        AccountCode: item.accountCode,
        TaxType: m.taxType,
        TaxAmount: m.taxAmount,
        TrackingName1: 'Product and Sparepart',
        TrackingOption1: item.tracking1,
        TrackingName2: 'Sales',
        TrackingOption2: item.tracking2,
        Currency: 'IDR',
        Type: 'Sales invoice',
        Sent: sentText,
        Status: statusText,
      });
    });
  });

  const columns: ReportColumnDef[] = [
    { key: 'InvoiceNumber', label: 'InvoiceNumber', width: 18 },
    { key: 'ContactName', label: 'ContactName', width: 28 },
    { key: 'EmailAddress', label: 'EmailAddress', width: 24 },
    { key: 'POAddressLine1', label: 'POAddressLine1', width: 22 },
    { key: 'POAddressLine2', label: 'POAddressLine2', width: 14 },
    { key: 'POAddressLine3', label: 'POAddressLine3', width: 14 },
    { key: 'POAddressLine4', label: 'POAddressLine4', width: 14 },
    { key: 'POCity', label: 'POCity', width: 14 },
    { key: 'PORegion', label: 'PORegion', width: 12 },
    { key: 'POPostalCode', label: 'POPostalCode', width: 12 },
    { key: 'POCountry', label: 'POCountry', width: 12 },
    { key: 'SAAddressLine1', label: 'SAAddressLine1', width: 14 },
    { key: 'SAAddressLine2', label: 'SAAddressLine2', width: 14 },
    { key: 'SAAddressLine3', label: 'SAAddressLine3', width: 14 },
    { key: 'SAAddressLine4', label: 'SAAddressLine4', width: 14 },
    { key: 'SACity', label: 'SACity', width: 12 },
    { key: 'SARegion', label: 'SARegion', width: 12 },
    { key: 'SAPostalCode', label: 'SAPostalCode', width: 12 },
    { key: 'SACountry', label: 'SACountry', width: 12 },
    { key: 'Reference', label: 'Reference', width: 46 },
    { key: 'InvoiceDate', label: 'InvoiceDate', width: 13 },
    { key: 'DueDate', label: 'DueDate', width: 13 },
    { key: 'PlannedDate', label: 'PlannedDate', width: 12 },
    { key: 'Total', label: 'Total', align: 'right', width: 15 },
    { key: 'TaxTotal', label: 'TaxTotal', align: 'right', width: 14 },
    { key: 'InvoiceAmountPaid', label: 'InvoiceAmountPaid', align: 'right', width: 16 },
    { key: 'InvoiceAmountDue', label: 'InvoiceAmountDue', align: 'right', width: 16 },
    { key: 'InventoryItemCode', label: 'InventoryItemCode', width: 16 },
    { key: 'Description', label: 'Description', width: 34 },
    { key: 'Quantity', label: 'Quantity', align: 'right', width: 10 },
    { key: 'UnitAmount', label: 'UnitAmount', align: 'right', width: 15 },
    { key: 'Discount', label: 'Discount', align: 'right', width: 10 },
    { key: 'LineAmount', label: 'LineAmount', align: 'right', width: 15 },
    { key: 'AccountCode', label: 'AccountCode', width: 12 },
    { key: 'TaxType', label: 'TaxType', width: 12 },
    { key: 'TaxAmount', label: 'TaxAmount', align: 'right', width: 14 },
    { key: 'TrackingName1', label: 'TrackingName1', width: 20 },
    { key: 'TrackingOption1', label: 'TrackingOption1', width: 16 },
    { key: 'TrackingName2', label: 'TrackingName2', width: 12 },
    { key: 'TrackingOption2', label: 'TrackingOption2', width: 14 },
    { key: 'Currency', label: 'Currency', width: 10 },
    { key: 'Type', label: 'Type', width: 14 },
    { key: 'Sent', label: 'Sent', width: 10 },
    { key: 'Status', label: 'Status', width: 18 },
  ];

  return {
    billableTicketIds: source.map(t => t.id),
    dataset: {
      columns,
      rows,
      summaryStats: [
        { label: 'Total Invoice', value: String(source.length), tone: 'blue' },
        { label: 'Total Baris Item', value: String(rows.length), tone: 'default' },
        { label: 'Total Nilai Tagihan', value: `Rp ${totalAmount.toLocaleString('id-ID')}`, tone: 'emerald' },
      ],
      sheetName: 'SalesInvoices',
      fileName: `SalesInvoices_XERO_${brandFilter}_${monthKey || 'Semua_Waktu'}.xlsx`,
    },
  };
}

/**
 * 5. Laporan Pembayaran & Piutang (Receivables).
 */
export function buildPaymentReport(
  tickets: ServiceTicketRecord[],
  mode: 'all' | 'unpaid',
  monthKey: string,
  brandFilter: string
): BuiltReportDataset {
  const preBilling = new Set(['Consultation', 'Awaiting Device', 'In Transit to Center', 'Waiting Pricing', 'Waiting Approval', 'Waiting Cancel']);
  const unbilledCost = new Set(['Needs Pricing', 'Awaiting Approval', 'Offer Rejected', 'Rejected']);

  const classified = tickets
    .filter(t => !t.mergedIntoTicketId && t.ticketType !== 'INTERNAL_STOCK_REPAIR')
    .filter(t => brandFilter === 'All' || t.brand === brandFilter)
    .filter(t => {
      if (!monthKey) return true;
      return createdMonthKey(t) === monthKey || invoiceMonthKey(t) === monthKey;
    })
    .map(t => {
      const status = String(t.status || '');
      const cancelled = isCancelledTicket(t);
      const isHandedOver = status === 'Closed' || status === 'Cancelled';
      const totalBill = cancelled ? Math.max(0, Number(t.cancelFee) || 0) : Math.max(0, billedRepairAmount(t));
      const paidByFlag = !!(t.paymentConfirmed || t.cancelFeePaid || t.paymentStatus === 'PAID');
      const rawPaid = Number(t.paymentConfirmedAmount) || 0;
      const recordedPaid = paidByFlag
        ? Math.max(rawPaid, totalBill > 0 && (t.cancelFeePaid || status === 'Closed') ? totalBill : rawPaid)
        : t.paymentStatus === 'PARTIAL'
        ? Math.max(0, rawPaid)
        : 0;
      const hasRealBill =
        totalBill > 0 &&
        (paidByFlag ||
          recordedPaid > 0 ||
          isHandedOver ||
          status === 'Cancelled - Pending Payment' ||
          (!preBilling.has(status) && !unbilledCost.has(String(t.costStatus || ''))));
      if (!hasRealBill && recordedPaid <= 0) return null;

      const isPartial = totalBill > 0 && recordedPaid > 0 && recordedPaid < totalBill && !isHandedOver;
      const isPaid = (paidByFlag && !isPartial) || (totalBill > 0 && recordedPaid >= totalBill);
      const effectivePaid = isPaid ? Math.max(recordedPaid, totalBill) : status === 'Closed' ? totalBill : recordedPaid;
      const outstanding = isPaid || isHandedOver ? 0 : Math.max(0, totalBill - recordedPaid);
      const doku = t.dokuPayment as { channelLabel?: string; env?: string } | undefined;
      const method = String(t.paymentMethod || doku?.channelLabel || (status === 'Closed' && !isPaid ? 'Serah Terima (Arsip)' : '-'));

      return {
        ticket: t,
        statusLabel: isHandedOver
          ? 'Lunas & Serah Terima'
          : isPaid
          ? 'Sudah Bayar (Belum Serah Terima)'
          : isPartial
          ? 'Bayar Sebagian'
          : 'Belum Lunas',
        totalBill,
        effectivePaid,
        outstanding,
        method,
        ageDays: getTicketAgeDays(t),
      };
    })
    .filter((x): x is NonNullable<typeof x> => x !== null)
    .filter(x => (mode === 'unpaid' ? x.outstanding > 0 : true))
    .sort((a, b) => (mode === 'unpaid' ? b.ageDays - a.ageDays : b.totalBill - a.totalBill));

  const rows = classified.map((c, idx) => ({
    'No': idx + 1,
    'Ticket ID': c.ticket.id,
    'No. Invoice': String(c.ticket.invoiceNumber || '-'),
    'Pelanggan': String(c.ticket.userName || c.ticket.guestName || c.ticket.userEmail || 'Pelanggan'),
    'Produk': String(c.ticket.productName || '-'),
    'Cabang': String(c.ticket.location || c.ticket.originStore || 'Pusat'),
    'Status Pembayaran': c.statusLabel,
    'Status Unit': String(c.ticket.status || '-'),
    'Total Tagihan (Rp)': c.totalBill,
    'Kas Masuk (Rp)': c.effectivePaid,
    'Sisa Piutang (Rp)': c.outstanding,
    'Metode Bayar': c.method,
    'Umur (Hari)': c.ageDays,
    'Bucket Umur': c.ageDays <= 7 ? '0–7 hari' : c.ageDays <= 30 ? '8–30 hari' : '> 30 hari',
  }));

  const sumBill = classified.reduce((s, x) => s + x.totalBill, 0);
  const sumPaid = classified.reduce((s, x) => s + x.effectivePaid, 0);
  const sumOut = classified.reduce((s, x) => s + x.outstanding, 0);
  const age0to7 = classified.filter(x => x.ageDays <= 7).reduce((s, x) => s + x.outstanding, 0);
  const age8to30 = classified.filter(x => x.ageDays >= 8 && x.ageDays <= 30).reduce((s, x) => s + x.outstanding, 0);
  const ageOver30 = classified.filter(x => x.ageDays > 30).reduce((s, x) => s + x.outstanding, 0);

  return {
    columns: [
      { key: 'No', label: 'No', align: 'right', width: 6 },
      { key: 'Ticket ID', label: 'Ticket ID', width: 16 },
      { key: 'No. Invoice', label: 'No. Invoice', width: 16 },
      { key: 'Pelanggan', label: 'Pelanggan', width: 22 },
      { key: 'Produk', label: 'Produk', width: 24 },
      { key: 'Status Pembayaran', label: 'Status Bayar', width: 24 },
      { key: 'Total Tagihan (Rp)', label: 'Tagihan (Rp)', align: 'right', width: 18 },
      { key: 'Kas Masuk (Rp)', label: 'Kas Masuk (Rp)', align: 'right', width: 18 },
      { key: 'Sisa Piutang (Rp)', label: 'Piutang (Rp)', align: 'right', width: 18 },
      { key: 'Metode Bayar', label: 'Metode', width: 18 },
      { key: 'Umur (Hari)', label: 'Umur (Hr)', align: 'right', width: 10 },
      { key: 'Bucket Umur', label: 'Aging', width: 14 },
    ],
    rows,
    summaryStats: mode === 'unpaid'
      ? [
          { label: 'Tiket Piutang', value: String(rows.length), tone: 'blue' },
          { label: 'Total Sisa Piutang', value: `Rp ${sumOut.toLocaleString('id-ID')}`, tone: sumOut > 0 ? 'rose' : 'emerald' },
          { label: 'Aging 0–7 Hari', value: `Rp ${age0to7.toLocaleString('id-ID')}`, tone: 'default' },
          { label: 'Aging 8–30 Hari', value: `Rp ${age8to30.toLocaleString('id-ID')}`, tone: 'amber' },
          { label: 'Aging > 30 Hari', value: `Rp ${ageOver30.toLocaleString('id-ID')}`, tone: ageOver30 > 0 ? 'rose' : 'emerald' },
        ]
      : [
          { label: 'Jumlah Tiket', value: String(rows.length), tone: 'blue' },
          { label: 'Total Tagihan', value: `Rp ${sumBill.toLocaleString('id-ID')}`, tone: 'default' },
          { label: 'Kas Masuk', value: `Rp ${sumPaid.toLocaleString('id-ID')}`, tone: 'emerald' },
          { label: 'Sisa Piutang', value: `Rp ${sumOut.toLocaleString('id-ID')}`, tone: sumOut > 0 ? 'rose' : 'emerald' },
        ],
    sheetName: mode === 'unpaid' ? 'Aged Receivables Piutang' : 'Monitor Pembayaran',
    fileName: `${mode === 'unpaid' ? 'Aged_Receivables_Piutang' : 'Monitor_Pembayaran_Service'}_${brandFilter}_${monthKey || 'Semua_Waktu'}.xlsx`,
  };
}

/**
 * 6. Laporan Kinerja Teknisi / CS.
 */
export function buildTeamReport(
  tickets: ServiceTicketRecord[],
  role: 'TECH' | 'CS',
  monthKey: string,
  brandFilter: string
): BuiltReportDataset {
  const mkOf = (v: unknown) => {
    const d = toDateObj(v);
    return d ? `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}` : null;
  };

  const filtered = tickets
    .filter(t => !t.mergedIntoTicketId)
    .filter(t => brandFilter === 'All' || t.brand === brandFilter)
    .filter(t => {
      if (role === 'TECH') {
        if (!t.agentEmail) return false;
        if (!monthKey) return true;
        return [t.techQueuedAt, t.createdAt, t.completedAt].some(v => mkOf(v) === monthKey);
      }
      if (!t.closedByEmail) return false;
      if (!monthKey) return true;
      return mkOf(t.closedAt) === monthKey;
    });

  const rows = filtered.map((t, idx) =>
    (role === 'TECH'
      ? techExportRow(t, idx, String(t.agentName || String(t.agentEmail || '').split('@')[0]))
      : csExportRow(t, idx, String(t.closedByName || String(t.closedByEmail || '').split('@')[0]))) as Record<string, string | number>
  );

  const sampleKeys = rows.length > 0 ? Object.keys(rows[0]) : [];
  const columns: ReportColumnDef[] = sampleKeys.slice(0, 11).map(k => ({
    key: k,
    label: k,
    align: typeof rows[0]?.[k] === 'number' ? 'right' : 'left',
  }));

  const staffCount = new Set(filtered.map(t => (role === 'TECH' ? t.agentEmail : t.closedByEmail))).size;

  return {
    columns,
    rows,
    summaryStats: [
      { label: 'Total Tiket', value: String(rows.length), tone: 'blue' },
      { label: role === 'TECH' ? 'Teknisi Aktif' : 'Staff CS Aktif', value: String(staffCount), tone: 'emerald' },
    ],
    sheetName: role === 'TECH' ? 'Kinerja Teknisi' : 'Kinerja After Sales',
    fileName: `Kinerja_${role === 'TECH' ? 'Teknisi' : 'After_Sales'}_${brandFilter}_${monthKey || 'Semua_Waktu'}.xlsx`,
  };
}

/**
 * 7. Purchase Order (PO) Sparepart & Pinjaman Sparepart Toko.
 */
export function buildSparepartPOReport(
  pos: Array<Record<string, unknown>>,
  monthKey: string
): BuiltReportDataset {
  const filtered = pos.filter(p => {
    if (!monthKey) return true;
    const d = toDateObj(p.requestDate || p.createdAt);
    return d ? `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}` === monthKey : false;
  });

  const rows = filtered.map((po, idx) => ({
    NO: idx + 1,
    'NO PO': String(po.poNumber || ''),
    SKU: String(po.sku || ''),
    'NAMA PRODUK': String(po.sparepartName || ''),
    'RELATED PRODUK': String(po.relatedProduct || ''),
    'PRODUK KATEGORI': String(po.productCategory || ''),
    'QTY REQUEST': Number(po.requestQty) || 0,
    MODAL: Number(po.costPrice) || 0,
    'HARGA JUAL': Number(po.sellingPrice) || 0,
    STATUS: String(po.status || ''),
    'TANGGAL REQUEST': String(po.requestDate || ''),
    'REQ BY': String(po.requestedBy || ''),
    SUPPLIER: String(po.supplier || ''),
    NOTE: String(po.note || ''),
    'ARRIVAL QTY': Number(po.arrivalQty) || 0,
    'ARRIVAL DATE': String(po.arrivalDate || ''),
    'HS CODE': String(po.hsCode || ''),
  }));

  const totalQty = rows.reduce((s, r) => s + Number(r['QTY REQUEST'] || 0), 0);
  const totalValue = rows.reduce((s, r) => s + Number(r['QTY REQUEST'] || 0) * Number(r.MODAL || 0), 0);

  return {
    columns: [
      { key: 'NO', label: 'No', align: 'right', width: 6 },
      { key: 'NO PO', label: 'No PO', width: 16 },
      { key: 'SKU', label: 'SKU', width: 16 },
      { key: 'NAMA PRODUK', label: 'Nama Produk', width: 26 },
      { key: 'PRODUK KATEGORI', label: 'Kategori', width: 14 },
      { key: 'QTY REQUEST', label: 'Qty', align: 'right', width: 8 },
      { key: 'MODAL', label: 'Modal (Rp)', align: 'right', width: 16 },
      { key: 'STATUS', label: 'Status', width: 16 },
      { key: 'TANGGAL REQUEST', label: 'Tgl Request', width: 14 },
      { key: 'SUPPLIER', label: 'Supplier', width: 18 },
      { key: 'ARRIVAL DATE', label: 'Tgl Tiba', width: 14 },
    ],
    rows,
    summaryStats: [
      { label: 'Total Baris PO', value: String(rows.length), tone: 'blue' },
      { label: 'Total Qty Request', value: String(totalQty), tone: 'default' },
      { label: 'Estimasi Modal', value: `Rp ${totalValue.toLocaleString('id-ID')}`, tone: 'emerald' },
    ],
    sheetName: 'PO Sparepart',
    fileName: `PO_Sparepart_${monthKey || 'Semua_Waktu'}.xlsx`,
  };
}

export function buildStoreLoansReport(
  loans: Array<Record<string, unknown>>,
  monthKey: string
): BuiltReportDataset {
  const filtered = loans.filter(l => {
    if (!monthKey) return true;
    const d = toDateObj(l.date || l.createdAt);
    return d ? `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}` === monthKey : false;
  });

  const rows = filtered.map((l, idx) => ({
    NO: idx + 1,
    TGL: String(l.date || ''),
    'NO DD / NO PJ': String(l.noPJ || ''),
    'NAMA CUSTOMER': String(l.customerName || ''),
    QTY: Number(l.qty) || 1,
    KETERANGAN: String(l.sparepartName || ''),
    'PART NUMBER': String(l.partNumber || ''),
    'REQ BY': l.storeName ? `${String(l.storeName)}: ${String(l.reqBy || '-')}` : String(l.reqBy || ''),
    PRICE: Number(l.price) || 0,
    'INVOICE / RETUR':
      l.status === 'INVOICED'
        ? String(l.invoiceNumber || 'INVOICE')
        : l.status === 'RETURNED'
        ? String(l.returnCode || 'RETUR')
        : 'DIPINJAM',
    'KETERANGAN (SN)': String(l.note || ''),
  }));

  return {
    columns: [
      { key: 'NO', label: 'No', align: 'right', width: 6 },
      { key: 'TGL', label: 'Tanggal', width: 14 },
      { key: 'NO DD / NO PJ', label: 'No DD / PJ', width: 16 },
      { key: 'NAMA CUSTOMER', label: 'Customer', width: 22 },
      { key: 'PART NUMBER', label: 'Part Number', width: 16 },
      { key: 'KETERANGAN', label: 'Sparepart', width: 26 },
      { key: 'QTY', label: 'Qty', align: 'right', width: 8 },
      { key: 'REQ BY', label: 'Req By', width: 20 },
      { key: 'INVOICE / RETUR', label: 'Status / Invoice', width: 18 },
    ],
    rows,
    summaryStats: [
      { label: 'Total Pinjaman', value: String(rows.length), tone: 'blue' },
      { label: 'Masih Dipinjam', value: String(filtered.filter(l => l.status === 'BORROWED').length), tone: 'amber' },
      { label: 'Sudah Invoice', value: String(filtered.filter(l => l.status === 'INVOICED').length), tone: 'emerald' },
    ],
    sheetName: 'Pinjaman Sparepart Toko',
    fileName: `Pinjaman_Sparepart_Toko_${monthKey || 'Semua_Waktu'}.xlsx`,
  };
}

/**
 * 9. Laporan Penjualan Jasa & Sparepart (Sales By Item + PPN 11%, pengganti Xero Sales By Item / Sales Tax).
 */
export function buildSalesByItemReport(
  tickets: ServiceTicketRecord[],
  monthKey: string,
  dateBasis: 'selesai' | 'masuk',
  brandFilter: string
): BuiltReportDataset {
  const billableTickets = tickets
    .filter(t => !t.mergedIntoTicketId)
    .filter(t => brandFilter === 'All' || t.brand === brandFilter)
    .filter(t => isBillable(t))
    .filter(t => {
      if (!monthKey) return true;
      const mk = dateBasis === 'selesai' ? invoiceMonthKey(t) : createdMonthKey(t);
      return mk === monthKey;
    });

  const itemAgg = new Map<
    string,
    {
      name: string;
      coaCode: string;
      qty: number;
      txCount: number;
      grossInclPpn: number;
      dppExclPpn: number;
      ppn11: number;
    }
  >();

  const detailRows: Array<Record<string, string | number>> = [];

  billableTickets.forEach(t => {
    const inv = buildServiceInvoice(t);
    if (inv.total <= 0 || inv.lines.length === 0) return;
    const paidLines = inv.lines.filter(l => !l.isFree && l.lineTotal > 0);
    if (paidLines.length === 0) return;

    const rawLinesSum = paidLines.reduce((s, l) => s + l.lineTotal, 0);
    const invNo = String(t.invoiceNumber || t.id || '-');
    const dInv = dateBasis === 'selesai' ? invoiceDateOf(t) : toDateObj(t.createdAt);
    const dStr = formatSlashDate(dInv) || '-';

    paidLines.forEach(line => {
      // Proporsikan diskon invoice secara adil ke setiap baris berbayar
      const share = rawLinesSum > 0 ? line.lineTotal / rawLinesSum : 0;
      const netInclPpn = Math.max(0, Math.round(inv.total * share));
      const dpp = Math.round(netInclPpn / 1.11);
      const ppn = netInclPpn - dpp;
      const coa = line.coaCode || (line.name.toLowerCase().includes('jasa') || line.name.toLowerCase().includes('service') ? '4000-200' : '4000-100');
      const aggKey = `${line.name.trim().toUpperCase()}||${coa}`;

      const cur = itemAgg.get(aggKey) || {
        name: line.name.trim() || 'Jasa / Sparepart',
        coaCode: coa,
        qty: 0,
        txCount: 0,
        grossInclPpn: 0,
        dppExclPpn: 0,
        ppn11: 0,
      };
      cur.qty += line.qty;
      cur.txCount += 1;
      cur.grossInclPpn += netInclPpn;
      cur.dppExclPpn += dpp;
      cur.ppn11 += ppn;
      itemAgg.set(aggKey, cur);

      detailRows.push({
        'Tgl Invoice': dStr,
        'No. Invoice': invNo,
        'Ticket ID': t.id,
        'Brand': String(t.brand || 'Bose'),
        'Cabang': String(t.location || t.originStore || 'Pusat'),
        'Pelanggan': String(t.userName || t.guestName || 'Pelanggan'),
        'Nama Item / Jasa': cur.name,
        'COA': coa,
        'Qty': line.qty,
        'Harga Satuan (Rp)': line.unitPrice,
        'Net Incl. PPN (Rp)': netInclPpn,
        'DPP Excl. PPN (Rp)': dpp,
        'PPN 11% (Rp)': ppn,
      });
    });
  });

  const sortedItems = Array.from(itemAgg.values()).sort((a, b) => b.grossInclPpn - a.grossInclPpn);
  const rows = sortedItems.map((it, idx) => ({
    No: idx + 1,
    'Nama Item / Jasa': it.name,
    'Kode Akun (COA)': it.coaCode,
    'Jml Tiket': it.txCount,
    'Total Qty': it.qty,
    'DPP Excl. PPN 11% (Rp)': it.dppExclPpn,
    'PPN 11% (Rp)': it.ppn11,
    'Total Omzet Incl. PPN (Rp)': it.grossInclPpn,
  }));

  const sumQty = sortedItems.reduce((s, x) => s + x.qty, 0);
  const sumDpp = sortedItems.reduce((s, x) => s + x.dppExclPpn, 0);
  const sumPpn = sortedItems.reduce((s, x) => s + x.ppn11, 0);
  const sumGross = sortedItems.reduce((s, x) => s + x.grossInclPpn, 0);

  return {
    columns: [
      { key: 'No', label: 'No', align: 'right', width: 6 },
      { key: 'Nama Item / Jasa', label: 'Nama Item / Jasa', width: 32 },
      { key: 'Kode Akun (COA)', label: 'COA', width: 14 },
      { key: 'Jml Tiket', label: 'Tiket', align: 'right', width: 10 },
      { key: 'Total Qty', label: 'Qty', align: 'right', width: 10 },
      { key: 'DPP Excl. PPN 11% (Rp)', label: 'DPP Excl. PPN (Rp)', align: 'right', width: 20 },
      { key: 'PPN 11% (Rp)', label: 'PPN 11% (Rp)', align: 'right', width: 16 },
      { key: 'Total Omzet Incl. PPN (Rp)', label: 'Omzet Incl. PPN (Rp)', align: 'right', width: 22 },
    ],
    rows,
    summaryStats: [
      { label: 'Jenis Item / Jasa', value: String(rows.length), tone: 'blue' },
      { label: 'Total Qty Terjual', value: sumQty.toLocaleString('id-ID'), tone: 'default' },
      { label: 'DPP (Excl. PPN 11%)', value: `Rp ${sumDpp.toLocaleString('id-ID')}`, tone: 'default' },
      { label: 'Total PPN 11%', value: `Rp ${sumPpn.toLocaleString('id-ID')}`, tone: 'amber' },
      { label: 'Total Omzet Incl. PPN', value: `Rp ${sumGross.toLocaleString('id-ID')}`, tone: 'emerald' },
    ],
    sheetName: 'Sales By Item PPN 11%',
    fileName: `Penjualan_Item_PPN11_${brandFilter}_${monthKey || 'Semua_Waktu'}.xlsx`,
    extraSheets: detailRows.length > 0
      ? [{
          sheetName: 'Detail Transaksi Item',
          rows: detailRows,
          colWidths: detailRows[0] ? Object.keys(detailRows[0]).map(() => ({ wch: 20 })) : [],
        }]
      : undefined,
  };
}
