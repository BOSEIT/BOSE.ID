/** Angka tambahan Area Manager: batas pengambilan 90 hari, uang tertahan, hasil Push, dan tren mingguan. */
import { billedTotal } from '@/lib/serviceBilling';
import { isReadyForPickup, readyAtOf, pickupReadySince, unclaimedDaysLeft } from '@/lib/unclaimedPolicy';
import { collectResponses, summarizeResponses, tsToMs } from '@/lib/staffResponseKpi';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Ticket = Record<string, any> & { id: string };

export const PICKUP_WARN_DAYS = 14;

/** `estimated` = tanggal siap belum tercatat, dihitung dari update terakhir. */
export function pickupCountdown(t: Ticket, now = new Date()): { daysLeft: number; estimated: boolean } | null {
  if (!isReadyForPickup(t)) return null;
  const stamped = readyAtOf(t);
  return { daysLeft: unclaimedDaysLeft(stamped || pickupReadySince(t), now), estimated: !stamped };
}

export const pickupLabel = (c: { daysLeft: number; estimated: boolean }) =>
  `${c.daysLeft < 0 ? `Lewat batas ambil ${-c.daysLeft} hari` : `Sisa ${c.daysLeft} hari dari batas 90`}${c.estimated ? ' (perkiraan)' : ''}`;

export function summarizePickup(tickets: Ticket[], now = new Date()) {
  let soon = 0;
  let overdue = 0;
  for (const t of tickets) {
    const c = pickupCountdown(t, now);
    if (!c) continue;
    if (c.daysLeft < 0) overdue += 1;
    else if (c.daysLeft <= PICKUP_WARN_DAYS) soon += 1;
  }
  return { soon, overdue };
}

// Perbaikan sudah selesai: tagihan yang belum lunas dihitung sebagai piutang.
const BILLABLE_DONE = new Set([
  'Completed', 'Ready to Pickup', 'Ready to Ship', 'Shipped to Store', 'Arrived at Store',
  'Shipped to Customer', 'Cancelled - Pending Payment',
]);

export function summarizeMoney(tickets: Ticket[]) {
  const out = { approvalAmount: 0, approvalCount: 0, unpaidAmount: 0, unpaidCount: 0 };
  for (const t of tickets) {
    const awaiting = t.status === 'Waiting Approval' || t.costStatus === 'Awaiting Approval';
    if (!awaiting && !BILLABLE_DONE.has(String(t.status))) continue;
    const amount = billedTotal(t);
    if (amount <= 0) continue;
    if (awaiting) {
      out.approvalAmount += amount;
      out.approvalCount += 1;
      continue;
    }
    if (t.paymentConfirmed || t.paymentStatus === 'PAID') continue;
    out.unpaidAmount += amount;
    out.unpaidCount += 1;
  }
  return out;
}

export type PushOutcome = { label: string; acted: boolean };

/** Hasil Push manager. Null untuk Push lama yang belum menyimpan jejak. */
export function pushOutcome(t: Ticket, now = Date.now()): PushOutcome | null {
  const push = t.managerPush as { atMs?: number; target?: string; statusAtPush?: string } | undefined;
  if (!push?.atMs) return null;
  const hours = Math.floor((now - push.atMs) / 3_600_000);
  const age = hours < 1 ? 'baru saja' : hours < 24 ? `${hours} jam lalu` : `${Math.floor(hours / 24)} hari lalu`;
  if (String(t.status) !== push.statusAtPush) return { acted: true, label: `Di-push ${age} · status sudah berubah ke ${t.status}` };
  if (collectResponses([t]).some((r) => r.respondedAt >= push.atMs!)) return { acted: true, label: `Di-push ${age} · customer sudah dibalas` };
  const unread = push.target === 'TECH' ? t.handoffUnreadForTech : t.handoffUnreadForAdmin;
  return { acted: false, label: `Di-push ${age} · ${unread ? 'belum dibuka' : 'sudah dibuka, status belum berubah'}` };
}

const WEEK_MS = 7 * 86_400_000;

/** 7 hari terakhir dibanding 7 hari sebelumnya. Butuh SEMUA tiket, termasuk yang sudah ditutup. */
export function weeklyComparison(allTickets: Ticket[], now = Date.now()) {
  const tickets = allTickets.filter((t) => !t.mergedIntoTicketId);
  const within = (ms: number, from: number, to: number) => ms > from && ms <= to;
  const responses = collectResponses(tickets);
  const week = (to: number) => {
    const from = to - WEEK_MS;
    const masuk = tickets.filter((t) => within(tsToMs(t.createdAt), from, to)).length;
    const selesai = tickets.filter((t) => within(tsToMs(t.completedAt || t.cancelledAt || t.closedAt), from, to)).length;
    const resp = summarizeResponses(responses.filter((r) => within(r.respondedAt, from, to)));
    return { masuk, selesai, selisih: masuk - selesai, resp };
  };
  return { current: week(now), previous: week(now - WEEK_MS) };
}
