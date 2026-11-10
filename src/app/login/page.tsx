import type { Metadata } from 'next';
import KrAuthPage from '@/components/auth/KrAuthPage';
import { getAuthBanner } from '@/lib/authBanner';

export const metadata: Metadata = { title: 'Masuk | Bose Indonesia', robots: { index: false } };

type SP = Promise<{ [key: string]: string | string[] | undefined }>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

export default async function LoginPage({ searchParams }: { searchParams: SP }) {
  const sp = await searchParams;
  return (
    <KrAuthPage
      mode="login"
      redirect={one(sp.redirect)}
      orderFlow={one(sp.order) === '1'}
      initialTab={one(sp.tab) === 'guest' ? 'guest' : 'member'}
      banner={await getAuthBanner()}
    />
  );
}
