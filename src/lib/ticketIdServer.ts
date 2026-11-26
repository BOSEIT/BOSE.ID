import { dbAdmin } from '@/lib/firebaseAdmin';
import { jakartaMMYY } from '@/lib/serviceInvoiceNumber';

const BRAND_CODE: Record<string, string> = { Bose: 'BS', Breville: 'BV' };

/**
 * Reservasi N nomor tiket sekaligus secara atomik di koleksi `counters`
 * (format {BS|BV}{MMYY}{urut 3 digit}, reset otomatis tiap ganti bulan WIB).
 */
export async function reserveTicketIdsAdmin(brand: string | undefined, countRaw = 1): Promise<string[]> {
  const brandCode = BRAND_CODE[brand || ''] || 'BS';
  const count = Math.min(Math.max(Number(countRaw) || 1, 1), 50);
  const mmYY = jakartaMMYY(new Date());
  const counterRef = dbAdmin.collection('counters').doc(`ticket_${brandCode}_${mmYY}`);

  const startSeq = await dbAdmin.runTransaction(async (transaction) => {
    const snap = await transaction.get(counterRef);
    const current = snap.exists ? (snap.data()?.value as number) || 0 : 0;
    transaction.set(counterRef, { value: current + count }, { merge: true });
    return current;
  });

  return Array.from({ length: count }, (_, i) => {
    const seq = String(startSeq + i + 1).padStart(3, '0');
    return `${brandCode}${mmYY}${seq}`;
  });
}
