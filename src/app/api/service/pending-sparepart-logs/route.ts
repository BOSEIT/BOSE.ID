import { cached } from '@/lib/serverCache';
import { NextResponse } from 'next/server';
import { dbAdmin, verifyAdminRequest } from '@/lib/firebaseAdmin';
import {
  inferServiceCategory,
  isTicketPendingPart,
  toDateObj,
  type ServiceCategory,
  type ServiceTicketRecord,
} from '@/lib/serviceSummaryMetrics';
import { isCancelledTicket } from '@/lib/serviceBilling';

const PRE_SERVICE_STATUSES = new Set(['Consultation', 'Awaiting Device']);

function toJakartaMonthKey(val: unknown): string {
  const d = toDateObj(val);
  if (!d) return '';
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jakarta',
    year: 'numeric',
    month: '2-digit',
  }).formatToParts(d);
  const y = parts.find(p => p.type === 'year')?.value;
  const m = parts.find(p => p.type === 'month')?.value;
  return y && m ? `${y}-${m}` : '';
}

function formatJakartaShortDate(val: unknown): string {
  const d = toDateObj(val);
  if (!d) return '-';
  return new Intl.DateTimeFormat('id-ID', {
    timeZone: 'Asia/Jakarta',
    day: '2-digit',
    month: 'short',
  }).format(d);
}

function inferStatusFromLogText(raw: string): string | null {
  const t = raw.toLowerCase();
  if (t.includes('sparepart stok kosong')) return 'Waiting Sparepart (Stok Kosong)';
  if (t.includes('butuh sparepart') || t.includes('waiting sparepart') || t.includes('menautkan tiket ke pending sparepart')) {
    return 'Waiting Sparepart';
  }
  if (t.includes('part discontinued')) return 'Part Discontinued';
  if (t.includes('sparepart telah tiba') || t.includes('sparepart di-acc warehouse')) return 'Approved - Ready to Repair';
  if (t.includes('mulai perbaikan') || t.includes('sedang repair') || t.includes('in repair')) return 'In Repair';
  if (t.includes('menyetujui biaya') || t.includes('biaya di-acc') || t.includes('siap repair')) return 'Approved - Ready to Repair';
  if (t.includes('mengajukan biaya') || t.includes('penawaran harga') || t.includes('waiting approval')) return 'Waiting Approval';
  if (t.includes('diagnosa') && (t.includes('harga') || t.includes('after sales'))) return 'Waiting Pricing';
  if (t.includes('mengambil alih') || t.includes('memulai pengecekan') || t.includes('on check')) return 'On Check';
  if (t.includes('masuk antrean') || t.includes('diterima') || t.includes('in queue')) return 'In Queue';
  if (t.includes('di-void') || t.includes('ditandai void')) return 'Void';
  if (t.includes('repair selesai') || t.includes('selesai di teknisi') || t.includes('completed')) return 'Completed';
  if (t.includes('siap diambil') || t.includes('ready to pickup')) return 'Ready to Pickup';
  if (t.includes('siap dikirim') || t.includes('ready to ship')) return 'Ready to Ship';
  if (t.includes('diarsipkan') || t.includes('menutup tiket')) return 'Closed';
  if (t.includes('dibatalkan') || t.includes('membatalkan')) return 'Cancelled';
  return null;
}

function isSparepartWaitingLogText(raw: string): boolean {
  const t = raw.toLowerCase();
  return (
    t.includes('butuh sparepart') ||
    t.includes('waiting sparepart') ||
    t.includes('stok kosong') ||
    t.includes('part kosong') ||
    t.includes('part discontinued') ||
    t.includes('pending sparepart')
  );
}

function isAnySparepartLogText(raw: string): boolean {
  const t = raw.toLowerCase();
  return isSparepartWaitingLogText(t) || t.includes('sparepart') || t.includes('part dicopot');
}

export async function GET(request: Request) {
  const staff = await verifyAdminRequest(request);
  if (!staff) {
    return NextResponse.json({ error: 'Tidak diizinkan.' }, { status: 401 });
  }
  if (!['SUPERADMIN', 'AFTER_SALES', 'ADMIN'].includes(staff.role)) {
    return NextResponse.json({ error: 'Akses ditolak.' }, { status: 403 });
  }

  const { searchParams } = new URL(request.url);
  const year = Number(searchParams.get('year')) || new Date().getFullYear();
  const monthIdx = Number(searchParams.get('monthIdx'));
  const categoryRaw = String(searchParams.get('category') || 'ALL').toUpperCase();
  const brandFilter = String(searchParams.get('brandFilter') || 'All');

  if (!Number.isInteger(monthIdx) || monthIdx < 0 || monthIdx > 11) {
    return NextResponse.json({ error: 'Parameter monthIdx tidak valid (0..11).' }, { status: 400 });
  }
  const categoryFilter: ServiceCategory | 'ALL' =
    categoryRaw === 'CE' || categoryRaw === 'PRO' || categoryRaw === 'BRV' ? categoryRaw : 'ALL';

  const targetMonthKey = `${year}-${String(monthIdx + 1).padStart(2, '0')}`;

  try {
    const snap = await cached('tickets-all', 3 * 60_000, () => dbAdmin.collection('tickets').get());
    const candidates: Array<ServiceTicketRecord & { _createdMk: string }> = [];

    for (const d of snap.docs) {
      const t = { id: d.id, ...(d.data() || {}) } as ServiceTicketRecord;
      if (t.mergedIntoTicketId) continue;
      if (brandFilter !== 'All' && t.brand !== brandFilter) continue;
      if (categoryFilter !== 'ALL' && inferServiceCategory(t) !== categoryFilter) continue;

      const createdMk = toJakartaMonthKey(t.createdAt || t.updatedAt);
      if (!createdMk || createdMk > targetMonthKey) continue;

      const closedMk = toJakartaMonthKey(t.closedAt || t.cancelledAt);
      const completedMk = toJakartaMonthKey(t.completedAt);
      // Masuk cohort bulan target ATAU masih berjalan melewati awal bulan target
      const inTargetCohort = createdMk === targetMonthKey;
      const activeIntoMonth =
        (!closedMk || closedMk >= targetMonthKey) &&
        (!completedMk || completedMk >= targetMonthKey || !isCancelledTicket(t));

      if (!inTargetCohort && !activeIntoMonth) continue;
      candidates.push({ ...t, _createdMk: createdMk });
    }

    // Baca subcollection logs per tiket dalam batch paralel
    const CHUNK = 25;
    const results: Array<{
      id: string;
      invoiceNumber: string;
      productName: string;
      customerName: string;
      category: ServiceCategory;
      createdDate: string;
      createdMonthKey: string;
      technician: string;
      currentStatus: string;
      statusInMonth: string;
      hadSparepartInMonth: boolean;
      hadSparepartEver: boolean;
      isPendingNow: boolean;
      manualPendingPart: boolean;
      manualPendingPartNote: string;
      sparepartLogSnippet: string;
      sparepartLogDate: string;
      latestLogInMonth: string;
      latestLogDate: string;
      monthLogCount: number;
    }> = [];

    for (let i = 0; i < candidates.length; i += CHUNK) {
      const slice = candidates.slice(i, i + CHUNK);
      const batchRes = await Promise.all(
        slice.map(async t => {
          const logsSnap = await dbAdmin
            .collection('tickets')
            .doc(t.id)
            .collection('logs')
            .orderBy('createdAt', 'asc')
            .get()
            .catch(() => null);

          const logs = (logsSnap?.docs || []).map(ld => {
            const data = ld.data() || {};
            return {
              text: String(data.text || '').trim(),
              createdAt: data.createdAt,
              mk: toJakartaMonthKey(data.createdAt),
              dateStr: formatJakartaShortDate(data.createdAt),
            };
          });

          const logsUpToMonth = logs.filter(l => !l.mk || l.mk <= targetMonthKey);
          const logsInMonth = logs.filter(l => l.mk === targetMonthKey);

          let inferredAtMonthEnd: string | null = null;
          for (const l of logsUpToMonth) {
            const st = inferStatusFromLogText(l.text);
            if (st) inferredAtMonthEnd = st;
          }

          // Bila tidak ada log transisi di bulan tsb: gunakan field stempel jika cocok, atau fallback status saat ini
          const currentStatus = String(t.status || '-');
          const waitStartMk = toJakartaMonthKey(t.waitingSparepartStartedAt);
          const partReqMk = toJakartaMonthKey((t.partApproval as { requestedAt?: unknown } | undefined)?.requestedAt);
          const manualMk = toJakartaMonthKey(t.manualPendingPartAt);

          if (!inferredAtMonthEnd) {
            if (waitStartMk === targetMonthKey || partReqMk === targetMonthKey) {
              inferredAtMonthEnd = 'Waiting Sparepart';
            } else if (t._createdMk === targetMonthKey) {
              inferredAtMonthEnd = currentStatus;
            } else {
              inferredAtMonthEnd = currentStatus;
            }
          }

          // Abaikan tiket yang selama/sampai bulan tsb masih Consultation / Awaiting Device
          if (PRE_SERVICE_STATUSES.has(inferredAtMonthEnd) && PRE_SERVICE_STATUSES.has(currentStatus)) {
            return null;
          }

          const spLogsInMonth = logsInMonth.filter(l => isAnySparepartLogText(l.text));
          const spWaitingInMonth = logsInMonth.filter(l => isSparepartWaitingLogText(l.text));
          const spWaitingAny = logs.filter(l => isSparepartWaitingLogText(l.text));

          const hadSparepartInMonth =
            spWaitingInMonth.length > 0 ||
            waitStartMk === targetMonthKey ||
            partReqMk === targetMonthKey ||
            manualMk === targetMonthKey ||
            inferredAtMonthEnd.toLowerCase().includes('waiting sparepart');

          const hadSparepartEver =
            hadSparepartInMonth ||
            spWaitingAny.length > 0 ||
            Number(t.waitingSparepartMs || 0) > 0 ||
            isTicketPendingPart(t);

          const highlightLog =
            spWaitingInMonth[spWaitingInMonth.length - 1] ||
            spLogsInMonth[spLogsInMonth.length - 1] ||
            spWaitingAny[spWaitingAny.length - 1] ||
            null;
          const lastInMonth = logsInMonth[logsInMonth.length - 1] || null;

          return {
            id: t.id,
            invoiceNumber: String(t.invoiceNumber || ''),
            productName: String(t.productName || '-'),
            customerName: String(t.userName || t.guestName || t.userEmail || 'Pelanggan'),
            category: inferServiceCategory(t),
            createdDate: formatJakartaShortDate(t.createdAt || t.updatedAt),
            createdMonthKey: t._createdMk,
            technician: String(t.agentName || (t.agentEmail ? String(t.agentEmail).split('@')[0] : 'Belum ada teknisi')),
            currentStatus,
            statusInMonth: inferredAtMonthEnd,
            hadSparepartInMonth,
            hadSparepartEver,
            isPendingNow: isTicketPendingPart(t) || !!t.manualPendingPart,
            manualPendingPart: !!t.manualPendingPart,
            manualPendingPartNote: String(t.manualPendingPartNote || ''),
            sparepartLogSnippet: highlightLog?.text || '',
            sparepartLogDate: highlightLog?.dateStr || '',
            latestLogInMonth: lastInMonth?.text || '',
            latestLogDate: lastInMonth?.dateStr || '',
            monthLogCount: logsInMonth.length,
          };
        })
      );

      for (const r of batchRes) {
        if (r) results.push(r);
      }
    }

    // Urutkan: yang punya log sparepart di bulan tsb di atas, lalu cohort bulan tsb
    results.sort((a, b) => {
      const score = (x: typeof a) =>
        (x.hadSparepartInMonth ? 8 : 0) +
        (x.hadSparepartEver ? 4 : 0) +
        (x.createdMonthKey === targetMonthKey ? 2 : 0) +
        (x.monthLogCount > 0 ? 1 : 0);
      return score(b) - score(a);
    });

    return NextResponse.json({
      ok: true,
      targetMonthKey,
      items: results,
    });
  } catch (err: unknown) {
    console.error('Failed to read Firebase logs for Pending Sparepart:', err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Gagal membaca log tiket dari Firebase.' },
      { status: 500 }
    );
  }
}
