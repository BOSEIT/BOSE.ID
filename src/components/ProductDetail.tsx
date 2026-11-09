"use client";

import { useState, useEffect, useRef } from 'react';
import Link from 'next/link';
import Image from 'next/image';
import { PremiumToast, PremiumAlert } from '@/lib/premiumAlert';
import { ChevronRight, Plus, Minus, Heart, Check, ChevronUp, ChevronDown, ChevronLeft, Star, MapPin, X, MessageSquare, GitCompare } from 'lucide-react';
import { useCartStore } from '../store/cart';
import { useWishlistStore } from '../store/wishlist';
import { useCompareStore } from '../store/compare';
import { useRecentlyViewedStore } from '../store/recentlyViewed';
import { KrTag } from './ProductCard';
import dynamic from 'next/dynamic';
const ProductCarousel = dynamic(() => import('./ProductCarousel'), { ssr: false });
import { db, auth } from '@/lib/firebase';
import { doc, getDoc, getDocs, collection, query, where, addDoc, orderBy, serverTimestamp } from 'firebase/firestore';
import { onAuthStateChanged, User } from 'firebase/auth';
import { sanityImageUrl, getSanityImageUrl, type SanityImageRef } from '@/lib/sanityImage';


// Feature flags — flip to true when the feature is ready to launch

// [+] FIX: Sanity hotspot x/y disimpan relatif terhadap area crop yang diset di
// Studio, bukan terhadap file mentah — CSS object-position dari hotspot mentah
// jadi salah begitu editor nge-crop gambarnya. Minta Sanity CDN yang crop
// hotspot+crop-aware server-side (fit=crop&crop=focalpoint) per breakpoint,
// sama pola dengan src/lib/sanityImage.ts di homepage, lalu object-cover
// default yang menampilkannya. Foto-foto ini aspect-ratio-nya berubah drastis
// antar breakpoint (mis. aspect-[4/3] di HP jadi aspect-[21/9] di desktop)
// makanya tiap style butuh target crop mobile & desktop sendiri-sendiri.
const LONGDESC_CROPS: Record<string, { mobile: [number, number]; desktop: [number, number] }> = {
  style1: { mobile: [1280, 720], desktop: [1600, 1000] }, // aspect-video (HP) -> aspect-[16/10] (desktop)
  style2: { mobile: [1000, 1000], desktop: [800, 1000] }, // aspect-square (HP) -> aspect-[4/5] (desktop)
  style3: { mobile: [1000, 1000], desktop: [1200, 900] }, // aspect-square (HP) -> aspect-[4/3] (desktop)
  style4: { mobile: [1000, 1000], desktop: [1280, 720] }, // aspect-square (HP) -> aspect-video (desktop)
};
const FEATURE_MOBILE_CROP: [number, number] = [1200, 900]; // aspect-[4/3]
const FEATURE_DESKTOP_CROP: [number, number] = [1680, 720]; // aspect-[21/9]

// Render dua <Image> (desktop & mobile) dari satu field gambar Sanity mentah,
// masing-masing di-crop server-side sesuai target breakpoint-nya.
function ResponsiveSanityImage({
  image,
  mobileCrop,
  desktopCrop,
  alt,
  className,
  sizes = '100vw',
}: {
  image?: SanityImageRef;
  mobileCrop: [number, number];
  desktopCrop: [number, number];
  alt?: string;
  className?: string;
  sizes?: string;
}) {
  const desktopSrc = sanityImageUrl(image, ...desktopCrop, 90);
  const mobileSrc = sanityImageUrl(image, ...mobileCrop, 90);
  if (!desktopSrc && !mobileSrc) return null;
  return (
    <>
      <Image src={desktopSrc} alt={alt || 'Image'} fill sizes={sizes} className={`${className || ''} hidden md:block`} />
      <Image src={mobileSrc} alt={alt || 'Image'} fill sizes={sizes} className={`${className || ''} md:hidden`} />
    </>
  );
}

// [+] FUNGSI MENGUBAH LINK YOUTUBE BIASA JADI LINK EMBED
const getYoutubeEmbedUrl = (url: string) => {
  if (!url || typeof url !== 'string') return null;
  const regExp = /^.*(youtu.be\/|v\/|u\/\w\/|embed\/|watch\?v=|&v=)([^#&?]*).*/;
  const match = url.match(regExp);
  
  // Jika ID YouTube ketemu (panjangnya selalu 11 karakter), buat link embed autoplay & mute
  if (match && match[2].length === 11) {
    return `https://www.youtube-nocookie.com/embed/${match[2]}?autoplay=1&mute=1&loop=1&playlist=${match[2]}&controls=0&modestbranding=1`;
  }
  return null;
};

// --- Sub-Komponen DYNAMIC LONG DESCRIPTION BLOCKS ---
const SmartVideo = ({ src, className }: { src: string, className?: string }) => {
  const videoRef = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            videoRef.current?.play().catch(() => {});
          } else {
            videoRef.current?.pause();
          }
        });
      },
      { threshold: 0.5 }
    );
    if (videoRef.current) observer.observe(videoRef.current);
    return () => observer.disconnect();
  }, []);
  return <video ref={videoRef} src={src} loop muted playsInline className={className} />;
};

// --- Click-to-play YouTube dengan thumbnail ---
function YouTubeEmbed({ url, className }: { url: string; className?: string }) {
  const [active, setActive] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const ytId = url.match(/(?:youtu\.be\/|v\/|watch\?v=|embed\/)([^#&?]{11})/)?.[1];
  if (!ytId) return null;
  const thumb = `https://img.youtube.com/vi/${ytId}/maxresdefault.jpg`;

  return (
    <div
      ref={containerRef}
      className={`w-full aspect-video rounded-none overflow-hidden bg-black shadow-xl relative cursor-pointer group ${className || ''}`}
      onClick={() => setActive(true)}
    >
      {active ? (
        <iframe
          src={`https://www.youtube-nocookie.com/embed/${ytId}?autoplay=1&controls=1&modestbranding=1&rel=0`}
          className="absolute inset-0 w-full h-full border-0"
          allow="autoplay; encrypted-media; fullscreen"
          allowFullScreen
        />
      ) : (
        <>
          <img src={thumb} alt="video" className="absolute inset-0 w-full h-full object-cover transition-transform duration-700 group-hover:scale-105" />
          <div className="absolute inset-0 bg-black/25 flex items-center justify-center">
            <div className="w-20 h-20 bg-black/60 rounded-full flex items-center justify-center backdrop-blur-md group-hover:scale-110 transition-transform duration-300 shadow-2xl">
              <svg viewBox="0 0 24 24" className="w-8 h-8 text-white fill-current ml-1.5"><path d="M8 5v14l11-7z"/></svg>
            </div>
          </div>
        </>
      )}
    </div>
  );
}

// --- Gambar panjang dengan collapse/expand ---
function CollapsibleImage({ img, title }: { img: any; title?: string }) {
  const [expanded, setExpanded] = useState(false);
  const [isTall, setIsTall] = useState(false);
  const imgRef = useRef<HTMLImageElement>(null);
  const imgUrl = getSanityImageUrl(img);

  useEffect(() => {
    if (imgRef.current && imgRef.current.complete) {
      const threshold = window.innerHeight * 0.75;
      if (imgRef.current.clientHeight > threshold || imgRef.current.naturalHeight > 1400) {
        setIsTall(true);
      }
    }
  }, [imgUrl]);

  if (!imgUrl) return null;

  const handleImageLoad = () => {
    if (imgRef.current) {
      const threshold = window.innerHeight * 0.75;
      if (imgRef.current.clientHeight > threshold || imgRef.current.naturalHeight > 1400) {
        setIsTall(true);
      }
    }
  };

  return (
    <div className="w-full">
      <div className={`relative overflow-hidden transition-[max-height] duration-700 ease-[cubic-bezier(0.16,1,0.3,1)] ${isTall && !expanded ? 'max-h-[70vh]' : 'max-h-none'}`}>
        <img
          ref={imgRef}
          src={imgUrl}
          alt={title || ''}
          className="w-full h-auto block"
          loading="lazy"
          onLoad={handleImageLoad}
        />
        {isTall && !expanded && (
          <div className="absolute bottom-0 left-0 w-full h-32 bg-gradient-to-t from-white to-transparent pointer-events-none" />
        )}
      </div>
      {isTall && (
        <div className="flex justify-center mt-4 mb-8">
          <button
            onClick={() => setExpanded(v => !v)}
            className="text-[11px] font-bold uppercase tracking-widest border border-gray-300 px-6 py-2.5 rounded-none hover:border-black transition-colors"
          >
            {expanded ? 'Lebih Sedikit ↑' : 'Lihat Selengkapnya ↓'}
          </button>
        </div>
      )}
    </div>
  );
}

// --- Sub-Komponen DYNAMIC LONG DESCRIPTION BLOCKS ---
const LongDescriptionRenderer = ({ blocks }: { blocks: any[] }) => {
  if (!blocks || blocks.length === 0) return null;

  return (
    <div className="w-full pb-32 flex flex-col gap-24 md:gap-40 pt-16 border-t border-gray-100">
      {blocks.map((block, idx) => {
        const { layoutStyle, title, description, images } = block;
        const videoSrc = block.videoFileUrl || block.videoUrl?.asset?.url || block.videoUrl;

        const renderVideo = (src: string) => {
          const embedUrl = getYoutubeEmbedUrl(src);
          const isDirectVid = /\.(mp4|webm|mov|ogg)(\?.*)?$/i.test(src);
          if (embedUrl) return <YouTubeEmbed url={src} />;
          if (isDirectVid) return (
            <div className="w-full aspect-video rounded-none overflow-hidden bg-black shadow-xl relative">
              <SmartVideo src={src} className="w-full h-full object-cover opacity-90" />
            </div>
          );
          return null;
        };

        if (layoutStyle === 'style1') {
          return (
            <div key={idx} className="flex flex-col lg:flex-row items-center gap-10 lg:gap-20">
              <div className="w-full lg:w-1/3">
                <h3 className="text-3xl md:text-5xl font-black uppercase tracking-tighter mb-6 leading-[1.1] text-[#131317]">{title}</h3>
                <p className="text-gray-500 font-medium text-base md:text-lg leading-relaxed">{description}</p>
              </div>
              <div className="w-full lg:w-2/3">
                {videoSrc ? renderVideo(videoSrc) : images?.length > 1 ? (
                  <div className="flex overflow-x-auto snap-x hide-scrollbar gap-4 pb-4">
                    {images.map((img: any, i: number) => (
                      <div key={i} className="min-w-full lg:min-w-[80%] snap-center relative aspect-video md:aspect-[16/10] rounded-none overflow-hidden bg-[#f4f4f5]">
                        <ResponsiveSanityImage image={img} mobileCrop={LONGDESC_CROPS.style1.mobile} desktopCrop={LONGDESC_CROPS.style1.desktop} alt={title || 'Image'} className="object-cover" />
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="relative w-full aspect-video md:aspect-[16/10] rounded-none overflow-hidden bg-[#f4f4f5]">
                    {images?.[0] && <ResponsiveSanityImage image={images[0]} mobileCrop={LONGDESC_CROPS.style1.mobile} desktopCrop={LONGDESC_CROPS.style1.desktop} alt={title || 'Image'} className="object-cover" />}
                  </div>
                )}
              </div>
            </div>
          );
        }

        if (layoutStyle === 'style2') {
          return (
            <div key={idx} className="flex flex-col lg:flex-row items-center gap-10 lg:gap-20">
              <div className="w-full lg:w-1/3">
                <h3 className="text-3xl md:text-5xl font-black uppercase tracking-tighter mb-6 leading-[1.1] text-[#131317]">{title}</h3>
                <p className="text-gray-500 font-medium text-base md:text-lg leading-relaxed">{description}</p>
              </div>
              <div className="w-full lg:w-2/3 flex flex-col gap-4">
                {videoSrc && renderVideo(videoSrc)}
                {images && images.length >= 2 && (
                  <div className="grid grid-cols-2 gap-4 md:gap-6">
                    {images.slice(0, 2).map((img: any, i: number) => (
                      <div key={i} className="relative w-full aspect-square md:aspect-[4/5] rounded-none overflow-hidden bg-[#f4f4f5]">
                        <ResponsiveSanityImage image={img} mobileCrop={LONGDESC_CROPS.style2.mobile} desktopCrop={LONGDESC_CROPS.style2.desktop} alt={title || 'Image'} className="object-cover" />
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          );
        }

        if (layoutStyle === 'style3') {
          return (
            <div key={idx} className="flex flex-col lg:flex-row-reverse items-center gap-10 lg:gap-20">
              <div className="w-full lg:w-1/3">
                <h3 className="text-3xl md:text-5xl font-black uppercase tracking-tighter mb-6 leading-[1.1] text-[#131317]">{title}</h3>
                <p className="text-gray-500 font-medium text-base md:text-lg leading-relaxed">{description}</p>
              </div>
              <div className="w-full lg:w-2/3">
                {videoSrc ? renderVideo(videoSrc) : (
                  <div className="relative w-full aspect-square md:aspect-[4/3] rounded-none overflow-hidden bg-[#f4f4f5]">
                    {images?.[0] && <ResponsiveSanityImage image={images[0]} mobileCrop={LONGDESC_CROPS.style3.mobile} desktopCrop={LONGDESC_CROPS.style3.desktop} alt={title || 'Image'} className="object-cover" />}
                  </div>
                )}
              </div>
            </div>
          );
        }

        if (layoutStyle === 'style4') {
          return (
            <div key={idx} className="flex flex-col gap-10 md:gap-16">
              <div className="w-full max-w-3xl mx-auto text-center">
                <h3 className="text-3xl md:text-5xl font-black uppercase tracking-tighter mb-6 leading-[1.1] text-[#131317]">{title}</h3>
                <p className="text-gray-500 font-medium text-base md:text-lg leading-relaxed">{description}</p>
              </div>
              
              {videoSrc && renderVideo(videoSrc)}

              {images && images.length >= 2 && (
                <div className="grid grid-cols-2 gap-4 md:gap-8">
                  {images.slice(0, 2).map((img: any, i: number) => (
                    <div key={i} className="relative w-full aspect-square md:aspect-video rounded-none overflow-hidden bg-[#f4f4f5]">
                      <ResponsiveSanityImage image={img} mobileCrop={LONGDESC_CROPS.style4.mobile} desktopCrop={LONGDESC_CROPS.style4.desktop} alt={title || 'Image'} className="object-cover" />
                    </div>
                  ))}
                </div>
              )}
            </div>
          );
        }

        // [+] ADD STYLE 5: SEAMLESS IMAGES LOOP (MARKETPLACE BANNER) — tall images auto-collapse
        if (layoutStyle === 'style5') {
          return (
            <div key={idx} className="w-full flex flex-col -my-6">
              {(title || description) && (
                <div className="max-w-3xl mx-auto text-center mb-10 px-4">
                  {title && <h3 className="text-3xl md:text-5xl font-black uppercase tracking-tighter mb-4 leading-[1.1] text-[#131317]">{title}</h3>}
                  {description && <p className="text-gray-500 font-medium text-base md:text-lg leading-relaxed whitespace-pre-line">{description}</p>}
                </div>
              )}
              {images?.map((img: any, i: number) => (
                <CollapsibleImage key={i} img={img} title={title} />
              ))}
              {videoSrc && (
                <div className="mt-6">
                  {renderVideo(videoSrc)}
                </div>
              )}
            </div>
          );
        }

        return null;
      })}
    </div>
  );
};

// Sub-Komponen untuk Carousel Gambar Features
const FeatureCarousel = ({ feature }: { feature: any }) => {
  const [imgIdx, setImgIdx] = useState(0);
  const images = feature.images || [];

  if (images.length === 0) return null;

  const nextImg = () => setImgIdx((prev) => (prev + 1) % images.length);
  const prevImg = () => setImgIdx((prev) => (prev === 0 ? images.length - 1 : prev - 1));

  return (
    <div className="w-full relative bg-[#131317] aspect-[4/3] md:aspect-[21/9] flex flex-col justify-end overflow-hidden rounded-none shadow-2xl group">
      {/* [+] FIX: aspect ratio berubah drastis 4:3 (HP) -> 21:9 (desktop) — minta Sanity CDN
          crop hotspot+crop-aware server-side per breakpoint biar fokus foto ga hilang saat crop */}
      <ResponsiveSanityImage image={images[imgIdx]} mobileCrop={FEATURE_MOBILE_CROP} desktopCrop={FEATURE_DESKTOP_CROP} alt={feature.title} className="object-cover mix-blend-screen transition-all duration-1000 group-hover:scale-105" />
      <div className="absolute inset-0 bg-gradient-to-t from-black/90 via-black/20 to-transparent pointer-events-none" />
      
      <div className="relative z-10 p-8 md:p-16 max-w-3xl">
        <h3 className="text-3xl md:text-5xl font-black text-white tracking-tighter mb-4 uppercase drop-shadow-lg">{feature.title}</h3>
        <p className="text-white md:text-xl font-medium leading-relaxed opacity-90 drop-shadow-md">{feature.description}</p>
      </div>

      {images.length > 1 && (
        <div className="absolute bottom-6 left-8 md:left-16 right-8 md:right-16 flex justify-between items-center z-20">
          <div className="flex gap-2">
            {images.map((_: any, idx: number) => (
              <button 
                key={idx} 
                onClick={() => setImgIdx(idx)}
                className={`w-2.5 h-2.5 rounded-full transition-all duration-300 ${imgIdx === idx ? 'bg-white scale-125' : 'bg-white/40 hover:bg-white/70'}`}
              />
            ))}
          </div>
          <div className="flex gap-4">
            <button onClick={prevImg} className="w-10 h-10 rounded-full border border-white/50 backdrop-blur-md flex items-center justify-center text-white hover:bg-white hover:text-black transition-colors shadow-lg">
              <ChevronLeft className="w-5 h-5" />
            </button>
            <button onClick={nextImg} className="w-10 h-10 rounded-full border border-white/50 backdrop-blur-md flex items-center justify-center text-white hover:bg-white hover:text-black transition-colors shadow-lg">
              <ChevronRight className="w-5 h-5" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
};

function ShoppingCartIcon() {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="M2 3h2.6l2.3 11.2a1.5 1.5 0 0 0 1.5 1.2h8.9a1.5 1.5 0 0 0 1.5-1.1L21 7H5.6" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />
      <circle cx="9.5" cy="19.5" r="1.4" fill="currentColor" /><circle cx="17" cy="19.5" r="1.4" fill="currentColor" />
    </svg>
  );
}

export default function ProductDetail({ product }: { product: any }) {
  const { addToCart } = useCartStore();
  const [isLightboxOpen, setIsLightboxOpen] = useState(false);
  const { items: wishlistItems, toggleWishlist } = useWishlistStore();
  const { items: recentlyViewed, addViewedItem } = useRecentlyViewedStore();
  const { items: compareItems, toggle: toggleCompare } = useCompareStore();
  const isWishlisted = wishlistItems.some((item) => item.id === product._id);
  const isCompared = compareItems.some((item) => item.id === product._id);

  // Rekam jejak produk yang sedang dilihat ke Local Storage
  useEffect(() => {
    if (product && product._id) {
      addViewedItem({
        _id: product._id,
        name: product.name,
        slug: (typeof product.slug === 'object' ? (product.slug as any)?.current : product.slug) || product._id,
        price: product.price,
        originalPrice: product.originalPrice,
        imageUrl: product.imageUrl || product.images?.[0],
        status: product.status,
        variants: product.variants || []
      });
    }
  }, [product._id]);
  
  const [currentUser, setCurrentUser] = useState<User | null>(null);
  const [activeVariant, setActiveVariant] = useState(0);
  const [activeImage, setActiveImage] = useState(0);
  const [activeTab, setActiveTab] = useState('overview');
  
  {/* FIX: Set default state ke 'box' agar What's in the box langsung terbuka */}
  const [openSection, setOpenSection] = useState<string | null>('box');
  const [openFaqItem, setOpenFaqItem] = useState<number | null>(null);
  const [showAllMini, setShowAllMini] = useState(false);
  const [isDescriptionExpanded, setIsDescriptionExpanded] = useState(false);
  

  const [isLiveMode, setIsLiveMode] = useState(false);
  const [totalLiveStock, setTotalLiveStock] = useState(0);
  const [totalReservedStock, setTotalReservedStock] = useState(0);
  const [colorStockMap, setColorStockMap] = useState<Record<string, number>>({});
  const [notifyEmail, setNotifyEmail] = useState('');
  const [notifySubmitting, setNotifySubmitting] = useState(false);
  const [notifyDone, setNotifyDone] = useState(false);
  const [storeStocks, setStoreStocks] = useState<any[]>([]);
  const [showStoreModal, setShowStoreModal] = useState(false);
  const [timeLeft, setTimeLeft] = useState({ hrs: 0, mins: 0 });

  // STATE UNTUK REVIEW
  const [reviews, setReviews] = useState<any[]>([]);
  const [newRating, setNewRating] = useState(5);
  const [newComment, setNewComment] = useState('');
  const [isSubmittingReview, setIsSubmittingReview] = useState(false);
  const [avgRating, setAvgRating] = useState(0);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (user) => {
      setCurrentUser(user);
    });
    return () => unsubscribe();
  }, []);


  useEffect(() => {
    const fetchLiveEngine = async () => {
      // Segarkan stok dari Accurate kalau sudah basi (server yang memutuskan & membatasi).
      fetch('/api/accurate/sync-stock', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'stale' }) }).catch(() => {});
      const configSnap = await getDoc(doc(db, "settings", "global_config"));
      const isLive = configSnap.exists() ? configSnap.data().isLive : false;
      setIsLiveMode(isLive);

      if (isLive && product._id) {
        const pSnap = await getDoc(doc(db, "products", product._id));
        const storesSnap = await getDocs(collection(db, "stores"));

        if (pSnap.exists()) {
          const pData = pSnap.data();
          const registry = pData.serialNumbersRegistry || {};
          const fbStocks = pData.stocks || {};
          const allColors: string[] = (product.variants || []).map((v: any) => v.colorName || 'Standard');
          const currentColor = allColors[activeVariant] || 'Standard';

          // Hitung stok per warna (semua toko) sekaligus
          const stockMap: Record<string, number> = {};
          allColors.forEach(color => { stockMap[color] = 0; });

          let totalReady = 0;
          let totalReserved = 0;
          const storeAvailability: any[] = [];

          storesSnap.docs.forEach(sDoc => {
            const storeData = sDoc.data();
            allColors.forEach(color => {
              const sns: any[] = registry[sDoc.id]?.[color] || [];
              let readyQty = sns.filter((sn: any) => sn.status === 'READY_FOR_SALE').length;
              // Fallback ke stocks: jika toko belum memiliki serial number registry (misal toko baru / stok unlimited)
              if (readyQty === 0 && (fbStocks[sDoc.id]?.[color] ?? 0) > 0) {
                readyQty = fbStocks[sDoc.id][color];
              }

              stockMap[color] = (stockMap[color] || 0) + readyQty;
              if (color === currentColor) {
                const reservedQty = sns.filter((sn: any) => sn.status === 'RESERVED').length;
                totalReady += readyQty;
                totalReserved += reservedQty;
                if (readyQty > 0 || reservedQty > 0) {
                  storeAvailability.push({
                    name: storeData.name,
                    type: storeData.type,
                    qty: readyQty,
                    isUnlimited: readyQty >= 9999 || (fbStocks[sDoc.id]?.[color] ?? 0) >= 9999,
                  });
                }
              }
            });
          });

          setColorStockMap(stockMap);
          setTotalLiveStock(totalReady);
          setTotalReservedStock(totalReserved);
          setStoreStocks(storeAvailability.filter(s => s.qty > 0));
        }
      }
    };
    fetchLiveEngine();
  }, [product._id, activeVariant]);

  // FETCH REVIEWS
  const fetchReviews = async () => {
    try {
      const q = query(collection(db, "reviews"), where("productId", "==", product._id), orderBy("createdAt", "desc"));
      const snap = await getDocs(q);

      const fetchedReviews = snap.docs.map(doc => ({ id: doc.id, ...(doc.data() as any) }));

      // Cross-check with orders to mark verified purchasers
      const uniqueUserIds = [...new Set(fetchedReviews.map((r: any) => r.userId).filter(Boolean))] as string[];
      const verifiedSet = new Set<string>();
      await Promise.all(uniqueUserIds.map(async (uid) => {
        const ordersQ = query(collection(db, 'orders'), where('customerId', '==', uid), where('status', 'in', ['PAID', 'PROCESSING', 'SHIPPED', 'COMPLETED']));
        const ordersSnap = await getDocs(ordersQ);
        for (const orderDoc of ordersSnap.docs) {
          const items: any[] = orderDoc.data().items || [];
          if (items.some((item: any) => item.id === product._id)) {
            verifiedSet.add(uid);
            break;
          }
        }
      }));

      const reviewsWithVerified = fetchedReviews.map((r: any) => ({ ...r, verifiedPurchase: verifiedSet.has(r.userId) }));
      setReviews(reviewsWithVerified);

      if (fetchedReviews.length > 0) {
        const total = fetchedReviews.reduce((sum, rev: any) => sum + (rev.rating || 0), 0);
        setAvgRating(total / fetchedReviews.length);
      }
    } catch (error) {
      console.error("Gagal menarik ulasan:", error);
    }
  };

  useEffect(() => {
    fetchReviews();
  }, [product._id]);

  useEffect(() => {
    const calcTime = () => {
      const now = new Date();
      const cutoff = new Date();
      cutoff.setHours(15, 0, 0, 0); 
      
      if (now > cutoff) setTimeLeft({ hrs: 0, mins: 0 }); 
      else {
        const diffMs = cutoff.getTime() - now.getTime();
        setTimeLeft({
          hrs: Math.floor(diffMs / (1000 * 60 * 60)),
          mins: Math.floor((diffMs % (1000 * 60 * 60)) / (1000 * 60))
        });
      }
    };
    calcTime();
    const timer = setInterval(calcTime, 60000);
    return () => clearInterval(timer);
  }, []);

  const handleScrollTo = (id: string) => {
    setActiveTab(id);
    const element = document.getElementById(id);
    if (element) {
      const offset = 60; // bar tab sticky 42px + ruang
      const offsetPosition = element.getBoundingClientRect().top + window.pageYOffset - offset;
      window.scrollTo({ top: offsetPosition, behavior: 'smooth' });
    }
  };

  const toggleSection = (section: string) => {
    setOpenSection(prev => prev === section ? null : section);
  };

  const handleSubmitReview = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentUser) return PremiumAlert.fire({ title: 'Akses Ditolak', text: 'Silakan login untuk memberikan ulasan.', icon: 'warning' });
    if (!newComment.trim()) return PremiumAlert.fire({ title: 'Form Kosong', text: 'Komentar tidak boleh kosong.', icon: 'warning' });
    
    setIsSubmittingReview(true);
    try {
      await addDoc(collection(db, "reviews"), {
        productId: product._id,
        userId: currentUser.uid,
        userName: currentUser.displayName || 'Bose Customer',
        rating: newRating,
        comment: newComment.trim(),
        createdAt: serverTimestamp()
      });
      setNewComment('');
      setNewRating(5);
      fetchReviews();
      PremiumAlert.fire({ title: 'Berhasil', text: 'Terima kasih! Ulasan Anda telah diterbitkan.', icon: 'success' });
    } catch (error) {
      PremiumAlert.fire({ title: 'Gagal', text: 'Gagal mengirim ulasan.', icon: 'error' });
    } finally {
      setIsSubmittingReview(false);
    }
  };

  const currentVariant = product.variants?.[activeVariant] || null;
  const rawImages = currentVariant?.imageUrls || (product.imageUrl ? [product.imageUrl] : []);
  
  const currentImages = rawImages.map((img: string) => img ? `${img}?w=1200&q=100&auto=format` : '');
  
  // [+] FIX: REFS & FUNGSI UNTUK SENSOR SWIPE GAMBAR DI HP
  const touchStartRef = useRef(0);
  const touchEndRef = useRef(0);

  const handleTouchStart = (e: React.TouchEvent) => {
    touchStartRef.current = e.targetTouches[0].clientX;
    touchEndRef.current = e.targetTouches[0].clientX; // Reset posisi akhir
  };
  const handleTouchMove = (e: React.TouchEvent) => {
    touchEndRef.current = e.targetTouches[0].clientX;
  };
  const handleTouchEnd = () => {
    if (!currentImages || currentImages.length <= 1) return;
    const distance = touchStartRef.current - touchEndRef.current;
    
    // Geser ke kanan / kiri kalau ditarik lebih dari 50 pixel
    if (distance > 50) setActiveImage(prev => (prev + 1) % currentImages.length);
    if (distance < -50) setActiveImage(prev => prev === 0 ? currentImages.length - 1 : prev - 1);
  };

  const isPreorder = product.status === 'preorder';
  const displayedMiniFeatures = showAllMini ? product.miniFeatures : product.miniFeatures?.slice(0, 4);


  // ===== Turunan data untuk tampilan gaya bose.co.kr =====
  const hasDiscount = Boolean(product.originalPrice && product.originalPrice > product.price && (!product.promoEndDate || new Date(product.promoEndDate) > new Date()));
  const discountPercent = hasDiscount ? Math.round(((product.originalPrice - product.price) / product.originalPrice) * 100) : 0;
  const isSoldOutLive = isLiveMode && totalLiveStock === 0 && totalReservedStock === 0;
  const pdpTags: { text: string; tone: 'dark' | 'blue' | 'red' | 'gray' }[] = [];
  if (product.isNewItem) pdpTags.push({ text: 'NEW', tone: 'dark' });
  if (hasDiscount && product.promoEndDate) pdpTags.push({ text: 'TIME SALE', tone: 'red' });
  (product.cardTags || []).forEach((t: string) => {
    if (t === 'best') pdpTags.push({ text: 'BEST', tone: 'blue' });
    if (t === 'pick') pdpTags.push({ text: 'PILIHAN', tone: 'red' });
    if (t === 'hot') pdpTags.push({ text: 'HOT', tone: 'red' });
  });
  if (product.status === 'out-of-stock' || isSoldOutLive) pdpTags.push({ text: 'SOLDOUT', tone: 'gray' });
  const cornerBadge = isPreorder ? 'PRE-ORDER' : product.isNewItem ? 'BARU' : null;
  const categoryLabel = product.category || 'Produk';
  const categoryHref = product.category ? `/shop?category=${String(product.category).toLowerCase().replace(/\s+/g, '-').replace(/[^\w-]+/g, '')}` : '/shop';
  const mainDesc = product.tagline || (typeof product.description === 'string' ? product.description : '');

  const doAddToCart = (silent = false) => {
    const colorName = currentVariant?.colorName || 'Standard';
    addToCart({ id: `${product._id}-${colorName}`, name: product.name, price: product.price, image: currentImages[0], quantity: 1, color: colorName });
    if (silent) return;
    PremiumToast.fire({
      icon: undefined, toast: true, position: 'top-end', timer: 3500, showConfirmButton: false, background: '#181818',
      customClass: { popup: '!rounded-none !p-0 !mt-24 !mr-4' },
      html: `<div style="display:flex;align-items:center;gap:10px;padding:12px;width:min(300px,calc(100vw - 2rem));box-sizing:border-box;color:#fff;font-size:12px;">
        <img src="${currentImages[0]}" style="width:40px;height:40px;object-fit:contain;background:#f4f4f4;" alt="" />
        <span style="flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">Masuk keranjang: ${product.name}</span>
        <a href="/cart" style="color:#fff;font-weight:700;text-decoration:underline;white-space:nowrap;">Lihat</a></div>`,
    });
  };
  const doCompare = () => {
    if (!isCompared && compareItems.length >= 3) {
      PremiumToast.fire({ icon: undefined, toast: true, position: 'top-end', timer: 3000, showConfirmButton: false, background: '#181818',
        customClass: { popup: '!rounded-none !p-0 !mt-24 !mr-4' }, html: `<div style="padding:12px;color:#fff;font-size:12px;">Maksimal 3 produk untuk dibandingkan.</div>` });
      return;
    }
    toggleCompare({
      id: product._id, name: product.name, price: product.price, originalPrice: product.originalPrice, image: currentImages[0],
      slug: (typeof product.slug === 'object' ? (product.slug as any)?.current : product.slug) || product._id,
      category: product.category,
      filterFeatures: (product.filterFeatures || []).map((f: any) => typeof f === 'string' ? { title: f } : f),
      miniFeatures: product.miniFeatures || [],
    });
  };
  const doShare = async () => {
    const url = window.location.href;
    try {
      if (navigator.share) await navigator.share({ title: product.name, url });
      else { await navigator.clipboard.writeText(url); PremiumToast.fire({ icon: undefined, toast: true, position: 'top-end', timer: 2500, showConfirmButton: false, background: '#181818', customClass: { popup: '!rounded-none !p-0 !mt-24 !mr-4' }, html: `<div style="padding:12px;color:#fff;font-size:12px;">Link produk disalin.</div>` }); }
    } catch { /* dibatalkan */ }
  };

  const pdpTabs = [
    { id: 'overview', label: 'Detail Produk' },
    { id: 'details', label: 'Spesifikasi' },
    { id: 'reviews', label: `Ulasan (${reviews.length})` },
    ...(product.relatedAccessories?.length > 0 ? [{ id: 'accessories', label: 'Aksesori' }] : []),
  ];

  return (
    <div className="kr-ui w-full pb-24 relative bg-white">
      {/*
        Bagian atas detail produk — ukuran dari bose.co.kr (shop_view):
        breadcrumb 17px; galeri 635px + thumbnail 60px; kotak beli 540px (judul Poppins 26px,
        harga 26px bold, kotak info #f5f5f5 r8, tabel info 15px, warna persegi, tombol 46px);
        bar tab 42px abu-abu dengan tab aktif hitam.
      */}
      <div className="max-w-[1340px] mx-auto px-[15px] md:px-[20px] pt-[16px] md:pt-[56px]">
        <nav aria-label="Breadcrumb" className="hidden md:flex items-center gap-[10px] text-[14px] md:text-[17px] leading-[23px]">
          <Link href="/" className="text-[rgba(24,24,24,0.4)] hover:text-[#181818]">Home</Link>
          <ChevronRight size={14} className="text-[rgba(24,24,24,0.4)]" />
          <Link href={categoryHref} className="text-[#181818] hover:underline">{categoryLabel}</Link>
        </nav>

        <div id="overview-top" className="mt-0 md:mt-[18px] grid grid-cols-1 lg:grid-cols-[635px_minmax(0,540px)] lg:justify-between gap-[28px] lg:gap-[40px]">
          {/* ===== GALERI ===== */}
          <div>
            <div
              onClick={() => { const d = Math.abs(touchStartRef.current - touchEndRef.current); if (d < 10) setIsLightboxOpen(true); }}
              onTouchStart={handleTouchStart} onTouchMove={handleTouchMove} onTouchEnd={handleTouchEnd}
              className="group relative -mx-[15px] md:mx-0 w-[calc(100%+30px)] md:w-full aspect-square bg-[#f4f4f4] overflow-hidden cursor-zoom-in touch-pan-y"
            >
              {currentImages.length > 0 ? (
                <div className="flex w-full h-full transition-transform duration-500 ease-out" style={{ transform: `translateX(-${activeImage * 100}%)` }}>
                  {currentImages.map((img: string, idx: number) => (
                    <div key={idx} className="relative min-w-full h-full flex-shrink-0">
                      <Image src={img} alt={`${product.name} — foto ${idx + 1}`} fill unoptimized sizes="(max-width: 1024px) 100vw, 635px" priority={idx === 0}
                        className="object-contain mix-blend-multiply p-[4%]" />
                    </div>
                  ))}
                </div>
              ) : (
                <div className="absolute inset-0 flex items-center justify-center text-[13px] text-[#999]">Foto belum tersedia</div>
              )}
              {currentImages.length > 1 && (
                <span className={`md:hidden absolute left-[12px] ${product.cardHighlight ? 'bottom-[48px]' : 'bottom-[12px]'} bg-[rgba(0,0,0,0.45)] text-white text-[12px] leading-[20px] px-[10px] rounded-[10px]`}>
                  {activeImage + 1} / {currentImages.length}
                </span>
              )}
              {cornerBadge && (
                <span className="absolute top-[4px] left-[4px] bg-[#ff0000] text-white text-[13px] leading-[22px] p-[6px] rounded-[3px]">{cornerBadge}</span>
              )}
              {product.cardHighlight && (
                <div className="absolute inset-x-0 bottom-0 h-[40px] bg-[rgba(33,33,33,0.64)] text-white text-[14px] leading-[24px] p-[8px] text-center truncate">{product.cardHighlight}</div>
              )}
              {currentImages.length > 1 && (
                <>
                  <button type="button" aria-label="Foto sebelumnya" onClick={(e) => { e.stopPropagation(); setActiveImage((p) => (p === 0 ? currentImages.length - 1 : p - 1)); }}
                    className="hidden md:flex absolute left-[12px] top-1/2 -translate-y-1/2 w-[44px] h-[44px] rounded-full bg-white border border-[rgba(0,0,0,0.1)] items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity">
                    <ChevronLeft size={20} />
                  </button>
                  <button type="button" aria-label="Foto berikutnya" onClick={(e) => { e.stopPropagation(); setActiveImage((p) => (p + 1) % currentImages.length); }}
                    className="hidden md:flex absolute right-[12px] top-1/2 -translate-y-1/2 w-[44px] h-[44px] rounded-full bg-white border border-[rgba(0,0,0,0.1)] items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity">
                    <ChevronRight size={20} />
                  </button>
                </>
              )}
            </div>
            {currentImages.length > 1 && (
              <div className="hidden md:flex gap-[2px] mt-[10px] overflow-x-auto hide-scrollbar">
                {currentImages.map((img: string, idx: number) => (
                  <button key={idx} type="button" onClick={() => setActiveImage(idx)} aria-label={`Lihat foto ${idx + 1}`}
                    className={`relative shrink-0 w-[60px] h-[60px] bg-[#f4f4f4] ${activeImage === idx ? 'outline outline-1 -outline-offset-1 outline-[#181818]' : 'opacity-80 hover:opacity-100'}`}>
                    <Image src={img} alt="" fill sizes="60px" className="object-contain mix-blend-multiply p-[4px]" />
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* ===== KOTAK BELI ===== */}
          <div className="lg:pt-0">
            <h1 className="font-poppins text-[22px] leading-[34px] md:text-[26px] md:leading-[44.2px] font-normal text-[#181818]">{product.name}</h1>

            {pdpTags.length > 0 && (
              <div className="flex flex-wrap gap-[4px] mt-[10px]">
                {pdpTags.map((t) => <KrTag key={t.text} text={t.text} tone={t.tone} />)}
              </div>
            )}

            <div className="flex items-start justify-between gap-4 mt-[12px]">
              <div>
                {hasDiscount && (
                  <p className="text-[16px] leading-[24px] text-[rgba(24,24,24,0.5)] line-through">Rp {product.originalPrice.toLocaleString('id-ID')}</p>
                )}
                <p className="text-[24px] md:text-[26px] leading-[34px] font-bold text-[#181818]">
                  {discountPercent > 0 && <span className="text-[#d70902] mr-[6px]">{discountPercent}%</span>}
                  Rp {product.price?.toLocaleString('id-ID')}
                </p>
                {hasDiscount && product.promoEndDate && (
                  <p className="text-[13px] leading-[22px] text-[#1665ea] mt-[4px]">
                    Promo berakhir {new Date(product.promoEndDate).toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric' })}
                  </p>
                )}
                <button type="button" onClick={() => handleScrollTo('reviews')} className="flex items-center gap-[6px] mt-[8px] text-[13px] text-[#757575] hover:text-[#181818]">
                  <span className="flex">{[1, 2, 3, 4, 5].map((i) => <Star key={i} size={13} className={i <= Math.round(avgRating) ? 'fill-[#ff4b2b] text-[#ff4b2b]' : 'fill-[#ddd] text-[#ddd]'} />)}</span>
                  {avgRating > 0 ? avgRating.toFixed(1) : 'Belum ada ulasan'} {reviews.length > 0 && `(${reviews.length})`}
                </button>
              </div>
              <button type="button" onClick={doShare} aria-label="Bagikan produk" className="mt-[8px] p-1 text-[#181818] hover:opacity-60">
                <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden="true"><circle cx="18" cy="5" r="2.5" stroke="currentColor" strokeWidth="1.4" /><circle cx="6" cy="12" r="2.5" stroke="currentColor" strokeWidth="1.4" /><circle cx="18" cy="19" r="2.5" stroke="currentColor" strokeWidth="1.4" /><path d="M8.2 10.8l7.6-4.6M8.2 13.2l7.6 4.6" stroke="currentColor" strokeWidth="1.4" /></svg>
              </button>
            </div>

            {/* Kotak info abu-abu (bose-benefit) */}
            <div className="mt-[22px] rounded-[8px] overflow-hidden bg-[#f5f5f5] divide-y divide-[#e8e8e8]">
              {[
                { badge: 'Garansi', title: 'Garansi resmi 1 tahun PT Prima Audio Indonesia', link: '/warranty', linkText: 'Cek garansi' },
                { badge: 'Poin', title: 'Dapatkan Bose Points dari setiap pembelian', link: '/account', linkText: 'Lihat poin' },
                { badge: 'Service', title: 'Service center resmi & suku cadang asli', link: '/service', linkText: 'Info service' },
              ].map((r) => (
                <Link key={r.badge} href={r.link} className="flex items-center gap-[10px] min-h-[47px] p-[10px] hover:bg-[#efefef]">
                  <span className="shrink-0 bg-[#181818] text-white text-[11px] leading-[18.7px] px-[10px] py-[4px] rounded-[12px]">{r.badge}</span>
                  <span className="flex-1 min-w-0 text-[12px] leading-[20.4px] text-[#181818]">{r.title}</span>
                  <span className="shrink-0 text-[12px] font-semibold text-[#181818] flex items-center gap-[2px]">{r.linkText} <ChevronDown size={12} className="-rotate-90 text-[#999]" /></span>
                </Link>
              ))}
            </div>

            {mainDesc && (
              <div className="mt-[22px]">
                <p className={`text-[15px] md:text-[17px] leading-[28.9px] text-[rgba(24,24,24,0.7)] whitespace-pre-line ${!isDescriptionExpanded ? 'line-clamp-4' : ''}`}>{mainDesc}</p>
                {mainDesc.length > 160 && (
                  <button type="button" onClick={() => setIsDescriptionExpanded(!isDescriptionExpanded)} className="mt-[6px] text-[14px] text-[#181818] underline underline-offset-4">
                    {isDescriptionExpanded ? 'Tutup' : 'Selengkapnya'}
                  </button>
                )}
              </div>
            )}

            {/* Tabel info (prod-detail-section) */}
            <dl className="mt-[24px] border-t border-[#e8e8e8]">
              {[
                { k: 'Produk', v: <><strong className="font-semibold">Original Bose</strong> · distributor resmi PT Prima Audio Indonesia</> },
                { k: 'Poin', v: <>Bose Points <strong className="font-semibold">akan didapat</strong> setelah pesanan selesai</> },
                { k: 'Pengiriman', v: <>{timeLeft.hrs > 0 || timeLeft.mins > 0 ? <>Pesan dalam <strong className="font-semibold">{timeLeft.hrs} jam {timeLeft.mins} menit</strong> untuk diproses hari ini</> : 'Pesanan diproses pada hari kerja berikutnya'}</> },
                ...(isLiveMode ? [{ k: 'Stok', v: <>
                  {totalLiveStock > 0 ? (totalLiveStock < 10 ? <strong className="font-semibold text-[#d70902]">Sisa {totalLiveStock} unit</strong> : <strong className="font-semibold">Tersedia</strong>)
                    : totalReservedStock > 0 ? <strong className="font-semibold text-amber-600">Sedang dipesan — coba lagi beberapa menit</strong> : <strong className="font-semibold text-[#d70902]">Stok habis</strong>}
                  {storeStocks.length > 0 && <button type="button" onClick={() => setShowStoreModal(true)} className="ml-2 underline underline-offset-2 text-[#181818]">Cek di toko</button>}
                </> }] : []),
              ].map((row) => (
                <div key={row.k} className="flex gap-[12px] py-[12px] border-b border-[#e8e8e8]">
                  <dt className="shrink-0 w-[86px] text-[14px] md:text-[15px] leading-[21px] font-semibold text-[#717680]">{row.k}</dt>
                  <dd className="flex-1 text-[14px] md:text-[15px] leading-[21px] text-[#15181e]">{row.v}</dd>
                </div>
              ))}
            </dl>

            {/* Pilihan warna */}
            {product.variants && product.variants.length > 0 && (
              <div className="mt-[34px]">
                <p className="text-[14.45px] font-semibold text-[#181818] pb-[8px]">
                  Pilih warna (wajib) <span className="text-[#d70902]">*</span>
                  <span className="ml-2 font-normal text-[#757575]">{currentVariant?.colorName}</span>
                </p>
                <div className="flex flex-wrap gap-[5px]">
                  {product.variants.map((variant: any, idx: number) => {
                    const isOOS = isLiveMode && Object.keys(colorStockMap).length > 0 && (colorStockMap[variant.colorName] ?? 0) === 0;
                    return (
                      <button key={idx} type="button" title={isOOS ? `${variant.colorName} — habis` : variant.colorName} aria-label={`Warna ${variant.colorName}${isOOS ? ' (habis)' : ''}`}
                        aria-pressed={activeVariant === idx}
                        onClick={() => { setActiveVariant(idx); setActiveImage(0); }}
                        className={`relative w-[26px] h-[26px] border ${activeVariant === idx ? 'border-[#181818] outline outline-1 outline-offset-2 outline-[#181818]' : 'border-[#ddd] hover:border-[#999]'} ${isOOS ? 'opacity-40' : ''}`}
                        style={{ backgroundColor: variant.colorHex }}>
                        {isOOS && <span className="absolute inset-0 flex items-center justify-center"><span className="block w-[130%] h-px bg-[#666] rotate-45" /></span>}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Tombol aksi */}
            {isSoldOutLive ? (
              <div className="mt-[34px]">
                {notifyDone ? (
                  <div className="flex items-center gap-3 px-4 py-3 bg-[#f5f5f5] text-[14px]"><Check size={18} /> Kami akan mengabari Anda lewat email saat stok tersedia.</div>
                ) : (
                  <>
                    <p className="text-[14px] text-[#d70902] font-semibold mb-[10px]">Stok habis — dapatkan notifikasi saat tersedia</p>
                    <div className="flex">
                      <input type="email" placeholder="Alamat email Anda" aria-label="Alamat email" value={notifyEmail} onChange={(e) => setNotifyEmail(e.target.value)}
                        className="flex-1 min-w-0 h-[46px] border border-[rgba(24,24,24,0.2)] px-3 text-[14px] outline-none focus:border-[#181818]" />
                      <button type="button" disabled={notifySubmitting || !notifyEmail}
                        onClick={async () => {
                          if (!notifyEmail) return;
                          setNotifySubmitting(true);
                          try {
                            await addDoc(collection(db, 'stock_alerts'), { productId: product._id, productName: product.name, productSlug: product.slug || '', color: currentVariant?.colorName || 'Standard', email: notifyEmail, notified: false, createdAt: serverTimestamp() });
                            setNotifyDone(true);
                          } catch (e) { console.error('Gagal simpan notif stok:', e); } finally { setNotifySubmitting(false); }
                        }}
                        className="shrink-0 h-[46px] px-5 bg-[#181818] text-white text-[14px] disabled:opacity-50">{notifySubmitting ? '...' : 'Beritahu saya'}</button>
                    </div>
                  </>
                )}
              </div>
            ) : (
              <div className="mt-[34px] grid grid-cols-3 gap-[8px]">
                <button type="button" onClick={() => { doAddToCart(true); window.location.href = '/checkout'; }}
                  className="h-[46px] bg-[#181818] border border-[#181818] text-white text-[14px] hover:bg-black">
                  {isPreorder ? 'Pre-order' : 'Beli Sekarang'}
                </button>
                <button type="button" onClick={() => doAddToCart()}
                  className="h-[46px] bg-white border border-[rgba(24,24,24,0.2)] text-[#181818] text-[14px] hover:border-[#181818]">
                  Keranjang
                </button>
                <button type="button" aria-pressed={isWishlisted}
                  onClick={() => toggleWishlist({ id: product._id, name: product.name, price: product.price, originalPrice: product.originalPrice, image: currentImages[0], subtitle: currentVariant?.colorName || product.category })}
                  className="h-[46px] bg-white border border-[rgba(24,24,24,0.2)] text-[#181818] text-[14px] hover:border-[#181818] flex items-center justify-center gap-[6px]">
                  <Heart size={16} strokeWidth={1.6} className={isWishlisted ? 'fill-[#181818]' : ''} /> {isWishlisted ? 'Tersimpan' : 'Simpan'}
                </button>
              </div>
            )}
            <button type="button" onClick={doCompare} className="mt-[12px] flex items-center gap-[6px] text-[13px] text-[#757575] hover:text-[#181818]">
              <GitCompare size={14} /> {isCompared ? 'Hapus dari perbandingan' : 'Bandingkan dengan produk lain'}
            </button>
          </div>
        </div>

        {/* ===== BAR TAB ===== */}
        <div className="sticky top-0 z-30 bg-white mt-[34px] md:mt-[40px]">
          <div className="grid bg-[#f5f5f5]" style={{ gridTemplateColumns: `repeat(${pdpTabs.length}, minmax(0, 1fr))` }}>
            {pdpTabs.map((t) => (
              <button key={t.id} type="button" onClick={() => handleScrollTo(t.id)}
                className={`h-[42px] text-[13px] md:text-[15px] leading-[42px] truncate px-1 ${activeTab === t.id ? 'bg-[#181818] text-white' : 'text-[#181818] hover:bg-[#ececec]'}`}>
                {t.label}
              </button>
            ))}
          </div>
        </div>

        {/* Fitur singkat (miniFeatures) */}
        {product.miniFeatures && product.miniFeatures.length > 0 && (
          <div id="overview" className="pt-[50px]">
            <div className="grid grid-cols-2 md:grid-cols-4 gap-[10px]">
              {displayedMiniFeatures.map((feat: any, idx: number) => (
                <div key={idx} className="flex flex-col items-center text-center p-[20px] bg-[#f5f5f5] rounded-[8px]">
                  {feat.iconUrl && <span className="w-[48px] h-[48px] bg-white rounded-full flex items-center justify-center mb-[12px]"><Image src={feat.iconUrl} alt="" width={26} height={26} className="mix-blend-multiply" /></span>}
                  <p className="text-[14px] font-bold text-[#181818] leading-snug">{feat.title}</p>
                  <p className="text-[13px] text-[#757575] leading-snug mt-[4px]">{feat.subtitle}</p>
                </div>
              ))}
            </div>
            {product.miniFeatures.length > 4 && (
              <div className="flex justify-center mt-[20px]">
                <button type="button" onClick={() => setShowAllMini(!showAllMini)} className="h-[40px] px-6 border border-[rgba(24,24,24,0.2)] text-[14px] flex items-center gap-2 hover:border-[#181818]">
                  {showAllMini ? 'Lebih sedikit' : 'Lihat semua fitur'} {showAllMini ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                </button>
              </div>
            )}
          </div>
        )}
        {!(product.miniFeatures && product.miniFeatures.length > 0) && <div id="overview" />}
      </div>

      <div className="max-w-[1440px] mx-auto px-4 md:px-8 lg:px-12">

        {product.longDescriptions && product.longDescriptions.length > 0 && (
          <LongDescriptionRenderer blocks={product.longDescriptions} />
        )}

        {product.promoBanners && product.promoBanners.length > 0 && (
          <div className="w-full flex flex-col -my-6 pb-32">
            {product.promoBanners.map((banner: any, i: number) => (
              <CollapsibleImage key={i} img={banner} title={product.name} />
            ))}
          </div>
        )}

        {(() => {
          const overviewVideoSrc = (typeof product.videoFileUrl === 'string' ? product.videoFileUrl : null) || (typeof product.videoUrl === 'string' ? product.videoUrl : null);
          if (!overviewVideoSrc) return null;
          const embedUrl = getYoutubeEmbedUrl(overviewVideoSrc);
          const isDirectVid = /\.(mp4|webm|mov|ogg)(\?.*)?$/i.test(overviewVideoSrc);
          return (
            <div className="w-full pb-32 pt-16 border-t border-gray-100">
              {embedUrl
                ? <YouTubeEmbed url={overviewVideoSrc} />
                : isDirectVid
                  ? <div className="w-full aspect-video rounded-none overflow-hidden bg-black shadow-xl relative"><SmartVideo src={overviewVideoSrc} className="w-full h-full object-cover opacity-90" /></div>
                  : null}
            </div>
          );
        })()}

        {product.features && product.features.length > 0 && (
          <div className="mb-40">
            {/* Judul "Lush, cinematic sound" telah dihapus di sini */}
            <div className="space-y-12">
              {product.features.map((feature: any, idx: number) => (
                <FeatureCarousel key={idx} feature={feature} />
              ))}
            </div>
          </div>
        )}

        <div id="details" className="pt-24 mb-32 max-w-5xl mx-auto">
          {/* FIX: Tambahkan font-headline dan sesuaikan ukurannya agar sama persis dengan nama produk */}
          <h2 className="font-poppins text-[24px] md:text-[30px] font-bold text-[#181818] mb-10 text-center md:text-left">Spesifikasi Produk</h2>

          {product.whatsInTheBox && product.whatsInTheBox.length > 0 && (
            <div className="border-t border-gray-200 py-8">
              <div className="flex justify-between items-center cursor-pointer group" onClick={() => toggleSection('box')}>
                <h3 className="text-[18px] md:text-[20px] font-bold text-[#181818]">Isi Kemasan</h3>
                {openSection === 'box' ? <Minus className="w-6 h-6 text-gray-400 group-hover:text-black" /> : <Plus className="w-6 h-6 text-gray-400 group-hover:text-black" />}
              </div>
              <div className={`overflow-hidden transition-all duration-700 ease-[cubic-bezier(0.16,1,0.3,1)] ${openSection === 'box' ? 'max-h-[1000px] mt-10 opacity-100' : 'max-h-0 opacity-0'}`}>
                <div className="bg-gray-50/50 backdrop-blur-sm p-8 md:p-16 flex flex-col md:flex-row gap-16 items-center rounded-3xl border border-gray-100 shadow-sm">
                  <div className="w-full md:w-1/2 relative h-64 md:h-80">
                    {product.boxImageUrl && <Image src={product.boxImageUrl} alt="What's in the box" fill quality={100} sizes="50vw" className="object-contain mix-blend-multiply drop-shadow-xl" />}
                  </div>
                  <div className="w-full md:w-1/2">
                    <ul className="space-y-5">
                      {product.whatsInTheBox.map((item: string, idx: number) => (
                        <li key={idx} className="text-black font-bold text-[15px] border-b border-gray-200 pb-3 flex items-center gap-3"><Check size={16} className="text-gray-400"/> {item}</li>
                      ))}
                    </ul>
                  </div>
                </div>
              </div>
            </div>
          )}

          {product.technicalSpecs && product.technicalSpecs.length > 0 && (
            <div className="border-t border-gray-200 py-8">
              <div className="flex justify-between items-center cursor-pointer group" onClick={() => toggleSection('specs')}>
                <h3 className="text-[18px] md:text-[20px] font-bold text-[#181818]">Spesifikasi Teknis</h3>
                {openSection === 'specs' ? <Minus className="w-6 h-6 text-gray-400 group-hover:text-black" /> : <Plus className="w-6 h-6 text-gray-400 group-hover:text-black" />}
              </div>
              <div className={`overflow-hidden transition-all duration-700 ease-[cubic-bezier(0.16,1,0.3,1)] ${openSection === 'specs' ? 'max-h-[1500px] mt-10 opacity-100' : 'max-h-0 opacity-0'}`}>
                <div className="bg-white border border-gray-200 p-8 md:p-16 rounded-3xl shadow-lg">
                  {product.technicalSpecs.map((spec: any, idx: number) => (
                    <div key={idx} className="flex flex-col md:flex-row py-5 border-b border-gray-100 last:border-0 group hover:bg-gray-50 transition-colors rounded-lg px-4 -mx-4">
                      <div className="w-full md:w-1/3 font-black text-[13px] uppercase tracking-widest text-gray-500 mb-2 md:mb-0 pt-0.5">{spec.specName}</div>
                      <div className="w-full md:w-2/3 text-[15px] font-bold text-black leading-relaxed">{spec.specValue}</div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          {product.faqs && product.faqs.length > 0 && (
            <div className="border-t border-b border-gray-200 py-8">
               <div className="flex justify-between items-center cursor-pointer group" onClick={() => toggleSection('faqs')}>
                <h3 className="text-[18px] md:text-[20px] font-bold text-[#181818]">Pertanyaan Umum</h3>
                {openSection === 'faqs' ? <Minus className="w-6 h-6 text-gray-400 group-hover:text-black" /> : <Plus className="w-6 h-6 text-gray-400 group-hover:text-black" />}
              </div>
               <div className={`overflow-hidden transition-all duration-700 ease-[cubic-bezier(0.16,1,0.3,1)] ${openSection === 'faqs' ? 'max-h-[2000px] mt-10 opacity-100' : 'max-h-0 opacity-0'}`}>
                 <div className="bg-gray-50 p-8 md:p-12 rounded-3xl border border-gray-100">
                   {product.faqs.map((faq: any, idx: number) => (
                     <div key={idx} className="border-b border-gray-200 last:border-0">
                       <button onClick={() => setOpenFaqItem(openFaqItem === idx ? null : idx)} className="w-full flex justify-between items-center py-6 text-left group">
                         <span className="font-black text-[15px] group-hover:text-gray-900 pr-8 leading-snug">{faq.question}</span>
                         {openFaqItem === idx ? <Minus className="w-5 h-5 flex-shrink-0 text-gray-400" /> : <Plus className="w-5 h-5 flex-shrink-0 text-gray-400" />}
                       </button>
                       <div className={`overflow-hidden transition-all duration-500 ease-[cubic-bezier(0.16,1,0.3,1)] ${openFaqItem === idx ? 'max-h-[500px] pb-8 opacity-100' : 'max-h-0 opacity-0'}`}>
                         <p className="text-[15px] font-medium text-gray-600 leading-relaxed pl-4 border-l-2 border-black">{faq.answer}</p>
                       </div>
                     </div>
                    ))}
                  </div>
                </div>
            </div>
          )}

        </div>

        {/* --- REVIEW CUSTOMERS (BAZAARVOICE PREMIUM STYLE) --- */}
        <div id="reviews" className="kr-ui pt-[60px] mb-32 max-w-[1300px] mx-auto">
          
          {/* Ringkasan ulasan — kotak abu-abu bose.co.kr (rata-rata, distribusi bintang, foto ulasan) */}
          <div className="bg-[#f5f5f5] grid grid-cols-1 md:grid-cols-[1fr_1fr_1.6fr] items-center gap-8 md:gap-10 px-6 md:px-[90px] py-10 md:py-[56px] mb-10">
            <div className="text-center">
              <div className="flex justify-center gap-[2px]">
                {[1, 2, 3, 4, 5].map(i => <Star key={i} size={18} className={i <= Math.round(avgRating) ? 'fill-[#ff4b2b] text-[#ff4b2b]' : 'fill-[#ddd] text-[#ddd]'} />)}
              </div>
              <p className="text-[44px] leading-[1.2] font-medium text-[#181818] mt-2">{avgRating > 0 ? avgRating.toFixed(1) : '0.0'}</p>
              <p className="text-[15px] text-[#757575]">(total {reviews.length} ulasan)</p>
            </div>
            <div className="flex flex-col gap-[10px]">
              {[5, 4, 3, 2, 1].map(star => {
                const count = reviews.filter(r => Math.round(r.rating) === star).length;
                const pctBar = reviews.length > 0 ? (count / reviews.length) * 100 : 0;
                return (
                  <div key={star} className="flex items-center gap-4 text-[15px] text-[#181818]">
                    <span className="w-[38px] shrink-0">{star} ★</span>
                    <span className="flex-1 h-[4px] rounded-full bg-[#ddd] overflow-hidden"><span className="block h-full bg-[#ff4b2b]" style={{ width: `${pctBar}%` }} /></span>
                    <span className="w-[24px] text-right text-[#757575] text-[13px]">{count}</span>
                  </div>
                );
              })}
            </div>
            <div className="text-center">
              <p className="text-[16px] text-[#181818] mb-4">Foto dari pembeli</p>
              {reviews.flatMap(r => r.images || []).length > 0 ? (
                <div className="flex gap-[10px] justify-center overflow-x-auto hide-scrollbar">
                  {reviews.flatMap(r => r.images || []).slice(0, 4).map((img: string, i: number) => (
                    <div key={i} className="relative w-[110px] h-[110px] shrink-0 bg-white"><Image src={img} alt="Foto ulasan pembeli" fill sizes="110px" className="object-cover" /></div>
                  ))}
                </div>
              ) : (
                <p className="text-[14px] text-[#999]">Belum ada foto ulasan.</p>
              )}
            </div>
          </div>
          <h2 className="text-[17px] font-bold text-[#181818]">Ulasan <span className="text-[13px] font-normal text-[#757575]">({reviews.length})</span></h2>
          <p className="text-[13px] text-[#757575] mt-3 mb-6">Ulasan ditulis oleh pelanggan yang sudah membeli produk ini.</p>

          {/* Filters & Sorting Header */}
          <div className="flex flex-col md:flex-row justify-between items-end mb-8 pb-4 border-b border-gray-300 gap-4">
             <div className="w-full md:w-auto">
               <h3 className="text-[14px] font-semibold text-[#181818] mb-2">Saring ulasan</h3>
               <div className="relative border border-gray-300 min-w-[150px]">
                 <select className="w-full px-4 py-2.5 text-[13px] font-medium outline-none rounded-none appearance-none bg-transparent cursor-pointer">
                   <option>Semua rating</option>
                   <option>5 bintang</option>
                   <option>4 bintang</option>
                   <option>3 bintang</option>
                   <option>2 bintang</option>
                   <option>1 bintang</option>
                 </select>
                 <ChevronDown className="absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400 pointer-events-none" />
               </div>
             </div>
             
             <div className="w-full md:w-auto flex flex-col md:flex-row justify-between md:justify-end items-start md:items-center gap-4 md:gap-6 w-full">
                <span className="text-[13px] font-medium text-gray-600">{reviews.length} ulasan</span>
                <div className="relative border border-gray-300 min-w-[250px]">
                  <select className="w-full px-4 py-2.5 text-[13px] font-medium outline-none rounded-none appearance-none bg-transparent cursor-pointer">
                    <option>Urutkan: rating tertinggi</option>
                    <option>Urutkan: terbaru</option>
                  </select>
                  <ChevronDown className="absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400 pointer-events-none" />
                </div>
             </div>
          </div>

          {/* Form Write Review (Bose Native Form) */}
          <div className="mb-12">
            {currentUser ? (
              <div className="bg-gray-50 p-8 border border-gray-200 max-w-3xl shadow-sm">
                <h4 className="text-[13px] font-black uppercase tracking-widest mb-6 flex items-center gap-2"><MessageSquare size={16}/> Tulis Ulasan</h4>
                <form onSubmit={handleSubmitReview} className="flex flex-col gap-6">
                  <div>
                    <span className="text-[12px] font-bold text-gray-500 uppercase tracking-widest block mb-2">Rating Anda</span>
                    <div className="flex gap-2">
                      {[1,2,3,4,5].map(i => (
                        <Star key={i} onClick={() => setNewRating(i)} className={`w-8 h-8 cursor-pointer transition-colors ${i <= newRating ? 'fill-black text-black' : 'fill-gray-200 text-gray-200 hover:text-gray-400'}`} />
                      ))}
                    </div>
                  </div>
                  <textarea value={newComment} onChange={e => setNewComment(e.target.value)} placeholder="Ceritakan pengalaman Anda memakai produk ini..." className="w-full bg-white border border-gray-300 rounded-none p-4 text-[15px] outline-none focus:border-black resize-none min-h-[120px]" required />
                  <button type="submit" disabled={isSubmittingReview} className="bg-[#131317] text-white py-4 px-10 font-bold text-[12px] uppercase tracking-[0.2em] hover:bg-black transition-colors disabled:opacity-50 w-max shadow-md">
                    {isSubmittingReview ? 'Mengirim...' : 'Kirim Ulasan'}
                  </button>
                </form>
              </div>
            ) : (
              <div className="bg-gray-50 p-10 border border-gray-200 text-center flex flex-col justify-center items-center">
                <p className="text-[15px] font-medium text-gray-600 mb-6">Want to share your experience with this product?</p>
                <Link href="/login" className="bg-black text-white px-10 py-4 font-black text-[12px] uppercase tracking-[0.2em] hover:bg-gray-800 transition-colors shadow-md">Masuk untuk menulis ulasan</Link>
              </div>
            )}
          </div>

          {/* Individual Reviews List */}
          <div className="space-y-0">
            {reviews.length === 0 ? (
              <p className="text-gray-500 font-medium py-10 border-t border-gray-200">Belum ada ulasan. Jadilah yang pertama mengulas produk ini.</p>
            ) : (
              reviews.map((rev) => (
                <div key={rev.id} className="py-12 border-t border-gray-200 flex flex-col md:flex-row gap-8 lg:gap-16">
                  
                  {/* Left Column: Review Content */}
                  <div className="flex-1">
                    <div className="flex gap-0.5 mb-4">
                      {[1,2,3,4,5].map(i => <Star key={i} className={`w-4 h-4 ${i <= rev.rating ? 'fill-black text-black' : 'fill-gray-200 text-gray-200'}`} />)}
                    </div>
                    {/* Auto-generate title based on rating */}
                    <h4 className="text-[17px] font-black text-[#131317] mb-2 uppercase">{rev.rating >= 4 ? 'Great product!' : 'Product Review'}</h4>
                    <p className="font-black text-[14px] uppercase tracking-wide text-[#131317] mb-1.5">{rev.userName}</p>
                    
                    {rev.verifiedPurchase && (
                      <div className="flex items-center gap-1.5 mb-2">
                        <div className="bg-black text-white rounded-full w-[15px] h-[15px] flex items-center justify-center">
                          <Check size={8} className="stroke-white" strokeWidth={3} />
                        </div>
                        <span className="text-[11px] font-bold text-gray-500 uppercase tracking-widest">Pembeli terverifikasi</span>
                      </div>
                    )}

                    <p className="text-[12px] font-medium text-gray-400 mb-6 italic">
                      {rev.createdAt?.toDate ? (() => {
                         const days = Math.floor((new Date().getTime() - rev.createdAt.toDate().getTime()) / (1000 * 3600 * 24));
                         return days === 0 ? 'Hari ini' : `${days} hari lalu`;
                      })() : 'Just now'}
                    </p>

                    <p className="text-[15px] font-medium text-[#131317] leading-relaxed mb-6">{rev.comment}</p>
                    
                    <p className="text-[12px] font-black text-[#131317] uppercase tracking-wide">
                      Length of ownership <span className="font-medium text-gray-500 ml-1 capitalize">1 month</span>
                    </p>
                  </div>

                  {/* Right Column: Detailed Ratings Metrics */}
                  <div className="w-full md:w-[300px] lg:w-[350px] bg-[#f8f8f8] p-6 border border-gray-100 flex flex-col gap-5 self-start">
                     {[
                      { label: "Sound Quality", score: rev.rating >= 4 ? 5.0 : rev.rating },
                      { label: "Comfort", score: rev.rating >= 4 ? 5.0 : rev.rating },
                      { label: "Durability", score: rev.rating >= 4 ? 5.0 : rev.rating },
                      { label: "Ease of Use", score: rev.rating >= 4 ? 5.0 : rev.rating },
                      { label: "Appearance/Design", score: rev.rating >= 4 ? 5.0 : rev.rating }
                    ].map((metric, i) => (
                      <div key={i} className="flex justify-between items-center w-full">
                        <span className="text-[12px] font-medium text-[#131317] w-[120px]">{metric.label}</span>
                        <div className="flex items-center gap-2 flex-1">
                          <div className="flex gap-0.5 w-full">
                            {[1,2,3,4,5].map(box => (
                              <div key={box} className={`flex-1 h-2 ${box <= Math.round(metric.score) ? 'bg-[#131317]' : 'bg-gray-200'}`}></div>
                            ))}
                          </div>
                          <span className="text-[12px] font-medium min-w-[20px] text-right">{metric.score.toFixed(1)}</span>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>

        {product.relatedAccessories && product.relatedAccessories.length > 0 && (
          <div id="accessories" className="pt-24 mb-32 border-t border-gray-200">
            <h2 className="text-4xl md:text-6xl font-black tracking-tighter mb-16 uppercase text-[#131317] text-center">Perfect Pairings</h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-8">
              {product.relatedAccessories.map((acc: any) => {
                const accVariant = acc.variants?.[0];
                const accImage = accVariant?.imageUrls?.[0] || acc.imageUrl;
                const isAccWishlisted = wishlistItems.some((item) => item.id === acc._id);
                
                return (
                  <div key={acc._id} className="group bg-white border border-gray-100 p-8 flex flex-col relative hover:shadow-2xl transition duration-700 rounded-3xl overflow-hidden">
                    <button 
                      onClick={(e) => { 
                        e.preventDefault(); 
                        toggleWishlist({ id: acc._id, name: acc.name, price: acc.price, originalPrice: acc.originalPrice, image: accImage, subtitle: accVariant?.colorName }); 
                      }}
                      className="absolute top-6 right-6 z-10 p-3 bg-gray-50/80 backdrop-blur-md rounded-full shadow-sm hover:scale-110 transition-transform"
                    >
                      <Heart className={`w-5 h-5 ${isAccWishlisted ? 'fill-black text-black' : 'text-gray-400 hover:text-black'}`} />
                    </button>
                    
                    <Link href={`/product/${acc.slug}`} className="flex-1 flex flex-col">
                      <div className="w-full h-56 flex items-center justify-center mb-8 relative">
                        {accImage && <Image src={accImage} alt={acc.name} fill sizes="33vw" className="object-contain group-hover:scale-110 transition duration-700 mix-blend-multiply" />}
                      </div>
                      <p className="text-[10px] font-bold uppercase tracking-widest text-gray-400 mb-2">Color: {accVariant?.colorName || 'Default'}</p>
                      <div className="flex gap-2 mb-6">
                        {acc.variants?.map((v: any, i: number) => (
                          <div key={i} className="w-5 h-5 rounded-full border border-gray-200 shadow-sm" style={{ backgroundColor: v.colorHex }}></div>
                        ))}
                      </div>
                      <h3 className="text-xl font-black mb-2 group-hover:text-gray-900 transition-colors leading-tight">{acc.name}</h3>
                      <p className="text-lg font-black mt-auto pt-4 border-t border-gray-100">Rp {acc.price?.toLocaleString('id-ID')}</p>
                    </Link>
                  </div>
                )
              })}
            </div>
          </div>
        )}

        {recentlyViewed.filter(item => item._id !== product._id).length > 0 && (
          <div className="pt-24 mb-32 border-t border-gray-200">
            <h2 className="text-3xl md:text-5xl font-black tracking-tighter mb-12 uppercase text-[#131317]">Recently Viewed</h2>
            <ProductCarousel products={recentlyViewed.filter(item => item._id !== product._id) as any} />
          </div>
        )}

      </div>

      {/* Bar beli menempel di bawah — khusus HP, seperti bose.co.kr (ikon keranjang + tombol beli hitam) */}
      {!isSoldOutLive && (
        <div className="kr-ui md:hidden fixed bottom-0 inset-x-0 z-50 bg-white border-t border-[#e8e8e8] px-[15px] pt-[10px] pb-[calc(10px+env(safe-area-inset-bottom))] flex gap-[8px]">
          <button type="button" onClick={() => doAddToCart()} aria-label="Tambah ke keranjang"
            className="shrink-0 w-[48px] h-[48px] border border-[rgba(24,24,24,0.2)] flex items-center justify-center text-[#181818]">
            <ShoppingCartIcon />
          </button>
          <button type="button" onClick={() => { doAddToCart(true); window.location.href = '/checkout'; }}
            className="flex-1 h-[48px] bg-[#181818] text-white text-[16px]">
            {isPreorder ? 'Pre-order' : 'Beli Sekarang'}
          </button>
        </div>
      )}

      {isLightboxOpen && currentImages.length > 0 && (
        <div className="fixed inset-0 z-[100] bg-[#131317]/95 backdrop-blur-3xl flex items-center justify-center animate-in fade-in duration-300">
          <button onClick={() => setIsLightboxOpen(false)} className="absolute top-6 right-6 md:top-10 md:right-10 text-white/50 hover:text-white transition-colors z-50 p-2">
            <X className="w-8 h-8 md:w-12 md:h-12" strokeWidth={1} />
          </button>

          {currentImages.length > 1 && (
            <button 
              onClick={(e) => { e.stopPropagation(); setActiveImage(prev => prev === 0 ? currentImages.length - 1 : prev - 1); }}
              className="absolute left-4 md:left-10 text-white/30 hover:text-white transition-colors z-50 p-4"
            >
              <ChevronLeft className="w-10 h-10 md:w-16 md:h-16" strokeWidth={1} />
            </button>
          )}

          <div className="relative w-full max-w-6xl aspect-square md:aspect-video cursor-zoom-out" onClick={() => setIsLightboxOpen(false)}>
            <Image 
              src={currentImages[activeImage]} 
              alt={product.name} 
              fill 
              quality={100} 
              unoptimized 
              className="object-contain drop-shadow-2xl" 
            />
          </div>

          {currentImages.length > 1 && (
            <button 
              onClick={(e) => { e.stopPropagation(); setActiveImage(prev => (prev + 1) % currentImages.length); }}
              className="absolute right-4 md:right-10 text-white/30 hover:text-white transition-colors z-50 p-4"
            >
              <ChevronRight className="w-10 h-10 md:w-16 md:h-16" strokeWidth={1} />
            </button>
          )}
          
          <div className="absolute bottom-10 left-1/2 -translate-x-1/2 flex gap-4 overflow-x-auto max-w-full px-4 hide-scrollbar">
            {currentImages.map((img: string, idx: number) => (
              <button 
                key={idx} 
                onClick={(e) => { e.stopPropagation(); setActiveImage(idx); }}
                className={`relative w-16 h-16 md:w-20 md:h-20 flex-shrink-0 rounded-none bg-white/5 border transition-all ${activeImage === idx ? 'border-white opacity-100' : 'border-transparent opacity-40 hover:opacity-100'}`}
              >
                <Image src={img} alt="thumb" fill sizes="80px" className="object-contain p-2" />
              </button>
            ))}
          </div>
        </div>
      )}

      {showStoreModal && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-[100] backdrop-blur-md p-4 animate-in fade-in duration-300">
          <div className="bg-white w-full max-w-md rounded-2xl shadow-2xl overflow-hidden relative">
            <div className="p-6 border-b border-gray-100 bg-gray-50 flex justify-between items-center">
              <h2 className="font-black uppercase tracking-widest text-[13px] flex items-center gap-2"><MapPin size={16}/> Retail Availability</h2>
              <button onClick={() => setShowStoreModal(false)} className="text-gray-400 hover:text-black bg-white p-1 rounded-full shadow-sm"><X size={18}/></button>
            </div>
            <div className="p-6 space-y-4 max-h-[60vh] overflow-y-auto bg-gray-50/30">
              {storeStocks.length === 0 ? (
                <div className="text-center py-10">
                  <p className="font-bold text-gray-500 text-sm">Stok varian ini habis di seluruh cabang toko fisik.</p>
                </div>
              ) : (
                storeStocks.map((store, idx) => (
                  <div key={idx} className="flex justify-between items-center p-5 bg-white border border-gray-100 rounded-xl shadow-sm hover:border-black hover:shadow-md transition-all">
                    <div>
                      <p className="font-black text-[14px] uppercase tracking-tight">{store.name}</p>
                      <p className="text-[10px] text-gray-400 font-bold uppercase tracking-widest mt-1">{store.type}</p>
                    </div>
                      <span className="bg-green-100 text-green-700 px-3 py-1.5 rounded-none text-[10px] font-black uppercase tracking-widest border border-green-200">
                        {`In Stock (${store.qty})`}
                      </span>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}