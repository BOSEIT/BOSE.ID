import { NextResponse } from 'next/server';
import { dbAdmin, verifyFirebaseToken } from '@/lib/firebaseAdmin';
import { FieldValue } from 'firebase-admin/firestore';

// POST /api/link-guest-orders
// Dipanggil dari CloudSync saat user login pertama kali.
// Scan semua order guest (userId == null) yang emailnya cocok,
// lalu retroaktif daftarkan ke customer_units dan update userId di order.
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
    // Query dengan Admin SDK → bypass Firestore rules
    const snap = await dbAdmin
      .collection('orders')
      .where('customerEmail', '==', email)
      .where('userId', '==', null)
      .get();

    if (snap.empty) {
      return NextResponse.json({ linked: 0 });
    }

    let linked = 0;
    const oneYearFromNow = new Date();
    oneYearFromNow.setFullYear(oneYearFromNow.getFullYear() + 1);

    for (const orderDoc of snap.docs) {
      const order = orderDoc.data();
      if (!['PAID', 'SHIPPED', 'COMPLETED'].includes(order.status)) continue;

      const items: any[] = order.items || [];

      for (const item of items) {
        const sns: string[] = item.serialNumbers || (item.serialNumber ? [item.serialNumber] : []);
        const qty: number = item.quantity || 1;

        for (let i = 0; i < qty; i++) {
          const sn = sns[i] || `NO-SN-${order.orderId?.slice(-6)}-${i + 1}`;

          const dupSnap = await dbAdmin
            .collection('customer_units')
            .where('userId', '==', uid)
            .where('orderId', '==', order.orderId)
            .where('sn', '==', sn)
            .get();

          if (dupSnap.empty) {
            await dbAdmin.collection('customer_units').add({
              userId: uid,
              productName: item.name,
              sn,
              orderId: order.orderId,
              warrantyExpiry: oneYearFromNow.toISOString(),
              createdAt: FieldValue.serverTimestamp(),
            });
          }
        }
      }

      // Tandai order sudah di-link ke akun ini
      await orderDoc.ref.update({ userId: uid });
      linked++;
    }

    // Tandai user sudah di-proses agar tidak jalan lagi
    await dbAdmin
      .collection('users')
      .doc(uid)
      .set({ guestOrdersLinked: true }, { merge: true });

    return NextResponse.json({ linked });
  } catch (e: any) {
    console.error('link-guest-orders error:', e);
    return NextResponse.json({ error: e.message }, { status: 500 });
  }
}
