/**
 * Aturan klaim ganti unit baru — murni (tanpa database) dipakai server DAN tampilan.
 * Alur: VERIFY (teknisi) → APPROVAL (ACC) → WAREHOUSE (gudang) → SHIPPED → DONE.
 * Server yang menegakkan; tombol di layar hanya mengikuti `allowedActions`.
 */
export type Status = 'VERIFY' | 'APPROVAL' | 'WAREHOUSE' | 'SHIPPED' | 'DONE' | 'REJECTED' | 'CANCELLED';
export type Action = 'verify' | 'approve' | 'reject' | 'cancel' | 'set_dip' | 'ship' | 'receive';
export type Verdict = 'RUSAK' | 'TIDAK_RUSAK';

export const STATUS_LABEL: Record<Status, string> = {
  VERIFY: 'Menunggu verifikasi teknisi', APPROVAL: 'Menunggu ACC', WAREHOUSE: 'Diproses gudang',
  SHIPPED: 'Dikirim', DONE: 'Selesai', REJECTED: 'Ditolak', CANCELLED: 'Dibatalkan',
};
export const FLOW: Status[] = ['VERIFY', 'APPROVAL', 'WAREHOUSE', 'SHIPPED', 'DONE'];

export type Actor = { uid: string; name: string; email?: string; role: string; permissions: Record<string, boolean> | null; storeId: string };

export type Replacement = {
  id: string; status: Status;
  customerName: string; customerPhone: string; product: string; oldSerial: string; complaint: string; deliverTo: string;
  ticketId: string | null; storeId: string;
  requestedBy: { uid: string; name: string; email: string }; createdAt: number; updatedAt: number;
  warranty: { status: string; until: string | null } | null;
  verification: { uid: string; name: string; verdict: Verdict; note: string; at: number } | null;
  approval: { uid: string; name: string; note: string; at: number } | null;
  dipNumber: string; doNumber: string; replacementSerial: string; driver: string; closeReason: string;
  history: { action: string; by: string; at: number; note: string }[];
  mail?: { messageId?: string; lastError?: string | null };
};

export function roleFlags(a: Pick<Actor, 'role' | 'permissions'>) {
  const isSuper = a.role === 'SUPERADMIN';
  return {
    isSuper,
    // Verifikasi harus orang teknis; Management tanpa izin workspace teknisi tidak bisa.
    canVerify: a.role === 'TECH' || !!a.permissions?.techwork,
    canApprove: isSuper || !!a.permissions?.replacementApproval,
    canWarehouse: isSuper || !!a.permissions?.replacementWarehouse,
    // Staf toko hanya melihat pengajuan tokonya, kecuali diberi hak ACC/gudang/teknisi.
    storeOnly: ['ADMIN', 'SALES', 'CASHIER'].includes(a.role) && !a.permissions?.replacementApproval && !a.permissions?.replacementWarehouse && !a.permissions?.techwork,
  };
}

export const canSee = (a: Actor, r: Pick<Replacement, 'storeId' | 'requestedBy'>) =>
  !roleFlags(a).storeOnly || r.requestedBy.uid === a.uid || (!!a.storeId && r.storeId === a.storeId);

export function allowedActions(a: Actor, r: Replacement): Action[] {
  if (!canSee(a, r)) return [];
  const f = roleFlags(a);
  const mine = r.requestedBy.uid === a.uid;
  const out: Action[] = [];
  if (r.status === 'VERIFY' && f.canVerify) out.push('verify');
  // ACC: wajib sudah diverifikasi, dan yang ACC bukan pengaju maupun verifikatornya.
  if (r.status === 'APPROVAL' && f.canApprove && r.verification && !mine && r.verification.uid !== a.uid) out.push('approve');
  if ((r.status === 'VERIFY' || r.status === 'APPROVAL') && f.canApprove && !mine) out.push('reject');
  if ((r.status === 'VERIFY' || r.status === 'APPROVAL') && mine) out.push('cancel');
  if (r.status === 'WAREHOUSE' && f.canWarehouse) out.push('set_dip', 'ship');
  if (r.status === 'SHIPPED' && (mine || f.isSuper || a.role === 'AFTER_SALES' || (!!a.storeId && a.storeId === r.storeId))) out.push('receive');
  return out;
}

const clean = (v: unknown, max = 300) => String(v ?? '').trim().slice(0, max);
export const cleanSerial = (v: unknown) => clean(v, 40).replace(/\s+/g, '').toUpperCase();
const SERIAL = /^[A-Z0-9-]{6,40}$/;

/** Pesan salah untuk SN pengganti, atau null kalau valid. */
export function replacementSerialError(raw: unknown, oldSerial: unknown): string | null {
  const serial = cleanSerial(raw);
  if (!SERIAL.test(serial)) return 'Nomor seri unit pengganti belum valid.';
  if (serial === cleanSerial(oldSerial)) return 'Nomor seri pengganti tidak boleh sama dengan unit lama.';
  return null;
}

export class RuleError extends Error {}
const need = (cond: unknown, message: string) => { if (!cond) throw new RuleError(message); };

export type CreateInput = Pick<Replacement, 'customerName' | 'customerPhone' | 'product' | 'oldSerial' | 'complaint' | 'deliverTo'> & { ticketId: string | null };

export function parseCreate(raw: Record<string, unknown>): CreateInput {
  const v: CreateInput = {
    customerName: clean(raw.customerName, 80), customerPhone: clean(raw.customerPhone, 30), product: clean(raw.product, 120),
    oldSerial: cleanSerial(raw.oldSerial), complaint: clean(raw.complaint, 600), deliverTo: clean(raw.deliverTo, 160),
    ticketId: /^[A-Za-z0-9_-]{1,60}$/.test(String(raw.ticketId ?? '')) ? String(raw.ticketId) : null,
  };
  need(v.customerName, 'Nama customer wajib diisi.');
  need(v.product, 'Produk wajib diisi.');
  need(SERIAL.test(v.oldSerial), 'Nomor seri unit lama belum valid.');
  need(v.complaint.length >= 5, 'Keluhan wajib diisi.');
  need(v.deliverTo, 'Tujuan pengiriman (toko/alamat) wajib diisi.');
  return v;
}

/** Perubahan yang dihasilkan satu aksi. Melempar RuleError kalau tidak boleh / data kurang. */
export function applyAction(a: Actor, r: Replacement, action: Action, raw: Record<string, unknown>, now: number): Partial<Replacement> {
  need(allowedActions(a, r).includes(action), 'Aksi ini tidak tersedia untuk kamu pada status sekarang. Muat ulang halaman.');
  const note = clean(raw.note, 600);
  const log = (label: string, text = note) => ({ history: [...r.history, { action: label, by: a.name, at: now, note: text }], updatedAt: now });
  switch (action) {
    case 'verify': {
      const verdict = raw.verdict as Verdict;
      need(verdict === 'RUSAK' || verdict === 'TIDAK_RUSAK', 'Pilih hasil pemeriksaan.');
      need(note.length >= 5, 'Catatan pemeriksaan wajib diisi.');
      return { status: 'APPROVAL', verification: { uid: a.uid, name: a.name, verdict, note, at: now }, ...log(verdict === 'RUSAK' ? 'Diverifikasi: unit rusak' : 'Diverifikasi: unit tidak rusak') };
    }
    case 'approve':
      need(r.verification?.verdict !== 'TIDAK_RUSAK' || note.length >= 5, 'Teknisi menyatakan unit tidak rusak. Tulis alasan kenapa tetap disetujui.');
      return { status: 'WAREHOUSE', approval: { uid: a.uid, name: a.name, note, at: now }, ...log('Disetujui') };
    case 'reject':
      need(note.length >= 5, 'Alasan penolakan wajib diisi.');
      return { status: 'REJECTED', closeReason: note, ...log('Ditolak') };
    case 'cancel':
      need(note.length >= 5, 'Alasan batal wajib diisi.');
      return { status: 'CANCELLED', closeReason: note, ...log('Dibatalkan') };
    case 'set_dip': {
      const dip = clean(raw.dipNumber, 40).toUpperCase();
      need(dip, 'Nomor DIP wajib diisi.');
      return { dipNumber: dip, ...log('Nomor DIP dicatat', dip) };
    }
    case 'ship': {
      const dip = clean(raw.dipNumber, 40).toUpperCase() || r.dipNumber;
      const doNumber = clean(raw.doNumber, 60).toUpperCase();
      const serial = cleanSerial(raw.replacementSerial);
      const driver = clean(raw.driver, 80);
      need(dip, 'Nomor DIP wajib diisi.');
      need(doNumber, 'Nomor DO wajib diisi.');
      const serialError = replacementSerialError(serial, r.oldSerial);
      need(!serialError, serialError ?? '');
      need(driver, 'Nama driver / kurir wajib diisi.');
      return { status: 'SHIPPED', dipNumber: dip, doNumber, replacementSerial: serial, driver, ...log('Dikirim', `DO ${doNumber} · SN ${serial} · ${driver}`) };
    }
    case 'receive':
      return { status: 'DONE', ...log('Diterima') };
  }
}
