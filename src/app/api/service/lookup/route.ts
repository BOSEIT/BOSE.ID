import { NextResponse } from 'next/server';
import { dbAdmin } from '@/lib/firebaseAdmin';

// POST /api/service/lookup
// Dipakai dari service/page.tsx untuk PIN lookup, email lookup, dan cek duplikat.
// Admin SDK bypass Firestore rules — rules tickets bisa diperketat ke list: if isStaff().
export async function POST(request: Request) {
  let body: { mode?: string; value?: string };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Body tidak valid' }, { status: 400 });
  }

  const { mode, value } = body;
  if (!mode || !value || typeof value !== 'string') {
    return NextResponse.json({ error: 'mode dan value wajib diisi' }, { status: 400 });
  }

  const cleanValue = value.trim();

  try {
    // ── PIN LOOKUP ─────────────────────────────────────────────────────────
    // Satu PIN sekarang bisa nunjuk ke lebih dari satu tiket (pengajuan servis
    // banyak barang sekaligus berbagi 1 PIN yang sama / batchId) — makanya balikin
    // array, bukan cuma satu ticketId. Caller yang cuma punya 1 tiket tinggal
    // pakai tickets[0].
    if (mode === 'pin') {
      if (cleanValue.length !== 6 || !/^\d+$/.test(cleanValue)) {
        return NextResponse.json({ error: 'PIN harus 6 digit angka' }, { status: 400 });
      }
      const snap = await dbAdmin.collection('tickets')
        .where('trackingPin', '==', cleanValue)
        .limit(20)
        .get();
      if (snap.empty) {
        return NextResponse.json({ error: 'PIN tidak valid atau tiket tidak ditemukan' }, { status: 404 });
      }
      const tickets = snap.docs
        .map(d => ({
          id: d.id,
          productName: d.data().productName ?? 'Produk',
          serialNumber: d.data().serialNumber ?? null,
          status: d.data().status ?? '-',
          createdAt: d.data().createdAt?.toMillis?.() ?? 0,
        }))
        .sort((a, b) => a.createdAt - b.createdAt);
      return NextResponse.json({ tickets });
    }

    // ── EMAIL LOOKUP ────────────────────────────────────────────────────────
    if (mode === 'email') {
      const email = cleanValue.toLowerCase();
      const snap = await dbAdmin.collection('tickets')
        .where('userEmail', '==', email)
        .orderBy('createdAt', 'desc')
        .limit(10)
        .get();
      if (snap.empty) {
        return NextResponse.json({ tickets: [] });
      }
      const tickets = snap.docs.map(d => ({
        id: d.id,
        productName: d.data().productName ?? 'Produk',
        serialNumber: d.data().serialNumber ?? null,
        status: d.data().status ?? '-',
      }));
      return NextResponse.json({ tickets });
    }

    // ── CEK DUPLIKAT (sebelum buat tiket baru) ─────────────────────────────
    if (mode === 'check_duplicate') {
      const email = cleanValue.toLowerCase();
      const snap = await dbAdmin.collection('tickets')
        .where('userEmail', '==', email)
        .get();
      const activeTickets = snap.docs
        .filter(d => !['Closed', 'Cancelled'].includes(d.data().status ?? ''))
        .sort((a, b) => (b.data().createdAt?.seconds ?? 0) - (a.data().createdAt?.seconds ?? 0));
      if (activeTickets.length === 0) {
        return NextResponse.json({ found: false });
      }
      const top = activeTickets[0];
      return NextResponse.json({
        found: true,
        ticketId: top.id,
        productName: top.data().productName ?? 'Produk',
        status: top.data().status ?? '-',
      });
    }

    return NextResponse.json({ error: 'mode tidak dikenal' }, { status: 400 });

  } catch (err: any) {
    console.error('[/api/service/lookup]', err?.message);
    return NextResponse.json({ error: 'Terjadi kesalahan server' }, { status: 500 });
  }
}
