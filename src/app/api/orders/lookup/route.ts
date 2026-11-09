import { NextResponse } from 'next/server';
import { dbAdmin } from '@/lib/firebaseAdmin';

// GET /api/orders/lookup?orderId=xxx&email=yyy
// GET /api/orders/lookup?resi=xxx
// Uses Admin SDK — bypasses Firestore security rules so guests can access their orders
export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const orderId = searchParams.get('orderId');
  const resi = searchParams.get('resi');
  const email = searchParams.get('email');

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

    // Verifikasi email jika dikirim (wajib untuk track order guest)
    if (email && orderData.customerEmail?.toLowerCase().trim() !== email.toLowerCase().trim()) {
      return NextResponse.json({ error: 'Email tidak cocok dengan data pesanan' }, { status: 403 });
    }

    return NextResponse.json({ id: snapshot.docs[0].id, ...orderData });
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
