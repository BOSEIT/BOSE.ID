import { NextResponse } from 'next/server';
import { initializeApp, getApps, cert } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { createMailTransport, mailFrom, mailReplyTo } from '@/lib/mailer';
import { emailLayout, p, dataTable, button, actions, esc } from '@/lib/email/layout';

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
const LOW_STOCK_THRESHOLD = 3;

export async function GET(request: Request) {
  const authHeader = request.headers.get('authorization');
  if (!CRON_SECRET || authHeader !== `Bearer ${CRON_SECRET}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const adminEmail = process.env.ADMIN_ALERT_EMAIL || process.env.SMTP_EMAIL;
  if (!adminEmail) return NextResponse.json({ error: 'No admin email configured' }, { status: 500 });

  const db = getFirestore();
  const productsSnap = await db.collection('products').get();
  const storesSnap = await db.collection('stores').get();

  const storeNames: Record<string, string> = {};
  storesSnap.docs.forEach(d => { storeNames[d.id] = d.data().name || d.id; });

  const alerts: { productId: string; productName?: string; storeId: string; storeName: string; color: string; qty: number }[] = [];

  for (const pDoc of productsSnap.docs) {
    const data = pDoc.data();
    const registry = data.serialNumbersRegistry || {};

    for (const storeId of Object.keys(registry)) {
      const colorMap = registry[storeId];
      for (const color of Object.keys(colorMap)) {
        const sns: any[] = colorMap[color] || [];
        const readyQty = sns.filter((sn: any) => sn.status === 'READY_FOR_SALE').length;
        if (readyQty > 0 && readyQty <= LOW_STOCK_THRESHOLD) {
          alerts.push({
            productId: pDoc.id,
            productName: data.name,
            storeId,
            storeName: storeNames[storeId] || storeId,
            color,
            qty: readyQty,
          });
        }
      }
    }
  }

  if (alerts.length === 0) return NextResponse.json({ success: true, alerts: 0 });

  const siteUrl = process.env.NEXT_PUBLIC_SITE_URL || 'http://localhost:3000';
  const html = emailLayout({
    siteUrl,
    eyebrow: 'Laporan internal',
    preheader: `${alerts.length} varian produk hampir habis.`,
    title: `${alerts.length} varian hampir habis`,
    body: [
      p(`Sisa stok sudah ${LOW_STOCK_THRESHOLD} unit atau kurang.`),
      dataTable(['Produk', 'Toko', 'Sisa'], alerts.map(a => [
        `${esc(a.productName || a.productId)}<br/><span style="color:#737373;font-size:12.5px;">${esc(a.color)}</span>`,
        esc(a.storeName),
        `<strong style="white-space:nowrap;">${a.qty} unit</strong>`,
      ])),
      actions(button('Buka inventory', `${siteUrl}/admin9726/inventory`)),
    ].join(''),
    footer: ['Email otomatis internal Bose Indonesia'],
  });

  const transporter = createMailTransport();

  await transporter.sendMail({
    from: mailFrom(`Bose Indonesia System`),
    replyTo: mailReplyTo(),
    to: adminEmail,
    subject: `${alerts.length} produk hampir habis stok - Bose Indonesia`,
    html,
  });

  return NextResponse.json({ success: true, alerts: alerts.length });
}
