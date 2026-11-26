// SLA breach — sama persis definisinya sama yang udah dipakai di Order Management
// (TicketManagement.tsx): tiket AKTIF (belum Closed/Cancelled/Completed/dst) yang
// total umurnya >= 48 jam SEJAK DIBUAT, atau fase teknisi (sejak masuk antrean) udah
// >= 24 jam. Dipusatin di sini biar Team Performance & Tech Dashboard pakai ambang
// batas yang SAMA, nggak ada dua definisi "telat" yang beda-beda di tempat berbeda.
export const SLA_DONE_STATUSES = [
  'Closed', 'Cancelled',
  'Completed', 'Void', 'Ready to Pickup', 'Ready to Ship', 'Shipped to Store', 'Arrived at Store', 'Shipped to Customer',
  'Cancelled - Pending Payment',
];

function toMs(ts: any): number | null {
  if (!ts) return null;
  if (ts.toDate) return ts.toDate().getTime();
  const d = new Date(ts);
  return isNaN(d.getTime()) ? null : d.getTime();
}

// Durasi nunggu keputusan CUSTOMER approve/reject harga — di luar kendali staff
// sepenuhnya, jadi dikeluarin dari jam total sebelum dibandingin ke ambang batas 48j.
// Kalau nggak, staff kelihatan "telat" cuma gara-gara customernya lama mikir. Sama
// persis prinsipnya kayak yang udah dipakai TechDashboard buat "Rata-rata Waktu
// Penyelesaian" (lihat ticketTiming.ts) — di sini diterapkan juga ke flag breach-nya.
// Tiket yang MASIH aktif nunggu (belum pindah status lagi) belum punya
// waitingApprovalMs final — makanya ditambah durasi berjalan sampai detik ini juga.
function customerWaitMs(ticket: any): number {
  const committed = ticket.waitingApprovalMs || 0;
  if (ticket.status !== 'Waiting Approval') return committed;
  const startMs = toMs(ticket.waitingApprovalStartedAt);
  return committed + (startMs ? Date.now() - startMs : 0);
}

export function isSLABreached(ticket: any): boolean {
  if (SLA_DONE_STATUSES.includes(ticket.status)) return false;
  const createdMs = toMs(ticket.createdAt);
  const techMs = toMs(ticket.techQueuedAt) || toMs(ticket.assignedAt);
  const waitMs = customerWaitMs(ticket);
  const totalHrs = createdMs ? (Date.now() - createdMs - waitMs) / 3_600_000 : null;
  const techHrs = techMs ? (Date.now() - techMs - waitMs) / 3_600_000 : null;
  return (totalHrs !== null && totalHrs >= 48) || (techHrs !== null && techHrs >= 24);
}

// Umur tiket dalam hari sejak dibuat — dipakai buat nandain tiket aktif yang udah
// "nyangkut" lama, terlepas dari udah breach SLA atau belum.
export function getTicketAgeDays(ticket: any): number {
  const ms = toMs(ticket.createdAt);
  if (!ms) return 0;
  return Math.floor((Date.now() - ms) / (1000 * 60 * 60 * 24));
}
