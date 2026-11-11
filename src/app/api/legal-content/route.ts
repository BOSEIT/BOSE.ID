import { NextResponse } from 'next/server';
import { publishedSanityClient } from '@/lib/sanityServer';

// Isi pop-up legal dari Sanity (siteSettings.legalPages). Kosong = komponen memakai teks bawaan.
export const revalidate = 60;

export async function GET() {
  const data = await publishedSanityClient
    .fetch(`*[_type == "siteSettings"][0].legalPages[]{ "key": pageKey, title, body }`)
    .catch(() => null);
  return NextResponse.json({ pages: data || [] }, { headers: { 'Cache-Control': 'public, s-maxage=60, stale-while-revalidate=300' } });
}
