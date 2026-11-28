import { doc, writeBatch, collection, serverTimestamp } from 'firebase/firestore';
import { db } from '@/lib/firebase';

// Surat serah terima unit (halaman /serah-terima/[batchId]) — dicetak A4 saat customer
// drop unit, ditandatangani basah. Browser nggak bisa tahu kertasnya beneran keluar,
// jadi `handoverPrintedAt` baru diisi setelah staf konfirmasi di halaman cetak; selama
// masih kosong, tiket Walk-In nampilin pengingat "belum dicetak".

// Tiket sebelum fitur ini ada nggak ikut diingatkan.
const HANDOVER_TRACKED_SINCE = new Date('2026-11-03T00:00:00+07:00').getTime();

// Skrip yang dimuat belakangan (tracking dll.) nambah elemen di body dan kadang bikin
// halaman kosong ekstra pas print — jadi selain root dokumen, semua disembunyikan.
export const PRINT_ROOT_CLASS = 'print-document-root';
export const printOnlyRootCss = `html, body { height: auto !important; } body > *:not(:has(.${PRINT_ROOT_CLASS})):not(.${PRINT_ROOT_CLASS}) { display: none !important; }`;

interface HandoverTicketRef {
  id: string;
  batchId?: string;
  origin?: string;
  status?: string;
  handoverPrintedAt?: unknown;
  walkInCheckInAt?: { toDate?: () => Date } | unknown;
  createdAt?: { toDate?: () => Date } | unknown;
}

const getTimeMs = (ts: unknown): number => {
  if (typeof ts === 'object' && ts !== null && typeof (ts as { toDate?: () => Date }).toDate === 'function') {
    return (ts as { toDate: () => Date }).toDate().getTime();
  }
  return Date.now();
};

export const handoverUrl = (t: HandoverTicketRef) => `/serah-terima/${t.batchId || t.id}`;
export const handoverOutUrl = (t: HandoverTicketRef) => `/serah-terima/${t.id}?mode=keluar`;
export const labelUrl = (t: HandoverTicketRef) => `/label/service-batch/${t.batchId || t.id}`;

export function needsHandoverPrint(t: HandoverTicketRef | null | undefined): boolean {
  if (t?.origin !== 'walk_in' || t?.handoverPrintedAt) return false;
  if (t?.status && ['Closed', 'Cancelled'].includes(t.status)) return false;
  // Tiket online yang unitnya diterima di resepsionis dihitung dari saat diterima.
  const receivedAt = t?.walkInCheckInAt || t?.createdAt;
  const created = getTimeMs(receivedAt);
  return created >= HANDOVER_TRACKED_SINCE;
}

export async function markHandoverPrinted(ticketIds: string[], by: string) {
  const batch = writeBatch(db);
  ticketIds.forEach((id) => {
    batch.update(doc(db, 'tickets', id), { handoverPrintedAt: serverTimestamp(), handoverPrintedBy: by });
    batch.set(doc(collection(db, `tickets/${id}/logs`)), {
      text: `Surat serah terima unit dicetak, dikonfirmasi oleh ${by}.`,
      createdAt: serverTimestamp(),
    });
  });
  await batch.commit();
}
