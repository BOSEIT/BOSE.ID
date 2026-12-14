import NextLink from 'next/link';
import type { ComponentProps } from 'react';

/**
 * Pengganti next/link dengan prefetch mati secara default. Prefetch bawaan menarik tiap link yang
 * terlihat di layar (2–5 request per link) dan dulu ±44% dari tagihan request Vercel.
 * Pakai komponen ini untuk semua link; isi `prefetch` hanya bila memang perlu.
 */
export default function Link({ prefetch = false, ...props }: ComponentProps<typeof NextLink>) {
  return <NextLink prefetch={prefetch} {...props} />;
}
