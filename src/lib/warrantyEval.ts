/** Aturan cek garansi dari data penjualan Accurate. Murni (tanpa Firestore) supaya bisa dites. */
/** Dipakai kalau masa garansi barangnya tidak diketahui. */
export const WARRANTY_MONTHS = 12;

/** Masa garansi per produk dari menu Produk aplikasi Penawaran, mis. "5 tahun". */
export type WarrantyProduct = { sku: string; name: string; warranty: string };

export type SaleRecord = {
  company: string; // PAI | SIM
  kind: string; // DO | SI
  number: string;
  date: string; // YYYY-MM-DD
  customer: string;
  itemNo?: string; // kode barang Accurate
  itemName: string;
  warehouse: string;
};

export type WarrantyResult = {
  status: 'ACTIVE' | 'EXPIRED' | 'NOT_FOUND';
  sale: SaleRecord | null;
  until: string | null; // hari terakhir garansi
  term: string | null; // masa garansi yang dipakai menghitung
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

// SKU gabungan "829682-0110 / 829682-0120" dicocokkan per bagian.
const codes = (sku: string) => sku.toUpperCase().split('/').map((s) => s.trim()).filter(Boolean);
const nameKey = (name: string) => name.toUpperCase().replace(/\b(BOSE|PSD)\b|®/g, ' ').replace(/[^A-Z0-9+]+/g, ' ').trim();

export function findTerm(products: WarrantyProduct[], item: { itemNo?: string; itemName?: string }): string | null {
  const want = codes(item.itemNo ?? '');
  const name = nameKey(item.itemName ?? '');
  const hit = products.find((p) => codes(p.sku).some((c) => want.includes(c))) ?? (name ? products.find((p) => nameKey(p.name) === name) : undefined);
  return hit?.warranty ?? null;
}

/** `replacedFrom` = SN asal bila unit yang dicek adalah unit pengganti. `today` = YYYY-MM-DD (WIB). */
/** `products` = null berarti data masa garansi gagal diambil. */
export function evaluateWarranty(records: SaleRecord[], today: string, replacedFrom?: string, products: WarrantyProduct[] | null = null): WarrantyResult {
  if (!records.length) {
    return { status: 'NOT_FOUND', sale: null, until: null, term: null, notes: ['Belum tentu non-garansi: cek bukti pembelian customer.'] };
  }
  const sorted = [...records].sort((a, b) => b.date.localeCompare(a.date));
  const sale = sorted[0];
  const term = products && findTerm(products, sale);
  // "2 tahun (transduser 5 tahun)": angka pertama yang menentukan status.
  const years = Number(term?.match(/\d+/)?.[0]);
  const until = addMonths(sale.date, years ? years * 12 : WARRANTY_MONTHS);
  const notes: string[] = [];
  if (!products) notes.push('Data masa garansi produk tidak bisa diambil, dipakai 1 tahun. Cek lagi sebelum memutuskan.');
  else if (!term) notes.push('Masa garansi barang ini belum ada di data produk, dipakai 1 tahun. Cek ketentuannya sebelum memutuskan.');
  else if (/transduser/i.test(term)) notes.push(`Garansi ${term}: cek bagian mana yang rusak.`);
  if (replacedFrom) notes.push(`Unit pengganti: garansi mengikuti pembelian unit awal (SN ${replacedFrom}).`);
  if (BUSINESS.test(sale.customer)) notes.push('Dijual ke badan usaha/toko: cek bukti beli customer, tanggalnya bisa berbeda.');
  if (sorted.length > 1) notes.push(`SN muncul di ${sorted.length} dokumen penjualan; dipakai yang terbaru. Cek riwayat retur/tukar.`);
  return { status: today <= until ? 'ACTIVE' : 'EXPIRED', sale, until, term: term || null, notes };
}
