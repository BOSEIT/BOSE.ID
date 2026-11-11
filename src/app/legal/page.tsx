import { redirect } from 'next/navigation';

// Alamat lama /legal?tab=... → pop-up legal di beranda seperti bose.co.kr (/?mode=policy|privacy).
const MAP: Record<string, string> = { terms: 'policy', privacy: 'privacy', sale: 'sale', legal: 'legal' };

export default async function LegalPage({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const { tab } = await searchParams;
  redirect(`/?mode=${MAP[tab || ''] || 'privacy'}`);
}
