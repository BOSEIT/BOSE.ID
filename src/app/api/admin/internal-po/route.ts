import { NextResponse } from 'next/server';
import { dbAdmin } from '@/lib/firebaseAdmin';

export async function GET(request: Request) {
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
  try {
    const { id, ...data } = await request.json();
    if (!id) return NextResponse.json({ error: 'id required' }, { status: 400 });
    await dbAdmin.collection('internal_po').doc(id).update(data);
    return NextResponse.json({ ok: true });
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
