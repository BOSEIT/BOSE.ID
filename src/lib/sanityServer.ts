import { unstable_cache } from 'next/cache';
import { createClient } from 'next-sanity';
import { cookies, draftMode } from 'next/headers';
import { isPreviewSecret } from '@/lib/previewSecret';

export const DRAFT_PREVIEW_COOKIE = 'bose_draft_preview';

const projectId = process.env.NEXT_PUBLIC_SANITY_PROJECT_ID || '5ngxi1b8';
const dataset = process.env.NEXT_PUBLIC_SANITY_DATASET || 'production';

const rawPublishedClient = createClient({
  projectId,
  dataset,
  apiVersion: '2024-01-01',
  useCdn: true,
  perspective: 'published',
});

// Event-driven Data Cache: bertahan hingga 1 jam atau sampai di-invalidate oleh webhook Sanity (/api/revalidate).
// Mencegah page SSR (termasuk halaman dengan searchParams ?preview=) menembak Sanity berulang kali tiap visitor.
const cachedPublishedFetch = unstable_cache(
  async (query: string, serializedParams: string) => {
    const parsedParams = serializedParams ? (JSON.parse(serializedParams) as Record<string, unknown>) : undefined;
    return parsedParams
      ? rawPublishedClient.fetch(query, parsedParams)
      : rawPublishedClient.fetch(query);
  },
  ['sanity-published-fetch'],
  { tags: ['sanity'], revalidate: 3600 }
);

/**
 * Client standar untuk pengunjung publik (memakai Next.js Data Cache ber-tag `sanity` + CDN edge).
 * Aman dipakai di Server Components, API routes, maupun build-time (`generateStaticParams`).
 */
export const publishedSanityClient = {
  //eslint-disable-next-line @typescript-eslint/no-explicit-any
  async fetch<R = any>(query: string, params?: Record<string, unknown>, _options?: unknown): Promise<R> {
    void _options;
    const serialized = params && Object.keys(params).length > 0 ? JSON.stringify(params) : '';
    try {
      return (await cachedPublishedFetch(query, serialized)) as R;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes('incrementalCache') || msg.includes('unstable_cache')) {
        return params ? rawPublishedClient.fetch<R>(query, params) : rawPublishedClient.fetch<R>(query);
      }
      throw err;
    }
  },
};

/**
 * Client khusus mode Preview Draft (menggabungkan dokumen draft di atas published,
 * termasuk dokumen baru yang belum pernah di-publish).
 */
export const draftSanityClient = createClient({
  projectId,
  dataset,
  apiVersion: '2025-02-19',
  useCdn: false,
  token: process.env.SANITY_API_TOKEN,
  perspective: 'drafts',
});

/**
 * Mengecek apakah request saat ini sedang dalam Mode Preview Draft Sanity.
 */
export async function isDraftPreview(previewParam?: string | string[]): Promise<boolean> {
  const paramValue = Array.isArray(previewParam) ? previewParam[0] : previewParam;
  if (await isPreviewSecret(paramValue)) return true;

  try {
    // Cookie draft mode Next ditandatangani server, tidak bisa dibuat sendiri.
    if ((await draftMode()).isEnabled) return true;
    return await isPreviewSecret((await cookies()).get(DRAFT_PREVIEW_COOKIE)?.value);
  } catch {
    // Jika dipanggil di luar request scope (misal saat static build), fallback ke false
  }

  return false;
}

/**
 * Mengembalikan Sanity Client yang sesuai (Draft vs Published) untuk Server Components.
 */
export async function getSanityClient(previewParam?: string | string[]) {
  const isDraft = await isDraftPreview(previewParam);
  if (isDraft && process.env.SANITY_API_TOKEN) {
    return draftSanityClient;
  }
  return publishedSanityClient;
}
