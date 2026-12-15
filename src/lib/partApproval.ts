import { serverTimestamp } from 'firebase/firestore';

// ACC sparepart oleh Warehouse — part yang ditag teknisi (neededSpareparts) wajib
// di-ACC warehouse dulu sebelum tiket lanjut ke tahap berikutnya. Warehouse cuma bisa
// ACC (stok langsung terpotong, lihat api/sparepart/approve) atau tandai "Stok Kosong"
// — nggak ada tombol tolak, biar alurnya jalan cepat.
//
// Field di tiket:
//   partApproval          — permintaan yang lagi berjalan { status, items, ... }
//                           status: PENDING | OUT_OF_STOCK | APPROVED
//   partApprovalPending   — true selama PENDING/OUT_OF_STOCK (buat query & gate)
//   partApprovedItems     — akumulasi semua part yang sudah di-ACC (stok sudah kepotong)

export type PartTag = { sparepartId: string; name: string; qty?: number };

export const isPartApprovalPending = (t: any) => !!t?.partApprovalPending;

// Field tambahan buat updateDoc tiap kali teknisi nyimpen tag sparepart. Yang
// diminta cuma part yang BELUM pernah di-ACC — tag ulang part yang sama nggak
// bikin permintaan baru (dan nggak motong stok dua kali).
export function partApprovalFieldsFor(ticket: any, parts: PartTag[] | undefined, agent: any): Record<string, any> {
  const approvedIds = new Set((ticket?.partApprovedItems || []).map((p: PartTag) => p.sparepartId));
  const pendingNew = (parts || []).filter(p => !approvedIds.has(p.sparepartId));

  if (pendingNew.length === 0) {
    // Tag yang belum di-ACC dihapus semua sama teknisi — batalkan permintaannya.
    return isPartApprovalPending(ticket) ? { partApproval: null, partApprovalPending: false } : {};
  }

  const sameAsCurrent = isPartApprovalPending(ticket)
    && JSON.stringify((ticket.partApproval?.items || []).map((p: PartTag) => p.sparepartId).sort())
      === JSON.stringify(pendingNew.map(p => p.sparepartId).sort());
  if (sameAsCurrent) return {};

  return {
    partApproval: {
      status: 'PENDING',
      items: pendingNew.map(p => ({ sparepartId: p.sparepartId, name: p.name, qty: p.qty || 1 })),
      requestedByName: agent?.name || agent?.email || 'Teknisi',
      requestedByEmail: agent?.email || null,
      requestedAt: serverTimestamp(),
    },
    partApprovalPending: true,
  };
}

// Pesan error kalau aksi ini harus nunggu ACC warehouse dulu, null kalau boleh jalan.
// Yang ditahan: mulai perbaikan, dan Set Ready dari Completed (jalur normal). Alur
// batal/pengembalian unit nggak ditahan — unitnya nggak jadi pakai part.
export function partApprovalGate(ticket: any, action: string): string | null {
  if (!isPartApprovalPending(ticket) || ticket?.isCancelled || ticket?.voidCheck || ticket?.status === 'Void' || ticket?.partDiscontinued) return null;
  const blocks = action === 'In Repair'
    || (['Ready to Pickup', 'Ready to Ship', 'Shipped to Store'].includes(action) && ['On Check', 'In Repair', 'Completed'].includes(ticket?.status));
  if (!blocks) return null;
  return ticket.partApproval?.status === 'OUT_OF_STOCK'
    ? 'Sparepart ditandai STOK KOSONG oleh warehouse — tunggu warehouse ACC setelah stok masuk.'
    : 'Menunggu ACC sparepart dari warehouse. Tiket bisa lanjut begitu warehouse ACC.';
}
