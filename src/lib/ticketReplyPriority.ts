/**
 * Shared helpers to classify whether a service ticket genuinely requires a human CS/Admin reply
 * (vs handled automatically by the consultation bot) and calculate SLA wait time.
 */

export type HumanReplyLevel = 'customer_pushed' | 'bot_escalated' | 'none';

export interface HumanReplyStatus {
  active: boolean;
  level: HumanReplyLevel;
  label: string;
  reason: string;
  hoursWaiting: number;
  overdue4h: boolean;
  overdue24h: boolean;
}

function tsToMillis(ts: any): number {
  if (!ts) return 0;
  if (typeof ts.toMillis === 'function') return ts.toMillis();
  if (typeof ts.toDate === 'function') return ts.toDate().getTime();
  if (typeof ts._seconds === 'number') return ts._seconds * 1000;
  if (typeof ts.seconds === 'number') return ts.seconds * 1000;
  const parsed = new Date(ts).getTime();
  return Number.isNaN(parsed) ? 0 : parsed;
}

export function isTicketWaitingHumanReply(ticket: any): boolean {
  if (!ticket) return false;
  if (['Closed', 'Cancelled', 'Void'].includes(ticket.status)) return false;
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

/** Penanda bahwa customer sempat chat dan bot sudah membalas, tapi admin belum membuka ruang chat tersebut. */
export function isBotRepliedUnread(ticket: any): boolean {
  if (!ticket) return false;
  if (['Closed', 'Cancelled', 'Void'].includes(ticket.status)) return false;
  return Boolean(ticket.unreadAdmin && ticket.lastMessageSender === 'bot' && !ticket.needsHumanReply && !ticket.humanRequested);
}

/** Ada penanda chat (baik wajib dijawab tim maupun baru dibalas bot & belum dilihat admin). */
export function hasAnyChatNotification(ticket: any): boolean {
  return isTicketWaitingHumanReply(ticket) || isBotRepliedUnread(ticket);
}

export function getHumanReplyBadge(ticket: any): HumanReplyStatus {
  if (!isTicketWaitingHumanReply(ticket)) {
    return {
      active: false,
      level: 'none',
      label: '',
      reason: '',
      hoursWaiting: 0,
      overdue4h: false,
      overdue24h: false,
    };
  }

  const sinceMs =
    tsToMillis(ticket.humanRequestedAt) ||
    tsToMillis(ticket.lastCustomerMessageAt) ||
    tsToMillis(ticket.updatedAt) ||
    tsToMillis(ticket.createdAt);

  const hoursWaiting = sinceMs > 0 ? Math.max(0, Math.floor((Date.now() - sinceMs) / 3600000)) : 0;
  const overdue24h = hoursWaiting >= 24;
  const overdue4h = hoursWaiting >= 4;

  if (ticket.humanRequested) {
    return {
      active: true,
      level: 'customer_pushed',
      label: 'Minta Dijawab Staf',
      reason: String(ticket.humanRequestReason || '').trim(),
      hoursWaiting,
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
    overdue4h,
    overdue24h,
  };
}

export function compareWaitingHumanPriority(a: any, b: any): number {
  const pa = a?.humanRequested ? 2 : isTicketWaitingHumanReply(a) ? 1 : 0;
  const pb = b?.humanRequested ? 2 : isTicketWaitingHumanReply(b) ? 1 : 0;
  if (pa !== pb) return pb - pa;
  // Di antara tiket yang sama-sama menunggu balasan, yang menunggu paling lama ditaruh paling atas (FIFO)
  if (pa > 0) {
    const ta = tsToMillis(a.humanRequestedAt || a.lastCustomerMessageAt || a.updatedAt);
    const tb = tsToMillis(b.humanRequestedAt || b.lastCustomerMessageAt || b.updatedAt);
    return ta - tb;
  }
  const ua = tsToMillis(a.updatedAt);
  const ub = tsToMillis(b.updatedAt);
  return ub - ua;
}
