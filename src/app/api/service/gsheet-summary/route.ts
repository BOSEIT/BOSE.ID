import { NextResponse } from 'next/server';
import { dbAdmin, verifyAdminRequest } from '@/lib/firebaseAdmin';
import {
  DEFAULT_SERVICE_SPREADSHEET_ID,
  getGoogleSheetsStatus,
  readSummaryServiceSheet,
} from '@/lib/googleSheets';

export async function GET(request: Request) {
  const staff = await verifyAdminRequest(request);
  if (!staff) {
    return NextResponse.json({ error: 'Tidak diizinkan.' }, { status: 401 });
  }
  if (!['SUPERADMIN', 'AFTER_SALES', 'ADMIN'].includes(staff.role)
    && !(await dbAdmin.collection('users').doc(staff.uid).get()).data()?.permissions?.summaryService) {
    return NextResponse.json({ error: 'Hanya Front Desk / Admin / Superadmin yang dapat melihat Summary Service.' }, { status: 403 });
  }

  const status = getGoogleSheetsStatus();
  if (!status.configured) {
    return NextResponse.json(
      {
        error: 'Kredensial Google Service Account belum dikonfigurasi di server.',
        configured: false,
      },
      { status: 503 }
    );
  }

  try {
    const { searchParams } = new URL(request.url);
    const spreadsheetId = searchParams.get('spreadsheetId')?.trim() || DEFAULT_SERVICE_SPREADSHEET_ID;
    const data = await readSummaryServiceSheet(spreadsheetId);
    return NextResponse.json({ ok: true, ...data });
  } catch (err: unknown) {
    console.error('Failed to read Summary Service sheet:', err);
    const e = err as { status?: number; message?: string };
    const httpStatus = e?.status === 403 || e?.status === 404 ? e.status : 500;
    return NextResponse.json(
      {
        error: e?.message || 'Gagal membaca tab Summary Service dari Google Sheets.',
        configured: true,
      },
      { status: httpStatus }
    );
  }
}
