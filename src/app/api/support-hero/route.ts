import { NextResponse } from 'next/server';
import { publishedSanityClient } from '@/lib/sanityServer';

// Sampul & foto toko untuk halaman Layanan Pelanggan (dibaca client component SupportChrome).
export const revalidate = 60;

export async function GET() {
  const data = await publishedSanityClient
    .fetch(`*[_type == "siteSettings"][0].supportPage{ title, subtitle, "hero": heroImage.asset->url, "storeImages": storeImages[].asset->url, "storePhotos": storePhotos[]{ storeId, "url": image.asset->url }, openingHours, serviceCenter{ name, address, mapsUrl } }`)
    .catch(() => null);
  return NextResponse.json(data || {}, { headers: { 'Cache-Control': 'public, max-age=600, s-maxage=600, stale-while-revalidate=3600' } });
}
