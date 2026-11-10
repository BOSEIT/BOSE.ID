import { publishedSanityClient } from '@/lib/sanityServer';
import type { AuthBanner } from '@/components/auth/KrAuthPage';

/** Banner halaman Masuk/Daftar dari Sanity (Pengaturan Situs → [V2] Halaman Masuk & Daftar). Kosong = tanpa banner. */
export async function getAuthBanner(): Promise<AuthBanner> {
  try {
    const d = await publishedSanityClient.fetch<{ url?: string; alt?: string; link?: string } | null>(
      `*[_type == "siteSettings"][0].authPage{ "url": bannerImage.asset->url, "alt": bannerAlt, "link": bannerLink }`,
      {},
      { next: { revalidate: 300 } },
    );
    return d?.url ? { url: `${d.url}?w=760&auto=format`, alt: d.alt || '', link: d.link || '' } : null;
  } catch {
    return null;
  }
}
