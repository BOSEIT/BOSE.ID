import { tooManyRequests } from '@/lib/rateLimit';
import { NextResponse } from 'next/server';
import { isCheckoutPreviewServer, PREVIEW_CITIES } from '@/lib/previewMode';
export const dynamic = 'force-dynamic';

// Cache in-memory — sama keyword tidak nembak Komerce 2x dalam 24 jam
const cityCache = new Map<string, { data: any[]; ts: number }>();
const CACHE_TTL = 24 * 60 * 60 * 1000; // 24 jam

export async function GET(request: Request) {
  if (tooManyRequests(request, 'cities', 300)) {
    return NextResponse.json({ error: 'Terlalu banyak permintaan. Coba lagi beberapa menit.' }, { status: 429 });
  }
  try {
    const { searchParams } = new URL(request.url);
    const search = searchParams.get('search')?.toLowerCase().trim() || '';
    if (search.length < 3) {
      return NextResponse.json([]);
    }

    // ← Cek cache dulu sebelum nembak Komerce
    const cached = cityCache.get(search);
    if (cached && Date.now() - cached.ts < CACHE_TTL) {
      console.log(`[Cities API] ✅ Cache HIT: "${search}" (${cached.data.length} hasil, skip Komerce)`);
      return NextResponse.json(cached.data, { headers: { 'Cache-Control': 'public, s-maxage=86400, stale-while-revalidate=604800' } });
    }

    if (isCheckoutPreviewServer() && !process.env.RAJAONGKIR_API_KEY) {
      // Mode preview: daftar kota contoh agar alur checkout bisa dicoba
      return NextResponse.json(PREVIEW_CITIES.filter((c) => c.label.toLowerCase().includes(search)).map((c) => ({ city_id: c.id, city_name: c.label, label: c.label })));
    }

    const apiKey = process.env.RAJAONGKIR_API_KEY;
    if (!apiKey) {
      console.error('[Cities API] ❌ RAJAONGKIR_API_KEY tidak ada di .env.local!');
      return NextResponse.json({ error: 'API Key tidak ditemukan' }, { status: 500 });
    }

    const url = `https://rajaongkir.komerce.id/api/v1/destination/domestic-destination?search=${encodeURIComponent(search)}&limit=15`;
    console.log(`[Cities API] → Searching: "${search}"`);

    const response = await fetch(url, {
      method: 'GET',
      headers: {
        'key': apiKey,              // ← FIX: lowercase 'key' (Komerce standard, bukan 'Key')
        'Accept': 'application/json'
      },
      cache: 'no-store'
    });

    // Baca raw text dulu sebelum parse — supaya bisa di-log kalau gagal
    const rawText = await response.text();
    console.log(`[Cities API] ← Status: ${response.status} | Preview: ${rawText.substring(0, 200)}`);

    if (!response.ok) {
      console.error(`[Cities API] ❌ Komerce gagal: ${response.status}`, rawText);
      return NextResponse.json([]); // return kosong ke frontend, bukan throw error
    }

    let parsed: any;
    try {
      parsed = JSON.parse(rawText);
    } catch {
      console.error('[Cities API] ❌ Response bukan valid JSON');
      return NextResponse.json([]);
    }

    // Normalisasi — handle semua kemungkinan struktur response Komerce
    const rawList: any[] =
      Array.isArray(parsed)              ? parsed              :
      Array.isArray(parsed?.data)        ? parsed.data         :
      Array.isArray(parsed?.results)     ? parsed.results      :
      Array.isArray(parsed?.rajaongkir?.results) ? parsed.rajaongkir.results : [];

    console.log(`[Cities API] ✅ ${rawList.length} hasil untuk "${search}"`);

    const formattedCities = rawList
      .map((item: any) => ({
        city_id: (item.value ?? item.id ?? item.subdistrict_id ?? item.city_id)?.toString(),
        city_name: item.label ?? item.name ??
          [item.subdistrict_name, item.city_name].filter(Boolean).join(', ') ??
          'Wilayah Tidak Diketahui'
      }))
      .filter(c => c.city_id && c.city_name);

    // Simpan ke cache supaya keyword yang sama tidak hit Komerce lagi
    cityCache.set(search, { data: formattedCities, ts: Date.now() });

    // Hasil pencarian kota hanya bergantung pada kata kunci → aman di-cache di CDN (hanya bila ada hasil).
    return NextResponse.json(formattedCities, formattedCities.length ? { headers: { 'Cache-Control': 'public, s-maxage=86400, stale-while-revalidate=604800' } } : undefined);

  } catch (error: any) {
    console.error('[Cities API] ❌ Unexpected error:', error.message);
    return NextResponse.json({ error: 'Sistem Gagal Fetch API Komerce' }, { status: 500 });
  }
}