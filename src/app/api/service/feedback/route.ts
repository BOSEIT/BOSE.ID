import { NextResponse } from 'next/server';
import { FieldValue } from 'firebase-admin/firestore';
import { dbAdmin, verifyAdminRequest, verifyFirebaseToken } from '@/lib/firebaseAdmin';
import { COMPLAINT_MAX_STARS, RATEABLE_STATUSES } from '@/lib/serviceFeedback';

// Masukan pelanggan: bintang (sekali, setelah servis selesai) atau keluhan (kapan saja selama servis).
// Koleksi `service_feedback` tidak punya aturan di firestore.rules: hanya lewat route ini.
export async function POST(request: Request) {
  const body = await request.json().catch(() => null);
  const ticketId = String(body?.ticketId || '');
  const comment = String(body?.comment || '').trim().slice(0, 1000);
  const rating = body?.rating === undefined ? null : Number(body.rating);
  if (!ticketId || ticketId.includes('/') || (rating !== null && !(Number.isInteger(rating) && rating >= 1 && rating <= 5)) || (rating === null && comment.length < 5)) {
    return NextResponse.json({ error: 'Isi bintang atau tulis keluhannya.' }, { status: 400 });
  }
  const ticketRef = dbAdmin.collection('tickets').doc(ticketId);
  const t = (await ticketRef.get()).data();
  if (!t) return NextResponse.json({ error: 'Tiket tidak ditemukan.' }, { status: 404 });
  let ok = !!(body.pin && t.trackingPin && body.pin === t.trackingPin);
  if (!ok) {
    const user = await verifyFirebaseToken(request);
    ok = !!(user && t.userId && user.uid === t.userId);
  }
  if (!ok) return NextResponse.json({ error: 'Tidak diizinkan.' }, { status: 401 });
  if (rating !== null && !RATEABLE_STATUSES.includes(t.status)) return NextResponse.json({ error: 'Penilaian dibuka setelah servis selesai.' }, { status: 400 });

  const ref = dbAdmin.collection('service_feedback').doc(rating !== null ? `${ticketId}_rating` : `${ticketId}_keluhan_${Date.now()}`);
  const isComplaint = rating === null || rating <= COMPLAINT_MAX_STARS;
  if (rating === null) {
    const mine = await dbAdmin.collection('service_feedback').where('ticketId', '==', ticketId).get();
    if (mine.size >= 5) return NextResponse.json({ error: 'Keluhan Anda sudah kami terima. Silakan lanjutkan lewat chat.' }, { status: 429 });
  }
  try {
    await ref.create({
      ticketId, rating, comment, isComplaint,
      state: isComplaint ? 'baru' : 'info',
      customerName: t.userName || t.guestName || 'Pelanggan',
      productName: t.productName || '', store: t.location || t.originStore || '', technician: t.agentName || '',
      createdAt: FieldValue.serverTimestamp(),
    });
  } catch {
    return NextResponse.json({ error: 'Penilaian untuk tiket ini sudah dikirim.' }, { status: 409 });
  }
  await ticketRef.update({
    ...(rating !== null ? { customerRating: rating } : {}),
    ...(isComplaint ? { unreadAdmin: true, waitingReply: true, lastMessageSender: 'customer', lastMessage: `Keluhan pelanggan: ${comment || `${rating} bintang`}`.slice(0, 140), updatedAt: FieldValue.serverTimestamp() } : {}),
  });
  return NextResponse.json({ ok: true });
}

// SPV/Superadmin menandai komplain: valid (dihitung KPI) atau ditolak (mis. keberatan harga).
export async function PATCH(request: Request) {
  const staff = await verifyAdminRequest(request);
  if (staff?.role !== 'SUPERADMIN') return NextResponse.json({ error: 'Hanya Superadmin.' }, { status: 403 });
  const { id, state } = await request.json().catch(() => ({}));
  if (!id || String(id).includes('/') || !['valid', 'ditolak'].includes(state)) return NextResponse.json({ error: 'Data tidak valid.' }, { status: 400 });
  await dbAdmin.collection('service_feedback').doc(String(id)).update({ state, reviewedBy: staff.uid, reviewedAt: FieldValue.serverTimestamp() });
  return NextResponse.json({ ok: true });
}
