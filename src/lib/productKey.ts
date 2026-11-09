/**
 * ID dokumen products/{id} dari item keranjang/pesanan. ID item = "{sanityId}-{warna}",
 * dan ID Sanity sebagian berbentuk UUID (pakai "-"), jadi warna dipotong dari belakang —
 * bukan split('-')[0] yang memotong UUID jadi "9044a3e8".
 */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

export function baseProductId(item: { id?: string | null; productId?: string | null; color?: string | null }): string {
  if (item.productId) return item.productId;
  const id = item.id ?? '';
  if (item.color && id.endsWith(`-${item.color}`)) return id.slice(0, -(item.color.length + 1));
  const uuid = id.match(UUID);
  if (uuid) return uuid[0];
  return id.split('-')[0];
}
