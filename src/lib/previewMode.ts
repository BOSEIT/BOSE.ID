/**
 * Mode preview checkout — HANYA aktif bila env CHECKOUT_PREVIEW_MODE=1 / NEXT_PUBLIC_CHECKOUT_PREVIEW_MODE=1
 * dikirim saat `vercel deploy` preview. Di production variabel ini tidak ada, jadi tidak berpengaruh.
 * Saat aktif: kota & ongkir memakai data contoh, dan pembayaran Midtrans dikunci (server menolak).
 */
export const isCheckoutPreviewServer = () => process.env.CHECKOUT_PREVIEW_MODE === '1';
export const isCheckoutPreviewClient = process.env.NEXT_PUBLIC_CHECKOUT_PREVIEW_MODE === '1';

export const PREVIEW_CITIES = [
  { id: '152', label: 'Jakarta Pusat, DKI Jakarta' },
  { id: '153', label: 'Jakarta Selatan, DKI Jakarta' },
  { id: '154', label: 'Jakarta Barat, DKI Jakarta' },
  { id: '23', label: 'Bandung, Jawa Barat' },
  { id: '444', label: 'Surabaya, Jawa Timur' },
  { id: '501', label: 'Yogyakarta, DI Yogyakarta' },
  { id: '114', label: 'Denpasar, Bali' },
  { id: '278', label: 'Medan, Sumatera Utara' },
];

export const PREVIEW_SHIPPING = [
  { service: 'REG', description: 'JNE Reguler (contoh preview)', cost: [{ value: 18000, etd: '2-3' }] },
  { service: 'YES', description: 'JNE Yakin Esok Sampai (contoh preview)', cost: [{ value: 36000, etd: '1' }] },
];
