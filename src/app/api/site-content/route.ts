import { NextResponse } from 'next/server';
import { publishedSanityClient } from '@/lib/sanityServer';

// Teks footer (dibaca client component Footer). Kosong = Footer memakai teks bawaan.
export const revalidate = 60;

export async function GET() {
  const data = await publishedSanityClient
    .fetch(`*[_type == "siteSettings"][0].storefrontContent{ footerColumns[]{ title, links[]{ label, href, external } }, footerCsLabel, footerCsUrl, footerCompanyLine }`)
    .catch(() => null);
  return NextResponse.json(data || {}, { headers: { 'Cache-Control': 'public, s-maxage=60, stale-while-revalidate=300' } });
}
