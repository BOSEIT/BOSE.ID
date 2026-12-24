import { dbAdmin } from '@/lib/firebaseAdmin';

export type Tier = 'BRONZE' | 'SILVER' | 'PLATINUM ELITE';

/** Kasta member dari total belanja lunas. Sama rumusnya dengan tampilan checkout. */
export async function getCustomerTier(email: string): Promise<Tier> {
  const [orders, config] = await Promise.all([
    dbAdmin.collection('orders').where('customerEmail', '==', email).get(),
    dbAdmin.collection('settings').doc('global_config').get(),
  ]);
  const total = orders.docs
    .map((d) => d.data())
    .filter((o) => ['PAID', 'SHIPPED', 'COMPLETED'].includes(o.status))
    .reduce((sum, o) => sum + (o.totalAmount || 0), 0);
  const c = config.data();
  if (total >= (c?.platinumThreshold ?? 30_000_000)) return 'PLATINUM ELITE';
  if (total >= (c?.silverThreshold ?? 10_000_000)) return 'SILVER';
  return 'BRONZE';
}

export const tierMultiplier = (tier: Tier) => (tier === 'PLATINUM ELITE' ? 2 : tier === 'SILVER' ? 1.5 : 1);
