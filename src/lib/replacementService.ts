import type { Firestore } from 'firebase-admin/firestore';
import { allowedActions, applyAction, canSee, parseCreate, RuleError, type Action, type Actor, type Replacement } from '@/lib/replacement';

/** Akses database klaim ganti unit. `db` diberikan dari luar supaya bisa dites di emulator. */
export const REQUESTS = 'replacement_requests';
const LOCKS = 'replacement_locks'; // satu nomor seri hanya boleh punya satu klaim aktif / selesai
const CONFIG = 'replacement_config'; // hanya server (email gudang tidak terbaca klien)

/** Saklar fitur. Bawaan MATI: selama mati tidak ada pengajuan, aksi, atau email. */
export async function isEnabled(db: Firestore): Promise<boolean> {
  return (await db.collection(CONFIG).doc('flags').get()).data()?.enabled === true;
}

export async function setEnabled(db: Firestore, actor: Actor, enabled: boolean): Promise<boolean> {
  if (actor.role !== 'SUPERADMIN') throw new RuleError('Hanya Management yang bisa menyalakan atau mematikan alur ini.');
  await db.collection(CONFIG).doc('flags').set({ enabled, updatedBy: actor.name, updatedAt: Date.now() }, { merge: true });
  return enabled;
}

const assertEnabled = async (db: Firestore) => {
  if (!(await isEnabled(db))) throw new RuleError('Alur ganti unit di aplikasi belum diaktifkan. Untuk sekarang pakai cara manual.');
};

export async function createRequest(db: Firestore, actor: Actor, raw: Record<string, unknown>, warranty: Replacement['warranty'], now = Date.now()): Promise<Replacement> {
  await assertEnabled(db);
  const input = parseCreate(raw);
  const month = new Date(now + 7 * 3600_000).toISOString().slice(2, 7).replace('-', '');
  return db.runTransaction(async (tx) => {
    const lockRef = db.collection(LOCKS).doc(input.oldSerial);
    const counterRef = db.collection(CONFIG).doc(`counter-${month}`);
    const [lock, counter] = await Promise.all([tx.get(lockRef), tx.get(counterRef)]);
    if (lock.exists) throw new RuleError(`Nomor seri ini sudah punya pengajuan ganti unit (${lock.data()?.requestId}).`);
    const n = (counter.data()?.last ?? 0) + 1;
    const id = `GU-${month}-${String(n).padStart(3, '0')}`;
    const doc: Replacement = {
      id, status: 'VERIFY', ...input, storeId: actor.storeId,
      requestedBy: { uid: actor.uid, name: actor.name, email: actor.email ?? '' }, createdAt: now, updatedAt: now,
      warranty, verification: null, approval: null, dipNumber: '', doNumber: '', replacementSerial: '', driver: '', closeReason: '',
      history: [{ action: 'Diajukan', by: actor.name, at: now, note: input.complaint }],
    };
    tx.set(db.collection(REQUESTS).doc(id), doc);
    tx.set(lockRef, { requestId: id });
    tx.set(counterRef, { last: n }, { merge: true });
    return doc;
  });
}

export async function runAction(db: Firestore, actor: Actor, id: string, action: Action, raw: Record<string, unknown>, now = Date.now()): Promise<Replacement> {
  await assertEnabled(db);
  return db.runTransaction(async (tx) => {
    const ref = db.collection(REQUESTS).doc(id);
    const snap = await tx.get(ref);
    if (!snap.exists) throw new RuleError('Pengajuan tidak ditemukan.');
    const current = snap.data() as Replacement;
    // Status dibaca ulang di dalam transaksi: dua orang menekan tombol bersamaan, hanya satu yang jalan.
    const patch = applyAction(actor, current, action, raw, now);
    if (patch.replacementSerial) {
      const used = await tx.get(db.collection(REQUESTS).where('replacementSerial', '==', patch.replacementSerial));
      if (used.docs.some((d) => d.id !== id)) throw new RuleError('Nomor seri pengganti sudah dipakai di pengajuan lain.');
    }
    tx.update(ref, patch);
    if (patch.status === 'REJECTED' || patch.status === 'CANCELLED') tx.delete(db.collection(LOCKS).doc(current.oldSerial));
    return { ...current, ...patch };
  });
}

export async function listRequests(db: Firestore, actor: Actor) {
  const snap = await db.collection(REQUESTS).orderBy('createdAt', 'desc').limit(300).get();
  return snap.docs
    .map((d) => d.data() as Replacement)
    .filter((r) => canSee(actor, r))
    .map((r) => ({ ...r, actions: allowedActions(actor, r) }));
}

export async function getWarehouseEmails(db: Firestore): Promise<string[]> {
  return (await db.collection(CONFIG).doc('mail').get()).data()?.warehouseEmails ?? [];
}

export async function saveWarehouseEmails(db: Firestore, actor: Actor, raw: unknown): Promise<string[]> {
  if (actor.role !== 'SUPERADMIN') throw new RuleError('Hanya Management yang bisa mengatur email gudang.');
  const list = String(raw ?? '').split(/[\s,;]+/).map((s) => s.trim().toLowerCase()).filter(Boolean);
  if (list.length > 10 || list.some((e) => !/^[^@\s<>]+@[^@\s<>]+\.[a-z]{2,}$/.test(e))) throw new RuleError('Format email belum benar (maksimal 10 alamat).');
  await db.collection(CONFIG).doc('mail').set({ warehouseEmails: list }, { merge: true });
  return list;
}
