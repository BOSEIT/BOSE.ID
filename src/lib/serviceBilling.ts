// Aturan tagihan tiket servis yang dipakai bareng oleh halaman invoice, email invoice,
// export Excel/XERO, dan dashboard — dulu tiap tempat ngitung sendiri-sendiri
// (urutan field beda, tanggal beda), hasilnya angka & bulan antar laporan nggak nyambung.
// Aman dipakai di client maupun server (nggak import Firebase apa pun).

const toDate = (raw: any): Date | null => {
  if (!raw) return null;
  const d = raw.toDate ? raw.toDate() : new Date(raw);
  return isNaN(d.getTime()) ? null : d;
};

// Tiket batal bisa masih di kolom Ready to Pickup/Ship (unit lagi dibalikin) dengan
// flag isCancelled — belum tentu status-nya udah 'Cancelled'.
export const isCancelledTicket = (t: any): boolean =>
  !!t?.isCancelled || String(t?.status || '').includes('Cancel');

// Tanggal yang berlaku buat metrik penyelesaian bengkel/laporan: kapan unit SELESAI
// dikerjain (completedAt), atau kapan DIBATALKAN — bukan tanggal barang masuk.
export function invoiceDateOf(t: any): Date | null {
  if (isCancelledTicket(t)) return toDate(t.cancelledAt) || toDate(t.closedAt);
  return toDate(t.completedAt) || toDate(t.closedAt);
}

// Tanggal terbit No. Invoice & tanggal tercetak di Invoice resmi: mengikuti
// tanggal BAYAR (paymentConfirmedAt / DOKU paidAt / cancelFeePaid) atau tanggal
// AMBIL / SERAH TERIMA (closedAt), BUKAN tanggal tiket dibuat atau saat baru selesai
// diperiksa teknisi. Fallback ke completedAt/cancelledAt hanya untuk tiket legacy
// sebelum cutoff Oktober 2026 agar re-export lama ke XERO tetap konsisten.
export function invoiceIssuedDateOf(t: any): Date | null {
  // Tanggal yang dipilih staf saat menerbitkan nomor selalu menang (cetakan, laporan, XERO).
  const manual = toDate(t?.invoiceDateManual);
  if (manual) return manual;

  const paidAt =
    (t?.paymentConfirmed ? toDate(t.paymentConfirmedAt) : null) ||
    ((t?.paymentConfirmed || t?.dokuPayment?.status === 'PAID')
      ? toDate(t?.dokuPayment?.paidAtIso || t?.dokuPayment?.paidAt)
      : null) ||
    (isCancelledTicket(t) && t?.cancelFeePaid
      ? toDate(t.cancelFeePaidAt || t.paymentConfirmedAt)
      : null);
  if (paidAt) return paidAt;

  const pickedUpAt = toDate(t?.closedAt);
  if (pickedUpAt) return pickedUpAt;

  const legacyDate = invoiceDateOf(t);
  if (legacyDate && legacyDate.getTime() < INVOICE_NUMBER_CUTOFF.getTime()) {
    return legacyDate;
  }
  return null;
}

// "YYYY-MM" dari tanggal invoice (zona waktu browser), cocok sama <input type="month">.
export function invoiceMonthKey(t: any): string | null {
  const d = invoiceDateOf(t);
  return d ? `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}` : null;
}

export function invoiceIssuedMonthKey(t: any): string | null {
  const d = invoiceIssuedDateOf(t);
  return d ? `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}` : null;
}

// "YYYY-MM" dari tanggal tiket dibuat — tiket lama tanpa createdAt pakai update terakhir.
export function createdMonthKey(t: any): string | null {
  const raw = t?.createdAt || t?.updatedAt;
  if (!raw) return null;
  const d = raw.toDate ? raw.toDate() : new Date(raw);
  return isNaN(d.getTime()) ? null : `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

const itemQty = (it: any) => Math.max(1, parseInt(String(it?.quantity ?? it?.qty ?? 1), 10) || 1);
const itemPrice = (it: any) => Math.max(0, Number(it?.price) || 0);

// Satu-satunya rumus nominal biaya dari rincian item — dipakai semua form biaya
// (ajukan harga, simpan langsung, edit di detail tiket, toggle garansi) DAN semua
// pembaca (invoice, email, XERO, serah terima). Dulu tiap tempat ngitung sendiri,
// jadi repairCost yang kesimpen bisa beda sama jumlah baris di invoice.
export function computeCharges(items: any[] = [], discountRaw: any = 0) {
  const list = Array.isArray(items) ? items : [];
  const fullValue = list.reduce((s, it) => s + itemPrice(it) * itemQty(it), 0);
  const chargeable = list.reduce((s, it) => s + (it?.isFree ? 0 : itemPrice(it) * itemQty(it)), 0);
  const discount = Math.min(Math.max(0, Number(discountRaw) || 0), chargeable);
  return { fullValue, chargeable, discount, total: chargeable - discount, hasFreeItem: list.some(it => !!it?.isFree) };
}

// Field biaya yang wajib ditulis bareng tiap kali costDetails berubah — repairCost &
// totalCost selalu sinkron (dulu totalCost baru ke-update pas ACC, jadi serah terima
// bisa nagih nominal lama).
export function costFields(items: any[], discountRaw: any = 0) {
  const c = computeCharges(items, discountRaw);
  return { costDetails: items, repairCost: c.total, totalCost: c.total, costDiscount: c.discount };
}

// Nominal biaya perbaikan yang ditagih. Kalau ada rincian item, dihitung dari item itu
// sendiri (bukan repairCost yang kesimpen, yang bisa basi) — jadi total di invoice
// selalu = jumlah baris - diskon. Void / Part Discontinued tanpa item = nggak ada perbaikan.
export function billedRepairAmount(t: any): number {
  if (isCancelledTicket(t)) return 0;
  const hasItems = Array.isArray(t?.costDetails) && t.costDetails.length > 0;
  if (hasItems) return computeCharges(t.costDetails, t.costDiscount).total;
  if (t?.status === 'Void' || t?.voidCheck || t?.partDiscontinued) return 0;
  return Number(t?.repairCost ?? t?.totalCost ?? t?.cost ?? 0) || 0;
}

// Total yang ditagih ke pelanggan untuk tiket ini (perbaikan, atau cancel fee kalau batal).
export function billedTotal(t: any): number {
  return isCancelledTicket(t) ? Number(t?.cancelFee) || 0 : billedRepairAmount(t);
}

// Nomor invoice SL… (bulan selesai) baru berlaku buat tiket yang selesai/batal mulai
// 1 Oktober 2026 WIB. Sebelum itu, invoice-nya udah terlanjur keluar & masuk XERO pakai
// ID tiket sebagai nomor — tetap dipakai apa adanya biar re-export bulan lama nggak
// bikin invoice dobel di XERO.
export const INVOICE_NUMBER_CUTOFF = new Date('2026-10-01T00:00:00+07:00');

export function isLegacyInvoice(t: any): boolean {
  const d = invoiceDateOf(t);
  return !!d && d.getTime() < INVOICE_NUMBER_CUTOFF.getTime();
}

// Cuma tiket yang beneran ada tagihannya (harga di-ACC, atau cancel fee) yang dapat
// nomor invoice — void / part discontinued / batal gratis nggak ngabisin urutan.
export function isBillable(t: any): boolean {
  if (isCancelledTicket(t)) return Number(t?.cancelFee) > 0;
  return t?.costStatus === 'Approved';
}

// Tanggal buat MENERBITKAN nomor invoice: tanggal bayar/ambil, atau sudah sejak biaya
// di-ACC (tagihan > 0). Laporan/XERO tetap pakai invoiceIssuedDateOf.
export function invoiceNumberDateOf(t: any, now: Date = new Date()): Date | null {
  const issued = invoiceIssuedDateOf(t);
  if (issued) return issued;
  if (isCancelledTicket(t) || t?.costStatus !== 'Approved' || billedRepairAmount(t) <= 0) return null;
  return toDate(t.costApprovedAt) || now;
}

// Nomor invoice buat ditampilin (tanpa bikin nomor baru): yang udah tersimpan, atau
// ID tiket buat invoice lama sebelum cutoff.
export function displayInvoiceNumber(t: any): string | null {
  if (t?.invoiceNumber) return t.invoiceNumber;
  if (t?.id && isBillable(t) && isLegacyInvoice(t)) return t.id;
  return null;
}

export type InvoiceLine = {
  name: string; qty: number; unitPrice: number; lineTotal: number; isFree: boolean;
  productId: string; coaCode: string;
};

export type ServiceInvoice = {
  kind: 'cancelFee' | 'cancelFree' | 'repair' | 'noCost';
  title: string;
  lines: InvoiceLine[];
  discount: number;
  total: number;
  subtotalExclPpn: number;
  ppn: number;
  isFreeTotal: boolean;          // total Rp 0 karena semua item ditanggung garansi
  hasPartialWarranty: boolean;   // sebagian item gratis, sisanya tetap ditagih
  noCostReason: 'void' | 'partDiscontinued' | 'noFault' | 'warranty' | 'free' | null;
  cancelFee: number;
  cancelFeePaid: boolean;
};

// Isi invoice servis — SATU sumber buat halaman /service-invoice, email invoice, dan
// export XERO. Semua ditentukan dari kondisi tiket saat ini, bukan riwayatnya: tiket
// yang pernah batal lalu dipulihkan, harga ditolak lalu deal, garansi dicabut, dst.
// hasilnya invoice ngikutin data terakhir.
export function buildServiceInvoice(t: any): ServiceInvoice {
  const cancelled = isCancelledTicket(t);
  const cancelFee = Math.max(0, Number(t?.cancelFee) || 0);
  const withTax = (amount: number) => {
    const ppn = Math.round(amount - amount / 1.11);
    return { ppn, subtotalExclPpn: amount - ppn };
  };
  const base = { discount: 0, isFreeTotal: false, hasPartialWarranty: false, noCostReason: null, cancelFee, cancelFeePaid: !!t?.cancelFeePaid };

  if (cancelled) {
    if (cancelFee > 0) {
      return {
        ...base, kind: 'cancelFee', title: 'Invoice Pembatalan', total: cancelFee, ...withTax(cancelFee),
        lines: [{ name: 'Biaya Pembatalan / Pengecekan Unit', qty: 1, unitPrice: cancelFee, lineTotal: cancelFee, isFree: false, productId: '', coaCode: '' }],
      };
    }
    return { ...base, kind: 'cancelFree', title: 'Invoice Pembatalan', lines: [], total: 0, ...withTax(0) };
  }

  const items: any[] = Array.isArray(t?.costDetails) ? t.costDetails : [];
  const total = billedRepairAmount(t);
  if (items.length > 0 || total > 0) {
    const c = computeCharges(items, t?.costDiscount);
    const lines: InvoiceLine[] = items.length > 0
      ? items.map(it => ({
          name: String(it?.name || ''), qty: itemQty(it), unitPrice: itemPrice(it),
          lineTotal: it?.isFree ? 0 : itemPrice(it) * itemQty(it), isFree: !!it?.isFree,
          productId: it?.productId || '', coaCode: it?.coaCode || '',
        }))
      : [{ name: 'Biaya Perbaikan', qty: 1, unitPrice: total, lineTotal: total, isFree: false, productId: '', coaCode: '' }];
    return {
      ...base, kind: 'repair', title: 'Invoice Perbaikan', lines,
      discount: items.length > 0 ? c.discount : 0, total, ...withTax(total),
      isFreeTotal: total === 0, hasPartialWarranty: total > 0 && c.hasFreeItem,
    };
  }

  const noCostReason = t?.partDiscontinued ? 'partDiscontinued' : (t?.voidCheck || t?.status === 'Void') ? 'void' : t?.noFaultFound ? 'noFault' : t?.isWarranty ? 'warranty' : 'free';
  const title = noCostReason === 'void' ? 'Laporan Pemeriksaan (Void)'
    : noCostReason === 'partDiscontinued' ? 'Laporan Service (Part Discontinued)'
    : noCostReason === 'noFault' ? 'Laporan Pengecekan (Unit Aman)'
    : 'Invoice Perbaikan';
  return { ...base, kind: 'noCost', title, lines: [], total: 0, ...withTax(0), noCostReason };
}
