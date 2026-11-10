import { auth } from '@/lib/firebase';

/**
 * Hanya terima path internal ("/checkout", "/account?tab=x").
 * Tolak "//evil.com" dan "/\evil.com" — browser memperlakukan keduanya sebagai URL situs lain.
 */
export function safeInternalPath(raw: string | null | undefined, fallback = '/account'): string {
  if (!raw || !raw.startsWith('/') || raw.startsWith('//') || raw.startsWith('/\\')) return fallback;
  return raw;
}

export const ORDER_LOGIN_HREF = `/login?order=1&redirect=${encodeURIComponent('/checkout')}`;

/**
 * Alur tombol Pesan seperti bose.co.kr: pembeli yang belum masuk diarahkan dulu ke halaman
 * masuk versi pesanan (ada tombol "Beli tanpa akun"); yang sudah masuk langsung ke checkout.
 * Sesi anonim (live chat) dihitung sebagai belum masuk.
 */
export async function checkoutHref(): Promise<string> {
  try {
    await auth.authStateReady();
  } catch {
    /* kalau Firebase gagal dimuat, tetap biarkan pembeli lanjut lewat halaman masuk */
  }
  const u = auth.currentUser;
  return u && !u.isAnonymous ? '/checkout' : ORDER_LOGIN_HREF;
}
