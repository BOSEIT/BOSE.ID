import { NextResponse } from 'next/server';
import { initializeApp, getApps, cert } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { createMailTransport, mailFrom, mailReplyTo } from '@/lib/mailer';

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

  const rows = alerts.map(a => `
    <tr>
      <td style="padding:10px 12px;border-bottom:1px solid #f0f0f0;font-size:13px;font-weight:700;">${a.productName || a.productId}</td>
      <td style="padding:10px 12px;border-bottom:1px solid #f0f0f0;font-size:13px;">${a.color}</td>
      <td style="padding:10px 12px;border-bottom:1px solid #f0f0f0;font-size:13px;">${a.storeName}</td>
      <td style="padding:10px 12px;border-bottom:1px solid #f0f0f0;font-size:13px;font-weight:900;color:${a.qty <= 1 ? '#dc2626' : '#d97706'};">${a.qty} unit</td>
    </tr>
  `).join('');

  const html = `
    <div style="font-family:'Helvetica Neue',Arial,sans-serif;max-width:640px;margin:0 auto;background:#fff;border:1px solid #e5e5e5;">
      <div style="background:#131317;padding:20px 28px;">
        <p style="color:#fff;font-weight:900;font-size:14px;margin:0;text-transform:uppercase;letter-spacing:2px;">⚠️ Low Stock Alert</p>
      </div>
      <div style="padding:28px;">
        <p style="font-size:14px;color:#555;margin:0 0 20px;">${alerts.length} varian produk hampir habis (≤ ${LOW_STOCK_THRESHOLD} unit).</p>
        <table style="width:100%;border-collapse:collapse;">
          <thead>
            <tr style="background:#f4f4f5;">
              <th style="padding:10px 12px;text-align:left;font-size:10px;text-transform:uppercase;letter-spacing:1px;color:#888;">Produk</th>
              <th style="padding:10px 12px;text-align:left;font-size:10px;text-transform:uppercase;letter-spacing:1px;color:#888;">Warna</th>
              <th style="padding:10px 12px;text-align:left;font-size:10px;text-transform:uppercase;letter-spacing:1px;color:#888;">Toko</th>
              <th style="padding:10px 12px;text-align:left;font-size:10px;text-transform:uppercase;letter-spacing:1px;color:#888;">Sisa Stok</th>
            </tr>
          </thead>
          <tbody>${rows}</tbody>
        </table>
        <div style="margin-top:24px;">
          <a href="${process.env.NEXT_PUBLIC_SITE_URL || 'http://localhost:3000'}/admin/inventory" style="background:#131317;color:#fff;padding:12px 24px;text-decoration:none;font-weight:700;font-size:11px;text-transform:uppercase;letter-spacing:2px;border-radius:4px;display:inline-block;">
            Buka Inventory Dashboard
          </a>
        </div>
      </div>
    </div>
  `;

  const transporter = createMailTransport();

  await transporter.sendMail({
    from: mailFrom(`Bose Indonesia System`),
    replyTo: mailReplyTo(),
    to: adminEmail,
    subject: `⚠️ ${alerts.length} Produk Hampir Habis Stok — Bose Indonesia`,
    html,
  });

  return NextResponse.json({ success: true, alerts: alerts.length });
}
