import { FieldValue, Firestore } from 'firebase-admin/firestore';
import { dbAdmin } from '@/lib/firebaseAdmin';
import { normalizeSerial, type SaleRecord } from '@/lib/warrantyEval';

/**
 * Catatan nomor seri terjual di Firestore web Bose, disalin dari Accurate (hanya baca)
 * lewat aplikasi Penawaran — Accurate tidak bisa dicari per nomor seri.
 * Satu dokumen per DO/Faktur, jadi dokumen yang diubah cukup ditimpa.
 * Koleksi ini hanya dibaca server (rules tidak membukanya ke klien).
 * Batasan: dokumen yang DIHAPUS di Accurate tidak terdeteksi oleh update harian.
 */
// SERIAL_* hanya dipakai jalur baca nomor seri (uji lokal), tidak mengubah jalur faktur/stok.
const BASE = process.env.SERIAL_PENAWARAN_URL || process.env.PENAWARAN_URL || 'https://penawaran-app-alpha.vercel.app';
const COLLECTION = 'serial_sales_docs';
// Uji lokal: SERIAL_INDEX_EMULATOR=127.0.0.1:8686 menaruh catatan SN di emulator, bukan database live.
const emulator = process.env.NODE_ENV !== 'production' ? process.env.SERIAL_INDEX_EMULATOR : undefined;
const indexDb = emulator
  ? new Firestore({ projectId: 'serial-lokal', host: emulator, ssl: false, customHeaders: { Authorization: 'Bearer owner' } })
  : dbAdmin;

export const SOURCES = [
  { company: 'SIM', kind: 'DO' },
  { company: 'SIM', kind: 'SI' },
  { company: 'PAI', kind: 'SI' },
  { company: 'PAI', kind: 'DO' },
] as const;

type PageDoc = {
  id: number;
  number: string;
  date: string;
  customer: string;
  lines: { serial: string; itemNo: string; itemName: string; warehouse: string }[];
};
type Page = { page: number; pageCount: number; total: number; docs: PageDoc[] };

export async function fetchSerialPage(body: { company: string; kind: string; page: number; from?: string; changedSince?: string }): Promise<Page> {
  const secret = process.env.SERIAL_LINK_SECRET || process.env.BOSE_LINK_SECRET;
  if (!secret) throw new Error('BOSE_LINK_SECRET belum diatur.');
  const res = await fetch(`${BASE}/api/bose/serials`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${secret}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    cache: 'no-store',
  });
  const data = await res.json().catch(() => ({ ok: false, error: `HTTP ${res.status}` }));
  if (!data.ok) throw new Error(data.error || `Gagal mengambil data nomor seri (HTTP ${res.status}).`);
  return data as Page;
}

/** `removeEmpty`: saat update, dokumen yang nomor serinya dikosongkan ikut dibuang. */
export async function savePage(company: string, kind: string, docs: PageDoc[], removeEmpty: boolean) {
  const batch = indexDb.batch();
  for (const d of docs) {
    const ref = indexDb.collection(COLLECTION).doc(`${company}-${kind}-${d.id}`);
    if (d.lines.length) {
      batch.set(ref, {
        company, kind, number: d.number, date: d.date, customer: d.customer,
        lines: d.lines.map((l) => ({ ...l, serial: normalizeSerial(l.serial) })),
        serials: [...new Set(d.lines.map((l) => normalizeSerial(l.serial)))],
      });
    } else if (removeEmpty) batch.delete(ref);
  }
  await batch.commit();
}

export async function findSales(serial: string): Promise<SaleRecord[]> {
  const sn = normalizeSerial(serial);
  const snap = await indexDb.collection(COLLECTION).where('serials', 'array-contains', sn).get();
  return snap.docs.map((doc) => {
    const d = doc.data();
    const line = (d.lines as PageDoc['lines']).find((l) => l.serial === sn);
    return { company: d.company, kind: d.kind, number: d.number, date: d.date, customer: d.customer, itemName: line?.itemName ?? '', warehouse: line?.warehouse ?? '', itemNo: line?.itemNo ?? '' };
  });
}

/** SN unit awal bila `serial` tercatat sebagai unit pengganti di web/POS Bose. */
export async function originalSerial(serial: string): Promise<string | null> {
  let current = normalizeSerial(serial);
  const seen = new Set([current]);
  for (let i = 0; i < 5; i++) {
    const [claims, orders, units, tickets] = await Promise.all([
      dbAdmin.collection('replacement_requests').where('replacementSerial', '==', current).limit(1).get(),
      dbAdmin.collection('orders').where('replacementHistory.activeSerialNumber', '==', current).limit(1).get(),
      dbAdmin.collection('customer_units').where('sn', '==', current).limit(5).get(),
      dbAdmin.collection('tickets').where('replacementSerial', '==', current).limit(1).get(),
    ]);
    const fromOrder: string | undefined = orders.docs[0]?.data().replacementHistory?.failedSerialNumber;
    const note = units.docs.map((d) => String(d.data().snSwapNote ?? '')).find((n) => n.startsWith('Ditukar saat unboxing POS dari '));
    const claim = claims.docs[0]?.data();
    const fromClaim: string | undefined = claim && ['SHIPPED', 'DONE'].includes(claim.status) ? claim.oldSerial : undefined;
    const ticket = tickets.docs[0]?.data();
    const fromTicket: string | undefined = ticket?.isExchange ? ticket.serialNumber : undefined;
    const previous = normalizeSerial(fromClaim || fromOrder || note?.replace('Ditukar saat unboxing POS dari ', '') || fromTicket || '');
    if (!previous || seen.has(previous)) break;
    seen.add(previous);
    current = previous;
  }
  return current === normalizeSerial(serial) ? null : current;
}

export const stateRef = () => indexDb.collection('settings').doc('serialSync');
const ddmmyyyy = (ms: number) => new Date(ms + 7 * 3600_000).toISOString().slice(0, 10).split('-').reverse().join('/');

export async function syncStatus(): Promise<{ lastSyncAt: number | null }> {
  return { lastSyncAt: (await stateRef().get()).data()?.lastSyncAt ?? null };
}

/**
 * Update dari dokumen yang berubah sejak sinkron terakhir. Berhenti saat waktu habis
 * dan menyimpan posisi, jadi panggilan berikutnya melanjutkan. Tarik awal harus
 * sudah selesai (scripts/backfill-serial-index.ts) — itu yang mengisi lastSyncAt.
 */
export async function syncChanges(budgetMs = 45_000) {
  const state = (await stateRef().get()).data() ?? {};
  if (!state.lastSyncAt) return { done: false, saved: 0, skipped: 'Tarik data awal belum dijalankan.' };
  const started = Date.now();
  // Mundur 1 hari: filter Accurate hanya per tanggal.
  const run = state.run ?? { since: ddmmyyyy(state.lastSyncAt - 86_400_000), startedAt: started, source: 0, page: 1 };
  let saved = 0;
  while (run.source < SOURCES.length) {
    if (Date.now() - started > budgetMs) {
      await stateRef().set({ run }, { merge: true });
      return { done: false, saved };
    }
    const src = SOURCES[run.source];
    const res = await fetchSerialPage({ ...src, page: run.page, changedSince: run.since });
    await savePage(src.company, src.kind, res.docs, true);
    saved += res.docs.length;
    if (run.page >= res.pageCount) { run.source++; run.page = 1; } else run.page++;
  }
  await stateRef().set({ lastSyncAt: run.startedAt, run: FieldValue.delete() }, { merge: true });
  return { done: true, saved };
}
