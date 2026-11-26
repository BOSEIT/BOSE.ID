import * as XLSX from 'xlsx';
import { billedRepairAmount, displayInvoiceNumber, invoiceDateOf, isCancelledTicket } from '@/lib/serviceBilling';

const BULAN_ID = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];

const toValidDate = (val: any): Date | null => {
  if (!val) return null;
  try {
    const d = val.toDate ? val.toDate() : new Date(val);
    return isNaN(d.getTime()) ? null : d;
  } catch {
    return null;
  }
};

/**
 * Format tanggal untuk semua export Excel: "Oktober 19 2026" (bulan tanggal tahun)
 */
export const formatIndoDate = (val: any): string => {
  const d = toValidDate(val);
  if (!d) return '-';
  return `${BULAN_ID[d.getMonth()]} ${d.getDate()} ${d.getFullYear()}`;
};

/** Sama dengan formatIndoDate + jam: "Oktober 19 2026 14:05" */
export const formatIndoDateTime = (val: any): string => {
  const d = toValidDate(val);
  if (!d) return '-';
  return `${formatIndoDate(d)} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};

/**
 * Menghitung durasi hari penanganan tiket:
 * - Jika sudah selesai / batal: durasi dari tgl masuk sampai tgl selesai/batal
 * - Jika masih aktif: durasi dari tgl masuk sampai hari ini
 */
export const getTicketDurationDays = (t: any): number | string => {
  const startRaw = t.createdAt || t.updatedAt;
  if (!startRaw) return '-';
  const startDate = startRaw.toDate ? startRaw.toDate() : new Date(startRaw);
  if (isNaN(startDate.getTime())) return '-';

  const isDoneOrCancelled = [
    'Closed', 'Completed', 'Void', 'Ready to Pickup', 'Ready to Ship',
    'Shipped to Store', 'Arrived at Store', 'Shipped to Customer'
  ].includes(t.status) || (t.status && t.status.includes('Cancel'));

  let endDate: Date;
  if (isDoneOrCancelled) {
    const endRaw = t.closedAt || t.completedAt || t.updatedAt;
    endDate = endRaw?.toDate ? endRaw.toDate() : endRaw ? new Date(endRaw) : new Date();
    if (isNaN(endDate.getTime())) endDate = new Date();
  } else {
    endDate = new Date();
  }

  const diffMs = endDate.getTime() - startDate.getTime();
  return Math.max(0, Math.floor(diffMs / (1000 * 60 * 60 * 24)));
};

/**
 * Konversi 1 tiket menjadi baris data 33 kolom standar terpadu
 */
export const formatTicketForExcel = (t: any, index: number) => {
  const isDone = [
    'Closed', 'Completed', 'Void', 'Ready to Pickup', 'Ready to Ship',
    'Shipped to Store', 'Arrived at Store', 'Shipped to Customer'
  ].includes(t.status);
  const isCancelled = isCancelledTicket(t);

  let statusKategori = 'Sedang Diproses (Open)';
  if (t.mergedIntoTicketId) {
    statusKategori = `Digabung ke ${t.mergedIntoTicketId}`;
  } else if (t.status === 'Cancelled') {
    statusKategori = 'Dibatalkan (Cancelled)';
  } else if (isCancelled) {
    statusKategori = 'Dibatalkan — Unit Sedang Dikembalikan';
  } else if (t.status === 'Void' || t.voidCheck) {
    statusKategori = 'Void (Selesai Tanpa Perbaikan)';
  } else if (['Closed', 'Completed'].includes(t.status)) {
    statusKategori = 'Selesai (Completed/Closed)';
  }

  // Tgl selesai = kapan unit selesai DIPERBAIKI (completedAt) / dibatalkan — sama dengan
  // tanggal & bulan di invoice. Dulu closedAt duluan (tgl serah terima ke pelanggan),
  // jadi bisa beda bulan sama invoice-nya.
  let tglSelesai = 'Sedang Diproses';
  if (isCancelled) {
    tglSelesai = `${formatIndoDate(invoiceDateOf(t) || t.updatedAt)} (Batal)`;
  } else if (isDone) {
    tglSelesai = formatIndoDate(invoiceDateOf(t) || t.updatedAt);
  }

  const tglMasuk = formatIndoDate(t.createdAt || t.updatedAt);
  const durasiHari = getTicketDurationDays(t);

  // Tiket batal nggak ada biaya perbaikan yang ditagih (penawaran yang ditolak/batal
  // jangan kebaca sebagai pendapatan) — yang masuk cuma cancel fee.
  const repairCost = billedRepairAmount(t);
  const cancelFee = Number(t.cancelFee) || 0;
  const totalCharge = isCancelled ? cancelFee : repairCost;

  // Harga = nilai penuh pengajuan (termasuk part yang digratiskan garansi), selisihnya
  // ke biaya yang beneran ditagih masuk ke kolom Diskon — jadi tiket garansi tampil
  // "Harga X, Diskon 100%", bukan harga 0.
  const costItems: any[] = !isCancelled && Array.isArray(t.costDetails) ? t.costDetails : [];
  const itemsGross = costItems.reduce((sum, it) => {
    const qty = Math.max(1, Number(it.quantity ?? it.qty) || 1);
    return sum + (Number(it.price) || 0) * qty;
  }, 0);
  const grossPrice = Math.max(itemsGross, repairCost);
  const discountAmount = Math.max(0, grossPrice - repairCost);
  const allItemsFree = costItems.length > 0 && costItems.every(it => it.isFree);
  const discountPct = grossPrice > 0
    ? Math.round((discountAmount / grossPrice) * 100)
    : allItemsFree ? 100 : 0;

  const statusBiaya = t.costStatus === 'Approved' ? 'Disetujui (ACC)'
    : t.costStatus === 'Offer Rejected' ? 'Ditolak (Butuh Negosiasi CS)'
    : t.costStatus === 'Awaiting Approval' ? 'Menunggu Konfirmasi Customer'
    : t.costStatus === 'Needs Pricing' ? 'Butuh Pengajuan Harga'
    : t.costStatus === 'Rejected' ? 'Ditolak'
    : '-';

  return {
    "No": index + 1,
    "Ticket ID": t.id || '-',
    "No. Invoice": displayInvoiceNumber(t) || '-',
    "Tgl Masuk (Dibuat)": tglMasuk,
    "Tgl Selesai / Ditutup": tglSelesai,
    "Durasi (Hari)": durasiHari,
    "Status Terakhir": t.status || '-',
    "Kategori Status": statusKategori,
    "Status Biaya": statusBiaya,
    "Pelanggan": t.userName || t.guestName || t.userEmail || 'Tamu',
    "No. Telepon / WA": t.phone || t.userPhone || '-',
    "Email": t.userEmail || '-',
    "Merk": t.brand || '-',
    "Perangkat": t.productName || '-',
    "Kategori": t.productCategory || '-',
    "Serial Number": t.serialNumber && t.serialNumber !== '-' ? t.serialNumber : (t.snReference?.sn || '-'),
    "Toko/Cabang": t.location || t.storeLocation || 'Pusat',
    "Tipe Tiket": t.ticketType === 'INTERNAL_STOCK_REPAIR' ? 'Internal Toko' : 'Customer',
    "Keluhan": t.issueSummary || t.issue || '-',
    "Kelengkapan": t.kelengkapan || '-',
    "Diagnosa Teknisi": t.techNotes || '-',
    "Teknisi Penanggung Jawab": t.agentName || (t.agentEmail ? t.agentEmail.split('@')[0] : 'Belum Ditugaskan'),
    "Tipe Garansi": t.isWarranty ? 'Ya (Klaim Garansi)' : 'Tidak (Reguler)',
    "Tukar Unit": t.isExchange ? 'Ya' : 'Tidak',
    "Harga (Rp)": grossPrice,
    "Diskon (%)": `${discountPct}%`,
    "Diskon (Rp)": discountAmount,
    "Biaya Perbaikan (Rp)": repairCost,
    "Biaya Batal/Cek (Rp)": cancelFee,
    "Total Tagihan / Pendapatan (Rp)": totalCharge,
    "Status Pembayaran": t.paymentConfirmed ? 'Lunas (Terkonfirmasi)' : (t.paymentStatus || 'Belum Lunas'),
    "Nominal Pembayaran (Rp)": Number(t.paymentConfirmedAmount) || 0,
    "Metode Pembayaran": t.paymentMethod || '-'
  };
};

/**
 * Lebar kolom standar untuk Sheet Detail Tiket
 */
export const TICKET_EXCEL_COL_WIDTHS = [
  { wch: 6 },   // No
  { wch: 18 },  // Ticket ID
  { wch: 18 },  // No. Invoice
  { wch: 18 },  // Tgl Masuk (Dibuat)
  { wch: 26 },  // Tgl Selesai / Ditutup
  { wch: 14 },  // Durasi (Hari)
  { wch: 20 },  // Status Terakhir
  { wch: 25 },  // Kategori Status
  { wch: 25 },  // Status Biaya
  { wch: 22 },  // Pelanggan
  { wch: 18 },  // No. Telepon / WA
  { wch: 24 },  // Email
  { wch: 12 },  // Merk
  { wch: 25 },  // Perangkat
  { wch: 10 },  // Kategori
  { wch: 20 },  // Serial Number
  { wch: 16 },  // Toko/Cabang
  { wch: 16 },  // Tipe Tiket
  { wch: 32 },  // Keluhan
  { wch: 22 },  // Kelengkapan
  { wch: 32 },  // Diagnosa Teknisi
  { wch: 25 },  // Teknisi Penanggung Jawab
  { wch: 20 },  // Tipe Garansi
  { wch: 12 },  // Tukar Unit
  { wch: 18 },  // Harga
  { wch: 12 },  // Diskon (%)
  { wch: 16 },  // Diskon (Rp)
  { wch: 20 },  // Biaya Perbaikan
  { wch: 18 },  // Biaya Batal
  { wch: 25 },  // Total Tagihan / Pendapatan
  { wch: 24 },  // Status Pembayaran
  { wch: 22 },  // Nominal Pembayaran
  { wch: 18 },  // Metode Pembayaran
];

export interface SummarySheetConfig {
  title: string;
  rows: Array<Record<string, any>>;
  colWidths?: Array<{ wch: number }>;
}

export interface ExportTicketsOptions {
  tickets: any[];
  fileName: string;
  sheetName?: string;
  summarySheet?: SummarySheetConfig;
}

/**
 * Fungsi serbaguna untuk menghasilkan file Excel Laporan Tiket Layanan yang terstandar
 */
export function exportUnifiedTicketsExcel({
  tickets,
  fileName,
  sheetName = 'Detail Tiket Service',
  summarySheet
}: ExportTicketsOptions): void {
  const workbook = XLSX.utils.book_new();

  // 1. Tambahkan Summary Sheet jika ada (misal: Ringkasan & KPI Dashboard)
  if (summarySheet && summarySheet.rows.length > 0) {
    const wsSummary = XLSX.utils.json_to_sheet(summarySheet.rows);
    if (summarySheet.colWidths) {
      wsSummary['!cols'] = summarySheet.colWidths;
    }
    XLSX.utils.book_append_sheet(workbook, wsSummary, summarySheet.title);
  }

  // 2. Tambahkan Detail Sheet (33 kolom standar terpadu)
  const detailRows = tickets.map((t, index) => formatTicketForExcel(t, index));
  const wsDetail = XLSX.utils.json_to_sheet(detailRows);
  wsDetail['!cols'] = TICKET_EXCEL_COL_WIDTHS;
  XLSX.utils.book_append_sheet(workbook, wsDetail, sheetName);

  // 3. Tulis dan unduh file
  XLSX.writeFile(workbook, fileName);
}
