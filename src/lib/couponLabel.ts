export type CouponInfo = {
  code: string; status: 'available' | 'used' | 'expired'; expiresAt: number;
  discountType: 'percentage' | 'fixed' | 'freeShipping'; value: number; maxDiscount: number; minPurchase: number;
};

const rp = (n: number) => `Rp ${n.toLocaleString('id-ID')}`;

export function couponTitle(c: CouponInfo): string {
  if (c.discountType === 'freeShipping') return c.maxDiscount ? `Gratis ongkir (maks. ${rp(c.maxDiscount)})` : 'Gratis ongkir';
  if (c.discountType === 'percentage') return `Diskon ${c.value}%${c.maxDiscount ? ` (maks. ${rp(c.maxDiscount)})` : ''}`;
  return `Potongan ${rp(c.value)}`;
}
export function couponCondition(c: CouponInfo): string {
  const parts = [c.minPurchase ? `Min. belanja ${rp(c.minPurchase)}` : 'Tanpa minimum belanja'];
  if (c.expiresAt) parts.push(`Berlaku s.d. ${new Date(c.expiresAt).toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric' })}`);
  return parts.join(' · ');
}
