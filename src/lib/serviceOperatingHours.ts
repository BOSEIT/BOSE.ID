/**
 * Aturan jam operasional resmi Service Center & tim After Sales Bose/Breville Indonesia (WIB),
 * plus durasi tunggu sebelum Asisten AI otomatis mengambil alih kembali bila staf sibuk.
 */

export const HUMAN_WAIT_TIMEOUT_MS = 10 * 60 * 1000;

export const SERVICE_OPERATING_HOURS_SHORT =
  'Senin–Jumat pukul 08.30–17.00 WIB (Sabtu & Minggu libur)';

export const CLOSED_HOURS_NOTICE =
  'Sebagai informasi, saat ini berada di luar jam operasional Service Center kami (buka Senin–Jumat pukul 08.30–17.00 WIB, Sabtu & Minggu libur).';

export interface OperatingHoursStatus {
  isOpen: boolean;
  isWeekend: boolean;
  dayNameId: string;
  timeWib: string;
  hoursLabel: string;
  closedNotice: string;
}

const WEEKDAY_ID: Record<string, string> = {
  Sun: 'Minggu',
  Mon: 'Senin',
  Tue: 'Selasa',
  Wed: 'Rabu',
  Thu: 'Kamis',
  Fri: 'Jumat',
  Sat: 'Sabtu',
};

export function getServiceOperatingHours(date: Date = new Date()): OperatingHoursStatus {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Jakarta',
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(date);

  const rawWeekday = parts.find(p => p.type === 'weekday')?.value || 'Mon';
  const rawHour = Number(parts.find(p => p.type === 'hour')?.value ?? '12');
  const rawMinute = Number(parts.find(p => p.type === 'minute')?.value ?? '0');

  const hour = rawHour === 24 ? 0 : rawHour;
  const minute = Number.isFinite(rawMinute) ? rawMinute : 0;
  const totalMinutes = hour * 60 + minute;

  const isWeekend = rawWeekday === 'Sat' || rawWeekday === 'Sun';
  const isWithinWeekdayWindow = totalMinutes >= 8 * 60 + 30 && totalMinutes < 17 * 60;
  const isOpen = !isWeekend && isWithinWeekdayWindow;

  const hh = String(hour).padStart(2, '0');
  const mm = String(minute).padStart(2, '0');

  return {
    isOpen,
    isWeekend,
    dayNameId: WEEKDAY_ID[rawWeekday] || rawWeekday,
    timeWib: `${hh}:${mm} WIB`,
    hoursLabel: SERVICE_OPERATING_HOURS_SHORT,
    closedNotice: CLOSED_HOURS_NOTICE,
  };
}

// Jam kerja bengkel (WIB): Senin–Jumat 08.30–12.00 & 13.00–17.00. Libur nasional belum dikecualikan.
const WORK_BLOCKS: [number, number][] = [[8.5, 12], [13, 17]];
export const TECH_SLA_WORK_HOURS = 15; // 2 hari kerja

export function workingMsBetween(startMs: number, endMs: number): number {
  const WIB = 7 * 3_600_000;
  const DAY = 86_400_000;
  const from = startMs + WIB;
  const to = endMs + WIB;
  let total = 0;
  for (let day = Math.floor(from / DAY) * DAY; day < to; day += DAY) {
    const weekday = new Date(day).getUTCDay();
    if (weekday === 0 || weekday === 6) continue;
    for (const [a, b] of WORK_BLOCKS) total += Math.max(0, Math.min(to, day + b * 3_600_000) - Math.max(from, day + a * 3_600_000));
  }
  return total;
}
