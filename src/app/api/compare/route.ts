import { NextResponse } from 'next/server';
import { publishedSanityClient } from '@/lib/sanityServer';

// Data lengkap produk untuk modal "Bandingkan" (maks. 3 produk). Hanya membaca dari Sanity.
export const revalidate = 60;

export async function GET(request: Request) {
  const raw = new URL(request.url).searchParams.get('slugs') || '';
  const slugs = [...new Set(raw.split(',').map((s) => s.trim()).filter((s) => /^[a-z0-9-]{2,120}$/i.test(s)))].slice(0, 3);
  if (!slugs.length) return NextResponse.json({ products: [] });
  const data = await publishedSanityClient.fetch(
    `*[_type == "product" && slug.current in $slugs]{
      "slug": slug.current, name, tagline, price, originalPrice, status, weight,
      "img": coalesce(variants[0].images[0].asset->url, images[0].asset->url),
      "categories": categories[]->title,
      "variants": variants[]{ colorName, colorHex },
      "specs": technicalSpecs[]{ specName, specValue },
      "box": whatsInTheBox,
      "mini": miniFeatures[]{ title, subtitle },
      "features": filterFeatures[]->title
    }`, { slugs }).catch(() => []);
  // urutan mengikuti urutan permintaan
  const products = slugs.map((s) => (data || []).find((p: any) => p.slug === s)).filter(Boolean);
  return NextResponse.json({ products }, { headers: { 'Cache-Control': 'public, s-maxage=60, stale-while-revalidate=300' } });
}
