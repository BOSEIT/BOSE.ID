import { serverTimestamp } from 'firebase/firestore';
import { costFields } from '@/lib/serviceBilling';
import { buildHandoffSignal } from '@/lib/ticketHandoff';
import { buildWaitingTimeFields, type FieldValueFactory } from '@/lib/ticketTiming';

// Field yang ditulis tiap aksi biaya — dipisah dari komponen biar semua jalur
// (editor biaya, panel tiket, popup pelanggan) nulis hal yang
// sama, dan bisa dites tanpa UI (scripts/stress-service-flow.ts).

// Unit udah beres dikerjain (atau lagi/udah balik ke pelanggan) — aksi biaya apa pun
// nggak boleh mundurin status ke tahap perbaikan lagi.
export const POST_REPAIR_STATUSES = ['Completed', 'Void', 'Ready to Pickup', 'Ready to Ship', 'Shipped to Store', 'Arrived at Store', 'Shipped to Customer', 'Closed'];
const isPostRepair = (t: any) => POST_REPAIR_STATUSES.includes(t?.status);

// Gratis/bayar ditentukan PER ITEM di pengajuan harga (dicentang gratis karena garansi).
// Toggle Prioritas/Garansi cuma buat mendahulukan antrean — nggak nyentuh biaya.
const withAutoWarranty = (t: any, items: any[]) =>
  items.some(it => it.isFree) && !t?.isWarranty ? { isWarranty: true } : {};

/** Admin ngajuin harga ke pelanggan. */
export function costProposalFields(t: any, items: any[], discount: any): Record<string, any> {
  const status = isPostRepair(t) ? t.status : 'Waiting Approval';
  return {
    ...costFields(items, discount),
    costStatus: 'Awaiting Approval',
    status,
    handoffUnreadForAdmin: false,
    ...(isPostRepair(t) ? {} : { awaitingPart: isPartStillAwaited(t) }),
    ...withAutoWarranty(t, items),
    ...buildWaitingTimeFields(t, status),
  };
}

// Status yang berhenti cuma karena nunggu harga / ACC.
const PRICE_WAIT_STATUSES = ['Waiting Pricing', 'Waiting Approval'];

/**
 * Sparepart masih ditunggu? Status pindah ke 'Waiting Approval' pas harga diajukan, jadi
 * diingat di `awaitingPart`. Tiket lama belum punya penanda: dibaca dari jejak waktunya.
 */
export const isPartStillAwaited = (t: any): boolean =>
  t?.status === 'Waiting Sparepart'
  || (PRICE_WAIT_STATUSES.includes(t?.status) && !!(t?.awaitingPart ?? (t?.waitingSparepartStartedAt && !t?.sparepartArrivedAt)));

/** Admin tarik penawaran. Unit yang udah selesai dikerjain statusnya tetap. */
export function costRetractFields(t: any): Record<string, any> {
  const status = isPostRepair(t) ? t.status : 'Waiting Pricing';
  return {
    costStatus: 'Needs Pricing', status, ...buildWaitingTimeFields(t, status),
    ...(isPostRepair(t) ? {} : { awaitingPart: isPartStillAwaited(t) }),
  };
}

/** Admin/Teknisi simpan rincian biaya langsung tanpa approval pelanggan. */
export function costDirectSaveFields(t: any, items: any[], discount: any, byName = 'Admin'): Record<string, any> {
  const fields = { ...costFields(items, discount), costStatus: 'Approved', costApprovedAt: serverTimestamp(), ...withAutoWarranty(t, items) };
  // Lagi nunggu harga → sama kayak pelanggan ACC: balik ke antrean teknisi. Status lain
  // (lagi dikerjain / udah selesai) nggak digeser.
  if (!PRICE_WAIT_STATUSES.includes(t?.status)) return fields;
  const waitPart = isPartStillAwaited(t);
  const status = waitPart ? 'Waiting Sparepart' : 'Approved - Ready to Repair';
  return {
    ...fields,
    status,
    ...buildWaitingTimeFields(t, status),
    ...buildHandoffSignal({
      target: waitPart ? 'ADMIN' : 'TECH',
      byRole: 'ADMIN',
      byName,
      note: waitPart ? 'Biaya disimpan Admin · Menunggu sparepart' : 'Biaya disimpan Admin · Siap repair',
      timestampValue: serverTimestamp(),
    }),
  };
}

/** Pelanggan setuju / tolak penawaran biaya. */
export function customerDecisionFields(t: any, approved: boolean, fv?: FieldValueFactory): Record<string, any> {
  const ts = fv ? fv.serverTimestamp() : serverTimestamp();
  const customerName = t?.userName || 'Pelanggan';
  if (!approved) {
    return {
      costStatus: 'Offer Rejected',
      ...buildHandoffSignal({
        target: 'ADMIN',
        byRole: 'CUSTOMER',
        byName: customerName,
        note: 'Pelanggan menolak penawaran biaya',
        timestampValue: ts,
      }),
    };
  }
  const postRepair = isPostRepair(t);
  const waitPart = !postRepair && isPartStillAwaited(t);
  const status = postRepair ? t.status : waitPart ? 'Waiting Sparepart' : 'Approved - Ready to Repair';
  const items = (t?.costDetails || []).map((i: any) => ({ ...i, isApproved: true }));
  return {
    ...costFields(items, t?.costDiscount),
    costStatus: 'Approved',
    costApprovedAt: ts,
    status,
    ...buildWaitingTimeFields(t, status, fv),
    ...buildHandoffSignal({
      target: postRepair || waitPart ? 'ADMIN' : 'TECH',
      byRole: 'CUSTOMER',
      byName: customerName,
      note: postRepair ? 'Biaya disetujui pelanggan · Set Ready' : waitPart ? 'Biaya disetujui pelanggan · Menunggu sparepart' : 'Biaya disetujui pelanggan · Siap repair',
      timestampValue: ts,
    }),
  };
}
