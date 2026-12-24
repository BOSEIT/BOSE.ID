import { tooManyRequests } from '@/lib/rateLimit';
import { NextResponse } from 'next/server';
import { reserveTicketIdsAdmin } from '@/lib/ticketIdServer';

// POST /api/service/reserve-ticket-id
// Reserve N nomor tiket sekaligus via Admin SDK (dipanggil dari form customer).
export async function POST(request: Request) {
  if (tooManyRequests(request, 'ticket-id', 20)) {
    return NextResponse.json({ error: 'Terlalu banyak percobaan. Coba lagi beberapa menit.' }, { status: 429 });
  }
  let body: { brand?: string; count?: number };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Body tidak valid' }, { status: 400 });
  }

  try {
    const ids = await reserveTicketIdsAdmin(body.brand, body.count);
    return NextResponse.json({ ids });
  } catch (error) {
    console.error('Gagal reserve ticket ID:', error);
    return NextResponse.json({ error: 'Gagal membuat nomor tiket' }, { status: 500 });
  }
}
