import { costFields } from '@/lib/serviceBilling';
import { buildWaitingTimeFields, type FieldValueFactory } from '@/lib/ticketTiming';

// Field yang ditulis tiap aksi biaya — dipisah dari komponen biar semua jalur
// (editor biaya, panel tiket, popup pelanggan) nulis hal yang
// sama, dan bisa dites tanpa UI (scripts/stress-service-flow.ts).

// Unit udah beres dikerjain (atau lagi/udah balik ke pelanggan) — aksi biaya apa pun
// nggak boleh mundurin status ke tahap perbaikan lagi.
export const POST_REPAIR_STATUSES = ['Completed', 'Ready to Pickup', 'Ready to Ship', 'Shipped to Store', 'Arrived at Store', 'Shipped to Customer', 'Closed'];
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
    ...withAutoWarranty(t, items),
    ...buildWaitingTimeFields(t, status),
  };
}

/** Admin/Teknisi simpan rincian biaya langsung tanpa approval pelanggan. */
export function costDirectSaveFields(t: any, items: any[], discount: any): Record<string, any> {
  return { ...costFields(items, discount), costStatus: 'Approved', ...withAutoWarranty(t, items) };
}

/** Pelanggan setuju / tolak penawaran biaya. */
export function customerDecisionFields(t: any, approved: boolean, fv?: FieldValueFactory): Record<string, any> {
  if (!approved) return { costStatus: 'Offer Rejected' };
  const status = isPostRepair(t) ? t.status : 'Approved - Ready to Repair';
  const items = (t?.costDetails || []).map((i: any) => ({ ...i, isApproved: true }));
  return { ...costFields(items, t?.costDiscount), costStatus: 'Approved', status, ...buildWaitingTimeFields(t, status, fv) };
}
