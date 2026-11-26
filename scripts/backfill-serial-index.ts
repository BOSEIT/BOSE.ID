/**
 * Tarik awal nomor seri terjual (sejak 01/11/2025) ke Firestore. MENULIS ke database
 * live. Bisa dihentikan & dijalankan lagi (posisi disimpan di settings/serialSync).
 * Jalankan: npx tsx --env-file=.env.local scripts/backfill-serial-index.ts
 */
import { FieldValue } from 'firebase-admin/firestore';

async function main() {
  // Diimpor di sini supaya env sudah terbaca sebelum firebaseAdmin dibuat.
  const { SOURCES, fetchSerialPage, savePage, stateRef } = await import('../src/lib/serialIndex');
  const ref = stateRef();
  const state = (await ref.get()).data() ?? {};
  const pos = state.backfill ?? { startedAt: Date.now(), source: 0, page: 1 };

  while (pos.source < SOURCES.length) {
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
    console.log(`${src.company} ${src.kind} halaman ${pos.page}/${res.pageCount} (total ${res.total})`);
    if (pos.page >= res.pageCount) { pos.source++; pos.page = 1; } else pos.page++;
    await ref.set({ backfill: pos }, { merge: true });
  }
  await ref.set({ lastSyncAt: pos.startedAt, backfill: FieldValue.delete() }, { merge: true });
  console.log('Selesai.');
}

main().catch((e) => { console.error(e instanceof Error ? e.message : e); process.exit(1); });
