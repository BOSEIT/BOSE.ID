import { serverTimestamp } from 'firebase/firestore';
import { isCancelledTicket } from '@/lib/serviceBilling';
import { buildWaitingTimeFields } from '@/lib/ticketTiming';

// Alur batal servis: tiket yang unitnya SUDAH di tangan kita nggak boleh langsung
// diarsip pas dibatalin — unitnya masih harus dibalikin ke customer (diambil /
// dikirim ke toko / ke alamat). Jadi batal = masuk kolom Pickup / Pengiriman dengan
// flag isCancelled, cancel fee (kalau ada) ditagih pas serah terima, dan tiket baru
// resmi jadi 'Cancelled' (arsip) setelah unit diserahkan lewat PaymentConfirmModal.

// Status di mana unit fisiknya belum pernah kami terima — batal di sini boleh
// langsung tutup, nggak ada yang perlu dibalikin.
const UNIT_NOT_RECEIVED_STATUSES = ['Consultation', 'Awaiting Device'];

// Pengecualian: walk-in di toko cabang juga mulai dari 'Awaiting Device' (nunggu dikirim
// ke Service Center), padahal unitnya udah di toko — itu tetap harus dibalikin.
export const isUnitWithUs = (t: any): boolean =>
  t?.origin === 'walk_in' || !UNIT_NOT_RECEIVED_STATUSES.includes(t?.status);

// Unit lagi di meja teknisi (udah dibongkar/dicek/dipasang part) — batal di sini harus
// lewat teknisi dulu ('Cancel Perbaikan': copot part / rakit ulang), baru ke Pickup.
// 'In Queue' nggak termasuk: unitnya belum disentuh, bisa langsung dibalikin.
const TECH_BENCH_STATUSES = ['On Check', 'In Repair', 'Approved - Ready to Repair', 'Waiting Sparepart', 'Waiting Pricing', 'Waiting Approval', 'Completed'];

export const isOnTechBench = (t: any): boolean => TECH_BENCH_STATUSES.includes(t?.status);

export const canRestoreCancel = (t: any): boolean => isCancelledTicket(t) && !t?.mergedIntoTicketId;

// Status asal yang kalau lanjut ke Ready to Pickup/Ship berarti itu pengembalian unit
// karena batal (bukan karena selesai diperbaiki).
const CANCEL_SOURCE_STATUSES = ['Waiting Cancel', 'Cancel Perbaikan', 'Cancelled - Pending Payment'];

export const returnStatusFor = (t: any): 'Ready to Pickup' | 'Ready to Ship' =>
  t?.pickupMethod === 'SHIP_TO_STORE' ? 'Ready to Ship' : 'Ready to Pickup';

// Snapshot kondisi tiket SEBELUM masuk alur batal (status & status biaya) — dipakai
// "Pulihkan Tiket" buat balikin tiket persis ke posisi terakhirnya. Cuma diambil di
// langkah batal PERTAMA (alur batal bisa beberapa langkah: Cancel Perbaikan → Pickup →
// Cancelled), biar yang kesimpen tetap kondisi asli, bukan status batal perantara.
export function preCancelSnapshot(t: any, nextStatus?: string): Record<string, any> {
  if (!t || isCancelledTicket(t)) return {};
  if (nextStatus !== undefined && !String(nextStatus).includes('Cancel')) return {};
  return { preCancel: { status: t.status ?? null, costStatus: t.costStatus ?? null } };
}

export function cancelReturnFields(t: any, fee: number, byName: string): Record<string, any> {
  return {
    ...preCancelSnapshot(t),
    status: returnStatusFor(t),
    isCancelled: true,
    cancelFee: fee,
    cancelledAt: serverTimestamp(),
    cancelledBy: byName,
    ...(fee === 0 ? { costStatus: 'Cancelled Free' } : {}),
  };
}

export function cancelReturnMessage(fee: number): string {
  return fee > 0
    ? `❌ Perbaikan dibatalkan. Sesuai ketentuan, terdapat Biaya Pengecekan sebesar Rp ${fee.toLocaleString('id-ID')} yang dibayarkan saat serah terima unit. Tim kami akan menghubungi Anda untuk koordinasi pengambilan / pengiriman kembali perangkat.`
    : `❌ Perbaikan dibatalkan tanpa biaya. Tim kami akan menghubungi Anda untuk koordinasi pengambilan / pengiriman kembali perangkat.`;
}

// Dipakai di handler status generik (confirm modal) — kalau transisinya dari status
// batal ke Ready to Pickup/Ship, ikut tandai isCancelled biar penutupnya nanti jadi
// 'Cancelled', bukan 'Closed' kayak servis yang selesai.
export function cancelFlagsForTransition(t: any, action: string, byName: string): Record<string, any> {
  // Masuk alur batal lewat handler status generik (mis. 'Cancel Perbaikan' / 'Cancelled')
  // — simpan kondisi sebelum batal buat "Pulihkan Tiket".
  if (String(action).includes('Cancel')) return preCancelSnapshot(t, action);
  if (!CANCEL_SOURCE_STATUSES.includes(t?.status)) return {};
  if (!['Ready to Pickup', 'Ready to Ship'].includes(action)) return {};
  return {
    isCancelled: true,
    cancelledAt: serverTimestamp(),
    cancelledBy: byName,
    ...(t.status === 'Cancelled - Pending Payment' ? { cancelFeePaid: true } : {}),
  };
}

// Nominal yang masih perlu ditagih pas serah terima unit batal.
export const outstandingCancelFee = (t: any): number =>
  t?.isCancelled && !t?.cancelFeePaid ? Number(t.cancelFee) || 0 : 0;

// ─── Pulihkan tiket batal ────────────────────────────────────────────────────────

export type RestoreTarget = 'previous' | 'queue';

// Walk-in / stok internal / yang udah pernah masuk antrean teknisi = unitnya di kita.
export const queueStatusFor = (t: any) =>
  t?.ticketType === 'INTERNAL_STOCK_REPAIR' || t?.origin === 'walk_in' || t?.techQueuedAt ? 'In Queue' : 'Consultation';

// Tiket batal lama (sebelum ada snapshot preCancel) — tebakan terbaik dari datanya.
const fallbackPreviousStatus = (t: any) => (t?.completedAt ? 'Completed' : queueStatusFor(t));

export const restorePreviousStatus = (t: any): string => t?.preCancel?.status || fallbackPreviousStatus(t);

/**
 * Field buat mulihin tiket batal. 'previous' = balik ke kondisi persis sebelum batal;
 * 'queue' = unit dikerjain ulang dari antrean teknisi. Rincian biaya yang diedit
 * SETELAH batal (mis. diubah jadi garansi Rp 0) tetap dipakai — yang dibuang cuma
 * penanda batalnya.
 */
export function restoreFields(t: any, target: RestoreTarget): Record<string, any> {
  const hasItems = Array.isArray(t?.costDetails) && t.costDetails.length > 0;
  // 'Cancelled Free' cuma penanda batal gratis — ganti ke status biaya sebelum batal.
  let costStatus = t?.costStatus === 'Cancelled Free'
    ? (t?.preCancel ? t.preCancel.costStatus : (hasItems ? 'Needs Pricing' : null))
    : (t?.costStatus ?? null);

  let status = target === 'queue' ? queueStatusFor(t) : restorePreviousStatus(t);
  // Biaya udah di-ACC setelah batal, tapi sebelum batal masih nunggu ACC — lanjut ke
  // tahap sesudah ACC, bukan nyangkut nunggu persetujuan yang udah kejadian.
  if (costStatus === 'Approved' && status === 'Waiting Approval') status = t?.awaitingPart ? 'Waiting Sparepart' : 'Approved - Ready to Repair';
  if (target === 'queue' && ['Offer Rejected', 'Rejected'].includes(costStatus)) costStatus = hasItems ? 'Needs Pricing' : null;

  return {
    status,
    costStatus,
    ...buildWaitingTimeFields(t, status),
    isCancelled: null,
    cancelledAt: null,
    cancelledBy: null,
    cancelFee: null,
    cancelFeePaid: null,
    cancelFeeSent: null,
    cancelReason: null,
    cancelPerbaikanAt: null,
    cancelPerbaikanBy: null,
    preCancel: null,
    closedAt: null,
    closedByEmail: null,
    closedByName: null,
    requestTakeBy: null,
    requestTakeName: null,
    requestTakeStatus: null,
    // Serah terima unit batal (cancel fee) udah kecatat — itu bukan pembayaran perbaikan,
    // jangan kebaca "lunas" di dashboard pas tiketnya lanjut lagi.
    paymentConfirmed: null,
    paymentConfirmedAmount: null,
    paymentMethod: null,
    paymentConfirmedAt: null,
    ...(status === 'In Queue' ? { techQueuedAt: serverTimestamp() } : {}),
  };
}
