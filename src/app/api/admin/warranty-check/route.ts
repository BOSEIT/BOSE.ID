import { NextResponse } from 'next/server';
import { verifyAdminRequest } from '@/lib/firebaseAdmin';
import { findSales, originalSerial, syncChanges, syncStatus } from '@/lib/serialIndex';
import { evaluateWarranty, normalizeSerial } from '@/lib/warrantyEval';
import { warrantyProducts } from '@/lib/warrantyTerms';

/**
 * Khusus staf. POST { serial } → status garansi dari data penjualan Accurate.
 * POST { action: "refresh" } → ambil dokumen Accurate yang baru berubah.
 */
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export async function POST(request: Request) {
  if (!(await verifyAdminRequest(request))) return NextResponse.json({ ok: false, error: 'Akses ditolak.' }, { status: 401 });
  const body = await request.json().catch(() => ({}));
  try {
    if (body?.action === 'refresh') return NextResponse.json({ ok: true, ...(await syncChanges()) });

    const serial = typeof body?.serial === 'string' ? normalizeSerial(body.serial) : '';
    if (!/^[A-Z0-9-]{6,40}$/.test(serial)) return NextResponse.json({ ok: false, error: 'Nomor seri belum valid.' }, { status: 400 });

    const { lastSyncAt } = await syncStatus();
    if (!lastSyncAt) return NextResponse.json({ ok: false, error: 'Data penjualan Accurate belum ditarik.' }, { status: 503 });

    const original = await originalSerial(serial);
    let records = original ? await findSales(original) : [];
    const viaReplacement = records.length ? original! : undefined;
    if (!records.length) records = await findSales(serial);

    const today = new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 10);
    return NextResponse.json({ ok: true, serial, lastSyncAt, ...evaluateWarranty(records, today, viaReplacement, await warrantyProducts()) });
  } catch (e) {
    return NextResponse.json({ ok: false, error: e instanceof Error ? e.message : String(e) }, { status: 500 });
  }
}
