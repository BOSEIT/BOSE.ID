/**
 * Penghemat baca Firestore untuk panel admin (tiap dokumen yang dimuat ulang ditagih).
 *
 * 1. `listenWarm` — dipakai seperti onSnapshot. Listener bayangan tetap hidup beberapa
 *    menit setelah layar ditutup, jadi membuka lagi tidak memuat ulang semuanya (SDK
 *    memakai satu target untuk query yang identik; yang ditagih hanya perubahan).
 * 2. `getAllTickets` — dashboard & laporan memakai ulang unduhan seluruh tiket yang masih
 *    baru; tombol Perbarui / sesudah mengubah data memakai `force`.
 */
import { collection, getDocs, onSnapshot, query, where, type DocumentData, type Query, type QuerySnapshot } from 'firebase/firestore';
import { onAuthStateChanged } from 'firebase/auth';
import { auth, db } from '@/lib/firebase';

const LINGER_MS = 10 * 60_000;
type Warm = { refs: number; stop: () => void; timer: ReturnType<typeof setTimeout> | null };
const warm = new Map<string, Warm>();

function drop(key: string) {
  const w = warm.get(key);
  if (!w) return;
  if (w.timer) clearTimeout(w.timer);
  warm.delete(key);
  w.stop();
}

function hold(key: string, q: Query<DocumentData>): () => void {
  let w = warm.get(key);
  if (!w) {
    const created: Warm = { refs: 0, stop: () => {}, timer: null };
    warm.set(key, created);
    created.stop = onSnapshot(q, () => {}, () => { if (warm.get(key) === created) warm.delete(key); });
    w = created;
  }
  w.refs++;
  if (w.timer) { clearTimeout(w.timer); w.timer = null; }
  const held = w;
  let released = false;
  return () => {
    if (released || warm.get(key) !== held) return;
    released = true;
    if (--held.refs <= 0) held.timer = setTimeout(() => drop(key), LINGER_MS);
  };
}

export function listenWarm(key: string, q: Query<DocumentData>, next: (snap: QuerySnapshot<DocumentData>) => void, error?: (e: Error) => void) {
  const release = hold(key, q);
  const stop = onSnapshot(q, next, error ?? (() => {}));
  return () => { stop(); release(); };
}

/** Satu kali baca yang ikut memakai data hangat. Menunggu data dari server, bukan potongan cache. */
export function readWarm(key: string, q: Query<DocumentData>): Promise<QuerySnapshot<DocumentData>> {
  return new Promise((resolve, reject) => {
    const release = hold(key, q);
    let stop = () => {};
    let done = false;
    stop = onSnapshot(q, { includeMetadataChanges: true }, (snap) => {
      if (done || snap.metadata.fromCache) return;
      done = true;
      resolve(snap);
      setTimeout(() => { stop(); release(); }, 0);
    }, (e) => { release(); reject(e); });
  });
}

export const spareparts = () => collection(db, 'spareparts');
/** Tiket yang belum ditutup. Semua layar harus memakai query yang SAMA PERSIS supaya tidak dimuat dua kali. */
export const activeTickets = () => query(collection(db, 'tickets'), where('status', 'not-in', ['Cancelled', 'Closed']));

type AllTickets = { docs: { id: string; data: DocumentData }[]; fetchedAt: number };
let cache: AllTickets | null = null;
let inflight: Promise<AllTickets> | null = null;

export async function getAllTickets({ force = false, maxAgeMs = 10 * 60_000 } = {}): Promise<AllTickets> {
  if (!force && cache && Date.now() - cache.fetchedAt < maxAgeMs) return cache;
  if (!force && inflight) return inflight;
  const request = getDocs(query(collection(db, 'tickets'))).then((snap) => {
    const result = { docs: snap.docs.map((d) => ({ id: d.id, data: d.data() })), fetchedAt: Date.now() };
    cache = result;
    return result;
  });
  inflight = request;
  try { return await request; } finally { if (inflight === request) inflight = null; }
}

// Ganti akun / keluar: data akun sebelumnya dibuang.
let lastUid: string | null = null;
onAuthStateChanged(auth, (user) => {
  const uid = user?.uid ?? null;
  if (lastUid && uid !== lastUid) { cache = null; inflight = null; [...warm.keys()].forEach(drop); }
  lastUid = uid;
});
