import { NextResponse } from 'next/server';
import { dbAdmin, verifyAdminRequest } from '@/lib/firebaseAdmin';
import { accurateStock } from '@/lib/accurateLink';
import { orderDocId, postOrderToAccurate } from '@/lib/accurateSales';

/**
 * Accurate Online: penjualan web/POS → Faktur Penjualan Accurate SIM (lewat aplikasi Penawaran).
 * Dipanggil webhook Midtrans (ORDER_PAID, POS langsung selesai) & halaman Orders (SHIPPED/COMPLETED).
 * Isi body hanya dipakai untuk nomor order — data faktur selalu dibaca ulang dari Firestore.
 */

// Panggilan server-ke-server (webhook Midtrans) memakai CRON_SECRET; panggilan dari UI memakai token staf.
async function isAuthorized(request: Request): Promise<boolean> {
  const secret = process.env.CRON_SECRET;
  if (secret && request.headers.get('authorization') === `Bearer ${secret}`) return true;
  return !!(await verifyAdminRequest(request));
}

async function isAccurateEnabled(): Promise<boolean> {
  try {
    const configSnap = await dbAdmin.collection('settings').doc('global_config').get();
    return configSnap.exists ? (configSnap.data()?.accurateEnabled ?? false) : false;
  } catch {
    return false;
  }
}

export async function POST(request: Request) {
  if (!(await isAuthorized(request))) return NextResponse.json({ success: false, error: 'Akses ditolak.' }, { status: 401 });
  try {
    const body = await request.json().catch(() => ({}));
    const orderId = typeof body?.orderId === 'string' ? body.orderId : '';
    if (!orderId) return NextResponse.json({ success: false, error: 'orderId kosong.' }, { status: 400 });
    const id = await orderDocId(orderId);
    if (!id) return NextResponse.json({ success: false, error: 'Order tidak ditemukan.' }, { status: 404 });
    const res = await postOrderToAccurate(id);
    return NextResponse.json({ success: res.ok, ...res }, { status: res.ok ? 200 : 502 });
  } catch (error) {
    return NextResponse.json({ success: false, error: error instanceof Error ? error.message : String(error) }, { status: 500 });
  }
}

// GET — connection test (called from admin dashboard toggle): baca stok satu barang lewat aplikasi Penawaran.
export async function GET(request: Request) {
  if (!(await isAuthorized(request))) return NextResponse.json({ connected: false, reason: 'Akses ditolak.' }, { status: 401 });
  try {
    const enabled = await isAccurateEnabled();
    if (!enabled) {
      return NextResponse.json({ connected: false, reason: 'Integration disabled.' });
    }
    const stock = await accurateStock(['896637-0010']);
    const total = Object.values(stock['896637-0010'] ?? {}).reduce((s, n) => s + n, 0);
    return NextResponse.json({ connected: true, mode: 'live', message: `Terhubung ke Accurate SIM (cek stok QC Ultra Earbuds 2nd Gen Black: ${total} unit).` });
  } catch (error) {
    return NextResponse.json({ connected: false, error: error instanceof Error ? error.message : String(error) }, { status: 500 });
  }
}
