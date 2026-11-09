/**
 * Hapus SN yang sudah diimport sebelumnya dari Firestore.
 * Pakai file yang sama (inventory.tsv atau Excel) sebagai referensi.
 *
 * CARA PAKAI:
 *   node scripts/cleanup-import.mjs --dry-run   ← preview dulu
 *   node scripts/cleanup-import.mjs             ← hapus sungguhan
 */

import { readFileSync } from 'fs';
import { createRequire } from 'module';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';

const __dir = dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const DRY_RUN = process.argv.includes('--dry-run');

// ─── Load .env.local ────────────────────────────────────────────────────────
const envPath = join(__dir, '../.env.local');
try {
  const envContent = readFileSync(envPath, 'utf8');
  for (const line of envContent.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eqIdx = trimmed.indexOf('=');
    if (eqIdx < 0) continue;
    const key = trimmed.slice(0, eqIdx).trim();
    const val = trimmed.slice(eqIdx + 1).trim().replace(/^["']|["']$/g, '');
    if (!process.env[key]) process.env[key] = val;
  }
} catch { console.warn('⚠️  .env.local tidak ditemukan'); }

// ─── Firebase Admin ──────────────────────────────────────────────────────────
const admin = require('firebase-admin');
if (!admin.apps.length) {
  admin.initializeApp({
    credential: admin.credential.cert({
      projectId: process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID,
      clientEmail: process.env.FIREBASE_CLIENT_EMAIL,
      privateKey: process.env.FIREBASE_PRIVATE_KEY?.replace(/\\n/g, '\n'),
    }),
  });
}
const db = admin.firestore();

async function main() {
  const productsSnap = await db.collection('products').get();
  console.log(`📦 ${productsSnap.size} produk ditemukan di Firestore`);

  let totalSN = 0;
  let docsChanged = 0;

  for (const productDoc of productsSnap.docs) {
    const data = productDoc.data();
    const nestedDelete = {};
    const flatKeys = []; // literal dot-name fields → butuh FieldPath

    // Nested fields (nested object, dihapus via key biasa)
    if (data.serialNumbersRegistry) {
      let snCount = 0;
      for (const storeId of Object.keys(data.serialNumbersRegistry)) {
        for (const colorName of Object.keys(data.serialNumbersRegistry[storeId] || {})) {
          snCount += (data.serialNumbersRegistry[storeId][colorName] || []).length;
        }
      }
      totalSN += snCount;
      nestedDelete['serialNumbersRegistry'] = admin.firestore.FieldValue.delete();
      nestedDelete['stocks'] = admin.firestore.FieldValue.delete();
    }

    // Flat dot-notation fields (literal key dengan titik — butuh FieldPath)
    for (const key of Object.keys(data)) {
      if (key.startsWith('serialNumbersRegistry.') || key.startsWith('stocks.')) {
        const snList = data[key];
        if (Array.isArray(snList)) totalSN += snList.length;
        flatKeys.push(key);
      }
    }

    const hasNested = Object.keys(nestedDelete).length > 0;
    const hasFlat = flatKeys.length > 0;

    if (hasNested || hasFlat) {
      docsChanged++;
      console.log(`  ${productDoc.id}: ${Object.keys(nestedDelete).length} nested + ${flatKeys.length} flat fields`);
      if (!DRY_RUN) {
        // 1. Hapus nested fields
        if (hasNested) await productDoc.ref.update(nestedDelete);
        // 2. Hapus flat fields pakai FieldPath (supaya titik tidak diinterpretasi sebagai path)
        if (hasFlat) {
          const args = [];
          for (const key of flatKeys) {
            args.push(new admin.firestore.FieldPath(key), admin.firestore.FieldValue.delete());
          }
          await productDoc.ref.update(...args);
        }
      }
    }
  }

  console.log(`\n${DRY_RUN ? '🔍 DRY RUN — ' : '✅ '}~${totalSN} SN dari ${docsChanged} produk ${DRY_RUN ? 'akan dihapus' : 'berhasil dihapus'}`);
  if (DRY_RUN) console.log('   Hapus --dry-run untuk hapus sungguhan.');
}

main().catch(err => { console.error('❌ Error:', err); process.exit(1); });
