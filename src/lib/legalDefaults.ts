/**
 * Isi pop-up Syarat / Privasi / Ketentuan Penjualan / Informasi Legal (pola ?mode=policy bose.co.kr).
 * Terjemahan setia dari teks yang sudah ada di situs — tidak menambah klausul baru.
 * Bisa diubah di Sanity: Pengaturan Situs → [V2] Halaman Legal (pop-up); bila kosong memakai teks ini.
 */
export type LegalKey = 'terms' | 'privacy' | 'sale' | 'legal';
export type LegalDoc = { title: string; body: string };

// Alamat `/?mode=...` (sama dengan Korea: policy = syarat, privacy = privasi).
export const LEGAL_MODE_TO_KEY: Record<string, LegalKey> = { policy: 'terms', privacy: 'privacy', sale: 'sale', legal: 'legal' };
export const LEGAL_KEY_TO_MODE: Record<LegalKey, string> = { terms: 'policy', privacy: 'privacy', sale: 'sale', legal: 'legal' };

export const LEGAL_DEFAULTS: Record<LegalKey, LegalDoc> = {
  terms: {
    title: 'Syarat Penggunaan',
    body: `Selamat datang di situs resmi yang dioperasikan oleh PT Prima Audio Indonesia. Dengan mengakses situs ini, Anda setuju untuk terikat pada Syarat Penggunaan ini.

1. Hak Kekayaan Intelektual

Seluruh konten di situs ini, seperti teks, grafis, logo, gambar, dan perangkat lunak, adalah milik Bose Corporation atau PT Prima Audio Indonesia dan dilindungi oleh hukum hak cipta internasional.

2. Lisensi Penggunaan

Anda diizinkan mengunduh satu salinan materi di situs PT Prima Audio Indonesia secara sementara, hanya untuk dilihat secara pribadi dan non-komersial.`,
  },
  privacy: {
    title: 'Kebijakan Privasi',
    body: `PT Prima Audio Indonesia ("PAI") menghormati privasi Anda dan berkomitmen melindungi data pribadi Anda. Kebijakan privasi ini menjelaskan bagaimana kami menjaga data pribadi Anda saat Anda mengunjungi situs kami, serta hak privasi Anda.

1. Informasi yang Kami Kumpulkan

Kami dapat mengumpulkan, menggunakan, menyimpan, dan mentransfer berbagai jenis data pribadi tentang Anda, termasuk Data Identitas, Data Kontak, Data Keuangan, dan Data Transaksi saat Anda membeli produk Bose melalui kanal resmi kami.

2. Cara Kami Menggunakan Data Anda

Kami hanya menggunakan data pribadi Anda bila diizinkan oleh hukum. Umumnya, data pribadi Anda kami gunakan untuk memproses pesanan, mengelola akun, dan memberikan layanan pelanggan terbaik.`,
  },
  sale: {
    title: 'Ketentuan Penjualan',
    body: `Ketentuan Penjualan ini mengatur pembelian produk Bose dari PT Prima Audio Indonesia melalui situs ini.

1. Harga dan Ketersediaan

Seluruh harga ditampilkan dalam Rupiah (IDR). Kami berhak mengubah harga sewaktu-waktu tanpa pemberitahuan. Seluruh pesanan bergantung pada ketersediaan produk.

2. Garansi

Produk yang dibeli langsung dari PT Prima Audio Indonesia dilindungi garansi resmi Bose. Simpan faktur Anda sebagai bukti pembelian untuk setiap klaim garansi di pusat servis resmi kami.`,
  },
  legal: {
    title: 'Informasi Legal',
    body: `Nama usaha: PT Prima Audio Indonesia
Distributor resmi Bose di Indonesia.

Layanan pelanggan: WhatsApp 0811-8009-910
Email: support@primaaudio.co.id`,
  },
};
