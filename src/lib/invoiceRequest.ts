import { billedTotal, isCancelledTicket } from '@/lib/serviceBilling';

// Jeda antar kirim otomatis per tiket, biar tidak bisa dipakai nge-spam email.
export const INVOICE_AUTO_COOLDOWN_MS = 10 * 60 * 1000;

const DOC = /\b(invoice|invois|faktur|kwitansi|kuitansi)(nya)?\b/i;
const ASK = /\b(minta|kirim(kan|in)?|dikirim(kan|in)?|email(kan|in)?|di ?email|mau|butuh|perlu)\b/i;
// Bukan permintaan invoice servis (mis. unggah faktur pembelian buat garansi) atau keluhan.
const NOT_ASK = /\b(pembelian|beli|garansi|upload|unggah|lampir\w*|salah|jangan|tidak usah|ga usah|gak usah|sudah (saya |aku )?kirim)\b/i;

export const isInvoiceRequest = (text: string) => DOC.test(text) && ASK.test(text) && !NOT_ASK.test(text);

// Hanya kalau tagihannya sudah pasti: biaya di-ACC (> 0) atau ada biaya pembatalan.
export const canAutoSendInvoice = (t: any) =>
  !!t?.userEmail && !String(t.userEmail).endsWith('.local') &&
  billedTotal(t) > 0 && (isCancelledTicket(t) || t.costStatus === 'Approved');
