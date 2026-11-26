/**
 * Tarik awal nomor seri terjual (sejak 01/11/2025) ke Firestore. MENULIS ke database
 * live. Bisa dihentikan & dijalankan lagi (posisi disimpan di settings/serialSync).
 * Berhenti sendiri setelah MAX_WRITES (bawaan 8.000) supaya kuota tulis harian Firestore
 * (paket gratis: 20.000/hari, dipakai juga oleh web) tidak habis. Jalankan lagi besok.
 * Jalankan: npx tsx --env-file=.env.local scripts/backfill-serial-index.ts
 */
import { FieldValue } from 'firebase-admin/firestore';

async function main() {
  // Diimpor di sini supaya env sudah terbaca sebelum firebaseAdmin dibuat.
  const { SOURCES, fetchSerialPage, savePage, stateRef } = await import('../src/lib/serialIndex');
  const ref = stateRef();
  const state = (await ref.get()).data() ?? {};
  if (state.lastSyncAt) { console.log('Tarik awal sudah selesai.'); return; }
  const pos = state.backfill ?? { startedAt: Date.now(), source: 0, page: 1 };
  const maxWrites = Number(process.env.MAX_WRITES || 8000);
  let writes = 0;

  while (pos.source < SOURCES.length) {
    if (writes + 41 > maxWrites) { // satu halaman paling banyak 40 dokumen + 1 posisi
      console.log(`BERHENTI di batas harian: ${writes} tulis. Lanjutkan besok.`);
      return;
    }
    const src = SOURCES[pos.source];
    let res;
    for (let attempt = 1; ; attempt++) {
      try { res = await fetchSerialPage({ ...src, page: pos.page, from: '01/11/2025' }); break; }
      catch (e) {
        if (attempt >= 4) throw e;
        await new Promise((r) => setTimeout(r, attempt * 5000));
      }
    }
    await savePage(src.company, src.kind, res.docs, false);
    writes += res.docs.filter((d) => d.lines.length).length + 1;
    console.log(`${src.company} ${src.kind} halaman ${pos.page}/${res.pageCount} (total ${res.total}) · tulis ${writes}/${maxWrites}`);
    if (pos.page >= res.pageCount) { pos.source++; pos.page = 1; } else pos.page++;
    await ref.set({ backfill: pos }, { merge: true });
  }
  await ref.set({ lastSyncAt: pos.startedAt, backfill: FieldValue.delete() }, { merge: true });
  console.log(`Total tulis hari ini: ${writes}`);
  console.log('Selesai.');
}

main().then(() => process.exit(0)).catch((e) => { console.error(e instanceof Error ? e.message : e); process.exit(1); });
