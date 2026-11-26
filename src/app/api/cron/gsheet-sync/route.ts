import { NextResponse } from 'next/server';
import { Timestamp } from 'firebase-admin/firestore';
import { dbAdmin } from '@/lib/firebaseAdmin';
import {
  DEFAULT_SERVICE_SPREADSHEET_ID,
  buildStoreCodeMap,
  getGoogleSheetsStatus,
  monthKeyToSheetTabName,
  refreshSummaryPendingAndFormatting,
  syncTicketsToGoogleSheet,
  ticketMonthKeyWIB,
} from '@/lib/googleSheets';

export const maxDuration = 60;

const CRON_SECRET = process.env.CRON_SECRET;
const SYNC_META_COLLECTION = 'settings';
const SYNC_META_DOC = 'gsheetSync';
const INITIAL_LOOKBACK_MS = 48 * 60 * 60 * 1000;

/**
 * Cron harian (23:00 WIB / 16:00 UTC) untuk auto-sync delta tiket ke Google Sheets.
 * Hanya membaca & mengirim tiket yang `updatedAt`-nya lebih baru dari cursor terakhir,
 * sehingga hemat Firestore reads, Vercel invocations, dan Google Sheets quota.
 */
export async function GET(request: Request) {
  const authHeader = request.headers.get('authorization');
  if (!CRON_SECRET || authHeader !== `Bearer ${CRON_SECRET}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const sheetStatus = getGoogleSheetsStatus();
  if (!sheetStatus.configured) {
    return NextResponse.json({ error: 'Kredensial Google Service Account belum tersedia.' }, { status: 503 });
  }

  try {
    const queryStartedAt = Timestamp.now();
    const metaRef = dbAdmin.collection(SYNC_META_COLLECTION).doc(SYNC_META_DOC);
    const metaSnap = await metaRef.get();
    const prevSyncedAt = metaSnap.exists ? metaSnap.data()?.lastSyncedAt : null;

    const since: Timestamp =
      prevSyncedAt && typeof prevSyncedAt.toMillis === 'function'
        ? prevSyncedAt
        : Timestamp.fromMillis(queryStartedAt.toMillis() - INITIAL_LOOKBACK_MS);

    // Query delta: hanya dokumen dengan updatedAt > cursor terakhir
    const changedSnap = await dbAdmin
      .collection('tickets')
      .where('updatedAt', '>', since)
      .get();

    if (changedSnap.empty) {
      return NextResponse.json({
        ok: true,
        skipped: true,
        reason: 'no_changes',
        since: since.toDate().toISOString(),
      });
    }

    // Kelompokkan semua tiket berubah (untuk tab master "Data Service App")
    // serta tiket per bulan masuk WIB mulai Nov'26 dst. (untuk tab bulanan Nov'26, Des'26, dst.)
    const activeChangedTickets: any[] = [];
    const buckets = new Map<string, any[]>();
    for (const d of changedSnap.docs) {
      const t: any = { id: d.id, ...d.data() };
      if (t.mergedIntoTicketId) continue;
      activeChangedTickets.push(t);
      const monthKey = ticketMonthKeyWIB(t, 'masuk');
      if (!monthKey || monthKey < '2026-11') continue;
      const list = buckets.get(monthKey) || [];
      list.push(t);
      buckets.set(monthKey, list);
    }

    const results: Array<{
      monthKey: string;
      sheetTitle: string;
      insertedCount: number;
      updatedCount: number;
      totalSynced: number;
    }> = [];

    if (activeChangedTickets.length > 0) {
      const storesSnap = await dbAdmin.collection('stores').get();
      const storeCodeMap = buildStoreCodeMap(storesSnap.docs);

      // 1. Update tab master semua status ("Data Service App")
      const allRes = await syncTicketsToGoogleSheet({
        spreadsheetId: DEFAULT_SERVICE_SPREADSHEET_ID,
        sheetTitle: 'Data Service App',
        tickets: activeChangedTickets,
        storeCodeMap,
      });
      results.push({
        monthKey: 'all',
        sheetTitle: allRes.sheetTitle,
        insertedCount: allRes.insertedCount,
        updatedCount: allRes.updatedCount,
        totalSynced: allRes.totalSynced,
      });

      // 2. Update tab bulanan berdasarkan Tanggal Masuk (dibuat) WIB
      const sortedMonths = Array.from(buckets.keys()).sort();
      for (const monthKey of sortedMonths) {
        const sheetTitle = monthKeyToSheetTabName(monthKey);
        if (!sheetTitle) continue;
        const monthTickets = buckets.get(monthKey) || [];
        const res = await syncTicketsToGoogleSheet({
          spreadsheetId: DEFAULT_SERVICE_SPREADSHEET_ID,
          sheetTitle,
          tickets: monthTickets,
          storeCodeMap,
        });
        results.push({
          monthKey,
          sheetTitle: res.sheetTitle,
          insertedCount: res.insertedCount,
          updatedCount: res.updatedCount,
          totalSynced: res.totalSynced,
        });
      }
    }

    const totalSynced = results.reduce((sum, r) => sum + r.totalSynced, 0);
    if (totalSynced > 0) {
      await refreshSummaryPendingAndFormatting(DEFAULT_SERVICE_SPREADSHEET_ID).catch(() => {});
    }
    await metaRef.set(
      {
        lastSyncedAt: queryStartedAt,
        lastRunAt: Timestamp.now(),
        lastChangedDocs: changedSnap.size,
        lastSyncedTickets: totalSynced,
        lastResults: results,
      },
      { merge: true }
    );

    return NextResponse.json({
      ok: true,
      changedDocs: changedSnap.size,
      totalSynced,
      results,
      nextCursor: queryStartedAt.toDate().toISOString(),
    });
  } catch (err: any) {
    console.error('Cron gsheet-sync failed:', err);
    return NextResponse.json(
      { error: err?.message || 'Gagal menjalankan auto-sync Google Sheets.' },
      { status: err?.status === 403 || err?.status === 404 ? err.status : 500 }
    );
  }
}
