"use client";

import EnterSearchInput from '@/components/admin/EnterSearchInput';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { collection, getDocs, query } from 'firebase/firestore';
import { getAllTickets } from '@/lib/firestoreSaver';
import * as XLSX from 'xlsx';
import toast from 'react-hot-toast';
import { auth, db } from '@/lib/firebase';
import {
  buildSummaryFromTickets,
  type ServiceTicketRecord,
  type SummaryDashboardDataVM,
} from '@/lib/serviceSummaryMetrics';
import {
  TICKET_EXCEL_COL_WIDTHS,
  buildPaymentReport,
  buildPrincipalReport,
  buildSalesByItemReport,
  buildSparepartPOReport,
  buildStoreLoansReport,
  buildSummaryMatrixReport,
  buildTeamReport,
  buildTicketScopeReport,
  buildXeroInvoiceReport,
  type BuiltReportDataset,
} from '@/lib/serviceReportBuilders';
import {
  Archive,
  ArrowLeft,
  BadgeCheck,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Clock,
  Download,
  FileBarChart2,
  FileSpreadsheet,
  Headset,
  Layers,
  Package,
  RefreshCw,
  Search,
  Star,
  Store,
  Wallet,
  Wrench,
} from 'lucide-react';

interface ServiceReportsHubProps {
  activeBrandFilter: string;
  brands: Array<{ id: string; name: string }>;
  embedded?: boolean;
}

type ReportId =
  | 'principal_bose'
  | 'summary_service'
  | 'all_tickets'
  | 'open_tickets'
  | 'archive_tickets'
  | 'xero_invoices'
  | 'sales_by_item'
  | 'payment_monitor'
  | 'unpaid_receivables'
  | 'tech_performance'
  | 'cs_performance'
  | 'sparepart_po'
  | 'store_part_loans';

interface ReportDefinition {
  id: ReportId;
  group: 'Operasional & Principal' | 'Keuangan & Piutang' | 'Performa Tim' | 'Sparepart & Gudang';
  title: string;
  scopeBadge: string;
  badgeTone: 'blue' | 'emerald' | 'amber' | 'rose' | 'indigo' | 'slate';
  description: string;
  dataNote: string;
  supportsMonth: boolean;
  supportsDateBasis: boolean;
  defaultDateBasis: 'selesai' | 'masuk';
  supportsBrand: boolean;
  icon: typeof FileBarChart2;
}

const REPORT_CATALOG: ReportDefinition[] = [
  {
    id: 'principal_bose',
    group: 'Operasional & Principal',
    title: 'Laporan Principal (Format Rumus Service Log)',
    scopeBadge: 'Format Excel Principal · Non-Konsultasi',
    badgeTone: 'blue',
    description: 'Format Excel standar Principal per bulan (identik dengan sheet Services pada file Rumus Untuk Service Log): khusus tiket servis selesai.',
    dataNote: 'Hanya tiket berstatus selesai/siap serah/arsip yang masuk servis. Tiket konsultasi saja, awaiting device, atau batal tidak diikutkan.',
    supportsMonth: true,
    supportsDateBasis: true,
    defaultDateBasis: 'selesai',
    supportsBrand: true,
    icon: BadgeCheck,
  },
  {
    id: 'summary_service',
    group: 'Operasional & Principal',
    title: 'Summary Service Bulanan (CE · PRO · BRV)',
    scopeBadge: 'Matriks Tahunan',
    badgeTone: 'emerald',
    description: 'Rekap bulanan Jan–Des per kategori CE, PRO, dan BRV (Inbound, Garansi, Non-Garansi, Pending, Avg Day, % Finish) + Teknisi.',
    dataNote: 'Mengambil data sinkronisasi tab Summary Service Google Sheets (termasuk Breville 2026), atau fallback Live App jika sheet belum tersedia.',
    supportsMonth: false,
    supportsDateBasis: false,
    defaultDateBasis: 'masuk',
    supportsBrand: false,
    icon: FileSpreadsheet,
  },
  {
    id: 'all_tickets',
    group: 'Operasional & Principal',
    title: 'Semua Tiket Service (Master Data)',
    scopeBadge: 'Semua Tiket',
    badgeTone: 'slate',
    description: 'Seluruh tiket masuk pada periode terpilih (aktif, selesai, dan batal) lengkap 33 kolom standar operasional.',
    dataNote: 'Mencakup seluruh tiket non-merge (Open, In Progress, Completed, Closed, dan Cancelled) sesuai periode & brand.',
    supportsMonth: true,
    supportsDateBasis: true,
    defaultDateBasis: 'masuk',
    supportsBrand: true,
    icon: Layers,
  },
  {
    id: 'open_tickets',
    group: 'Operasional & Principal',
    title: 'Tiket Aktif / Open (Belum Selesai)',
    scopeBadge: 'Hanya Open',
    badgeTone: 'amber',
    description: 'Daftar tiket yang masih berjalan di workshop/front desk lengkap dengan umur hari aktif dan status SLA.',
    dataNote: 'Hanya tiket yang belum selesai dan belum dibatalkan (Antre, On Check, Tunggu Part, Tunggu ACC, Repair, Konsultasi).',
    supportsMonth: true,
    supportsDateBasis: false,
    defaultDateBasis: 'masuk',
    supportsBrand: true,
    icon: Clock,
  },
  {
    id: 'archive_tickets',
    group: 'Operasional & Principal',
    title: 'Arsip Tiket Selesai & Batal',
    scopeBadge: 'Selesai & Batal',
    badgeTone: 'slate',
    description: 'Histori tiket yang sudah selesai service, serah terima, void, atau dibatalkan dalam format 33 kolom.',
    dataNote: 'Hanya mencakup tiket berstatus Completed, Void, Ready to Pickup/Ship, Closed, atau Cancelled.',
    supportsMonth: true,
    supportsDateBasis: true,
    defaultDateBasis: 'selesai',
    supportsBrand: true,
    icon: Archive,
  },
  {
    id: 'xero_invoices',
    group: 'Keuangan & Piutang',
    title: 'Export Invoice XERO (Sales Invoices)',
    scopeBadge: 'Format Xero · Kelengkapan',
    badgeTone: 'indigo',
    description: 'Format 44 kolom SalesInvoices Xero dengan InvoiceNumber di kolom pertama, Reference lengkap (cabang, PIC, SN, kelengkapan), UnitAmount/LineAmount excl. PPN 11%, & Tracking.',
    dataNote: 'Mencakup tiket billable yang sudah memiliki tanggal bayar atau serah terima. Nomor invoice SL… otomatis diterbitkan saat export jika belum ada.',
    supportsMonth: true,
    supportsDateBasis: true,
    defaultDateBasis: 'selesai',
    supportsBrand: true,
    icon: FileSpreadsheet,
  },
  {
    id: 'sales_by_item',
    group: 'Keuangan & Piutang',
    title: 'Penjualan Jasa & Sparepart (Sales By Item)',
    scopeBadge: 'Pengganti Xero · DPP + PPN 11%',
    badgeTone: 'emerald',
    description: 'Rekap omzet per item sparepart & jasa lengkap dengan COA, Qty, DPP (Excl. PPN 11%), PPN 11%, dan sheet detail transaksi.',
    dataNote: 'Pengganti laporan Sales By Item & Sales Tax Xero. Dihitung dari tiket billable pada bulan terpilih beserta tab Detail Transaksi Item.',
    supportsMonth: true,
    supportsDateBasis: true,
    defaultDateBasis: 'selesai',
    supportsBrand: true,
    icon: FileBarChart2,
  },
  {
    id: 'payment_monitor',
    group: 'Keuangan & Piutang',
    title: 'Monitor Pembayaran & Kas Masuk',
    scopeBadge: 'Semua Tagihan',
    badgeTone: 'emerald',
    description: 'Rekap seluruh tiket bertagihan: total tagihan, kas masuk (DOKU/Transfer/Cash), sisa piutang, dan status serah terima.',
    dataNote: 'Mencakup semua tiket customer yang sudah memiliki tagihan disetujui atau cancel fee (baik lunas maupun belum lunas).',
    supportsMonth: true,
    supportsDateBasis: false,
    defaultDateBasis: 'selesai',
    supportsBrand: true,
    icon: Wallet,
  },
  {
    id: 'unpaid_receivables',
    group: 'Keuangan & Piutang',
    title: 'Aged Receivables / Piutang Belum Lunas',
    scopeBadge: 'Aging 0–7 · 8–30 · >30 Hr',
    badgeTone: 'rose',
    description: 'Daftar tagihan tertunggak lengkap dengan pengelompokan umur piutang (0–7 hari, 8–30 hari, >30 hari) sebagai pengganti Aged Receivables Xero.',
    dataNote: 'Hanya menampilkan tiket dengan Sisa Piutang > Rp 0 (belum dibayar penuh dan belum Closed).',
    supportsMonth: true,
    supportsDateBasis: false,
    defaultDateBasis: 'selesai',
    supportsBrand: true,
    icon: Wallet,
  },
  {
    id: 'tech_performance',
    group: 'Performa Tim',
    title: 'Laporan Kinerja Teknisi',
    scopeBadge: 'Per Teknisi',
    badgeTone: 'blue',
    description: 'Detail pengerjaan per tiket oleh teknisi lengkap dengan tingkat kesulitan, poin bobot, durasi net repair, dan SLA.',
    dataNote: 'Hanya tiket yang sudah ditugaskan ke teknisi berdasarkan tanggal masuk antrean/dibuat/selesai pada periode terpilih.',
    supportsMonth: true,
    supportsDateBasis: false,
    defaultDateBasis: 'masuk',
    supportsBrand: true,
    icon: Wrench,
  },
  {
    id: 'cs_performance',
    group: 'Performa Tim',
    title: 'Laporan Kinerja CS / After Sales',
    scopeBadge: 'Per CS',
    badgeTone: 'emerald',
    description: 'Detail penutupan tiket oleh After Sales/CS lengkap dengan waktu penanganan front desk, klaim garansi, & prioritas.',
    dataNote: 'Hanya tiket yang sudah ditutup (Closed) oleh staff After Sales berdasarkan tanggal penutupan (closedAt).',
    supportsMonth: true,
    supportsDateBasis: false,
    defaultDateBasis: 'selesai',
    supportsBrand: true,
    icon: Headset,
  },
  {
    id: 'sparepart_po',
    group: 'Sparepart & Gudang',
    title: 'Purchase Order (PO) Sparepart',
    scopeBadge: 'Warehouse PO',
    badgeTone: 'amber',
    description: 'Daftar Purchase Order sparepart ke principal beserta supplier, jumlah item, total qty, ETA, dan estimasi nilai.',
    dataNote: 'Membaca koleksi sparepart_pos berdasarkan tanggal pembuatan PO pada bulan yang dipilih.',
    supportsMonth: true,
    supportsDateBasis: false,
    defaultDateBasis: 'masuk',
    supportsBrand: false,
    icon: Package,
  },
  {
    id: 'store_part_loans',
    group: 'Sparepart & Gudang',
    title: 'Pinjaman Sparepart Toko',
    scopeBadge: 'Pinjaman Cabang',
    badgeTone: 'slate',
    description: 'Histori peminjaman sparepart oleh toko/cabang, status pengembalian, dan nomor invoice Xero/POS jika terjual.',
    dataNote: 'Membaca koleksi store_part_loans berdasarkan tanggal pinjam pada bulan yang dipilih.',
    supportsMonth: true,
    supportsDateBasis: false,
    defaultDateBasis: 'masuk',
    supportsBrand: false,
    icon: Store,
  },
];

const BADGE_CLASSES: Record<ReportDefinition['badgeTone'], string> = {
  blue: 'bg-blue-50 text-blue-700 border-blue-200',
  emerald: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  amber: 'bg-amber-50 text-amber-800 border-amber-200',
  rose: 'bg-rose-50 text-rose-700 border-rose-200',
  indigo: 'bg-indigo-50 text-indigo-700 border-indigo-200',
  slate: 'bg-gray-100 text-gray-700 border-gray-200',
};

const GROUPS: ReportDefinition['group'][] = [
  'Operasional & Principal',
  'Keuangan & Piutang',
  'Performa Tim',
  'Sparepart & Gudang',
];

const PAGE_SIZE = 10;

export default function ServiceReportsHub({ activeBrandFilter, brands, embedded = false }: ServiceReportsHubProps) {
  const currentYear = useMemo(() => new Date().getFullYear(), []);
  const currentMonthKey = useMemo(() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  }, []);

  const [selectedReportId, setSelectedReportId] = useState<ReportId | null>(null);
  const [directorySearch, setDirectorySearch] = useState('');
  const [pinnedIds, setPinnedIds] = useState<string[]>(() => {
    try {
      const saved = localStorage.getItem('service_pinned_reports');
      return saved ? JSON.parse(saved) : ['principal_bose', 'summary_service', 'xero_invoices'];
    } catch {
      return ['principal_bose', 'summary_service', 'xero_invoices'];
    }
  });

  // Shared data sources
  const [tickets, setTickets] = useState<ServiceTicketRecord[]>([]);
  const [pos, setPos] = useState<Array<Record<string, unknown>>>([]);
  const [loans, setLoans] = useState<Array<Record<string, unknown>>>([]);
  const [sheetSummary, setSheetSummary] = useState<SummaryDashboardDataVM | null>(null);
  const [loading, setLoading] = useState(true);
  const [isExporting, setIsExporting] = useState(false);

  // Per-report viewer filters
  const [monthFilter, setMonthFilter] = useState<string>(currentMonthKey);
  const [dateBasis, setDateBasis] = useState<'selesai' | 'masuk'>('selesai');
  const [brandOverride, setBrandOverride] = useState<string>(activeBrandFilter || 'All');
  const [tableSearch, setTableSearch] = useState('');
  const [page, setPage] = useState(1);

  const loadAllSources = useCallback(async (force = true) => {
    setLoading(true);
    try {
      const [ticketsSnap, posSnap, loansSnap] = await Promise.all([
        getAllTickets({ force }),
        getDocs(query(collection(db, 'sparepart_pos'))).catch(() => null),
        getDocs(query(collection(db, 'store_part_loans'))).catch(() => null),
      ]);
      const fetchedTickets = ticketsSnap.docs
        .map(d => ({ ...(d.data as Record<string, unknown>), id: d.id }) as ServiceTicketRecord)
        .filter(t => !t.mergedIntoTicketId);
      setTickets(fetchedTickets);
      setPos(posSnap ? posSnap.docs.map(d => ({ id: d.id, ...d.data() })) : []);
      setLoans(loansSnap ? loansSnap.docs.map(d => ({ id: d.id, ...d.data() })) : []);

      const token = await auth.currentUser?.getIdToken();
      if (token) {
        const res = await fetch('/api/service/gsheet-summary', {
          headers: { Authorization: `Bearer ${token}` },
        }).catch(() => null);
        if (res?.ok) {
          const json = await res.json();
          if (json.ok) {
            setSheetSummary({
              sourceLabel: `Google Sheet · ${json.sheetTitle}`,
              spreadsheetId: json.spreadsheetId,
              fetchedAt: json.fetchedAt,
              monthLabels: json.monthLabels,
              sections: json.sections,
              overallStats: json.overallStats,
              technicianTables: json.technicianTables || [],
            });
          }
        }
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => {
      void loadAllSources(false);
    }, 0);
    return () => clearTimeout(timer);
  }, [loadAllSources]);

  const togglePin = (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    const next = pinnedIds.includes(id) ? pinnedIds.filter(x => x !== id) : [...pinnedIds, id];
    setPinnedIds(next);
    try {
      localStorage.setItem('service_pinned_reports', JSON.stringify(next));
    } catch {
      // Ignore storage error
    }
  };

  const openReport = (rep: ReportDefinition) => {
    setSelectedReportId(rep.id);
    setDateBasis(rep.defaultDateBasis);
    setBrandOverride(activeBrandFilter || 'All');
    setTableSearch('');
    setPage(1);
    if (rep.id === 'open_tickets') setMonthFilter('');
    else if (!monthFilter) setMonthFilter(currentMonthKey);
  };

  const selectedDef = useMemo(
    () => REPORT_CATALOG.find(r => r.id === selectedReportId) || null,
    [selectedReportId]
  );

  const effectiveBrand = selectedDef?.supportsBrand ? brandOverride : 'All';

  const builtReport = useMemo<BuiltReportDataset | null>(() => {
    if (!selectedDef) return null;
    switch (selectedDef.id) {
      case 'principal_bose':
        return buildPrincipalReport(tickets, monthFilter, dateBasis, effectiveBrand);
      case 'summary_service': {
        const summaryData = sheetSummary || buildSummaryFromTickets(tickets, currentYear);
        return buildSummaryMatrixReport(summaryData);
      }
      case 'all_tickets':
        return buildTicketScopeReport(tickets, 'all', monthFilter, dateBasis, effectiveBrand);
      case 'open_tickets':
        return buildTicketScopeReport(tickets, 'open', monthFilter, 'masuk', effectiveBrand);
      case 'archive_tickets':
        return buildTicketScopeReport(tickets, 'archive', monthFilter, dateBasis, effectiveBrand);
      case 'xero_invoices':
        return buildXeroInvoiceReport(tickets, monthFilter, dateBasis, effectiveBrand).dataset;
      case 'sales_by_item':
        return buildSalesByItemReport(tickets, monthFilter, dateBasis, effectiveBrand);
      case 'payment_monitor':
        return buildPaymentReport(tickets, 'all', monthFilter, effectiveBrand);
      case 'unpaid_receivables':
        return buildPaymentReport(tickets, 'unpaid', monthFilter, effectiveBrand);
      case 'tech_performance':
        return buildTeamReport(tickets, 'TECH', monthFilter, effectiveBrand);
      case 'cs_performance':
        return buildTeamReport(tickets, 'CS', monthFilter, effectiveBrand);
      case 'sparepart_po':
        return buildSparepartPOReport(pos, monthFilter);
      case 'store_part_loans':
        return buildStoreLoansReport(loans, monthFilter);
    }
  }, [selectedDef, tickets, pos, loans, sheetSummary, monthFilter, dateBasis, effectiveBrand, currentYear]);

  const searchedRows = useMemo(() => {
    if (!builtReport) return [];
    const q = tableSearch.trim().toLowerCase();
    if (!q) return builtReport.rows;
    return builtReport.rows.filter(row =>
      Object.values(row).some(v => String(v ?? '').toLowerCase().includes(q))
    );
  }, [builtReport, tableSearch]);

  const totalPages = Math.max(1, Math.ceil(searchedRows.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const visibleRows = searchedRows.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);

  const shiftMonth = (delta: number) => {
    const base = monthFilter || currentMonthKey;
    const [y, m] = base.split('-').map(Number);
    const d = new Date(y, m - 1 + delta, 1);
    setMonthFilter(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`);
    setPage(1);
  };

  const handleDownloadExcel = async () => {
    if (!selectedDef || !builtReport) return;
    if (searchedRows.length === 0) {
      toast.error('Tidak ada data untuk diexport pada filter ini.');
      return;
    }

    setIsExporting(true);
    const toastId = toast.loading('Menyiapkan file Excel...');
    try {
      let datasetToExport = builtReport;
      let rowsToExport = searchedRows;

      // Khusus XERO: pastikan semua tiket billable sudah punya No. Invoice SL… dari server
      if (selectedDef.id === 'xero_invoices') {
        const pre = buildXeroInvoiceReport(tickets, monthFilter, dateBasis, effectiveBrand);
        if (pre.billableTicketIds.length > 0) {
          const token = await auth.currentUser?.getIdToken();
          if (token) {
            const numRes = await fetch('/api/service/invoice-number', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
              body: JSON.stringify({ ticketIds: pre.billableTicketIds }),
            });
            if (!numRes.ok) throw new Error('Gagal menerbitkan nomor invoice XERO');
            const { numbers } = await numRes.json();
            if (numbers) {
              setTickets(prev => prev.map(t => (numbers[t.id] ? { ...t, invoiceNumber: numbers[t.id] } : t)));
              const refreshed = buildXeroInvoiceReport(tickets, monthFilter, dateBasis, effectiveBrand, numbers);
              datasetToExport = refreshed.dataset;
              const q = tableSearch.trim().toLowerCase();
              rowsToExport = q
                ? refreshed.dataset.rows.filter(row =>
                    Object.values(row).some(v => String(v ?? '').toLowerCase().includes(q))
                  )
                : refreshed.dataset.rows;
            }
          }
        }
      }

      const wb = XLSX.utils.book_new();
      const ws = XLSX.utils.json_to_sheet(rowsToExport);
      if (['all_tickets', 'open_tickets', 'archive_tickets'].includes(selectedDef.id)) {
        ws['!cols'] = TICKET_EXCEL_COL_WIDTHS;
      } else {
        ws['!cols'] = datasetToExport.columns.map(c => ({ wch: c.width || 16 }));
      }
      XLSX.utils.book_append_sheet(wb, ws, datasetToExport.sheetName.slice(0, 31));

      if (datasetToExport.extraSheets) {
        datasetToExport.extraSheets.forEach(extra => {
          if (extra.rows.length > 0) {
            const extraWs = XLSX.utils.json_to_sheet(extra.rows);
            if (extra.colWidths) extraWs['!cols'] = extra.colWidths;
            XLSX.utils.book_append_sheet(wb, extraWs, extra.sheetName.slice(0, 31));
          }
        });
      }

      XLSX.writeFile(wb, datasetToExport.fileName);
      toast.success(`${rowsToExport.length} baris berhasil diexport!`, { id: toastId });
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : 'Gagal export Excel.', { id: toastId });
    } finally {
      setIsExporting(false);
    }
  };

  // =========================================================================
  // VIEW 1: DIREKTORI LAPORAN (XERO REPORTS HUB STYLE)
  // =========================================================================
  if (!selectedDef) {
    const q = directorySearch.trim().toLowerCase();
    const filteredCatalog = REPORT_CATALOG.filter(
      r =>
        !q ||
        r.title.toLowerCase().includes(q) ||
        r.description.toLowerCase().includes(q) ||
        r.scopeBadge.toLowerCase().includes(q)
    );
    const pinnedReports = filteredCatalog.filter(r => pinnedIds.includes(r.id));

    return (
      <div className={embedded ? 'space-y-5' : 'h-full overflow-y-auto custom-scrollbar bg-[#F8FAFC] p-4 md:p-7'}>
        <div className={embedded ? 'space-y-5' : 'max-w-6xl mx-auto space-y-6'}>
          {/* Header */}
          <div className="bg-white border border-gray-200/80 rounded-2xl p-4 md:p-5 shadow-2xs flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div className="flex items-start gap-3.5">
              {!embedded && (
                <div className="w-11 h-11 rounded-xl bg-black text-white flex items-center justify-center shrink-0">
                  <FileBarChart2 size={21} />
                </div>
              )}
              <div>
                <h2 className="text-base md:text-lg font-black text-black">Pusat Laporan Service Center</h2>
                <p className="text-xs text-gray-500 mt-0.5 max-w-2xl leading-relaxed">
                  Semua export Excel dipusatkan di sini dengan cakupan data yang jelas. Klik laporan untuk melihat preview tabel &amp; filter per bulan sebelum mengunduh Excel.
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2 w-full md:w-auto">
              <div className="relative flex-1 md:w-64">
                <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
                <EnterSearchInput
                  value={directorySearch}
                  onSearch={(term) => setDirectorySearch(term)}
                  placeholder="Cari laporan ↵"
                  className="w-full h-10 pl-9 pr-3 bg-gray-50 border border-gray-200 rounded-xl text-xs font-semibold text-gray-800 outline-none focus:bg-white focus:border-black transition"
                />
              </div>
              <button
                type="button"
                onClick={() => loadAllSources()}
                disabled={loading}
                className="h-10 px-3.5 rounded-xl border border-gray-200 bg-white hover:bg-gray-50 text-xs font-bold text-gray-700 inline-flex items-center gap-1.5 transition disabled:opacity-50 shrink-0"
              >
                <RefreshCw size={13} className={loading ? 'animate-spin' : ''} />
                Refresh
              </button>
            </div>
          </div>

          {/* Favorit / Disematkan */}
          {pinnedReports.length > 0 && !q && (
            <section className="space-y-3">
              <h2 className="text-xs font-black uppercase tracking-wider text-gray-500 px-1">
                Laporan Favorit
              </h2>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {pinnedReports.map(rep => {
                  const Icon = rep.icon;
                  return (
                    <div
                      key={`pin-${rep.id}`}
                      onClick={() => openReport(rep)}
                      role="button"
                      tabIndex={0}
                      onKeyDown={e => { if (e.key === 'Enter') openReport(rep); }}
                      className="bg-white border border-gray-200/90 hover:border-black rounded-xl p-4 flex items-start justify-between gap-3 cursor-pointer transition shadow-2xs hover:shadow-xs group"
                    >
                      <div className="flex items-start gap-3 min-w-0">
                        <button
                          type="button"
                          onClick={e => togglePin(rep.id, e)}
                          title="Lepas dari favorit"
                          className="mt-0.5 text-blue-600 hover:text-blue-800 shrink-0"
                        >
                          <Star size={15} fill="currentColor" />
                        </button>
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="text-sm font-bold text-black group-hover:underline underline-offset-2">
                              {rep.title}
                            </span>
                            <span className={`text-[10px] font-bold px-2 py-0.5 rounded-md border ${BADGE_CLASSES[rep.badgeTone]}`}>
                              {rep.scopeBadge}
                            </span>
                          </div>
                          <p className="text-xs text-gray-500 mt-1 leading-relaxed">{rep.description}</p>
                        </div>
                      </div>
                      <Icon size={17} className="text-gray-400 group-hover:text-black shrink-0 mt-0.5" />
                    </div>
                  );
                })}
              </div>
            </section>
          )}

          {/* Daftar Laporan per Kategori */}
          {GROUPS.map(groupName => {
            const items = filteredCatalog.filter(r => r.group === groupName);
            if (items.length === 0) return null;
            return (
              <section key={groupName} className="space-y-3">
                <h2 className="text-sm font-black text-black px-1">{groupName}</h2>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {items.map(rep => {
                    const Icon = rep.icon;
                    const isPinned = pinnedIds.includes(rep.id);
                    return (
                      <div
                        key={rep.id}
                        onClick={() => openReport(rep)}
                        role="button"
                        tabIndex={0}
                        onKeyDown={e => { if (e.key === 'Enter') openReport(rep); }}
                        className="bg-white border border-gray-200/90 hover:border-black rounded-xl p-4 flex items-start justify-between gap-3 cursor-pointer transition shadow-2xs hover:shadow-xs group"
                      >
                        <div className="flex items-start gap-3 min-w-0">
                          <button
                            type="button"
                            onClick={e => togglePin(rep.id, e)}
                            title={isPinned ? 'Lepas dari favorit' : 'Tandai favorit'}
                            className={`mt-0.5 shrink-0 transition ${isPinned ? 'text-blue-600' : 'text-gray-300 hover:text-gray-600'}`}
                          >
                            <Star size={15} fill={isPinned ? 'currentColor' : 'none'} />
                          </button>
                          <div className="min-w-0">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="text-sm font-bold text-black group-hover:underline underline-offset-2">
                                {rep.title}
                              </span>
                              <span className={`text-[10px] font-bold px-2 py-0.5 rounded-md border ${BADGE_CLASSES[rep.badgeTone]}`}>
                                {rep.scopeBadge}
                              </span>
                            </div>
                            <p className="text-xs text-gray-500 mt-1 leading-relaxed">{rep.description}</p>
                          </div>
                        </div>
                        <Icon size={17} className="text-gray-400 group-hover:text-black shrink-0 mt-0.5" />
                      </div>
                    );
                  })}
                </div>
              </section>
            );
          })}
        </div>
      </div>
    );
  }

  // =========================================================================
  // VIEW 2: DETAIL / PREVIEW LAPORAN + FILTER BULAN + EXPORT EXCEL
  // =========================================================================
  return (
    <div className={embedded ? 'bg-white border border-gray-200/80 rounded-2xl flex flex-col overflow-hidden shadow-2xs' : 'h-full flex flex-col bg-[#F8FAFC] overflow-hidden'}>
      {/* Top Bar */}
      <div className="shrink-0 bg-white border-b border-gray-200 px-4 md:px-6 py-4 space-y-3">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="space-y-1">
            <button
              type="button"
              onClick={() => setSelectedReportId(null)}
              className="inline-flex items-center gap-1.5 text-xs font-bold text-gray-500 hover:text-black transition"
            >
              <ArrowLeft size={14} /> Kembali ke Daftar Laporan
            </button>
            <div className="flex items-center gap-2.5 flex-wrap">
              <h1 className="text-lg md:text-xl font-black text-black">{selectedDef.title}</h1>
              <span className={`text-[11px] font-bold px-2.5 py-0.5 rounded-full border ${BADGE_CLASSES[selectedDef.badgeTone]}`}>
                {selectedDef.scopeBadge}
              </span>
            </div>
            <p className="text-xs text-gray-500">{selectedDef.dataNote}</p>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => loadAllSources()}
              disabled={loading}
              className="h-10 px-3.5 rounded-xl border border-gray-200 bg-white hover:bg-gray-50 text-xs font-bold text-gray-700 inline-flex items-center gap-1.5 transition disabled:opacity-50"
            >
              <RefreshCw size={13} className={loading ? 'animate-spin' : ''} /> Refresh
            </button>
            <button
              type="button"
              onClick={handleDownloadExcel}
              disabled={isExporting || loading || searchedRows.length === 0}
              className="h-10 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center gap-2 transition shadow-2xs disabled:opacity-50"
            >
              <Download size={14} />
              {isExporting ? 'Menyiapkan...' : `Export Excel (${searchedRows.length})`}
            </button>
          </div>
        </div>

        {/* Filter Bar */}
        <div className="flex flex-wrap items-center gap-2.5 pt-2 border-t border-gray-100">
          {selectedDef.supportsMonth && (
            <div className="flex items-center gap-1.5">
              <div className="h-9 flex items-center gap-1 bg-gray-50 px-1 rounded-xl border border-gray-200">
                <button
                  type="button"
                  onClick={() => shiftMonth(-1)}
                  className="p-1.5 hover:bg-white rounded-lg text-gray-500 hover:text-black"
                  aria-label="Bulan sebelumnya"
                >
                  <ChevronLeft size={14} />
                </button>
                <div className="flex items-center gap-1.5 px-2">
                  <CalendarDays size={13} className="text-blue-600" />
                  <input
                    type="month"
                    value={monthFilter}
                    onChange={e => { setMonthFilter(e.target.value); setPage(1); }}
                    className="bg-transparent text-xs font-bold text-gray-800 outline-none cursor-pointer"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => shiftMonth(1)}
                  className="p-1.5 hover:bg-white rounded-lg text-gray-500 hover:text-black"
                  aria-label="Bulan berikutnya"
                >
                  <ChevronRight size={14} />
                </button>
              </div>
              <button
                type="button"
                onClick={() => {
                  setMonthFilter(monthFilter ? '' : currentMonthKey);
                  setPage(1);
                }}
                className="h-9 px-3 rounded-xl border border-gray-200 bg-white hover:bg-gray-50 text-xs font-bold text-gray-700"
              >
                {monthFilter ? 'Semua Waktu' : 'Bulan Ini'}
              </button>
            </div>
          )}

          {selectedDef.supportsDateBasis && (
            <select
              value={dateBasis}
              onChange={e => { setDateBasis(e.target.value as 'selesai' | 'masuk'); setPage(1); }}
              className="h-9 px-3 rounded-xl border border-gray-200 bg-white text-xs font-bold text-gray-800 outline-none focus:border-black"
            >
              <option value="selesai">Basis: Tgl Selesai / Invoice</option>
              <option value="masuk">Basis: Tgl Masuk Tiket</option>
            </select>
          )}

          {selectedDef.supportsBrand && brands.length > 0 && (
            <select
              value={brandOverride}
              onChange={e => { setBrandOverride(e.target.value); setPage(1); }}
              className="h-9 px-3 rounded-xl border border-gray-200 bg-white text-xs font-bold text-gray-800 outline-none focus:border-black"
            >
              <option value="All">Semua Brand</option>
              {brands.map(b => (
                <option key={b.id} value={b.name}>{b.name}</option>
              ))}
            </select>
          )}

          <div className="relative flex-1 min-w-[200px] max-w-xs ml-auto">
            <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
            <input
              type="text"
              value={tableSearch}
              onChange={e => { setTableSearch(e.target.value); setPage(1); }}
              placeholder="Filter isi tabel..."
              className="w-full h-9 pl-8 pr-3 rounded-xl border border-gray-200 bg-gray-50 focus:bg-white text-xs font-semibold outline-none focus:border-black"
            />
          </div>
        </div>
      </div>

      {/* Summary Strip + Preview Table */}
      <div className="flex-1 min-h-0 overflow-y-auto custom-scrollbar p-4 md:p-7 space-y-4">
        {builtReport && (
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            {builtReport.summaryStats.map(stat => (
              <div key={stat.label} className="bg-white border border-gray-200/80 rounded-2xl p-4 shadow-2xs">
                <p className="text-[11px] font-bold text-gray-500 uppercase tracking-wider">{stat.label}</p>
                <p
                  className={`text-lg md:text-xl font-black mt-1 tabular-nums ${
                    stat.tone === 'emerald'
                      ? 'text-emerald-700'
                      : stat.tone === 'rose'
                      ? 'text-rose-700'
                      : stat.tone === 'amber'
                      ? 'text-amber-700'
                      : stat.tone === 'blue'
                      ? 'text-blue-700'
                      : 'text-black'
                  }`}
                >
                  {stat.value}
                </p>
              </div>
            ))}
          </div>
        )}

        <div className="bg-white border border-gray-200/80 rounded-2xl shadow-2xs overflow-hidden">
          {loading ? (
            <div className="py-16 text-center text-xs font-bold text-gray-500 flex flex-col items-center gap-2">
              <RefreshCw size={20} className="animate-spin text-gray-400" />
              Memuat data laporan...
            </div>
          ) : !builtReport || visibleRows.length === 0 ? (
            <div className="py-16 text-center text-xs font-bold text-gray-400">
              Tidak ada data yang cocok dengan filter laporan saat ini.
            </div>
          ) : (
            <>
              <div className="overflow-x-auto custom-scrollbar">
                <table className="w-full text-xs border-collapse">
                  <thead>
                    <tr className="bg-gray-50 border-b border-gray-200 text-gray-600">
                      {builtReport.columns.map(col => (
                        <th
                          key={col.key}
                          className={`px-3.5 py-3 font-black whitespace-nowrap ${
                            col.align === 'right'
                              ? 'text-right'
                              : col.align === 'center'
                              ? 'text-center'
                              : 'text-left'
                          }`}
                        >
                          {col.label}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {visibleRows.map((row, idx) => (
                      <tr key={idx} className="hover:bg-gray-50/80 transition">
                        {builtReport.columns.map(col => {
                          const raw = row[col.key];
                          const isMoneyCol =
                            col.key.includes('(Rp)') ||
                            ['Total', 'TaxTotal', 'InvoiceAmountPaid', 'InvoiceAmountDue', 'UnitAmount', '*UnitAmount', 'LineAmount', 'TaxAmount'].includes(col.key) ||
                            col.key.includes('Nilai');
                          const formatted =
                            typeof raw === 'number' && isMoneyCol
                              ? `Rp ${raw.toLocaleString('id-ID')}`
                              : typeof raw === 'number'
                              ? raw.toLocaleString('id-ID')
                              : String(raw ?? '-');
                          return (
                            <td
                              key={col.key}
                              className={`px-3.5 py-2.5 text-gray-800 whitespace-nowrap max-w-[260px] truncate ${
                                col.align === 'right'
                                  ? 'text-right tabular-nums font-semibold'
                                  : col.align === 'center'
                                  ? 'text-center'
                                  : 'text-left'
                              }`}
                              title={String(raw ?? '')}
                            >
                              {formatted || '-'}
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {totalPages > 1 && (
                <div className="px-4 py-3 border-t border-gray-100 bg-gray-50/60 flex items-center justify-between text-xs text-gray-600">
                  <span>
                    Menampilkan {(safePage - 1) * PAGE_SIZE + 1}–{Math.min(safePage * PAGE_SIZE, searchedRows.length)} dari <b>{searchedRows.length}</b> baris
                  </span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={safePage <= 1}
                      onClick={() => setPage(p => Math.max(1, p - 1))}
                      className="px-2.5 py-1 rounded-lg border border-gray-200 bg-white hover:bg-gray-100 disabled:opacity-40 font-bold"
                    >
                      Sebelumnya
                    </button>
                    <span className="px-2 font-bold">
                      Hal {safePage} / {totalPages}
                    </span>
                    <button
                      type="button"
                      disabled={safePage >= totalPages}
                      onClick={() => setPage(p => Math.min(totalPages, p + 1))}
                      className="px-2.5 py-1 rounded-lg border border-gray-200 bg-white hover:bg-gray-100 disabled:opacity-40 font-bold"
                    >
                      Berikutnya
                    </button>
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
