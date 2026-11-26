import { billedRepairAmount } from '@/lib/serviceBilling';
import { unclaimedPolicyShort } from '@/lib/unclaimedPolicy';

// "Set Ready" dari status Completed — Front Desk yang milih unitnya diambil di sini
// atau dikirim ke toko asal (teknisi cuma serah terima hasil kerjanya sampai Completed).

export type ReadyAction = 'Ready to Pickup' | 'Ready to Ship';

// Simpan pilihan Front Desk ke pickupMethod — dipakai returnStatusFor kalau tiketnya
// nanti batal, biar pengembalian unitnya ngikutin metode yang sama.
export const pickupMethodFields = (action: string): Record<string, any> =>
  action === 'Ready to Ship' ? { pickupMethod: 'SHIP_TO_STORE' }
  : action === 'Ready to Pickup' ? { pickupMethod: 'PICKUP_HERE' }
  : {};

export function readyAutoMessage(t: any, isShip: boolean, storeName: string): string {
  // Hitungan batas pengambilan mulai dari pemberitahuan siap diambil, jadi ketentuannya ikut di sini.
  const policy = ` Ketentuan: ${unclaimedPolicyShort()}`;
  const targetStore = storeName || 'toko asal Anda';
  const pickupLocation = storeName || 'service center';
  const voidNoteText = t.techNotes ? `Hasil analisa teknisi: ${t.techNotes}.` : '';
  if (t.partDiscontinued) {
    const base = `⚠️ Sparepart yang dibutuhkan untuk perbaikan unit ini sudah tidak diproduksi/tidak tersedia.${t.partDiscontinuedNote ? ` (Part: ${t.partDiscontinuedNote})` : ''}`;
    return isShip ? `${base} Unit sedang dikemas untuk dikirim ke ${targetStore}.` : `${base} Unit siap diambil di ${pickupLocation}.${policy}`;
  }
  if (t.voidCheck || t.status === 'Void') {
    return isShip
      ? `📋 Tiket di-Void (bebas biaya). ${voidNoteText} Sedang dikemas untuk dikirim ke ${targetStore}.`
      : `📋 Tiket di-Void (bebas biaya). ${voidNoteText} Unit siap diambil di ${pickupLocation}.${policy}`;
  }
  if (t.noFaultFound) {
    const hasFee = billedRepairAmount(t) > 0;
    const prefix = hasFee
      ? `✅ Pengecekan selesai — unit dalam kondisi aman / normal.`
      : `✅ Pengecekan selesai — unit dalam kondisi aman / normal (bebas biaya).`;
    return isShip
      ? `${prefix}${voidNoteText ? ` ${voidNoteText}` : ''} Unit sedang dikemas untuk dikirim ke ${targetStore}.`
      : `${prefix}${voidNoteText ? ` ${voidNoteText}` : ''} Unit siap diambil di ${pickupLocation}.${policy}`;
  }
  return isShip
    ? `✨ Perbaikan selesai! Perangkat Anda sedang dikemas dan akan dikirimkan ke ${targetStore}.`
    : `🎉 Perangkat Anda sudah siap untuk diambil.${policy}`;
}
