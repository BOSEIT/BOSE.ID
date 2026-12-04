import { NextResponse } from 'next/server';
import { initializeApp, getApps, cert } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { createMailTransport, mailFrom, mailReplyTo } from '@/lib/mailer';
import { emailLayout, p, fine, details, heading, itemList, totals, button, actions, esc, rupiah } from '@/lib/email/layout';
import crypto from 'crypto';
import { baseProductId } from '@/lib/productKey';

// Init Firebase Admin
if (!getApps().length) {
  initializeApp({
    credential: cert({
      projectId: process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID,
      clientEmail: process.env.FIREBASE_CLIENT_EMAIL,
      privateKey: process.env.FIREBASE_PRIVATE_KEY?.replace(/\\n/g, '\n'),
    }),
  });
}

const CRON_SECRET = process.env.CRON_SECRET; // wajib di-set; tanpa default supaya tidak bisa ditebak
const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL || 'https://bose-indonesia.vercel.app';
const WA_SUPPORT_LINK = 'https://wa.me/628118009910';

// Order yang PENDING (belum dibayar) dan udah kelewat 2x24 jam (48 jam) otomatis
// "expired" — dikirim reminder dulu di jam ke-24 biar customer masih
// sempat bayar, baru di jam ke-48 dianggap hangus. Statusnya jadi EXPIRED
// (bukan CANCELLED) karena itu status yang emang udah dipakai di sistem ini
// buat "kelewat batas waktu bayar" — beda dari CANCELLED yang khusus buat
// pembatalan manual oleh admin/customer.
const REMINDER_1_HOURS = 24;
const EXPIRE_HOURS = 48;

const getTransporter = () => createMailTransport();

const bccList = () => (process.env.ORDER_NOTIFY_BCC || process.env.SMTP_EMAIL || '')
  .split(',').map(e => e.trim()).filter(Boolean).join(', ');

function emailShell(opts: { title: string; intro: string; orderId: string; items: any[]; total: number; footerNote: string }) {
  return emailLayout({
    siteUrl: SITE_URL,
    preheader: `${opts.title}, order ${opts.orderId}`,
    title: opts.title,
    body: [
      p(opts.intro),
      details([{ label: 'Nomor pesanan', value: esc(opts.orderId) }]),
      heading('Rincian pesanan'),
      itemList(opts.items.slice(0, 5).map((item: any) => ({
        name: esc(item.name || 'Produk'),
        qty: item.quantity || 1,
        meta: [item.color && esc(item.color)],
        amount: rupiah((item.price || 0) * (item.quantity || 1)),
      }))),
      totals([{ label: 'Total', value: rupiah(opts.total), grand: true }]),
      actions(
        button('Cek status pesanan', `${SITE_URL}/track`),
        button('Hubungi kami via WhatsApp', WA_SUPPORT_LINK, 'secondary'),
      ),
      fine(opts.footerNote),
    ].join(''),
    footer: ['Bose Indonesia Official Store', 'PT Prima Audio Indonesia'],
  });
}

// Expire order langsung di Firestore & lepas serial number / refund point jika ada
async function expireOrderDirectly(db: FirebaseFirestore.Firestore, orderDoc: FirebaseFirestore.DocumentSnapshot): Promise<boolean> {
  try {
    const orderData = orderDoc.data() || {};
    if (orderData.status !== 'PENDING') return false;

    await orderDoc.ref.update({
      status: 'EXPIRED',
      cancelReason: 'Batas waktu pembayaran 2 hari (48 jam) berakhir',
      expiredAt: new Date().toISOString(),
      autoExpired: true,
      webhookProcessed: true,
    });

    // Refund loyalty points jika pernah dipakai
    if (orderData.pointsUsed && orderData.pointsUsed > 0 && orderData.customerEmail) {
      try {
        const userSnap = await db.collection('users').where('email', '==', orderData.customerEmail).get();
        if (!userSnap.empty) {
          const { FieldValue } = await import('firebase-admin/firestore');
          await userSnap.docs[0].ref.update({
            bosePoints: FieldValue.increment(orderData.pointsUsed)
          });
        }
      } catch (e) {
        console.error('Gagal refund poin pada auto-expire:', e);
      }
    }

    // Lepas reservasi serial number jika ada
    const configDoc = await db.collection('settings').doc('global_config').get();
    const isLive = configDoc.exists ? configDoc.data()?.isLive : false;
    if (isLive && orderData.items) {
      const assignedStoreId = orderData.storeId || 'gudang-utama';
      for (const item of orderData.items) {
        const sns: string[] = (item.serialNumbers?.filter(Boolean) || []).length > 0
          ? item.serialNumbers.filter(Boolean)
          : (item.serialNumber ? [item.serialNumber] : []);
        if (sns.length === 0) continue;
        const productDocId = baseProductId(item);
        const variantKey = item.color || 'Standard';
        const productRef = db.collection('products').doc(productDocId);
        const productDoc = await productRef.get();
        if (productDoc.exists) {
          const snSet = new Set(sns.map((s: string) => s.trim()));
          const registry: any[] = productDoc.data()?.serialNumbersRegistry?.[assignedStoreId]?.[variantKey] || [];
          const updatedRegistry = registry.map((snObj: any) => {
            if (snSet.has(snObj.sn?.trim()) && snObj.status === 'RESERVED') {
              const { reservedAt, pendingOrderId, ...rest } = snObj;
              return { ...rest, status: 'READY_FOR_SALE' };
            }
            return snObj;
          });
          await productRef.update({ [`serialNumbersRegistry.${assignedStoreId}.${variantKey}`]: updatedRegistry });
        }
      }
    }

    return true;
  } catch (err) {
    console.error('Gagal expire order:', err);
    return false;
  }
}

export async function GET(request: Request) {
  const authHeader = request.headers.get('authorization');
  if (!CRON_SECRET || authHeader !== `Bearer ${CRON_SECRET}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const db = getFirestore();
  const transporter = getTransporter();

  // Cuma ambil order PENDING yang udah minimal 24 jam — order yang lebih
  // baru dari itu belum perlu disentuh sama sekali.
  const reminder1Cutoff = new Date(Date.now() - REMINDER_1_HOURS * 60 * 60 * 1000).toISOString();
  const snap = await db.collection('orders')
    .where('status', '==', 'PENDING')
    .where('createdAt', '<', reminder1Cutoff)
    .get();

  let expired = 0;
  let reminded1 = 0;
  let skipped = 0;

  for (const orderDoc of snap.docs) {
    const order = orderDoc.data();
    const createdMs = order.createdAt ? new Date(order.createdAt).getTime() : null;
    if (!createdMs) { skipped++; continue; }
    const ageHours = (Date.now() - createdMs) / 3_600_000;
    const email = order.customerEmail;
    const name = order.customerName || order.address?.firstName || 'Customer';
    const items = order.items || [];
    const total = order.totalAmount || 0;

    try {
      if (ageHours >= EXPIRE_HOURS) {
        const ok = await expireOrderDirectly(db, orderDoc);
        if (!ok) { skipped++; continue; }
        expired++;

        if (email) {
          try {
            await transporter.sendMail({
              from: mailFrom(`Bose Indonesia Official`),
              replyTo: mailReplyTo(),
              to: email,
              bcc: bccList(),
              subject: `Pesanan #${order.orderId} dibatalkan otomatis karena belum dibayar`,
              html: emailShell({
                title: 'Pesanan otomatis dibatalkan',
                intro: `Halo ${esc(name)}, pesanan Anda belum kami terima pembayarannya dalam 2x24 jam (48 jam) sejak dibuat, jadi otomatis dibatalkan sistem. Jika masih menginginkan produk ini, silakan buat pesanan baru.`,
                orderId: order.orderId,
                items,
                total,
                footerNote: 'Sudah terlanjur transfer? Segera hubungi kami via WhatsApp di atas dengan bukti pembayaran.',
              }),
            });
          } catch (mailErr) {
            console.error('[cancel-unpaid-orders] Gagal kirim email expired (non-blocking):', mailErr);
          }
        }
      } else if (ageHours >= REMINDER_1_HOURS && !order.reminder1SentAt) {
        if (email) {
          await transporter.sendMail({
            from: mailFrom(`Bose Indonesia Official`),
            replyTo: mailReplyTo(),
            to: email,
            subject: `24 jam lagi: pesanan #${order.orderId} belum dibayar`,
            html: emailShell({
              title: 'Waktu pembayaran hampir habis',
              intro: `Halo ${esc(name)}, kami belum menerima pembayaran untuk pesanan ini. Selesaikan pembayaran dalam 24 jam ke depan sebelum pesanan otomatis dibatalkan sistem.`,
              orderId: order.orderId,
              items,
              total,
              footerNote: 'Sudah bayar tapi status belum berubah? Hubungi kami via WhatsApp dengan bukti transfer.',
            }),
          });
          reminded1++;
        }
        await orderDoc.ref.update({ reminder1SentAt: new Date().toISOString() });
      } else {
        skipped++;
      }
    } catch (err) {
      console.error(`[cancel-unpaid-orders] Gagal proses order ${order.orderId}:`, err);
      skipped++;
    }
  }

  return NextResponse.json({ success: true, expired, reminded1, skipped, total: snap.size });
}
