/**
 * Tes deterministik untuk sinkronisasi Kanban Admin <-> Teknisi (lib/ticketHandoff),
 * template WhatsApp 3 fase + ketentuan 3 bulan / 90 hari (lib/waTemplates, lib/waMessage).
 *
 *   npx tsx scripts/stress-handoff-wa.ts
 */
import {
  canTechDirectFinalize,
  getAdminHandoff,
  getTechHandoff,
  isAdminCompletedReadyTicket,
  isCostApprovedTicket,
  isCostPendingTicket,
  isTechReadyForRepair,
  isTechWaitingAdminTicket,
} from '../src/lib/ticketHandoff';
import { buildWaCreatedText, buildWaFinishedText } from '../src/lib/waTemplates';
import { getWAReminderMessage, getWAWalkInCreatedMessage } from '../src/lib/waMessage';
import { costProposalFields, customerDecisionFields } from '../src/lib/ticketCost';
import { buildServiceInvoice, isBillable } from '../src/lib/serviceBilling';
import { readyAutoMessage } from '../src/lib/ticketReady';

const failures: string[] = [];
const check = (ok: boolean, msg: string) => {
  if (!ok) failures.push(msg);
};

const ALL_STATUSES = [
  'Consultation',
  'Awaiting Device',
  'In Transit to Center',
  'In Queue',
  'On Check',
  'Waiting Pricing',
  'Waiting Sparepart',
  'Waiting Approval',
  'Approved - Ready to Repair',
  'In Repair',
  'Cancel Perbaikan',
  'Completed',
  'Void',
  'Ready to Pickup',
  'Ready to Ship',
  'Shipped to Store',
  'Arrived at Store',
  'Shipped to Customer',
  'Waiting Cancel',
  'Cancelled - Pending Payment',
  'Closed',
  'Cancelled',
];

const COST_STATES = [undefined, 'Needs Pricing', 'Awaiting Approval', 'Offer Rejected', 'Approved'];

let handoffChecks = 0;
for (const status of ALL_STATUSES) {
  for (const costStatus of COST_STATES) {
    for (const voidCheck of [false, true]) {
      for (const partDiscontinued of [false, true]) {
        for (const partApprovalPending of [false, true]) {
          handoffChecks++;
          const t = {
            id: 'TEST-01',
            status,
            costStatus,
            voidCheck,
            partDiscontinued,
            partApprovalPending,
            totalCost: costStatus ? 250000 : 0,
            userName: 'BUDI',
            productName: 'QUIETCOMFORT ULTRA',
            trackingPin: '123456',
          };

          const ah = getAdminHandoff(t);
          const th = getTechHandoff(t, 'tech@bose.id');
          check(!!ah.badgeLabel && !!ah.actionHint, `Admin handoff kosong untuk ${status}/${costStatus}`);
          check(!!th.badgeLabel && !!th.actionHint, `Tech handoff kosong untuk ${status}/${costStatus}`);

          // Void / Part Discontinued tidak boleh pernah masuk antrean Konfirmasi Biaya
          if (voidCheck || partDiscontinued) {
            check(!isCostPendingTicket(t), `Void/Discontinued malah dianggap cost pending: ${status}/${costStatus}`);
          }

          // Completed dengan Needs Pricing -> WAJIB dioper ke Admin, bukan Selesai Set Ready
          if (status === 'Completed' && costStatus === 'Needs Pricing' && !voidCheck && !partDiscontinued) {
            check(isCostPendingTicket(t), 'Completed+NeedsPricing harus masuk Konfirmasi Biaya');
            check(ah.owner === 'ADMIN' && ah.actionNeeded, 'Completed+NeedsPricing harus actionNeeded untuk Admin');
            check(isTechWaitingAdminTicket(t), 'Completed+NeedsPricing di Tech harus masuk Tunggu Admin');
            check(!isAdminCompletedReadyTicket(t), 'Completed+NeedsPricing tidak boleh dianggap Selesai Ready');
          }

          // Biaya sudah ACC pada Approved-Ready-to-Repair -> Dipisah dari Belum ACC & Action Needed di Tech
          if (status === 'Approved - Ready to Repair' && costStatus === 'Approved' && !voidCheck && !partDiscontinued) {
            check(!isCostPendingTicket(t), 'Approved-Ready tidak boleh masuk Belum ACC');
            check(isCostApprovedTicket(t), 'Approved-Ready harus ditandai sudah ACC');
            check(isTechReadyForRepair(t), 'Approved-Ready harus masuk Siap Repair di Tech');
            check(th.owner === 'TECH' && th.actionNeeded && th.justUpdatedFromOther, 'Tech harus melihat trigger ACC!');
            check(
              partApprovalPending ? ah.owner === 'WAREHOUSE' : ah.owner === 'TECH',
              'Admin harus melihat bola ada di Warehouse (jika part pending) atau Teknisi (jika part siap)'
            );
          }
        }
      }
    }
  }
}

// Pilihan fulfillment (Ready to Pickup / Ship / WA Selesai) selalu dipegang After Sales setelah Completed
check(canTechDirectFinalize({ status: 'On Check', costStatus: undefined }, 'VOID') === false, 'Teknisi tidak lagi bypass ke Ready — dilempar ke After Sales');
check(canTechDirectFinalize({ status: 'In Repair', costStatus: 'Approved', partApprovalPending: false }, 'REPAIR') === false, 'Teknisi selesai ke Completed lalu dilempar ke After Sales');
check(canTechDirectFinalize({ status: 'On Check', costStatus: undefined }, 'REPAIR') === false, 'Garansi selesai ke Completed lalu dilempar ke After Sales');
check(canTechDirectFinalize({ status: 'On Check', costStatus: 'Awaiting Approval' }, 'REPAIR') === false, 'Awaiting Approval dilarang langsung final');
check(canTechDirectFinalize({ status: 'In Repair', costStatus: 'Offer Rejected' }, 'REPAIR') === false, 'Offer Rejected dilarang langsung final');
check(canTechDirectFinalize({ status: 'On Check', partApprovalPending: true }, 'REPAIR') === false, 'Part pending warehouse dilarang langsung final');
check(canTechDirectFinalize({ status: 'On Check' }, 'NEEDS_PRICING') === false, 'Needs pricing dilarang langsung final');
check(canTechDirectFinalize({ status: 'In Repair', ticketType: 'INTERNAL_STOCK_REPAIR' }, 'REPAIR') === false, 'Stok internal dilarang langsung kirim WA final customer');

// Uji isi Template WA #1 (Web + Walk-In Center + Walk-In Cabang) & ketentuan 3 bulan / 90 hari
for (const origin of [undefined, 'walk_in']) {
  for (const isAtServiceCenter of [true, false]) {
    const wa1 = buildWaCreatedText({
      customerName: 'RIZAL',
      brand: 'Bose',
      trackingPin: '654321',
      units: [{ id: 'BS1126001', productName: 'SOUNDLINK MAX' }],
      origin,
      storeName: isAtServiceCenter ? 'Pantai Indah Kapuk' : 'Grand Indonesia',
      isAtServiceCenter,
    });
    check(wa1.includes('BS1126001') && wa1.includes('654321'), 'WA #1 harus memuat ID & PIN');
    check(wa1.includes('3 bulan') && wa1.includes('90 hari') && wa1.toLowerCase().includes('daur ulang'), 'WA #1 wajib memuat ketentuan 3 bulan / 90 hari & daur ulang');
  }
}

// Uji isi Template WA #2 (Ready to Pickup / Ready to Ship / Arrived at Store + semua outcome)
for (const targetStatus of ['Ready to Pickup', 'Ready to Ship', 'Arrived at Store']) {
  for (const flags of [{ voidCheck: true }, { partDiscontinued: true }, { isCancelled: true, cancelFee: 50000 }, { totalCost: 750000 }, { totalCost: 0 }]) {
    const wa2 = buildWaFinishedText({
      ticket: { id: 'BS1126002', userName: 'RIZAL', brand: 'Bose', productName: 'QC ULTRA', trackingPin: '112233', ...flags },
      targetStatus,
      storeName: 'Pantai Indah Kapuk',
    });
    check(wa2.includes('3 bulan') && wa2.includes('90 hari') && wa2.toLowerCase().includes('daur ulang'), `WA #2 (${targetStatus}) wajib memuat ketentuan 3 bulan / 90 hari & daur ulang`);
    check(wa2.includes('112233'), `WA #2 (${targetStatus}) harus memuat PIN`);
  }
}

// Uji helper waMessage.ts
const walkInWa = getWAWalkInCreatedMessage('RIZAL', 'Bose', '998877', [{ productName: 'S1 PRO+' }]);
check(walkInWa.includes('3 Bulan') && walkInWa.includes('90 hari'), 'Walk-In client WA harus memuat 3 Bulan & 90 hari');
for (const st of ['Completed', 'Void', 'Ready to Pickup', 'Ready to Ship', 'Arrived at Store']) {
  const rem = getWAReminderMessage({ id: 'BS1126003', status: st, productName: 'S1 PRO+', trackingPin: '123456' });
  check(rem.includes('3 bulan') && rem.includes('90 hari'), `waMessage (${st}) harus memuat 3 bulan & 90 hari`);
}

// Uji status Void di Kanban Admin <-> Teknisi + Invoice
{
  const voidTicket = { id: 'VOID-01', status: 'Void', voidCheck: true, totalCost: 0, techNotes: 'Unit tidak ditemukan kerusakan komponen', trackingPin: '102030' };
  const ahVoid = getAdminHandoff(voidTicket);
  const thVoid = getTechHandoff(voidTicket, 'tech@bose.id');
  check(ahVoid.owner === 'ADMIN' && ahVoid.actionNeeded && ahVoid.badgeLabel === 'Void · Set Ready', `Admin handoff Void salah: ${JSON.stringify(ahVoid)}`);
  check(thVoid.owner === 'ADMIN' && !thVoid.actionNeeded && thVoid.badgeLabel === 'Void · Di After Sales', `Tech handoff Void salah: ${JSON.stringify(thVoid)}`);
  check(!isAdminCompletedReadyTicket(voidTicket) && !isCostPendingTicket(voidTicket), 'Void harus terpisah dari Selesai Set Ready & Konfirmasi Biaya');
  const invVoid = buildServiceInvoice(voidTicket);
  check(invVoid.kind === 'noCost' && invVoid.noCostReason === 'void' && invVoid.total === 0 && !isBillable(voidTicket), `Invoice Void salah: ${JSON.stringify(invVoid)}`);
}

// Uji alur "Produk Aman Saat Dicek" (NO_FAULT): Gratis vs Ada Biaya Cek — selalu langsung ke Admin, tidak pernah balik ke Teknisi.
{
  const freeTicket = { id: 'NF-FREE', status: 'Completed', noFaultFound: true, costStatus: null, totalCost: 0, techNotes: 'Unit normal semua fungsi', trackingPin: '445566' };
  const ahFree = getAdminHandoff(freeTicket);
  const thFree = getTechHandoff(freeTicket, 'tech@bose.id');
  check(ahFree.owner === 'ADMIN' && ahFree.actionNeeded && ahFree.badgeLabel === 'Unit Aman · Set Ready', `NO_FAULT gratis Admin handoff salah: ${JSON.stringify(ahFree)}`);
  check(thFree.owner === 'ADMIN' && !isTechReadyForRepair(freeTicket) && !isCostPendingTicket(freeTicket) && isAdminCompletedReadyTicket(freeTicket), 'NO_FAULT gratis tidak boleh balik ke Teknisi / antrean harga');
  const invFree = buildServiceInvoice(freeTicket);
  check(invFree.kind === 'noCost' && invFree.noCostReason === 'noFault' && invFree.total === 0 && !isBillable(freeTicket), `Invoice NO_FAULT gratis salah: ${JSON.stringify(invFree)}`);
  const waFree = buildWaFinishedText({ ticket: freeTicket, targetStatus: 'Ready to Pickup', storeName: 'PIK' });
  check(waFree.includes('UNIT AMAN / NORMAL') && waFree.includes('Gratis / Tanpa Biaya') && waFree.includes('90 hari'), 'WA NO_FAULT gratis harus memuat UNIT AMAN & gratis');
  check(readyAutoMessage(freeTicket, false, 'PIK').includes('bebas biaya'), 'readyAutoMessage NO_FAULT gratis salah');

  const pricedStart: any = { id: 'NF-FEE', status: 'Completed', noFaultFound: true, costStatus: 'Needs Pricing', techNotes: 'Unit aman, dikenakan jasa cek', trackingPin: '778899' };
  const ahNeeds = getAdminHandoff(pricedStart);
  check(isCostPendingTicket(pricedStart) && ahNeeds.owner === 'ADMIN' && ahNeeds.actionNeeded && !isAdminCompletedReadyTicket(pricedStart), 'NO_FAULT berbayar (Needs Pricing) harus masuk Admin konfirmasi biaya');

  const proposal = costProposalFields(pricedStart, [{ name: 'Jasa Pengecekan Unit', price: 75000, quantity: 1 }], 0);
  const pricedQuoted = { ...pricedStart, ...proposal };
  check(pricedQuoted.costStatus === 'Awaiting Approval' && getAdminHandoff(pricedQuoted).owner === 'CUSTOMER', 'NO_FAULT berbayar setelah diajukan harus menunggu Customer');

  const approved = { ...pricedQuoted, ...customerDecisionFields(pricedQuoted, true) };
  check(approved.status === 'Completed' && approved.costStatus === 'Approved' && approved.lastHandoffTarget === 'ADMIN', 'NO_FAULT setelah ACC customer WAJIB tetap Completed & target ADMIN (bukan ke teknisi)');
  check(!isTechReadyForRepair(approved) && getTechHandoff(approved, 'tech@bose.id').owner === 'ADMIN', 'NO_FAULT setelah ACC customer DILARANG kembali ke Teknisi');
  check(getAdminHandoff(approved).badgeLabel === 'Unit Aman & ACC · Set Ready', `NO_FAULT ACC badge salah: ${getAdminHandoff(approved).badgeLabel}`);
  const invFee = buildServiceInvoice(approved);
  check(invFee.kind === 'repair' && invFee.total === 75000 && isBillable(approved), `Invoice NO_FAULT berbayar salah: ${JSON.stringify(invFee)}`);
  const waFee = buildWaFinishedText({ ticket: approved, targetStatus: 'Ready to Pickup', storeName: 'PIK' });
  check(waFee.includes('UNIT AMAN / NORMAL') && waFee.includes('75.000') && !waFee.includes('Gratis / Tanpa Biaya'), 'WA NO_FAULT berbayar harus menampilkan nominal Rp 75.000');
  check(!readyAutoMessage(approved, false, 'PIK').includes('bebas biaya'), 'readyAutoMessage NO_FAULT berbayar dilarang tulis bebas biaya');
}

if (failures.length > 0) {
  console.error(`❌ ${failures.length} kegagalan ditemukan:`);
  failures.slice(0, 20).forEach(f => console.error('  -', f));
  process.exit(1);
}

console.log(`✅ Semua ${handoffChecks} kombinasi state sync + NO_FAULT + WA template LULUS (0 error)!`);
