import { dbAdmin } from '@/lib/firebaseAdmin';
import { FieldValue } from 'firebase-admin/firestore';
import { invoiceNumberDateOf, isBillable, isLegacyInvoice } from '@/lib/serviceBilling';

// Nomor invoice servis TERPISAH dari ID tiket. ID tiket (BS0826001) pakai bulan
// barang MASUK. Nomor invoice mengikuti bulan BAYAR (paymentConfirmedAt / DOKU paidAt)
// atau tanggal AMBIL / SERAH TERIMA (closedAt), format SL{YYMM}-{urut} buat Bose
// dan SL{YYMM}-{urut}BRV buat Breville (mis. SL2610-113 / SL2610-113BRV).
// Counter per brand+bulan di collection "counters" (invoice_{BS|BV}_{MMYY}).
//
// Diberikan sekali: saat staf menerbitkan dengan tanggal pilihan (atau export XERO),
// lalu disimpan permanen di ticket.invoiceNumber — cetak ulang selalu dapat nomor yang sama.

const BRAND_SUFFIX: Record<string, string> = { BS: '', BV: 'BRV' };

function resolveBrandCode(t: Record<string, unknown>): 'BS' | 'BV' {
  const brand = String(t.brand || '').trim().toLowerCase();
  const cat = String(t.productCategory || '').trim().toUpperCase();
  if (brand === 'breville' || cat.includes('BREVILLE') || cat === 'BRV') return 'BV';
  return 'BS';
}

// Server Vercel jalan di UTC — bulan harus dihitung di WIB, kalau nggak tiket yang
// kelar tgl 1 jam 00:00–06:59 WIB kebaca bulan sebelumnya.
export function jakartaMMYY(date: Date): string {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Jakarta', month: '2-digit', year: '2-digit' }).formatToParts(date);
  const mm = parts.find(p => p.type === 'month')?.value || '01';
  const yy = parts.find(p => p.type === 'year')?.value || '00';
  return `${mm}${yy}`;
}

/**
 * Pastikan tiap tiket (yang eligible) punya invoiceNumber. Idempotent — tiket yang
 * udah punya nomor dikembalikan apa adanya. Hasil: { [ticketId]: nomor | null }.
 */
export async function ensureInvoiceNumbers(ticketIds: string[], chosenDate?: Date): Promise<Record<string, string | null>> {
  const ids = Array.from(new Set(ticketIds.filter(Boolean)));
  const result: Record<string, string | null> = {};
  if (ids.length === 0) return result;

  const refs = ids.map(id => dbAdmin.collection('tickets').doc(id));
  const snaps = await dbAdmin.getAll(...refs);

  // Kelompokin yang butuh nomor baru per counter (brand + bulan selesai).
  const groups = new Map<string, { brandCode: string; mmYY: string; items: { id: string; date: Date }[] }>();
  snaps.forEach(snap => {
    if (!snap.exists) { result[snap.id] = null; return; }
    const t = snap.data()!;
    if (t.invoiceNumber) { result[snap.id] = t.invoiceNumber; return; }
    // Staf memilih tanggal = boleh terbit kapan saja. Tanpa tanggal (export XERO) hanya yang
    // sudah di-ACC, dibayar, atau diambil.
    const date = chosenDate || invoiceNumberDateOf(t);
    if (!date) { result[snap.id] = null; return; }
    // Invoice berbayar lama (sebelum cutoff) udah masuk XERO pakai ID tiket — jangan dikasih
    // nomor baru. Yang gratis nggak pernah masuk XERO, jadi aman dapat nomor SL….
    if (isBillable(t) && isLegacyInvoice(t)) { result[snap.id] = snap.id; return; }
    const brandCode = resolveBrandCode(t);
    const mmYY = jakartaMMYY(date);
    const key = `${brandCode}_${mmYY}`;
    if (!groups.has(key)) groups.set(key, { brandCode, mmYY, items: [] });
    groups.get(key)!.items.push({ id: snap.id, date });
  });

  for (const group of groups.values()) {
    // Urut sesuai kapan selesai, biar nomor urut sejalan sama kronologi.
    group.items.sort((a, b) => a.date.getTime() - b.date.getTime());
    // Batas 500 operasi per transaksi Firestore.
    for (let i = 0; i < group.items.length; i += 400) {
      const chunk = group.items.slice(i, i + 400);
      const counterRef = dbAdmin.collection('counters').doc(`invoice_${group.brandCode}_${group.mmYY}`);
      const assigned = await dbAdmin.runTransaction(async (tx) => {
        const counterSnap = await tx.get(counterRef);
        const ticketSnaps = await tx.getAll(...chunk.map(c => dbAdmin.collection('tickets').doc(c.id)));
        let seq = counterSnap.exists ? (counterSnap.data()?.value as number) || 0 : 0;
        const out: Record<string, string> = {};
        ticketSnaps.forEach(ts => {
          // Bisa aja keburu dikasih nomor oleh request lain di antara baca awal & transaksi.
          const existing = ts.data()?.invoiceNumber;
          if (existing) { out[ts.id] = existing; return; }
          seq += 1;
          const yyMM = group.mmYY.slice(2) + group.mmYY.slice(0, 2);
          const num = `SL${yyMM}-${String(seq).padStart(3, '0')}${BRAND_SUFFIX[group.brandCode] ?? ''}`;
          tx.update(ts.ref, { invoiceNumber: num, invoiceNumberAssignedAt: FieldValue.serverTimestamp(), ...(chosenDate ? { invoiceDateManual: chosenDate } : {}) });
          out[ts.id] = num;
        });
        tx.set(counterRef, { value: seq }, { merge: true });
        return out;
      });
      Object.assign(result, assigned);
    }
  }

  return result;
}
