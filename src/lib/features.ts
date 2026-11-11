/**
 * Saklar fitur pelanggan. Kupon & Bose Points belum berjalan → semua tampilannya disembunyikan.
 * Ubah ke true bila programnya sudah resmi dibuka (kode kupon/poin tetap ada, hanya UI yang disembunyikan).
 * Catatan: kupon selamat datang juga butuh promo `WELCOME` diaktifkan di admin; baris Poin di Sanity
 * (siteSettings.storefrontContent.pdpBenefits, homepage.benefitCards, botFaq) sudah dibersihkan terpisah.
 */
export const LOYALTY_ENABLED = false;

/** Sorotan kartu/produk dari Sanity: buang sebutan "Bose Points" dan info "Garansi resmi 1 thn" pada kartu produk. */
export function cleanHighlight(text?: string | null): string {
  let t = text || '';
  if (!LOYALTY_ENABLED) {
    t = t.replace(/\s*[+&,·-]*\s*Bose Points\s*/gi, ' ');
  }
  // Buang info "Garansi resmi 1 thn" / "Garansi resmi 1 tahun" pada kartu produk
  t = t.replace(/\s*[+&,·-]*\s*Garansi\s+resmi(\s+\d+\s*(thn|tahun)?)?\s*/gi, ' ');
  return t.replace(/\s+/g, ' ').trim();
}
