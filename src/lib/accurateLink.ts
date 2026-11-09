import type { AccurateItem } from '@/lib/accurateMatch';

/**
 * Accurate SIM lewat aplikasi Penawaran (satu pintu ke Accurate untuk semua aplikasi
 * kantor). Penawaran hanya membuka tugas tertentu: baca stok & daftar barang.
 */
const BASE = process.env.PENAWARAN_URL || 'https://penawaran-app-alpha.vercel.app';

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const secret = process.env.BOSE_LINK_SECRET;
  if (!secret) throw new Error('BOSE_LINK_SECRET belum diatur.');
  const res = await fetch(`${BASE}${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${secret}`, 'Content-Type': 'application/json', ...(init?.headers ?? {}) },
    cache: 'no-store',
  });
  const data = await res.json().catch(() => ({ ok: false, error: `HTTP ${res.status}` }));
  if (!data.ok) throw new Error(data.error || `Accurate gagal (HTTP ${res.status}).`);
  return data as T;
}

/** { kode: { gudang: jumlah } }, null = kode tidak ada di Accurate. */
export async function accurateStock(codes: string[]) {
  const data = await call<{ stock: Record<string, Record<string, number> | null> }>('/api/bose/stock', {
    method: 'POST',
    body: JSON.stringify({ codes }),
  });
  return data.stock;
}

export async function accurateItems(): Promise<AccurateItem[]> {
  return (await call<{ items: AccurateItem[] }>('/api/bose/items')).items;
}
