import { NextResponse } from 'next/server';
import { dbAdmin, verifyAdminRequest, verifyFirebaseToken } from '@/lib/firebaseAdmin';
import { normalizePhone } from '@/lib/phone';

// GET /api/orders/lookup?orderId=xxx&email=yyy
// GET /api/orders/lookup?resi=xxx
// Uses Admin SDK — bypasses Firestore security rules so guests can access their orders
export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const orderId = searchParams.get('orderId');
  const resi = searchParams.get('resi');
  const email = searchParams.get('email');
  const phone = searchParams.get('phone');

  if (!orderId && !resi) {
    return NextResponse.json({ error: 'orderId atau resi harus diisi' }, { status: 400 });
  }

  try {
    let snapshot;
    if (orderId) {
      snapshot = await dbAdmin.collection('orders').where('orderId', '==', orderId).limit(1).get();
    } else {
      snapshot = await dbAdmin.collection('orders').where('trackingNumber', '==', resi).limit(1).get();
    }

    if (snapshot.empty) {
      return NextResponse.json({ error: 'Order tidak ditemukan' }, { status: 404 });
    }

    const orderData = snapshot.docs[0].data();

    // Akses diberikan bila: (a) staf, (b) pemilik pesanan yang sedang login, atau (c) tamu yang
    // menyebut email pemesan. Tanpa salah satunya, jangan bocorkan data pesanan.
    const staff = await verifyAdminRequest(request);
    let allowed = !!staff;
    if (!allowed) {
      const user = await verifyFirebaseToken(request);
      if (user && (orderData.userId === user.uid || (user.email && orderData.customerEmail?.toLowerCase().trim() === user.email.toLowerCase().trim()))) {
        allowed = true;
      }
    }
    if (!allowed) {
      if (!email && !phone) return NextResponse.json({ error: 'Email atau nomor WhatsApp pemesan wajib diisi' }, { status: 403 });
      // Nomor HP dibandingkan setelah dinormalkan (0812..., +62812..., 812... dianggap sama).
      const orderPhone = String(orderData.address?.phone || orderData.customerPhone || orderData.phone || '');
      const phoneOk = !!phone && phone.replace(/\D/g, '').length >= 8 && !!orderPhone && normalizePhone(orderPhone) === normalizePhone(phone);
      const emailOk = !!email && orderData.customerEmail?.toLowerCase().trim() === email.toLowerCase().trim();
      if (!emailOk && !phoneOk) {
        return NextResponse.json({ error: 'Data tidak cocok dengan pesanan' }, { status: 403 });
      }
    }

    return NextResponse.json({ id: snapshot.docs[0].id, ...orderData });
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
