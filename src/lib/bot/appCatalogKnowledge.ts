import { dbAdmin } from '@/lib/firebaseAdmin';
import { publishedSanityClient } from '@/lib/sanityServer';
import { activeDiscount, normalize as normQuery, type BotProduct } from './engine';

export interface AppStoreSummary {
  id: string;
  name: string;
  code?: string;
  floor?: string;
  address: string;
  type: string;
}

export interface AppSparepartSummary {
  name: string;
  partNumber: string;
  brand: string;
  relatedProduct: string;
  category: string;
  inStock: boolean;
  price?: number;
}

interface CatalogCache {
  fetchedAt: number;
  stores: AppStoreSummary[];
  products: BotProduct[];
  spareparts: AppSparepartSummary[];
}

const CACHE_TTL_MS = 5 * 60 * 1000;
let catalogCache: CatalogCache | null = null;
let inflightLoad: Promise<CatalogCache> | null = null;

const PRODUCTS_QUERY = `*[_type == "product" && defined(slug.current)]{
  _id, name, "slug": slug.current, price, originalPrice, promoEndDate, status, isNewItem, tagline,
  "colors": variants[].colorName, "cats": categories[]->title, "purposes": purposes[]->title
}`;

async function loadFreshCatalog(): Promise<CatalogCache> {
  const [storesSnap, spSnap, products] = await Promise.all([
    dbAdmin.collection('stores').get().catch(() => null),
    dbAdmin.collection('spareparts').get().catch(() => null),
    publishedSanityClient.fetch<BotProduct[]>(PRODUCTS_QUERY, {}, { next: { revalidate: 120 } }).catch(() => []),
  ]);

  const stores: AppStoreSummary[] = (storesSnap?.docs || [])
    .map((d) => {
      const data = d.data() as Record<string, any>;
      return {
        id: d.id,
        name: String(data.name || d.id).trim(),
        code: String(data.code || '').trim() || undefined,
        floor: data.floor && data.floor !== '-' ? String(data.floor).trim() : undefined,
        address: String(data.reviewMatchedAddress || data.address || '').trim(),
        type: String(data.type || 'BRANCH'),
      };
    })
    .filter((s) => s.name && s.address)
    .sort((a, b) => a.name.localeCompare(b.name));

  // Ambil field aman untuk pelanggan saja (tanpa costPrice/HPO/supplier internal)
  const spareparts: AppSparepartSummary[] = (spSnap?.docs || [])
    .map((d) => {
      const data = d.data() as Record<string, any>;
      const stockNum = Number(data.stock || 0);
      const inStock = Boolean(data.unlimitedStock) || stockNum > 0;
      const priceNum = Number(data.price || 0);
      return {
        name: String(data.name || '').trim(),
        partNumber: String(data.partNumber || '').trim(),
        brand: String(data.brand || 'Bose').trim(),
        relatedProduct: String(data.relatedProduct || '').trim(),
        category: String(data.category || '').trim(),
        inStock,
        ...(priceNum > 0 ? { price: priceNum } : {}),
      };
    })
    .filter((sp) => sp.name);

  return {
    fetchedAt: Date.now(),
    stores,
    products: (products || []).filter((p) => p?.name && p?.slug),
    spareparts,
  };
}

export async function getLiveAppCatalog(): Promise<CatalogCache> {
  if (catalogCache && Date.now() - catalogCache.fetchedAt < CACHE_TTL_MS) {
    return catalogCache;
  }
  if (!inflightLoad) {
    inflightLoad = loadFreshCatalog()
      .then((res) => {
        catalogCache = res;
        return res;
      })
      .finally(() => {
        inflightLoad = null;
      });
  }
  return inflightLoad;
}

function tokenizeForSearch(input: string): string[] {
  const stop = new Set([
    'bose', 'breville', 'yang', 'dan', 'atau', 'untuk', 'di', 'ke', 'dari', 'ini', 'itu',
    'ada', 'apa', 'berapa', 'harga', 'kak', 'min', 'ya', 'mau', 'tanya', 'bisa', 'tidak',
    'ga', 'gak', 'unit', 'saya', 'nya', 'sudah', 'ambil', 'kirim', 'toko', 'alamat', 'service',
  ]);
  return normQuery(input)
    .split(/\s+/)
    .filter((w) => w.length >= 2 && !stop.has(w));
}

export async function buildLiveAppDataForAi(params: {
  message: string;
  productName?: string;
  brand?: string;
}): Promise<{
  storesCompact: string;
  matchedProductsCompact: string;
  matchedSparepartsCompact: string;
}> {
  const catalog = await getLiveAppCatalog();
  const combinedQuery = `${params.productName || ''} ${params.message || ''}`.trim();
  const tokens = tokenizeForSearch(combinedQuery);
  const qLower = combinedQuery.toLowerCase();

  // 1. Daftar store resmi: hanya muat lengkap saat pertanyaan menyinggung lokasi/toko/cabang/drop/pick
  // supaya tidak memenuhi token & tidak memancing AI membahas alamat ketika tidak relevan.
  const locationRelevant = /\b(alamat|lokasi|dimana|di mana|kemana|ke mana|toko|store|cabang|mall|terdekat|drop|titip|ambil|kirim|pickup|pik|gi|pim|ps|moi|puri|serpong|bintaro|bandung|medan|surabaya|bali|senayan|pondok indah|grand indonesia|kemang|where|address|location|branch)\b/i.test(qLower);
  const storesCompact = locationRelevant
    ? catalog.stores
        .map((s) => `${s.name}${s.floor ? ` (${s.floor})` : ''}: ${s.address}`)
        .join('\n')
    : '';

  // 2. Produk Sanity yang relevan (+ produk promo bila ditanya promo/trade-in/rekomendasi)
  const scoredProducts = catalog.products
    .map((p) => {
      const hay = normQuery(`${p.name} ${(p.cats || []).join(' ')} ${(p.purposes || []).join(' ')} ${p.tagline || ''}`);
      let score = 0;
      for (const tok of tokens) {
        if (hay.includes(tok)) score += 2;
      }
      if (/promo|diskon|sale|trade|tukar|ganti|rekomendasi|baru/.test(qLower) && activeDiscount(p) > 0) {
        score += 1.5;
      }
      if (/earbud/.test(qLower) && (p.cats || []).some((c) => /earbud/i.test(c))) score += 2;
      if (/headphone/.test(qLower) && (p.cats || []).some((c) => /headphone/i.test(c))) score += 2;
      if (/speaker|soundlink/.test(qLower) && (p.cats || []).some((c) => /speaker/i.test(c))) score += 2;
      if (/soundbar|home theater|tv/.test(qLower) && (p.cats || []).some((c) => /home theater|soundbar/i.test(c))) score += 2;
      return { p, score };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 6);

  // Jika belum ada match spesifik tetapi customer menyinggung belanja/produk/trade-in, beri daftar promo/populer
  const finalProducts =
    scoredProducts.length > 0
      ? scoredProducts.map((x) => x.p)
      : /produk|beli|promo|harga|trade|tukar|rekomendasi|seri baru/.test(qLower)
      ? catalog.products.filter((p) => p.status !== 'out-of-stock').slice(0, 6)
      : [];

  const matchedProductsCompact = finalProducts
    .map((p) => {
      const pct = activeDiscount(p);
      const priceText = pct > 0 && p.originalPrice
        ? `Rp ${Math.round(p.price).toLocaleString('id-ID')} (diskon ${pct}% dari Rp ${Math.round(p.originalPrice).toLocaleString('id-ID')})`
        : `Rp ${Math.round(p.price).toLocaleString('id-ID')}`;
      const cols = (p.colors || []).filter(Boolean).join(', ');
      return `- ${p.name} | Harga: ${priceText} | Status: ${p.status || 'ready'}${cols ? ` | Warna: ${cols}` : ''} | Link: /product/${p.slug}`;
    })
    .join('\n');

  // 3. Sparepart relevan (hanya bila ditanya part / kerusakan komponen / produk spesifik)
  const brandFilter = String(params.brand || '').toLowerCase();
  const partIntent = /part|sparepart|earpad|baterai|battery|kabel|driver|pcb|charger|case|mesh|button|tombol|karet|ganti/.test(qLower);
  const scoredParts =
    tokens.length === 0 && !partIntent
      ? []
      : catalog.spareparts
          .filter((sp) => !brandFilter || sp.brand.toLowerCase() === brandFilter)
          .map((sp) => {
            const hay = `${sp.name} ${sp.relatedProduct} ${sp.partNumber} ${sp.category}`.toLowerCase();
            let score = 0;
            for (const tok of tokens) {
              if (hay.includes(tok)) score += 1;
            }
            if (partIntent && sp.relatedProduct && tokens.some((tok) => sp.relatedProduct.toLowerCase().includes(tok))) {
              score += 2;
            }
            return { sp, score };
          })
          .filter((x) => x.score >= (partIntent ? 1 : 2))
          .sort((a, b) => b.score - a.score || Number(b.sp.inStock) - Number(a.sp.inStock))
          .slice(0, 8)
          .map((x) => x.sp);

  const matchedSparepartsCompact = scoredParts
    .map(
      (sp) =>
        `- ${sp.name}${sp.relatedProduct ? ` (${sp.relatedProduct})` : ''} | Status stok: ${sp.inStock ? 'Tersedia di gudang' : 'Kosong / perlu inden'}${sp.price ? ` | Est. part: Rp ${sp.price.toLocaleString('id-ID')}` : ''}`
    )
    .join('\n');

  return {
    storesCompact,
    matchedProductsCompact,
    matchedSparepartsCompact,
  };
}
