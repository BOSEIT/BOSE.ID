/** Aturan "Tutup Tiket" cepat/massal untuk unit yang sudah diterima customer tapi lupa ditutup. */
import { billedTotal, isCancelledTicket } from '@/lib/serviceBilling';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Ticket = Record<string, any>;

export const QUICK_CLOSE_STATUSES = [
  'Ready to Pickup',
  'Cancelled - Pending Payment',
  'Shipped to Customer',
  'Ready to Ship',
  'Shipped to Store',
  'Arrived at Store',
];

export type PayMethod = 'CASH' | 'TRANSFER';

/** Sisa tagihan. Sesi DOKU yang masih menggantung tetap dianggap belum lunas. */
export function closingBill(t: Ticket) {
  const total = Math.max(0, billedTotal(t));
  const paidFlag = Boolean(t.paymentConfirmed || t.paymentStatus === 'PAID' || t.cancelFeePaid || t.dokuPayment?.status === 'PAID');
  const recorded = Math.max(0, Number(t.paymentConfirmedAmount) || 0);
  const paid =
    isCancelledTicket(t) && t.cancelFeePaid
      ? total
      : paidFlag || t.paymentStatus === 'PARTIAL'
      ? recorded || (paidFlag ? total : 0)
      : 0;
  return { total, outstanding: Math.max(0, total - paid) };
}

/** Alasan tiket tidak boleh ditutup cepat. `payment` = bisa ditutup asal cara bayarnya dicatat. */
export function quickCloseBlock(t: Ticket, method?: PayMethod): { kind: 'status' | 'exchange' | 'doku' | 'payment'; reason: string } | null {
  if (!QUICK_CLOSE_STATUSES.includes(String(t.status))) return { kind: 'status', reason: `Status ${t.status} tidak bisa ditutup cepat` };
  if (t.isExchange) return { kind: 'exchange', reason: 'Tukar unit baru: selesaikan lewat tombol Proses (perlu SN pengganti)' };
  if (closingBill(t).outstanding > 0) {
    if (t.dokuPayment?.status === 'PENDING') return { kind: 'doku', reason: 'Ada pembayaran DOKU menggantung: cek lewat tombol Proses' };
    if (!method) return { kind: 'payment', reason: 'Belum dibayar: pilih cara bayar yang sudah diterima' };
  }
  return null;
}

export const quickCloseStatus = (t: Ticket) => (isCancelledTicket(t) ? 'Cancelled' : 'Closed');
