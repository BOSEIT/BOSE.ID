import { createClient } from 'next-sanity';
import { cookies, draftMode } from 'next/headers';

export const DRAFT_PREVIEW_COOKIE = 'bose_draft_preview';

const projectId = process.env.NEXT_PUBLIC_SANITY_PROJECT_ID || '5ngxi1b8';
const dataset = process.env.NEXT_PUBLIC_SANITY_DATASET || 'production';

/**
 * Client standar untuk pengunjung publik (hanya mengambil dokumen yang sudah Published).
 * Aman dipakai juga di fungsi build-time seperti generateStaticParams().
 */
export const publishedSanityClient = createClient({
  projectId,
  dataset,
  apiVersion: '2024-01-01',
  useCdn: false,
  perspective: 'published',
});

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
 * Mendukung:
 * 1. Query param `?preview=draft` atau `?preview=1` (untuk iframe split-pane Sanity Studio)
 * 2. Next.js `draftMode().isEnabled`
 * 3. Cookie fallback `bose_draft_preview=1`
 */
export async function isDraftPreview(previewParam?: string | string[]): Promise<boolean> {
  const paramValue = Array.isArray(previewParam) ? previewParam[0] : previewParam;
  if (paramValue === 'draft' || paramValue === '1') {
    return true;
  }

  try {
    const draft = await draftMode();
    if (draft.isEnabled) return true;

    const cookieStore = await cookies();
    if (cookieStore.get(DRAFT_PREVIEW_COOKIE)?.value === '1') {
      return true;
    }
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

