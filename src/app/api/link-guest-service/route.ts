import { NextResponse } from 'next/server';
import { dbAdmin, verifyFirebaseToken } from '@/lib/firebaseAdmin';

// POST /api/link-guest-service
// Dipanggil dari CloudSync saat user login pertama kali.
// Beda dari link-guest-orders: tiket servis guest nggak pakai userId: null,
// tapi UID anonymous asli (dari signInAnonymously di /service & /breville/service).
// Jadi di sini cocokin lewat email, terus pindahin kepemilikan (userId) tiket +
// customer_units dari UID anonymous lama ke akun yang baru login/daftar.
export async function POST(request: Request) {
  const tokenUser = await verifyFirebaseToken(request);
  if (!tokenUser) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const { uid, email } = tokenUser;
  if (!email) {
    return NextResponse.json({ linked: 0 });
  }

  try {
    const snap = await dbAdmin
      .collection('tickets')
      .where('userEmail', '==', email.toLowerCase())
      .get();

    if (snap.empty) {
      await dbAdmin.collection('users').doc(uid).set({ guestServiceLinked: true }, { merge: true });
      return NextResponse.json({ linked: 0 });
    }

    let linked = 0;
    const oldUserIds = new Set<string>();

    for (const ticketDoc of snap.docs) {
      const oldUserId = ticketDoc.data().userId;
      if (!oldUserId || oldUserId === uid) continue; // udah punya akun ini / nggak ada pemilik
      oldUserIds.add(oldUserId);
      await ticketDoc.ref.update({ userId: uid });
      linked++;
    }

    // Pindahin juga "My Devices" (customer_units) yang kesimpen di bawah UID anonymous lama.
    for (const oldUserId of oldUserIds) {
      const unitsSnap = await dbAdmin
        .collection('customer_units')
        .where('userId', '==', oldUserId)
        .get();
      for (const unitDoc of unitsSnap.docs) {
        await unitDoc.ref.update({ userId: uid });
      }
    }

    await dbAdmin.collection('users').doc(uid).set({ guestServiceLinked: true }, { merge: true });

    return NextResponse.json({ linked });
  } catch (e: any) {
    console.error('link-guest-service error:', e);
    return NextResponse.json({ error: e.message }, { status: 500 });
  }
}
