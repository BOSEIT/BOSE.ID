import ShopLayout from '@/components/ShopLayout';
import Header from '@/components/Header';
import Footer from '@/components/Footer';
import { getSanityClient } from '@/lib/sanityServer';

export const revalidate = 300;

export default async function ShopPage({ searchParams }: { searchParams: Promise<{ category?: string, q?: string, filter?: string, preview?: string }> }) {

  const resolvedSearchParams = await searchParams;
  const sanityClient = await getSanityClient(resolvedSearchParams.preview);
  const categorySlug = resolvedSearchParams.category || 'all';
  const searchQuery = resolvedSearchParams.q?.toLowerCase() || '';
  const filterParam = resolvedSearchParams.filter || '';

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

  let currentCategory: any = null;
  let parentCategory = null;
  let subLinks: any[] = [];
  let promoAd = null;

  if (categorySlug !== 'all') {
    currentCategory = await sanityClient.fetch(`*[_type == "category" && slug.current == $slug][0] {
      _id, title, "slug": slug.current, description, promoAd
    }`, { slug: categorySlug });

    if (currentCategory) {
      const categoryWithSubs = await sanityClient.fetch(`
        *[_type == "category" && _id == $id][0] {
          subCategories[]->{ title, "slug": slug.current }
        }
      `, { id: currentCategory._id });
      
      if (categoryWithSubs?.subCategories && categoryWithSubs.subCategories.length > 0) {
        parentCategory = currentCategory;
        promoAd = currentCategory.promoAd;
        
        subLinks = categoryWithSubs.subCategories.filter((cat: any) => !cat.title.toLowerCase().startsWith('all ') && cat.title.trim().toLowerCase() !== String(currentCategory.title).trim().toLowerCase());
        subLinks.unshift({ title: `All ${currentCategory.title}`, slug: currentCategory.slug });
      } else {
        const parent = await sanityClient.fetch(`
          *[_type == "category" && references($id)][0] {
            _id, title, "slug": slug.current, promoAd,
            subCategories[]->{ title, "slug": slug.current }
          }
        `, { id: currentCategory._id });

        if (parent) {
          parentCategory = parent;
          promoAd = parent.promoAd;
          
          subLinks = (parent.subCategories || []).filter((cat: any) => !cat.title.toLowerCase().startsWith('all ') && cat.title.trim().toLowerCase() !== String(parent.title).trim().toLowerCase());
          subLinks.unshift({ title: `All ${parent.title}`, slug: parent.slug });
        }
      }
    }
  }

  let products = [];
  if (categorySlug === 'all') {
    products = await sanityClient.fetch(`*[_type == "product"]{
      _id, name, price, originalPrice, status, "slug": slug.current, "imageUrl": images[0].asset->url, "filterFeatures": filterFeatures[]->title, filterActivity, isNewItem, promoEndDate, cardHighlight, cardTags,
      variants[] { colorName, colorHex, "imageUrls": images[].asset->url }
    }`);
  } else if (parentCategory && parentCategory.slug === categorySlug) {
    // PERBAIKAN QUERY GROQ: 
    // Ambil produk milik Bapak (jika ada) ATAU yang mereferensikan ID anak-anak dari si Bapak
    products = await sanityClient.fetch(`
      *[_type == "product" && (references($id) || references(*[_type == "category" && _id == $id][0].subCategories[]._ref))] {
        _id, name, price, originalPrice, status, "slug": slug.current, "imageUrl": images[0].asset->url, "filterFeatures": filterFeatures[]->title, filterActivity, isNewItem, promoEndDate, cardHighlight, cardTags,
        variants[] { colorName, colorHex, "imageUrls": images[].asset->url }
      }
    `, { id: parentCategory._id });
  } else if (currentCategory) {
    // Jika berada di spesifik Sub-kategori, ambil produk milik Sub-kategori tsb
    products = await sanityClient.fetch(`
      *[_type == "product" && references($id)] {
        _id, name, price, originalPrice, status, "slug": slug.current, "imageUrl": images[0].asset->url, "filterFeatures": filterFeatures[]->title, filterActivity, isNewItem, promoEndDate, cardHighlight, cardTags,
        variants[] { colorName, colorHex, "imageUrls": images[].asset->url }
      }
    `, { id: currentCategory._id });
  }

  // [+] FILTER PRODUK JIKA ADA PENCARIAN DARI HEADER SEARCH BAR
  if (searchQuery) {
    products = products.filter((p: any) => 
      p.name?.toLowerCase().includes(searchQuery) || 
      p.variants?.some((v: any) => v.colorName?.toLowerCase().includes(searchQuery))
    );
  }

  // Banner halaman Mega Promo (Sanity: Pengaturan Situs → [V2] Halaman Mega Promo) — pola 메가 페스타 bose.co.kr
  const promoBanner = filterParam === 'sale' && !searchQuery
    ? await sanityClient.fetch(`*[_type == "siteSettings"][0].promoPage{ "desktop": bannerImage.asset->url, "mobile": bannerMobileImage.asset->url, "alt": bannerAlt }`).catch(() => null)
    : null;

  return (
    <main className="kr-ui min-h-screen bg-white">
      <Header navData={navData} />
      <ShopLayout
        products={products}
        categoryTitle={searchQuery ? `Hasil pencarian "${resolvedSearchParams.q}"` : filterParam === 'new' ? 'Produk Baru' : filterParam === 'sale' ? 'Mega Promo' : (currentCategory?.title || 'Semua Produk')}
        categorySlug={categorySlug}
        parentCategory={parentCategory}
        subLinks={subLinks}
        promoAd={promoAd}
        promoBanner={promoBanner?.desktop ? promoBanner : null}
        initialFilter={filterParam || ''}
        navCategories={(navData?.shopCategories || []).map((c: any) => c?.title).filter(Boolean)}
      />
      <Footer />
    </main>
  );
}