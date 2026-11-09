// S&K servis yang dipakai bareng invoice & surat serah terima.
export const SERVICE_WARRANTY_TERMS = [
  'Garansi mencakup komponen yang cacat material & pengerjaan. Tidak termasuk kerusakan akibat pemakaian tidak wajar, kecelakaan, kelembapan, serangga, pengemasan tidak tepat, petir, lonjakan listrik, atau modifikasi/pembongkaran tidak resmi.',
  'Garansi servis berlaku 60 hari untuk kerusakan yang sama.',
];

export const SERVICE_PAYMENT_TERM = 'Pembayaran tunai atau transfer BCA 528-5979-797 a/n PT Prima Prestasi Indonesia.';

// S&K ringkas dua bahasa di surat serah terima — urutannya sejajar antar kolom.
export const HANDOVER_TERMS: { id: string; en: string }[] = [
  {
    id: 'Kondisi & kelengkapan unit sesuai surat ini.',
    en: 'Unit condition and accessories are as stated in this form.',
  },
  {
    id: 'Klaim garansi wajib menyertakan invoice pembelian dari toko resmi.',
    en: 'Warranty claims require the purchase invoice from an authorized store.',
  },
  {
    id: 'Garansi batal jika unit diperbaiki/dimodifikasi pihak lain, terkena cairan, atau rusak akibat pemakaian tidak wajar.',
    en: 'The warranty is void if the unit is repaired/modified by others, exposed to liquid, or damaged by improper use.',
  },
  {
    id: 'Pembatalan perbaikan sepihak dikenakan biaya Rp 150.000.',
    en: 'Unilateral repair cancellation incurs a Rp 150,000 fee.',
  },
];
