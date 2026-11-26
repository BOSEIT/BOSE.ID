import { NextResponse } from 'next/server';
import { verifyAdminRequest } from '@/lib/firebaseAdmin';
import {
  DEFAULT_SERVICE_SPREADSHEET_ID,
  getGoogleSheetsStatus,
  readMonthlyPendingFromSheet,
} from '@/lib/googleSheets';

export async function GET(request: Request) {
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
    const { searchParams } = new URL(request.url);
    const monthIdx = Number(searchParams.get('monthIdx'));
    const categoryRaw = String(searchParams.get('category') || '').toUpperCase();
    const spreadsheetId = searchParams.get('spreadsheetId')?.trim() || DEFAULT_SERVICE_SPREADSHEET_ID;

    if (!Number.isInteger(monthIdx) || monthIdx < 0 || monthIdx > 11) {
      return NextResponse.json({ error: 'Parameter monthIdx tidak valid (0..11).' }, { status: 400 });
    }
    if (!['CE', 'PRO', 'BRV'].includes(categoryRaw)) {
      return NextResponse.json({ error: 'Parameter category harus CE, PRO, atau BRV.' }, { status: 400 });
    }

    const items = await readMonthlyPendingFromSheet({
      monthIdx,
      category: categoryRaw as 'CE' | 'PRO' | 'BRV',
      spreadsheetId,
    });
    return NextResponse.json({ ok: true, items });
  } catch (err: unknown) {
    console.error('Failed to read monthly pending rows:', err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Gagal membaca daftar tiket belum selesai.' },
      { status: 500 }
    );
  }
}
