'use client';

/**
 * Loader gambar khusus untuk next/image: gambar dari Sanity/Unsplash diubah ukurannya oleh CDN mereka sendiri,
 * bukan oleh Vercel Image Optimization (yang dihitung sebagai "Image Transformations" di tagihan Vercel).
 * Gambar lokal (/public) dan sumber lain dikirim apa adanya.
 *
 * - cdn.sanity.io : tambah w, q, auto=format. Bila URL sudah punya h (mis. crop), h diskalakan proporsional
 *   supaya rasio crop tidak berubah.
 * - images.unsplash.com : w, q, auto=format.
 */
export default function imageLoader({ src, width, quality }: { src: string; width: number; quality?: number }): string {
  const q = String(quality || 80);
  try {
    if (src.startsWith('https://cdn.sanity.io/')) {
      const u = new URL(src);
      const ow = Number(u.searchParams.get('w'));
      const oh = Number(u.searchParams.get('h'));
      u.searchParams.set('w', String(width));
      if (ow > 0 && oh > 0) u.searchParams.set('h', String(Math.round((oh * width) / ow)));
      u.searchParams.set('q', q);
      if (!u.searchParams.has('auto')) u.searchParams.set('auto', 'format');
      return u.toString();
    }
    if (src.startsWith('https://images.unsplash.com/')) {
      const u = new URL(src);
      u.searchParams.set('w', String(width));
      u.searchParams.set('q', q);
      u.searchParams.set('auto', 'format');
      return u.toString();
    }
  } catch {
    /* URL tidak valid → kirim apa adanya */
  }
  return src;
}
