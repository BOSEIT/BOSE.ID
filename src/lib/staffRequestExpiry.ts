/**
 * "Minta Staf" tidak boleh menggantung selamanya: bila pelanggan diam 2 hari kerja, tandanya dilepas.
 * Kalau staf belum pernah membalas, tiket tetap berada di "Wajib Balas" supaya tidak hilang diam-diam.
 */
import { tsToMs, workMinutesBetween } from '@/lib/staffResponseKpi';

/** 2 hari kerja @ 08.30–17.00. */
export const STAFF_REQUEST_EXPIRY_WORK_MINUTES = 2 * 510;

/** Kandidat: Minta Staf, atau eskalasi chat ke After Sales (keduanya muncul di filter "Minta Staf"). */
export const isExpirableStaffFlag = (t: Record<string, unknown>) =>
  !['Closed', 'Cancelled', 'Void'].includes(String(t.status || '')) &&
  Boolean(t.humanRequested || (t.aiManagerEscalated && t.aiManagerDivision !== 'TECH'));

/** Diam dihitung dari aktivitas pelanggan terakhir: pesan terakhirnya atau saat ia meminta staf. */
export function isStaffRequestExpired(t: Record<string, unknown>, lastCustomerMessageMs: number, nowMs = Date.now()) {
  if (!isExpirableStaffFlag(t)) return false;
  const since =
    Math.max(lastCustomerMessageMs, tsToMs(t.lastCustomerMessageAt), tsToMs(t.humanRequestedAt), tsToMs(t.staffWaitSince)) ||
    tsToMs(t.aiManagerEscalatedAt);
  return since > 0 && workMinutesBetween(since, nowMs) >= STAFF_REQUEST_EXPIRY_WORK_MINUTES;
}
