import { NextResponse } from 'next/server';
import { dbAdmin, verifyAdminRequest } from '@/lib/firebaseAdmin';
import { FieldValue } from 'firebase-admin/firestore';
import { baseProductId } from '@/lib/productKey';

// Order status yang berarti pembayaran sudah pernah diproses tuntas — tidak boleh
// direkonsiliasi ulang (mencegah stok/poin/voucher kepotong dobel).
import { paidAmountMatches } from '@/lib/orderPayment';

const ALREADY_SETTLED = ['PAID', 'COMPLETED', 'SHIPPED', 'RETURNED', 'REFUNDED'];

// POST — Verifikasi status transaksi LANGSUNG ke Midtrans (bukan cuma percaya klaim
// admin), lalu kalau memang terbukti lunas, terapkan transisi PAID yang sama seperti
// webhook normal (stok, poin, voucher) + catat audit log siapa yang merekonsiliasi &
// kenapa. Dipakai untuk kasus order kecancel/expired secara keliru padahal uangnya
// beneran masuk (mis. kartu ditolak duluan lalu retry sukses via QRIS).
export async function POST(request: Request) {
  try {
    const adminUser = await verifyAdminRequest(request);
    if (!adminUser) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

    const { orderId, reason } = await request.json();
    if (!orderId || !String(reason || '').trim()) {
      return NextResponse.json({ error: 'orderId dan alasan wajib diisi' }, { status: 400 });
    }

    const snapshot = await dbAdmin.collection('orders').where('orderId', '==', orderId).limit(1).get();
    if (snapshot.empty) {
      return NextResponse.json({ error: 'Order tidak ditemukan' }, { status: 404 });
    }

    const orderDoc = snapshot.docs[0];
    const orderData = orderDoc.data();

    if (ALREADY_SETTLED.includes(orderData.status)) {
      return NextResponse.json({ error: `Order sudah berstatus ${orderData.status}, tidak perlu direkonsiliasi.` }, { status: 409 });
    }

    const serverKey = process.env.MIDTRANS_SERVER_KEY || '';
    const basicAuth = Buffer.from(`${serverKey}:`).toString('base64');
    const midtransBase = serverKey.startsWith('Mid-server-') ? 'https://api.midtrans.com' : 'https://api.sandbox.midtrans.com';

    const statusRes = await fetch(`${midtransBase}/v2/${encodeURIComponent(orderId)}/status`, {
      headers: { Authorization: `Basic ${basicAuth}`, Accept: 'application/json' },
    });
    const statusData = await statusRes.json();

    const paidTxStatuses = ['capture', 'settlement'];
    const isPaid = paidTxStatuses.includes(statusData.transaction_status) && statusData.fraud_status !== 'challenge' && statusData.fraud_status !== 'deny';

    if (!isPaid) {
      return NextResponse.json({
        error: `Midtrans belum mengkonfirmasi pembayaran untuk order ini. Status transaksi asli: "${statusData.transaction_status || statusData.status_message || 'tidak diketahui'}". Tidak diubah.`,
        midtransTransactionStatus: statusData.transaction_status || null,
      }, { status: 409 });
    }

    if (!paidAmountMatches(orderData, statusData.gross_amount)) {
      return NextResponse.json({
        error: `Nominal di Midtrans (${statusData.gross_amount}) tidak sama dengan total order (${orderData.totalAmount}). Tidak diubah, cek manual.`,
      }, { status: 409 });
    }

    const fromStatus = orderData.status;
    const isPOSOrder = orderData.type === 'OFFLINE_POS';
    const newStatus = isPOSOrder ? 'COMPLETED' : 'PAID';
    const oneYearFromNow = new Date();
    oneYearFromNow.setFullYear(oneYearFromNow.getFullYear() + 1);

    await orderDoc.ref.update({
      status: newStatus,
      paymentType: statusData.payment_type || orderData.paymentType || null,
      paidAt: statusData.settlement_time || new Date().toISOString(),
      webhookProcessed: true,
      ...(isPOSOrder && { warrantyExpiry: oneYearFromNow.toISOString() }),
    });

    // Poin loyalti — sama seperti jalur webhook normal.
    if (orderData.pointsEarned > 0 && orderData.customerEmail) {
      try {
        const userSnap = await dbAdmin.collection('users').where('email', '==', orderData.customerEmail).get();
        if (!userSnap.empty) {
          await userSnap.docs[0].ref.update({ bosePoints: FieldValue.increment(orderData.pointsEarned) });
        }
      } catch (e) {
        console.error('[Reconcile] Gagal menambah poin:', e);
      }
    }

    // Potong kuota voucher — sama seperti jalur webhook normal.
    if (orderData.promoCode) {
      try {
        const promoRef = dbAdmin.collection('promos').doc(orderData.promoCode);
        const promoSnap = await promoRef.get();
        if (promoSnap.exists) {
          const updatePayload: Record<string, any> = { usedCount: FieldValue.increment(1) };
          if (orderData.userId) updatePayload[`usageByUser.${orderData.userId}`] = FieldValue.increment(1);
          await promoRef.update(updatePayload);
        }
      } catch (e) {
        console.error('[Reconcile] Gagal memotong kuota voucher:', e);
      }
    }

    // Potong stok gudang (live mode only, skip produk unlimitedStock) — sama seperti jalur webhook normal.
    const configDoc = await dbAdmin.collection('settings').doc('global_config').get();
    const isLive = configDoc.exists ? configDoc.data()?.isLive : false;

    if (isLive && orderData.items) {
      const assignedStoreId = orderData.storeId || 'gudang-utama';
      for (const item of orderData.items) {
        const productDocId = baseProductId(item);
        const productRef = dbAdmin.collection('products').doc(productDocId);
        const variantKey = item.color || 'Standard';

        try {
          await dbAdmin.runTransaction(async (tx) => {
            const productDoc = await tx.get(productRef);
            if (!productDoc.exists) return;
            const productData = productDoc.data();
            if (productData?.unlimitedStock) return;
            const currentStock = productData?.stocks?.[assignedStoreId]?.[variantKey] ?? 0;
            if (currentStock >= item.quantity) {
              tx.update(productRef, { [`stocks.${assignedStoreId}.${variantKey}`]: FieldValue.increment(-item.quantity) });
            }
          });
        } catch (e) {
          console.error(`[Reconcile] Gagal mengurangi stok ${item.name}:`, e);
        }

        await dbAdmin.collection('stock_mutations').add({
          productId: productDocId,
          productName: item.name,
          variant: variantKey,
          fromStore: assignedStoreId,
          toStore: 'CUSTOMER_ORDER',
          qty: item.quantity,
          type: 'SALE',
          orderId: orderData.orderId,
          customerName: orderData.customerName || null,
          orderType: orderData.type || 'ONLINE',
          adminName: `RECONCILIATION (${adminUser.uid})`,
          timestamp: new Date().toISOString(),
        });
      }
    }

    // Audit log — inti dari fitur ini: siapa, kapan, kenapa, dan bukti dari Midtrans.
    const adminDoc = await dbAdmin.collection('users').doc(adminUser.uid).get();
    const adminInfo = adminDoc.exists ? adminDoc.data() : {};

    await dbAdmin.collection('order_audit_log').add({
      orderId: orderData.orderId,
      orderDocId: orderDoc.id,
      action: 'MANUAL_PAYMENT_RECONCILE',
      fromStatus,
      toStatus: newStatus,
      reason: String(reason).trim(),
      adminUid: adminUser.uid,
      adminRole: adminUser.role,
      adminName: adminInfo?.name || adminInfo?.displayName || null,
      adminEmail: adminInfo?.email || null,
      midtransTransactionId: statusData.transaction_id || null,
      midtransTransactionStatus: statusData.transaction_status,
      midtransPaymentType: statusData.payment_type || null,
      midtransGrossAmount: statusData.gross_amount || null,
      timestamp: new Date().toISOString(),
    });

    // Notifikasi ke customer — best-effort, tidak boleh menggagalkan rekonsiliasi.
    if (orderData.customerEmail) {
      try {
        const siteBase = process.env.NEXT_PUBLIC_SITE_URL || 'http://localhost:3000';
        await fetch(`${siteBase}/api/send-notification`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            type: 'PROCESSING',
            orderData: {
              orderId: orderData.orderId,
              customerEmail: orderData.customerEmail,
              customerName: orderData.customerName,
              items: orderData.items,
              totalAmount: orderData.totalAmount,
            },
          }),
        });
      } catch (e) {
        console.error('[Reconcile] Gagal kirim notifikasi email:', e);
      }
    }

    return NextResponse.json({
      message: 'Pembayaran berhasil direkonsiliasi',
      newStatus,
      midtransTransactionStatus: statusData.transaction_status,
    }, { status: 200 });
  } catch (error: any) {
    console.error('[Reconcile Payment] Error:', error);
    return NextResponse.json({ error: error.message || 'Gagal memproses rekonsiliasi' }, { status: 500 });
  }
}

// GET — Ambil riwayat rekonsiliasi manual untuk satu order (ditampilkan di panel admin).
export async function GET(request: Request) {
  try {
    const adminUser = await verifyAdminRequest(request);
    if (!adminUser) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

    const { searchParams } = new URL(request.url);
    const orderId = searchParams.get('orderId');
    if (!orderId) return NextResponse.json({ error: 'orderId wajib diisi' }, { status: 400 });

    const snap = await dbAdmin.collection('order_audit_log')
      .where('orderId', '==', orderId)
      .orderBy('timestamp', 'desc')
      .limit(20)
      .get();

    return NextResponse.json({ logs: snap.docs.map(d => ({ id: d.id, ...d.data() })) });
  } catch (error: any) {
    console.error('[Reconcile Payment - GET] Error:', error);
    return NextResponse.json({ error: error.message || 'Gagal memuat riwayat' }, { status: 500 });
  }
}
