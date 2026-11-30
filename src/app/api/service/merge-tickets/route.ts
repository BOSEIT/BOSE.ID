import { NextResponse } from 'next/server';
import { dbAdmin, verifyAdminRequest } from '@/lib/firebaseAdmin';
import { canMergeTickets } from '@/lib/ticketMerge';
import { executeTicketMerge, MergeRefused } from '@/lib/ticketAutoMerge';

export async function POST(request: Request) {
  const staff = await verifyAdminRequest(request);
  if (!staff) return NextResponse.json({ error: 'Akses ditolak.' }, { status: 401 });

  const staffSnap = await dbAdmin.collection('users').doc(staff.uid).get();
  const staffData = staffSnap.data();
  if (!canMergeTickets({ role: staff.role, permissions: staffData?.permissions })) {
    return NextResponse.json({ error: 'Hanya modul Front Desk & CS yang boleh menggabungkan tiket.' }, { status: 403 });
  }

  const body = await request.json().catch(() => null);
  const sourceId = String(body?.sourceId || '').trim();
  const targetId = String(body?.targetId || '').trim();
  if (!sourceId || !targetId) return NextResponse.json({ error: 'Tiket wajib diisi.' }, { status: 400 });

  const byName = staffData?.fullName || staffData?.firstName || staffData?.email || 'Staf';

  try {
    const result = await executeTicketMerge({ sourceId, targetId, byName, isAiAuto: false });
    return NextResponse.json({ ok: true, targetId: result.targetId, pin: result.pin });
  } catch (err: unknown) {
    if (err instanceof MergeRefused) return NextResponse.json({ error: err.message }, { status: 409 });
    console.error('[/api/service/merge-tickets]', err instanceof Error ? err.message : err);
    return NextResponse.json({ error: 'Gagal menggabungkan tiket.' }, { status: 500 });
  }
}
