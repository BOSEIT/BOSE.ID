import { tooManyRequests } from '@/lib/rateLimit';
import { isOffOnWeb } from '@/lib/webOff';
import { NextResponse } from 'next/server';
import { publishedSanityClient } from '@/lib/sanityServer';
import { answer, DEFAULT_QUICK, type BotFaq, type BotProduct, type StockInfo } from '@/lib/bot/engine';

/**
 * Asisten Bose (tanpa AI). POST { message } → { text, cards?, links?, quick?, wa? }
 * Produk/harga/warna/diskon dibaca dari Sanity (cache 60 detik); tanya-jawab kebijakan dari
 * Pengaturan Situs → [V2] Widget Live Chat → Tanya-jawab bot; stok dari Firestore (sama seperti halaman produk).
 */
export const dynamic = 'force-dynamic';

const PRODUCTS_Q = `*[_type == "product" && defined(slug.current)]{
  _id, name, "slug": slug.current, price, originalPrice, promoEndDate, status, isNewItem, tagline,
  "image": coalesce(variants[0].images[0].asset->url, images[0].asset->url),
  "colors": variants[].colorName, "cats": categories[]->title, "purposes": purposes[]->title
}`;
const FAQ_Q = `*[_type == "siteSettings"][0].chatWidget.botFaq[]{ question, keywords, answer, linkLabel, link, wa }`;

async function loadData() {
  const opts = { next: { revalidate: 60 } } as const;
  const [products, faqs] = await Promise.all([
    publishedSanityClient.fetch<BotProduct[]>(PRODUCTS_Q, {}, opts).catch(() => []),
    publishedSanityClient.fetch<BotFaq[] | null>(FAQ_Q, {}, opts).catch(() => null),
  ]);
  return { products: products || [], faqs: (faqs || []).filter((f) => f?.answer) };
}

async function liveStock(p: BotProduct): Promise<StockInfo> {
  try {
    const { dbAdmin } = await import('@/lib/firebaseAdmin');
    const cfg = await dbAdmin.collection('settings').doc('global_config').get();
    if (!cfg.data()?.isLive) return { live: false, byColor: {}, stores: [] };
    const [pSnap, storesSnap] = await Promise.all([dbAdmin.collection('products').doc(p._id).get(), dbAdmin.collection('stores').get()]);
    if (!pSnap.exists) return null;
    const d = pSnap.data() || {};
    const registry = d.serialNumbersRegistry || {}; const fb = d.stocks || {};
    const colors = (p.colors && p.colors.length ? p.colors : ['Standard']).map((c) => c || 'Standard');
    const byColor: Record<string, number> = Object.fromEntries(colors.map((c) => [c, 0]));
    const stores: { name: string; qty: number }[] = [];
    storesSnap.docs.forEach((s) => {
      let storeQty = 0;
      colors.forEach((c) => {
        if (isOffOnWeb(d, c)) return;
        const sns: { status?: string }[] = registry[s.id]?.[c] || [];
        let ready = sns.filter((x) => x.status === 'READY_FOR_SALE').length;
        if (ready === 0 && (fb[s.id]?.[c] ?? 0) > 0) ready = fb[s.id][c]; // sama dengan logika halaman produk
        byColor[c] += ready; storeQty += ready;
      });
      if (storeQty > 0) stores.push({ name: s.data().name, qty: storeQty });
    });
    return { live: true, byColor, stores };
  } catch {
    return null; // Firestore tidak bisa diakses → bot tidak menebak stok, arahkan ke halaman produk
  }
}

export async function POST(req: Request) {
  if (tooManyRequests(req, 'bot', 60)) {
    return NextResponse.json({ error: 'Terlalu banyak permintaan. Coba lagi beberapa menit.' }, { status: 429 });
  }
  const body = await req.json().catch(() => ({}));
  const message = String(body?.message || '').slice(0, 300).trim();
  if (!message) return NextResponse.json({ text: 'Silakan ketik pertanyaan Anda.', quick: DEFAULT_QUICK });
  const { products, faqs } = await loadData();
  const reply = await answer(message, products, faqs, liveStock);
  return NextResponse.json(reply);
}
