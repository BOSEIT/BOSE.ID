"use client";

import { useState, useEffect, useRef } from 'react';
import Link from 'next/link';
import Image from 'next/image';
import { PremiumToast, PremiumAlert } from '@/lib/premiumAlert';
import { ChevronRight, Plus, Minus, Heart, Check, ChevronUp, ChevronDown, ChevronLeft, Star, Clock, MapPin, X, MessageSquare, Send, GitCompare } from 'lucide-react';
import { useCartStore } from '../store/cart';
import { useWishlistStore } from '../store/wishlist';
import { useCompareStore } from '../store/compare';
import { useRecentlyViewedStore } from '../store/recentlyViewed';
import dynamic from 'next/dynamic';
const ProductCarousel = dynamic(() => import('./ProductCarousel'), { ssr: false });
import { db, auth } from '@/lib/firebase';
import { doc, getDoc, getDocs, collection, query, where, addDoc, orderBy, serverTimestamp } from 'firebase/firestore';
import { onAuthStateChanged, User } from 'firebase/auth';
import { sanityImageUrl, getSanityImageUrl, type SanityImageRef } from '@/lib/sanityImage';


// Feature flags — flip to true when the feature is ready to launch
const SHOW_PAYLATER = false;
const SHOW_LOYALTY_PROGRAM = false;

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
  
  const [isHeaderVisible, setIsHeaderVisible] = useState(true);
  const [lastScrollY, setLastScrollY] = useState(0);
  const [showStickyBottom, setShowStickyBottom] = useState(false);
  const [headerHeight, setHeaderHeight] = useState(116);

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
    const header = document.querySelector('header');
    if (header) {
      setHeaderHeight(header.offsetHeight);
      const observer = new ResizeObserver((entries) => {
        for (let entry of entries) {
          if (entry.target instanceof HTMLElement) setHeaderHeight(entry.target.offsetHeight);
        }
      });
      observer.observe(header);
      return () => observer.disconnect();
    }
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
      const offset = isHeaderVisible ? headerHeight + 60 : 60; 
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
  const buttonText = isPreorder ? 'PREORDER' : 'ADD TO CART';
  const displayedMiniFeatures = showAllMini ? product.miniFeatures : product.miniFeatures?.slice(0, 4);

  useEffect(() => {
    const handleScroll = () => {
      const currentScrollY = window.scrollY;
      if (currentScrollY > lastScrollY && currentScrollY > 120) setIsHeaderVisible(false);
      else setIsHeaderVisible(true);
      setLastScrollY(currentScrollY);
      setShowStickyBottom(currentScrollY > 600);
    };
    window.addEventListener('scroll', handleScroll, { passive: true });
    return () => window.removeEventListener('scroll', handleScroll);
  }, [lastScrollY]);

  return (
    <div className="w-full pb-24 relative transition-all duration-300 bg-white" style={{ paddingTop: headerHeight }}>
      
      {/* --- STICKY TABS NAVBAR EKSKLUSIF --- */}
      <div 
        className={`fixed left-0 w-full bg-white/85 backdrop-blur-xl z-30 border-b border-gray-200/50 flex overflow-x-auto hide-scrollbar md:justify-center gap-6 md:gap-8 py-4 px-6 md:px-0 text-[11px] md:text-[12px] font-bold text-gray-400 uppercase tracking-[0.2em] transition-all duration-500 shadow-sm`}
        style={{ top: isHeaderVisible ? headerHeight : 0 }}
      >
        <button onClick={() => handleScrollTo('overview')} className={`whitespace-nowrap hover:text-black transition-colors ${activeTab === 'overview' ? 'text-black border-b-2 border-black pb-1' : ''}`}>Overview</button>
        <button onClick={() => handleScrollTo('details')} className={`whitespace-nowrap hover:text-black transition-colors ${activeTab === 'details' ? 'text-black border-b-2 border-black pb-1' : ''}`}>Details</button>
        <button onClick={() => handleScrollTo('reviews')} className={`whitespace-nowrap hover:text-black transition-colors ${activeTab === 'reviews' ? 'text-black border-b-2 border-black pb-1' : ''}`}>Reviews</button>
        {product.relatedAccessories?.length > 0 && (
          <button onClick={() => handleScrollTo('accessories')} className={`whitespace-nowrap hover:text-black transition-colors ${activeTab === 'accessories' ? 'text-black border-b-2 border-black pb-1' : ''}`}>Accessories</button>
        )}
      </div>

      <div className="max-w-[1440px] mx-auto px-4 md:px-8 lg:px-12 pt-4 lg:pt-16">
        
        {/* Breadcrumb */}
        <nav className="flex items-center text-[10px] md:text-xs font-bold uppercase tracking-widest text-gray-400 mb-2 lg:mb-12 space-x-2">
          <Link href="/" className="hover:text-black transition-colors">Home</Link>
          <ChevronRight size={14} />
          <span className="hover:text-black transition-colors cursor-pointer">{product.category || 'Shop'}</span>
          <ChevronRight size={14} />
          <span className="text-[#131317]">{product.name}</span>
        </nav>

        {/* --- MAIN HERO SECTION --- */}
        <div className="flex flex-col lg:flex-row gap-10 lg:gap-20 mb-32" id="overview">
          
          <div className="w-full lg:w-[55%] flex flex-col items-center">
            {/* MAIN IMAGE */}
            <div 
              onClick={() => {
                // [+] FIX: Buka gambar besar HANYA jika layarnya di-tap (bukan di-swipe)
                const distance = Math.abs(touchStartRef.current - touchEndRef.current);
                if (distance < 10) setIsLightboxOpen(true);
              }} 
              onTouchStart={handleTouchStart}
              onTouchMove={handleTouchMove}
              onTouchEnd={handleTouchEnd}
              className="w-full aspect-square md:aspect-[4/3] bg-white flex items-center justify-center p-4 md:p-8 relative rounded-none overflow-hidden group cursor-zoom-in touch-pan-y"
            >              
              {/* Posisi bayangan lantai dilebarkan & diturunkan agar pas dengan gambar yang membesar */}
              <div className="absolute bottom-6 md:bottom-8 w-[75%] h-10 bg-black/10 blur-[25px] rounded-[100%] transition-transform duration-1000 group-hover:scale-90"></div>
              
              {currentImages.length > 0 ? (
                // Tambahkan overflow-hidden agar gambar yang di luar kotak tidak kelihatan
                <div className="relative w-full h-full transform transition-transform duration-1000 group-hover:-translate-y-2 overflow-hidden">
                  
                  {/* FIX: Track Slider Horizontal dengan animasi geser super mulus (cubic-bezier) */}
                  <div 
                    className="flex w-full h-full transition-transform duration-700 ease-[cubic-bezier(0.16,1,0.3,1)]"
                    style={{ transform: `translateX(-${activeImage * 100}%)` }}
                  >
                    {/* Render semua gambar berjejer ke samping (min-w-full) */}
                    {currentImages.map((img: string, idx: number) => (
                      <div key={idx} className="relative min-w-full h-full flex-shrink-0">
                        <Image 
                          src={img} 
                          alt={`${product.name} - slide ${idx + 1}`} 
                          fill 
                          unoptimized
                          quality={100} 
                          sizes="50vw" 
                          priority={idx === 0} 
                          placeholder="blur"
                          blurDataURL="data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=" 
                          className="object-contain mix-blend-multiply" 
                        />
                      </div>
                    ))}
                  </div>

                </div>
              ) : (
                <div className="text-gray-400 font-bold uppercase tracking-widest text-xs">No image available</div>
              )}

              {/* FIX: TOMBOL NAVIGASI KIRI & KANAN EKSKLUSIF */}
              {currentImages.length > 1 && (
                <>
                  <button 
                    onClick={(e) => { 
                      e.stopPropagation(); 
                      setActiveImage(prev => prev === 0 ? currentImages.length - 1 : prev - 1); 
                    }}
                    className="absolute left-4 md:left-6 top-1/2 -translate-y-1/2 z-20 w-10 h-10 md:w-12 md:h-12 bg-white/80 backdrop-blur-md border border-gray-200 rounded-full flex items-center justify-center text-black hover:bg-[#131317] hover:text-white transition-all duration-300 shadow-sm opacity-0 group-hover:opacity-100 cursor-pointer hover:scale-105 active:scale-95"
                    aria-label="Previous image"
                  >
                    <ChevronLeft className="w-5 h-5 md:w-6 md:h-6 mr-0.5" />
                  </button>
                  
                  <button 
                    onClick={(e) => { 
                      e.stopPropagation(); 
                      setActiveImage(prev => (prev + 1) % currentImages.length); 
                    }}
                    className="absolute right-4 md:right-6 top-1/2 -translate-y-1/2 z-20 w-10 h-10 md:w-12 md:h-12 bg-white/80 backdrop-blur-md border border-gray-200 rounded-full flex items-center justify-center text-black hover:bg-[#131317] hover:text-white transition-all duration-300 shadow-sm opacity-0 group-hover:opacity-100 cursor-pointer hover:scale-105 active:scale-95"
                    aria-label="Next image"
                  >
                    <ChevronRight className="w-5 h-5 md:w-6 md:h-6 ml-0.5" />
                  </button>
                </>
              )}
            </div>
            
            {/* Thumbnails Minimalist Editorial */}
            <div className="flex gap-3 mt-5 overflow-x-auto pb-4 w-full hide-scrollbar justify-start snap-x scroll-pl-4">
              {currentImages.map((img: string, idx: number) => (
                <button 
                  key={idx} 
                  onClick={() => setActiveImage(idx)}
                  className={`relative w-20 h-20 md:w-24 md:h-24 rounded-none flex items-center justify-center p-2 flex-shrink-0 snap-start transition-colors duration-300 border ${
                    activeImage === idx 
                      ? 'border-gray-400' 
                      : 'border-transparent hover:border-gray-200'
                  }`}
                >
                  <Image src={img} alt={`thumb-${idx}`} fill sizes="96px" className="object-contain mix-blend-multiply p-2" />
                </button>
              ))}
            </div>

            {/* CINCIN WARNA MINIMALIST (KHUSUS MOBILE) */}
            {product.variants && product.variants.length > 0 && (
              <div className="block lg:hidden mt-8 mb-2 w-full">
                <p className="text-[11px] font-bold uppercase tracking-widest mb-4 text-gray-400 text-center">
                  Color: <span className="font-black text-black">{currentVariant?.colorName}</span>
                </p>
                <div className="flex gap-4 justify-center">
                  {product.variants.map((variant: any, idx: number) => {
                    const isOOS = isLiveMode && Object.keys(colorStockMap).length > 0 && (colorStockMap[variant.colorName] ?? 0) === 0;
                    return (
                      <div key={idx} className="relative" title={isOOS ? `${variant.colorName} — Habis` : variant.colorName}>
                        <button
                          onClick={() => { setActiveVariant(idx); setActiveImage(0); }}
                          className={`w-9 h-9 rounded-full border border-gray-300 ring-2 ring-offset-4 transition-all duration-300 ${
                            activeVariant === idx ? 'ring-gray-400 scale-110' : 'ring-transparent hover:ring-gray-200 hover:scale-110'
                          } ${isOOS ? 'opacity-40' : ''}`}
                          style={{ backgroundColor: variant.colorHex }}
                        />
                        {isOOS && <span className="absolute inset-0 flex items-center justify-center pointer-events-none"><span className="block w-[110%] h-px bg-gray-500 rotate-45 opacity-70" /></span>}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* --- MINI FEATURES ICONS (KHUSUS DESKTOP) --- */}
            {product.miniFeatures && product.miniFeatures.length > 0 && (
              <div className="hidden lg:block w-full mt-16 animate-in fade-in slide-in-from-bottom-8 duration-1000 delay-200">
                <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                  {displayedMiniFeatures.map((feat: any, idx: number) => (
                    <div key={idx} className="flex flex-col items-center text-center p-6 bg-[#f4f4f5]">
                      <div className="w-14 h-14 bg-white flex items-center justify-center mb-4">
                        {feat.iconUrl && <Image src={feat.iconUrl} alt="icon" width={32} height={32} className="mix-blend-multiply" />}
                      </div>
                      <h4 className="font-black text-[13px] uppercase tracking-wide mb-1.5 leading-snug text-[#131317]">{feat.title}</h4>
                      <p className="text-[12px] text-gray-500 font-medium leading-snug">{feat.subtitle}</p>
                    </div>
                  ))}
                </div>
                {product.miniFeatures.length > 4 && (
                  <div className="w-full flex justify-center mt-12">
                    <button onClick={() => setShowAllMini(!showAllMini)} className="text-[11px] font-bold uppercase tracking-widest flex items-center gap-2 border border-gray-200 px-6 py-2 rounded-none hover:border-black transition-colors">
                      {showAllMini ? 'View less' : 'View more'} {showAllMini ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>

          <div className="w-full lg:w-[45%] lg:sticky lg:top-[160px] h-max z-10 pl-0 lg:pl-4 animate-in fade-in slide-in-from-bottom-12 duration-1000 ease-[cubic-bezier(0.16,1,0.3,1)]">
            {isPreorder && <span className="bg-[#131317] text-white text-[10px] font-black px-3 py-1.5 rounded-sm w-max mb-6 inline-block uppercase tracking-[0.2em] shadow-md">Exclusive Preorder</span>}
            
            <div className="flex items-center gap-3 mb-6 cursor-pointer group w-max" onClick={() => handleScrollTo('reviews')}>
              <div className="flex gap-0.5">
                {[1,2,3,4,5].map(i => <Star key={i} className={`w-4 h-4 ${i <= Math.round(avgRating) ? 'fill-black text-black' : 'fill-gray-200 text-gray-200'}`} />)}
              </div>
              <span className="text-sm font-bold text-gray-500 group-hover:text-black transition-colors border-b border-transparent group-hover:border-black pb-0.5">
                {avgRating > 0 ? avgRating.toFixed(1) : 'New'} ({reviews.length} Reviews)
              </span>
            </div>

            <h1 className="text-4xl md:text-[48px] font-headline font-black leading-[1.05] tracking-tighter mb-4 uppercase text-[#131317]">{product.name}</h1>
            
            {(() => {
              const mainDesc = product.tagline || (typeof product.description === 'string' ? product.description : '');
              if (!mainDesc) return null;
              return (
                <div className="relative mb-8">
                  <p className={`text-base md:text-[17px] text-gray-600 font-normal leading-relaxed whitespace-pre-line ${!isDescriptionExpanded ? 'line-clamp-3' : ''}`}>
                    {mainDesc}
                  </p>
                  {mainDesc.length > 100 && (
                    <button 
                      onClick={() => setIsDescriptionExpanded(!isDescriptionExpanded)}
                      className="mt-3 text-[11px] font-bold uppercase tracking-widest text-black border-b border-black pb-0.5 hover:opacity-60 transition-opacity"
                    >
                      {isDescriptionExpanded ? 'Read Less' : 'Read More'}
                    </button>
                  )}
                </div>
              );
            })()}

            <div className="mb-10 pb-8 border-b border-gray-100">
              <div className="flex items-end gap-4 mb-3">
                <p className="text-3xl md:text-4xl font-black tracking-tighter text-[#131317]">
                  Rp {product.price?.toLocaleString('id-ID')}
                </p>
                {product.originalPrice && (
                  <p className="text-lg text-gray-400 font-bold line-through mb-1">
                    Rp {product.originalPrice.toLocaleString('id-ID')}
                  </p>
                )}
              </div>

              {/* BARU: Promo Ends polosan ditaruh di bawah harga */}
              {product.promoEndDate && product.originalPrice && product.originalPrice > product.price && new Date(product.promoEndDate) > new Date() && (
                <p className="text-[12px] font-bold text-red-600 mb-4 uppercase tracking-wide">
                  Ends {new Date(product.promoEndDate).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}
                </p>
              )}
              
              {SHOW_PAYLATER && (
              <div className="inline-flex items-center gap-2 bg-gray-50/80 backdrop-blur-sm border border-gray-200 px-3 py-1.5 rounded-md cursor-pointer hover:border-black transition-colors group mb-5">
                <span className="text-[11px] font-black uppercase tracking-widest text-[#131317]">
                  Pay<span className="text-blue-600">Later</span> & Cicilan
                </span>
                <span className="text-[11px] font-medium text-gray-500 border-l border-gray-300 pl-2">
                  Mulai dari <strong className="text-black">Rp {Math.round(product.price / 12).toLocaleString('id-ID')}</strong>/bln
                </span>
              </div>
              )}

              </div> {/* Penutup div mb-10 pb-8 border-b border-gray-100 */}

            {product.variants && product.variants.length > 0 && (
              <div className="hidden lg:block mb-10">
                <p className="text-[11px] font-bold uppercase tracking-widest mb-4 text-gray-400">
                  Color: <span className="font-black text-black">{currentVariant?.colorName}</span>
                </p>
                <div className="flex gap-4">
                  {product.variants.map((variant: any, idx: number) => {
                    const isOOS = isLiveMode && Object.keys(colorStockMap).length > 0 && (colorStockMap[variant.colorName] ?? 0) === 0;
                    return (
                      <div key={idx} className="relative" title={isOOS ? `${variant.colorName} — Habis` : variant.colorName}>
                        <button
                          onClick={() => { setActiveVariant(idx); setActiveImage(0); }}
                          className={`w-9 h-9 rounded-full border border-gray-300 ring-2 ring-offset-4 transition-all duration-300 ${
                            activeVariant === idx ? 'ring-gray-400 scale-110' : 'ring-transparent hover:ring-gray-200 hover:scale-110'
                          } ${isOOS ? 'opacity-40' : ''}`}
                          style={{ backgroundColor: variant.colorHex }}
                        />
                        {isOOS && <span className="absolute inset-0 flex items-center justify-center pointer-events-none"><span className="block w-[110%] h-px bg-gray-500 rotate-45 opacity-70" /></span>}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {isLiveMode && totalLiveStock === 0 && totalReservedStock > 0 && (
              <div className="mb-6 bg-amber-50/80 border border-amber-200 text-amber-700 px-4 py-3 rounded-lg flex items-center gap-3 font-bold text-[11px] uppercase tracking-widest backdrop-blur-sm">
                ⏳ Sedang dipesan — coba beberapa menit lagi
              </div>
            )}
            {isLiveMode && totalLiveStock > 0 && totalLiveStock < 10 && (
              <div className="mb-2 bg-red-50/80 border border-red-100 text-red-700 px-4 py-3 rounded-lg flex items-center gap-3 font-bold text-[11px] uppercase tracking-widest animate-pulse backdrop-blur-sm">
                🔥 High Demand! Only {totalLiveStock} units left
              </div>
            )}
            {isLiveMode && totalLiveStock > 0 && totalReservedStock > 0 && (
              <p className="mb-4 text-[10px] text-amber-600 font-semibold">
                {totalLiveStock} tersedia · <span className="text-amber-500">{totalReservedStock} sedang dipesan</span>
              </p>
            )}

            {/* TOMBOL ADD TO CART / NOTIFY ME */}
            {isLiveMode && totalLiveStock === 0 && totalReservedStock === 0 ? (
              /* NOTIFY ME — produk habis */
              <div className="mb-6">
                {notifyDone ? (
                  <div className="flex items-center gap-3 px-5 py-4 bg-green-50 border border-green-200 text-green-700">
                    <Check className="w-5 h-5 shrink-0" strokeWidth={2.5} />
                    <div>
                      <p className="font-black text-[11px] uppercase tracking-widest">Berhasil!</p>
                      <p className="text-[12px] font-medium">Kami akan email kamu saat stok tersedia.</p>
                    </div>
                  </div>
                ) : (
                  <div className="flex flex-col gap-3">
                    <div className="px-5 py-3 bg-gray-50 border border-gray-200 text-[11px] font-bold uppercase tracking-widest text-gray-500 flex items-center gap-2">
                      <span className="w-2 h-2 rounded-full bg-red-400 shrink-0" />
                      Stok Habis — Notifikasi Saat Tersedia
                    </div>
                    <div className="flex gap-2">
                      <input
                        type="email"
                        placeholder="Masukkan email kamu..."
                        value={notifyEmail}
                        onChange={e => setNotifyEmail(e.target.value)}
                        className="flex-1 border border-gray-300 px-4 py-3 text-[13px] font-medium focus:outline-none focus:border-black transition-colors"
                      />
                      <button
                        disabled={notifySubmitting || !notifyEmail}
                        onClick={async () => {
                          if (!notifyEmail) return;
                          setNotifySubmitting(true);
                          try {
                            await addDoc(collection(db, 'stock_alerts'), {
                              productId: product._id,
                              productName: product.name,
                              productSlug: product.slug || '',
                              color: currentVariant?.colorName || 'Standard',
                              email: notifyEmail,
                              notified: false,
                              createdAt: serverTimestamp(),
                            });
                            setNotifyDone(true);
                          } catch (e) {
                            console.error('Gagal simpan notif stok:', e);
                          } finally {
                            setNotifySubmitting(false);
                          }
                        }}
                        className="px-6 py-3 bg-[#131317] text-white font-black text-[11px] uppercase tracking-widest disabled:opacity-50 hover:bg-black transition-colors shrink-0"
                      >
                        {notifySubmitting ? '...' : 'Beritahu Saya'}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <div className="flex items-center gap-4 mb-6">
                <button
                  onClick={() => {
                    const colorName = currentVariant?.colorName || 'Standard';
                    addToCart({ id: `${product._id}-${colorName}`, name: product.name, price: product.price, image: currentImages[0], quantity: 1, color: colorName });
                    PremiumToast.fire({
                      icon: undefined, toast: true, position: 'top-end', timer: 4000, showConfirmButton: false, background: '#131317',
                      customClass: { popup: '!rounded-none !border !border-gray-800 !shadow-2xl !p-0 !mt-20 !mr-4' },
                      html: `
                        <div style="display:flex;align-items:center;gap:10px;padding:12px;width:min(300px,calc(100vw - 2rem));box-sizing:border-box;">
                          <div style="width:40px;height:40px;background:white;flex-shrink:0;display:flex;align-items:center;justify-content:center;padding:2px;">
                            <img src="${currentImages[0]}" style="width:100%;height:100%;object-fit:contain;mix-blend-mode:multiply;" />
                          </div>
                          <div style="flex:1;min-width:0;overflow:hidden;">
                            <p style="font-size:8px;font-weight:700;color:#9ca3af;text-transform:uppercase;letter-spacing:0.2em;margin-bottom:2px;">Added to Cart</p>
                            <p style="font-size:11px;font-weight:900;color:white;line-height:1.3;text-transform:uppercase;letter-spacing:0.05em;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${product.name}</p>
                          </div>
                          <a href="/cart" style="padding-left:12px;border-left:1px solid #374151;flex-shrink:0;font-size:9px;font-weight:900;text-transform:uppercase;letter-spacing:0.1em;color:white;text-decoration:none;display:flex;align-items:center;gap:4px;white-space:nowrap;">
                            View Cart <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="m9 18 6-6-6-6"/></svg>
                          </a>
                        </div>
                      `
                    });
                  }}
                  className="flex-1 bg-[#131317] text-white py-5 rounded-none font-black tracking-[0.2em] text-[12px] uppercase hover:bg-black transition-all duration-500 shadow-md hover:shadow-xl hover:-translate-y-1"
                >
                  {buttonText}
                </button>

                <button
                  onClick={() => toggleWishlist({ id: product._id, name: product.name, price: product.price, originalPrice: product.originalPrice, image: currentImages[0], subtitle: currentVariant?.colorName || product.category })}
                  className={`w-14 h-14 shrink-0 rounded-none border-2 flex items-center justify-center transition-all duration-500 hover:-translate-y-1 ${isWishlisted ? 'bg-black border-black text-white shadow-lg' : 'border-gray-200 bg-white text-black hover:border-black shadow-sm'}`}
                >
                  <Heart className={`w-6 h-6 ${isWishlisted ? 'fill-current' : ''}`} strokeWidth={1.5} />
                </button>

                <button
                  onClick={() => {
                    if (!isCompared && compareItems.length >= 3) {
                      PremiumToast.fire({
                        icon: undefined, toast: true, position: 'top-end', timer: 3000, showConfirmButton: false, background: '#131317',
                        customClass: { popup: '!rounded-none !border !border-gray-800 !shadow-2xl !p-0 !mt-20 !mr-2 md:!mr-6 !w-auto !max-w-[90vw]' },
                        html: `<div class="p-3 text-[11px] font-bold text-white">Maksimal 3 produk untuk dibandingkan.</div>`
                      });
                      return;
                    }
                    toggleCompare({
                      id: product._id,
                      name: product.name,
                      price: product.price,
                      originalPrice: product.originalPrice,
                      image: currentImages[0],
                      slug: (typeof product.slug === 'object' ? (product.slug as any)?.current : product.slug) || product._id,
                      category: product.category,
                      filterFeatures: (product.filterFeatures || []).map((f: any) => typeof f === 'string' ? { title: f } : f),
                      miniFeatures: product.miniFeatures || [],
                    });
                  }}
                  title={isCompared ? 'Hapus dari perbandingan' : 'Bandingkan produk ini'}
                  className={`w-14 h-14 shrink-0 rounded-none border-2 flex items-center justify-center transition-all duration-500 hover:-translate-y-1 ${isCompared ? 'bg-black border-black text-white shadow-lg' : 'border-gray-200 bg-white text-black hover:border-black shadow-sm'}`}
                >
                  <GitCompare className="w-5 h-5" strokeWidth={1.5} />
                </button>
              </div>
            )}

            {/* FAST & SECURE DELIVERY (Sekarang ditaruh di bawah tombol Cart, polosan & minimalis) */}
            <div className="mb-8 flex flex-col gap-1.5 py-4 border-b border-gray-100">
              <div className="flex items-center gap-2 text-[#131317]">
                <Clock className="w-4 h-4" strokeWidth={2.5} />
                <span className="text-[12px] font-black uppercase tracking-widest">Fast & Secure Delivery</span>
              </div>
              <p className="text-[13px] text-gray-600 font-medium pl-6">
                {timeLeft.hrs > 0 || timeLeft.mins > 0 
                  ? `Pesan dalam ${timeLeft.hrs} jam ${timeLeft.mins} menit untuk diproses hari ini.` 
                  : `Order akan dikirim pada hari kerja berikutnya.`}
              </p>
            </div>

            {product.miniFeatures && product.miniFeatures.length > 0 && (
              <div className="block lg:hidden w-full mb-8">
                <div className="grid grid-cols-2 gap-2">
                  {displayedMiniFeatures.map((feat: any, idx: number) => (
                    <div key={idx} className="flex flex-col items-center text-center p-4 bg-[#f4f4f5]">
                      <div className="w-12 h-12 bg-white flex items-center justify-center mb-3">
                        {feat.iconUrl && <Image src={feat.iconUrl} alt="icon" width={24} height={24} className="mix-blend-multiply" />}
                      </div>
                      <h4 className="font-black text-[11px] uppercase tracking-wide mb-1 leading-snug text-[#131317]">{feat.title}</h4>
                      <p className="text-[10px] text-gray-500 font-medium leading-snug">{feat.subtitle}</p>
                    </div>
                  ))}
                </div>
                {product.miniFeatures.length > 4 && (
                  <div className="w-full flex justify-center mt-6">
                    <button onClick={() => setShowAllMini(!showAllMini)} className="text-[10px] font-bold uppercase tracking-widest flex items-center gap-1.5 border border-gray-200 px-4 py-1.5 rounded-none hover:border-black transition-colors">
                      {showAllMini ? 'View less' : 'View more'} {showAllMini ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
                    </button>
                  </div>
                )}
              </div>
            )}

            {isLiveMode && (
              <button 
                onClick={() => setShowStoreModal(true)}
                className="w-full flex items-center justify-center gap-2 border border-gray-200 bg-white py-4 rounded-none text-[11px] font-bold uppercase tracking-widest hover:border-black transition-all duration-300 shadow-sm mb-12"
              >
                <MapPin size={16} /> Retail Store Availability
              </button>
            )}

            <div className="space-y-5 pt-8 border-t border-gray-100">
              {/* FIX: Judul Benefit dibuat hitam pekat (kereng), icon link menyesuaikan */}
              <div className="flex items-center gap-2 mb-8">
                <p className="text-[10px] font-black text-[#131317] uppercase tracking-[0.3em]">Benefits of Buying direct from PAI</p>
                <Link 
                  href="/why-buy" 
                  className="text-[#131317] hover:text-gray-500 transition-colors flex items-center justify-center hover:scale-110 active:scale-95" 
                  title="Kenapa beli dari jalur resmi?"
                >
                  {/* Ikon Info SVG minimalis */}
                  <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                    <circle cx="12" cy="12" r="10"></circle>
                    <path d="M12 16v-4"></path>
                    <path d="M12 8h.01"></path>
                  </svg>
                </Link>
              </div>
              
              {[
                ...(SHOW_LOYALTY_PROGRAM ? [{ title: 'Bose Elite Loyalty Program', desc: 'Dapatkan poin belanja untuk upgrade kasta VIP.' }] : []),
                { title: 'Asli. Titik.', desc: 'Setiap unit tersegel langsung dari pabrik Bose — bebas dari barang palsu, bebas dari risiko.' },
                { title: 'Official Digital Warranty', desc: 'Garansi resmi terdaftar langsung di akun Anda.' },
                { title: 'Omnichannel Store Support', desc: 'Beli online, klaim service di seluruh cabang toko.' }
              ].map((benefit, i) => (
                <div key={i} className="flex items-start gap-4">
                  <div className="mt-0.5 shrink-0">
                    <Check className="w-5 h-5 text-green-500" strokeWidth={3} />
                  </div>
                  <div>
                    {/* FIX: Daftar item dan deskripsi dibikin abu-abu biar lebih halus dan masuk ke hirarki visual */}
                    <p className="font-black text-[13px] uppercase tracking-wide text-gray-500">{benefit.title}</p>
                    <p className="text-gray-400 text-[13px] font-medium mt-1 leading-snug">{benefit.desc}</p>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>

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
          <h2 className="text-4xl md:text-[48px] font-headline font-black tracking-tighter mb-16 uppercase text-[#131317] text-center">Product Details</h2>

          {product.whatsInTheBox && product.whatsInTheBox.length > 0 && (
            <div className="border-t border-gray-200 py-8">
              <div className="flex justify-between items-center cursor-pointer group" onClick={() => toggleSection('box')}>
                <h3 className="text-2xl md:text-3xl font-black uppercase tracking-tight group-hover:text-gray-900 transition-colors">What’s in the box</h3>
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
                <h3 className="text-2xl md:text-3xl font-black uppercase tracking-tight group-hover:text-gray-900 transition-colors">Technical Specifications</h3>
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
                <h3 className="text-2xl md:text-3xl font-black uppercase tracking-tight group-hover:text-gray-900 transition-colors">FAQ's</h3>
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

        {/* --- WHY BUY FROM PAI (DISISIPKAN SEBELUM REVIEW) --- */}
        <div className="bg-white py-24 border-t border-gray-100 mt-10 mb-20">
          <div className="max-w-[1440px] mx-auto px-4 md:px-8 lg:px-10 text-center">
            <h2 className="text-3xl md:text-[56px] font-black tracking-tighter mb-16 uppercase text-[#131317] flex items-center justify-center gap-3 md:gap-4 flex-wrap">
              <span>Why buy from</span>
              <Image 
                src="/pai.png" 
                alt="PAI Logo" 
                width={200}
                height={56}
                className="h-[32px] sm:h-[45px] md:h-[56px] w-auto object-contain inline-block transform -translate-y-0.5" 
              />
            </h2>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6 md:gap-10 px-4 md:px-0">
              {[
                { title: "Produk Resmi", desc: "Produk Bose original melalui jalur distribusi resmi Indonesia." },
                { title: "Garansi Resmi", desc: "Perlindungan garansi yang lebih jelas sesuai ketentuan yang berlaku." },
                { title: "Customer Service", desc: "Bantuan sebelum dan sesudah pembelian dari tim Bose Indonesia." },
                { title: "Belanja Lebih Aman", desc: "Mengurangi risiko produk tidak resmi, tidak lengkap, atau tanpa support." }
              ].map((item, idx) => (
                <Link 
                  key={idx} 
                  href="/why-buy" 
                  className="flex flex-col items-center text-center p-8 bg-white rounded-[24px] shadow-[0_10px_40px_rgba(0,0,0,0.05)] border border-gray-100 hover:-translate-y-2 transition-all duration-500 group"
                >
                  {/* FIX: Hover pada lingkaran angka diganti jadi warna hitam pekat */}
                  <div className="w-16 h-16 mb-8 bg-gray-50 rounded-full flex items-center justify-center group-hover:bg-[#131317] group-hover:text-white transition-colors">
                    <span className="text-2xl font-black">0{idx + 1}</span>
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

        {/* --- REVIEW CUSTOMERS (BAZAARVOICE PREMIUM STYLE) --- */}
        <div id="reviews" className="pt-20 mb-32 max-w-[1440px] mx-auto px-4 md:px-8 lg:px-10 border-t border-gray-100 font-sans">
          
          {/* Header Reviews */}
          <h2 className="text-4xl md:text-[48px] font-headline font-black tracking-tighter uppercase text-[#131317] mb-2">Ratings and Reviews</h2>
          <div className="flex items-center gap-2 mb-10">
             <p className="text-[15px] font-bold text-[#131317]">Reviews</p>
             <div className="flex items-center gap-1.5 text-[#0255cc] bg-blue-50 px-2 py-0.5 rounded-sm ml-2">
               <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d="m12 22-7-4-1-9c0-3.3 2.7-6 6-6h4c3.3 0 6 2.7 6 6l-1 9-7 4Z"></path><path d="m9 12 2 2 4-4"></path></svg>
               <span className="text-[11px] font-black uppercase tracking-widest">Authentic Reviews™</span>
             </div>
          </div>

          {/* Top Section: Rating Snapshot & Overall Rating */}
          <div className="flex flex-col lg:flex-row gap-12 lg:gap-24 mb-12">
            
            {/* Snapshot */}
            <div className="w-full lg:w-1/2">
              <h3 className="text-[19px] font-black tracking-tight text-[#131317] mb-1">Rating Snapshot</h3>
              <p className="text-[13px] text-gray-600 font-medium mb-4">Select a row below to filter reviews.</p>
              <div className="flex flex-col gap-1.5">
                {[5, 4, 3, 2, 1].map(star => {
                  const count = reviews.filter(r => Math.round(r.rating) === star).length;
                  const percentage = reviews.length > 0 ? (count / reviews.length) * 100 : 0;
                  return (
                    <div key={star} className="flex items-center gap-3 text-[13px] font-medium text-[#131317] cursor-pointer hover:opacity-70">
                      <span className="w-12 whitespace-nowrap">{star} stars</span>
                      <div className="flex-1 h-3.5 bg-gray-200 rounded-none overflow-hidden flex">
                        <div className="h-full bg-[#131317]" style={{ width: `${percentage}%` }}></div>
                      </div>
                      <span className="w-8 text-right text-gray-600">{count}</span>
                    </div>
                  )
                })}
              </div>
            </div>

            {/* Overall Rating */}
            <div className="w-full lg:w-1/2">
              <h3 className="text-[19px] font-black tracking-tight text-[#131317] mb-2">Overall Rating</h3>
              <div className="flex items-start gap-4">
                <span className="text-[64px] font-light tracking-tighter text-[#131317] leading-[0.8]">{avgRating > 0 ? avgRating.toFixed(1) : '0.0'}</span>
                <div className="flex flex-col pt-1">
                  <div className="flex gap-0.5 mb-1">
                    {[1, 2, 3, 4, 5].map(i => (
                      <Star key={i} className={`w-4 h-4 ${i <= Math.round(avgRating) ? 'fill-black text-black' : 'fill-gray-200 text-gray-200'}`} />
                    ))}
                  </div>
                  {/* FIX: Warna biru diubah jadi hitam pekat biar selaras */}
                  <span className="text-[13px] font-bold text-[#131317] hover:underline cursor-pointer">{reviews.length} Reviews</span>
                </div>
              </div>
            </div>
          </div>

          {/* Average Customer Ratings (Visual Dashboard) */}
          {reviews.length > 0 && (
            <div className="w-full bg-[#f8f8f8] py-8 px-6 md:px-12 mb-12 border border-gray-200 flex flex-col items-center">
              <h3 className="text-xl md:text-2xl font-headline font-black uppercase tracking-tight text-[#131317] mb-8">Average Customer Ratings</h3>
              <div className="grid grid-cols-2 md:grid-cols-5 gap-6 md:gap-12 w-full max-w-5xl">
                {[
                  { label: "Sound Quality", score: 4.8 },
                  { label: "Comfort", score: 4.5 },
                  { label: "Durability", score: 4.7 },
                  { label: "Ease of Use", score: 4.6 },
                  { label: "Appearance/Design", score: 4.7 }
                ].map((metric, i) => (
                  <div key={i} className="flex flex-col items-start w-full">
                    <span className="text-[12px] font-medium text-[#131317] mb-2">{metric.label}</span>
                    <div className="flex items-center gap-2 w-full">
                      <div className="flex gap-1 w-full">
                        {[1,2,3,4,5].map(box => (
                          <div key={box} className={`flex-1 h-2.5 ${box <= Math.round(metric.score) ? 'bg-[#131317]' : 'bg-gray-300'}`}></div>
                        ))}
                      </div>
                      <span className="text-[12px] font-medium">{metric.score}</span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Customer Images (Hanya muncul jika kustomer benar-benar mengunggah gambar di review mereka) */}
          {reviews.flatMap(r => r.images || []).length > 0 && (
             <div className="mb-12 flex flex-col items-start md:items-center">
               <h3 className="text-xl md:text-2xl font-headline font-black uppercase tracking-tight text-[#131317] mb-6">Customer Images and Videos</h3>
               <div className="w-full flex overflow-x-auto gap-1 hide-scrollbar pb-4 justify-start md:justify-center">
                 {reviews.flatMap(r => r.images || []).slice(0, 6).map((img: string, i: number) => (
                   <div key={i} className="relative w-32 md:w-48 aspect-square flex-shrink-0 bg-gray-100 cursor-pointer hover:opacity-80 transition-opacity border border-gray-200">
                     <Image src={img} alt="Customer photo" fill sizes="192px" className="object-cover mix-blend-multiply p-4" />
                   </div>
                 ))}
               </div>
             </div>
          )}

          {/* Filters & Sorting Header */}
          <div className="flex flex-col md:flex-row justify-between items-end mb-8 pb-4 border-b border-gray-300 gap-4">
             <div className="w-full md:w-auto">
               <h3 className="text-xl font-headline font-black uppercase text-[#131317] mb-2">Filter Reviews</h3>
               <div className="relative border border-gray-300 min-w-[150px]">
                 <select className="w-full px-4 py-2.5 text-[13px] font-medium outline-none rounded-none appearance-none bg-transparent cursor-pointer">
                   <option>Rating</option>
                   <option>5 Stars</option>
                   <option>4 Stars</option>
                   <option>3 Stars</option>
                   <option>2 Stars</option>
                   <option>1 Star</option>
                 </select>
                 <ChevronDown className="absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400 pointer-events-none" />
               </div>
             </div>
             
             <div className="w-full md:w-auto flex flex-col md:flex-row justify-between md:justify-end items-start md:items-center gap-4 md:gap-6 w-full">
                <span className="text-[13px] font-medium text-gray-600">1 – {reviews.length} of {reviews.length} Reviews</span>
                <div className="relative border border-gray-300 min-w-[250px]">
                  <select className="w-full px-4 py-2.5 text-[13px] font-medium outline-none rounded-none appearance-none bg-transparent cursor-pointer">
                    <option>Sort by: Highest to Lowest Rating</option>
                    <option>Sort by: Newest</option>
                  </select>
                  <ChevronDown className="absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400 pointer-events-none" />
                </div>
             </div>
          </div>

          {/* Form Write Review (Bose Native Form) */}
          <div className="mb-12">
            {currentUser ? (
              <div className="bg-gray-50 p-8 border border-gray-200 max-w-3xl shadow-sm">
                <h4 className="text-[13px] font-black uppercase tracking-widest mb-6 flex items-center gap-2"><MessageSquare size={16}/> Write a Review</h4>
                <form onSubmit={handleSubmitReview} className="flex flex-col gap-6">
                  <div>
                    <span className="text-[12px] font-bold text-gray-500 uppercase tracking-widest block mb-2">Overall Rating</span>
                    <div className="flex gap-2">
                      {[1,2,3,4,5].map(i => (
                        <Star key={i} onClick={() => setNewRating(i)} className={`w-8 h-8 cursor-pointer transition-colors ${i <= newRating ? 'fill-black text-black' : 'fill-gray-200 text-gray-200 hover:text-gray-400'}`} />
                      ))}
                    </div>
                  </div>
                  <textarea value={newComment} onChange={e => setNewComment(e.target.value)} placeholder="Share your experience..." className="w-full bg-white border border-gray-300 rounded-none p-4 text-[15px] outline-none focus:border-black resize-none min-h-[120px]" required />
                  <button type="submit" disabled={isSubmittingReview} className="bg-[#131317] text-white py-4 px-10 font-bold text-[12px] uppercase tracking-[0.2em] hover:bg-black transition-colors disabled:opacity-50 w-max shadow-md">
                    {isSubmittingReview ? 'Submitting...' : 'Post Review'}
                  </button>
                </form>
              </div>
            ) : (
              <div className="bg-gray-50 p-10 border border-gray-200 text-center flex flex-col justify-center items-center">
                <p className="text-[15px] font-medium text-gray-600 mb-6">Want to share your experience with this product?</p>
                <Link href="/login" className="bg-black text-white px-10 py-4 font-black text-[12px] uppercase tracking-[0.2em] hover:bg-gray-800 transition-colors shadow-md">Sign In to Write a Review</Link>
              </div>
            )}
          </div>

          {/* Individual Reviews List */}
          <div className="space-y-0">
            {reviews.length === 0 ? (
              <p className="text-gray-500 font-medium py-10 border-t border-gray-200">No reviews yet. Be the first to share your thoughts!</p>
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
                        <span className="text-[11px] font-bold text-gray-500 uppercase tracking-widest">Verified Purchase</span>
                      </div>
                    )}

                    <p className="text-[12px] font-medium text-gray-400 mb-6 italic">
                      {rev.createdAt?.toDate ? (() => {
                         const days = Math.floor((new Date().getTime() - rev.createdAt.toDate().getTime()) / (1000 * 3600 * 24));
                         return days === 0 ? 'Today' : `${days} days ago`;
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

      <div className={`fixed bottom-0 left-0 w-full bg-white/70 backdrop-blur-3xl border-t border-white/40 shadow-[0_-10px_50px_rgba(0,0,0,0.08)] pt-4 pb-[calc(1rem+env(safe-area-inset-bottom))] px-4 md:px-12 z-50 transition-transform duration-700 ease-[cubic-bezier(0.16,1,0.3,1)] ${showStickyBottom ? 'translate-y-0' : 'translate-y-full'}`}>
        <div className="max-w-[1440px] mx-auto flex items-center justify-between">
          <div className="flex items-center gap-6">
            {currentImages[0] && <div className="relative w-12 h-12 md:w-16 md:h-16 bg-white rounded-full border border-gray-100 p-2 overflow-hidden shadow-sm"><Image src={currentImages[0]} alt="Thumb" fill sizes="64px" className="object-contain mix-blend-multiply p-1" /></div>}
            <div className="hidden md:block">
              <h4 className="font-black text-[16px] leading-tight tracking-tight text-[#131317]">{product.name}</h4>
              <div className="flex items-center gap-2 mt-1">
                <div className="w-3.5 h-3.5 rounded-full border border-gray-300" style={{ backgroundColor: currentVariant?.colorHex }}></div>
                <span className="text-[11px] font-bold uppercase tracking-widest text-gray-500">{currentVariant?.colorName}</span>
              </div>
            </div>
          </div>
          <div className="flex items-center gap-6 md:gap-8">
            <div className="text-xl md:text-2xl font-black tracking-tighter text-[#131317]">Rp {product.price?.toLocaleString('id-ID')}</div>
            <button 
              onClick={() => {
                const colorName = currentVariant?.colorName || 'Standard';
                addToCart({ id: `${product._id}-${colorName}`, name: product.name, price: product.price, image: currentImages[0], quantity: 1, color: colorName });
                  PremiumToast.fire({
                    icon: undefined, toast: true, position: 'top-end', timer: 4000, showConfirmButton: false, background: '#131317',
                    // [+] KUNCI LEBAR SECARA KAKU agar teks melampaui batas langsung terpotong (truncate)
                    customClass: { popup: '!rounded-none !border !border-gray-800 !shadow-2xl !p-0 !mt-20 !mr-4 md:!mr-6 !w-[calc(100vw-2rem)] md:!w-[360px]' },
                    html: `
                      <div class="flex items-center justify-between w-full text-left font-sans p-3">
                        <div class="flex items-center gap-3 min-w-0 flex-1 pr-3">
                          <div class="w-10 h-10 bg-white shrink-0 flex items-center justify-center p-0.5">
                            <img src="${currentImages[0]}" class="w-full h-full object-contain mix-blend-multiply" />
                          </div>
                          <div class="flex-1 min-w-0">
                            <p class="text-[8px] font-bold text-gray-400 uppercase tracking-widest mb-0.5">Added to Cart</p>
                            <p class="text-[11px] font-black text-white leading-tight truncate uppercase tracking-wide">${product.name}</p>
                          </div>
                        </div>
                        <a href="/cart" class="shrink-0 pl-3 border-l border-gray-700 text-[10px] font-black uppercase tracking-widest text-white hover:text-gray-300 transition-colors flex items-center gap-1">
                          CART <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="m9 18 6-6-6-6"/></svg>
                        </a>
                      </div>
                    `
                  });
              }}
              className="bg-[#131317] text-white px-8 md:px-12 py-3.5 font-black text-[11px] tracking-[0.2em] uppercase hover:bg-black transition-all duration-300 shadow-md hover:shadow-xl hover:-translate-y-0.5 rounded-none"
            >
              {buttonText}
            </button>
          </div>
        </div>
      </div>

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