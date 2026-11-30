import { handoffTimestampMs } from '@/lib/ticketHandoff';

const REFRESH_GRACE_MS = 6000;
const STALE_HANDOFF_TOLERANCE_MS = 3 * 60 * 1000;

export interface SnapshotAlertItem {
  id: string;
  message: string;
  icon: string;
  duration?: number;
  onClick?: () => void;
}

export interface SnapshotToastNotifyOptions {
  icon: string;
  duration?: number;
  onClick?: () => void;
}

export interface SnapshotToastGate {
  /**
   * Menentukan apakah snapshot onSnapshot kali ini sudah aman untuk memicu toast live.
   * Menahan snapshot dari cache lokal (fromCache) dan snapshot awal selama masa sinkronisasi 6 detik
   * agar tidak membanjiri layar dengan alert tiket lama saat refresh atau baru buka halaman.
   */
  canEmitForSnapshot: (fromCache: boolean) => boolean;
  /** Cek apakah handoff termasuk baru (bukan tiket lama dari sesi sebelumnya yang baru tersinkron). */
  isFreshTimestamp: (ts: unknown) => boolean;
  /** Menampilkan maksimal 2 toast per batch (atau 1 ringkasan bila >2) & 1 bunyi saja. */
  emitBatch: (
    alerts: SnapshotAlertItem[],
    notifyFn: (msg: string, opts: SnapshotToastNotifyOptions) => void,
    playSound?: () => void
  ) => void;
}

export function createSnapshotToastGate(): SnapshotToastGate {
  const attachedAt = Date.now();
  let seenServerSnapshot = false;

  return {
    canEmitForSnapshot(fromCache: boolean): boolean {
      if (fromCache) return false;
      if (!seenServerSnapshot) {
        seenServerSnapshot = true;
        return false;
      }
      return Date.now() - attachedAt >= REFRESH_GRACE_MS;
    },

    isFreshTimestamp(ts: unknown): boolean {
      const ms = handoffTimestampMs(ts);
      if (!ms) return true;
      return ms >= attachedAt - STALE_HANDOFF_TOLERANCE_MS;
    },

    emitBatch(alerts, notifyFn, playSound) {
      if (alerts.length === 0) return;
      playSound?.();
      if (alerts.length <= 2) {
        alerts.forEach(a =>
          notifyFn(a.message, {
            icon: a.icon,
            duration: a.duration ?? 5000,
            onClick: a.onClick,
          })
        );
        return;
      }
      notifyFn(
        `${alerts.length} notifikasi tiket baru (${alerts[0].message})`,
        { icon: '🔔', duration: 5000, onClick: alerts[0].onClick }
      );
    },
  };
}
