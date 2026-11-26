/**
 * Tes aturan aksi & transisi tiket: semua kombinasi status × status biaya × flag, pakai
 * fungsi asli yang dibaca Kanban & panel tiket (lib/ticketActions, lib/ticketTransitionFields).
 *
 *   npx tsx scripts/stress-ticket-actions.ts
 */
import { getTicketFlowActions, isZeroCostTicket, type TicketAction } from '../src/lib/ticketActions';
import { buildTransitionFields, needsPolicyConfirmation, policyConfirmationFields, resolveTargetStatus, transitionBlockReason } from '../src/lib/ticketTransitionFields';
import { canDirectSaveCost, canOpenChatRoom } from '../src/lib/serviceRoles';
import { createdMonthKey } from '../src/lib/serviceBilling';
import { needsCustomerPolicyResponse, policyResponseBlocker } from '../src/lib/unclaimedPolicy';

const STATUSES = ['Consultation', 'Awaiting Device', 'In Transit to Center', 'In Queue', 'On Check', 'Waiting Pricing', 'Waiting Sparepart', 'Waiting Approval',
  'Approved - Ready to Repair', 'In Repair', 'Cancel Perbaikan', 'Completed', 'Void', 'Ready to Pickup', 'Ready to Ship', 'Shipped to Store', 'Arrived at Store', 'Shipped to Customer', 'Closed', 'Cancelled'];
const COST = [undefined, 'Needs Pricing', 'Awaiting Approval', 'Offer Rejected', 'Approved'];
const BOOL = [false, true];
const LEGACY = ['Waiting Cancel', 'Cancelled - Pending Payment'];
const FRONTLINER = ['handover', 'shipping', 'confirm-shipment', 'arrived-at-store'];

const failures: string[] = [];
const check = (ok: boolean, msg: string) => { if (!ok) failures.push(msg); };
const all = (f: { primary: TicketAction | null; secondary: TicketAction[] }) => [...(f.primary ? [f.primary] : []), ...f.secondary];

let combos = 0;
for (const status of STATUSES) for (const costStatus of COST) for (const isExchange of BOOL) for (const isCancelled of BOOL)
for (const isPriority of BOOL) for (const origin of ['walk_in', undefined]) for (const scheduledShipDate of [undefined, '2026-11-10']) {
  combos++;
  const t: any = { id: 'T', status, costStatus, isExchange, isCancelled, isPriority, isWarranty: isPriority, origin, scheduledShipDate, productName: 'Unit', totalCost: 100000 };
  const label = JSON.stringify({ status, costStatus, isExchange, isCancelled, isPriority, origin, scheduledShipDate });
  const flow = getTicketFlowActions(t, { storeName: 'Toko' });
  const actions = all(flow);

  const ids = actions.map(a => a.id);
  check(new Set(ids).size === ids.length, `Aksi dobel ${ids}: ${label}`);
  for (const a of actions) {
    if (a.effect.kind === 'status') check(!LEGACY.includes(a.effect.action), `Target status lama: ${label}`);
  }
  // Tukar Baru cuma bisa diproses dari tahap ini; alur kirim setelahnya tetap butuh serah terima.
  if (isExchange && ['Completed', 'Void', 'Ready to Pickup', 'Ready to Ship'].includes(status)) {
    check(!ids.some(i => ['ready-pickup', 'ready-ship', 'handover'].includes(i)), `Tukar Baru masuk alur biasa ${ids}: ${label}`);
  }
  if (status === 'Waiting Sparepart') {
    check(!actions.some(a => a.effect.kind === 'status' && a.effect.action === 'In Repair'), `Sparepart tiba lompat ke In Repair: ${label}`);
  }
  if (status === 'Ready to Pickup' && !isExchange) {
    check(ids.includes('handover'), `Serah terima hilang ${ids}: ${label}`);
  }
  if (isCancelled) check(ids.includes('restore'), `Pulihkan hilang ${ids}: ${label}`);

  const readOnly = all(getTicketFlowActions(t, { storeName: 'Toko', readOnly: true }));
  check(readOnly.every(a => FRONTLINER.includes(a.id)), `Frontliner dapat aksi terlarang ${readOnly.map(a => a.id)}: ${label}`);
}

// Toggle Prioritas/Garansi nggak boleh mengubah biaya (lihat invariant I5 stress-service-flow).
const paid = { status: 'Ready to Pickup', totalCost: 500000 };
check(isZeroCostTicket(paid) === isZeroCostTicket({ ...paid, isPriority: true, isWarranty: true }), 'Toggle garansi mengubah nominal');

// Transisi.
const agent = { name: 'Staf', email: 'staf@x.id', uid: 'u1' };
const stamp = (f: Record<string, any>, k: string) => f[k] !== undefined;
for (const [from, extra] of [['Consultation', {}], ['Completed', {}], ['Void', { voidCheck: true }]] as const) {
  check(stamp(buildTransitionFields({ status: from, ...extra }, 'Closed', agent), 'closedAt'), `closedAt hilang dari ${from}`);
}
const voidFlow = all(getTicketFlowActions({ id: 'TV', status: 'Void', voidCheck: true, productName: 'Unit' }, { storeName: 'Toko' }));
check(voidFlow.some(a => a.id === 'ready-pickup') && voidFlow.some(a => a.id === 'ready-ship') && voidFlow.some(a => a.id === 'archive'), 'Status Void harus punya aksi Siap Ambil / Siap Kirim / Arsip');
const backVoid = all(getTicketFlowActions({ id: 'TV', status: 'Ready to Pickup', voidCheck: true }, { storeName: 'Toko' })).find(a => a.id === 'back-to-completed');
check(backVoid?.effect.kind === 'status' && backVoid.effect.action === 'Void', 'Mundur dari Ready pada tiket Void harus kembali ke Void');
const revertVoid = buildTransitionFields({ status: 'Void', voidCheck: true }, 'On Check', agent);
check(revertVoid.voidCheck === false && revertVoid.partDiscontinued === false, 'Mundur dari Void ke On Check wajib bersihkan flag Void');
const reopenedVoid = buildTransitionFields({ status: 'Closed', voidCheck: true }, 'In Queue', agent);
check(reopenedVoid.voidCheck === false, 'Buka kembali tiket arsip Void harus membersihkan voidCheck');
const cancelledTicket = { status: 'Ready to Pickup', isCancelled: true };
check(resolveTargetStatus(cancelledTicket, 'Closed') === 'Cancelled', 'Tiket batal harus tutup sebagai Cancelled');
const closedCancelled = buildTransitionFields(cancelledTicket, 'Cancelled', agent);
check(stamp(closedCancelled, 'closedAt') && closedCancelled.closedByEmail === 'staf@x.id', 'closedBy hilang pada tiket Cancelled');
const sparepart = buildTransitionFields({ status: 'Waiting Sparepart', waitingSparepartStartedAt: new Date() }, 'Approved - Ready to Repair', agent);
check(stamp(sparepart, 'sparepartArrivedAt') && stamp(sparepart, 'waitingSparepartMs'), 'Sparepart tiba: stempel/waktu tunggu hilang');
const toTech = buildTransitionFields({ status: 'Waiting Approval', costStatus: 'Offer Rejected', waitingApprovalStartedAt: new Date() }, 'Cancel Perbaikan', agent);
check(stamp(toTech, 'cancelPerbaikanAt') && stamp(toTech, 'preCancel') && stamp(toTech, 'waitingApprovalMs'), 'Copot part: snapshot/stempel/waktu tunggu hilang');
const silentNoMessage = buildTransitionFields({ status: 'Completed' }, 'Closed', agent, '');
check(!stamp(silentNoMessage, 'unreadCustomer') && !stamp(silentNoMessage, 'lastMessage'), 'Aksi tanpa pesan nggak boleh nandain unread customer');
const reopened = buildTransitionFields({ status: 'Closed', isCancelled: true, requestTakeBy: 'x' }, 'In Queue', agent);
check(reopened.isCancelled === null && reopened.requestTakeBy === null, 'Buka kembali: flag lama kebawa');
check(!!transitionBlockReason({ status: 'In Repair' }, 'Completed'), 'Completed tanpa diagnosa harus ditolak');
check(!transitionBlockReason({ status: 'Ready to Pickup' }, 'Completed'), 'Mundur dari Ready jangan ditolak');

// Konfirmasi ketentuan 90 hari: cuma tiket tanpa catatan, pas diterbitkan / unit diterima.
check(needsPolicyConfirmation({ status: 'Consultation' }, 'Awaiting Device'), 'Terbitkan tiket lama wajib konfirmasi');
check(needsPolicyConfirmation({ status: 'Awaiting Device' }, 'In Queue'), 'Terima unit tiket lama wajib konfirmasi');
check(!needsPolicyConfirmation({ status: 'Consultation', unclaimedPolicyAccepted: true }, 'Awaiting Device'), 'Yang sudah setuju jangan ditanya lagi');
check(!needsPolicyConfirmation({ status: 'Awaiting Device', ticketType: 'INTERNAL_STOCK_REPAIR' }, 'In Queue'), 'Stok internal nggak punya pelanggan');
check(!needsPolicyConfirmation({ status: 'On Check' }, 'In Queue'), 'Mundur status teknisi bukan penerimaan unit');
check(!needsPolicyConfirmation({ status: 'Closed' }, 'In Queue'), 'Buka kembali arsip bukan penerimaan unit');
check(policyConfirmationFields(agent).unclaimedPolicyAcceptedVia === 'staff_confirmation' && policyConfirmationFields(agent).unclaimedPolicyAcceptedBy === 'Staf', 'Catatan konfirmasi harus menyimpan staf');

// Pesan yang memulai hitungan batas pengambilan wajib memuat ketentuannya.
for (const status of ['Completed', 'Void', 'Shipped to Store']) {
  const flow = getTicketFlowActions({ status, totalCost: 100000 }, { storeName: 'Toko' });
  const start = all(flow).find(a => a.effect.kind === 'status' && ['Ready to Pickup', 'Arrived at Store'].includes(a.effect.action));
  check(!!start && start.effect.kind === 'status' && start.effect.autoMessage.includes('90 hari'), `Pesan ${status} tanpa ketentuan 90 hari`);
}

// Filter arsip: bulan tiket dibuat, walau selesainya di bulan lain.
check(createdMonthKey({ createdAt: new Date(2026, 8, 15), completedAt: new Date(2026, 9, 2), closedAt: new Date(2026, 9, 3) }) === '2026-09', 'Bulan arsip harus dari tanggal dibuat');
check(createdMonthKey({ updatedAt: new Date(2026, 0, 5) }) === '2026-01', 'Tiket lama tanpa createdAt pakai update terakhir');
check(createdMonthKey({}) === null, 'Tiket tanpa tanggal nggak punya bulan');

// Jawaban customer soal ketentuan 90 hari.
const walkIn = { status: 'In Queue', unclaimedPolicyAcceptedVia: 'walk_in_staff' };
check(needsCustomerPolicyResponse(walkIn) && !policyResponseBlocker(walkIn, true) && !policyResponseBlocker(walkIn, false), 'Walk-In harus bisa menjawab');
check(needsCustomerPolicyResponse({ status: 'In Queue' }), 'Tiket lama harus bisa menjawab');
check(!needsCustomerPolicyResponse({ status: 'In Queue', unclaimedPolicyAcceptedVia: 'online_form' }), 'Form online jangan ditanya dua kali');
check(!needsCustomerPolicyResponse({ status: 'Closed' }) && !!policyResponseBlocker({ status: 'Closed' }, true), 'Tiket arsip nggak bisa menjawab');
const declined = { ...walkIn, customerPolicyResponse: { accepted: false } };
check(needsCustomerPolicyResponse(declined) && !policyResponseBlocker(declined, true), 'Tidak Setuju harus bisa diubah jadi Setuju');
check(!!policyResponseBlocker(declined, false), 'Tidak Setuju dua kali nggak nulis ulang');
const agreed = { ...walkIn, customerPolicyResponse: { accepted: true } };
check(!needsCustomerPolicyResponse(agreed) && !!policyResponseBlocker(agreed, false), 'Setuju bersifat final');

// Akses.
const roles: [any, boolean, boolean][] = [
  [{ role: 'SUPERADMIN' }, true, true], [{ role: 'AFTER_SALES' }, true, true], [{ role: 'ADMIN' }, true, false], [{ role: 'TECH' }, false, false],
  [{ role: 'AFTER_SALES', permissions: { frontliner: true } }, false, false], [{ role: 'ADMIN', permissions: { frontliner: true } }, false, false],
];
for (const [a, direct, chat] of roles) {
  check(canDirectSaveCost(a) === direct, `canDirectSaveCost salah: ${JSON.stringify(a)}`);
  check(canOpenChatRoom(a) === chat, `canOpenChatRoom salah: ${JSON.stringify(a)}`);
}

// NO_FAULT (Produk Aman Saat Dicek): tolak biaya tidak boleh munculkan tombol Copot Part ke teknisi.
const noFaultRejected = getTicketFlowActions(
  { id: 'T', status: 'Completed', costStatus: 'Offer Rejected', noFaultFound: true, totalCost: 50000 },
  { storeName: 'Toko' }
);
check(
  !all(noFaultRejected).some(a => a.id === 'cancel-to-tech'),
  'Unit aman (noFaultFound) dengan harga ditolak dilarang punya aksi Copot Part ke teknisi'
);
check(
  noFaultRejected.primary?.id === 'cost',
  'Unit aman dengan harga ditolak harus mengarahkan Admin ke Revisi Harga'
);

console.log(`${combos.toLocaleString('id-ID')} kombinasi tiket dicek.`);
if (failures.length) {
  console.error(`\n❌ ${failures.length} pelanggaran. Contoh:`);
  [...new Set(failures)].slice(0, 15).forEach(f => console.error(' -', f));
  process.exit(1);
}
console.log('✅ Semua aturan aksi & transisi lolos.');
