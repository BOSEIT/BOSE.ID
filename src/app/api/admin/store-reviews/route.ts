import { NextResponse } from 'next/server';
import { dbAdmin, verifyAdminRequest } from '@/lib/firebaseAdmin';
import { searchPlaceByText, getPlaceDetails } from '@/lib/googlePlaces';
import { FieldValue } from 'firebase-admin/firestore';
import { computeMonthlyGrowth, RATING_TARGET, MONTHLY_REVIEW_GROWTH_TARGET } from '@/lib/storeReviewUtils';

const MAX_HISTORY_POINTS = 90; // ~3 months of daily snapshots

// Store review data lives on the store doc itself: reviewPlaceId, reviewRating,
// reviewCount, reviewLastUpdated, reviewHistory (capped array of {date, rating, reviewCount}),
// reviewSamples (up to 5 latest reviews Google returns — cached so the UI never
// calls the Places API directly).

export async function GET(request: Request) {
  const admin = await verifyAdminRequest(request);
  if (!admin) return NextResponse.json({ error: 'Akses ditolak' }, { status: 401 });

  const snap = await dbAdmin.collection('stores').get();
  const stores = snap.docs.map(d => {
    const data = d.data();
    const history = data.reviewHistory || [];
    return {
      id: d.id,
      name: data.name || d.id,
      address: data.address || '',
      mapsLink: data.mapsLink || '',
      reviewPlaceId: data.reviewPlaceId || null,
      reviewRating: data.reviewRating ?? null,
      reviewCount: data.reviewCount ?? null,
      reviewLastUpdated: data.reviewLastUpdated || null,
      reviewHistory: history,
      reviewSamples: data.reviewSamples || [],
      monthlyGrowth: computeMonthlyGrowth(history, data.reviewCount ?? null),
    };
  });
  return NextResponse.json({ stores, targets: { rating: RATING_TARGET, monthlyGrowth: MONTHLY_REVIEW_GROWTH_TARGET } });
}

export async function POST(request: Request) {
  const admin = await verifyAdminRequest(request);
  if (!admin) return NextResponse.json({ error: 'Akses ditolak' }, { status: 401 });

  const { storeId, action } = await request.json();
  if (!storeId || !['resolve', 'refresh'].includes(action)) {
    return NextResponse.json({ error: 'Parameter tidak lengkap' }, { status: 400 });
  }

  const storeRef = dbAdmin.collection('stores').doc(storeId);
  const storeDoc = await storeRef.get();
  if (!storeDoc.exists) return NextResponse.json({ error: 'Toko tidak ditemukan' }, { status: 404 });
  const store = storeDoc.data()!;

  try {
    if (action === 'resolve') {
      const query = `${store.name || ''} ${store.address || ''}`.trim();
      if (!query) return NextResponse.json({ error: 'Nama/alamat toko kosong, tidak bisa dicari.' }, { status: 400 });

      const result = await searchPlaceByText(query);
      if (!result) return NextResponse.json({ error: 'Tidak ditemukan listing Google Business yang cocok.' }, { status: 404 });

      // Immediately pull the review sample too, so a freshly-resolved store
      // isn't left with an empty review panel until the next daily cron.
      const details = await getPlaceDetails(result.placeId);

      const historyPoint = { date: new Date().toISOString(), rating: result.rating, reviewCount: result.userRatingCount };
      await storeRef.update({
        reviewPlaceId: result.placeId,
        reviewMatchedName: result.displayName,
        reviewMatchedAddress: result.formattedAddress,
        reviewRating: result.rating,
        reviewCount: result.userRatingCount,
        reviewSamples: details.reviews,
        reviewLastUpdated: new Date().toISOString(),
        reviewHistory: FieldValue.arrayUnion(historyPoint),
      });

      return NextResponse.json({
        message: 'Place ID berhasil ditemukan & disimpan.',
        matched: { name: result.displayName, address: result.formattedAddress },
        rating: result.rating,
        reviewCount: result.userRatingCount,
      });
    }

    // action === 'refresh'
    if (!store.reviewPlaceId) {
      return NextResponse.json({ error: 'Toko ini belum di-resolve Place ID-nya.' }, { status: 400 });
    }
    const { rating, userRatingCount, reviews } = await getPlaceDetails(store.reviewPlaceId);
    const historyPoint = { date: new Date().toISOString(), rating, reviewCount: userRatingCount };

    // Cap history length so the array doesn't grow forever.
    const existingHistory: any[] = store.reviewHistory || [];
    const trimmedHistory = [...existingHistory, historyPoint].slice(-MAX_HISTORY_POINTS);

    await storeRef.update({
      reviewRating: rating,
      reviewCount: userRatingCount,
      reviewSamples: reviews,
      reviewLastUpdated: new Date().toISOString(),
      reviewHistory: trimmedHistory,
    });

    return NextResponse.json({ message: 'Rating berhasil diperbarui.', rating, reviewCount: userRatingCount });
  } catch (err: any) {
    return NextResponse.json({ error: err.message || 'Gagal memproses permintaan.' }, { status: 500 });
  }
}
