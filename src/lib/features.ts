/**
 * Saklar fitur pelanggan. Kupon & Bose Points belum berjalan → semua tampilannya disembunyikan.
 * Ubah ke true bila programnya sudah resmi dibuka (kode kupon/poin tetap ada, hanya UI yang disembunyikan).
 * Catatan: kupon selamat datang juga butuh promo `WELCOME` diaktifkan di admin; baris Poin di Sanity
 * (siteSettings.storefrontContent.pdpBenefits, homepage.benefitCards, botFaq) sudah dibersihkan terpisah.
 */
export const LOYALTY_ENABLED = false;

/**
 * Sorotan kartu/produk dari Sanity (bar abu-abu di bawah foto). Dibersihkan di sini:
 * - sebutan "Garansi resmi 1 thn/tahun" dibuang (info garansi tidak ditampilkan di kartu),
 * - sebutan "Bose Points" dibuang selama program poin belum berjalan.
 * Hasil kosong = bar tidak ditampilkan.
 */
export function cleanHighlight(text?: string | null): string {
  let t = text || '';
  t = t.replace(/garansi\s+resmi\s+1\s*(thn|tahun)/gi, ' ');
  if (!LOYALTY_ENABLED) t = t.replace(/bose\s+points/gi, ' ');
  return t.replace(/\s*[+&,·|-]+\s*$/g, '').replace(/^\s*[+&,·|-]+\s*/g, '').replace(/\s{2,}/g, ' ').trim();
}
