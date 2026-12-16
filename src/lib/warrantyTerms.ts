import type { WarrantyProduct } from '@/lib/warrantyEval';

const BASE = process.env.SERIAL_PENAWARAN_URL || process.env.PENAWARAN_URL || 'https://penawaran-app-alpha.vercel.app';
const TTL = 10 * 60_000;
let cache: { at: number; products: WarrantyProduct[] } | null = null;

/** Masa garansi per produk dari aplikasi Penawaran. null = gagal dan belum punya salinan. */
export async function warrantyProducts(): Promise<WarrantyProduct[] | null> {
  if (cache && Date.now() - cache.at < TTL) return cache.products;
  try {
    const res = await fetch(`${BASE}/api/bose/warranty`, {
      headers: { Authorization: `Bearer ${process.env.SERIAL_LINK_SECRET || process.env.BOSE_LINK_SECRET}` },
      cache: 'no-store',
      signal: AbortSignal.timeout(15_000),
    });
    const data = await res.json();
    if (!res.ok || !data.ok) throw new Error(data.error || `HTTP ${res.status}`);
    cache = { at: Date.now(), products: data.products };
  } catch (e) {
    console.error('[garansi] gagal mengambil masa garansi produk', e);
  }
  return cache?.products ?? null;
}
