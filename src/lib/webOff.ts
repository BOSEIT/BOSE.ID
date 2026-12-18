/**
 * Aturan jual di web, disimpan di products/{id}:
 *  - webOff: warna yang dimatikan (tetap tampil, tidak bisa dibeli)
 *  - webHidden: produk disembunyikan dari web
 * Angka stok tidak disentuh dan kasir toko tetap bisa menjual.
 */
type StockData = {
  webOff?: unknown;
  webHidden?: unknown;
  unlimitedStock?: unknown;
  stocks?: Record<string, Record<string, number>>;
  serialNumbersRegistry?: Record<string, Record<string, { status?: string }[]>>;
} | null | undefined;

/** Batas minimum stok agar produk bisa dibeli di web (< 2 dianggap sold-out di web; kasir/POS tidak terpengaruh). */
export const WEB_MIN_STOCK = 2;

export const offColors = (data: StockData): string[] => (Array.isArray(data?.webOff) ? (data.webOff as string[]) : []);

export const isOffOnWeb = (data: StockData, color?: string) =>
  Boolean(data?.webHidden) || offColors(data).includes(color || 'Standard');

/** Stok yang bisa dijual di seluruh toko, dihitung sama dengan halaman produk. */
export function availableQty(data: StockData, storeIds: string[], color?: string): number {
  if (data?.unlimitedStock) return Infinity;
  const c = color || 'Standard';
  return storeIds.reduce((sum, id) => {
    const ready = (data?.serialNumbersRegistry?.[id]?.[c] ?? []).filter((x) => x.status === 'READY_FOR_SALE').length;
    return sum + (ready || Math.max(0, data?.stocks?.[id]?.[c] ?? 0));
  }, 0);
}
