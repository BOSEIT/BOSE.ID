import { SLA_DONE_STATUSES, getTicketAgeDays } from './slaCheck';

export const STATUS_SHORT_LABELS: Record<string, string> = {
  'Consultation': 'Konsultasi',
  'Awaiting Device': 'Tunggu Unit',
  'In Transit to Center': 'Kirim Pusat',
  'In Queue': 'Antrean Masuk',
  'On Check': 'Sedang Dicek',
  'Waiting Pricing': 'Butuh Harga',
  'Waiting Sparepart': 'Tunggu Part',
  'Waiting Approval': 'Tunggu ACC Cust',
  'Approved - Ready to Repair': 'Siap Repair',
  'In Repair': 'Diperbaiki',
  'Cancel Perbaikan': 'Copot Part',
  'Void': 'Void',
  'Completed': 'Selesai Service',
  'Ready to Pickup': 'Siap Ambil',
  'Ready to Ship': 'Siap Kirim',
  'Shipped to Store': 'Kirim Toko',
  'Arrived at Store': 'Tiba di Toko',
  'Shipped to Customer': 'Kurir Customer',
  'Waiting Cancel': 'Tunggu Batal',
  'Cancelled - Pending Payment': 'Batal · Bayar',
  'Closed': 'Arsip',
  'Cancelled': 'Batal',
};

export function getShortStatusLabel(ticket: Record<string, unknown>): string {
  const status = String(ticket.status || '');
  if (ticket.costStatus === 'Offer Rejected' && status !== 'Cancel Perbaikan') {
    return 'Nego / Ditolak';
  }
  const partPending = Boolean(ticket.partApprovalPending) && !ticket.isCancelled && !['Closed', 'Cancelled'].includes(status);
  if (partPending) {
    const pStatus = (ticket.partApproval as { status?: string } | undefined)?.status;
    if (pStatus === 'OUT_OF_STOCK') return 'Part Kosong';
    if (status === 'Approved - Ready to Repair') return 'Tunggu Gudang';
  }
  if (ticket.manualPendingPart && !['Closed', 'Cancelled'].includes(status) && status !== 'Waiting Sparepart') {
    return `${STATUS_SHORT_LABELS[status] || status} · Part`;
  }
  return STATUS_SHORT_LABELS[status] || status;
}

export function ticketTimestampMs(ts: unknown): number {
  if (!ts) return 0;
  if (typeof ts === 'number') return isNaN(ts) ? 0 : ts;
  if (typeof ts === 'string') {
    const n = new Date(ts).getTime();
    return isNaN(n) ? 0 : n;
  }
  if (typeof ts === 'object' && ts !== null) {
    const o = ts as { toMillis?: () => number; toDate?: () => Date; seconds?: number };
    if (typeof o.toMillis === 'function') return o.toMillis();
    if (typeof o.toDate === 'function') return o.toDate().getTime();
    if (typeof o.seconds === 'number') return o.seconds * 1000;
  }
  return 0;
}

export function formatCompactAge(ts: unknown, nowMs = Date.now()): string {
  const ms = ticketTimestampMs(ts);
  if (!ms) return '';
  const mins = Math.max(0, Math.floor((nowMs - ms) / 60000));
  if (mins < 1) return 'Baru';
  if (mins < 60) return `${mins}m`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}j`;
  return `${Math.floor(hrs / 24)}h`;
}

export function isCustomerChatWaiting(ticket: Record<string, unknown>): boolean {
  const st = String(ticket.status || '');
  if (st === 'Closed' || st === 'Cancelled') return false;
  return Boolean(ticket.unreadAdmin || ticket.waitingReply || ticket.lastMessageSender === 'customer');
}

export function isDeskTicketSlaRed(ticket: Record<string, unknown>): boolean {
  const st = String(ticket.status || '');
  if (SLA_DONE_STATUSES.includes(st)) return false;
  if (st === 'Completed' && ticket.costStatus === 'Approved') return false;
  const ageDays = getTicketAgeDays(ticket);
  return ageDays >= 2;
}

export function playDeskNotificationChime(): void {
  try {
    const w = window as unknown as { AudioContext?: typeof AudioContext; webkitAudioContext?: typeof AudioContext };
    const AudioCtx = w.AudioContext || w.webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    [880, 1175].forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.12, ctx.currentTime + i * 0.14);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + i * 0.14 + 0.22);
      osc.connect(gain).connect(ctx.destination);
      osc.start(ctx.currentTime + i * 0.14);
      osc.stop(ctx.currentTime + i * 0.14 + 0.22);
    });
  } catch {
    // Abaikan bila AudioContext belum diaktifkan interaksi user.
  }
}

export type ServiceViewMode = 'kanban' | 'list' | 'desk';

export function createViewModeStore(storageKey: string, eventName: string, defaultMode: ServiceViewMode = 'kanban') {
  let memMode: ServiceViewMode | null = null;
  const subscribe = (cb: () => void) => {
    window.addEventListener('storage', cb);
    window.addEventListener(eventName, cb);
    return () => {
      window.removeEventListener('storage', cb);
      window.removeEventListener(eventName, cb);
    };
  };
  const getSnapshot = (): ServiceViewMode => {
    if (memMode) return memMode;
    try {
      const raw = localStorage.getItem(storageKey);
      if (raw === 'kanban' || raw === 'list' || raw === 'desk') return raw;
    } catch {
      // Abaikan jika storage tidak tersedia (private mode).
    }
    return defaultMode;
  };
  const getServerSnapshot = (): ServiceViewMode => defaultMode;
  const setMode = (next: ServiceViewMode) => {
    memMode = next;
    try {
      localStorage.setItem(storageKey, next);
    } catch {
      // Abaikan error penyimpanan.
    }
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new Event(eventName));
    }
  };
  return { subscribe, getSnapshot, getServerSnapshot, setMode };
}
