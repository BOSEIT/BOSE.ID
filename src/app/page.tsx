import Header from '@/components/Header';
import Hero from '@/components/Hero';
import CategoryNav from '@/components/CategoryNav';
import Footer from '@/components/Footer';

// [+] OPTIMASI LAZY LOADING (Core Web Vitals)
// Hanya memuat carousel berat ketika kustomer mulai scroll ke bawah!
import dynamic from 'next/dynamic';
const ProductCarousel = dynamic(() => import('@/components/ProductCarousel'));
const SoundPowerCarousel = dynamic(() => import('@/components/SoundPowerCarousel'));
const BundleSection = dynamic(() => import('@/components/BundleSection'));
import Link from 'next/link';
import Image from 'next/image'; // <-- TAMBAHAN IMPORT INI
import { ChevronRight, Award, ShieldCheck, Headset, ShieldAlert } from 'lucide-react';
import { sanityImageUrl } from '@/lib/sanityImage';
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

  // 2. Ambil data Produk NEW ARRIVALS (Syarat: status == 'preorder')
  const newArrivals = await sanityClient.fetch(`
    *[_type == "product" && status == "preorder"] {
      _id,
      name,
      price,
      originalPrice,
      promoEndDate,
      status,
      "slug": slug.current,
      "imageUrl": images[0].asset->url,
      variants[] {
        colorName,
        colorHex,
        "imageUrls": images[].asset->url
      }
    }
  `);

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
    *[_type == "product" && defined(originalPrice)] {
      _id,
      name,
      price,
      originalPrice,
      promoEndDate,
      status,
      "slug": slug.current,
      "imageUrl": images[0].asset->url,
      variants[] {
        colorName,
        colorHex,
        "imageUrls": images[].asset->url
      }
    }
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

  return (
    <main className="min-h-screen bg-white">
      <Header navData={navData} />
      <Hero data={homepageData} />
      <CategoryNav categories={navData?.shopCategories || []} />

      {newArrivals.length > 0 && (
        <div className="pt-24 max-w-[1440px] w-full mx-auto px-4 md:px-8 lg:px-10 pb-8">
          <div className="flex items-end justify-between mb-12">
            <h2 className="text-4xl md:text-[42px] font-headline font-black text-[#131317] tracking-tighter uppercase">
              New Arrivals
            </h2>
            <Link href="/shop?filter=new" className="text-sm font-bold text-[#131317] uppercase tracking-widest flex items-center gap-1.5 hover:gap-3 transition-all duration-300 pb-1 border-b border-[#131317]">
              View All <ChevronRight size={14} />
            </Link>
          </div>
          <ProductCarousel products={newArrivals} />
        </div>
      )}

      <BundleSection bundles={bundles} />

      {trendingProducts.length > 0 && (
        <div className="pt-8 max-w-[1440px] w-full mx-auto px-4 md:px-8 lg:px-10 pb-12">
          <div className="flex items-end justify-between mb-12">
            <h2 className="text-4xl md:text-[42px] font-headline font-black text-[#131317] tracking-tighter uppercase">
              Trending Products
            </h2>
            <Link href="/shop?filter=sale" className="text-sm font-bold text-[#131317] uppercase tracking-widest flex items-center gap-1.5 hover:gap-3 transition-all duration-300 pb-1 border-b border-[#131317]">
              View All <ChevronRight size={14} />
            </Link>
          </div>
          <ProductCarousel products={trendingProducts} />
        </div>
      )}

      {/* CTA Browse All Products */}
      <div className="max-w-[1440px] w-full mx-auto px-4 md:px-8 lg:px-10 pb-12 flex justify-center">
        <Link
          href="/shop"
          className="inline-flex items-center gap-3 px-10 py-4 bg-[#131317] text-white font-black text-[12px] uppercase tracking-[0.2em] hover:bg-black transition-colors shadow-xl"
        >
          Browse All Products <ChevronRight size={16} />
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