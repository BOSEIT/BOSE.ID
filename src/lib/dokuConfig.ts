/**
 * Feature flag terpusat untuk mengaktifkan/menonaktifkan alur pembayaran DOKU
 * pada Service Center (disetel false selama menunggu verifikasi dokumen/KYB DOKU selesai).
 */
export function isDokuServerEnabled(): boolean {
  return (
    String(process.env.DOKU_ENABLED || '').trim().toLowerCase() === 'true' &&
    String(process.env.NEXT_PUBLIC_DOKU_ENABLED || '').trim().toLowerCase() === 'true'
  );
}

export function isDokuClientEnabled(): boolean {
  return String(process.env.NEXT_PUBLIC_DOKU_ENABLED || '').trim().toLowerCase() === 'true';
}
