import { NextResponse } from 'next/server';
import { initializeApp, getApps, cert } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { createMailTransport, mailFrom, mailReplyTo } from '@/lib/mailer';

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
const ABANDON_HOURS = 2; // hours without checkout before sending reminder

export async function GET(request: Request) {
  const authHeader = request.headers.get('authorization');
  if (!CRON_SECRET || authHeader !== `Bearer ${CRON_SECRET}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const db = getFirestore();
  // File "bose-logo-white.png" yang dipakai sebelumnya nggak pernah ada di public/ — logo
  // gagal muncul di email ini (404 diam-diam). Pakai logo hitam yang sama kayak email
  // lain (URL asli yang di-hosting, bukan base64 — base64 nggak konsisten dirender di
  // beberapa email client), dibungkus kotak putih biar tetap kebaca di header hitam.
  const logoSrc = `${SITE_URL}/bose-logo.png`;
  const cutoff = new Date(Date.now() - ABANDON_HOURS * 60 * 60 * 1000).toISOString();
  const reminderCutoff = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();

  // Find user_data docs where cart is non-empty, lastCartActivity is old enough,
  // and we haven't already sent a reminder in the last 24h
  const snap = await db.collection('user_data')
    .where('lastCartActivity', '<', cutoff)
    .get();

  const transporter = createMailTransport();

  let sent = 0;
  let skipped = 0;

  for (const userDoc of snap.docs) {
    const data = userDoc.data();
    const cart: any[] = data.cart || [];
    if (cart.length === 0) { skipped++; continue; }

    // Skip if already reminded recently
    if (data.lastAbandonedCartEmail && data.lastAbandonedCartEmail > reminderCutoff) { skipped++; continue; }

    // Get user email from users collection
    const userSnap = await db.collection('users').doc(userDoc.id).get();
    const email = userSnap.data()?.email;
    if (!email) { skipped++; continue; }
    const name = userSnap.data()?.displayName || email.split('@')[0];

    const subtotal = cart.reduce((s: number, i: any) => s + (i.price || 0) * (i.quantity || 1), 0);
    const itemRows = cart.slice(0, 3).map((item: any) => `
      <tr>
        <td style="padding:10px 0;border-bottom:1px solid #f0f0f0;">
          <div style="display:flex;align-items:center;gap:12px;">
            <img src="${item.image}" width="48" height="48" style="object-fit:contain;background:#f8f8f8;padding:4px;" />
            <div>
              <p style="margin:0;font-size:13px;font-weight:700;color:#131317;">${item.name}</p>
              ${item.color ? `<p style="margin:2px 0 0;font-size:11px;color:#888;">${item.color}</p>` : ''}
            </div>
          </div>
        </td>
        <td style="padding:10px 0;border-bottom:1px solid #f0f0f0;text-align:right;font-weight:700;font-size:13px;">
          Rp ${((item.price || 0) * (item.quantity || 1)).toLocaleString('id-ID')}
        </td>
      </tr>
    `).join('');

    const html = `
      <div style="background:#f4f4f5;padding:40px 20px;font-family:'Helvetica Neue',Arial,sans-serif;">
        <div style="max-width:560px;margin:0 auto;background:#fff;border:1px solid #e5e5e5;">
          <div style="background:#131317;padding:24px 32px;">
            <div style="display:inline-block;background-color:#ffffff;padding:8px 18px;border-radius:4px;">
              <img src="${logoSrc}" alt="Bose Indonesia" style="height:22px;display:block;" />
            </div>
          </div>
          <div style="padding:36px 32px;">
            <h2 style="font-size:22px;font-weight:900;text-transform:uppercase;letter-spacing:-0.5px;margin:0 0 8px;">Kamu lupa sesuatu</h2>
            <p style="font-size:14px;color:#555;margin:0 0 28px;">Hai ${name}, item-item pilihan kamu masih menunggu di keranjang.</p>
            <table style="width:100%;border-collapse:collapse;">
              ${itemRows}
            </table>
            ${cart.length > 3 ? `<p style="font-size:12px;color:#888;margin:8px 0 0;">+${cart.length - 3} item lainnya</p>` : ''}
            <div style="border-top:2px solid #131317;margin:20px 0;padding-top:16px;display:flex;justify-content:space-between;">
              <span style="font-size:13px;font-weight:700;">Total Estimasi</span>
              <span style="font-size:16px;font-weight:900;">Rp ${subtotal.toLocaleString('id-ID')}</span>
            </div>
            <a href="${SITE_URL}/cart" style="display:block;text-align:center;background:#131317;color:#fff;padding:16px;text-decoration:none;font-weight:900;font-size:12px;text-transform:uppercase;letter-spacing:2px;margin-top:20px;">
              Lanjutkan Belanja
            </a>
          </div>
          <div style="background:#f4f4f5;padding:16px 32px;text-align:center;border-top:1px solid #e5e5e5;">
            <p style="margin:0;font-size:10px;color:#999;">Bose Indonesia Official Store — PT Prima Audio Indonesia</p>
          </div>
        </div>
      </div>
    `;

    try {
      await transporter.sendMail({
        from: mailFrom(`Bose Indonesia`),
        replyTo: mailReplyTo(),
        to: email,
        subject: `${name}, kamu lupa menyelesaikan pesananmu 🎧`,
        html,
      });
      await db.collection('user_data').doc(userDoc.id).update({
        lastAbandonedCartEmail: new Date().toISOString(),
      });
      sent++;
    } catch {
      skipped++;
    }
  }

  return NextResponse.json({ success: true, sent, skipped });
}
