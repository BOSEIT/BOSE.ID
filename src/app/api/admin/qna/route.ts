import { NextResponse } from 'next/server';
import { FieldValue } from 'firebase-admin/firestore';
import { dbAdmin } from '@/lib/firebaseAdmin';
import { verifyBearer, getStaffRole } from '@/lib/apiAuth';

const COL = 'product_qna';
const ALLOWED = ['SUPERADMIN', 'ADMIN', 'AFTER_SALES'];

async function guard(request: Request) {
  const me = await verifyBearer(request);
  if (!me) return { error: NextResponse.json({ error: 'Token tidak valid.' }, { status: 401 }) };
  const role = await getStaffRole(me.uid);
  if (!ALLOWED.includes(role)) return { error: NextResponse.json({ error: 'Akses ditolak.' }, { status: 403 }) };
  return { me, role };
}

export async function GET(request: Request) {
  const g = await guard(request);
  if (g.error) return g.error;
  const snap = await dbAdmin.collection(COL).orderBy('createdAt', 'desc').limit(300).get();
  const items = snap.docs.map((d) => {
    const q = d.data() as any;
    return { id: d.id, slug: q.slug, productName: q.productName, question: q.question, answer: q.answer || '', status: q.status,
      askerName: q.askerName || '', createdAt: q.createdAt?.toMillis?.() || 0, answeredBy: q.answeredBy || '' };
  });
  return NextResponse.json({ items });
}

export async function POST(request: Request) {
  const g = await guard(request);
  if (g.error) return g.error;
  const { action, id, answer } = await request.json().catch(() => ({}));
  if (!id) return NextResponse.json({ error: 'ID wajib.' }, { status: 400 });
  const ref = dbAdmin.collection(COL).doc(String(id));
  if (action === 'answer') {
    const text = String(answer || '').trim();
    if (text.length < 2) return NextResponse.json({ error: 'Jawaban kosong.' }, { status: 400 });
    await ref.update({ answer: text.slice(0, 2000), status: 'answered', answeredAt: FieldValue.serverTimestamp(), answeredBy: g.me!.email || g.me!.uid });
    return NextResponse.json({ ok: true });
  }
  if (action === 'delete') {
    await ref.delete();
    return NextResponse.json({ ok: true });
  }
  return NextResponse.json({ error: 'Aksi tidak dikenal.' }, { status: 400 });
}
