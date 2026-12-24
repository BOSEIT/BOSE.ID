import { tooManyRequests } from '@/lib/rateLimit';
import { NextResponse } from 'next/server';
import { isCheckoutPreviewServer, PREVIEW_SHIPPING } from '@/lib/previewMode';
import { fetchShippingRates } from '@/lib/shippingRates';

export async function POST(request: Request) {
  if (tooManyRequests(request, 'shipping', 120)) {
    return NextResponse.json({ error: 'Terlalu banyak permintaan. Coba lagi beberapa menit.' }, { status: 429 });
  }
  try {
    const { destination, weight, courier } = await request.json();
    if (!process.env.RAJAONGKIR_API_KEY && isCheckoutPreviewServer()) {
      return NextResponse.json([{ costs: PREVIEW_SHIPPING }]); // Mode preview: ongkir contoh
    }
    const result = await fetchShippingRates(destination, weight, courier);
    if (!result.ok) {
      return NextResponse.json({ error: result.error, detail: result.detail }, { status: result.status });
    }
    return NextResponse.json(result.costs);
  } catch (error: any) {
    return NextResponse.json({ error: 'Gagal mengambil data ongkos kirim', detail: error.message }, { status: 500 });
  }
}
