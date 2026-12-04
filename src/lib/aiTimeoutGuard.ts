// AI hanya boleh mengambil alih kalau pelanggan memang sedang menunggu jawaban. Tanpa ini,
// tanda "Minta Staf" lama (atau yang dipasang Scan Chat) bikin AI menyapa pelanggan yang diam.

export const AI_TAKEOVER_MAX_IDLE_MS = 24 * 60 * 60 * 1000;

export interface GuardMessage {
  atMs: number;
  isAdmin?: boolean;
  isBot?: boolean;
  isSystem?: boolean;
  senderId?: string;
  intent?: string;
}

const fromCustomer = (m: GuardMessage) =>
  !m.isAdmin && !m.isBot && !m.isSystem && m.senderId !== 'bot' && m.senderId !== 'system';

export function isCustomerAwaitingReply(messages: GuardMessage[], requestedStaffAtMs = 0, nowMs = Date.now()): boolean {
  const askedAt = Math.max(requestedStaffAtMs, ...messages.filter(fromCustomer).map((m) => m.atMs), 0);
  if (!askedAt || nowMs - askedAt > AI_TAKEOVER_MAX_IDLE_MS) return false;
  // Pesan sistem dan "diteruskan ke staf" dari bot belum dihitung sebagai jawaban.
  return !messages.some((m) => m.atMs > askedAt && !fromCustomer(m) && !m.isSystem && m.intent !== 'escalate_human');
}
