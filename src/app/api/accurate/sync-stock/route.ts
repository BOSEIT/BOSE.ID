import { NextResponse } from 'next/server';
import { dbAdmin, verifyAdminRequest } from '@/lib/firebaseAdmin';
import { runStockSyncIfStale, runStockSyncSafe, setVariantCode } from '@/lib/accurateStockSync';
import { accurateItems } from '@/lib/accurateLink';
import { postPendingOrders } from '@/lib/accurateSales';

/**
 * Sinkron stok web ← Accurate SIM.
 * GET  (cron harian, Bearer CRON_SECRET)  → sinkron penuh + kirim faktur order yang tertinggal.
 * POST { action: "stale", maxAge? }       → siapa pun; jalan hanya kalau data sudah basi (default 20 mnt, min 2 mnt; dibatasi kunci).
 * POST { action: "sync" }                 → admin; sinkron sekarang.
 * POST { action: "link", productId, color, code } → admin; pasangkan varian ke kode Accurate lalu sinkron.
 * POST { action: "status" } / { action: "items" } → admin; hasil sinkron terakhir / daftar barang Accurate.
 */
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

async function enabled() {
  const snap = await dbAdmin.collection('settings').doc('global_config').get();
  return Boolean(snap.data()?.accurateEnabled);
}

const fail = (e: unknown, status = 500) => NextResponse.json({ ok: false, error: e instanceof Error ? e.message : String(e) }, { status });

export async function GET(request: Request) {
  if (!process.env.CRON_SECRET || request.headers.get('authorization') !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ ok: false, error: 'Unauthorized' }, { status: 401 });
  }
  if (!(await enabled())) return NextResponse.json({ ok: true, skipped: 'Accurate nonaktif' });
  try {
    const result = await runStockSyncSafe();
    return NextResponse.json({ ok: true, result, invoices: await postPendingOrders(20) });
  } catch (e) {
    return fail(e);
  }
}

export async function POST(request: Request) {
  const body = await request.json().catch(() => ({}));
  const action = body?.action;
  try {
    if (action === 'stale') {
      if (!(await enabled())) return NextResponse.json({ ok: true, ran: false });
      const r = await runStockSyncIfStale(typeof body.maxAge === 'number' ? body.maxAge : undefined);
      // Order selesai yang fakturnya belum terkirim ikut disapu tiap kali sinkron jalan.
      if (r.ran) await postPendingOrders().catch(() => null);
      return NextResponse.json({ ok: true, ran: r.ran });
    }

    const admin = await verifyAdminRequest(request);
    if (!admin || !['SUPERADMIN', 'ADMIN'].includes(admin.role)) return NextResponse.json({ ok: false, error: 'Unauthorized' }, { status: 401 });
    if (action === 'status') {
      const snap = await dbAdmin.collection('settings').doc('accurate_stock').get();
      return NextResponse.json({ ok: true, state: snap.data() ?? null });
    }
    if (action === 'items') return NextResponse.json({ ok: true, items: await accurateItems() });
    if (!(await enabled())) return NextResponse.json({ ok: false, error: 'Aktifkan Accurate dulu di dashboard.' }, { status: 400 });

    if (action === 'link') {
      if (typeof body.productId !== 'string' || typeof body.color !== 'string') return fail('Data varian tidak lengkap.', 400);
      await setVariantCode(body.productId, body.color, typeof body.code === 'string' && body.code.trim() ? body.code.trim() : null);
    } else if (action !== 'sync') {
      return fail('Aksi tidak dikenal.', 400);
    }
    return NextResponse.json({ ok: true, result: await runStockSyncSafe() });
  } catch (e) {
    return fail(e);
  }
}
