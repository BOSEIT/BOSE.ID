/**
 * Saklar fitur pelanggan. Kupon & Bose Points belum berjalan → semua tampilannya disembunyikan.
 * Ubah ke true bila programnya sudah resmi dibuka (kode kupon/poin tetap ada, hanya UI yang disembunyikan).
 * Catatan: kupon selamat datang juga butuh promo `WELCOME` diaktifkan di admin; baris Poin di Sanity
 * (siteSettings.storefrontContent.pdpBenefits, homepage.benefitCards, botFaq) sudah dibersihkan terpisah.
 */
export const LOYALTY_ENABLED = false;

/** Sorotan kartu/produk dari Sanity: buang sebutan "Bose Points" selama program poin belum berjalan. */
export function cleanHighlight(text?: string | null): string {
  const t = text || '';
  return LOYALTY_ENABLED ? t : t.replace(/\s*[+&,·-]*\s*Bose Points\s*/gi, ' ').trim();
}
