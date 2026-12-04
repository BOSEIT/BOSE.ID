// Tulis JSON hasil import-kpi.py ke service_kpi/2026. Bulan yang sudah diisi di aplikasi tidak ditimpa.
// npx tsx --env-file=.env.local scripts/import-kpi-write.ts data.json [--apply]
import fs from 'node:fs';
import { dbAdmin } from '../src/lib/firebaseAdmin';
(async () => {
  const [file, flag] = process.argv.slice(2);
  const incoming = JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, Record<string, unknown>>;
  const ref = dbAdmin.collection('service_kpi').doc('2026');
  const current = ((await ref.get()).data()?.values || {}) as Record<string, Record<string, unknown>>;
  const patch: Record<string, Record<string, unknown>> = {};
  let n = 0;
  for (const [key, months] of Object.entries(incoming)) {
    for (const [m, entry] of Object.entries(months)) {
      if (current[key]?.[m]) continue;
      (patch[key] ||= {})[m] = entry;
      n++;
    }
  }
  console.log(`${n} isian baru${flag === '--apply' ? ', ditulis' : ' (dry-run, tambahkan --apply)'}`);
  if (flag === '--apply' && n) await ref.set({ values: patch }, { merge: true });
  process.exit(0);
})();
