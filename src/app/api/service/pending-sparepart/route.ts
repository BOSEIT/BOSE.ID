import { NextResponse } from 'next/server';
import admin from 'firebase-admin';
import { dbAdmin, verifyAdminRequest } from '@/lib/firebaseAdmin';
import { isCancelledTicket } from '@/lib/serviceBilling';
import { FINISHED_STATUSES, isTicketPendingPart, type ServiceTicketRecord } from '@/lib/serviceSummaryMetrics';
import { buildWaitingTimeFields, type FieldValueFactory } from '@/lib/ticketTiming';
import {
  DEFAULT_SERVICE_SPREADSHEET_ID,
  buildStoreCodeMap,
  getGoogleSheetsStatus,
  monthKeyToSheetTabName,
  refreshSummaryPendingAndFormatting,
  syncPendingPartCellsInHistoricalTab,
  syncTicketsToGoogleSheet,
  ticketMonthKeyWIB,
  updateSheetPendingCellsDirect,
  type DirectSheetPendingTarget,
} from '@/lib/googleSheets';

const adminFieldValues: FieldValueFactory = {
  serverTimestamp: () => admin.firestore.FieldValue.serverTimestamp(),
  increment: (n: number) => admin.firestore.FieldValue.increment(n),
};

const PRE_SERVICE_STATUSES = new Set(['Consultation', 'Awaiting Device']);
const SAFE_TO_WAIT_PART_STATUSES = new Set([
  'In Queue',
  'On Check',
  'Approved - Ready to Repair',
  'In Repair',
]);

export async function POST(request: Request) {
  const staff = await verifyAdminRequest(request);
  if (!staff) {
    return NextResponse.json({ error: 'Tidak diizinkan.' }, { status: 401 });
  }
  if (!['SUPERADMIN', 'AFTER_SALES', 'ADMIN'].includes(staff.role)) {
    return NextResponse.json(
      { error: 'Hanya Front Desk / Admin / Superadmin yang dapat menautkan Pending Sparepart.' },
      { status: 403 }
    );
  }

  let body: {
    action?: 'link' | 'unlink' | 'sync_only';
    ticketIds?: string[];
    sheetRows?: DirectSheetPendingTarget[];
    note?: string;
    allowHistorical?: boolean;
    setStatusWaitingSparepart?: boolean;
    clearWaitingStatus?: boolean;
    syncSheet?: boolean;
    spreadsheetId?: string;
  };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Body JSON tidak valid.' }, { status: 400 });
  }

  const action: 'link' | 'unlink' | 'sync_only' =
    body.action === 'unlink' ? 'unlink' : body.action === 'sync_only' ? 'sync_only' : 'link';
  const rawIds = Array.isArray(body.ticketIds) ? body.ticketIds : [];
  const ticketIds = Array.from(new Set(rawIds.map(x => String(x || '').trim()).filter(Boolean)));
  const sheetRows = Array.isArray(body.sheetRows)
    ? body.sheetRows.filter(r => r && typeof r.tabName === 'string' && typeof r.rowNumber === 'number' && r.rowNumber >= 2)
    : [];

  if (ticketIds.length === 0 && sheetRows.length === 0) {
    return NextResponse.json({ error: 'Pilih minimal 1 tiket atau baris GSheet.' }, { status: 400 });
  }
  if (ticketIds.length + sheetRows.length > 60) {
    return NextResponse.json({ error: 'Maksimal 60 item per sekali proses.' }, { status: 400 });
  }

  const note = String(body.note || '').trim().slice(0, 300);
  const staffSnap = await dbAdmin.collection('users').doc(staff.uid).get().catch(() => null);
  const staffData = staffSnap?.exists ? staffSnap.data() : null;
  const actorName = String(staffData?.fullName || staffData?.firstName || staffData?.name || staffData?.email || staff.uid || 'Admin');
  const spreadsheetId = String(body.spreadsheetId || DEFAULT_SERVICE_SPREADSHEET_ID).trim();
  const shouldSyncSheet = body.syncSheet !== false;

  const updatedTickets: Array<Record<string, unknown> & { id: string }> = [];
  const skipped: Array<{ id: string; reason: string }> = [];

  for (const id of ticketIds) {
    const ref = dbAdmin.collection('tickets').doc(id);
    const snap = await ref.get();
    if (!snap.exists) {
      skipped.push({ id, reason: 'Tiket tidak ditemukan.' });
      continue;
    }

    const t = { id: snap.id, ...(snap.data() || {}) } as Record<string, unknown> & {
      id: string;
      status?: string;
      costStatus?: string;
      partApprovalPending?: boolean;
      manualPendingPartNote?: string;
    };
    const status = String(t.status || '');

    if (action === 'sync_only') {
      updatedTickets.push(t);
    } else if (action === 'link') {
      if (!body.allowHistorical && (isCancelledTicket(t) || FINISHED_STATUSES.includes(status))) {
        skipped.push({
          id,
          reason: `Status "${status}" sudah selesai/dibatalkan dan tidak bisa masuk Pending Sparepart.`,
        });
        continue;
      }
      if (PRE_SERVICE_STATUSES.has(status)) {
        skipped.push({
          id,
          reason: `Status "${status}" belum masuk Service Center (dikecualikan dari Summary Service).`,
        });
        continue;
      }

      const willSwitchStatus = !!body.setStatusWaitingSparepart && SAFE_TO_WAIT_PART_STATUSES.has(status);
      const nextStatus = willSwitchStatus ? 'Waiting Sparepart' : status;

      const patch: Record<string, unknown> = {
        manualPendingPart: true,
        manualPendingPartNote: note || String(t.manualPendingPartNote || '').trim() || 'Menunggu sparepart',
        manualPendingPartAt: admin.firestore.FieldValue.serverTimestamp(),
        manualPendingPartBy: actorName,
        updatedAt: admin.firestore.FieldValue.serverTimestamp(),
      };

      if (willSwitchStatus) {
        patch.status = 'Waiting Sparepart';
        Object.assign(patch, buildWaitingTimeFields(t, 'Waiting Sparepart', adminFieldValues));
      }

      await ref.update(patch);
      await ref.collection('logs').add({
        text: `${actorName} menautkan tiket ke Pending Sparepart${note ? ` (${note})` : ''}${willSwitchStatus ? ' & mengubah status ke Waiting Sparepart' : ''}.`,
        createdAt: admin.firestore.FieldValue.serverTimestamp(),
      });

      updatedTickets.push({
        ...t,
        ...patch,
        status: nextStatus,
        manualPendingPart: true,
        manualPendingPartNote: patch.manualPendingPartNote,
      });
    } else {
      const willRestoreStatus = !!body.clearWaitingStatus && status === 'Waiting Sparepart';
      const restoredStatus =
        t.costStatus === 'Approved' && !t.partApprovalPending ? 'Approved - Ready to Repair' : 'On Check';

      const patch: Record<string, unknown> = {
        manualPendingPart: false,
        manualPendingPartNote: null,
        updatedAt: admin.firestore.FieldValue.serverTimestamp(),
      };

      if (willRestoreStatus) {
        patch.status = restoredStatus;
        Object.assign(patch, buildWaitingTimeFields(t, restoredStatus, adminFieldValues));
      }

      await ref.update(patch);
      await ref.collection('logs').add({
        text: `${actorName} melepas penanda manual Pending Sparepart${willRestoreStatus ? ` & mengembalikan status ke ${restoredStatus}` : ''}.`,
        createdAt: admin.firestore.FieldValue.serverTimestamp(),
      });

      updatedTickets.push({
        ...t,
        ...patch,
        status: willRestoreStatus ? restoredStatus : status,
        manualPendingPart: false,
        manualPendingPartNote: null,
      });
    }
  }

  if (updatedTickets.length === 0 && sheetRows.length === 0) {
    return NextResponse.json(
      {
        error: skipped[0]?.reason || 'Tidak ada tiket valid yang dapat diproses.',
        skipped,
      },
      { status: 400 }
    );
  }

  const sheetStatus = getGoogleSheetsStatus();
  let gsheetResult: {
    synced: boolean;
    tabs: Array<{ sheetTitle: string; updatedCount: number; insertedCount: number }>;
    pendingDetailCount?: number;
    skippedLegacyMonths: string[];
    error?: string;
  } = {
    synced: false,
    tabs: [],
    skippedLegacyMonths: [],
  };

  if (shouldSyncSheet && sheetStatus.configured) {
    try {
      const syncedTabs: Array<{ sheetTitle: string; updatedCount: number; insertedCount: number }> = [];

      // 0. Jika ada baris GSheet spesifik (termasuk baris historis Sept'26 dsb.), update sel Part Kosong langsung
      if (sheetRows.length > 0) {
        const directRes = await updateSheetPendingCellsDirect({
          spreadsheetId,
          targets: sheetRows,
          isPending: action !== 'unlink',
          note,
        });
        for (const tb of directRes.tabs) {
          syncedTabs.push({
            sheetTitle: tb.sheetTitle,
            updatedCount: tb.updatedCount,
            insertedCount: 0,
          });
        }
      }

      if (updatedTickets.length > 0) {
        const storesSnap = await dbAdmin.collection('stores').get();
        const storeCodeMap = buildStoreCodeMap(storesSnap.docs);

        // 1. Sync ke tab master 'Data Service App'
        const masterRes = await syncTicketsToGoogleSheet({
          spreadsheetId,
          sheetTitle: 'Data Service App',
          tickets: updatedTickets,
          storeCodeMap,
        });
        syncedTabs.push({
          sheetTitle: masterRes.sheetTitle,
          updatedCount: masterRes.updatedCount,
          insertedCount: masterRes.insertedCount,
        });

        // 2. Kelompokkan per bulan masuk WIB: >= 2026-11 sync baris penuh, < 2026-11 update sel Part Kosong secara in-place
        const byMonth = new Map<string, Array<Record<string, unknown> & { id: string }>>();
        const byLegacyMonth = new Map<string, Array<Record<string, unknown> & { id: string }>>();
        const unmatchedLegacyIds: string[] = [];

        for (const t of updatedTickets) {
          const mk = ticketMonthKeyWIB(t, 'masuk');
          if (!mk) continue;
          if (mk < '2026-11') {
            const list = byLegacyMonth.get(mk) || [];
            list.push(t);
            byLegacyMonth.set(mk, list);
            continue;
          }
          const list = byMonth.get(mk) || [];
          list.push(t);
          byMonth.set(mk, list);
        }

        for (const [mk, list] of byMonth.entries()) {
          const tabTitle = monthKeyToSheetTabName(mk);
          if (!tabTitle) continue;
          const tabRes = await syncTicketsToGoogleSheet({
            spreadsheetId,
            sheetTitle: tabTitle,
            tickets: list,
            storeCodeMap,
          });
          syncedTabs.push({
            sheetTitle: tabRes.sheetTitle,
            updatedCount: tabRes.updatedCount,
            insertedCount: tabRes.insertedCount,
          });
        }

        for (const [mk, list] of byLegacyMonth.entries()) {
          const legRes = await syncPendingPartCellsInHistoricalTab({
            spreadsheetId,
            monthKey: mk,
            tickets: list.map(t => ({
              id: t.id,
              invoiceNumber: String(t.invoiceNumber || ''),
              userName: String(t.userName || ''),
              guestName: String(t.guestName || ''),
              productName: String(t.productName || ''),
              isPending: !!t.manualPendingPart || isTicketPendingPart(t as ServiceTicketRecord),
              note: String(t.manualPendingPartNote || ''),
            })),
          });
          if (legRes.updatedCount > 0) {
            syncedTabs.push({
              sheetTitle: legRes.sheetTitle,
              updatedCount: legRes.updatedCount,
              insertedCount: 0,
            });
          }
          unmatchedLegacyIds.push(...legRes.unmatchedIds);
        }

        const pendingRefresh = await refreshSummaryPendingAndFormatting(spreadsheetId);
        gsheetResult = {
          synced: true,
          tabs: syncedTabs,
          pendingDetailCount: pendingRefresh.pendingCount,
          skippedLegacyMonths: unmatchedLegacyIds,
        };
      } else {
        const pendingRefresh = await refreshSummaryPendingAndFormatting(spreadsheetId);
        gsheetResult = {
          synced: true,
          tabs: syncedTabs,
          pendingDetailCount: pendingRefresh.pendingCount,
          skippedLegacyMonths: [],
        };
      }
    } catch (err: unknown) {
      console.error('GSheet sync error in /api/service/pending-sparepart:', err);
      gsheetResult = {
        synced: false,
        tabs: [],
        skippedLegacyMonths: [],
        error: err instanceof Error ? err.message : 'Gagal sinkronisasi ke Google Sheets.',
      };
    }
  } else if (shouldSyncSheet && !sheetStatus.configured) {
    gsheetResult.error = 'Kredensial Google Service Account belum dikonfigurasi.';
  }

  return NextResponse.json({
    ok: true,
    action,
    processedIds: updatedTickets.map(t => t.id),
    skipped,
    gsheet: gsheetResult,
  });
}
