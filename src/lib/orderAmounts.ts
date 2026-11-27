/** Harga produk SUDAH termasuk PPN: pajak hanya rincian dari total, tidak pernah ditambahkan. */
export const includedTax = (gross: number, rate = 11) => Math.round(gross - gross / (1 + rate / 100));

/**
 * Subtotal barang = jumlah harga × qty. Dipakai struk, invoice, dan email nota; tidak dihitung
 * mundur dari total supaya benar juga untuk order POS lama yang totalnya sempat ditambah PPN.
 */
export const itemsSubtotal = (items: { price?: number; quantity?: number }[] | undefined) =>
  (items ?? []).reduce((sum, i) => sum + (Number(i.price) || 0) * (Number(i.quantity) || 0), 0);
