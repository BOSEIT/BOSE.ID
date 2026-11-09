import { NextResponse } from 'next/server';
import { validatePromoCode } from '@/lib/promoValidation';

export async function POST(request: Request) {
  try {
    // [+] KITA TANGKAP USER TIER DARI CHECKOUT
    const { code, subtotal, userTier, userId } = await request.json();

    const result = await validatePromoCode({ code, subtotal, userTier, userId });
    if (!result.ok) {
      const status = result.error === 'Kode promo tidak terdaftar!' ? 404 : 400;
      return NextResponse.json({ error: result.error }, { status });
    }

    return NextResponse.json({
      code: result.code,
      type: result.discountType,
      value: result.value,
      maxDiscount: result.maxDiscount,
      freeShipping: result.discountType === 'freeShipping',
    }, { status: 200 });

  } catch (error: any) {
    console.error("Promo API Error:", error);
    return NextResponse.json({ error: 'Terjadi kesalahan sistem saat memverifikasi kode.' }, { status: 500 });
  }
}
