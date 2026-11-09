import { NextResponse } from 'next/server';
import { dbAdmin } from '@/lib/firebaseAdmin';

export async function POST(request: Request) {
  try {
    const { orderId } = await request.json();
    if (!orderId) return NextResponse.json({ error: 'orderId required' }, { status: 400 });

    const serverKey = process.env.MIDTRANS_SERVER_KEY;
    if (!serverKey) return NextResponse.json({ error: 'Server key missing' }, { status: 500 });

    const isSandbox = serverKey.startsWith('SB-');
    const statusUrl = isSandbox
      ? `https://api.sandbox.midtrans.com/v2/${orderId}/status`
      : `https://api.midtrans.com/v2/${orderId}/status`;

    const authString = Buffer.from(serverKey + ':').toString('base64');
    const res = await fetch(statusUrl, {
      headers: { Authorization: `Basic ${authString}`, Accept: 'application/json' },
    });

    const data = await res.json();
    const txStatus = data.transaction_status;
    const fraudStatus = data.fraud_status;
    const isPaid = (txStatus === 'settlement' || txStatus === 'capture') && fraudStatus !== 'deny';

    if (isPaid) {
      const snapshot = await dbAdmin.collection('orders').where('orderId', '==', orderId).get();
      if (!snapshot.empty) {
        const orderDoc = snapshot.docs[0];
        if (orderDoc.data().status === 'PENDING') {
          await orderDoc.ref.update({ status: 'PAID', paidAt: new Date().toISOString() });
        }
      }
    }

    return NextResponse.json({ isPaid, transactionStatus: txStatus });
  } catch {
    return NextResponse.json({ error: 'Verification failed' }, { status: 500 });
  }
}
