import { NextResponse } from 'next/server';
import { verifyAdminRequest } from '@/lib/firebaseAdmin';
import {
  getGoogleSheetsStatus,
  syncBrevilleHistoryToBoseSheet,
} from '@/lib/googleSheets';

export async function POST(request: Request) {
  const staff = await verifyAdminRequest(request);
  if (!staff) {
    return NextResponse.json({ error: 'Tidak diizinkan.' }, { status: 401 });
  }
  if (!['SUPERADMIN', 'AFTER_SALES', 'ADMIN'].includes(staff.role)) {
    return NextResponse.json({ error: 'Akses ditolak.' }, { status: 403 });
  }

  const status = getGoogleSheetsStatus();
  if (!status.configured) {
    return NextResponse.json({ error: 'Google Service Account belum dikonfigurasi.' }, { status: 503 });
  }

  try {
    const body = await request.json().catch(() => ({}));
    const result = await syncBrevilleHistoryToBoseSheet({
      spreadsheetId: typeof body.spreadsheetId === 'string' ? body.spreadsheetId : undefined,
      brevilleSpreadsheetId: typeof body.brevilleSpreadsheetId === 'string' ? body.brevilleSpreadsheetId : undefined,
    });
    return NextResponse.json({ ok: true, ...result });
  } catch (err: unknown) {
    console.error('Breville history GSheet sync failed:', err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Gagal sinkronisasi riwayat Breville ke Google Sheet.' },
      { status: 500 }
    );
  }
}
