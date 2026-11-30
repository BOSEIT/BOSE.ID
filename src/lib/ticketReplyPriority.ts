/**
 * Shared helpers to classify whether a service ticket genuinely requires a human CS/Admin reply
 * (vs handled automatically by the consultation bot) and calculate SLA wait time.
 */

export type HumanReplyLevel = 'customer_pushed' | 'bot_escalated' | 'none';

export interface TicketReplyLike {
  status?: string;
  lastMessageSender?: string;
  needsHumanReply?: boolean;
  humanRequested?: boolean;
  waitingReply?: boolean;
  botNeedsReview?: boolean;
  unreadAdmin?: boolean;
  humanRequestedAt?: unknown;
  staffWaitSince?: unknown;
  lastCustomerMessageAt?: unknown;
  updatedAt?: unknown;
  createdAt?: unknown;
  humanRequestReason?: string;
  botLastIntent?: string;
  [key: string]: unknown;
}

export interface HumanReplyStatus {
  active: boolean;
  level: HumanReplyLevel;
  label: string;
  reason: string;
  hoursWaiting: number;
  sinceMs: number;
  elapsedShort: string;
  requestedAtLabel: string;
  overdue4h: boolean;
  overdue24h: boolean;
}

function formatWaitElapsed(sinceMs: number, nowMs = Date.now()): string {
  if (!sinceMs || sinceMs <= 0) return '';
  const diffMins = Math.max(0, Math.floor((nowMs - sinceMs) / 60000));
  if (diffMins < 1) return 'baru saja';
  if (diffMins < 60) return `${diffMins} mnt`;
  const diffHrs = Math.floor(diffMins / 60);
  if (diffHrs < 24) return `${diffHrs} jam`;
  const days = Math.floor(diffHrs / 24);
  const remHrs = diffHrs % 24;
  return remHrs > 0 ? `${days} hari ${remHrs} jam` : `${days} hari`;
}

function formatWibDateTime(ms: number): string {
  if (!ms || ms <= 0) return '';
  return (
    new Intl.DateTimeFormat('id-ID', {
      timeZone: 'Asia/Jakarta',
      day: 'numeric',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    })
      .format(new Date(ms))
      .replace('.', ':') + ' WIB'
  );
}

function tsToMillis(ts: unknown): number {
  if (!ts) return 0;
  if (typeof ts === 'number') return Number.isFinite(ts) ? ts : 0;
  if (ts instanceof Date) return ts.getTime();
  if (typeof ts === 'object') {
    const obj = ts as { toMillis?: () => number; toDate?: () => Date; _seconds?: number; seconds?: number };
    if (typeof obj.toMillis === 'function') return obj.toMillis();
    if (typeof obj.toDate === 'function') return obj.toDate().getTime();
    if (typeof obj._seconds === 'number') return obj._seconds * 1000;
    if (typeof obj.seconds === 'number') return obj.seconds * 1000;
  }
  const parsed = new Date(String(ts)).getTime();
  return Number.isNaN(parsed) ? 0 : parsed;
}

export function isTicketWaitingHumanReply(ticket: TicketReplyLike | null | undefined): boolean {
  if (!ticket) return false;
  if (['Closed', 'Cancelled', 'Void'].includes(String(ticket.status || ''))) return false;
  // Jika pesan terakhir sudah dibalas bot tanpa eskalasi & tidak diminta staf, tidak masuk antrean "Wajib Dijawab",
  // walau unreadAdmin tetap menyala sebagai tanda ada aktivitas chat baru yang belum dibuka admin.
  if (ticket.lastMessageSender === 'bot' && !ticket.needsHumanReply && !ticket.humanRequested) {
    return false;
  }
  return !!(
    ticket.humanRequested ||
    ticket.needsHumanReply ||
    ticket.waitingReply ||
    ticket.lastMessageSender === 'customer'
  );
}

/** Penanda bahwa customer sempat chat dan bot sudah membalas, tapi admin belum mengecek / menandai oke. */
export function isBotRepliedUnread(ticket: TicketReplyLike | null | undefined): boolean {
  if (!ticket) return false;
  if (['Closed', 'Cancelled', 'Void'].includes(String(ticket.status || ''))) return false;
  return Boolean(
    ticket.lastMessageSender === 'bot' &&
    !ticket.needsHumanReply &&
    !ticket.humanRequested &&
    (ticket.botNeedsReview || ticket.unreadAdmin)
  );
}

/** Ada penanda chat (baik wajib dijawab tim maupun baru dibalas bot & belum dilihat admin). */
export function hasAnyChatNotification(ticket: TicketReplyLike | null | undefined): boolean {
  return isTicketWaitingHumanReply(ticket) || isBotRepliedUnread(ticket);
}

export function getHumanReplyBadge(ticket: TicketReplyLike | null | undefined): HumanReplyStatus {
  if (!ticket || !isTicketWaitingHumanReply(ticket)) {
    return {
      active: false,
      level: 'none',
      label: '',
      reason: '',
      hoursWaiting: 0,
      sinceMs: 0,
      elapsedShort: '',
      requestedAtLabel: '',
      overdue4h: false,
      overdue24h: false,
    };
  }

  const sinceMs =
    (ticket.humanRequested ? tsToMillis(ticket.staffWaitSince) : 0) ||
    tsToMillis(ticket.humanRequestedAt) ||
    tsToMillis(ticket.lastCustomerMessageAt) ||
    tsToMillis(ticket.updatedAt) ||
    tsToMillis(ticket.createdAt);

  const nowMs = Date.now();
  const hoursWaiting = sinceMs > 0 ? Math.max(0, Math.floor((nowMs - sinceMs) / 3600000)) : 0;
  const elapsedShort = formatWaitElapsed(sinceMs, nowMs);
  const requestedAtLabel = formatWibDateTime(sinceMs);
  const overdue24h = hoursWaiting >= 24;
  const overdue4h = hoursWaiting >= 4;

  if (ticket.humanRequested) {
    return {
      active: true,
      level: 'customer_pushed',
      label: 'Minta Dijawab Staf',
      reason: String(ticket.humanRequestReason || '').trim(),
      hoursWaiting,
      sinceMs,
      elapsedShort,
      requestedAtLabel,
      overdue4h,
      overdue24h,
    };
  }

  return {
    active: true,
    level: 'bot_escalated',
    label: 'Wajib Dijawab',
    reason: String(ticket.botLastIntent ? `Eskalasi otomatis (${ticket.botLastIntent})` : '').trim(),
    hoursWaiting,
    sinceMs,
    elapsedShort,
    requestedAtLabel,
    overdue4h,
    overdue24h,
  };
}

export function compareWaitingHumanPriority(a: TicketReplyLike | null | undefined, b: TicketReplyLike | null | undefined): number {
  const pa = a?.humanRequested ? 2 : isTicketWaitingHumanReply(a) ? 1 : 0;
  const pb = b?.humanRequested ? 2 : isTicketWaitingHumanReply(b) ? 1 : 0;
  if (pa !== pb) return pb - pa;
  // Di antara tiket yang sama-sama menunggu balasan, yang menunggu paling lama ditaruh paling atas (FIFO)
  if (pa > 0) {
    const ta = tsToMillis(a?.humanRequestedAt || a?.lastCustomerMessageAt || a?.updatedAt);
    const tb = tsToMillis(b?.humanRequestedAt || b?.lastCustomerMessageAt || b?.updatedAt);
    return ta - tb;
  }
  const ua = tsToMillis(a?.updatedAt);
  const ub = tsToMillis(b?.updatedAt);
  return ub - ua;
}
