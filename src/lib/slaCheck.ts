// SLA breach — definisi tunggal dipakai bersama oleh TicketManagement, TechKanban,
// TeamPerformance, dan TechDashboard: tiket AKTIF yang total umurnya >= 48 jam
// sejak dibuat (di luar tunggu ACC & sparepart), atau fase antrean+teknisi sejak
// masuk antrean >= 24 jam (di luar tunggu ACC, sparepart, dan pengajuan harga admin).
export const SLA_DONE_STATUSES = [
  'Closed', 'Cancelled',
  'Completed', 'Void', 'Ready to Pickup', 'Ready to Ship', 'Shipped to Store', 'Arrived at Store', 'Shipped to Customer',
  'Cancelled - Pending Payment',
];

function toMs(ts: any): number | null {
  if (!ts) return null;
  if (ts.toDate) return ts.toDate().getTime();
  if (typeof ts._seconds === 'number') return ts._seconds * 1000;
  if (typeof ts.seconds === 'number') return ts.seconds * 1000;
  const d = new Date(ts);
  return isNaN(d.getTime()) ? null : d.getTime();
}

function ongoingWait(ticket: any, status: string, startField: string, nowMs: number): number {
  if (ticket?.status !== status) return 0;
  const startMs = toMs(ticket?.[startField]);
  return startMs ? Math.max(0, nowMs - startMs) : 0;
}

export interface TicketSlaMetrics {
  createdMs: number | null;
  queueMs: number | null;
  totalWaitMs: number;
  techWaitMs: number;
  totalHrs: number | null;
  techHrs: number | null;
  totalDeadlineMs: number | null;
  techDeadlineMs: number | null;
  remainingHrs: number | null;
  isDone: boolean;
  isPaused: boolean;
  breached: boolean;
}

export function getTicketSlaMetrics(ticket: any, nowMs = Date.now()): TicketSlaMetrics {
  const isDone = SLA_DONE_STATUSES.includes(ticket?.status);
  const createdMs = toMs(ticket?.createdAt);
  // Pakai waktu masuk antrean paling awal agar saat teknisi mengambil tiket (assignedAt),
  // timer SLA 24 jam tidak ikut ke-reset menjadi 0.
  const queueMs =
    toMs(ticket?.firstQueuedAt) ||
    toMs(ticket?.inQueueAt) ||
    toMs(ticket?.deviceArrivedAt) ||
    toMs(ticket?.techQueuedAt) ||
    toMs(ticket?.assignedAt);

  const approvalWaitMs =
    (Number(ticket?.waitingApprovalMs) || 0) + ongoingWait(ticket, 'Waiting Approval', 'waitingApprovalStartedAt', nowMs);
  const sparepartWaitMs =
    (Number(ticket?.waitingSparepartMs) || 0) + ongoingWait(ticket, 'Waiting Sparepart', 'waitingSparepartStartedAt', nowMs);
  const pricingWaitMs =
    (Number(ticket?.waitingPricingMs) || 0) + ongoingWait(ticket, 'Waiting Pricing', 'waitingPricingStartedAt', nowMs);

  const totalWaitMs = approvalWaitMs + sparepartWaitMs;
  const techWaitMs = approvalWaitMs + sparepartWaitMs + pricingWaitMs;

  const totalHrs = createdMs ? Math.max(0, nowMs - createdMs - totalWaitMs) / 3_600_000 : null;
  const techHrs = queueMs ? Math.max(0, nowMs - queueMs - techWaitMs) / 3_600_000 : null;

  const totalDeadlineMs = createdMs !== null ? createdMs + 48 * 3_600_000 + totalWaitMs : null;
  const techDeadlineMs = queueMs !== null ? queueMs + 24 * 3_600_000 + techWaitMs : null;
  const targetDeadlineMs =
    techDeadlineMs !== null && totalDeadlineMs !== null
      ? Math.min(techDeadlineMs, totalDeadlineMs)
      : (techDeadlineMs ?? totalDeadlineMs);
  const remainingHrs = targetDeadlineMs !== null ? (targetDeadlineMs - nowMs) / 3_600_000 : null;

  const isPaused = ['Waiting Approval', 'Waiting Sparepart', 'Waiting Pricing'].includes(String(ticket?.status || ''));
  const breached = !isDone && ((totalHrs !== null && totalHrs >= 48) || (techHrs !== null && techHrs >= 24));

  return {
    createdMs,
    queueMs,
    totalWaitMs,
    techWaitMs,
    totalHrs,
    techHrs,
    totalDeadlineMs,
    techDeadlineMs,
    remainingHrs,
    isDone,
    isPaused,
    breached,
  };
}

export function isSLABreached(ticket: any): boolean {
  return getTicketSlaMetrics(ticket).breached;
}

// Umur tiket dalam hari sejak dibuat — dipakai buat nandain tiket aktif yang udah
// "nyangkut" lama, terlepas dari udah breach SLA atau belum.
export function getTicketAgeDays(ticket: any): number {
  const ms = toMs(ticket?.createdAt);
  if (!ms) return 0;
  return Math.floor((Date.now() - ms) / (1000 * 60 * 60 * 24));
}

// Umur mandek di tahap saat ini (hari) sejak update terakhir — membantu deteksi tiket diam.
export function getStageIdleDays(ticket: any, nowMs = Date.now()): number {
  const ms = toMs(ticket?.updatedAt) || toMs(ticket?.createdAt);
  if (!ms) return 0;
  return Math.max(0, Math.floor((nowMs - ms) / (1000 * 60 * 60 * 24)));
}
