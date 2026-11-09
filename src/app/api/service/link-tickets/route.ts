import { NextResponse } from 'next/server';
import admin from 'firebase-admin';
import { dbAdmin, verifyAdminRequest } from '@/lib/firebaseAdmin';
import { customerMessageCount } from '@/lib/ticketChatCount';
import { canMergeTickets, linkBlockers } from '@/lib/ticketMerge';

// Customer yang sama bawa unit berbeda tapi telanjur beda PIN: tiketnya tetap terpisah,
// cuma disatukan di bawah 1 PIN. PIN yang kalah tetap berlaku lewat mergedPins.
export async function POST(request: Request) {
  const staff = await verifyAdminRequest(request);
  if (!staff) return NextResponse.json({ error: 'Akses ditolak.' }, { status: 401 });

  const staffData = (await dbAdmin.collection('users').doc(staff.uid).get()).data();
  if (!canMergeTickets({ role: staff.role, permissions: staffData?.permissions })) {
    return NextResponse.json({ error: 'Hanya modul Front Desk & CS yang boleh menyatukan PIN.' }, { status: 403 });
  }

  const body = await request.json().catch(() => null);
  const firstId = String(body?.firstId || '').trim();
  const secondId = String(body?.secondId || '').trim();
  if (!firstId || !secondId) return NextResponse.json({ error: 'Tiket wajib diisi.' }, { status: 400 });

  try {
    const [firstSnap, secondSnap] = await dbAdmin.getAll(dbAdmin.collection('tickets').doc(firstId), dbAdmin.collection('tickets').doc(secondId));
    if (!firstSnap.exists || !secondSnap.exists) return NextResponse.json({ error: 'Tiket tidak ditemukan.' }, { status: 404 });
    const first: any = { id: firstSnap.id, ...firstSnap.data() };
    const second: any = { id: secondSnap.id, ...secondSnap.data() };
    const blockers = linkBlockers(first, second);
    if (blockers.length > 0) return NextResponse.json({ error: blockers.join(' ') }, { status: 409 });

    // Satu PIN bisa dipakai beberapa tiket, jadi seluruh kelompoknya ikut dihitung & dipindah.
    const groupOf = async (pin: string) => (await dbAdmin.collection('tickets').where('trackingPin', '==', pin).limit(50).get()).docs.filter(d => !d.data().mergedIntoTicketId);
    const [firstGroup, secondGroup] = await Promise.all([groupOf(first.trackingPin), groupOf(second.trackingPin)]);
    const chatsIn = async (group: FirebaseFirestore.QueryDocumentSnapshot[]) => (await Promise.all(group.map(d => customerMessageCount(d.ref)))).reduce((sum, n) => sum + n, 0);
    const [firstChats, secondChats] = await Promise.all([chatsIn(firstGroup), chatsIn(secondGroup)]);

    const keepFirst = firstChats >= secondChats;
    const keepPin = keepFirst ? first.trackingPin : second.trackingPin;
    const movedPin = keepFirst ? second.trackingPin : first.trackingPin;
    const moved = keepFirst ? secondGroup : firstGroup;
    const byName = staffData?.fullName || staffData?.firstName || staffData?.email || 'Staf';

    const { FieldValue } = admin.firestore;
    const batch = dbAdmin.batch();
    moved.forEach(d => {
      batch.update(d.ref, { trackingPin: keepPin, mergedPins: FieldValue.arrayUnion(movedPin), updatedAt: FieldValue.serverTimestamp() });
      batch.set(d.ref.collection('logs').doc(), { text: `PIN disatukan dengan tiket ${keepFirst ? first.id : second.id} oleh ${byName}.`, createdAt: FieldValue.serverTimestamp() });
    });
    await batch.commit();
    return NextResponse.json({ ok: true, pin: keepPin, moved: moved.length });
  } catch (err: any) {
    console.error('[/api/service/link-tickets]', err?.message || err);
    return NextResponse.json({ error: 'Gagal menyatukan PIN.' }, { status: 500 });
  }
}
