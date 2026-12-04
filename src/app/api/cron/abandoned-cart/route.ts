import { NextResponse } from 'next/server';
import { initializeApp, getApps, cert } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { createMailTransport, mailFrom, mailReplyTo } from '@/lib/mailer';
import { emailLayout, p, itemList, totals, button, actions, esc, rupiah } from '@/lib/email/layout';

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
    const html = emailLayout({
      siteUrl: SITE_URL,
      preheader: 'Produk pilihan Anda masih tersimpan di keranjang.',
      title: 'Keranjang Anda masih menunggu',
      body: [
        p(`Halo ${esc(name)}, produk pilihan Anda masih tersimpan di keranjang.`),
        itemList(cart.slice(0, 3).map((item: any) => ({
          name: esc(item.name),
          meta: [item.color && esc(item.color)],
          image: item.image,
          amount: rupiah((item.price || 0) * (item.quantity || 1)),
        }))),
        cart.length > 3 ? p(`+${cart.length - 3} item lainnya`) : '',
        totals([{ label: 'Total estimasi', value: rupiah(subtotal), grand: true }]),
        actions(button('Lanjutkan belanja', `${SITE_URL}/cart`)),
      ].join(''),
      footer: ['Bose Indonesia Official Store', 'PT Prima Audio Indonesia'],
    });

    try {
      await transporter.sendMail({
        from: mailFrom(`Bose Indonesia`),
        replyTo: mailReplyTo(),
        to: email,
        subject: `${name}, keranjang Anda masih tersimpan`,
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
