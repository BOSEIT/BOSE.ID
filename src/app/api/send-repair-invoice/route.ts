import { NextResponse } from 'next/server';
import { verifyAdminRequest } from '@/lib/firebaseAdmin';
import { sendRepairInvoice } from '@/lib/repairInvoiceMail';

// Server-side only — data biaya diambil dari Firestore (lib/repairInvoiceMail),
// bukan percaya payload dari client, biar angka invoice nggak bisa dipalsu dari browser.
export async function POST(request: Request) {
  try {
    // Cuma staff — tanpa ini siapa pun bisa nembak endpoint ini buat spam email ke pelanggan.
    const staff = await verifyAdminRequest(request);
    if (!staff) {
      return NextResponse.json({ error: 'Tidak diizinkan.' }, { status: 401 });
    }

    const { ticketId } = await request.json();
    if (!ticketId) {
      return NextResponse.json({ error: 'ticketId wajib diisi.' }, { status: 400 });
    }

    const result = await sendRepairInvoice(ticketId);
    if (!result) {
      return NextResponse.json({ error: 'Tiket tidak ditemukan.' }, { status: 404 });
    }

    return NextResponse.json({ message: 'Invoice diproses.', emailSent: result.emailSent }, { status: 200 });
  } catch (error: any) {
    console.error('❌ [SEND REPAIR INVOICE ERROR]:', error);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}
