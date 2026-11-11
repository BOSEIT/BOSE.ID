import { NextResponse } from 'next/server';
import { FieldValue } from 'firebase-admin/firestore';
import { dbAdmin } from '@/lib/firebaseAdmin';
import { verifyBearer, maskName } from '@/lib/apiAuth';

// Papan Q&A produk (pola 상품 Q&A bose.co.kr): pelanggan login mengajukan pertanyaan, staf menjawab dari admin.
// Publik hanya melihat pertanyaan yang sudah dijawab; penanya juga melihat pertanyaannya sendiri yang masih menunggu.
const COL = 'product_qna';
const MAX_Q = 500;
const MAX_PENDING_PER_USER = 5;

export async function GET(request: Request) {
  const slug = new URL(request.url).searchParams.get('slug') || '';
  if (!slug) return NextResponse.json({ items: [] });
  const me = await verifyBearer(request);
  const snap = await dbAdmin.collection(COL).where('slug', '==', slug).limit(200).get();
  const items = snap.docs
    .map((d) => ({ id: d.id, ...(d.data() as any) }))
    .filter((q) => q.status === 'answered' || (me && q.uid === me.uid))
    .map((q) => ({
      id: q.id,
      question: q.question,
      answer: q.status === 'answered' ? q.answer : '',
      status: q.status,
      asker: maskName(q.askerName),
      mine: !!(me && q.uid === me.uid),
      createdAt: q.createdAt?.toMillis?.() || 0,
    }))
    .sort((a, b) => b.createdAt - a.createdAt);
  return NextResponse.json({ items }, { headers: { 'Cache-Control': 'private, no-store' } });
}

export async function POST(request: Request) {
  const me = await verifyBearer(request);
  if (!me) return NextResponse.json({ error: 'Silakan masuk untuk mengajukan pertanyaan.' }, { status: 401 });
  const body = await request.json().catch(() => ({}));
  const slug = String(body.slug || '').slice(0, 200);
  const productName = String(body.productName || '').slice(0, 200);
  const question = String(body.question || '').trim();
  if (!slug) return NextResponse.json({ error: 'Produk tidak valid.' }, { status: 400 });
  if (question.length < 5) return NextResponse.json({ error: 'Pertanyaan terlalu singkat.' }, { status: 400 });
  if (question.length > MAX_Q) return NextResponse.json({ error: `Maksimal ${MAX_Q} karakter.` }, { status: 400 });

  const pending = await dbAdmin.collection(COL).where('uid', '==', me.uid).where('status', '==', 'pending').limit(MAX_PENDING_PER_USER + 1).get();
  if (pending.size >= MAX_PENDING_PER_USER) {
    return NextResponse.json({ error: 'Masih ada beberapa pertanyaan Anda yang belum dijawab. Mohon tunggu jawaban dari tim kami.' }, { status: 429 });
  }

  const ref = await dbAdmin.collection(COL).add({
    slug, productName, question, uid: me.uid, askerName: me.name || me.email?.split('@')[0] || '',
    status: 'pending', answer: '', createdAt: FieldValue.serverTimestamp(),
  });
  return NextResponse.json({ id: ref.id }, { status: 201 });
}
