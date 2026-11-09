import Header from '@/components/Header';
import Footer from '@/components/Footer';
import ExploreLayout from '@/components/ExploreLayout';
import { notFound } from 'next/navigation';
import { NAV_QUERY } from '@/lib/navQuery';
import { getSanityClient, publishedSanityClient } from '@/lib/sanityServer';

// Paksa selalu fetch data terbaru dari Sanity, jangan pakai static cache
export const revalidate = 0;

// [+] FUNGSI DEWA: Kasih tau Next.js semua URL explore biar di-build statis (Loading 0 Detik!)
export async function generateStaticParams() {
  const purposes = await publishedSanityClient.fetch(`*[_type == "purpose" && defined(slug.current)]{ "slug": slug.current }`);
  return purposes.map((purpose: any) => ({
    slug: purpose.slug,
  }));
}

// Ingat: Next.js 15 mewajibkan params berupa Promise yang di-await
export default async function ExplorePage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams?: Promise<{ preview?: string }>;
}) {
  const resolvedParams = await params;
  const resolvedSearchParams = searchParams ? await searchParams : undefined;
  const sanityClient = await getSanityClient(resolvedSearchParams?.preview);
  const slug = resolvedParams.slug;

  // 1. Fetch data Purpose spesifik (UPDATE: Narik semua data Hero Text baru buat Animasi Parallax)
  const purposeData = await sanityClient.fetch(`
    *[_type == "purpose" && slug.current == $slug][0] {
      title,

      heroImage1,
      heroText1Top,
      heroText1Bottom,

      heroImage2,
      heroText2,

      heroImage3,
      heroText3Top,
      heroText3Bottom,

      sliderImages[] { link, image },

      zoomText1Top, zoomText1Bottom,
      expandImage1, expandImage1Link,

      zoomText2Top, zoomText2Bottom,
      "expandVideoUrl": expandVideo.asset->url,
      "expandVideoLinkUrl": expandVideoLink,

      expandImage2, expandImage2Link,

      productSectionTitle
    }
  `, { slug });

  // Jika slug ngaco, langsung lempar ke 404
  if (!purposeData) return notFound();

  // 2. Fetch produk yang di dalam array 'purposes'-nya ada referensi ke ID purpose ini
  const products = await sanityClient.fetch(`
    *[_type == "product" && references(*[_type == "purpose" && slug.current == $slug][0]._id)] {
      _id, name, price, originalPrice, status, "slug": slug.current,
      "imageUrl": images[0].asset->url, "filterFeatures": filterFeatures[]->title, filterActivity, isNewItem, promoEndDate, cardHighlight, cardTags,
      variants[] { colorName, colorHex, "imageUrls": images[].asset->url }
    }
  `, { slug });

  // 3. Fetch Navigation untuk Header
  const navData = await sanityClient.fetch(NAV_QUERY);

  return (
    <main className="min-h-screen bg-white">
      <Header navData={navData} />

      {/* --- KOMPONEN ANIMASI PARALLAX SCROLL --- */}
      {/* Semua UI yang ruwet dipindah ke ExploreLayout biar rapi dan clean */}
      <ExploreLayout data={purposeData} products={products} />

      <Footer />
    </main>
  );
}