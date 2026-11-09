import { formatIndoDate } from '@/lib/ticketExportHelper';

// Baris Excel Team Performance — dipakai export per orang (TechDashboard/CSDashboard)
// dan export semua staff, biar kolomnya selalu sama. Sengaja tanpa nominal biaya.
const DIFFICULTY_LABELS: Record<number, string> = { 1: 'Gampang', 2: 'Sedang', 3: 'Lama' };

const toDate = (v: any): Date => (v?.toDate ? v.toDate() : new Date(v));

export const customerNameOf = (t: any): string => t.userName || t.guestName || '-';

// Waktu penanganan front desk = umur total tiket (createdAt -> closedAt),
// dikurangi jendela aktif teknisi (techQueuedAt -> completedAt) kalau ada.
// Sama polanya kayak fix di TechDashboard yang ngurangin waktu nunggu di luar
// kendali si penanggung jawab metriknya.
export function getFrontDeskHandlingHours(t: any): number {
  const start = toDate(t.createdAt);
  const end = toDate(t.closedAt);
  let techActiveMs = 0;
  if (t.techQueuedAt && t.completedAt) {
    techActiveMs = Math.max(0, toDate(t.completedAt).getTime() - toDate(t.techQueuedAt).getTime());
  }
  return Math.max(0, (end.getTime() - start.getTime()) - techActiveMs) / 3_600_000;
}

export function techExportRow(t: any, index: number, technicianName?: string): Record<string, string | number> {
  const jamPengerjaan = t.techQueuedAt && t.completedAt
    ? ((toDate(t.completedAt).getTime() - toDate(t.techQueuedAt).getTime()) / 3_600_000).toFixed(1)
    : '-';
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
    "Waktu Penanganan (jam)": t.createdAt && t.closedAt ? getFrontDeskHandlingHours(t).toFixed(1) : '-',
    "Klaim Garansi": t.isWarranty ? 'Ya' : 'Tidak',
    "Prioritas": t.isPriority ? 'Ya' : 'Tidak',
  };
}
