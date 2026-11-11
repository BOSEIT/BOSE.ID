import { dbAdmin } from '@/lib/firebaseAdmin';

export interface PromoValidationResult {
  ok: boolean;
  error?: string;
  code?: string;
  discountType?: 'percentage' | 'fixed' | 'freeShipping';
  value?: number;
  maxDiscount?: number;
}

// Satu-satunya tempat aturan validasi kode promo dicek — dipakai bareng oleh
// /api/promo (preview di halaman checkout) dan /api/checkout (charge yang
// sebenarnya). Checkout WAJIB nge-recompute lewat sini sendiri, bukan percaya
// nominal diskon yang dikirim client, biar nggak bisa dipalsuin dari browser.
export async function validatePromoCode({
  code, subtotal, userTier, userId,
}: { code: string; subtotal: number; userTier?: string; userId?: string | null }): Promise<PromoValidationResult> {
  if (!code) return { ok: false, error: 'Kode promo tidak boleh kosong' };

  const docRef = dbAdmin.collection('promos').doc(code.toUpperCase().trim());
  const docSnap = await docRef.get();
  if (!docSnap.exists) return { ok: false, error: 'Kode promo tidak terdaftar!' };

  const promo = docSnap.data() as any;
  if (!promo) return { ok: false, error: 'Data promo tidak valid.' };
  if (!promo.isActive) return { ok: false, error: 'Kode promo ini sudah tidak aktif.' };
  if (promo.expiryDate && new Date(promo.expiryDate) < new Date()) {
    return { ok: false, error: 'Voucher ini sudah kedaluwarsa.' };
  }
  if (promo.usedCount >= promo.usageLimit) {
    return { ok: false, error: 'Kuota pemakaian kode promo ini sudah habis!' };
  }
  if (userId && promo.usageLimitPerUser > 0) {
    const userUsage = promo.usageByUser?.[userId] || 0;
    if (userUsage >= promo.usageLimitPerUser) {
      return { ok: false, error: `Anda sudah memakai voucher ini ${promo.usageLimitPerUser}x (batas per akun).` };
    }
  }
  // Kupon selamat datang: hanya sah untuk akun yang menerimanya (user_coupons/{uid}__{KODE}) dan belum kedaluwarsa.
  if (promo.welcomeCoupon) {
    if (!userId) return { ok: false, error: 'Masuk ke akun Anda untuk memakai kupon ini.' };
    const cSnap = await dbAdmin.collection('user_coupons').doc(`${userId}__${docSnap.id}`).get();
    if (!cSnap.exists) return { ok: false, error: 'Kupon ini tidak tersedia di akun Anda.' };
    const exp = cSnap.data()?.expiresAt?.toDate?.();
    if (exp && exp < new Date()) return { ok: false, error: 'Kupon Anda sudah kedaluwarsa.' };
  }
  if (!['ONLINE', 'BOTH'].includes(promo.applicableTo)) {
    return { ok: false, error: 'Voucher ini eksklusif hanya untuk pembelian Offline di Toko Fisik!' };
  }
  if (promo.minPurchase && subtotal < promo.minPurchase) {
    return { ok: false, error: `Promo ini berlaku untuk minimum pembelian Rp ${promo.minPurchase.toLocaleString('id-ID')}.` };
  }
  if (promo.targetTier === 'PLATINUM' && userTier !== 'PLATINUM ELITE') {
    return { ok: false, error: 'Voucher ini eksklusif hanya untuk Platinum Elite Member!' };
  }
  if (promo.targetTier === 'SILVER' && !['SILVER', 'PLATINUM ELITE'].includes(userTier || '')) {
    return { ok: false, error: 'Voucher ini khusus untuk Silver & Platinum Member!' };
  }

  return {
    ok: true,
    code: promo.code,
    discountType: promo.freeShipping ? 'freeShipping' : promo.discountType,
    value: promo.discountValue || 0,
    maxDiscount: promo.maxDiscount || 0,
  };
}

// Sama persis rumusnya dengan yang dipakai buat preview di checkout/page.tsx —
// dipanggil ulang di server pas charge beneran, bukan percaya angka yang
// dihitung browser.
export function computeDiscountAmount(
  promo: PromoValidationResult,
  subtotal: number,
  shippingCost: number
): number {
  if (!promo.ok) return 0;
  if (promo.discountType === 'percentage') {
    const calc = subtotal * ((promo.value || 0) / 100);
    return promo.maxDiscount ? Math.min(calc, promo.maxDiscount) : calc;
  }
  if (promo.discountType === 'fixed') {
    return promo.value || 0;
  }
  if (promo.discountType === 'freeShipping') {
    return promo.maxDiscount ? Math.min(shippingCost, promo.maxDiscount) : shippingCost;
  }
  return 0;
}
