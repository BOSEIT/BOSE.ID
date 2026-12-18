import { cached } from '@/lib/serverCache';
import { NextResponse } from 'next/server';
import { dbAdmin, verifyAdminRequest } from '@/lib/firebaseAdmin';
import { toDateObj, type ServiceTicketRecord } from '@/lib/serviceSummaryMetrics';

/**
 * Mengambil tiket berstatus Closed untuk tahun tertentu agar Summary Service Live App
 * menghitung seluruh tiket selesai & historis secara akurat (karena listener utama
 * admin service hanya berlangganan tiket aktif non-Closed/non-Cancelled).
 */
export async function GET(request: Request) {
  const staff = await verifyAdminRequest(request);
  if (!staff) {
    return NextResponse.json({ error: 'Tidak diizinkan.' }, { status: 401 });
  }
  // Selaras dengan gsheet-summary & menu: role lain boleh jika dicentang "Dashboard Summary Service" di User & Staf.
  if (!['SUPERADMIN', 'AFTER_SALES', 'ADMIN'].includes(staff.role)
    && !(await dbAdmin.collection('users').doc(staff.uid).get()).data()?.permissions?.summaryService) {
    return NextResponse.json(
      { error: 'Hanya Front Desk / Admin / Superadmin yang dapat melihat Summary Service.' },
      { status: 403 }
    );
  }

  try {
    const { searchParams } = new URL(request.url);
    const yearParam = Number(searchParams.get('year'));
    const targetYear = Number.isInteger(yearParam) && yearParam >= 2024 && yearParam <= 2100
      ? yearParam
      : new Date().getFullYear();

    const snap = await cached('tickets-closed', 3 * 60_000, () => dbAdmin.collection('tickets').where('status', '==', 'Closed').get());

    const tickets: ServiceTicketRecord[] = [];
    for (const d of snap.docs) {
      const t = d.data();
      if (t.mergedIntoTicketId) continue;
      const dt = toDateObj(t.createdAt || t.updatedAt);
      if (!dt || dt.getFullYear() !== targetYear) continue;

      tickets.push({
        id: d.id,
        brand: t.brand,
        productName: t.productName,
        productCategory: t.productCategory,
        userName: t.userName,
        userEmail: t.userEmail,
        guestName: t.guestName,
        phone: t.phone,
        trackingPin: t.trackingPin,
        status: t.status,
        costStatus: t.costStatus,
        ticketType: t.ticketType,
        location: t.location,
        originStore: t.originStore,
        createdByStoreId: t.createdByStoreId,
        storeId: t.storeId,
        agentEmail: t.agentEmail,
        agentName: t.agentName,
        isWarranty: t.isWarranty,
        isExchange: t.isExchange,
        unitOrigin: t.unitOrigin,
        voidCheck: t.voidCheck,
        partDiscontinued: t.partDiscontinued,
        noFaultFound: t.noFaultFound,
        isRepeatEntry: t.isRepeatEntry,
        isCancelled: t.isCancelled,
        cancelFee: t.cancelFee,
        repairCost: t.repairCost,
        totalCost: t.totalCost,
        cost: t.cost,
        costDiscount: t.costDiscount,
        costDetails: t.costDetails,
        paymentConfirmed: t.paymentConfirmed,
        paymentConfirmedAmount: t.paymentConfirmedAmount,
        partApprovalPending: t.partApprovalPending,
        partApproval: t.partApproval,
        manualPendingPart: t.manualPendingPart,
        manualPendingPartNote: t.manualPendingPartNote,
        techNotes: t.techNotes,
        issueSummary: t.issueSummary,
        invoiceNumber: t.invoiceNumber,
        createdAt: dt.toISOString(),
        updatedAt: (toDateObj(t.updatedAt) || dt).toISOString(),
        completedAt: toDateObj(t.completedAt)?.toISOString(),
        closedAt: toDateObj(t.closedAt)?.toISOString(),
        invoiceCreatedAt: toDateObj(t.invoiceCreatedAt)?.toISOString(),
      });
    }

    return NextResponse.json({
      ok: true,
      year: targetYear,
      count: tickets.length,
      tickets,
      fetchedAt: new Date().toISOString(),
    });
  } catch (err: unknown) {
    console.error('[/api/service/summary-live]', err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Gagal memuat data Summary Service.' },
      { status: 500 }
    );
  }
}
