import { NextResponse } from 'next/server';
import { initializeApp, getApps, cert } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { createMailTransport, mailFrom, mailReplyTo } from '@/lib/mailer';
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

function orderItemRows(items: any[] = []) {
  return items.slice(0, 5).map((item: any) => `
    <tr>
      <td style="padding:10px 0;border-bottom:1px solid #f0f0f0;">
        <p style="margin:0;font-size:13px;font-weight:700;color:#131317;">${item.name || 'Produk'}</p>
        ${item.color ? `<p style="margin:2px 0 0;font-size:11px;color:#888;">${item.color} &times; ${item.quantity || 1}</p>` : ''}
      </td>
      <td style="padding:10px 0;border-bottom:1px solid #f0f0f0;text-align:right;font-weight:700;font-size:13px;">
        Rp ${((item.price || 0) * (item.quantity || 1)).toLocaleString('id-ID')}
      </td>
    </tr>
  `).join('');
}

function emailShell(opts: { badge: string; badgeColor: string; title: string; intro: string; orderId: string; items: any[]; total: number; footerNote: string }) {
  const logoSrc = `${SITE_URL}/bose-logo.png`;
  return `
    <div style="background:#f4f4f5;padding:40px 20px;font-family:'Helvetica Neue',Arial,sans-serif;">
      <div style="max-width:560px;margin:0 auto;background:#fff;border:1px solid #e5e5e5;">
        <div style="background:#131317;padding:24px 32px;">
          <div style="display:inline-block;background-color:#ffffff;padding:8px 18px;border-radius:4px;">
            <img src="${logoSrc}" alt="Bose Indonesia" style="height:22px;display:block;" />
          </div>
        </div>
        <div style="padding:36px 32px;">
          <span style="display:inline-block;background:${opts.badgeColor};color:#fff;font-size:10px;font-weight:900;text-transform:uppercase;letter-spacing:1px;padding:4px 10px;border-radius:4px;margin-bottom:12px;">${opts.badge}</span>
          <h2 style="font-size:20px;font-weight:900;text-transform:uppercase;letter-spacing:-0.5px;margin:8px 0;">${opts.title}</h2>
          <p style="font-size:14px;color:#555;margin:0 0 24px;">${opts.intro}</p>
          <p style="font-size:11px;color:#999;font-weight:700;text-transform:uppercase;letter-spacing:1px;margin:0 0 8px;">Order #${opts.orderId}</p>
          <table style="width:100%;border-collapse:collapse;">
            ${orderItemRows(opts.items)}
          </table>
          <div style="border-top:2px solid #131317;margin:20px 0;padding-top:16px;display:flex;justify-content:space-between;">
            <span style="font-size:13px;font-weight:700;">Total</span>
            <span style="font-size:16px;font-weight:900;">Rp ${opts.total.toLocaleString('id-ID')}</span>
          </div>
          <a href="${SITE_URL}/track" style="display:block;text-align:center;background:#131317;color:#fff;padding:16px;text-decoration:none;font-weight:900;font-size:12px;text-transform:uppercase;letter-spacing:2px;margin-top:20px;">
            Cek Status Pesanan
          </a>
          <a href="${WA_SUPPORT_LINK}" style="display:block;text-align:center;background:#fff;color:#131317;border:1px solid #131317;padding:14px;text-decoration:none;font-weight:900;font-size:12px;text-transform:uppercase;letter-spacing:2px;margin-top:10px;">
            Hubungi Kami via WhatsApp
          </a>
          <p style="font-size:11px;color:#999;margin-top:20px;">${opts.footerNote}</p>
        </div>
        <div style="background:#f4f4f5;padding:16px 32px;text-align:center;border-top:1px solid #e5e5e5;">
          <p style="margin:0;font-size:10px;color:#999;">Bose Indonesia Official Store — PT Prima Audio Indonesia</p>
        </div>
      </div>
    </div>
  `;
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
              subject: `Pesanan #${order.orderId} Dibatalkan Otomatis — Belum Dibayar`,
              html: emailShell({
                badge: 'Order Expired',
                badgeColor: '#dc2626',
                title: 'Pesanan Otomatis Dibatalkan',
                intro: `Hai ${name}, pesanan kamu belum kami terima pembayarannya dalam 2x24 jam (48 jam) sejak dibuat, jadi otomatis dibatalkan sistem. Kalau masih ingin produk ini, silakan buat pesanan baru.`,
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
            subject: `⏰ 24 Jam Lagi — Pesanan #${order.orderId} Belum Dibayar`,
            html: emailShell({
              badge: 'Segera Bayar',
              badgeColor: '#d97706',
              title: 'Waktu Pembayaran Hampir Habis',
              intro: `Hai ${name}, kami belum menerima pembayaran untuk pesanan ini. Selesaikan pembayaran dalam 24 jam ke depan sebelum pesanan otomatis dibatalkan sistem.`,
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
