import { NextResponse } from 'next/server';
import { POST as handleNotification } from '../webhook/midtrans/route';

// Cadangan bila notifikasi Midtrans terlambat: ambil status asli dari Midtrans lalu jalankan proses
// yang sama persis dengan webhook (cek tanda tangan, nominal, stok, poin, email).
export async function POST(request: Request) {
  try {
    const { orderId } = await request.json();
    if (!orderId || !/^[A-Za-z0-9-]{4,60}$/.test(orderId)) {
      return NextResponse.json({ error: 'orderId required' }, { status: 400 });
    }
    const serverKey = process.env.MIDTRANS_SERVER_KEY;
    if (!serverKey) return NextResponse.json({ error: 'Server key missing' }, { status: 500 });

    const base = serverKey.startsWith('SB-') ? 'https://api.sandbox.midtrans.com' : 'https://api.midtrans.com';
    const res = await fetch(`${base}/v2/${orderId}/status`, {
      headers: { Authorization: `Basic ${Buffer.from(serverKey + ':').toString('base64')}`, Accept: 'application/json' },
    });
    const data = await res.json();
    const txStatus = data.transaction_status;
    const isPaid = (txStatus === 'settlement' || txStatus === 'capture') && !['deny', 'challenge'].includes(data.fraud_status);

    if (isPaid && data.signature_key) {
      await handleNotification(new Request(request.url, { method: 'POST', body: JSON.stringify(data) }));
    }

    return NextResponse.json({ isPaid, transactionStatus: txStatus });
  } catch {
    return NextResponse.json({ error: 'Verification failed' }, { status: 500 });
  }
}
