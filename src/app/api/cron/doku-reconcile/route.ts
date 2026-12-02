import { NextResponse } from 'next/server';
import { FieldValue } from 'firebase-admin/firestore';
import { dbAdmin } from '@/lib/firebaseAdmin';
import { checkDokuOrderStatus, type DokuEnv } from '@/lib/doku';
import { isDokuServerEnabled } from '@/lib/dokuConfig';
import { markTicketDokuPaid } from '@/lib/serviceDokuPayment';

const CRON_SECRET = process.env.CRON_SECRET;
const LOOKBACK_MS = 4 * 24 * 3600 * 1000;

/**
 * Jaring pengaman pembayaran DOKU: kalau webhook telat / gagal sampai, sesi PENDING
 * dicek langsung ke DOKU lalu ditandai lunas lewat jalur idempoten yang sama dengan webhook.
 */
export async function GET(request: Request) {
  if (!CRON_SECRET || request.headers.get('authorization') !== `Bearer ${CRON_SECRET}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  if (!isDokuServerEnabled()) return NextResponse.json({ ok: true, skipped: 'DOKU off' });

  const snap = await dbAdmin.collection('doku_transactions').where('status', '==', 'PENDING').get();
  const sinceMs = Date.now() - LOOKBACK_MS;
  const summary = { checked: 0, paid: 0, expired: 0, errors: [] as string[] };

  for (const d of snap.docs) {
    const t = d.data();
    const createdMs = t.createdAt?.toMillis?.() ?? 0;
    if (createdMs && createdMs < sinceMs) continue;
    summary.checked++;
    try {
      const live = await checkDokuOrderStatus(d.id, (t.env as DokuEnv | undefined) || undefined);
      if (live.paid) {
        await markTicketDokuPaid({
          ticketId: String(t.ticketId),
          invoiceNumber: d.id,
          paidAmount: live.amount || Number(t.amount) || 0,
          channel: live.channel,
          acquirer: live.acquirer,
          transactionDate: live.transactionDate,
          rawStatus: live.rawTxStatus,
          source: 'status_check',
          env: live.env,
        });
        summary.paid++;
      } else if (live.status === 'EXPIRED' || live.status === 'FAILED') {
        await d.ref.set({ status: live.status, rawStatus: live.rawTxStatus, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
        const tk = dbAdmin.collection('tickets').doc(String(t.ticketId));
        const ts = await tk.get();
        if (ts.exists && ts.data()?.dokuPayment?.invoiceNumber === d.id && ts.data()?.dokuPayment?.status === 'PENDING') {
          await tk.update({ 'dokuPayment.status': live.status });
        }
        summary.expired++;
      }
    } catch (e) {
      summary.errors.push(`${d.id}: ${e instanceof Error ? e.message : 'error'}`);
    }
  }
  return NextResponse.json({ ok: true, ...summary });
}
