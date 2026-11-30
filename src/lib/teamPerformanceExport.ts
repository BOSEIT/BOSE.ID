import { formatIndoDate } from '@/lib/ticketExportHelper';

// Baris Excel Team Performance — dipakai export per orang (TechDashboard/CSDashboard)
// dan export semua staff, biar kolomnya selalu sama. Sengaja tanpa nominal biaya.
const DIFFICULTY_LABELS: Record<number, string> = { 1: 'Gampang', 2: 'Sedang', 3: 'Lama' };

const toMs = (v: any): number | null => {
  if (!v) return null;
  if (typeof v?.toDate === 'function') return v.toDate().getTime();
  if (typeof v?._seconds === 'number') return v._seconds * 1000;
  if (typeof v?.seconds === 'number') return v.seconds * 1000;
  const ms = new Date(v).getTime();
  return isNaN(ms) ? null : ms;
};

export const customerNameOf = (t: any): string => t.userName || t.guestName || '-';

// Waktu pengerjaan aktif teknisi (jam): dimulai sejak tiket diambil (assignedAt,
// fallback techQueuedAt untuk tiket lama) hingga Completed, dikurangi waktu tunggu
// di luar kendali teknisi (ACC customer, tunggu part, dan tunggu harga admin).
// Dipakai seragam oleh TeamPerformance, TechDashboard, dan Excel export.
export function getTechActiveHours(t: any): number | null {
  const startMs = toMs(t?.assignedAt) || toMs(t?.techQueuedAt) || toMs(t?.firstQueuedAt);
  const endMs = toMs(t?.completedAt);
  if (!startMs || !endMs || endMs < startMs) return null;
  const waitingMs =
    (Number(t?.waitingApprovalMs) || 0) +
    (Number(t?.waitingSparepartMs) || 0) +
    (Number(t?.waitingPricingMs) || 0);
  return Math.max(0, (endMs - startMs) - waitingMs) / 3_600_000;
}

// Waktu penanganan front desk / after sales (jam): sejak unit diterima masuk
// (firstQueuedAt / deviceArrivedAt, fallback createdAt) sampai siap diambil/dikirim
// (customerNotifiedAt / readyAt, fallback closedAt), dikurangi waktu kerja aktif
// teknisi dan waktu tunggu eksternal (ACC customer & tunggu part). Waktu pengajuan
// harga (waitingPricingMs) tetap menjadi bagian tanggung jawab admin/CS.
export function getFrontDeskHandlingHours(t: any): number {
  const startMs = toMs(t?.firstQueuedAt) || toMs(t?.deviceArrivedAt) || toMs(t?.inQueueAt) || toMs(t?.createdAt);
  const endMs = toMs(t?.customerNotifiedAt) || toMs(t?.readyAt) || toMs(t?.closedAt);
  if (!startMs || !endMs || endMs < startMs) return 0;

  const techStartMs = toMs(t?.assignedAt) || toMs(t?.techQueuedAt);
  const techEndMs = toMs(t?.completedAt);
  const allWaitMs =
    (Number(t?.waitingApprovalMs) || 0) +
    (Number(t?.waitingSparepartMs) || 0) +
    (Number(t?.waitingPricingMs) || 0);
  const externalWaitMs =
    (Number(t?.waitingApprovalMs) || 0) +
    (Number(t?.waitingSparepartMs) || 0);

  let techBenchActiveMs = 0;
  if (techStartMs && techEndMs && techEndMs >= techStartMs) {
    techBenchActiveMs = Math.max(0, (techEndMs - techStartMs) - allWaitMs);
  }
  return Math.max(0, (endMs - startMs) - techBenchActiveMs - externalWaitMs) / 3_600_000;
}

export function techExportRow(t: any, index: number, technicianName?: string): Record<string, string | number> {
  const activeHrs = getTechActiveHours(t);
  const jamPengerjaan = activeHrs !== null ? activeHrs.toFixed(1) : '-';
  const statusBiaya = t.costStatus === 'Approved' ? 'Disetujui (ACC)'
    : t.costStatus === 'Offer Rejected' ? 'Ditolak (Butuh Negosiasi CS)'
    : t.costStatus === 'Awaiting Approval' ? 'Menunggu Konfirmasi Customer'
    : t.costStatus === 'Needs Pricing' ? 'Butuh Pengajuan Harga'
    : t.costStatus === 'Rejected' ? 'Ditolak'
    : '-';

  return {
    "No": index + 1,
    ...(technicianName !== undefined ? { "Teknisi": technicianName } : {}),
    "Ticket ID": t.id,
    "Pelanggan": customerNameOf(t),
    "Tgl Dibuat": formatIndoDate(t.createdAt),
    "Tgl Update Terakhir": formatIndoDate(t.updatedAt),
    "Merk": t.brand || '-',
    "Perangkat": t.productName || '-',
    "Toko/Cabang": t.location || 'Pusat',
    "Keluhan Awal": t.issueSummary || '-',
    "Diagnosa Teknisi": t.techNotes || '-',
    "Status Saat Ini": t.status,
    "Status Biaya": statusBiaya,
    "Kategori": typeof t.difficulty === 'number' ? `${t.difficulty} · ${DIFFICULTY_LABELS[t.difficulty]}` : '-',
    "Waktu Pengerjaan (jam)": jamPengerjaan,
    "Tingkat Prioritas": t.isPriority ? 'PRIORITAS TINGGI' : 'Reguler',
    "Klaim Garansi": t.isWarranty ? 'Ya' : 'Tidak',
  };
}

export function csExportRow(t: any, index: number, staffName?: string): Record<string, string | number> {
  return {
    "No": index + 1,
    ...(staffName !== undefined ? { "After Sales": staffName } : {}),
    "Ticket ID": t.id,
    "Pelanggan": customerNameOf(t),
    "Tgl Dibuat": formatIndoDate(t.createdAt),
    "Tgl Ditutup": formatIndoDate(t.closedAt),
    "Merk": t.brand || '-',
    "Perangkat": t.productName || '-',
    "Toko/Cabang": t.location || 'Pusat',
    "Status Akhir": t.status,
    "Respons Staf Pertama (mnt kerja)": Array.isArray(t.staffResponses) && t.staffResponses[0] ? t.staffResponses[0].workMinutes : '-',
    "Waktu Penanganan (jam)": t.createdAt && t.closedAt ? getFrontDeskHandlingHours(t).toFixed(1) : '-',
    "Klaim Garansi": t.isWarranty ? 'Ya' : 'Tidak',
    "Prioritas": t.isPriority ? 'Ya' : 'Tidak',
  };
}
