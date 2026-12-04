import { NextResponse } from 'next/server';
import { dbAdmin, verifyAdminRequest, verifyFirebaseToken } from '@/lib/firebaseAdmin';
import { ensureInvoiceNumbers } from '@/lib/serviceInvoiceNumber';

// POST /api/service/invoice-number
// Body: { ticketIds: string[] } (staff, buat export XERO) atau { ticketId, pin? } (halaman invoice).
// Balikin { numbers: { [ticketId]: string | null } } — null = belum/ nggak butuh nomor invoice
// (belum selesai, void, batal tanpa biaya). Lihat lib/serviceInvoiceNumber.ts.
export async function POST(request: Request) {
  let body: { ticketIds?: string[]; ticketId?: string; pin?: string; invoiceDate?: string };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Body tidak valid' }, { status: 400 });
  }

  try {
    const staff = await verifyAdminRequest(request);
    if (staff) {
      const ids = Array.isArray(body.ticketIds) ? body.ticketIds : body.ticketId ? [body.ticketId] : [];
      if (ids.length === 0 || ids.length > 2000) {
        return NextResponse.json({ error: 'ticketIds wajib diisi (maks 2000)' }, { status: 400 });
      }
      // Tanggal pilihan staf: hanya untuk satu tiket, tidak boleh di masa depan.
      let chosenDate: Date | undefined;
      if (body.invoiceDate) {
        chosenDate = new Date(body.invoiceDate);
        if (ids.length !== 1 || Number.isNaN(chosenDate.getTime()) || chosenDate.getTime() > Date.now() + 24 * 60 * 60 * 1000) {
          return NextResponse.json({ error: 'Tanggal invoice tidak valid' }, { status: 400 });
        }
      }
      return NextResponse.json({ numbers: await ensureInvoiceNumbers(ids.map(String), chosenDate) });
    }

    // Non-staff: satu tiket, harus pemilik (login) atau bawa PIN tracking yang bener.
    const ticketId = String(body.ticketId || '');
    if (!ticketId) return NextResponse.json({ error: 'Tidak diizinkan' }, { status: 401 });
    const snap = await dbAdmin.collection('tickets').doc(ticketId).get();
    if (!snap.exists) return NextResponse.json({ error: 'Tiket tidak ditemukan' }, { status: 404 });
    const t = snap.data()!;
    let ok = !!(body.pin && t.trackingPin && body.pin === t.trackingPin);
    if (!ok) {
      const user = await verifyFirebaseToken(request);
      ok = !!(user && t.userId && user.uid === t.userId);
    }
    if (!ok) return NextResponse.json({ error: 'Tidak diizinkan' }, { status: 401 });

    // Pelanggan hanya membaca nomor yang sudah diterbitkan staf, tidak pernah menerbitkan.
    return NextResponse.json({ numbers: { [ticketId]: t.invoiceNumber || null } });
  } catch (error) {
    console.error('Gagal membuat nomor invoice:', error);
    return NextResponse.json({ error: 'Gagal membuat nomor invoice' }, { status: 500 });
  }
}
