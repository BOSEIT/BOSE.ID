import { serverTimestamp, increment } from 'firebase/firestore';
import { workingMsBetween } from '@/lib/serviceOperatingHours';

// "Rata-rata Waktu Penyelesaian" (TechDashboard) ngukur techQueuedAt -> completedAt,
// tapi rentang itu suka kepotong lama nunggu ACC biaya dari pelanggan atau nunggu
// sparepart datang — dua-duanya di luar kendali teknisi, jangan sampai bikin tiket
// gampang keliatan "lama" cuma karena nunggu approval/part berhari-hari.
// Field-field ini nyatet total durasi nunggu itu per tiket, dipanggil tiap kali
// status tiket pindah (drag-drop, tombol aksi, ataupun keputusan approval customer),
// biar TechDashboard bisa ngurangin durasi ini dari total waktu penyelesaian.
const WAITING_STATUSES: Record<string, { startField: string; totalField: string }> = {
  'Waiting Approval': { startField: 'waitingApprovalStartedAt', totalField: 'waitingApprovalMs' },
  'Waiting Sparepart': { startField: 'waitingSparepartStartedAt', totalField: 'waitingSparepartMs' },
  // Dulu numpang di 'Waiting Sparepart' — sekarang statusnya sendiri, jadi durasi
  // "nunggu Admin ngajuin harga" kelacak terpisah dari "nunggu part fisik datang".
  'Waiting Pricing': { startField: 'waitingPricingStartedAt', totalField: 'waitingPricingMs' },
};

function toMs(ts: any): number | null {
  if (!ts) return null;
  if (ts.toDate) return ts.toDate().getTime();
  const d = new Date(ts);
  return isNaN(d.getTime()) ? null : d.getTime();
}

/**
 * Hitung field tambahan (start timestamp / increment durasi) yang perlu ditulis
 * bareng `status: nextStatus` supaya waktu nunggu approval/sparepart kecatat.
 * Aman dipanggil untuk transisi status apa pun — cuma nulis field kalau status
 * sebelum/sesudahnya termasuk status "nunggu" yang dilacak.
 */
// Default pakai FieldValue client SDK; route server (Admin SDK) wajib kirim FieldValue
// milik firebase-admin — sentinel client nggak dikenali Admin SDK.
export type FieldValueFactory = { serverTimestamp: () => any; increment: (n: number) => any };
const clientFieldValues: FieldValueFactory = { serverTimestamp, increment };

// Stempel tahap buat rincian waktu tiket (lib/ticketStages) — cuma ditulis sekali, biar
// nggak ke-reset kayak techQueuedAt yang ditimpa pas teknisi ambil tiket.
export function buildStageTimeFields(currentTicket: any, nextStatus: string, fv: FieldValueFactory = clientFieldValues): Record<string, any> {
  if (nextStatus === 'In Queue' && !currentTicket?.firstQueuedAt) {
    return { firstQueuedAt: currentTicket?.inQueueAt || currentTicket?.deviceArrivedAt || currentTicket?.techQueuedAt || fv.serverTimestamp() };
  }
  if (['Ready to Pickup', 'Ready to Ship'].includes(nextStatus) && !currentTicket?.customerNotifiedAt) {
    return { customerNotifiedAt: fv.serverTimestamp() };
  }
  if (nextStatus === 'Arrived at Store' && !currentTicket?.arrivedAtStoreAt) {
    return { arrivedAtStoreAt: fv.serverTimestamp() };
  }
  return {};
}

export function buildWaitingTimeFields(currentTicket: any, nextStatus: string, fv: FieldValueFactory = clientFieldValues): Record<string, any> {
  const prevStatus = currentTicket?.status;
  if (!prevStatus || prevStatus === nextStatus) return {};
  const fields: Record<string, any> = buildStageTimeFields(currentTicket, nextStatus, fv);

  const prevWaiting = WAITING_STATUSES[prevStatus];
  if (prevWaiting) {
    const startMs = toMs(currentTicket[prevWaiting.startField]);
    if (startMs) {
      fields[prevWaiting.totalField] = fv.increment(Date.now() - startMs);
      fields.techWaitWorkMs = fv.increment(workingMsBetween(startMs, Date.now())); // untuk SLA teknisi (jam kerja)
    }
  }

  const nextWaiting = WAITING_STATUSES[nextStatus];
  if (nextWaiting) {
    fields[nextWaiting.startField] = fv.serverTimestamp();
  }

  return fields;
}
