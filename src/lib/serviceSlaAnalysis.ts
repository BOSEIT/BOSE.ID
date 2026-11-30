import { queueEnteredAt } from '@/lib/ticketStages';

const TECH_ROLE_WAIT_MAP: Record<string, { maxBusinessDays: number; team: 'TECH' | 'AFTER_SALES' | 'BOTH' | 'NONE'; labelId: string }> = {
  'In Queue': { maxBusinessDays: 7, team: 'BOTH', labelId: 'Antrean Teknisi (In Queue)' },
  'On Check': { maxBusinessDays: 5, team: 'BOTH', labelId: 'Sedang Dicek Teknisi (On Check)' },
  'Waiting Pricing': { maxBusinessDays: 2, team: 'AFTER_SALES', labelId: 'Menunggu Pengajuan Harga (Waiting Pricing)' },
  'Approved - Ready to Repair': { maxBusinessDays: 3, team: 'BOTH', labelId: 'Siap Diperbaiki (Approved)' },
  'In Repair': { maxBusinessDays: 3, team: 'BOTH', labelId: 'Sedang Diperbaiki (In Repair)' },
  'Waiting Sparepart': { maxBusinessDays: 10, team: 'AFTER_SALES', labelId: 'Menunggu Sparepart (Waiting Sparepart)' },
  'Cancel Perbaikan': { maxBusinessDays: 3, team: 'BOTH', labelId: 'Copot Part Pembatalan (Cancel Perbaikan)' },
  Completed: { maxBusinessDays: 1, team: 'AFTER_SALES', labelId: 'Selesai Teknisi · Belum Set Ready (Completed)' },
  Void: { maxBusinessDays: 1, team: 'AFTER_SALES', labelId: 'Void · Belum Set Ready' },
  'In Transit to Center': { maxBusinessDays: 3, team: 'AFTER_SALES', labelId: 'Kiriman Cabang ke Pusat (In Transit)' },
  'Shipped to Store': { maxBusinessDays: 3, team: 'AFTER_SALES', labelId: 'Dikirim ke Cabang (Shipped to Store)' },
};

function toMs(ts: unknown): number | null {
  if (!ts) return null;
  if (typeof ts === 'object' && ts !== null) {
    const obj = ts as { toMillis?: () => number; toDate?: () => Date; _seconds?: number; seconds?: number };
    if (typeof obj.toMillis === 'function') return obj.toMillis();
    if (typeof obj.toDate === 'function') return obj.toDate().getTime();
    if (typeof obj._seconds === 'number') return obj._seconds * 1000;
    if (typeof obj.seconds === 'number') return obj.seconds * 1000;
  }
  const parsed = Date.parse(String(ts));
  return Number.isNaN(parsed) ? null : parsed;
}

function wibDateKey(ms: number): { year: number; month: number; day: number; isWeekend: boolean } {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Jakarta',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    weekday: 'short',
  }).formatToParts(new Date(ms));

  const year = Number(parts.find(p => p.type === 'year')?.value || 1970);
  const month = Number(parts.find(p => p.type === 'month')?.value || 1);
  const day = Number(parts.find(p => p.type === 'day')?.value || 1);
  const weekday = parts.find(p => p.type === 'weekday')?.value || 'Mon';
  return { year, month, day, isWeekend: weekday === 'Sat' || weekday === 'Sun' };
}

/**
 * Menghitung jumlah hari kerja (Senin–Jumat, Sabtu & Minggu libur) zona WIB
 * di antara dua timestamp. Hari ke-0 = masih di hari kerja yang sama.
 */
export function countBusinessDaysWib(fromMs: number | null, toMsValue = Date.now()): number {
  if (!fromMs || toMsValue <= fromMs) return 0;
  const start = wibDateKey(fromMs);
  const end = wibDateKey(toMsValue);
  const startUtc = Date.UTC(start.year, start.month - 1, start.day);
  const endUtc = Date.UTC(end.year, end.month - 1, end.day);
  if (endUtc <= startUtc) return 0;

  let businessDays = 0;
  const cursor = new Date(startUtc);
  // Iterasi hari kalender setelah tanggal mulai sampai tanggal akhir (inklusif), max 365 hari.
  for (let i = 0; i < 365 && cursor.getTime() < endUtc; i++) {
    cursor.setUTCDate(cursor.getUTCDate() + 1);
    const dow = cursor.getUTCDay();
    if (dow !== 0 && dow !== 6) businessDays += 1;
  }
  return businessDays;
}

function formatWibDate(ms: number | null): string | null {
  if (!ms) return null;
  return new Intl.DateTimeFormat('id-ID', {
    timeZone: 'Asia/Jakarta',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  }).format(new Date(ms));
}

function stageStartMsOf(ticket: Record<string, unknown>, status: string): number | null {
  if (status === 'In Queue') return queueEnteredAt(ticket) || toMs(ticket.createdAt);
  if (status === 'On Check') return toMs(ticket.assignedAt) || toMs(ticket.updatedAt) || toMs(ticket.createdAt);
  if (status === 'Waiting Pricing') return toMs(ticket.waitingPricingStartedAt) || toMs(ticket.updatedAt) || toMs(ticket.createdAt);
  if (status === 'Waiting Approval') return toMs(ticket.waitingApprovalStartedAt) || toMs(ticket.costSubmittedAt) || toMs(ticket.updatedAt);
  if (status === 'Waiting Sparepart') return toMs(ticket.waitingSparepartStartedAt) || toMs(ticket.updatedAt) || toMs(ticket.createdAt);
  if (status === 'Approved - Ready to Repair' || status === 'In Repair') {
    return toMs(ticket.sparepartArrivedAt) || toMs(ticket.costApprovedAt) || toMs(ticket.updatedAt) || toMs(ticket.createdAt);
  }
  if (status === 'Completed' || status === 'Void') return toMs(ticket.completedAt) || toMs(ticket.updatedAt) || toMs(ticket.createdAt);
  if (status === 'In Transit to Center') return toMs(ticket.inTransitAt) || toMs(ticket.deviceShippedAt) || toMs(ticket.createdAt);
  if (status === 'Shipped to Store') return toMs(ticket.shippedToStoreAt) || toMs(ticket.updatedAt) || toMs(ticket.createdAt);
  return toMs(ticket.updatedAt) || toMs(ticket.createdAt);
}

export interface TicketSlaAnalysis {
  status: string;
  createdAtWib: string | null;
  stageStartedAtWib: string | null;
  totalBusinessDays: number;
  stageBusinessDays: number;
  maxExpectedBusinessDays: number | null;
  isOverdue: boolean;
  isQueueBusy: boolean;
  isWaitingCustomerDecision: boolean;
  assignedTechName: string | null;
  targetTeamToPush: 'TECH' | 'AFTER_SALES' | 'BOTH' | 'NONE';
  managerAlertSummaryId: string | null;
}

/**
 * Analisa waktu tiket berdasarkan hari kerja (Senin–Jumat, Sabtu & Minggu libur)
 * agar Asisten AI bisa bertindak seperti Service Manager:
 * - Masih dalam batas wajar → informasikan tenang ke pelanggan (termasuk info antrean padat di In Queue <= 7 hari kerja)
 * - Melewati batas wajar → eskalasi & push ke Teknisi / After Sales secara internal.
 */
export function analyzeTicketSlaForAi(
  ticket: Record<string, unknown>,
  nowMs = Date.now()
): TicketSlaAnalysis {
  const status = String(ticket.status || 'Consultation');
  const createdMs = toMs(ticket.createdAt);
  const stageStartMs = stageStartMsOf(ticket, status);
  const totalBusinessDays = countBusinessDaysWib(createdMs, nowMs);
  const stageBusinessDays = countBusinessDaysWib(stageStartMs, nowMs);
  const assignedTechName = String(ticket.agentName || '').trim() || null;

  // Jika Waiting Sparepart masih menunggu stok kosong atau belum tiba, toleransi lebih panjang;
  // jika di Approved - Ready to Repair tapi part masih pending gudang, tidak salahkan teknisi.
  const hasPendingPart = Boolean(ticket.partApprovalPending || ticket.manualPendingPart);
  const rule = TECH_ROLE_WAIT_MAP[status] || null;
  const maxExpectedBusinessDays = rule ? rule.maxBusinessDays : null;

  const isWaitingCustomerDecision = status === 'Waiting Approval' || status === 'Awaiting Device' || status === 'Consultation';
  const isOverdue = Boolean(
    rule &&
      maxExpectedBusinessDays !== null &&
      !(status === 'Approved - Ready to Repair' && hasPendingPart) &&
      stageBusinessDays > maxExpectedBusinessDays
  );
  const isQueueBusy = status === 'In Queue' && !isOverdue;

  const targetTeamToPush: TicketSlaAnalysis['targetTeamToPush'] = isOverdue && rule ? rule.team : 'NONE';

  let managerAlertSummaryId: string | null = null;
  if (isOverdue && rule) {
    const techPart = assignedTechName ? ` (Teknisi: ${assignedTechName})` : '';
    const startPart = formatWibDate(stageStartMs) ? ` sejak ${formatWibDate(stageStartMs)}` : '';
    managerAlertSummaryId =
      status === 'In Queue'
        ? `Unit sudah berada di antrean In Queue selama ${stageBusinessDays} hari kerja${startPart} (melewati batas maksimal 7 hari kerja) dan belum diambil teknisi. Customer menanyakan update — mohon Teknisi segera ambil & cek unit, dan After Sales follow-up ke customer.`
        : `Tiket berada di tahap ${rule.labelId}${techPart} selama ${stageBusinessDays} hari kerja${startPart} (batas wajar ${rule.maxBusinessDays} hari kerja) dan belum ada perubahan. Customer sudah menanyakan update — mohon segera ditindaklanjuti.`;
  }

  return {
    status,
    createdAtWib: formatWibDate(createdMs),
    stageStartedAtWib: formatWibDate(stageStartMs),
    totalBusinessDays,
    stageBusinessDays,
    maxExpectedBusinessDays,
    isOverdue,
    isQueueBusy,
    isWaitingCustomerDecision,
    assignedTechName,
    targetTeamToPush,
    managerAlertSummaryId,
  };
}
