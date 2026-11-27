/**
 * Arsip tiket (Closed/Cancelled) tanpa memuat semuanya: halaman diambil langsung dari
 * database (lanjut dari dokumen terakhir, bukan "lompati N" yang tetap ditagih).
 * Urutan memakai satu field saja, jadi tidak butuh index gabungan baru.
 */
import {
  collection, doc, getCountFromServer, getDoc, getDocs, limit, orderBy, query, startAfter, where,
  type Firestore, type QueryConstraint, type QueryDocumentSnapshot,
} from 'firebase/firestore';

export const ARCHIVE_PAGE_SIZE = 10;
const CLOSED = ['Closed', 'Cancelled'];
const CHUNK = 20;
const MAX_SCAN = 600; // pagar per halaman untuk filter yang jarang cocok

//eslint-disable-next-line @typescript-eslint/no-explicit-any
export type ArchiveTicket = Record<string, any> & { id: string };
export type ArchiveFilter = { brand: string; month: string };
export type ArchivePage = { rows: ArchiveTicket[]; next: QueryDocumentSnapshot | null };

export const isArchived = (t: ArchiveTicket) => CLOSED.includes(t.status);
const brandOk = (t: ArchiveTicket, brand: string) => brand === 'All' || t.brand === brand;

/** Batas bulan menurut jam perangkat — sama dengan createdMonthKey. */
function monthRange(month: string): [Date, Date] {
  const [y, m] = month.split('-').map(Number);
  return [new Date(y, m - 1, 1), new Date(y, m, 1)];
}

export async function browseArchive(db: Firestore, filter: ArchiveFilter, cursor: QueryDocumentSnapshot | null = null): Promise<ArchivePage> {
  const base: QueryConstraint[] = filter.month
    ? [where('createdAt', '>=', monthRange(filter.month)[0]), where('createdAt', '<', monthRange(filter.month)[1]), orderBy('createdAt', 'desc')]
    : [orderBy('updatedAt', 'desc')];
  const found: { t: ArchiveTicket; snap: QueryDocumentSnapshot }[] = [];
  let after = cursor;
  let scanned = 0;
  for (;;) {
    const snap = await getDocs(query(collection(db, 'tickets'), ...base, ...(after ? [startAfter(after)] : []), limit(CHUNK)));
    for (const d of snap.docs) {
      const t = { ...d.data(), id: d.id } as ArchiveTicket;
      if (isArchived(t) && brandOk(t, filter.brand)) found.push({ t, snap: d });
      // Satu lebih dari ukuran halaman = pasti ada halaman berikutnya.
      if (found.length > ARCHIVE_PAGE_SIZE) break;
    }
    if (found.length > ARCHIVE_PAGE_SIZE) return { rows: found.slice(0, ARCHIVE_PAGE_SIZE).map((x) => x.t), next: found[ARCHIVE_PAGE_SIZE - 1].snap };
    if (snap.docs.length < CHUNK) return { rows: found.map((x) => x.t), next: null };
    after = snap.docs[snap.docs.length - 1];
    scanned += snap.docs.length;
    if (scanned >= MAX_SCAN) return { rows: found.map((x) => x.t), next: after };
  }
}

/** Jumlah arsip (hitungan di server, tanpa memuat dokumen). null bila filter bulan dipakai. */
export async function countArchive(db: Firestore, filter: ArchiveFilter): Promise<number | null> {
  if (filter.month) return null;
  const parts: QueryConstraint[] = [where('status', 'in', CLOSED), ...(filter.brand === 'All' ? [] : [where('brand', '==', filter.brand)])];
  return (await getCountFromServer(query(collection(db, 'tickets'), ...parts))).data().count;
}

/** Semua arsip milik satu teknisi (paling banyak ratusan). */
export async function archiveOfAgent(db: Firestore, email: string): Promise<ArchiveTicket[]> {
  const snap = await getDocs(query(collection(db, 'tickets'), where('agentEmail', '==', email)));
  return snap.docs.map((d) => ({ ...d.data(), id: d.id }) as ArchiveTicket).filter(isArchived);
}

export function phoneVariants(term: string): string[] {
  const digits = term.replace(/\D/g, '');
  if (digits.length < 9 || !/^[\d\s+()-]+$/.test(term)) return [];
  const local = digits.replace(/^(62|0)/, '');
  return [`0${local}`, `62${local}`, `+62${local}`];
}

/**
 * Pencarian cepat langsung ke database: nomor tiket, invoice, order, SN, no. HP, email
 * (persis), dan AWAL nama. Teks bebas lain memakai "cari di semua arsip".
 */
export async function searchArchive(db: Firestore, raw: string): Promise<ArchiveTicket[]> {
  const term = raw.trim();
  if (term.length < 3) return [];
  const upper = term.toUpperCase();
  const tickets = collection(db, 'tickets');
  const found = new Map<string, ArchiveTicket>();
  const run = async (...parts: QueryConstraint[]) => {
    const snap = await getDocs(query(tickets, ...parts, limit(50)));
    snap.docs.forEach((d) => found.set(d.id, { ...d.data(), id: d.id } as ArchiveTicket));
  };
  const jobs: Promise<unknown>[] = [];
  for (const id of new Set([term, upper])) {
    if (!id.includes('/')) jobs.push(getDoc(doc(db, 'tickets', id)).then((d) => { if (d.exists()) found.set(d.id, { ...d.data(), id: d.id } as ArchiveTicket); }));
  }
  const exact = [...new Set([term, upper])];
  for (const field of ['serialNumber', 'snReference.sn', 'invoiceNumber', 'linkedOrderId', 'orderId']) jobs.push(run(where(field, 'in', exact)));
  const phones = phoneVariants(term);
  if (phones.length) jobs.push(run(where('phone', 'in', phones)));
  if (term.includes('@')) jobs.push(run(where('userEmail', 'in', [...new Set([term, term.toLowerCase()])])));
  else if (!phones.length) {
    const titled = term.toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase());
    for (const prefix of new Set([upper, titled])) jobs.push(run(where('userName', '>=', prefix), where('userName', '<=', `${prefix}`)));
  }
  await Promise.all(jobs);
  return [...found.values()].filter(isArchived);
}
