import { NextResponse } from 'next/server';
import { dbAdmin, verifyAdminRequest } from '@/lib/firebaseAdmin';
import { defaultWarehouse } from '@/lib/accurateMatch';

/**
 * Meneruskan aksi staf toko ke aplikasi penawaran: login pakai akun bose.id,
 * data & prosesnya tetap di penawaran (sambungan BOSE_LINK_SECRET).
 * Identitas pelaku selalu diambil dari akun yang login, bukan dari browser.
 */
export const PENAWARAN = process.env.PENAWARAN_URL || 'https://penawaran-app-alpha.vercel.app';
const ROLES = new Set(['SUPERADMIN', 'ADMIN', 'SALES']);
const fail = (error: string, status: number) => NextResponse.json({ ok: false, error }, { status });

async function resolveStaffIdentity(staff: { uid: string; role: string }) {
  const user = (await dbAdmin.collection('users').doc(staff.uid).get()).data() ?? {};
  const storeId = user.storeId ? String(user.storeId) : '';
  const store = storeId ? (await dbAdmin.collection('stores').doc(storeId).get()).data() : undefined;
  const name = String(user.name || user.displayName || user.email?.split('@')[0] || 'Staf');
  const warehouse = store?.accurateWarehouse || (storeId ? defaultWarehouse(storeId, store?.code) : '') || '';
  return {
    name,
    email: String(user.email || ''),
    storeName: String(store?.name || ''),
    warehouse: String(warehouse || ''),
    by: (store?.name ? `${name} (${store.name})` : name).slice(0, 80),
    from: `${store?.name || name} · bose.id`.slice(0, 80),
  };
}

export async function forwardStaffAction(request: Request, path: 'opname' | 'schedule') {
  const staff = await verifyAdminRequest(request);
  if (!staff || !ROLES.has(staff.role)) return fail('Akses ditolak.', 401);
  if (!process.env.BOSE_LINK_SECRET) return fail('BOSE_LINK_SECRET belum diatur.', 500);
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body || typeof body.action !== 'string') return fail('Permintaan tidak valid.', 400);

  const id = await resolveStaffIdentity(staff);
  const who = { by: id.by, email: id.email, from: id.from };

  try {
    const res = await fetch(`${PENAWARAN}/api/bose/${path}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${process.env.BOSE_LINK_SECRET}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...body, ...who }),
      cache: 'no-store',
    });
    const json = await res.json().catch(() => null);
    if (!json) return fail(`Aplikasi penawaran tidak menjawab (${res.status}).`, 502);
    if (json.ok && body.action === 'warehouses') json.mine = id.warehouse || null;
    if (json.ok && path === 'schedule') json.statusBase = `${PENAWARAN}/jadwal/status/`;
    return NextResponse.json(json, { status: res.status });
  } catch {
    return fail('Tidak bisa menghubungi aplikasi penawaran.', 502);
  }
}

/**
 * Minta sesi Penawaran bertanda tangan dari penawaran-app untuk staf yang sedang
 * login di admin bose.id. Semua data, PDF, dan proses tetap berjalan di penawaran-app.
 */
export async function requestPenawaranSession(request: Request) {
  const staff = await verifyAdminRequest(request);
  if (!staff || !ROLES.has(staff.role)) return fail('Akses ditolak.', 401);
  if (!process.env.BOSE_LINK_SECRET) return fail('BOSE_LINK_SECRET belum diatur.', 500);
  const body = (await request.json().catch(() => ({}))) as { repId?: unknown } | null;
  const repId = typeof body?.repId === 'string' ? body.repId.trim() : '';

  const id = await resolveStaffIdentity(staff);
  const baseUrl = PENAWARAN.replace(/\/+$/, '');
  const embedOrigin = new URL(baseUrl).origin;

  try {
    const res = await fetch(`${baseUrl}/api/bose/penawaran-session`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${process.env.BOSE_LINK_SECRET}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        by: id.by,
        email: id.email,
        name: id.name,
        storeName: id.storeName,
        warehouse: id.warehouse,
        role: staff.role,
        repId,
      }),
      cache: 'no-store',
    });
    const json = await res.json().catch(() => null);
    if (!json) return fail(`Aplikasi penawaran tidak menjawab (${res.status}).`, 502);
    if (json.ok) {
      json.embedUrl = `${baseUrl}/bose/penawaran`;
      json.embedOrigin = embedOrigin;
    }
    return NextResponse.json(json, { status: res.status });
  } catch {
    return fail('Tidak bisa menghubungi aplikasi penawaran.', 502);
  }
}
