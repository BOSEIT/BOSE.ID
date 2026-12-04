// Template KPI After Sales dari "KPI After Sales Team.xlsx" (sheet yang tampil).
// Hanya diimpor API route: nama & nominal bonus tidak boleh ikut ke bundle browser.
export type KpiGroup = { id: string; title: string; pool: number; people: string[]; items: { label: string; weight: number }[] };

const ADMIN_ITEMS = [
  { label: 'Kecepatan input data service (maks. 1 hari setelah unit diterima)', weight: 20 },
  { label: 'Toleransi komplain terkait response time (3 komplain/bulan)', weight: 30 },
  { label: 'Ketepatan follow up status service ke pelanggan (toleransi 2 komplain)', weight: 30 },
  { label: 'Pengiriman barang kembali ke toko akurat, lengkap, sesuai jadwal (toleransi 2 komplain)', weight: 20 },
];

export const KPI_GROUPS: KpiGroup[] = [
  { id: 'admin_bose', title: 'Admin Bose', pool: 300000, people: ['Yati', 'Kevin', 'Yosef'], items: ADMIN_ITEMS },
  { id: 'admin_breville', title: 'Admin Breville', pool: 300000, people: ['Leon'], items: ADMIN_ITEMS },
  { id: 'spv', title: 'SPV', pool: 500000, people: ['Dul Fitri'], items: [
    { label: 'Service selesai minimal 85% dari barang diterima (maks. tgl 10 bulan depan)', weight: 30 },
    { label: 'Waktu penyelesaian sesuai janji (maks. 2 minggu dari barang diterima)', weight: 20 },
    { label: 'Komplain & repeat service (maks. 3 barang)', weight: 20 },
    { label: 'Layanan menjelaskan produk & service ke customer', weight: 20 },
    { label: 'Training sekali sebulan', weight: 5 },
    { label: 'Administrasi tim teknisi lengkap (toleransi 3 lupa)', weight: 5 },
  ] },
  { id: 'gudang', title: 'Gudang Sparepart', pool: 300000, people: ['Revina'], items: [
    { label: 'Akurasi stok sparepart', weight: 25 },
    { label: 'Stok opname berkala', weight: 25 },
    { label: 'Distribusi sparepart ke teknisi dan toko', weight: 25 },
    { label: 'Tidak ada keterlambatan servis karena kekurangan sparepart', weight: 25 },
  ] },
  { id: 'accounting', title: 'Accounting', pool: 500000, people: ['Rayes'], items: [
    { label: 'Periksa invoice penjualan akurat (s/d tgl 15)', weight: 20 },
    { label: 'Hitung & lapor pajak tepat waktu', weight: 20 },
    { label: 'Laporan keuangan bulanan (s/d tgl 15)', weight: 20 },
    { label: 'Setor & lapor pajak bulanan (PPh 21/23/25, PPN)', weight: 20 },
    { label: 'Laporan bulanan ke CEO (s/d tgl 25)', weight: 20 },
  ] },
];
