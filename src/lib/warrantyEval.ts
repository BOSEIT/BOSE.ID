/** Aturan cek garansi dari data penjualan Accurate. Murni (tanpa Firestore) supaya bisa dites. */
export const WARRANTY_MONTHS = 12;

export type SaleRecord = {
  company: string; // PAI | SIM
  kind: string; // DO | SI
  number: string;
  date: string; // YYYY-MM-DD
  customer: string;
  itemName: string;
  warehouse: string;
};

export type WarrantyResult = {
  status: 'ACTIVE' | 'EXPIRED' | 'NOT_FOUND';
  sale: SaleRecord | null;
  until: string | null; // hari terakhir garansi
  notes: string[]; // hal yang harus dicek staf sebelum memutuskan
};

export const normalizeSerial = (s: string) => s.replace(/\s+/g, '').toUpperCase();

// Pembeli berbentuk usaha: tanggal Accurate = tanggal jual ke dia, belum tentu ke pemakai.
const BUSINESS = /\b(PT|CV|UD|TB|TOKO|STORE|SHOP|DEALER|DISTRIBUTOR)\b/i;

export function addMonths(iso: string, months: number): string {
  const [y, m, d] = iso.split('-').map(Number);
  const lastDay = new Date(Date.UTC(y, m - 1 + months + 1, 0)).getUTCDate();
  return new Date(Date.UTC(y, m - 1 + months, Math.min(d, lastDay))).toISOString().slice(0, 10);
}

/** `replacedFrom` = SN asal bila unit yang dicek adalah unit pengganti. `today` = YYYY-MM-DD (WIB). */
export function evaluateWarranty(records: SaleRecord[], today: string, replacedFrom?: string): WarrantyResult {
  if (!records.length) {
    return { status: 'NOT_FOUND', sale: null, until: null, notes: ['Belum tentu non-garansi: cek bukti pembelian customer.'] };
  }
  const sorted = [...records].sort((a, b) => b.date.localeCompare(a.date));
  const sale = sorted[0];
  const until = addMonths(sale.date, WARRANTY_MONTHS);
  const notes: string[] = [];
  if (replacedFrom) notes.push(`Unit pengganti: garansi mengikuti pembelian unit awal (SN ${replacedFrom}).`);
  if (BUSINESS.test(sale.customer)) notes.push('Dijual ke badan usaha/toko: cek bukti beli customer, tanggalnya bisa berbeda.');
  if (sorted.length > 1) notes.push(`SN muncul di ${sorted.length} dokumen penjualan; dipakai yang terbaru. Cek riwayat retur/tukar.`);
  return { status: today <= until ? 'ACTIVE' : 'EXPIRED', sale, until, notes };
}
