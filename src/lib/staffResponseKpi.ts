/**
 * Waktu respons staf untuk permintaan "Minta Dijawab Staf" — satu-satunya sumber aturan KPI After Sales.
 * `staffWaitSince` diisi saat permintaan pertama muncul dan TIDAK diulang selama belum dibalas
 * (termasuk saat AI mengambil alih setelah 10 menit). Balasan staf pertama menutupnya.
 */

export type StaffResponseEntry = {
  requestedAt: number;
  respondedAt: number;
  /** Menit jam kerja (Senin–Jumat 08.30–17.00 WIB). Libur nasional belum dikecualikan. */
  workMinutes: number;
  totalMinutes: number;
  byEmail: string;
  byName: string;
};

export const SLA_RESPONSE_MINUTES = 10;

const WIB_MS = 7 * 3_600_000;
const DAY_MS = 86_400_000;
const OPEN_MS = 8.5 * 3_600_000;
const CLOSE_MS = 17 * 3_600_000;

export function tsToMs(v: unknown): number {
  if (!v) return 0;
  if (typeof v === 'number') return v;
  const o = v as { toMillis?: () => number; seconds?: number; _seconds?: number };
  if (typeof o.toMillis === 'function') return o.toMillis();
  const s = o.seconds ?? o._seconds;
  if (typeof s === 'number') return s * 1000;
  const ms = Date.parse(String(v));
  return Number.isNaN(ms) ? 0 : ms;
}

export function workMinutesBetween(startMs: number, endMs: number): number {
  if (!startMs || endMs <= startMs) return 0;
  const s = startMs + WIB_MS;
  const e = endMs + WIB_MS;
  let total = 0;
  for (let day = Math.floor(s / DAY_MS) * DAY_MS; day < e; day += DAY_MS) {
    const weekday = new Date(day).getUTCDay();
    if (weekday === 0 || weekday === 6) continue;
    total += Math.max(0, Math.min(e, day + CLOSE_MS) - Math.max(s, day + OPEN_MS));
  }
  return Math.round(total / 60_000);
}

/** Poin per permintaan yang dijawab, berdasarkan menit jam kerja. */
export const responsePoints = (workMinutes: number) =>
  workMinutes <= SLA_RESPONSE_MINUTES ? 100 : workMinutes <= 30 ? 75 : workMinutes <= 60 ? 50 : workMinutes <= 240 ? 25 : 0;

export const RESPONSE_SCORE_RULE = '≤10 mnt = 100 · ≤30 mnt = 75 · ≤1 jam = 50 · ≤4 jam = 25 · lebih = 0 (dihitung di jam kerja)';

export function buildStaffResponse(
  ticket: Record<string, unknown> | null | undefined,
  byEmail: string,
  byName: string,
  nowMs = Date.now()
): StaffResponseEntry | null {
  const requestedAt = tsToMs(ticket?.staffWaitSince);
  if (!ticket?.humanRequested || !requestedAt || !byEmail) return null;
  return {
    requestedAt,
    respondedAt: nowMs,
    workMinutes: workMinutesBetween(requestedAt, nowMs),
    totalMinutes: Math.max(0, Math.round((nowMs - requestedAt) / 60_000)),
    byEmail,
    byName,
  };
}

const monthKey = (ms: number) => new Date(ms + WIB_MS).toISOString().slice(0, 7);

export type ResponseStats = {
  count: number;
  points: number;
  score: number | null;
  avgMinutes: number | null;
  medianMinutes: number | null;
  onTime: number;
  onTimePct: number | null;
};

export function summarizeResponses(entries: StaffResponseEntry[]): ResponseStats {
  const count = entries.length;
  const mins = entries.map((r) => r.workMinutes).sort((a, b) => a - b);
  const points = entries.reduce((n, r) => n + responsePoints(r.workMinutes), 0);
  const onTime = mins.filter((m) => m <= SLA_RESPONSE_MINUTES).length;
  const mid = Math.floor(count / 2);
  return {
    count,
    points,
    score: count ? Math.round(points / count) : null,
    avgMinutes: count ? mins.reduce((a, b) => a + b, 0) / count : null,
    medianMinutes: count ? (count % 2 ? mins[mid] : (mins[mid - 1] + mins[mid]) / 2) : null,
    onTime,
    onTimePct: count ? Math.round((onTime / count) * 100) : null,
  };
}

/** `month` berformat YYYY-MM (WIB); 'ALL' atau kosong = semua waktu. */
export function collectResponses(
  tickets: Array<Record<string, unknown>>,
  { email, month }: { email?: string; month?: string } = {}
): StaffResponseEntry[] {
  return tickets
    .flatMap((t) => (Array.isArray(t.staffResponses) ? (t.staffResponses as StaffResponseEntry[]) : []))
    .filter((r) => (!email || r.byEmail === email) && (!month || month === 'ALL' || monthKey(r.respondedAt) === month));
}

/**
 * Permintaan staf yang masih belum dibalas manusia — dipakai Team Performance & Area Manager.
 * Semua tiket `humanRequested` dihitung, termasuk yang dibuat sebelum `staffWaitSince` ada
 * (lama tunggunya memakai `humanRequestedAt`). Poin KPI tetap hanya dari `staffWaitSince`.
 */
export function summarizePendingChats(tickets: Array<Record<string, unknown>>, nowMs = Date.now()) {
  let waiting = 0;
  let overdue = 0;
  let longestMinutes = 0;
  for (const t of tickets) {
    if (!t.humanRequested || t.mergedIntoTicketId || ['Closed', 'Cancelled', 'Void'].includes(String(t.status || ''))) continue;
    waiting += 1;
    const since = tsToMs(t.staffWaitSince) || tsToMs(t.humanRequestedAt);
    if (!since) continue;
    const mins = workMinutesBetween(since, nowMs);
    if (mins > SLA_RESPONSE_MINUTES) overdue += 1;
    longestMinutes = Math.max(longestMinutes, mins);
  }
  return { waiting, overdue, longestMinutes };
}

export const formatMinutes = (m: number | null) =>
  m === null ? '-' : m < 60 ? `${Math.round(m)} mnt` : `${(m / 60).toFixed(1)} jam`;
