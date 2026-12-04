// Saran nilai KPI dari data sistem. Hanya saran: tetap harus disimpan manual.
import { dbAdmin } from '@/lib/firebaseAdmin';

export type KpiSuggestion = { score: number | null; evidence: string };

const ms = (v: any): number | null => (v?.toDate ? v.toDate().getTime() : null);
const DONE = ['Completed', 'Void', 'Ready to Pickup', 'Ready to Ship', 'Shipped to Store', 'Arrived at Store', 'Shipped to Customer', 'Closed'];

/** Kunci hasil: `${groupId}:${indeks indikator}`. */
export async function suggestKpi(year: number, month: number): Promise<Record<string, KpiSuggestion>> {
  const from = Date.parse(`${year}-${String(month).padStart(2, '0')}-01T00:00:00+07:00`);
  const to = Date.parse(`${month === 12 ? year + 1 : year}-${String(month === 12 ? 1 : month + 1).padStart(2, '0')}-01T00:00:00+07:00`);
  const [ticketSnap, feedbackSnap] = await Promise.all([
    dbAdmin.collection('tickets').select('createdAt', 'completedAt', 'status', 'serialNumber', 'isCancelled', 'mergedIntoTicketId', 'waitingSparepartMs').get(),
    dbAdmin.collection('service_feedback').get(),
  ]);
  const all = ticketSnap.docs.map(d => d.data() as any).filter(t => !t.mergedIntoTicketId);
  const received = all.filter(t => { const c = ms(t.createdAt); return c !== null && c >= from && c < to && !t.isCancelled && !['Consultation', 'Awaiting Device', 'Cancelled'].includes(t.status); });
  const done = received.filter(t => DONE.includes(t.status));
  const onTime = done.filter(t => { const a = ms(t.createdAt), b = ms(t.completedAt); return a !== null && b !== null && b - a <= 14 * 86_400_000; });
  const timed = done.filter(t => ms(t.completedAt) !== null);

  const complaints = feedbackSnap.docs.map(d => d.data() as any).filter(f => { const c = ms(f.createdAt); return f.state === 'valid' && c !== null && c >= from && c < to; });
  // Repeat service: serial number sama masuk lagi dalam 90 hari setelah servis sebelumnya selesai.
  const sn = (t: any) => String(t.serialNumber || '').trim().toUpperCase();
  const repeats = received.filter(t => sn(t).length >= 8 && all.some(p => p !== t && sn(p) === sn(t) && ms(p.completedAt) !== null && ms(p.completedAt)! < ms(t.createdAt)! && ms(t.createdAt)! - ms(p.completedAt)! <= 90 * 86_400_000));
  const partLate = received.filter(t => Number(t.waitingSparepartMs) > 14 * 86_400_000).length;

  const pct = (n: number, d: number) => (d ? Math.round((n / d) * 100) : null);
  const donePct = pct(done.length, received.length);
  const timePct = pct(onTime.length, timed.length);
  const problems = complaints.length + repeats.length;
  const hasData = received.length > 0;
  return {
    'spv:0': { score: donePct === null ? null : donePct >= 85 ? 30 : Math.round(30 * donePct / 85), evidence: `${done.length} dari ${received.length} unit masuk sudah selesai (${donePct ?? 0}%, target 85%)` },
    'spv:1': { score: timePct === null ? null : Math.round(20 * timePct / 100), evidence: `${onTime.length} dari ${timed.length} selesai maksimal 14 hari (${timePct ?? 0}%)` },
    'spv:2': { score: hasData ? (problems <= 3 ? 20 : 0) : null, evidence: `${complaints.length} komplain valid + ${repeats.length} repeat service (maksimal 3). Komplain baru tercatat sejak fitur rating aktif` },
    'admin_bose:1': { score: null, evidence: `${complaints.length} komplain valid bulan ini (toleransi 3)` },
    'gudang:3': { score: null, evidence: `${partLate} tiket menunggu sparepart lebih dari 14 hari` },
  };
}
