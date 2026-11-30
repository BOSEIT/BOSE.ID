import { NextResponse } from 'next/server';
import { verifyAdminRequest } from '@/lib/firebaseAdmin';
import { tryAutoMergeTicket } from '@/lib/ticketAutoMerge';

/**
 * POST /api/service/auto-merge
 * Dipanggil setelah staf membuat / menerima tiket Walk-In agar bila ternyata customer
 * sudah punya tiket online pra-fisik (Consultation / Awaiting Device) untuk unit yang
 * 100% sama & tidak ambigu, riwayat chat & PIN otomatis digabungkan oleh AI Manager.
 */
export async function POST(request: Request) {
  const staff = await verifyAdminRequest(request);
  if (!staff) {
    return NextResponse.json({ error: 'Tidak diizinkan.' }, { status: 401 });
  }

  const body = await request.json().catch(() => null);
  const ticketIds: string[] = Array.isArray(body?.ticketIds)
    ? body.ticketIds.map((id: unknown) => String(id || '').trim()).filter(Boolean).slice(0, 20)
    : body?.ticketId
    ? [String(body.ticketId).trim()].filter(Boolean)
    : [];

  if (ticketIds.length === 0) {
    return NextResponse.json({ error: 'ticketIds wajib diisi.' }, { status: 400 });
  }

  const mergedResults: Array<{ sourceId: string; targetId: string; reason?: string }> = [];
  for (const id of ticketIds) {
    try {
      const res = await tryAutoMergeTicket(id);
      if (res.merged && res.sourceId && res.targetId) {
        mergedResults.push({ sourceId: res.sourceId, targetId: res.targetId, reason: res.reason });
      }
    } catch (err) {
      console.warn('[auto-merge] gagal cek tiket', id, err);
    }
  }

  return NextResponse.json({
    ok: true,
    mergedCount: mergedResults.length,
    merged: mergedResults,
  });
}
