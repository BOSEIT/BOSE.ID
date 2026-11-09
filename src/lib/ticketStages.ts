// Rincian waktu per tahap tiket — tampil di Info & Aksi dan Arsip. Dihitung dari stempel
// yang tercatat di tiket. Tiket lama belum punya sebagian stempel (firstQueuedAt,
// customerNotifiedAt, arrivedAtStoreAt), jadi tahap itu tampil kosong, bukan ditebak.

const toMs = (ts: any): number | null => {
  if (!ts) return null;
  if (ts.toDate) return ts.toDate().getTime();
  const ms = new Date(ts).getTime();
  return isNaN(ms) ? null : ms;
};

export type TicketStageRow = {
  key: string;
  label: string;
  toAt: number | null;
  ms: number | null;
  running: boolean;
  note?: string;
};

export function formatStageDuration(ms: number): string {
  const totalMinutes = Math.floor(ms / 60_000);
  if (totalMinutes < 1) return '< 1 menit';
  const days = Math.floor(totalMinutes / 1440);
  const hours = Math.floor((totalMinutes % 1440) / 60);
  const minutes = totalMinutes % 60;
  if (days > 0) return hours > 0 ? `${days} hari ${hours} jam` : `${days} hari`;
  if (hours > 0) return minutes > 0 ? `${hours} jam ${minutes} menit` : `${hours} jam`;
  return `${minutes} menit`;
}

// techQueuedAt nggak bisa dipakai buat lama antrean: nilainya ditimpa pas teknisi ambil
// tiket (metrik waktu pengerjaan butuh itu). Tiket lama yang belum diambil masih boleh.
export const queueEnteredAt = (t: any): number | null =>
  toMs(t?.firstQueuedAt) || toMs(t?.inQueueAt) || toMs(t?.deviceArrivedAt) || (t?.assignedAt ? null : toMs(t?.techQueuedAt));

export function getTicketStages(t: any, now = Date.now()): { createdAt: number | null; rows: TicketStageRow[]; totalMs: number | null } {
  const created = toMs(t?.createdAt);
  const queued = queueEnteredAt(t);
  const assigned = toMs(t?.assignedAt);
  const completed = toMs(t?.completedAt);
  const notified = toMs(t?.customerNotifiedAt) || toMs(t?.readyAt);
  const arrived = toMs(t?.arrivedAtStoreAt);
  const closed = toMs(t?.closedAt);
  const isOpen = !['Closed', 'Cancelled'].includes(t?.status);
  const viaStore = !!arrived || t?.pickupMethod === 'SHIP_TO_STORE' || ['Ready to Ship', 'Shipped to Store'].includes(t?.status);

  const waitingMs = (Number(t?.waitingApprovalMs) || 0) + (Number(t?.waitingSparepartMs) || 0) + (Number(t?.waitingPricingMs) || 0);

  const defs: { key: string; label: string; from: number | null; to: number | null; note?: string }[] = [
    { key: 'queue', label: 'Dibuat → Masuk Antrean', from: created, to: queued },
    { key: 'claim', label: 'Antrean → Diambil Teknisi', from: queued, to: assigned },
    { key: 'repair', label: 'Proses Teknisi → Selesai', from: assigned, to: completed, note: waitingMs > 0 ? `termasuk nunggu ACC/part ${formatStageDuration(waitingMs)}` : undefined },
    { key: 'confirm', label: 'Selesai → Konfirmasi ke Customer', from: completed, to: notified },
    ...(viaStore ? [
      { key: 'ship', label: 'Konfirmasi → Sampai Toko Asal', from: notified, to: arrived },
      { key: 'pickup', label: 'Toko Asal → Diambil Customer', from: arrived, to: closed },
    ] : [
      { key: 'pickup', label: 'Konfirmasi → Diambil Customer', from: notified, to: closed },
    ]),
  ];

  // Tahap yang lagi jalan = tahap pertama yang belum selesai, dan belum ada tahap sesudahnya tercatat.
  const lastReached = defs.reduce((last, d, i) => (d.to ? i : last), -1);
  const rows = defs.map((d, i) => {
    const running = isOpen && !!d.from && !d.to && i > lastReached;
    const end = d.to ?? (running ? now : null);
    const ms = d.from && end && end >= d.from ? end - d.from : null;
    return { key: d.key, label: d.label, toAt: d.to, ms, running, note: d.note };
  });
  const firstRunning = rows.findIndex(r => r.running);
  rows.forEach((r, i) => { if (r.running && i !== firstRunning) { r.running = false; r.ms = null; } });

  const totalEnd = closed ?? (isOpen ? now : null);
  return { createdAt: created, rows, totalMs: created && totalEnd && totalEnd >= created ? totalEnd - created : null };
}
