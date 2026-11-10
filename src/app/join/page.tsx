import type { Metadata } from 'next';
import KrAuthPage from '@/components/auth/KrAuthPage';
import { getAuthBanner } from '@/lib/authBanner';

export const metadata: Metadata = { title: 'Daftar | Bose Indonesia', robots: { index: false } };

type SP = Promise<{ [key: string]: string | string[] | undefined }>;

export default async function JoinPage({ searchParams }: { searchParams: SP }) {
  const r = (await searchParams).redirect;
  return <KrAuthPage mode="join" redirect={Array.isArray(r) ? r[0] : r} banner={await getAuthBanner()} />;
}
