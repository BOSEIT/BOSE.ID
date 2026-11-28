import { createClient } from 'next-sanity';
import { dbAdmin } from '@/lib/firebaseAdmin';

const projectId = process.env.NEXT_PUBLIC_SANITY_PROJECT_ID || '5ngxi1b8';
const dataset = process.env.NEXT_PUBLIC_SANITY_DATASET || 'production';

export interface SanityCatalogProduct {
  _id: string;
  price: number;
}

export interface SanityCatalogBundle {
  title?: string;
  mainSlug?: string;
  mainPrice?: number;
  bundleItems?: Array<{
    discountAmount?: number;
    slug?: string;
    price?: number;
  }>;
}

export interface SanityCatalogSnapshot {
  products: SanityCatalogProduct[];
  bundles: SanityCatalogBundle[];
  syncedAt: number;
  source: 'live' | 'cdn' | 'firestore';
  freshSynced?: boolean;
}

const CATALOG_COL = 'system_cache';
const CATALOG_DOC = 'sanity_catalog';
const MAX_CACHE_AGE_MS = 6 * 3600 * 1000;

const PRODUCTS_QUERY = `*[_type == "product"]{_id, price}`;
const BUNDLES_QUERY = `*[_type == "bundle"]{
  title,
  "mainSlug": mainProduct->slug.current,
  "mainPrice": mainProduct->price,
  bundleItems[]{ discountAmount, "slug": product->slug.current, "price": product->price }
}`;

async function fetchCatalogFromClient(useCdn: boolean): Promise<{
  products: SanityCatalogProduct[];
  bundles: SanityCatalogBundle[];
}> {
  const client = createClient({
    projectId,
    dataset,
    apiVersion: '2024-05-07',
    useCdn,
  });
  const [products, bundles] = await Promise.all([
    client.fetch<SanityCatalogProduct[]>(PRODUCTS_QUERY),
    client.fetch<SanityCatalogBundle[]>(BUNDLES_QUERY),
  ]);
  return {
    products: Array.isArray(products) ? products : [],
    bundles: Array.isArray(bundles) ? bundles : [],
  };
}

/** Tarik harga live dari Sanity (fallback otomatis ke CDN jika origin API terkena limit) & simpan ke Firestore. */
export async function syncCatalogToFirestore(): Promise<SanityCatalogSnapshot> {
  let fetched: { products: SanityCatalogProduct[]; bundles: SanityCatalogBundle[] };
  let source: 'live' | 'cdn' = 'live';

  try {
    fetched = await fetchCatalogFromClient(false);
  } catch (liveErr) {
    console.warn('[CATALOG SYNC] Live Sanity API gagal, fallback ke CDN:', liveErr instanceof Error ? liveErr.message : liveErr);
    fetched = await fetchCatalogFromClient(true);
    source = 'cdn';
  }

  const snapshot: SanityCatalogSnapshot = {
    products: fetched.products,
    bundles: fetched.bundles,
    syncedAt: Date.now(),
    source,
    freshSynced: true,
  };

  await dbAdmin.collection(CATALOG_COL).doc(CATALOG_DOC).set(
    {
      products: snapshot.products,
      bundles: snapshot.bundles,
      syncedAt: snapshot.syncedAt,
      source: snapshot.source,
    },
    { merge: true }
  );

  return snapshot;
}

/**
 * Baca katalog harga checkout dari Firestore cache (0 hit ke Sanity selama tidak stale).
 * Jika cache kosong / expired / dipaksa refresh, tarik ulang dari Sanity dengan fallback aman ke cache lama.
 */
export async function getCheckoutCatalog(options?: { forceRefresh?: boolean }): Promise<SanityCatalogSnapshot> {
  const forceRefresh = Boolean(options?.forceRefresh);
  let cached: SanityCatalogSnapshot | null = null;

  try {
    const snap = await dbAdmin.collection(CATALOG_COL).doc(CATALOG_DOC).get();
    if (snap.exists) {
      const data = snap.data() as {
        products?: SanityCatalogProduct[];
        bundles?: SanityCatalogBundle[];
        syncedAt?: number;
      };
      if (Array.isArray(data?.products) && data.products.length > 0) {
        cached = {
          products: data.products,
          bundles: Array.isArray(data.bundles) ? data.bundles : [],
          syncedAt: Number(data.syncedAt || 0),
          source: 'firestore',
          freshSynced: false,
        };
      }
    }
  } catch (err) {
    console.warn('[CATALOG CACHE] Gagal baca cache Firestore:', err instanceof Error ? err.message : err);
  }

  const isFresh = cached !== null && (Date.now() - cached.syncedAt) < MAX_CACHE_AGE_MS;
  if (!forceRefresh && isFresh && cached) {
    return cached;
  }

  try {
    return await syncCatalogToFirestore();
  } catch (syncErr) {
    if (cached && cached.products.length > 0) {
      console.warn('[CATALOG CACHE] Gagal sync Sanity, pakai snapshot Firestore lama agar checkout tetap jalan.');
      return cached;
    }
    throw syncErr;
  }
}
