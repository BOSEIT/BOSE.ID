import { NextResponse } from 'next/server';
import admin from 'firebase-admin';
import { dbAdmin, verifyAdminRequest } from '@/lib/firebaseAdmin';
import { authorizeTicketRequest } from '@/lib/serviceTicketAuth';
import { checkDokuOrderStatus, type DokuEnv } from '@/lib/doku';
import { isDokuServerEnabled } from '@/lib/dokuConfig';
import { computeServiceBillingState, markTicketDokuPaid } from '@/lib/serviceDokuPayment';

/**
 * POST /api/service/doku/status
 * Mengecek langsung status pembayaran DOKU Order Status API & otomatis memperbarui tiket
 * bila sudah terbayar (penting untuk localhost Sandbox maupun sinkronisasi cepat saat kasir).
 */
export async function POST(request: Request) {
  if (!isDokuServerEnabled()) {
    return NextResponse.json(
      { error: 'Pembayaran DOKU sedang dinonaktifkan sementara.', code: 'DOKU_DISABLED', disabled: true },
      { status: 503 }
    );
  }
  let body: { ticketId?: string; pin?: string; invoiceNumber?: string };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Body tidak valid' }, { status: 400 });
  }

  const ticketId = String(body.ticketId || '').trim();
  if (!ticketId) {
    return NextResponse.json({ error: 'ticketId wajib diisi' }, { status: 400 });
  }

  try {
    const ticketRef = dbAdmin.collection('tickets').doc(ticketId);
    const snap = await ticketRef.get();
    if (!snap.exists) {
      return NextResponse.json({ error: 'Tiket tidak ditemukan' }, { status: 404 });
    }
    const ticket = { id: snap.id, ...snap.data()! } as Record<string, unknown>;

    const [isCustomerOrPin, staffAgent] = await Promise.all([
      authorizeTicketRequest(request, ticket, body.pin),
      verifyAdminRequest(request),
    ]);
    if (!isCustomerOrPin && !staffAgent) {
      return NextResponse.json({ error: 'Tidak diizinkan' }, { status: 401 });
    }

    const billing = computeServiceBillingState(ticket);
    if (billing.isFullyPaid && billing.totalBill > 0) {
      return NextResponse.json({
        ok: true,
        paid: true,
        status: 'PAID',
        paymentConfirmed: true,
        paymentConfirmedAmount: billing.alreadyPaid,
        paymentMethod: String(ticket.paymentMethod || 'DOKU'),
      });
    }

    const dokuPayment = (ticket.dokuPayment || {}) as Record<string, unknown>;
    const invoiceNumber = String(body.invoiceNumber || dokuPayment.invoiceNumber || '').trim();
    if (!invoiceNumber) {
      return NextResponse.json({
        ok: true,
        paid: false,
        status: 'NO_SESSION',
      });
    }

    const txRef = dbAdmin.collection('doku_transactions').doc(invoiceNumber);
    const txSnap = await txRef.get();
    const env = (txSnap.data()?.env || dokuPayment.env || undefined) as DokuEnv | undefined;

    const statusRes = await checkDokuOrderStatus(invoiceNumber, env);
    if (statusRes.paid) {
      const paidRes = await markTicketDokuPaid({
        ticketId,
        invoiceNumber,
        paidAmount: statusRes.amount || billing.outstanding,
        channel: statusRes.channel,
        acquirer: statusRes.acquirer,
        transactionDate: statusRes.transactionDate,
        rawStatus: statusRes.rawTxStatus,
        source: 'status_check',
        env: statusRes.env,
      });
      return NextResponse.json({
        ok: true,
        paid: true,
        status: 'PAID',
        paymentConfirmed: paidRes.outstanding === 0,
        paymentConfirmedAmount: paidRes.paymentConfirmedAmount,
        paymentMethod: paidRes.channelLabel,
        invoiceNumber,
      });
    }

    if ((statusRes.status === 'EXPIRED' || statusRes.status === 'FAILED') && dokuPayment.invoiceNumber === invoiceNumber && dokuPayment.status === 'PENDING') {
      const now = admin.firestore.FieldValue.serverTimestamp();
      await Promise.all([
        ticketRef.update({ 'dokuPayment.status': statusRes.status, updatedAt: now }),
        txRef.set({ status: statusRes.status, rawStatus: statusRes.rawTxStatus, updatedAt: now }, { merge: true }),
      ]);
    }

    return NextResponse.json({
      ok: true,
      paid: false,
      status: statusRes.status,
      rawTxStatus: statusRes.rawTxStatus,
      rawOrderStatus: statusRes.rawOrderStatus,
      invoiceNumber,
    });
  } catch (err: unknown) {
    console.error('[/api/service/doku/status]', err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Gagal mengecek status pembayaran DOKU' },
      { status: 500 }
    );
  }
}
