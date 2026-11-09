import Header from '@/components/Header';
import Footer from '@/components/Footer';
import { Suspense } from 'react';
import { Coins, Wrench } from 'lucide-react';
import HomeSubNav from '@/components/home/HomeSubNav';
import HeroCards, { type HeroCard } from '@/components/home/HeroCards';
import ShortcutCircles, { type Shortcut } from '@/components/home/ShortcutCircles';
import BenefitCards, { type Benefit } from '@/components/home/BenefitCards';
import LifestyleBanner from '@/components/home/LifestyleBanner';
import ProductGridSection from '@/components/home/ProductGridSection';
import WelcomePopup from '@/components/home/WelcomePopup';

// [+] OPTIMASI LAZY LOADING (Core Web Vitals)
// Hanya memuat carousel berat ketika kustomer mulai scroll ke bawah!
import dynamic from 'next/dynamic';
const SoundPowerCarousel = dynamic(() => import('@/components/SoundPowerCarousel'));
const BundleSection = dynamic(() => import('@/components/BundleSection'));
import Link from 'next/link';
import Image from 'next/image'; // <-- TAMBAHAN IMPORT INI
import { ChevronRight, Award, ShieldCheck, Headset, ShieldAlert } from 'lucide-react';
import { sanityImageUrl, getSanityImageUrl } from '@/lib/sanityImage';
import { getSanityClient } from '@/lib/sanityServer';

export const revalidate = 0;

// --- KOMPONEN BANTUAN UNTUK KARTU BENTO PROMO ---
// Ukuran target crop: promoTop/promoBottom full-width (lebar & pendek di
// desktop, portrait sedang di HP), promoSplitLeft/Right setengah lebar.
const PROMO_DESKTOP_CROP: [number, number] = [1200, 550];
const PROMO_MOBILE_CROP: [number, number] = [800, 450];

function PromoCard({ data }: { data: any }) {
  const desktopSrc = sanityImageUrl(data?.image, ...PROMO_DESKTOP_CROP, 90);
  const mobileSrc = sanityImageUrl(data?.mobileImage, ...PROMO_MOBILE_CROP, 90)
    || sanityImageUrl(data?.image, ...PROMO_MOBILE_CROP, 90);
  if (!data || !desktopSrc) return null;
  const isDark = data.textColor === 'dark';

  return (
    <Link href={data.buttonLink || '/shop'} className="relative group block w-full h-[450px] md:h-[550px] overflow-hidden bg-[#f8f8f8]">
      {/* Desktop image */}
      <Image
        src={desktopSrc}
        alt={data.title}
        fill
        unoptimized
        sizes="(max-width: 768px) 100vw, 50vw"
        className="object-cover transition-transform duration-1000 group-hover:scale-105 hidden md:block"
      />
      {/* Mobile image */}
      <Image
        src={mobileSrc}
        alt={data.title}
        fill
        unoptimized
        sizes="100vw"
        className="object-cover transition-transform duration-1000 group-hover:scale-105 md:hidden"
      />
      
      {/* Overlay dasar (tipis) */}
      <div className="absolute inset-0 bg-black/5 transition-colors duration-500 group-hover:bg-black/10 z-0" />
      
      {/* FIX: Gradient Overlay Bawah (Bayangan supaya teks mudah dibaca di HP & Desktop) */}
      <div className={`absolute bottom-0 left-0 w-full h-[65%] md:h-[55%] pointer-events-none bg-gradient-to-t ${isDark ? 'from-white/95 via-white/50' : 'from-black/95 via-black/50'} to-transparent opacity-90 z-0`} />
      
      {/* Kontainer Teks - FIX: Hapus 'relative' agar 'absolute bottom-0' bekerja sempurna nempel ke bawah */}
      <div className={`absolute bottom-0 left-0 p-8 md:p-12 w-full flex flex-col items-start ${isDark ? 'text-[#131317]' : 'text-white'} z-10`}>
         <h3 className="text-3xl md:text-[42px] font-headline font-black tracking-tighter mb-2 leading-[1.1] drop-shadow-md">
           {data.title}
         </h3>
         <p className="text-sm md:text-base font-medium mb-6 max-w-md opacity-95 drop-shadow-md">
           {data.subtitle}
         </p>
         <span className={`inline-block px-8 py-3.5 text-[12px] font-bold tracking-widest uppercase transition-all shadow-xl ${isDark ? 'bg-[#131317] text-white group-hover:bg-gray-800' : 'bg-white text-[#131317] group-hover:bg-gray-200'}`}>
           {data.buttonText || 'SHOP NOW'}
         </span>
      </div>
    </Link>
  );
}

export default async function Home({ searchParams }: { searchParams?: Promise<{ preview?: string }> }) {
  const resolvedSearchParams = searchParams ? await searchParams : undefined;
  const sanityClient = await getSanityClient(resolvedSearchParams?.preview);

  // 1. Ambil data untuk Hero Banner, Bento Grid Promo, Why Buy Features, dan Sound Power
  const homepageData = await sanityClient.fetch(`
    *[_type == "homepage"][0] {
      heroBadge,
      heroTitle,
      heroSubtitle,
      heroImage,
      heroImageMobile,
      heroImages,
      heroImagesMobile,
      heroButtonText,
      heroButtonLink,

      // --- Homepage V2 (pola Bose Korea) ---
      heroCards[] { image, title, subtitle, badge, link },
      shortcutCircles[] { image, eyebrow, label, link },
      benefitCards[] { title, linkText, link, "iconUrl": icon.asset->url },
      lifestyleBanner { image, mobileImage, eyebrow, title, buttonText, buttonLink, bgColor },
      welcomePopup { enabled, "imageUrl": bannerImage.asset->url, badgeText, title, subtitle, buttonText, buttonLink },

      "promoTop": promoTop { title, subtitle, image, mobileImage, buttonText, buttonLink, textColor },
      "promoSplitLeft": promoSplitLeft { title, subtitle, image, mobileImage, buttonText, buttonLink, textColor },
      "promoSplitRight": promoSplitRight { title, subtitle, image, mobileImage, buttonText, buttonLink, textColor },
      "promoBottom": promoBottom { title, subtitle, image, mobileImage, buttonText, buttonLink, textColor },
      
      "whyBuyFeatures": whyBuyFeatures[] {
         title, description, "iconUrl": icon.asset->url, learnMoreLink
      },

      "soundPower": soundPower {
        title,
        subtitle,
        videos[] {
          "videoFileUrl": videoFile.asset->url,
          "videoLinkUrl": videoUrl,
          "thumbnailUrl": thumbnail.asset->url,
          caption
        }
      }
    }
  `);

  // 2. Produk BARU: isNewItem / preorder, terbaru dulu. Kalau kurang dari 4,
  //    lengkapi dengan produk terbaru supaya grid tidak bolong.
  const CARD_FIELDS = `
      _id, name, price, originalPrice, promoEndDate, status, isNewItem, cardHighlight, cardTags,
      "slug": slug.current,
      "imageUrl": images[0].asset->url,
      "images": images[0...2].asset->url,
      variants[] { colorName, colorHex, "imageUrls": images[].asset->url }`;
  let newArrivals = await sanityClient.fetch(`
    *[_type == "product" && (isNewItem == true || status == "preorder")] | order(_createdAt desc)[0...8] { ${CARD_FIELDS} }
  `);
  if (newArrivals.length < 4) {
    const latest = await sanityClient.fetch(`*[_type == "product"] | order(_createdAt desc)[0...8] { ${CARD_FIELDS} }`);
    const ids = new Set(newArrivals.map((p: any) => p._id));
    newArrivals = [...newArrivals, ...latest.filter((p: any) => !ids.has(p._id))].slice(0, 8);
  }

  // 3. Ambil data Produk TRENDING (Syarat: punya originalPrice / lagi diskon)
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

  const trendingProducts = await sanityClient.fetch(`
    *[_type == "product" && defined(originalPrice) && originalPrice > price] | order(_updatedAt desc)[0...8] { ${CARD_FIELDS} }
  `);

  // 4. Ambil data Navigasi untuk Header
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

  // ===== Data Homepage V2 — isi dari Sanity, dengan dummy dari konten yang sudah ada =====
  const slugify = (t: string) => t.toLowerCase().replace(/\s+/g, '-').replace(/[^\w-]+/g, '').replace(/--+/g, '-').replace(/^-+|-+$/g, '');
  const shopCategories: any[] = navData?.shopCategories || [];
  const seenCat = new Set<string>();
  const uniqueCategories = shopCategories.filter((c) => c?.title && !seenCat.has(c.title) && seenCat.add(c.title));

  const subNavItems = [
    { label: 'Promo', href: '/shop?filter=sale' },
    ...uniqueCategories.map((c) => ({ label: c.title, href: `/shop?category=${slugify(c.title)}` })),
    { label: 'Garansi Resmi', href: '/warranty' },
    { label: 'Layanan Service', href: '/service' },
    { label: 'Toko Kami', href: '/stores' },
  ];

  const cmsHeroCards: HeroCard[] = (homepageData?.heroCards || [])
    .map((c: any) => ({ src: sanityImageUrl(c.image, 800, 1066, 85), title: c.title, subtitle: c.subtitle, badge: c.badge, link: c.link }))
    .filter((c: HeroCard) => c.src);
  // Dummy: foto Hero Slider + 4 Promo yang sudah ada di Sanity, di-crop portrait.
  const promoBlocks = [homepageData?.promoTop, homepageData?.promoSplitLeft, homepageData?.promoSplitRight, homepageData?.promoBottom].filter((b: any) => b?.image);
  const dummyHeroCards: HeroCard[] = [
    ...(homepageData?.heroImages || []).map((img: any, i: number) => ({
      src: sanityImageUrl(img, 800, 1066, 85), title: i === 0 ? homepageData?.heroTitle : undefined, subtitle: i === 0 ? homepageData?.heroSubtitle?.split('.').slice(0, 2).join('.') : undefined, link: homepageData?.heroButtonLink || '/shop',
    })),
    ...promoBlocks.map((b: any) => ({ src: sanityImageUrl(b.image, 800, 1066, 85), title: b.title, subtitle: b.subtitle, link: b.buttonLink || '/shop' })),
  ].filter((c) => c.src);
  const heroCards = cmsHeroCards.length ? cmsHeroCards : dummyHeroCards;

  const cmsShortcuts: Shortcut[] = (homepageData?.shortcutCircles || [])
    .filter((c: any) => c?.label)
    .map((c: any) => { const u = getSanityImageUrl(c.image); return { src: u ? `${u}${u.includes('?') ? '&' : '?'}w=240&h=240&fit=max` : undefined, eyebrow: c.eyebrow, label: c.label, link: c.link || '/shop' }; });
  const shortcuts: Shortcut[] = cmsShortcuts.length ? cmsShortcuts : [
    { label: 'Promo', eyebrow: 'Sale', link: '/shop?filter=sale', fallbackText: 'Big Sale' },
    ...uniqueCategories.map((c) => ({ src: c.imageUrl ? `${c.imageUrl}?w=240&h=240&fit=max&auto=format` : undefined, eyebrow: c.title, label: c.title, link: `/shop?category=${slugify(c.title)}` })),
  ];

  const cmsBenefits: Benefit[] = (homepageData?.benefitCards || [])
    .filter((b: any) => b?.title)
    .map((b: any) => ({ title: b.title, linkText: b.linkText, link: b.link, iconSrc: b.iconUrl }));
  const iconBox = (bg: string, node: React.ReactNode) => (
    <span className={`w-12 h-12 md:w-14 md:h-14 rounded-xl ${bg} text-white flex items-center justify-center shadow-md rotate-[-6deg]`}>{node}</span>
  );
  const benefits: Benefit[] = cmsBenefits.length ? cmsBenefits : [
    { title: 'Produk Resmi Bose Indonesia\nBergaransi Resmi', linkText: 'Cek ketentuan garansi', link: '/warranty', iconNode: iconBox('bg-[#e4002b]', <ShieldCheck size={26} />) },
    { title: 'Kumpulkan Bose Points\nsetiap belanja', linkText: 'Lihat poin saya', link: '/account', iconNode: iconBox('bg-[#f5b301]', <Coins size={26} />) },
    { title: 'Service Center Resmi\n& Suku Cadang Asli', linkText: 'Ajukan servis', link: '/service', iconNode: iconBox('bg-[#2f6fde]', <Wrench size={24} />) },
  ];

  const lb = homepageData?.lifestyleBanner;
  const lifestyle = lb?.image
    ? { src: sanityImageUrl(lb.image, 2400, 480, 85), mobileSrc: sanityImageUrl(lb.mobileImage, 800, 400, 85) || undefined, eyebrow: lb.eyebrow, title: lb.title, buttonText: lb.buttonText, link: lb.buttonLink, bgColor: lb.bgColor }
    : homepageData?.promoTop?.image
      ? { src: sanityImageUrl(homepageData.promoTop.image, 2400, 480, 85), eyebrow: homepageData.promoTop.subtitle, title: homepageData.promoTop.title, buttonText: 'Lihat Produk', link: homepageData.promoTop.buttonLink || '/shop' }
      : null;

  return (
    <main className="min-h-screen bg-white">
      <Header navData={navData} />
      <HomeSubNav items={subNavItems} />
      <HeroCards cards={heroCards} />
      <ShortcutCircles items={shortcuts} />
      <BenefitCards items={benefits} />
      <LifestyleBanner data={lifestyle} />
      <ProductGridSection title="Produk Baru" href="/shop?filter=new" products={newArrivals} />
      <ProductGridSection title="Sedang Promo" href="/shop?filter=sale" products={trendingProducts} />

      <div className="pt-16">
        <BundleSection bundles={bundles} />
      </div>

      <Suspense fallback={null}>
        <WelcomePopup data={homepageData?.welcomePopup || null} />
      </Suspense>

      {/* CTA Browse All Products */}
      <div className="max-w-[1440px] w-full mx-auto px-4 md:px-8 lg:px-10 pb-12 flex justify-center">
        <Link
          href="/shop"
          className="inline-flex items-center gap-3 px-10 py-4 bg-[#131317] text-white font-black text-[12px] uppercase tracking-[0.2em] hover:bg-black transition-colors shadow-xl"
        >
          Lihat Semua Produk <ChevronRight size={16} />
        </Link>
      </div>

      <div className="max-w-[1440px] mx-auto px-4 md:px-8 lg:px-10 pb-20">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 md:gap-6">
          {homepageData?.promoTop?.image && (
            <div className="col-span-1 md:col-span-2"><PromoCard data={homepageData.promoTop} /></div>
          )}
          {homepageData?.promoSplitLeft?.image && (
            <div className="col-span-1"><PromoCard data={homepageData.promoSplitLeft} /></div>
          )}
          {homepageData?.promoSplitRight?.image && (
            <div className="col-span-1"><PromoCard data={homepageData.promoSplitRight} /></div>
          )}
          {homepageData?.promoBottom?.image && (
            <div className="col-span-1 md:col-span-2"><PromoCard data={homepageData.promoBottom} /></div>
          )}
        </div>
      </div>



      {/* --- PERBAIKAN: WHY BUY FROM PAI (HARDCODED) --- */}
      {/* Menampilkan 4 kartu benefit premium yang mengarah ke halaman Why Buy */}
      <div className="bg-white py-24 border-t border-gray-100 mt-10">
        <div className="max-w-[1440px] mx-auto px-4 md:px-8 lg:px-10 text-center">
          <h2 className="text-3xl md:text-[56px] font-black tracking-tighter mb-16 uppercase text-[#131317] flex items-center justify-center gap-3 md:gap-4 flex-wrap">
            <span>Why buy from</span>
            <img 
              src="/pai.png" 
              alt="PAI Logo" 
              className="h-[32px] sm:h-[45px] md:h-[56px] w-auto object-contain inline-block transform -translate-y-0.5" 
            />
          </h2>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6 md:gap-10 px-4 md:px-0">
            {[
              { title: "Produk Resmi", desc: "Produk Bose original melalui jalur distribusi resmi Indonesia.", icon: <Award className="w-8 h-8" strokeWidth={1.5} /> },
              { title: "Garansi Resmi", desc: "Perlindungan garansi yang lebih jelas sesuai ketentuan yang berlaku.", icon: <ShieldCheck className="w-8 h-8" strokeWidth={1.5} /> },
              { title: "Customer Service", desc: "Bantuan sebelum dan sesudah pembelian dari tim Bose Indonesia.", icon: <Headset className="w-8 h-8" strokeWidth={1.5} /> },
              { title: "Belanja Lebih Aman", desc: "Mengurangi risiko produk tidak resmi, tidak lengkap, atau tanpa support.", icon: <ShieldAlert className="w-8 h-8" strokeWidth={1.5} /> }
            ].map((item, idx) => (
              <Link 
                key={idx} 
                href="/why-buy" 
                className="flex flex-col items-center text-center p-8 bg-white rounded-[24px] shadow-[0_10px_40px_rgba(0,0,0,0.05)] border border-gray-100 hover:-translate-y-2 transition-all duration-500 group"
              >
                {/* FIX: Hover pada lingkaran icon diganti jadi warna hitam pekat */}
                <div className="w-16 h-16 mb-8 bg-gray-50 rounded-full flex items-center justify-center text-[#131317] group-hover:bg-[#131317] group-hover:text-white transition-colors">
                  {/* Ikon dari Lucide React */}
                  {item.icon}
                </div>
                <h3 className="font-bold text-xl md:text-2xl mb-4 leading-tight tracking-tight text-[#131317]">{item.title}</h3>
                <p className="text-gray-600 text-[13px] md:text-base font-medium leading-relaxed max-w-[260px] mb-6">{item.desc}</p>
                {/* FIX: Teks 'Learn more' diganti jadi warna hitam pekat */}
                <span className="text-[#131317] font-bold text-[15px] group-hover:underline flex items-center gap-1">
                  Learn more <ChevronRight size={16} />
                </span>
              </Link>
            ))}
          </div>
        </div>
      </div>

      {/* ... (lanjutan kode lainnya tetap sama) ... */}
      {/* --- REELS SECTION --- */}
      {homepageData?.soundPower && (
        <SoundPowerCarousel data={homepageData.soundPower} />
      )}

      <Footer />
    </main>
  );
}