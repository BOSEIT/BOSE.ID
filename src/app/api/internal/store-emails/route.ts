import { NextResponse } from 'next/server';
import { dbAdmin } from '@/lib/firebaseAdmin';
import { defaultWarehouse } from '@/lib/accurateMatch';

/**
 * Email tiap toko (akun ADMIN toko) untuk aplikasi Penawaran: pengingat follow-up
 * penawaran dikirim ke toko. Dikunci dengan BOSE_LINK_SECRET yang sama.
 */
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const secret = process.env.BOSE_LINK_SECRET;
  if (!secret || request.headers.get('authorization') !== `Bearer ${secret}`) {
    return NextResponse.json({ ok: false, error: 'Unauthorized' }, { status: 401 });
  }
  const [stores, admins] = await Promise.all([
    dbAdmin.collection('stores').get(),
    dbAdmin.collection('users').where('role', '==', 'ADMIN').get(),
  ]);
  const emailByStore = new Map<string, string>();
  for (const u of admins.docs) {
    const d = u.data();
    if (d.storeId && d.email && !emailByStore.has(d.storeId)) emailByStore.set(d.storeId, String(d.email).toLowerCase());
  }
  const list = stores.docs
    .map((s) => {
      const d = s.data();
      return { storeId: s.id, name: d.name ?? s.id, code: d.accurateWarehouse || defaultWarehouse(s.id, d.code), email: emailByStore.get(s.id) ?? null };
    })
    .filter((s) => s.email);
  return NextResponse.json({ ok: true, stores: list });
}
