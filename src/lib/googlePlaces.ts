// Thin wrapper around Google Places API (New). Server-side only — never import
// this from a client component, the API key must stay off the browser bundle.

const FIND_URL = 'https://places.googleapis.com/v1/places:searchText';
const DETAILS_URL = 'https://places.googleapis.com/v1/places';

function getApiKey(): string {
  const key = process.env.GOOGLE_PLACES_API_KEY;
  if (!key) throw new Error('GOOGLE_PLACES_API_KEY belum di-set di environment variables.');
  return key;
}

export type PlaceSearchResult = {
  placeId: string;
  displayName: string;
  formattedAddress: string;
  rating: number | null;
  userRatingCount: number | null;
};

// Finds the most likely Google Business Profile listing for a store using its
// name + address. Used once per store to resolve the Place ID.
export async function searchPlaceByText(query: string): Promise<PlaceSearchResult | null> {
  const res = await fetch(FIND_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Goog-Api-Key': getApiKey(),
      'X-Goog-FieldMask': 'places.id,places.displayName,places.formattedAddress,places.rating,places.userRatingCount',
    },
    body: JSON.stringify({ textQuery: query, maxResultCount: 1 }),
  });
  if (!res.ok) {
    const detail = await res.text().catch(() => '');
    throw new Error(`Places searchText gagal (${res.status}): ${detail.slice(0, 300)}`);
  }
  const data = await res.json();
  const place = data.places?.[0];
  if (!place) return null;
  return {
    placeId: place.id,
    displayName: place.displayName?.text || '',
    formattedAddress: place.formattedAddress || '',
    rating: place.rating ?? null,
    userRatingCount: place.userRatingCount ?? null,
  };
}

export type PlaceReviewSample = {
  rating: number | null;
  text: string;
  authorName: string;
  relativeTime: string;
  publishTime: string | null;
};

export type PlaceDetailsResult = {
  rating: number | null;
  userRatingCount: number | null;
  reviews: PlaceReviewSample[];
};

// Daily-refresh call — pulls rating/count plus the small sample of reviews
// Google exposes (up to 5, chosen by Google as "most relevant", not the full
// review history). One request per store per day; reviews are cached in
// Firestore so the admin UI never calls this API on page load.
export async function getPlaceDetails(placeId: string): Promise<PlaceDetailsResult> {
  const res = await fetch(`${DETAILS_URL}/${encodeURIComponent(placeId)}`, {
    headers: {
      'X-Goog-Api-Key': getApiKey(),
      'X-Goog-FieldMask': 'rating,userRatingCount,reviews',
      'Accept-Language': 'id',
    },
  });
  if (!res.ok) {
    const detail = await res.text().catch(() => '');
    throw new Error(`Places details gagal (${res.status}): ${detail.slice(0, 300)}`);
  }
  const data = await res.json();
  const reviews: PlaceReviewSample[] = (data.reviews || []).map((r: any) => ({
    rating: r.rating ?? null,
    text: r.text?.text || r.originalText?.text || '',
    authorName: r.authorAttribution?.displayName || 'Anonim',
    relativeTime: r.relativePublishTimeDescription || '',
    publishTime: r.publishTime || null,
  }));
  return { rating: data.rating ?? null, userRatingCount: data.userRatingCount ?? null, reviews };
}
