import { createClient } from 'next-sanity';

// Rahasia preview draft disimpan di dokumen Sanity ber-id titik ("preview.secret"): hanya bisa dibaca
// dengan login/token, jadi Studio (editor) bisa memakainya tapi pengunjung tidak.
let cache: { secret: string; at: number } | null = null;

export async function isPreviewSecret(value: string | null | undefined): Promise<boolean> {
  if (!value || value.length < 20 || !process.env.SANITY_API_TOKEN) return false;
  if (!cache || (cache.secret !== value && Date.now() - cache.at > 15_000) || Date.now() - cache.at > 300_000) {
    try {
      const doc = await createClient({
        projectId: process.env.NEXT_PUBLIC_SANITY_PROJECT_ID || '5ngxi1b8',
        dataset: process.env.NEXT_PUBLIC_SANITY_DATASET || 'production',
        apiVersion: '2025-02-19',
        useCdn: false,
        perspective: 'raw',
        token: process.env.SANITY_API_TOKEN,
      }).getDocument('preview.secret');
      cache = { secret: String(doc?.secret || ''), at: Date.now() };
    } catch {
      return false;
    }
  }
  return cache.secret === value;
}
