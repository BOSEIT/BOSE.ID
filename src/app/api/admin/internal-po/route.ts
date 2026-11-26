import { NextResponse } from 'next/server';
import { dbAdmin, verifyAdminRequest } from '@/lib/firebaseAdmin';

// Sama dengan aturan Firestore internal_po: hanya ADMIN / SUPERADMIN.
async function guard(request: Request) {
  const me = await verifyAdminRequest(request);
  if (!me || !['ADMIN', 'SUPERADMIN'].includes(me.role)) {
    return NextResponse.json({ error: 'Akses ditolak.' }, { status: 403 });
  }
  return null;
}

export async function GET(request: Request) {
  const denied = await guard(request);
  if (denied) return denied;
  const { searchParams } = new URL(request.url);
  const storeId = searchParams.get('storeId');
  if (!storeId) return NextResponse.json({ error: 'storeId required' }, { status: 400 });

  try {
    const snap = await dbAdmin.collection('internal_po')
      .where('requestingStore', '==', storeId)
      .orderBy('timestamp', 'desc')
      .get();

    const docs = snap.docs.map(d => ({ id: d.id, ...d.data() }));
    return NextResponse.json(docs);
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

export async function PATCH(request: Request) {
  const denied = await guard(request);
  if (denied) return denied;
  try {
    const { id, ...data } = await request.json();
    if (!id) return NextResponse.json({ error: 'id required' }, { status: 400 });
    await dbAdmin.collection('internal_po').doc(id).update(data);
    return NextResponse.json({ ok: true });
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
