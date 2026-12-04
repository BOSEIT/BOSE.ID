import { NextResponse } from 'next/server';
import { initializeApp, getApps, cert } from 'firebase-admin/app';
import { getFirestore, FieldValue } from 'firebase-admin/firestore';
import { createMailTransport, mailConfigured, mailFrom, mailReplyTo } from '@/lib/mailer';
import { emailLayout, heading, dataTable, esc } from '@/lib/email/layout';
import { getPlaceDetails } from '@/lib/googlePlaces';
import { computeMonthlyGrowth, RATING_TARGET, MONTHLY_REVIEW_GROWTH_TARGET } from '@/lib/storeReviewUtils';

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
const MAX_HISTORY_POINTS = 90;
const RATING_DROP_ALERT_THRESHOLD = 0.2; // alert kalau rating turun >= 0.2 poin dari refresh sebelumnya

export async function GET(request: Request) {
  const authHeader = request.headers.get('authorization');
  if (!CRON_SECRET || authHeader !== `Bearer ${CRON_SECRET}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  if (!process.env.GOOGLE_PLACES_API_KEY) {
    return NextResponse.json({ skipped: true, reason: 'GOOGLE_PLACES_API_KEY belum di-set' });
  }

  const db = getFirestore();
  const storesSnap = await db.collection('stores').where('reviewPlaceId', '!=', null).get();

  const results: { storeId: string; ok: boolean; rating?: number | null; error?: string }[] = [];
  const ratingDrops: { storeName: string; from: number; to: number }[] = [];
  const belowRatingTarget: { storeName: string; rating: number }[] = [];
  const belowGrowthTarget: { storeName: string; growth: number }[] = [];

  for (const storeDoc of storesSnap.docs) {
    const store = storeDoc.data();
    try {
      const { rating, userRatingCount, reviews } = await getPlaceDetails(store.reviewPlaceId);
      const prevRating = store.reviewRating;

      if (typeof prevRating === 'number' && typeof rating === 'number' && prevRating - rating >= RATING_DROP_ALERT_THRESHOLD) {
        ratingDrops.push({ storeName: store.name || storeDoc.id, from: prevRating, to: rating });
      }
      if (typeof rating === 'number' && rating < RATING_TARGET) {
        belowRatingTarget.push({ storeName: store.name || storeDoc.id, rating });
      }

      const historyPoint = { date: new Date().toISOString(), rating, reviewCount: userRatingCount };
      const existingHistory: any[] = store.reviewHistory || [];
      const trimmedHistory = [...existingHistory, historyPoint].slice(-MAX_HISTORY_POINTS);

      const growth = computeMonthlyGrowth(existingHistory, userRatingCount);
      if (typeof growth === 'number' && growth < MONTHLY_REVIEW_GROWTH_TARGET) {
        belowGrowthTarget.push({ storeName: store.name || storeDoc.id, growth });
      }

      await storeDoc.ref.update({
        reviewRating: rating,
        reviewCount: userRatingCount,
        reviewSamples: reviews,
        reviewLastUpdated: new Date().toISOString(),
        reviewHistory: trimmedHistory,
      });
      results.push({ storeId: storeDoc.id, ok: true, rating });
    } catch (err: any) {
      results.push({ storeId: storeDoc.id, ok: false, error: err.message });
    }
  }

  const adminEmail = process.env.ADMIN_ALERT_EMAIL || process.env.SMTP_EMAIL;
  const hasAlerts = ratingDrops.length > 0 || belowRatingTarget.length > 0 || belowGrowthTarget.length > 0;

  if (hasAlerts && adminEmail && mailConfigured()) {
    try {
      const transporter = createMailTransport();

      const section = (title: string, head: string, rows: string[][]) => rows.length ? heading(title) + dataTable(['Cabang', head], rows) : '';
      const html = emailLayout({
        siteUrl: process.env.NEXT_PUBLIC_SITE_URL || 'https://bose.id',
        eyebrow: 'Laporan internal',
        preheader: 'Ada cabang di bawah target ulasan.',
        title: 'Laporan harian ulasan toko',
        body: [
          section('Rating turun signifikan', 'Rating', ratingDrops.map(d => [esc(d.storeName), `${d.from.toFixed(1)} → ${d.to.toFixed(1)}`])),
          section(`Rating di bawah target (${RATING_TARGET})`, 'Rating saat ini', belowRatingTarget.map(d => [esc(d.storeName), `${d.rating.toFixed(1)} (target ${RATING_TARGET})`])),
          section(`Pertumbuhan ulasan di bawah target (${MONTHLY_REVIEW_GROWTH_TARGET}/bulan)`, 'Pertumbuhan 30 hari', belowGrowthTarget.map(d => [esc(d.storeName), `+${d.growth} ulasan/bulan (target +${MONTHLY_REVIEW_GROWTH_TARGET})`])),
        ].join(''),
        footer: ['Email otomatis internal Bose Indonesia'],
      });

      await transporter.sendMail({
        from: mailFrom(`Bose Indonesia System`),
        replyTo: mailReplyTo(),
        to: adminEmail,
        subject: `Ulasan toko: ada cabang di bawah target`,
        html,
      });
    } catch (e) {
      console.error('Gagal kirim email alert store reviews:', e);
    }
  }

  return NextResponse.json({ checked: results.length, results, ratingDrops, belowRatingTarget, belowGrowthTarget });
}
