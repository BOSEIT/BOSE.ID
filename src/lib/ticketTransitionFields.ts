import { serverTimestamp } from 'firebase/firestore';
import { partApprovalGate } from '@/lib/partApproval';
import { buildWaitingTimeFields } from '@/lib/ticketTiming';
import { cancelFlagsForTransition } from '@/lib/ticketCancel';
import { buildHandoffSignal, isUnpricedTicket } from '@/lib/ticketHandoff';
import { pickupMethodFields } from '@/lib/ticketReady';
import { UNCLAIMED_POLICY_VERSION } from '@/lib/unclaimedPolicy';

// Satu-satunya definisi "field apa aja yang berubah pas status tiket pindah". Dulu ada
// versi sendiri di Kanban, Quick Chat, dan Chat Room yang hasilnya saling beda (closedAt
// nggak kecatat, waktu tunggu nggak kehitung, dsb). Sengaja tanpa akses Firestore biar
// bisa dites langsung di scripts/stress-service-flow.ts.

export const ARCHIVE_STATUSES = ['Closed', 'Cancelled'];

// Tiket batal yang unitnya udah diserahkan balik ditutup sebagai 'Cancelled', bukan 'Closed'.
export const resolveTargetStatus = (ticket: any, requested: string): string =>
  requested === 'Closed' && ticket?.isCancelled ? 'Cancelled' : requested;

export function transitionBlockReason(ticket: any, action: string): string | null {
  const partGate = partApprovalGate(ticket, action);
  if (partGate) return partGate;
  if (ticket?.status === 'Completed' && ['Ready to Pickup', 'Ready to Ship', 'Shipped to Store'].includes(action) && isUnpricedTicket(ticket)) {
    return 'Harga belum beres — ajukan atau simpan biayanya dulu.';
  }
  // Mundur dari Ready ke Completed nggak perlu diisi ulang — diagnosanya udah lewat tahap ini.
  const isBackFromReady = ['Ready to Pickup', 'Ready to Ship'].includes(ticket?.status);
  if (action === 'Completed' && !isBackFromReady && !ticket?.techNotes?.trim() && !ticket?.voidCheck && !ticket?.partDiscontinued && !ticket?.noFaultFound) {
    return 'Diagnosa teknisi wajib diisi sebelum menandai selesai!';
  }
  return null;
}

export function buildTransitionFields(ticket: any, action: string, agent: any, autoMessage?: string): Record<string, any> {
  const actorName = agent?.name || agent?.email || 'Staff';
  const fields: Record<string, any> = {
    status: action,
    updatedAt: serverTimestamp(),
    ...buildWaitingTimeFields(ticket, action),
    ...cancelFlagsForTransition(ticket, action, actorName),
    ...pickupMethodFields(action),
  };

  if (autoMessage) {
    fields.unreadCustomer = true;
    fields.lastMessage = autoMessage;
  }

  if (action === 'In Transit to Center') {
    fields.deviceShippedAt = serverTimestamp();
    fields.inTransitAt = serverTimestamp();
  }
  if (action === 'Shipped to Store') {
    fields.shippedToStoreAt = serverTimestamp();
    if (!ticket?.destinationStoreId && ticket?.location) {
      fields.destinationStoreId = ticket.location;
    }
  }
  // Mundur dari meja teknisi ke antrean: lepaskan pemegangnya, supaya bisa diambil lagi.
  if (action === 'In Queue' && ['On Check', 'In Repair', 'Waiting Sparepart', 'Approved - Ready to Repair'].includes(ticket?.status)) {
    Object.assign(fields, { agentEmail: null, agentName: null, requestTakeBy: null, requestTakeName: null, requestTakeStatus: null });
  }
  // Mundur dari Menunggu Part ke pengecekan: permintaan harga ikut ditarik, After Sales tidak lagi pegang bola.
  if (ticket?.status === 'Waiting Sparepart' && ['On Check', 'In Queue'].includes(action) && ticket?.costStatus === 'Needs Pricing') {
    fields.costStatus = null;
  }
  // Waktu masuk area teknis & serah terima Front Desk — dipakai SLA timer teknisi.
  if (action === 'In Queue') {
    if (!ticket?.firstQueuedAt) fields.firstQueuedAt = serverTimestamp();
    fields.techQueuedAt = serverTimestamp();
    fields.deviceArrivedAt = serverTimestamp();
    fields.deviceReceivedBy = agent?.name || agent?.email || 'Front Desk';
  }
  if (ticket?.status === 'Waiting Sparepart' && action === 'Approved - Ready to Repair') {
    fields.sparepartArrivedAt = serverTimestamp();
    fields.sparepartArrivedBy = actorName;
  }
  if (action === 'Cancel Perbaikan') {
    fields.cancelPerbaikanAt = serverTimestamp();
    fields.cancelPerbaikanBy = actorName;
  }
  if (action === 'Void') {
    fields.voidCheck = true;
    fields.partDiscontinued = false;
    fields.noFaultFound = false;
    if (!ticket?.completedAt) fields.completedAt = serverTimestamp();
    if (!ticket?.checkPhaseEndedAt) fields.checkPhaseEndedAt = serverTimestamp();
    Object.assign(fields, { costStatus: null, costDetails: [], totalCost: 0, repairCost: 0, costDiscount: 0 });
  }
  if (
    ['In Queue', 'On Check', 'In Repair'].includes(action) &&
    (ticket?.status === 'Void' || ticket?.voidCheck || ticket?.partDiscontinued || ticket?.noFaultFound)
  ) {
    Object.assign(fields, { voidCheck: false, partDiscontinued: false, noFaultFound: false });
  }
  // Dipakai Team Performance & dashboard After Sales.
  if (ARCHIVE_STATUSES.includes(action)) {
    fields.closedAt = serverTimestamp();
    fields.closedByEmail = agent?.email || agent?.uid || null;
    fields.closedByName = agent?.name || agent?.email?.split('@')[0] || agent?.uid || null;
  }
  // Buka kembali tiket arsip — flag batal & "Request Ambil Duluan" lama jangan kebawa,
  // nanti penutupnya salah jadi 'Cancelled' atau nyangkut di "Menunggu ACC Admin".
  if (ARCHIVE_STATUSES.includes(ticket?.status) && !ARCHIVE_STATUSES.includes(action)) {
    Object.assign(fields, {
      isCancelled: null, cancelFee: null, cancelFeePaid: null,
      requestTakeBy: null, requestTakeName: null, requestTakeStatus: null,
      voidCheck: false, partDiscontinued: false, noFaultFound: false,
    });
  }

  // Sinyal handoff realtime agar tim penerima langsung notice tiket mana yang baru berubah.
  if (action === 'In Queue') {
    Object.assign(fields, buildHandoffSignal({
      target: 'TECH',
      byRole: 'ADMIN',
      byName: actorName,
      note: 'Unit masuk antrean Service Center',
      timestampValue: serverTimestamp(),
    }));
  } else if (action === 'Approved - Ready to Repair') {
    Object.assign(fields, buildHandoffSignal({
      target: 'TECH',
      byRole: 'ADMIN',
      byName: actorName,
      note: ticket?.status === 'Waiting Sparepart' ? 'Sparepart tiba · Siap repair' : 'Biaya di-ACC · Siap repair',
      timestampValue: serverTimestamp(),
    }));
  } else if (action === 'Cancel Perbaikan') {
    Object.assign(fields, buildHandoffSignal({
      target: 'TECH',
      byRole: 'ADMIN',
      byName: actorName,
      note: 'Dibatalkan After Sales · Copot part',
      timestampValue: serverTimestamp(),
    }));
  } else if (ticket?.status === 'Cancel Perbaikan' && ['Ready to Pickup', 'Ready to Ship'].includes(action)) {
    Object.assign(fields, buildHandoffSignal({
      target: 'ADMIN',
      byRole: 'TECH',
      byName: actorName,
      note: 'Part selesai dicopot · Siap serah terima',
      timestampValue: serverTimestamp(),
    }));
  } else if (['On Check', 'In Repair'].includes(action)) {
    fields.handoffUnreadForTech = false;
  } else {
    fields.handoffUnreadForAdmin = false;
  }

  return fields;
}

// Catatan otomatis ke chat internal staf per transisi tertentu.
export function transitionInternalNote(ticket: any, action: string, agent: any, storeName: string): string | null {
  const actor = agent?.name || agent?.email?.split('@')[0] || 'Staff';
  if (action === 'In Queue') {
    return `📦 [UNIT TIBA DI SERVICE CENTER] Perangkat fisik ${ticket?.productName || 'unit'} (asal: ${storeName || 'Cabang'}) telah diterima oleh Front Desk (${actor}) dan diserahkan ke Area Service (Status: In Queue / Antrean Teknisi).`;
  }
  if (ticket?.status === 'Waiting Sparepart' && action === 'Approved - Ready to Repair') {
    return `[SPAREPART TIBA] Sparepart sudah diterima di Service Center oleh ${actor}. Tiket siap dikerjakan oleh teknisi.`;
  }
  if (action === 'Cancel Perbaikan') {
    return `[CANCEL PERBAIKAN] Pelanggan menolak penawaran biaya. Mohon teknisi (${ticket?.agentName || 'Teknisi'}) mencopot sparepart yang sudah dipasang dan mengembalikan unit ke kondisi semula.`;
  }
  if (ticket?.status === 'Cancel Perbaikan' && action === 'Ready to Pickup') {
    return `[PART SELESAI DICOPOT] Sparepart telah selesai dicopot oleh teknisi ${actor}. Unit telah dikembalikan ke kondisi awal dan siap diserahkan ke pelanggan.`;
  }
  return null;
}

// Tiket yang belum punya catatan setuju ketentuan unit tidak diambil (tiket lama) — staff
// wajib konfirmasi pas tiket diterbitkan atau unit diterima, biar catatannya sesuai kejadian
// dan tercatat siapa yang mengonfirmasi. Tiket lama nggak pernah ditandai setuju massal.
const POLICY_GATE_SOURCE_STATUSES = ['Consultation', 'Awaiting Device', 'In Transit to Center'];
const POLICY_GATE_TARGET_STATUSES = ['Awaiting Device', 'In Queue'];

export const needsPolicyConfirmation = (ticket: any, action: string): boolean =>
  !ticket?.unclaimedPolicyAccepted
  && ticket?.ticketType !== 'INTERNAL_STOCK_REPAIR'
  && POLICY_GATE_SOURCE_STATUSES.includes(ticket?.status)
  && POLICY_GATE_TARGET_STATUSES.includes(action);

export const policyConfirmationFields = (agent: any): Record<string, any> => ({
  unclaimedPolicyAccepted: true,
  unclaimedPolicyVersion: UNCLAIMED_POLICY_VERSION,
  unclaimedPolicyAcceptedVia: 'staff_confirmation',
  unclaimedPolicyAcceptedBy: agent?.name || agent?.email || null,
});
