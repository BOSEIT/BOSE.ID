"use client";

import { auth } from '@/lib/firebase';

/** Panggil /api/accurate/sync-stock sebagai admin yang sedang login. */
export async function accurateStockApi(body: Record<string, unknown>) {
  const token = await auth.currentUser?.getIdToken();
  const res = await fetch('/api/accurate/sync-stock', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({ ok: false, error: `HTTP ${res.status}` }));
  if (!data.ok) throw new Error(data.error || 'Gagal.');
  return data;
}

/** Varian yang belum punya kode Accurate ("-" = sengaja dilewati, dianggap beres). */
export const unlinkedColors = (variants: string[], raw: { accurateCodes?: Record<string, string> } | undefined) =>
  variants.filter((v) => !raw?.accurateCodes?.[v || 'Standard']);
