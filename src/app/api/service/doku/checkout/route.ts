import { NextResponse } from 'next/server';
import admin from 'firebase-admin';
import { dbAdmin, verifyAdminRequest } from '@/lib/firebaseAdmin';
import { authorizeTicketRequest } from '@/lib/serviceTicketAuth';
import { checkDokuOrderStatus, createDokuCheckoutSession, type DokuEnv } from '@/lib/doku';
import { isDokuServerEnabled } from '@/lib/dokuConfig';
import {
  buildServiceDokuLineItems,
  computeServiceBillingState,
  markTicketDokuPaid,
} from '@/lib/serviceDokuPayment';

const PAYMENT_DUE_MINUTES = 1440; // 24 jam

function resolveOrigin(request: Request): string {
  const originHeader = request.headers.get('origin') || '';
  if (originHeader.startsWith('http://') || originHeader.startsWith('https://')) {
    return originHeader.replace(/\/+$/, '');
  }
  const host = request.headers.get('x-forwarded-host') || request.headers.get('host') || '';
  if (host) {
    const proto = request.headers.get('x-forwarded-proto') || (host.includes('localhost') ? 'http' : 'https');
    return `${proto}://${host}`.replace(/\/+$/, '');
  }
  return (process.env.NEXT_PUBLIC_SITE_URL || 'http://localhost:3000').replace(/\/+$/, '');
}

/**
 * POST /api/service/doku/checkout
 * Membuat atau me-reuse sesi pembayaran DOKU Checkout untuk tiket servis.
 * Server selalu menghitung nominal tagihan secara otoritatif & mengecek status
 * pembayaran sebelumnya di DOKU sebelum menerbitkan link baru agar tidak double pay.
 */
export async function POST(request: Request) {
  if (!isDokuServerEnabled()) {
    return NextResponse.json(
      { error: 'Pembayaran DOKU sedang dinonaktifkan sementara menunggu aktivasi.', code: 'DOKU_DISABLED' },
      { status: 503 }
    );
  }
  let body: {
    ticketId?: string;
    pin?: string;
    forceNew?: boolean;
    mode?: 'customer' | 'store_pos';
  };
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
    if (billing.totalBill <= 0 || billing.outstanding <= 0) {
      return NextResponse.json(
        { error: 'Tagihan tiket ini sudah lunas atau gratis.', code: 'ALREADY_PAID', alreadyPaid: true },
        { status: 409 }
      );
    }

    // Cek sesi DOKU pending yang sudah ada di tiket sebelum buat link baru
    const existingDoku = (ticket.dokuPayment || null) as Record<string, unknown> | null;
    if (existingDoku?.invoiceNumber && existingDoku?.status === 'PENDING') {
      const prevInv = String(existingDoku.invoiceNumber);
      const prevEnv = (existingDoku.env as DokuEnv | undefined) || undefined;
      try {
        const liveStatus = await checkDokuOrderStatus(prevInv, prevEnv);
        if (liveStatus.paid) {
          const paidRes = await markTicketDokuPaid({
            ticketId,
            invoiceNumber: prevInv,
            paidAmount: liveStatus.amount || billing.outstanding,
            channel: liveStatus.channel,
            acquirer: liveStatus.acquirer,
            transactionDate: liveStatus.transactionDate,
            rawStatus: liveStatus.rawTxStatus,
            source: 'checkout_precheck',
            env: liveStatus.env,
          });
          return NextResponse.json(
            {
              error: 'Pembayaran sebelumnya di DOKU sudah berhasil & lunas!',
              code: 'ALREADY_PAID',
              alreadyPaid: true,
              ...paidRes,
            },
            { status: 409 }
          );
        }

        const prevExpiresMs = existingDoku.expiresAt ? new Date(String(existingDoku.expiresAt)).getTime() : 0;
        const stillFresh = prevExpiresMs > Date.now() + 3 * 60_000;
        const sameAmount = Number(existingDoku.amount) === billing.outstanding;

        if (liveStatus.status === 'PENDING' && sameAmount && stillFresh && !body.forceNew && existingDoku.url) {
          return NextResponse.json({
            ok: true,
            reused: true,
            env: liveStatus.env,
            invoiceNumber: prevInv,
            paymentUrl: String(existingDoku.url),
            amount: billing.outstanding,
            expiresAt: String(existingDoku.expiresAt),
          });
        }

        if (liveStatus.status === 'EXPIRED' || liveStatus.status === 'FAILED') {
          await Promise.all([
            ticketRef.update({ 'dokuPayment.status': liveStatus.status }),
            dbAdmin.collection('doku_transactions').doc(prevInv).set(
              { status: liveStatus.status, rawStatus: liveStatus.rawTxStatus, updatedAt: admin.firestore.FieldValue.serverTimestamp() },
              { merge: true }
            ),
          ]);
        }
      } catch (precheckErr) {
        console.warn('[doku/checkout] Gagal pre-check status sesi lama:', precheckErr);
      }
    }

    const cleanId = ticketId.replace(/[^a-zA-Z0-9]/g, '').slice(0, 14).toUpperCase() || 'TKT';
    const suffix = Date.now().toString(36).toUpperCase();
    const invoiceNumber = `SRV-${cleanId}-${suffix}`;

    const origin = resolveOrigin(request);
    const isBreville = String(ticket.brand || '').toLowerCase() === 'breville';
    const baseRoomPath = isBreville ? `/breville/service/${ticketId}` : `/service/${ticketId}`;
    const pinVal = String(ticket.trackingPin || body.pin || '').trim();
    const qsBase = pinVal ? `pin=${encodeURIComponent(pinVal)}&doku=return` : 'doku=return';
    const callbackUrl = `${origin}${baseRoomPath}?${qsBase}&inv=${encodeURIComponent(invoiceNumber)}`;
    const callbackUrlCancel = `${origin}${baseRoomPath}?${pinVal ? `pin=${encodeURIComponent(pinVal)}&` : ''}doku=cancel`;
    const notificationUrl = origin.startsWith('https://') && !origin.includes('localhost')
      ? `${origin}/api/service/doku/webhook`
      : undefined;

    const lineItems = buildServiceDokuLineItems(ticket, ticketId, billing.outstanding, billing.totalBill);

    const session = await createDokuCheckoutSession({
      amount: billing.outstanding,
      invoiceNumber,
      lineItems,
      customer: {
        id: String(ticket.userId || ticketId),
        name: String(ticket.userName || ticket.guestName || 'Pelanggan'),
        email: ticket.userEmail ? String(ticket.userEmail) : undefined,
        phone: ticket.phone ? String(ticket.phone) : undefined,
      },
      callbackUrl,
      callbackUrlCancel,
      callbackUrlResult: callbackUrl,
      notificationUrl,
      paymentDueMinutes: PAYMENT_DUE_MINUTES,
    });

    const expiresAtIso = new Date(Date.now() + PAYMENT_DUE_MINUTES * 60_000).toISOString();
    const now = admin.firestore.FieldValue.serverTimestamp();
    const purpose = billing.isCancelled ? 'CANCEL_FEE' : 'REPAIR';

    const txRecord = {
      ticketId,
      invoiceNumber,
      amount: billing.outstanding,
      totalBill: billing.totalBill,
      env: session.env,
      purpose,
      mode: body.mode || (staffAgent && !isCustomerOrPin ? 'store_pos' : 'customer'),
      initiatedBy: staffAgent ? staffAgent.uid : 'customer',
      status: 'PENDING',
      url: session.paymentUrl,
      requestId: session.requestId,
      expiresAt: expiresAtIso,
      createdAt: now,
      updatedAt: now,
    };

    const batch = dbAdmin.batch();
    batch.set(dbAdmin.collection('doku_transactions').doc(invoiceNumber), txRecord);
    batch.update(ticketRef, {
      dokuPayment: {
        invoiceNumber,
        url: session.paymentUrl,
        amount: billing.outstanding,
        env: session.env,
        purpose,
        status: 'PENDING',
        expiresAt: expiresAtIso,
        createdAt: new Date().toISOString(),
      },
      ...(ticket.paymentConfirmed ? {} : { paymentStatus: 'PENDING_DOKU' }),
      updatedAt: now,
    });
    batch.set(ticketRef.collection('logs').doc(), {
      text: `Sesi pembayaran DOKU (${session.env}) dibuat: ${invoiceNumber} sebesar Rp ${billing.outstanding.toLocaleString('id-ID')}.`,
      createdAt: now,
    });
    await batch.commit();

    return NextResponse.json({
      ok: true,
      reused: false,
      env: session.env,
      invoiceNumber,
      paymentUrl: session.paymentUrl,
      amount: billing.outstanding,
      expiresAt: expiresAtIso,
    });
  } catch (err: unknown) {
    console.error('[/api/service/doku/checkout]', err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Gagal membuat pembayaran DOKU' },
      { status: 500 }
    );
  }
}
