import Header from '@/components/Header';
import Footer from '@/components/Footer';
import { Suspense } from 'react';
import { ShieldCheck, Coins, Wrench } from 'lucide-react';
import HeroCards, { type HeroCard } from '@/components/home/HeroCards';
import ShortcutCircles, { type Shortcut } from '@/components/home/ShortcutCircles';
import BenefitCards, { type Benefit } from '@/components/home/BenefitCards';
import WideBanner, { type WideBannerData } from '@/components/home/WideBanner';
import ProductGridSection from '@/components/home/ProductGridSection';
import FeatureVideo from '@/components/home/FeatureVideo';
import NewsSection, { type NewsItem } from '@/components/home/NewsSection';
import FaqBanner from '@/components/home/FaqBanner';
import WelcomePopup from '@/components/home/WelcomePopup';
import { LOYALTY_ENABLED } from '@/lib/features';
import BundleSection from '@/components/BundleSection';
import { sanityImageUrl, getSanityImageUrl } from '@/lib/sanityImage';
import { getSanityClient } from '@/lib/sanityServer';

export const revalidate = 0;

/*
 * Homepage — urutan & ukuran mengikuti bose.co.kr (diukur dari DOM-nya):
 * header hitam → slider kartu → pintasan bulat → 3 kartu keunggulan → banner lebar
 * → NEW PRODUCT → banner → video → (Sedang Promo, Paket Hemat) → banner → NEWS
 * → banner bantuan → footer. Semua isi dari Sanity; kalau kosong pakai konten yang ada.
 */

const slugify = (t: string) => t.toLowerCase().replace(/\s+/g, '-').replace(/[^\w-]+/g, '').replace(/--+/g, '-').replace(/^-+|-+$/g, '');
const withParams = (url: string | null | undefined, params: string) => (url ? `${url}${url.includes('?') ? '&' : '?'}${params}` : undefined);

export default async function Home({ searchParams }: { searchParams?: Promise<{ preview?: string }> }) {
  const resolvedSearchParams = searchParams ? await searchParams : undefined;
  const sanityClient = await getSanityClient(resolvedSearchParams?.preview);

  const homepageData = await sanityClient.fetch(`
    *[_type == "homepage"][0] {
      heroTitle, heroSubtitle, heroImages, heroButtonLink,
      "promoTop": promoTop { title, subtitle, image, buttonLink },
      "promoSplitLeft": promoSplitLeft { title, subtitle, image, buttonLink },
      "promoSplitRight": promoSplitRight { title, subtitle, image, buttonLink },
      "promoBottom": promoBottom { title, subtitle, image, buttonLink },
      "soundVideo": soundPower.videos[0] { "fileUrl": videoFile.asset->url, "url": videoUrl, "poster": thumbnail.asset->url },
      heroCards[] { image, title, subtitle, badge, link },
      shortcutCircles[] { image, eyebrow, label, link },
      benefitCards[] { title, linkText, link, "iconUrl": icon.asset->url },
      lifestyleBanner { image, mobileImage, eyebrow, title, buttonText, buttonLink, bgColor },
      wideBanners[] { image, mobileImage, eyebrow, title, linkText, link, textColor },
      featureVideo { youtubeUrl, "fileUrl": videoFile.asset->url, "posterUrl": poster.asset->url },
      newsItems[] { image, title, link },
      faqBanner { title, linkText, link, "imageUrl": image.asset->url, bgColor },
      welcomePopup { enabled, "imageUrl": bannerImage.asset->url, badgeText, title, subtitle, buttonText, buttonLink }
    }
  `);

  const CARD_FIELDS = `
      _id, name, price, originalPrice, promoEndDate, status, isNewItem, cardHighlight, cardTags,
      "slug": slug.current,
      "imageUrl": images[0].asset->url,
      "images": images[0...2].asset->url,
      variants[] { colorName, colorHex, "imageUrls": images[].asset->url }`;

  // Produk Baru: isNewItem / preorder, terbaru dulu; dilengkapi produk terbaru agar 8 kartu (2 baris).
  let newArrivals = await sanityClient.fetch(`
    *[_type == "product" && (isNewItem == true || status == "preorder")] | order(_createdAt desc)[0...8] { ${CARD_FIELDS} }
  `);
  if (newArrivals.length < 8) {
    const latest = await sanityClient.fetch(`*[_type == "product"] | order(_createdAt desc)[0...12] { ${CARD_FIELDS} }`);
    const ids = new Set(newArrivals.map((p: any) => p._id));
    newArrivals = [...newArrivals, ...latest.filter((p: any) => !ids.has(p._id))].slice(0, 8);
  }

  const trendingProducts = await sanityClient.fetch(`
    *[_type == "product" && defined(originalPrice) && originalPrice > price && (!defined(promoEndDate) || dateTime(promoEndDate) > dateTime(now()))] | order(_updatedAt desc)[0...8] { ${CARD_FIELDS} }
  `);

  const bundles = await sanityClient.fetch(`
    *[_type == "bundle" && isActive == true] | order(_createdAt desc) {
      _id,
      title,
      badge,
      description,
      expiryDate,
      soldCount,
      "mainProduct": mainProduct-> {
        name,
        price,
        "slug": slug.current,
        tagline,
        "imageUrl": images[0].asset->url,
        "images": images[].asset->url,
        "miniFeatures": miniFeatures[]{ title, subtitle },
        "filterFeatures": filterFeatures[]->{ title }
      },
      "bundleItems": bundleItems[] {
        "product": product-> {
          name,
          price,
          "slug": slug.current,
          tagline,
          "imageUrl": images[0].asset->url,
          "images": images[].asset->url,
          "miniFeatures": miniFeatures[]{ title, subtitle },
          "filterFeatures": filterFeatures[]->{ title }
        },
        discountAmount,
        label
      }
    }
  `);


  const navData = await sanityClient.fetch(`
    *[_type == "navigation"][0] {
      ...,
      "shopPromo": {
        ...shopPromo,
        "imageUrl": shopPromo.image.asset->url
      },
      "explorePromo": {
        ...explorePromo,
        "imageUrl": explorePromo.image.asset->url
      },
      "supportPromo": {
        ...supportPromo,
        "imageUrl": supportPromo.image.asset->url
      },
      "mothersDayPromo": {
        ...mothersDayPromo,
        "imageUrl": mothersDayPromo.image.asset->url
      },
      shopCategories[] {
        ...,
        "imageUrl": categoryImage.asset->url
      }
    }
  `);


  const hp = homepageData || {};

  // ---- Slider kartu ----
  const toCard = (img: any, rest: Omit<HeroCard, 'src' | 'mobileSrc'>): HeroCard => ({
    src: sanityImageUrl(img, 800, 1072, 85), mobileSrc: sanityImageUrl(img, 780, 1200, 85) || undefined, ...rest,
  });
  const cmsHeroCards: HeroCard[] = (hp.heroCards || []).map((c: any) => toCard(c.image, { title: c.title, subtitle: c.subtitle, badge: c.badge, link: c.link })).filter((c: HeroCard) => c.src);
  const promoBlocks = [hp.promoTop, hp.promoSplitLeft, hp.promoSplitRight, hp.promoBottom].filter((b: any) => b?.image);
  const dummyHeroCards: HeroCard[] = [
    ...(hp.heroImages || []).map((img: any, i: number) => toCard(img, { title: i === 0 ? hp.heroTitle : undefined, link: hp.heroButtonLink || '/shop' })),
    ...promoBlocks.map((b: any) => toCard(b.image, { title: b.title, subtitle: b.subtitle, link: b.buttonLink || '/shop' })),
  ].filter((c) => c.src);
  // Kartu hero yang mengarah ke /account adalah promo Bose Points (teks ada di gambar) → disembunyikan selama program poin belum berjalan.
  const heroCards = (cmsHeroCards.length ? cmsHeroCards : dummyHeroCards).filter((c) => LOYALTY_ENABLED || c.link !== '/account');

  // ---- Pintasan bulat ----
  const shopCategories: any[] = navData?.shopCategories || [];
  const seenCat = new Set<string>();
  const uniqueCategories = shopCategories.filter((c) => c?.title && !seenCat.has(c.title) && seenCat.add(c.title));
  const cmsShortcuts: Shortcut[] = (hp.shortcutCircles || []).filter((c: any) => c?.label)
    .map((c: any) => ({ src: withParams(getSanityImageUrl(c.image), 'w=320&h=320&fit=max'), eyebrow: c.eyebrow, label: c.label, link: c.link || '/shop' }));
  const shortcuts: Shortcut[] = cmsShortcuts.length ? cmsShortcuts : [
    { label: 'Promo', eyebrow: 'Sale', link: '/shop?filter=sale', fallbackText: 'Big Sale' },
    ...uniqueCategories.map((c) => ({ src: withParams(c.imageUrl, 'w=320&h=320&fit=max&auto=format'), eyebrow: c.title, label: c.title, link: `/shop?category=${slugify(c.title)}` })),
  ];

  // ---- Kartu keunggulan ----
  const cmsBenefits: Benefit[] = (hp.benefitCards || []).filter((b: any) => b?.title && (LOYALTY_ENABLED || !/poin|points|kupon|coupon/i.test(`${b.title} ${b.linkText || ''}`)))
    .map((b: any) => ({ title: b.title, linkText: b.linkText, link: b.link, iconSrc: withParams(b.iconUrl, 'w=200') }));
  const icon = (node: React.ReactNode, bg: string) => <span className={`w-[78px] h-[78px] rounded-[18px] ${bg} text-white flex items-center justify-center rotate-[-8deg] shadow-lg`}>{node}</span>;
  const benefits: Benefit[] = cmsBenefits.length ? cmsBenefits : [
    { title: 'Produk Resmi Bose Indonesia\nGaransi Resmi 1 Tahun', linkText: 'Cek ketentuan garansi', link: '/warranty', iconNode: icon(<ShieldCheck size={40} />, 'bg-[#e4002b]') },
    ...(LOYALTY_ENABLED ? [{ title: 'Kumpulkan Bose Points\nsetiap belanja', linkText: 'Lihat poin saya', link: '/account', iconNode: icon(<Coins size={40} />, 'bg-[#f5b301]') }] : []),
    { title: 'Service Center Resmi\n& Suku Cadang Asli', linkText: 'Ajukan servis', link: '/service', iconNode: icon(<Wrench size={36} />, 'bg-[#2f6fde]') },
  ];

  // ---- Banner lebar ----
  const lb = hp.lifestyleBanner;
  const banner1: WideBannerData | null = lb?.image
    ? { src: sanityImageUrl(lb.image, 2820, 514, 85), mobileSrc: sanityImageUrl(lb.mobileImage, 780, 488, 85) || undefined, eyebrow: lb.eyebrow, title: lb.title, linkText: lb.buttonText, link: lb.buttonLink, bgColor: lb.bgColor }
    : hp.promoTop?.image ? { src: sanityImageUrl(hp.promoTop.image, 2820, 514, 85), eyebrow: hp.promoTop.subtitle, title: hp.promoTop.title, link: hp.promoTop.buttonLink || '/shop', textColor: 'light' } : null;
  const wide: WideBannerData[] = (hp.wideBanners || []).filter((b: any) => b?.image).map((b: any) => ({
    src: sanityImageUrl(b.image, 2880, 526, 85), mobileSrc: sanityImageUrl(b.mobileImage, 780, 488, 85) || undefined,
    eyebrow: b.eyebrow, title: b.title, linkText: b.linkText, link: b.link, textColor: b.textColor === 'light' ? 'light' : 'dark',
  }));

  // ---- Video ----
  const fv = hp.featureVideo || {};
  const videoProps = (fv.youtubeUrl || fv.fileUrl)
    ? { youtubeUrl: fv.youtubeUrl, fileUrl: fv.fileUrl, posterUrl: fv.posterUrl }
    : { youtubeUrl: hp.soundVideo?.url, fileUrl: hp.soundVideo?.fileUrl, posterUrl: hp.soundVideo?.poster };

  // ---- Kabar terbaru ----
  // 3 berita terbaru dari "Berita Bose" (Sanity); bila belum ada, pakai kartu manual di Homepage.
  const latestNews: any[] = await sanityClient.fetch(
    `*[_type == "newsPost" && defined(slug.current) && hidden != true && defined(image.asset)] | order(pinned desc, publishedAt desc)[0...3]{ title, "slug": slug.current, "imageUrl": image.asset->url }`
  ).catch(() => []);
  const news: NewsItem[] = latestNews.length
    ? latestNews.map((n: any) => ({ src: withParams(n.imageUrl, 'w=786&h=490&fit=crop&q=85&auto=format'), title: n.title, link: `/news/${n.slug}` }))
    : (hp.newsItems || []).filter((n: any) => n?.image && n?.title)
        .map((n: any) => ({ src: sanityImageUrl(n.image, 786, 490, 85), title: n.title, link: n.link }));

  // ---- Banner bantuan ----
  const faq = hp.faqBanner?.title
    ? { title: hp.faqBanner.title, linkText: hp.faqBanner.linkText, link: hp.faqBanner.link, imageSrc: withParams(hp.faqBanner.imageUrl, 'w=1200'), bgColor: hp.faqBanner.bgColor }
    : { title: 'Pertanyaan seputar produk & layanan?\nKami siap membantu.', linkText: 'Hubungi kami', link: '/contact-us' };

  return (
    <main className="kr-ui min-h-screen bg-white">
      <Header navData={navData} />
      <HeroCards cards={heroCards} />
      <ShortcutCircles items={shortcuts} />
      <BenefitCards items={benefits} />
      <WideBanner data={banner1} inset />
      <ProductGridSection title="Produk Baru" products={newArrivals} />
      <WideBanner data={wide[0] || null} />
      <FeatureVideo {...videoProps} />
      <ProductGridSection title="Sedang Promo" products={trendingProducts} />
      <BundleSection bundles={bundles} title="Paket Hemat" />
      <WideBanner data={wide[1] || null} />
      <NewsSection title="Kabar Terbaru" items={news} />
      <FaqBanner data={faq} />
      <div className="h-[60px] md:h-[60px] bg-white" />
      <Footer />

      <Suspense fallback={null}>
        {LOYALTY_ENABLED && <WelcomePopup data={hp.welcomePopup || null} />}
      </Suspense>
    </main>
  );
}
