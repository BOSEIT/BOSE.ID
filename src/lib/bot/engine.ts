/**
 * Asisten Bose (bot tanpa AI). Semua jawaban produk dihitung dari data Sanity saat ditanya,
 * jadi produk/warna/harga/diskon baru otomatis ikut tanpa mengubah bot. Jawaban kebijakan
 * (garansi, ongkir, retur, dll.) berasal dari daftar tanya-jawab di Sanity: Pengaturan Situs → Widget Live Chat.
 */

export type BotProduct = {
  _id: string; name: string; slug: string; price: number; originalPrice?: number; promoEndDate?: string;
  status?: string; isNewItem?: boolean; image?: string; colors?: string[]; cats?: string[]; purposes?: string[]; tagline?: string;
};
export type BotFaq = { question: string; keywords: string[]; answer: string; linkLabel?: string; link?: string; wa?: boolean };
export type BotCard = { name: string; slug: string; price: number; originalPrice?: number; pct?: number; image?: string; colors?: string[]; note?: string };
export type BotReply = { text: string; cards?: BotCard[]; links?: { label: string; href: string }[]; quick?: string[]; wa?: boolean; openService?: boolean };
export type StockInfo = { live: boolean; byColor: Record<string, number>; stores: { name: string; qty: number }[] } | null;

export const DEFAULT_QUICK = ['Promo hari ini', 'Rekomendasi earbuds', 'Garansi', 'Ajukan Service', 'Lokasi toko'];

const rp = (n: number) => 'Rp ' + Math.round(n).toLocaleString('id-ID');
export const activeDiscount = (p: BotProduct) =>
  p.originalPrice && p.originalPrice > p.price && (!p.promoEndDate || new Date(p.promoEndDate) > new Date())
    ? Math.round(((p.originalPrice - p.price) / p.originalPrice) * 100) : 0;

/** huruf kecil, buang tanda baca, satukan sinonim & penulisan generasi ("2nd gen", "gen 2", "generasi 2" → gen2) */
export function normalize(s: string): string {
  let t = ` ${s.toLowerCase()} `
    .replace(/[()[\]{}.,!?;:"'’/\\|+*_-]+/g, ' ')
    .replace(/\b(2nd|second|kedua)\s*(gen|generation|generasi)\b/g, ' gen2 ')
    .replace(/\b(gen|generation|generasi)\s*(ke\s*)?(2|ii|dua)\b/g, ' gen2 ')
    .replace(/\bqc\s*(?=\w)/g, 'quietcomfort ')
    .replace(/\bqc\b/g, ' quietcomfort ')
    .replace(/\bheadsets?\b|\bheadphone\b|\bheadfon\w*\b|\bhedphone\w*\b/g, ' headphones ')
    .replace(/\bearbud\b|\btws\b|\bearphones?\b|\bin ?ear\b/g, ' earbuds ')
    .replace(/\bspeakers?\b|\bspiker\b|\bsepiker\b/g, ' speaker ')
    .replace(/\bsound ?link\b/g, ' soundlink ')
    .replace(/\bsound ?bar\b/g, ' soundbar ')
    .replace(/\bsub ?woofer\b|\bbass module\b/g, ' bassmodule ')
    .replace(/\bspare\s*parts?\b|\bsperpat\b|\bsperpart\b/g, ' sparepart ')
    .replace(/\b(benrrin|benerin|serpis|servis|servs|repairs?)\b/g, ' service ')
    .replace(/\bhilamg\b/g, ' hilang ')
    .replace(/\s+/g, ' ');
  return t.trim();
}

const STOP = new Set(['bose', 'yang', 'dan', 'atau', 'untuk', 'di', 'ke', 'dari', 'ini', 'itu', 'ada', 'apa', 'berapa', 'harga', 'harganya', 'ga', 'gak', 'nggak', 'tidak', 'kak', 'min', 'gan', 'sis', 'bro', 'mau', 'tanya', 'dong', 'ya', 'yg', 'aja', 'saja', 'nya', 'sih', 'kah', 'tolong', 'info', 'the', 'warna', 'stok', 'ready', 'promo', 'diskon', 'gen']);

function nameTokens(name: string) {
  return normalize(name).split(' ').filter((w) => w && !STOP.has(w));
}

/** Cocokkan nama produk di kalimat. Kembalikan produk dengan skor tertinggi (bisa lebih dari 1 bila setara). */
export function matchProducts(q: string, products: BotProduct[]): BotProduct[] {
  const qt = new Set(normalize(q).split(' '));
  const wantGen2 = qt.has('gen2');
  let best = 0; let hits: BotProduct[] = [];
  for (const p of products) {
    const toks = nameTokens(p.name).filter((t) => t !== 'gen2');
    if (!toks.length) continue;
    const m = toks.filter((t) => qt.has(t)).length;
    if (!m) continue;
    // butuh kata pembeda (bukan hanya kategori umum) supaya "earbuds" saja tidak dianggap produk
    const generic = new Set(['earbuds', 'headphones', 'speaker', 'soundbar', 'open', 'ultra', 'smart']);
    if (toks.filter((t) => qt.has(t) && !generic.has(t)).length === 0 && m < 2) continue;
    let score = m + (m / toks.length) * 0.5; // utamakan yang paling banyak kata cocok
    const isGen2 = /gen2/.test(normalize(p.name));
    if (wantGen2 && isGen2) score += 0.3;
    if (!wantGen2 && !isGen2) score += 0.05; // tanpa sebut generasi → utamakan model dasar, tapi tetap tampilkan setara
    if (score > best + 1e-6) { best = score; hits = [p]; } else if (Math.abs(score - best) < 0.051) hits.push(p);
  }
  return hits.slice(0, 3);
}

// kata pendek (≤3 huruf) harus utuh ("wa" ≠ "warna"); kata lebih panjang boleh imbuhan ("garansi" ⊂ "garansinya")
const esc = (w: string) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const has = (t: string, words: string[]) => words.some((w) => new RegExp(`(^|\\s)${esc(w)}${w.length <= 3 ? '(\\s|$)' : ''}`).test(t));

function card(p: BotProduct, note?: string): BotCard {
  const pct = activeDiscount(p);
  return { name: p.name, slug: p.slug, price: p.price, originalPrice: pct ? p.originalPrice : undefined, pct: pct || undefined, image: p.image, colors: p.colors, note };
}

const CATS: { key: string; words: string[]; label: string; href: string }[] = [
  { key: 'Earbuds', words: ['earbuds'], label: 'earbuds', href: '/shop?category=earbuds' },
  { key: 'Headphones', words: ['headphones'], label: 'headphone', href: '/shop?category=headphones' },
  { key: 'Speakers', words: ['speaker', 'soundlink', 'portable'], label: 'speaker', href: '/shop?category=speakers' },
  { key: 'Home Theater', words: ['soundbar', 'bassmodule', 'home theater', 'tv'], label: 'home theater', href: '/shop?category=home-theater' },
];
const PURPOSES: { key: string; words: string[]; label: string }[] = [
  { key: 'Fitness', words: ['olahraga', 'gym', 'lari', 'jogging', 'running', 'sport', 'fitness', 'sepeda', 'workout'], label: 'olahraga' },
  { key: 'Work', words: ['kerja', 'kantor', 'meeting', 'zoom', 'wfh', 'call', 'telepon'], label: 'kerja & meeting' },
  { key: 'On the Go', words: ['travel', 'traveling', 'perjalanan', 'pesawat', 'commute', 'kereta', 'jalan'], label: 'perjalanan' },
  { key: 'TV & Movies', words: ['nonton', 'film', 'movie', 'tv'], label: 'nonton film & TV' },
  { key: 'Home', words: ['rumah', 'ruang tamu', 'kamar'], label: 'di rumah' },
];

export function answer(raw: string, products: BotProduct[], faqs: BotFaq[], stock?: (p: BotProduct) => Promise<StockInfo>): Promise<BotReply> | BotReply {
  const t = normalize(raw);
  const visible = products.filter((p) => p.slug);
  const matched = matchProducts(raw, visible);

  // 1) sapaan / terima kasih / minta admin
  if (t === 'tanya hal lain') return { text: 'Silakan, mau tanya apa lagi?', quick: DEFAULT_QUICK };
  if (/^(halo|hallo|hai|hi|hello|pagi|siang|sore|malam|permisi|assalamualaikum|p)( |$)/.test(t) && t.split(' ').length <= 3)
    return { text: 'Halo! 👋 Saya asisten Bose Indonesia. Tanyakan harga, warna, stok, promo, garansi, atau pengiriman — atau pilih topik di bawah.', quick: DEFAULT_QUICK };
  if (has(t, ['makasih', 'terima kasih', 'thanks', 'thank you', 'tq', 'thx']))
    return { text: 'Sama-sama! 😊 Kalau ada pertanyaan lain, tanya saja ya.', quick: DEFAULT_QUICK };
  if (has(t, ['admin', 'cs', 'customer service', 'manusia', 'operator', 'whatsapp', 'wa', 'chat dengan tim', 'hubungi tim', 'bicara dengan']))
    return { text: 'Tim kami siap membantu langsung lewat WhatsApp resmi Bose Indonesia.', wa: true };

  // 1b) niat service / perbaikan / sparepart / trade-in / invoice hilang → tawarkan ajukan service atau info cek garansi
  if (has(t, ['invoice hilang', 'nota hilang', 'bon hilang', 'cek garansi'])) {
    return {
      text: 'Anda dapat mengecek status garansi produk Bose lewat nomor seri (S/N) di halaman Cek Garansi.\n\nJika membeli di Tokopedia/Shopee/Blibli Official Store, invoice digital masih bisa diunduh di riwayat transaksi aplikasi. Jika bukti pembelian hilang total: unit repairable tetap dapat diservice berbayar, atau untuk seri earbuds tersedia opsi *Trade-In diskon 15%* di Service Center.',
      openService: true,
      links: [{ label: 'Cek Garansi (S/N)', href: '/warranty' }, { label: 'Service Center', href: '/service' }],
      quick: ['Tanya hal lain', 'Lokasi toko', 'Chat dengan tim kami'],
    };
  }

  if (has(t, ['ajukan service', 'service', 'perbaikan', 'rusak', 'mati total', 'tidak nyala', 'ga nyala', 'gak nyala', 'tidak bisa charge', 'tidak bisa cas', 'battery issue', 'kresek', 'trade in', 'tradein', 'sparepart', 'earpad', 'baterai rusak', 'klaim garansi', 'hilang sebelah', 'beli sebelah'])) {
    return {
      text: 'Untuk perbaikan, pengecekan unit, atau klaim garansi resmi Bose & Breville, Anda bisa langsung cek panduan bot atau ajukan di menu *Konsultasi & Ajukan Service* di sini (tanpa pindah halaman).\n\nService Center PIK (Ruko Golf Island Blok E No. 181) buka Senin–Jumat, 08.30–12.00 & 13.00–17.00 WIB, atau Anda bisa titip unit di store resmi Bose terdekat.',
      openService: true,
      links: [{ label: 'Halaman Service Center', href: '/service' }],
      quick: ['Tanya hal lain', 'Lokasi toko', 'Chat dengan tim kami'],
    };
  }

  // 1c) lacak pesanan toko / B2B corporate
  if (has(t, ['tracking', 'lacak', 'pesanan saya', 'terkonfirmasi', 'lupa email'])) {
    return {
      text: 'Untuk mengecek status pesanan belanja online (kode *BOSE-...*), silakan buka halaman Lacak Pesanan atau hubungi WhatsApp resmi kami bila lupa email transaksi.',
      links: [{ label: 'Lacak Pesanan', href: '/track' }],
      wa: true,
      quick: ['Tanya hal lain', 'Chat dengan tim kami'],
    };
  }
  if (has(t, ['corporate', 'perusahaan', 'pengadaan', 'b2b', 'partnership', 'markom'])) {
    return {
      text: 'Untuk pengadaan corporate / B2B atau kerjasama partnership Bose Indonesia, silakan kunjungi halaman Corporate Gifting atau hubungi tim kami lewat WhatsApp resmi.',
      links: [{ label: 'Corporate Gifting', href: '/corporate-gifting' }],
      wa: true,
      quick: ['Tanya hal lain', 'Chat dengan tim kami'],
    };
  }

  // 2) pertanyaan kebijakan dari daftar tanya-jawab Sanity (dicek sebelum produk bila kata kuncinya kuat)
  const faqHit = bestFaq(t, faqs);
  const productIntent = has(t, ['harga', 'berapa', 'price', 'warna', 'color', 'stok', 'stock', 'ready', 'tersedia', 'ada barang', 'spesifikasi', 'spek', 'fitur', 'beli']);
  if (faqHit && (!matched.length || !productIntent)) return faqToReply(faqHit);

  // 3) promo / diskon
  if (has(t, ['promo', 'diskon', 'sale', 'potongan', 'murah', 'turun harga', 'flash', 'mega'])) {
    const promo = visible.filter((p) => activeDiscount(p) > 0).sort((a, b) => activeDiscount(b) - activeDiscount(a));
    if (!promo.length) return { text: 'Saat ini belum ada produk yang sedang diskon. Pantau halaman Mega Promo untuk penawaran berikutnya.', links: [{ label: 'Mega Promo', href: '/shop?filter=sale' }] };
    return { text: `Ada ${promo.length} produk sedang promo, diskon hingga ${activeDiscount(promo[0])}%. Ini yang potongannya paling besar:`, cards: promo.slice(0, 4).map((p) => card(p)), links: [{ label: `Lihat semua ${promo.length} promo`, href: '/shop?filter=sale' }] };
  }

  // 4) produk baru
  if (has(t, ['baru', 'terbaru', 'new', 'rilis', 'launching'])) {
    const nw = visible.filter((p) => p.isNewItem);
    if (nw.length) return { text: 'Produk terbaru di Bose Indonesia:', cards: nw.slice(0, 4).map((p) => card(p)), links: [{ label: 'Semua produk baru', href: '/shop?filter=new' }] };
  }

  // 5) produk spesifik
  if (matched.length) {
    const p = matched[0];
    if (has(t, ['warna', 'color', 'colour'])) {
      const cs = (p.colors || []).filter(Boolean);
      return { text: cs.length ? `${p.name} tersedia dalam ${cs.length} warna: ${cs.join(', ')}.` : `${p.name} hanya punya satu pilihan warna.`, cards: [card(p)] };
    }
    if (has(t, ['stok', 'stock', 'ready', 'tersedia', 'ada barang', 'kosong', 'habis', 'indent']) && stock) {
      return stock(p).then((s) => stockReply(p, s));
    }
    if (p.status === 'out-of-stock') return { text: `${p.name} sedang habis. Anda bisa minta diberi kabar saat stok tersedia di halaman produknya.`, cards: [card(p)] };
    const pct = activeDiscount(p);
    const text = matched.length > 1
      ? `Ada beberapa model yang cocok dengan "${raw.trim()}":`
      : pct ? `${p.name} sekarang ${rp(p.price)} (diskon ${pct}% dari ${rp(p.originalPrice!)})${p.promoEndDate ? `, promo sampai ${new Date(p.promoEndDate).toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric' })}` : ''}.`
        : `Harga ${p.name}: ${rp(p.price)}.${p.status === 'preorder' ? ' Produk ini masih pre-order.' : ''}`;
    return { text, cards: matched.map((m) => card(m)), quick: [`Warna ${shortName(p.name)}`, `Stok ${shortName(p.name)}`, 'Garansi'] };
  }

  // 6) rekomendasi per aktivitas / kategori
  const purpose = PURPOSES.find((pp) => has(t, pp.words));
  const cat = CATS.find((c) => has(t, c.words));
  if (purpose || cat || has(t, ['rekomendasi', 'rekomen', 'saran', 'cocok', 'bagus', 'terbaik'])) {
    let list = visible.filter((p) => p.status !== 'out-of-stock');
    if (cat) list = list.filter((p) => (p.cats || []).some((c) => c === cat.key || c.toLowerCase().includes(cat.label)));
    if (purpose) { const f = list.filter((p) => (p.purposes || []).includes(purpose.key)); if (f.length) list = f; }
    if (has(t, ['anc', 'noise', 'peredam', 'bising'])) { const f = list.filter((p) => (p.cats || []).some((c) => /noise cancelling/i.test(c))); if (f.length) list = f; }
    if (has(t, ['open', 'terbuka', 'tidak menyumbat', 'nutup', 'menutup', 'sumbat', 'ga masuk telinga', 'tidak masuk telinga'])) { const f = list.filter((p) => (p.cats || []).some((c) => /open ear/i.test(c))); if (f.length) list = f; }
    if (has(t, ['tahan air', 'waterproof', 'outdoor', 'pantai', 'kolam'])) { const f = list.filter((p) => (p.cats || []).some((c) => /waterproof|outdoor/i.test(c))); if (f.length) list = f; }
    if (list.length) {
      const what = [cat?.label, purpose ? `untuk ${purpose.label}` : ''].filter(Boolean).join(' ');
      return { text: `Pilihan ${what || 'produk Bose'} yang bisa Anda pertimbangkan:`, cards: list.slice(0, 4).map((p) => card(p, p.tagline)), links: cat ? [{ label: `Semua ${cat.label}`, href: cat.href }] : undefined, quick: ['Bandingkan produk', 'Promo hari ini', 'Chat dengan tim kami'] };
    }
  }

  if (faqHit) return faqToReply(faqHit);
  return { text: 'Maaf, saya belum bisa menjawab pertanyaan itu. Tim kami bisa bantu langsung lewat WhatsApp, atau pilih topik di bawah.', wa: true, quick: DEFAULT_QUICK };
}

function shortName(n: string) { return n.replace(/^Bose\s+/i, '').replace(/\s*\(2nd Gen\)/i, ' Gen 2'); }

function bestFaq(t: string, faqs: BotFaq[]): BotFaq | null {
  let best: BotFaq | null = null; let score = 0;
  for (const f of faqs) {
    const s = (f.keywords || []).reduce((acc, k) => acc + (has(t, [normalize(k)]) ? (k.includes(' ') ? 2 : 1) : 0), 0);
    if (s > score) { score = s; best = f; }
  }
  return score > 0 ? best : null;
}

function faqToReply(f: BotFaq): BotReply {
  return { text: f.answer, links: f.link ? [{ label: f.linkLabel || 'Selengkapnya', href: f.link }] : undefined, wa: f.wa || undefined, quick: ['Tanya hal lain', 'Chat dengan tim kami'] };
}

function stockReply(p: BotProduct, s: StockInfo): BotReply {
  if (!s || !s.live) return { text: `Status ${p.name}: ${p.status === 'out-of-stock' ? 'sedang habis' : p.status === 'preorder' ? 'pre-order' : 'tersedia'}. Ketersediaan per warna & toko bisa dicek langsung di halaman produk.`, cards: [card(p)] };
  const colors = Object.entries(s.byColor);
  const total = colors.reduce((a, [, n]) => a + n, 0);
  if (!total) return { text: `${p.name} sedang habis di semua toko. Di halaman produk Anda bisa minta diberi kabar saat stok datang.`, cards: [card(p)] };
  const per = colors.filter(([, n]) => n > 0).map(([c, n]) => `${c} ${n >= 9999 ? 'tersedia' : n < 10 ? `(sisa ${n})` : 'tersedia'}`).join(', ');
  const stores = s.stores.filter((x) => x.qty > 0).map((x) => x.name);
  return { text: `${p.name} tersedia — ${per}.${stores.length ? ` Bisa diambil di: ${stores.slice(0, 4).join(', ')}${stores.length > 4 ? ', dan lainnya' : ''}.` : ''}`, cards: [card(p)] };
}
