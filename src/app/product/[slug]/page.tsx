import { Metadata } from 'next';
import Header from '../../../components/Header';
import Footer from '../../../components/Footer';
import ProductDetail from '../../../components/ProductDetail';
import { notFound } from 'next/navigation';
import { getSanityClient, publishedSanityClient } from '@/lib/sanityServer';

export const revalidate = 300;

// [+] FUNGSI DEWA: Kasih tau Next.js semua URL produk biar di-build statis (Loading 0 Detik!)
export async function generateStaticParams() {
  try {
    const products = await publishedSanityClient.fetch(`*[_type == "product" && defined(slug.current)]{ "slug": slug.current }`);
    return products.map((product: { slug: string }) => ({
      slug: product.slug,
    }));
  } catch {
    return [];
  }
}

// 1. FUNGSI BARU: Generate SEO Meta Tags Dinamis
export async function generateMetadata({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams?: Promise<{ preview?: string }>;
}): Promise<Metadata> {
  const resolvedParams = await params;
  const resolvedSearchParams = searchParams ? await searchParams : undefined;
  const sanityClient = await getSanityClient(resolvedSearchParams?.preview);
  
  // Tarik data secukupnya saja khusus untuk keperluan SEO
  const product = await sanityClient.fetch(`
    *[_type == "product" && slug.current == $slug][0] {
      name,
      tagline,
      "imageUrl": images[0].asset->url
    }
  `, { slug: resolvedParams.slug });

  if (!product) {
    return { title: 'Product Not Found | PT Prima Audio Indonesia' };
  }

  return {
    title: `${product.name} | Bose Indonesia Official`,
    description: product.tagline || `Beli ${product.name} bergaransi resmi hanya di PT Prima Audio Indonesia.`,
    openGraph: {
      title: `${product.name} | Bose Indonesia`,
      description: product.tagline || `Jelajahi fitur dan spesifikasi ${product.name}.`,
      images: product.imageUrl ? [{ url: product.imageUrl, width: 800, height: 600, alt: product.name }] : [],
      type: 'website',
    },
    twitter: {
      card: 'summary_large_image',
      title: `${product.name} | Bose Indonesia`,
      description: product.tagline,
      images: product.imageUrl ? [product.imageUrl] : [],
    }
  };
}

// export default async function ProductPage({ params }: ... KODE LAMA KAMU TETAP DI SINI)


export default async function ProductPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams?: Promise<{ preview?: string }>;
}) {
  // 1. Await params untuk Next.js 15+ (Ini yang bikin error hilang!)
  const resolvedParams = await params;
  const resolvedSearchParams = searchParams ? await searchParams : undefined;
  const sanityClient = await getSanityClient(resolvedSearchParams?.preview);
  
  // 2. Query Data Produk
  const productData = await sanityClient.fetch(`
    *[_type == "product" && slug.current == $slug][0] {
      ...,
      // PERBAIKAN: Ambil judul dari kategori PERTAMA di dalam array categories
      "category": categories[0]->title,
      variants[] {
        ...,
        "imageUrls": images[].asset->url
      },
      miniFeatures[] {
        ...,
        "iconUrl": icon.asset->url
      },
      "videoUrl": overviewVideo,
      "videoFileUrl": overviewVideoFile.asset->url,
      features[] {
        ...,
        images[] {
          ...,
          "url": asset->url
        }
      },
      promoEndDate,
      longDescriptions[] {
        ...,
        "videoUrl": videoUrl,
        "videoFileUrl": videoFile.asset->url,
        images[] {
          ...,
          "url": asset->url
        }
      },
      "promoBanners": promoBanners[].asset->url, // [+] TAMBAHAN FETCH PROMO BANNERS SEAMLESS
      "boxImageUrl": boxImage.asset->url,
      relatedAccessories[]-> {
        _id,
        name,
        price,
        originalPrice,
        status,
        "slug": slug.current,
        variants[] {
          colorName,
          colorHex,
          "imageUrls": images[].asset->url
        }
      }
    }
  `, { slug: resolvedParams.slug });

  // 3. Ambil data Header Mega Menu biar navigasi tetap jalan
  const navData = await sanityClient.fetch(`
    *[_type == "navigation"][0] {
      ...,
      "shopPromo": { ...shopPromo, "imageUrl": shopPromo.image.asset->url },
      "explorePromo": { ...explorePromo, "imageUrl": explorePromo.image.asset->url },
      "supportPromo": { ...supportPromo, "imageUrl": supportPromo.image.asset->url },
      "mothersDayPromo": { ...mothersDayPromo, "imageUrl": mothersDayPromo.image.asset->url },
      shopCategories[] { ..., "imageUrl": categoryImage.asset->url }
    }
  `);

  const content = await sanityClient
    .fetch(`*[_type == "siteSettings"][0].storefrontContent{ pdpBenefits[]{ badge, title, link, linkText }, pdpReturns[]{ label, text, links[]{ label, href } } }`)
    .catch(() => null);

  if (!productData) return notFound();

  return (
    <main className="min-h-screen bg-white text-[#191919] font-sans">
      <Header navData={navData} />
      <ProductDetail product={productData} content={content} />
      <Footer />
    </main>
  );
}