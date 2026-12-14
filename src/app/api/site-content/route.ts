import { NextResponse } from 'next/server';
import { publishedSanityClient } from '@/lib/sanityServer';

// Teks footer (dibaca client component Footer). Kosong = Footer memakai teks bawaan.
export const revalidate = 60;

export async function GET() {
  const data = await publishedSanityClient
    .fetch(`*[_type == "siteSettings"][0]{ "openingHours": supportPage.openingHours, "sc": storefrontContent{ footerColumns[]{ title, links[]{ label, href, external } }, footerCsLabel, footerCsUrl, footerCompanyLine } }`)
    .then((d: any) => (d ? { ...(d.sc || {}), openingHours: d.openingHours } : null))
    .catch(() => null);
  return NextResponse.json(data || {}, { headers: { 'Cache-Control': 'public, max-age=600, s-maxage=600, stale-while-revalidate=3600' } });
}
