import { FieldPath, FieldValue } from 'firebase-admin/firestore';
import { dbAdmin } from '@/lib/firebaseAdmin';
import { publishedSanityClient } from '@/lib/sanityServer';
import { accurateItems, accurateStock } from '@/lib/accurateLink';
import { defaultWarehouse, matchAccurateItem, suggestAccurateItems, type SuggestedItem } from '@/lib/accurateMatch';
import { mailUnmatchedVariants } from '@/lib/accurateUnmatchedMail';
import { eligibleForInvoice } from '@/lib/accurateSales';
import { baseProductId } from '@/lib/productKey';

/**
 * Stok web = stok gudang Accurate SIM. Tiap varian (produk Sanity + warna) punya
 * kode barang Accurate di products/{id}.accurateCodes; tiap toko punya gudang di
 * stores/{id}.accurateWarehouse. Varian baru dicocokkan otomatis lewat nama; yang
 * tidak pasti masuk daftar "perlu dipasangkan" di dashboard admin.
 */

export const STALE_MINUTES = 20;
const STATE_DOC = dbAdmin.collection('settings').doc('accurate_stock');

/** guess = tidak ada yang cocok persis; candidates berisi tebakan, admin wajib cek. */
export type Unmatched = { productId: string; productName: string; color: string; candidates: SuggestedItem[]; guess?: boolean };
export type SyncResult = {
  variants: number;
  linked: number;
  autoLinked: string[];
  unmatched: Unmatched[];
  missingInAccurate: string[];
  stores: number;
  updatedAt: string;
};

type SanityProduct = { _id: string; name: string; variants?: { colorName?: string }[] };

export async function runStockSync(): Promise<SyncResult> {
  const [products, productSnap, storeSnap, prevState] = await Promise.all([
    publishedSanityClient.fetch<SanityProduct[]>(`*[_type == "product"]{ _id, name, "variants": variants[]{ colorName } }`),
    dbAdmin.collection('products').get(),
    dbAdmin.collection('stores').get(),
    STATE_DOC.get(),
  ]);
  const fsProducts = new Map(productSnap.docs.map((d) => [d.id, d.data()]));

  // Gudang per toko: pakai yang sudah diatur, kalau belum tebak dari kode toko lalu simpan.
  const warehouses = new Map<string, string>();
  const storeWrites: Promise<unknown>[] = [];
  for (const s of storeSnap.docs) {
    const data = s.data();
    const wh = data.accurateWarehouse || defaultWarehouse(s.id, data.code);
    if (!wh) continue;
    warehouses.set(s.id, wh);
    if (!data.accurateWarehouse) storeWrites.push(s.ref.set({ accurateWarehouse: wh }, { merge: true }));
  }
  // Pesanan online tanpa toko memotong stok "gudang-utama" (lihat webhook Midtrans).
  if (!warehouses.has('gudang-utama')) warehouses.set('gudang-utama', 'Utama');
  await Promise.all(storeWrites);

  // Kode Accurate per varian; cocokkan otomatis yang belum punya.
  const codes = new Map<string, Record<string, string>>();
  const pending: { p: SanityProduct; color: string }[] = [];
  let variants = 0;
  for (const p of products) {
    const saved: Record<string, string> = { ...(fsProducts.get(p._id)?.accurateCodes ?? {}) };
    codes.set(p._id, saved);
    for (const v of p.variants ?? []) {
      const color = v.colorName || 'Standard';
      variants++;
      if (!saved[color]) pending.push({ p, color });
    }
  }

  const autoLinked: string[] = [];
  const unmatched: Unmatched[] = [];
  if (pending.length) {
    const items = await accurateItems();
    // Dua putaran: putaran kedua memakai kode warna lain yang baru terpasang di putaran pertama.
    let left = pending;
    for (let round = 0; round < 2 && left.length; round++) {
      const next: typeof pending = [];
      for (const item of left) {
        const { p, color } = item;
        const map = codes.get(p._id)!;
        const hit = matchAccurateItem(p.name, color, items, {
          siblingCodes: Object.entries(map).filter(([c]) => c !== color).map(([, code]) => code),
          singleVariant: (p.variants ?? []).length <= 1,
        });
        if (hit.length === 1) {
          map[color] = hit[0].no;
          autoLinked.push(`${p.name} / ${color} → ${hit[0].no}`);
        } else if (round === 1) {
          const siblingCodes = Object.entries(map).filter(([c]) => c !== color).map(([, code]) => code);
          unmatched.push(
            hit.length
              ? { productId: p._id, productName: p.name, color, candidates: hit.slice(0, 8) }
              : { productId: p._id, productName: p.name, color, candidates: suggestAccurateItems(p.name, color, items, { siblingCodes }), guess: true }
          );
        } else {
          next.push(item);
        }
      }
      left = next;
    }
  }

  const allCodes = [...new Set([...codes.values()].flatMap((c) => Object.values(c)).filter((c) => c !== '-'))];
  const stock = allCodes.length ? await accurateStock(allCodes) : {};
  const missingInAccurate = allCodes.filter((c) => stock[c] === null);

  // Barang yang sudah dibayar tapi belum jadi faktur di Accurate (belum dikirim / faktur
  // belum terbuat): stok Accurate masih menghitungnya, jadi dikurangi supaya stok web
  // tidak "naik lagi" setelah pembeli bayar.
  const reserved = new Map<string, number>(); // `${produk}|${toko}|${warna}` → qty
  const orderSnap = await dbAdmin.collection('orders').where('status', 'in', ['PAID', 'PROCESSING', 'SHIPPED', 'COMPLETED']).get();
  for (const d of orderSnap.docs) {
    const o = d.data();
    const open = o.status === 'PAID' || o.status === 'PROCESSING' || eligibleForInvoice(o as Parameters<typeof eligibleForInvoice>[0]);
    if (!open) continue;
    for (const it of o.items ?? []) {
      const key = `${baseProductId(it)}|${o.storeId || 'gudang-utama'}|${it.color || 'Standard'}`;
      reserved.set(key, (reserved.get(key) ?? 0) + (Number(it.quantity) || 0));
    }
  }

  let linked = 0;
  const writes: Promise<unknown>[] = [];
  for (const p of products) {
    const map = codes.get(p._id)!;
    const stocks: Record<string, Record<string, number>> = {};
    for (const [color, code] of Object.entries(map)) {
      const per = code === '-' ? null : stock[code];
      if (!per) continue;
      linked++;
      for (const [storeId, wh] of warehouses) {
        const held = reserved.get(`${p._id}|${storeId}|${color}`) ?? 0;
        (stocks[storeId] ??= {})[color] = Math.max(0, Math.floor(per[wh] ?? 0) - held);
      }
    }
    if (!Object.keys(map).length) continue;
    writes.push(
      dbAdmin.collection('products').doc(p._id).set(
        {
          accurateCodes: map,
          ...(Object.keys(stocks).length ? { stocks, unlimitedStock: false, stockSyncedAt: new Date().toISOString() } : {}),
        },
        { merge: true }
      )
    );
  }
  // Sisa bug lama: field bernama literal "stocks.toko.warna" (bukan map) dari set() dengan
  // kunci bertitik. Tidak dibaca siapa pun, tapi bikin bingung di Firestore — dibuang.
  for (const d of productSnap.docs) {
    const junk = Object.keys(d.data()).filter((k) => k.startsWith('stocks.'));
    if (!junk.length) continue;
    const [first, ...rest] = junk;
    writes.push(d.ref.update(new FieldPath(first), FieldValue.delete(), ...rest.flatMap((k) => [new FieldPath(k), FieldValue.delete()])));
  }
  await Promise.all(writes);

  const result: SyncResult = {
    variants,
    linked,
    autoLinked,
    unmatched,
    missingInAccurate,
    stores: warehouses.size,
    updatedAt: new Date().toISOString(),
  };
  await STATE_DOC.set({ ...result, lastError: null, running: false }, { merge: true });

  // Kabari admin sekali untuk varian yang BARU masuk daftar "perlu dipasangkan" (yang lama tidak diulang).
  const keyOf = (u: Pick<Unmatched, 'productId' | 'color'>) => `${u.productId}|${u.color}`;
  const before = new Set(((prevState.data()?.unmatched ?? []) as Unmatched[]).map(keyOf));
  const fresh = unmatched.filter((u) => !before.has(keyOf(u)));
  if (fresh.length) await mailUnmatchedVariants(fresh).catch((e) => console.error('[accurate] email varian belum terhubung gagal', e));
  return result;
}

/** Jalankan kalau sinkron terakhir sudah lewat maxAgeMinutes (dipicu pengunjung, checkout, kasir POS). */
export async function runStockSyncIfStale(maxAgeMinutes = STALE_MINUTES): Promise<{ ran: boolean; result?: SyncResult }> {
  // Paling cepat tiap 2 menit, supaya halaman yang sering dibuka tidak membanjiri Accurate.
  const maxAge = Math.max(2, Math.min(STALE_MINUTES, maxAgeMinutes));
  const now = Date.now();
  const claimed = await dbAdmin.runTransaction(async (tx) => {
    const snap = await tx.get(STATE_DOC);
    const d = snap.data() ?? {};
    const last = d.updatedAt ? Date.parse(d.updatedAt) : 0;
    const lockedUntil = d.lockedUntil ? Date.parse(d.lockedUntil) : 0;
    if (now - last < maxAge * 60_000 || lockedUntil > now) return false;
    tx.set(STATE_DOC, { running: true, lockedUntil: new Date(now + 2 * 60_000).toISOString() }, { merge: true });
    return true;
  });
  if (!claimed) return { ran: false };
  return { ran: true, result: await runStockSyncSafe() };
}

export async function runStockSyncSafe(): Promise<SyncResult> {
  try {
    return await runStockSync();
  } catch (e) {
    await STATE_DOC.set({ lastError: e instanceof Error ? e.message : String(e), lastErrorAt: new Date().toISOString(), running: false }, { merge: true });
    throw e;
  }
}

/** Admin memasangkan varian ke kode Accurate secara manual. */
export async function setVariantCode(productId: string, color: string, code: string | null) {
  if (code && !/^[\w./ -]{1,40}$/.test(code)) throw new Error('Kode barang tidak valid.');
  const ref = dbAdmin.collection('products').doc(productId);
  const snap = await ref.get();
  const codes: Record<string, string> = { ...(snap.data()?.accurateCodes ?? {}) };
  // "-" = sengaja tidak dipasangkan (mis. warna yang tidak dijual lewat Accurate); tidak dicocokkan ulang.
  codes[color] = code || '-';
  // update() mengganti map utuh (set merge tidak bisa menghapus kunci lama).
  if (snap.exists) await ref.update({ accurateCodes: codes });
  else await ref.set({ accurateCodes: codes });
}
