import { dbAdmin } from '@/lib/firebaseAdmin';
import { baseProductId } from '@/lib/productKey';
import { defaultWarehouse } from '@/lib/accurateMatch';

/**
 * Penjualan web & POS → Faktur Penjualan Accurate SIM (lewat aplikasi Penawaran,
 * format sama dengan faktur toko manual). Order web dikirim saat SHIPPED/COMPLETED
 * (nomor seri sudah di-scan), POS saat COMPLETED. Order yang dibayar sebelum
 * GO_LIVE tidak dikirim — dulu sudah diinput manual oleh toko.
 */
export const SALES_GO_LIVE = Date.parse('2026-10-20T03:40:00Z');
const BASE = process.env.PENAWARAN_URL || 'https://penawaran-app-alpha.vercel.app';
const POINT_VALUE = 100; // 1 poin = Rp100 (lihat api/checkout)

type OrderItem = { id: string; productId?: string; color?: string; quantity: number; price: number; serialNumbers?: string[]; name?: string };
type Order = {
  orderId: string;
  type?: string;
  status: string;
  storeId?: string | null;
  paidAt?: string | { toDate: () => Date } | null;
  customerName?: string;
  customerPhone?: string;
  address?: { phone?: string; street?: string; city?: string; name?: string } | null;
  items?: OrderItem[];
  discount?: number;
  pointsUsed?: number;
  accurateInvoice?: { number: string } | null;
  accurateInvoiceLock?: number;
};

const paidTime = (o: Order) => {
  const v = o.paidAt;
  if (!v) return NaN;
  if (typeof v === 'object' && 'toDate' in v) return v.toDate().getTime();
  return Date.parse(String(v).includes('T') ? String(v) : String(v).replace(' ', 'T') + '+07:00');
};

export function eligibleForInvoice(o: Order) {
  const done = o.type === 'OFFLINE_POS' ? o.status === 'COMPLETED' : o.status === 'SHIPPED' || o.status === 'COMPLETED';
  return done && !o.accurateInvoice?.number && paidTime(o) >= SALES_GO_LIVE;
}

async function enabled() {
  const snap = await dbAdmin.collection('settings').doc('global_config').get();
  return Boolean(snap.data()?.accurateEnabled);
}

/** Kirim satu order (ID dokumen Firestore). Aman dipanggil berulang: tidak pernah membuat faktur dobel. */
export async function postOrderToAccurate(docId: string): Promise<{ ok: boolean; skipped?: string; number?: string; error?: string }> {
  if (!(await enabled())) return { ok: true, skipped: 'Accurate nonaktif' };
  const ref = dbAdmin.collection('orders').doc(docId);

  // Kunci 2 menit supaya dua pemicu yang bersamaan tidak sama-sama mengirim.
  const order = await dbAdmin.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const o = snap.data() as Order | undefined;
    if (!o || !eligibleForInvoice(o) || (o.accurateInvoiceLock ?? 0) > Date.now()) return null;
    tx.update(ref, { accurateInvoiceLock: Date.now() + 120_000 });
    return o;
  });
  if (!order) return { ok: true, skipped: 'Tidak perlu dikirim' };

  try {
    const items = order.items ?? [];
    const goods = items.reduce((s, i) => s + i.price * i.quantity, 0);
    const cut = (Number(order.discount) || 0) + (Number(order.pointsUsed) || 0) * POINT_VALUE;
    const factor = goods > 0 ? Math.max(0, goods - cut) / goods : 1;

    const lines = [];
    for (const it of items) {
      const productId = baseProductId(it);
      const color = it.color || 'Standard';
      const p = await dbAdmin.collection('products').doc(productId).get();
      const code = p.data()?.accurateCodes?.[color];
      if (!code || code === '-') throw new Error(`${it.name ?? productId} (${color}) belum punya kode barang Accurate — pasangkan di dashboard, lalu kirim ulang.`);
      lines.push({ code, qty: it.quantity, price: Math.round(it.price * factor * 100) / 100, serials: (it.serialNumbers ?? []).filter(Boolean) });
    }

    const storeId = order.storeId || 'gudang-utama';
    const store = storeId === 'gudang-utama' ? null : await dbAdmin.collection('stores').doc(storeId).get();
    const warehouse = store?.data()?.accurateWarehouse || defaultWarehouse(storeId, store?.data()?.code) || 'Utama';
    const storeName = store?.data()?.name || 'Gudang Utama';

    const res = await fetch(`${BASE}/api/bose/sale`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${process.env.BOSE_LINK_SECRET}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ref: order.orderId,
        kind: order.type === 'OFFLINE_POS' ? 'POS' : 'WEB',
        date: new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 10),
        // Batas awal pencarian faktur manual kalau toko sudah lebih dulu menginput.
        paidDate: Number.isFinite(paidTime(order)) ? new Date(paidTime(order) + 7 * 3600_000).toISOString().slice(0, 10) : null,
        warehouse,
        storeName,
        customer: {
          name: order.customerName || order.address?.name || 'Pelanggan Web',
          phone: order.customerPhone || order.address?.phone || null,
          address: [order.address?.street, order.address?.city].filter(Boolean).join(', ') || null,
        },
        items: lines,
      }),
      cache: 'no-store',
    });
    const data = await res.json().catch(() => ({ ok: false, error: `HTTP ${res.status}` }));
    if (!data.ok) throw new Error(data.error || 'Gagal membuat faktur di Accurate.');

    await ref.update({
      accurateInvoice: { number: data.number, existing: Boolean(data.existing), at: new Date().toISOString() },
      accurateInvoiceError: null,
      accurateInvoiceLock: 0,
    });
    return { ok: true, number: data.number };
  } catch (e) {
    const error = e instanceof Error ? e.message : String(e);
    await ref.update({ accurateInvoiceError: error, accurateInvoiceErrorAt: new Date().toISOString(), accurateInvoiceLock: 0 });
    return { ok: false, error };
  }
}

/** Penyapu: order selesai yang belum punya faktur (pemicu terlewat / gagal sebelumnya). */
export async function postPendingOrders(limit = 5) {
  if (!(await enabled())) return [];
  const snap = await dbAdmin.collection('orders').where('status', 'in', ['SHIPPED', 'COMPLETED']).get();
  // Yang pembelinya beda dengan faktur manual perlu dicek orang — tidak diulang otomatis (tombol kirim ulang tetap bisa).
  const todo = snap.docs
    .filter((d) => eligibleForInvoice(d.data() as Order) && !String(d.data().accurateInvoiceError ?? '').includes('pembeli berbeda'))
    .slice(0, limit);
  const out = [];
  for (const d of todo) out.push({ orderId: d.data().orderId, ...(await postOrderToAccurate(d.id)) });
  return out;
}

/** Cari dokumen order dari nomor order (BOSE-…) atau ID dokumen. */
export async function orderDocId(orderId: string) {
  const direct = await dbAdmin.collection('orders').doc(orderId).get();
  if (direct.exists) return direct.id;
  const q = await dbAdmin.collection('orders').where('orderId', '==', orderId).limit(1).get();
  return q.docs[0]?.id ?? null;
}
