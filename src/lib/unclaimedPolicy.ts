// Ketentuan unit servis yang tidak diambil — satu sumber teks buat email drop,
// pesan WA, slip label, checkbox form online, dan cron pengingat
// (src/app/api/cron/unclaimed-units). Kalau angka/teks diubah, cukup di sini.
//
// Catatan hukum: tidak ada undang-undang yang menetapkan "X hari lalu boleh
// dibuang". Batas ini sah sebagai KESEPAKATAN dengan pelanggan (Pasal 1338
// KUHPerdata), makanya wajib: (1) ditunjukkan & disetujui saat unit diterima,
// (2) ada pemberitahuan tertulis yang tercatat sebelum batas waktu, dan
// (3) keputusan akhir atas unit dicatat staf — bukan dieksekusi otomatis sistem.

export const UNCLAIMED_DAYS = 90;
export const UNCLAIMED_REMIND_BEFORE_DAYS = 7;

// Status di mana unit sudah bisa diambil pelanggan — hitungan mulai dari sini.
export const READY_FOR_PICKUP_STATUSES = ['Ready to Pickup', 'Arrived at Store'];

// Status "Ready to Pickup" tapi udah dijadwalkan kirim ke cabang = unitnya belum bisa
// diambil di tempat tujuan, jadi hitungan belum mulai & customer belum boleh dikabari siap.
export const isReadyForPickup = (t: any): boolean =>
  READY_FOR_PICKUP_STATUSES.includes(t?.status) && !(t?.status === 'Ready to Pickup' && t?.scheduledShipDate);

// Stempel `readyAt` cuma berlaku buat status tempat dia dicatat — unit yang pindah dari
// Ready to Pickup ke Arrived at Store mulai hitungan baru. Tiket lama belum punya
// `readyStatus`, dan waktu itu stempelnya bisa kecatat sebelum unit dikirim ke cabang,
// jadi cuma Ready to Pickup yang dipercaya.
export function readyAtOf(t: any): Date | null {
  if (!t?.readyAt?.toDate) return null;
  const stampValid = t.readyStatus ? t.readyStatus === t.status : t.status === 'Ready to Pickup';
  return stampValid ? t.readyAt.toDate() : null;
}

// Tanggal buat tampilan — sebelum cron sempat nyatet `readyAt`, pakai update terakhir.
export const pickupReadySince = (t: any): Date =>
  readyAtOf(t) || (t?.updatedAt?.toDate ? t.updatedAt.toDate() : new Date());

// Naikkan kalau teks ketentuan berubah, biar ketahuan tiket mana setuju versi mana.
export const UNCLAIMED_POLICY_VERSION = '2026-10';

const brandLabel = (brand?: string) => (brand === 'Breville' ? 'Breville' : 'Bose');

export function unclaimedPolicyText(brand?: string): string {
  return `Unit yang telah selesai diperbaiki/diperiksa dan tidak diambil dalam waktu ${UNCLAIMED_DAYS} (sembilan puluh) hari sejak pemberitahuan bahwa unit siap diambil, dianggap telah ditinggalkan oleh pemiliknya. Setelah batas waktu tersebut, ${brandLabel(brand)} Indonesia Service Center tidak lagi bertanggung jawab atas kerusakan maupun kehilangan unit, dan berhak menyelesaikan unit tersebut (termasuk mendaur ulang atau memusnahkannya) tanpa kewajiban ganti rugi. Pengingat akan dikirim melalui WhatsApp/email ${UNCLAIMED_REMIND_BEFORE_DAYS} hari sebelum batas waktu berakhir.`;
}

// Versi pendek buat slip cetak & WA.
export function unclaimedPolicyShort(): string {
  return `Unit yang sudah selesai & tidak diambil dalam ${UNCLAIMED_DAYS} hari sejak dinyatakan siap diambil dianggap ditinggalkan dan akan diproses (daur ulang/pemusnahan) tanpa ganti rugi.`;
}

// Versi ringkas dua bahasa buat surat serah terima — inti dari unclaimedPolicyText.
export function unclaimedPolicyHandover(): { id: string; en: string } {
  return {
    id: `Unit yang tidak diambil dalam ${UNCLAIMED_DAYS} hari sejak pemberitahuan siap diambil dianggap ditinggalkan, dan kami berhak mendaur ulang atau memusnahkannya tanpa ganti rugi. Pengingat dikirim ${UNCLAIMED_REMIND_BEFORE_DAYS} hari sebelum batas.`,
    en: `Units not collected within ${UNCLAIMED_DAYS} days of the ready-for-pickup notice are deemed abandoned and may be recycled or destroyed without compensation. A reminder is sent ${UNCLAIMED_REMIND_BEFORE_DAYS} days before the deadline.`,
  };
}

// Tombol Setuju / Tidak Setuju di halaman tiket customer. Customer form online udah
// mencentang sendiri saat buat tiket, jadi nggak ditanya dua kali. Jawabannya dicatat
// terpisah dari konfirmasi staf (unclaimedPolicyAccepted) dan nggak memengaruhi servis.
const isArchivedTicket = (t: any) => ['Closed', 'Cancelled'].includes(t?.status);

export const needsCustomerPolicyResponse = (t: any): boolean =>
  !isArchivedTicket(t)
  && t?.ticketType !== 'INTERNAL_STOCK_REPAIR'
  && t?.unclaimedPolicyAcceptedVia !== 'online_form'
  && t?.customerPolicyResponse?.accepted !== true;

// Setuju bersifat final; Tidak Setuju masih bisa diubah jadi Setuju.
export function policyResponseBlocker(t: any, accepted: boolean): string | null {
  if (isArchivedTicket(t)) return 'Tiket sudah selesai atau dibatalkan.';
  if (t?.ticketType === 'INTERNAL_STOCK_REPAIR') return 'Tiket ini bukan tiket pelanggan.';
  if (t?.unclaimedPolicyAcceptedVia === 'online_form') return 'Ketentuan sudah disetujui saat tiket dibuat.';
  const current = t?.customerPolicyResponse?.accepted;
  if (current === true) return 'Ketentuan sudah Anda setujui.';
  if (current === false && accepted === false) return 'Jawaban Anda sudah tercatat.';
  return null;
}

const DAY_MS = 24 * 60 * 60 * 1000;
const WIB_OFFSET_MS = 7 * 60 * 60 * 1000;
// Batas pengambilan = jam tutup toko di hari ke-90, bukan jam yang sama saat unit siap.
const CLOSING_HOUR_WIB = 21;

const wibDayNumber = (d: Date) => Math.floor((d.getTime() + WIB_OFFSET_MS) / DAY_MS);

export function unclaimedDeadline(readyAt: Date): Date {
  return new Date((wibDayNumber(readyAt) + UNCLAIMED_DAYS) * DAY_MS + (CLOSING_HOUR_WIB * 60 * 60 * 1000) - WIB_OFFSET_MS);
}

// Sisa hari kalender WIB: 0 = hari ini hari terakhir (masih bisa diambil sampai jam tutup).
export function unclaimedDaysLeft(readyAt: Date, now = new Date()): number {
  return wibDayNumber(unclaimedDeadline(readyAt)) - wibDayNumber(now);
}

export const isUnclaimedOverdue = (readyAt: Date, now = new Date()): boolean =>
  now.getTime() > unclaimedDeadline(readyAt).getTime();

export const formatDateID = (d: Date) =>
  d.toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Jakarta' });

export const formatDeadlineID = (d: Date) => `${formatDateID(d)} pukul ${CLOSING_HOUR_WIB}.00 WIB`;
