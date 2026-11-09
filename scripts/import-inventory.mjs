/**
 * Script bulk import inventory (serial numbers) ke Firestore.
 *
 * CARA PAKAI:
 *   1. Simpan data inventaris ke: scripts/inventory.tsv
 *      Format tiap baris: SN<TAB>Nama Produk<TAB>QTY<TAB>SiteCode
 *      (sama persis seperti data dari Excel/ERP)
 *
 *   2. Jalankan dry-run dulu untuk preview tanpa nulis ke DB:
 *         node scripts/import-inventory.mjs --dry-run
 *
 *   3. Kalau mapping sudah benar, jalankan tanpa flag:
 *         node scripts/import-inventory.mjs
 *
 * NOTE: Produk yang tidak bisa di-match otomatis akan dicetak di akhir
 * sebagai UNMATCHED. Tambahkan mapping manual di MANUAL_PRODUCT_MAP di bawah.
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
  console.log('✅ .env.local loaded');
} catch {
  console.warn('⚠️  .env.local tidak ditemukan, pastikan env vars sudah di-set');
}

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

// ─── Sanity Client ───────────────────────────────────────────────────────────
const SANITY_PROJECT_ID = process.env.NEXT_PUBLIC_SANITY_PROJECT_ID || '5ngxi1b8';
const SANITY_DATASET = process.env.NEXT_PUBLIC_SANITY_DATASET || 'production';
const SANITY_TOKEN = process.env.SANITY_API_TOKEN;

async function querySanity(groq) {
  const url = `https://${SANITY_PROJECT_ID}.api.sanity.io/v2024-01-01/data/query/${SANITY_DATASET}?query=${encodeURIComponent(groq)}`;
  const res = await fetch(url, SANITY_TOKEN ? { headers: { Authorization: `Bearer ${SANITY_TOKEN}` } } : {});
  const json = await res.json();
  if (!res.ok) throw new Error(`Sanity error: ${JSON.stringify(json)}`);
  return json.result;
}

// ─── Warna: mapping dari nama vendor → colorName Sanity ─────────────────────
// Tulis dari yang TERPANJANG dulu (greedy match dari kanan nama produk)
const COLOR_PATTERNS = [
  ['DIAMOND 60TH EDITION',    'Diamond 60th Edition'],
  ['SUNSET IRIDESCENT',       'Sunset Iridescent'],
  ['MOONSTONE BLUE',          'Moonstone Blue'],
  ['DRIFTWOOD SAND',          'Driftwood Sand'],
  ['MIDNIGHT VIOLET',         'Midnight Violet'],
  ['DESERT GOLD',             'Desert Gold'],
  ['CITRUS YELLOW',           'Citrus Yellow'],
  ['CHILLED LILAC',           'Chilled Lilac'],
  ['TWILIGHT BLUE',           'Twilight Blue'],
  ['ALPINE SAGE',             'Alpine Sage'],
  ['WHITE SMOKE',             'White Smoke'],
  ['WHT SMOKE',               'White Smoke'],
  ['PETAL PINK',              'Petal Pink'],
  ['STONE BLUE',              'Stone Blue'],
  ['BLUE DUSK',               'Blue Dusk'],
  ['SANDSTONE',               'Sandstone'],
  ['MOONSTONE',               'Moonstone'],
  ['DEEP PLUM',               'Deep Plum'],
  ['BLACK',                   'Black'],
  ['WHITE',                   'White'],
  ['BLK',                     'Black'],
  ['WHT',                     'White'],
];

function extractColor(productName) {
  const upper = productName.toUpperCase();
  for (const [pattern, colorName] of COLOR_PATTERNS) {
    if (upper.includes(pattern)) return colorName;
  }
  return null;
}

// ─── Fuzzy product name matching ─────────────────────────────────────────────
// Kata-kata yang diabaikan saat matching (kode teknis, voltase, region)
const IGNORE_WORDS = new Set([
  'BOSE', 'CE', '230V', '220V', '5V', 'EU', 'WW', 'BT', 'SPKR', 'WRLS',
  'SINGLE', 'PAIR', 'PORTABLE', 'SPEAKER', 'WIRELESS', 'SYSTEM',
  'MOUNT', 'CEILING', 'CHARGING', 'CRADLE', 'TRAVEL', 'BAG',
  '1', '2',
]);

function tokenize(name) {
  return name
    .toUpperCase()
    .replace(/[,\-\/\.]/g, ' ')
    .split(/\s+/)
    .filter(t => t.length > 1 && !IGNORE_WORDS.has(t));
}

function similarity(a, b) {
  const ta = new Set(tokenize(a));
  const tb = new Set(tokenize(b));
  let overlap = 0;
  for (const t of ta) if (tb.has(t)) overlap++;
  return overlap / Math.max(ta.size, tb.size, 1);
}

// ─── MANUAL_PRODUCT_MAP ───────────────────────────────────────────────────────
// Tambahkan di sini kalau ada produk yang tidak ter-match otomatis.
// Key = nama produk dari inventory (persis), Value = { productId, colorName }
// Contoh:
// 'BOSE CE BASS MODULE 500, 230V, BLK, EU': { productId: 'abc123sanityId', colorName: 'Black' },
const MANUAL_PRODUCT_MAP = {
  // null = sengaja skip (produk tidak ada di Sanity / accessory)
  'BOSE SMART SOUNDBAR,BLK,220V,EU': { productId: '5vcheZYr4uqdgSr8ff0Owt', colorName: 'Black' },
  'Ultra Open Earbuds Charging Cover Black': null, // accessory cover, bukan earbuds
};

// ─── Baca file TSV ───────────────────────────────────────────────────────────
const tsvPath = join(__dir, 'inventory.tsv');
let tsvContent;
try {
  tsvContent = readFileSync(tsvPath, 'utf8');
} catch {
  console.error('❌ File scripts/inventory.tsv tidak ditemukan!');
  console.error('   Simpan data inventory ke file tersebut, lalu jalankan lagi.');
  process.exit(1);
}

const rows = [];
for (const line of tsvContent.split('\n')) {
  const trimmed = line.trim();
  if (!trimmed) continue;
  const cols = trimmed.split('\t');
  if (cols.length < 4) continue;
  const sn = cols[0].trim();
  const productName = cols[1].trim();
  const site = cols[3].trim().toUpperCase();
  if (!sn || !productName || !site) continue;
  // Skip header row jika ada
  if (sn.toLowerCase() === 'sn' || sn.toLowerCase() === 'serial') continue;
  rows.push({ sn, productName, site });
}
console.log(`📦 ${rows.length} baris ditemukan di inventory.tsv`);

// ─── Main ────────────────────────────────────────────────────────────────────
async function main() {
  // 1. Fetch semua produk dari Sanity
  console.log('\n🔍 Mengambil produk dari Sanity...');
  const sanityProducts = await querySanity(`
    *[_type == "product"] {
      _id, name,
      variants[] { colorName }
    }
  `);
  console.log(`   ${sanityProducts.length} produk ditemukan di Sanity`);

  // 2. Map tiap baris ke (productId, colorName, storeId, sn)
  const matched = [];   // { sn, productId, productName, colorName, storeId }
  const unmatched = []; // { sn, productName, site }

  const uniqueNames = [...new Set(rows.map(r => r.productName))];
  const nameToMapping = new Map(); // productName → { productId, colorName }

  for (const name of uniqueNames) {
    // A. Cek manual map dulu (null = skip eksplisit)
    if (name in MANUAL_PRODUCT_MAP) {
      nameToMapping.set(name, MANUAL_PRODUCT_MAP[name]);
      continue;
    }

    // B. Extract warna dari nama
    const extractedColor = extractColor(name);

    // C. Cari product Sanity terbaik berdasarkan similarity
    let bestProduct = null;
    let bestScore = 0;
    for (const sp of sanityProducts) {
      const score = similarity(name, sp.name);
      if (score > bestScore) {
        bestScore = score;
        bestProduct = sp;
      }
    }

    if (!bestProduct || bestScore < 0.2) {
      nameToMapping.set(name, null); // unmatched
      continue;
    }

    // D. Cari colorName yang cocok dari Sanity variants
    const variants = bestProduct.variants?.map(v => v.colorName) || ['Standard'];
    let matchedColor = null;

    if (extractedColor) {
      // Cari exact match dulu (case-insensitive)
      matchedColor = variants.find(v => v.toLowerCase() === extractedColor.toLowerCase());
      // Kalau tidak ada, cari partial match
      if (!matchedColor) {
        matchedColor = variants.find(v =>
          v.toLowerCase().includes(extractedColor.toLowerCase()) ||
          extractedColor.toLowerCase().includes(v.toLowerCase())
        );
      }
    }

    // Kalau tidak ada match warna, pakai variant pertama (kalau cuma 1) atau null
    if (!matchedColor) {
      matchedColor = variants.length === 1 ? variants[0] : null;
    }

    if (!matchedColor) {
      console.warn(`   ⚠️  Warna tidak ditemukan: "${name}" → Sanity: "${bestProduct.name}" | Variants: ${variants.join(', ')}`);
      nameToMapping.set(name, null);
      continue;
    }

    nameToMapping.set(name, {
      productId: bestProduct._id,
      productName: bestProduct.name,
      colorName: matchedColor,
      score: bestScore,
    });
  }

  // 3. Kelompokkan hasil
  for (const row of rows) {
    const mapping = nameToMapping.get(row.productName);
    if (!mapping) {
      unmatched.push(row);
    } else {
      matched.push({
        sn: row.sn,
        productId: mapping.productId,
        productName: mapping.productName,
        colorName: mapping.colorName,
        storeId: row.site,
      });
    }
  }

  // 4. Print summary mapping
  console.log('\n📋 MAPPING PRODUK:');
  const mappingGroups = new Map();
  for (const [name, mapping] of nameToMapping.entries()) {
    const key = mapping ? `${mapping.productName} | ${mapping.colorName} (score: ${mapping.score?.toFixed(2)})` : '❌ UNMATCHED';
    if (!mappingGroups.has(key)) mappingGroups.set(key, []);
    mappingGroups.get(key).push(name);
  }
  for (const [target, sources] of mappingGroups.entries()) {
    console.log(`  ✓ ${target}`);
    for (const s of sources) console.log(`    ← "${s}"`);
  }

  if (unmatched.length > 0) {
    console.log(`\n❌ UNMATCHED (${unmatched.length} baris):`);
    const unmatchedNames = [...new Set(unmatched.map(r => r.productName))];
    for (const name of unmatchedNames) {
      const count = unmatched.filter(r => r.productName === name).length;
      console.log(`   "${name}" — ${count} SN`);
    }
    console.log('\n   ➜ Tambahkan ke MANUAL_PRODUCT_MAP di scripts/import-inventory.mjs');
  }

  console.log(`\n✅ ${matched.length} SN siap diimport | ❌ ${unmatched.length} SN tidak dikenali`);

  if (DRY_RUN) {
    console.log('\n🔍 DRY RUN — tidak ada yang ditulis ke Firestore.');
    console.log('   Hapus --dry-run untuk import sungguhan.');
    return;
  }

  if (matched.length === 0) {
    console.log('Tidak ada data untuk diimport.');
    return;
  }

  // 5. Tulis ke Firestore
  console.log('\n🚀 Menulis ke Firestore...');

  // Kelompokkan per (productId, storeId, colorName) untuk batch update
  const groups = new Map();
  for (const item of matched) {
    const key = `${item.productId}|${item.storeId}|${item.colorName}`;
    if (!groups.has(key)) groups.set(key, { ...item, sns: [] });
    groups.get(key).sns.push(item.sn);
  }

  let written = 0;
  let skipped = 0;

  for (const [key, group] of groups.entries()) {
    const productRef = db.collection('products').doc(group.productId);
    const productSnap = await productRef.get();

    const registryPath = `serialNumbersRegistry.${group.storeId}.${group.colorName}`;
    const existing = productSnap.exists
      ? (productSnap.data()?.serialNumbersRegistry?.[group.storeId]?.[group.colorName] || [])
      : [];

    const existingSNs = new Set(existing.map((e) => e.sn));
    const newEntries = group.sns
      .filter(sn => !existingSNs.has(sn))
      .map(sn => ({ sn, status: 'READY_FOR_SALE' }));

    skipped += group.sns.length - newEntries.length;

    if (newEntries.length === 0) continue;

    const updatedRegistry = [...existing, ...newEntries];
    await productRef.set(
      { [registryPath]: updatedRegistry },
      { merge: true }
    );

    written += newEntries.length;
    console.log(`   ✓ ${group.productName} | ${group.colorName} | ${group.storeId}: +${newEntries.length} SN`);
  }

  console.log(`\n🎉 Selesai! ${written} SN berhasil diimport, ${skipped} SN sudah ada (diskip).`);
}

main().catch(err => {
  console.error('❌ Error:', err);
  process.exit(1);
});
