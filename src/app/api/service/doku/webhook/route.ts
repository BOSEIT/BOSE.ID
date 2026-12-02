import { NextResponse } from 'next/server';
import admin from 'firebase-admin';
import { dbAdmin } from '@/lib/firebaseAdmin';
import { verifyDokuWebhookSignature } from '@/lib/doku';
import { isDokuServerEnabled } from '@/lib/dokuConfig';
import { markTicketDokuPaid } from '@/lib/serviceDokuPayment';

/**
 * POST /api/service/doku/webhook
 * Webhook HTTP Notification resmi dari DOKU Checkout.
 * Memverifikasi Client-Id + Signature HMAC-SHA256 lalu memperbarui pembayaran tiket
 * secara idempoten (aman dari duplicate delivery & race condition).
 */
export async function POST(request: Request) {
  if (!isDokuServerEnabled()) {
    return NextResponse.json({ error: 'DOKU webhook dinonaktifkan sementara.' }, { status: 503 });
  }
  let rawBody = '';
  try {
    rawBody = await request.text();
  } catch {
    return NextResponse.json({ error: 'Body kosong' }, { status: 400 });
  }

  const clientId = request.headers.get('client-id') || '';
  const requestId = request.headers.get('request-id') || '';
  const requestTimestamp = request.headers.get('request-timestamp') || '';
  const signature = request.headers.get('signature') || '';
  const requestTarget = new URL(request.url).pathname || '/api/service/doku/webhook';

  const sigCheck = verifyDokuWebhookSignature({
    rawBody,
    clientId,
    requestId,
    requestTimestamp,
    requestTarget,
    incomingSignature: signature,
  });

  if (!sigCheck.valid) {
    console.warn('[DOKU WEBHOOK] Signature ditolak:', sigCheck.reason);
    return NextResponse.json({ error: sigCheck.reason || 'Invalid signature' }, { status: 403 });
  }

  let payload: Record<string, unknown> = {};
  try {
    payload = JSON.parse(rawBody) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: 'JSON tidak valid' }, { status: 400 });
  }

  const order = (payload.order || {}) as Record<string, unknown>;
  const tx = (payload.transaction || {}) as Record<string, unknown>;
  const channelObj = (payload.channel || {}) as Record<string, unknown>;
  const acquirerObj = (payload.acquirer || {}) as Record<string, unknown>;

  const invoiceNumber = String(order.invoice_number || '').trim();
  if (!invoiceNumber) {
    return NextResponse.json({ ok: true, ignored: true, reason: 'invoice_number kosong' });
  }

  const rawStatus = String(tx.status || '').trim().toUpperCase();
  const txRef = dbAdmin.collection('doku_transactions').doc(invoiceNumber);
  const txSnap = await txRef.get();
  if (!txSnap.exists) {
    console.warn('[DOKU WEBHOOK] doku_transactions tidak ditemukan untuk', invoiceNumber);
    if (rawStatus === 'SUCCESS' || rawStatus === 'PAID') {
      await dbAdmin.collection('doku_orphans').doc(invoiceNumber).set(
        { invoiceNumber, rawStatus, amount: Number(order.amount) || 0, payload, createdAt: admin.firestore.FieldValue.serverTimestamp() },
        { merge: true }
      ).catch(() => {});
    }
    return NextResponse.json({ ok: true, ignored: true, reason: 'Transaksi tidak ditemukan' });
  }

  const txData = txSnap.data()!;
  const ticketId = String(txData.ticketId || '').trim();
  if (!ticketId) {
    return NextResponse.json({ ok: true, ignored: true, reason: 'ticketId kosong' });
  }

  if (rawStatus === 'SUCCESS' || rawStatus === 'PAID') {
    const result = await markTicketDokuPaid({
      ticketId,
      invoiceNumber,
      paidAmount: Math.round(Number(order.amount) || Number(txData.amount) || 0),
      channel: String(channelObj.id || ''),
      acquirer: String(acquirerObj.id || ''),
      transactionDate: String(tx.date || order.date || new Date().toISOString()),
      rawStatus,
      source: 'webhook',
      env: sigCheck.env || undefined,
    });
    return NextResponse.json(result);
  }

  if (rawStatus === 'EXPIRED' || rawStatus === 'FAILED' || rawStatus === 'CANCELLED') {
    const now = admin.firestore.FieldValue.serverTimestamp();
    if (txData.status === 'PENDING') {
      await txRef.update({ status: rawStatus, rawStatus, updatedAt: now });
      const ticketSnap = await dbAdmin.collection('tickets').doc(ticketId).get();
      if (ticketSnap.exists && ticketSnap.data()?.dokuPayment?.invoiceNumber === invoiceNumber && ticketSnap.data()?.dokuPayment?.status === 'PENDING') {
        await ticketSnap.ref.update({ 'dokuPayment.status': rawStatus, updatedAt: now });
      }
    }
  }

  return NextResponse.json({ ok: true, status: rawStatus });
}
