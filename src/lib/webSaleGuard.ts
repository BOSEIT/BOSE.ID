import { dbAdmin } from '@/lib/firebaseAdmin';
import { publishedSanityClient } from '@/lib/sanityServer';
import { baseProductId } from '@/lib/productKey';
import { availableQty, isOffOnWeb, WEB_MIN_STOCK } from '@/lib/webOff';

type CartItem = { id?: string; name?: string; color?: string; quantity?: number };

/** Pesan penolakan kalau ada barang yang tidak boleh dibeli lewat web, atau null kalau semua boleh. */
export async function webSaleError(cart: CartItem[]): Promise<string | null> {
  // Item bundle memakai "{slug}-main" / "{slug}-bundle", item biasa "{sanityId}-{warna}".
  const keys = cart.map((item) => {
    const bundle = String(item.id || '').match(/^(.*)-(main|bundle)$/);
    return bundle ? bundle[1] : baseProductId(item);
  });
  const products = await publishedSanityClient.fetch<{ _id: string; slug?: string; status?: string; color?: string }[]>(
    `*[_type == "product" && (_id in $keys || slug.current in $keys)]{ _id, "slug": slug.current, status, "color": variants[0].colorName }`,
    { keys }
  );
  const [config, storeSnap] = await Promise.all([
    dbAdmin.collection('settings').doc('global_config').get(),
    dbAdmin.collection('stores').get(),
  ]);
  const isLive = Boolean(config.data()?.isLive);
  const storeIds = storeSnap.docs.map((d) => d.id);

  const wanted = new Map<string, { id: string; color: string; qty: number; name: string; preorder: boolean }>();
  cart.forEach((item, i) => {
    const product = products.find((p) => p._id === keys[i] || p.slug === keys[i]);
    if (!product) return; // keberadaan produk sudah dicek bersama harganya
    const color = item.color || String(item.id || '').split(`${product._id}-`)[1] || product.color || 'Standard';
    const key = `${product._id}|${color}`;
    const entry = wanted.get(key) ?? { id: product._id, color, qty: 0, name: item.name || product._id, preorder: product.status === 'preorder' };
    entry.qty += Number(item.quantity) || 0;
    wanted.set(key, entry);
  });

  for (const w of wanted.values()) {
    const data = (await dbAdmin.collection('products').doc(w.id).get()).data();
    if (isOffOnWeb(data, w.color)) return `"${w.name}" warna ${w.color} sedang tidak tersedia. Hapus dari keranjang.`;
    if (!isLive || w.preorder) continue;
    const left = availableQty(data, storeIds, w.color);
    if (left < WEB_MIN_STOCK) {
      return `Stok "${w.name}" warna ${w.color} habis. Hapus dari keranjang.`;
    }
    if (left < w.qty) {
      return left > 0 ? `Stok "${w.name}" warna ${w.color} tinggal ${left}. Kurangi jumlahnya.` : `Stok "${w.name}" warna ${w.color} habis. Hapus dari keranjang.`;
    }
  }
  return null;
}
