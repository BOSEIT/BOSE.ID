import { NextResponse } from 'next/server';
import { dbAdmin } from '@/lib/firebaseAdmin';
import { jakartaMMYY } from '@/lib/serviceInvoiceNumber';

const BRAND_CODE: Record<string, string> = { Bose: 'BS', Breville: 'BV' };

// POST /api/service/reserve-ticket-id
// Reserve N nomor tiket sekaligus, atomik lewat transaction di collection "counters"
// (dokumen per brand+bulan, format ticket_{BS|BV}_{MMYY}) — otomatis reset tiap ganti
// bulan karena key-nya beda. ID hasil: {BS|BV}{MMYY}{urut 3 digit}, cth BS0826001.
// Lewat Admin SDK (bukan client Firestore) biar dipanggil dari halaman customer
// (service/page.tsx, breville/service/page.tsx) tanpa kebentur rules yang ngeblok
// mereka baca/tulis collection lain — sama kayak alasan /api/service/lookup ada.
export async function POST(request: Request) {
  let body: { brand?: string; count?: number };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Body tidak valid' }, { status: 400 });
  }

  const brandCode = BRAND_CODE[body.brand || ''] || 'BS';
  const count = Math.min(Math.max(Number(body.count) || 1, 1), 50);

  // Bulan dihitung di WIB — server Vercel jalan di UTC.
  const mmYY = jakartaMMYY(new Date());
  const counterRef = dbAdmin.collection('counters').doc(`ticket_${brandCode}_${mmYY}`);

  try {
    const startSeq = await dbAdmin.runTransaction(async (transaction) => {
      const snap = await transaction.get(counterRef);
      const current = snap.exists ? (snap.data()?.value as number) || 0 : 0;
      transaction.set(counterRef, { value: current + count }, { merge: true });
      return current;
    });

    const ids = Array.from({ length: count }, (_, i) => {
      const seq = String(startSeq + i + 1).padStart(3, '0');
      return `${brandCode}${mmYY}${seq}`;
    });

    return NextResponse.json({ ids });
  } catch (error) {
    console.error('Gagal reserve ticket ID:', error);
    return NextResponse.json({ error: 'Gagal membuat nomor tiket' }, { status: 500 });
  }
}
