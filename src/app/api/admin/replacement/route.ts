import { after, NextResponse } from 'next/server';
import { FieldValue } from 'firebase-admin/firestore';
import { dbAdmin, verifyAdminRequest } from '@/lib/firebaseAdmin';
import { RuleError, cleanSerial, roleFlags, type Action, type Actor, type Replacement } from '@/lib/replacement';
import { REQUESTS, createRequest, getWarehouseEmails, isEnabled, listRequests, runAction, saveWarehouseEmails, setEnabled } from '@/lib/replacementService';
import { sendReplacementMail } from '@/lib/replacementMail';
import { findSales, syncStatus } from '@/lib/serialIndex';
import { evaluateWarranty } from '@/lib/warrantyEval';
import { warrantyProducts } from '@/lib/warrantyTerms';

/** Klaim ganti unit baru. Semua aturan ditegakkan di sini (klien tidak menulis langsung). */
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

async function actorFrom(request: Request): Promise<Actor | null> {
  const auth = await verifyAdminRequest(request);
  if (!auth) return null;
  // Hak akses selalu dibaca dari database, bukan dari isi permintaan.
  const u = (await dbAdmin.collection('users').doc(auth.uid).get()).data() ?? {};
  return {
    uid: auth.uid, role: auth.role, permissions: u.permissions ?? null, storeId: u.storeId ?? '',
    name: u.fullName || u.firstName || u.name || u.email || 'Staf', email: u.email ?? '',
  };
}

const deny = () => NextResponse.json({ ok: false, error: 'Akses ditolak.' }, { status: 401 });
const fail = (e: unknown) => {
  if (!(e instanceof RuleError)) console.error('[replacement]', e);
  return NextResponse.json({ ok: false, error: e instanceof RuleError ? e.message : 'Gagal memproses. Coba lagi.' }, { status: e instanceof RuleError ? 400 : 500 });
};

export async function GET(request: Request) {
  const actor = await actorFrom(request);
  if (!actor) return deny();
  try {
    const enabled = await isEnabled(dbAdmin);
    const countOnly = new URL(request.url).searchParams.get('count');
    // Mati: tidak membaca daftar sama sekali (badge ditanyakan berkala dari tiap tab admin).
    if (countOnly && !enabled) return NextResponse.json({ ok: true, enabled, pending: 0 });
    const items = enabled || roleFlags(actor).isSuper ? await listRequests(dbAdmin, actor) : [];
    if (!enabled) items.forEach((r) => { r.actions = []; });
    const pending = items.filter((r) => r.actions.some((a) => a !== 'cancel' && a !== 'reject' && a !== 'set_dip')).length;
    if (countOnly) return NextResponse.json({ ok: true, enabled, pending });
    const isSuper = roleFlags(actor).isSuper;
    return NextResponse.json({ ok: true, enabled, items, pending, canSetEmail: isSuper, warehouseEmails: isSuper ? await getWarehouseEmails(dbAdmin) : null });
  } catch (e) {
    return fail(e);
  }
}

async function warrantySnapshot(serial: string): Promise<Replacement['warranty']> {
  try {
    if (!(await syncStatus()).lastSyncAt) return null;
    const result = evaluateWarranty(await findSales(serial), new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 10), undefined, await warrantyProducts());
    return { status: result.status, until: result.until };
  } catch {
    return null;
  }
}

/** Kabar email + catatan di tiket; kegagalan di sini tidak membatalkan aksi yang sudah tersimpan. */
async function notify(r: Replacement, action: string, origin: string, actorName: string) {
  if (r.ticketId) {
    const ticket = dbAdmin.collection('tickets').doc(r.ticketId);
    if ((await ticket.get()).exists) {
      await ticket.collection('logs').add({ text: `${actorName}: ganti unit ${r.id} - ${r.history.at(-1)?.action}.`, createdAt: FieldValue.serverTimestamp() });
      await ticket.update({ replacementId: r.id, replacementStatus: r.status, ...(r.replacementSerial ? { replacementSerial: r.replacementSerial } : {}) });
    }
  }
  // Gudang mulai dikabari setelah ACC.
  if (!['approve', 'ship', 'receive', 'reject'].includes(action)) return null;
  const warehouse = action === 'reject' ? [] : await getWarehouseEmails(dbAdmin);
  const sent = await sendReplacementMail(r, [...warehouse, r.requestedBy.email], `${origin}/admin9726/ganti-unit?id=${r.id}`);
  const warning = sent.error ?? (action === 'approve' && !warehouse.length ? 'Email gudang belum diatur, permintaan belum terkirim ke gudang.' : null);
  await dbAdmin.collection(REQUESTS).doc(r.id).update({ mail: { messageId: sent.messageId ?? r.mail?.messageId ?? null, lastError: warning } });
  return warning;
}

export async function POST(request: Request) {
  const actor = await actorFrom(request);
  if (!actor) return deny();
  const body = await request.json().catch(() => ({}));
  const origin = new URL(request.url).origin;
  try {
    if (body.action === 'set_enabled') return NextResponse.json({ ok: true, enabled: await setEnabled(dbAdmin, actor, body.enabled === true) });
    if (body.action === 'save_email') return NextResponse.json({ ok: true, warehouseEmails: await saveWarehouseEmails(dbAdmin, actor, body.emails) });
    if (body.action === 'create') {
      const created = await createRequest(dbAdmin, actor, body, await warrantySnapshot(cleanSerial(body.oldSerial)));
      after(() => notify(created, 'create', origin, actor.name).catch((e) => console.error('[replacement notify]', e)));
      return NextResponse.json({ ok: true, id: created.id });
    }
    const updated = await runAction(dbAdmin, actor, String(body.id ?? ''), body.action as Action, body);
    const warning = await notify(updated, body.action, origin, actor.name).catch((e) => {
      console.error('[replacement notify]', e);
      return 'Tersimpan, tapi email / catatan tiket gagal.';
    });
    return NextResponse.json({ ok: true, id: updated.id, warning });
  } catch (e) {
    return fail(e);
  }
}
