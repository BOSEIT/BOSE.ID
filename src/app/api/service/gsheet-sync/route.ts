import { NextResponse } from 'next/server';
import { dbAdmin, verifyAdminRequest } from '@/lib/firebaseAdmin';
import {
  DEFAULT_SERVICE_SHEET_GID,
  DEFAULT_SERVICE_SPREADSHEET_ID,
  buildStoreCodeMap,
  getGoogleSheetsStatus,
  monthKeyToSheetTabName,
  syncTicketsToGoogleSheet,
  ticketMonthKeyWIB,
} from '@/lib/googleSheets';

export async function GET(request: Request) {
  const staff = await verifyAdminRequest(request);
  if (!staff) {
    return NextResponse.json({ error: 'Tidak diizinkan.' }, { status: 401 });
  }
  const syncMetaSnap = await dbAdmin.collection('settings').doc('gsheetSync').get().catch(() => null);
  const metaData = syncMetaSnap?.exists ? syncMetaSnap.data() : null;
  const lastAutoSyncAt = metaData?.lastRunAt?.toDate
    ? metaData.lastRunAt.toDate().toISOString()
    : null;
  return NextResponse.json({
    ...getGoogleSheetsStatus(),
    autoSyncSchedule: 'Setiap hari jam 23:00 WIB (delta tiket berubah · Tgl masuk)',
    lastAutoSyncAt,
  });
}

export async function POST(request: Request) {
  const staff = await verifyAdminRequest(request);
  if (!staff) {
    return NextResponse.json({ error: 'Tidak diizinkan.' }, { status: 401 });
  }
  if (!['SUPERADMIN', 'AFTER_SALES', 'ADMIN'].includes(staff.role)) {
    return NextResponse.json({ error: 'Hanya Front Desk / Admin / Superadmin yang dapat sync Google Sheets.' }, { status: 403 });
  }

  const status = getGoogleSheetsStatus();
  if (!status.configured) {
    return NextResponse.json(
      {
        error: 'Kredensial Google Service Account belum tersedia di server.',
        status,
      },
      { status: 503 }
    );
  }

  try {
    const body = await request.json().catch(() => ({}));
    const spreadsheetId: string = String(body.spreadsheetId || DEFAULT_SERVICE_SPREADSHEET_ID).trim();
    const brandFilter: string = String(body.brandFilter || 'All');
    const monthFilter: string = String(body.month || '').trim();
    const dateBasis: 'selesai' | 'masuk' = body.dateBasis === 'selesai' ? 'selesai' : 'masuk';
    const gid = body.gid !== undefined && body.gid !== null && body.gid !== '' ? Number(body.gid) : DEFAULT_SERVICE_SHEET_GID;

    // Jika user tidak mengisi sheetTitle manual:
    // - Saat memilih bulan (mis. "2026-10" -> "Okt'26", "2026-11" -> "Nov'26"), pakai tab bulan itu
    // - Saat "Semua Waktu", masuk ke tab khusus "Data Service App" (aman, tidak menimpa Summary Service)
    let sheetTitle: string = String(body.sheetTitle || '').trim();
    if (!sheetTitle && monthFilter) {
      sheetTitle = monthKeyToSheetTabName(monthFilter);
    } else if (!sheetTitle && !monthFilter) {
      sheetTitle = 'Data Service App';
    }

    const [ticketsSnap, storesSnap] = await Promise.all([
      dbAdmin.collection('tickets').get(),
      dbAdmin.collection('stores').get(),
    ]);

    const storeCodeMap = buildStoreCodeMap(storesSnap.docs);

    const filteredTickets = ticketsSnap.docs
      .map(d => ({ id: d.id, ...d.data() as any }))
      .filter(t => !t.mergedIntoTicketId)
      .filter(t => brandFilter === 'All' || t.brand === brandFilter)
      .filter(t => {
        if (!monthFilter) return true;
        return ticketMonthKeyWIB(t, dateBasis) === monthFilter;
      });

    if (filteredTickets.length === 0) {
      return NextResponse.json(
        { error: 'Tidak ada tiket yang cocok dengan filter brand & periode untuk disinkronkan.' },
        { status: 400 }
      );
    }

    const result = await syncTicketsToGoogleSheet({
      spreadsheetId,
      sheetTitle: sheetTitle || undefined,
      gid: sheetTitle ? undefined : gid,
      tickets: filteredTickets,
      storeCodeMap,
    });

    return NextResponse.json({
      ok: true,
      ...result,
      serviceAccountEmail: status.clientEmail,
    });
  } catch (err: any) {
    console.error('Google Sheets sync failed:', err);
    const httpStatus = err?.status === 403 || err?.status === 404 ? err.status : 500;
    let hint = err?.message || 'Gagal sinkronisasi ke Google Sheets.';
    if (err?.status === 403) {
      hint = `Akses ditolak Google Sheets (${err.message}). Pastikan spreadsheet sudah di-Share (Editor) ke email Service Account: ${status.clientEmail} dan Google Sheets API aktif di Google Cloud Console.`;
    } else if (err?.status === 404) {
      hint = `Spreadsheet tidak ditemukan (${err.message}). Periksa Spreadsheet ID atau akses sharing.`;
    }
    return NextResponse.json(
      {
        error: hint,
        serviceAccountEmail: status.clientEmail,
      },
      { status: httpStatus }
    );
  }
}
