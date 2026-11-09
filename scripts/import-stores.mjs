/**
 * Script import data toko ke Firebase Firestore.
 * Jalankan SEKALI dari direktori bose-store/:
 *   node scripts/import-stores.mjs
 *
 * Butuh: dotenv, firebase-admin (sudah ada di dependencies)
 * Env vars dibaca dari .env.local
 */

import { readFileSync } from 'fs';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);

// Load .env.local
const envPath = new URL('../.env.local', import.meta.url).pathname;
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
  console.log('✅ .env.local berhasil dibaca');
} catch {
  console.warn('⚠️  .env.local tidak ditemukan — pastikan env vars sudah di-set manual');
}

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

// Data toko retail Bose Indonesia
// Untuk menambah atau mengedit toko, ubah array di bawah ini dan jalankan script lagi.
const stores = [
  {
    code: 'PLG',
    name: 'Palembang Indah Mall',
    floor: 'Upper Ground# UG 11B',
    address: 'Jl. Letkol Iskandar No.18, 24 Ilir, Kec. Bukit Kecil, Kota Palembang, Sumatera Selatan 30134',
    mapsLink: 'https://maps.app.goo.gl/yFvpDf2j9BphMzzR6',
    type: 'BRANCH',
  },
  {
    code: 'CPM',
    name: 'Centre Point Medan',
    floor: 'Lt. LG Unit 37A',
    address: 'Jl. Jawa No.8 Gang Buntu, Medan Timur, Kota Medan, Sumatera Utara 20231',
    mapsLink: 'https://maps.app.goo.gl/rcjXTQePQLCCrBDaA',
    type: 'BRANCH',
  },
  {
    code: 'DMB',
    name: 'Duta Mall Banjarmasin',
    floor: '1st Floor, Blok G 008B',
    address: 'Jl. A. Yani No.98, Melayu, Kec. Banjarmasin Tengah, Kota Banjarmasin, Kalimantan Selatan 70232',
    mapsLink: 'https://maps.app.goo.gl/WxYU3roxJt2NtqoQA',
    type: 'BRANCH',
  },
  {
    code: 'BPN',
    name: 'Pentacity Mall',
    floor: 'Lt. UG#26 Skybridge',
    address: 'Komp. Balikpapan Superblock Jl. Jendral Sudirman No.47, Gn. Bahagia, Balikpapan, Kalimantan Timur 76114',
    mapsLink: 'https://maps.app.goo.gl/dDugTGaqVHPEQX9q7',
    type: 'BRANCH',
  },
  {
    code: 'TSM',
    name: 'Trans Studio Mall',
    floor: 'Ground Floor, unit G-90C',
    address: 'Jl. Metro Tj. Bunga, Maccini Sombala, Kec. Tamalate, Kota Makassar, Sulawesi Selatan 90224',
    mapsLink: 'https://maps.app.goo.gl/49z7W7DpXtA4WxnU8',
    type: 'BRANCH',
  },
  {
    code: 'MTS',
    name: 'Manado Town Square',
    floor: 'Ground Floor - 55',
    address: 'Jl. Piere Tendean, Sario Utara, Kota Manado 95114',
    mapsLink: 'https://maps.app.goo.gl/n2hFVFwkPS6eDpUq6',
    type: 'BRANCH',
  },
  {
    code: 'CANGGU',
    name: 'Canggu',
    floor: '-',
    address: 'Jl. Tanah Barak No.59, Canggu, Kec. Kuta Utara, Kabupaten Badung, Bali 80361',
    mapsLink: 'https://maps.app.goo.gl/LQLC1uqpLnGC4hQ16',
    type: 'BRANCH',
  },
  {
    code: 'MBG',
    name: 'Mall Bali Galeria',
    floor: 'Lantai 2 Blok 2c-82',
    address: 'Jl. Bypass Ngurah Rai No.82 Lt.2, Blok 2C, Kuta, Badung Regency, Bali 80361',
    mapsLink: 'https://maps.app.goo.gl/ww73zcHXq6Lu33Sw5',
    type: 'BRANCH',
  },
  {
    code: 'TP4',
    name: 'Tunjungan Plaza 4',
    floor: 'Level 3',
    address: 'Jl. Jenderal Basuki Rachmat No.8-12, Kedungdoro, Tegalsari, Surabaya, East Java 60261',
    mapsLink: 'https://maps.app.goo.gl/DmWexmv67JsRCEmT6',
    type: 'BRANCH',
  },
  {
    code: 'PKW',
    name: 'Pakuwon Mall Surabaya',
    floor: 'Lantai 1',
    address: 'Jl. Pakuwon Trade Center No.2, Lontar, Kec. Wiyung, Surabaya, Jawa Timur 60227',
    mapsLink: 'https://maps.app.goo.gl/CHtm1r7ngevsqDYb9',
    type: 'BRANCH',
  },
  {
    code: 'DPM',
    name: 'DP Mall Semarang',
    floor: 'Lantai 1 unit 77',
    address: 'Jl. Pemuda No.155, Sekayu, Semarang Tengah, Kota Semarang 50132',
    mapsLink: 'https://maps.app.goo.gl/bEoQ4p9C1HconFJj8',
    type: 'BRANCH',
  },
  {
    code: 'PIK',
    name: 'Pantai Indah Kapuk',
    floor: '-',
    address: 'Ruko Golf Island Theme Park, Jl. Pantai Indah Kapuk No.179, Kapuk Muara, Kecamatan Penjaringan, Jakarta Utara 14460',
    mapsLink: 'https://maps.app.goo.gl/3ozS2irkocJn3VYB6',
    type: 'BRANCH',
  },
  {
    code: 'LMP',
    name: 'Lippo Mall Puri',
    floor: 'Upper Ground Floor, Unit UG-61',
    address: 'Jl. Puri Indah Raya CBD Puri Indah Blok U1, RT.3/RW.2, Kembangan Sel., Kec. Kembangan, Kota Jakarta Barat 11610',
    mapsLink: 'https://maps.app.goo.gl/wa5zL8HrUzcTGyBs9',
    type: 'BRANCH',
  },
  {
    code: 'PIM',
    name: 'Pondok Indah Mall',
    floor: 'LT 1, South Skywalk No. S 114',
    address: 'Jl. Metro Indah Kaveling IV, RT.1/RW.16, Pondok Indah, Kec. Kebayoran Lama, Kota Jakarta Selatan 12310',
    mapsLink: 'https://maps.app.goo.gl/KbraFoTnXU1Y6wbr7',
    type: 'BRANCH',
  },
  {
    code: 'PS',
    name: 'Plaza Senayan',
    floor: 'Level 3',
    address: 'Jl. Asia Afrika No.8 RT.1/RW.3, Gelora, Tanah Abang, Jakarta Pusat 10270',
    mapsLink: 'https://maps.app.goo.gl/umwoSLYZ5P2d7yTZ6',
    type: 'BRANCH',
  },
  {
    code: 'PP',
    name: 'Pacific Place',
    floor: 'Level 2',
    address: 'Jl. Jenderal Sudirman No.67 Lt-2, RT.5/RW.3, Senayan, Kec. Kebayoran Baru, Kota Jakarta Selatan 12190',
    mapsLink: 'https://maps.app.goo.gl/zChpiJqj3iwK1EiA7',
    type: 'BRANCH',
  },
  {
    code: 'GI',
    name: 'Grand Indonesia',
    floor: 'East Mall Lantai 3A No. 20',
    address: 'Jl. MH Thamrin No.1, RT.1/RW.5, Menteng, Kec. Menteng, Kota Jakarta Pusat 10310',
    mapsLink: 'https://maps.app.goo.gl/RRujXRD9M887H3zaA',
    type: 'BRANCH',
  },
  {
    code: 'MOI',
    name: 'Mall Of Indonesia',
    floor: 'Lt. GF Unit GF-D23',
    address: 'Jl. Boulevard Bar. Raya No.12, RT.18/RW.8, Klp. Gading Bar., Kec. Klp. Gading, Jakarta 14240',
    mapsLink: 'https://maps.app.goo.gl/6VK7rUwXWmpDaq5g8',
    type: 'BRANCH',
  },
  {
    code: 'JGC',
    name: 'Aeon Mall Jakarta Garden City',
    floor: 'Lt. GF 25',
    address: 'Aeon Mall, GF 25, Jl. Jkt Garden City Boulevard No.1, RT.8/RW.6, Cakung Tim., Kec. Cakung, Kota Jakarta Timur 13910',
    mapsLink: 'https://maps.app.goo.gl/y2SUWmB5uVnRPM43A',
    type: 'BRANCH',
  },
  {
    code: 'SMB',
    name: 'Summarecon Mall Bekasi 2',
    floor: 'Lt. 1 unit 1F-245',
    address: 'Jl. Boulevard Ahmad Yani No.Blok M, RT.006/RW.002, Marga Mulya, Kec. Bekasi Utara, Kota Bekasi, Jawa Barat 17142',
    mapsLink: 'https://maps.app.goo.gl/NfPbndiZtvWf2BYv7',
    type: 'BRANCH',
  },
];

async function importStores() {
  console.log(`\n📦 Memulai import ${stores.length} toko ke Firestore collection "stores"...\n`);

  const batch = db.batch();

  for (const store of stores) {
    const docId = store.code.toLowerCase();
    const ref = db.collection('stores').doc(docId);
    batch.set(ref, store, { merge: true });
    console.log(`  ✔ ${docId.padEnd(10)} → ${store.name}`);
  }

  await batch.commit();
  console.log(`\n✅ Import selesai! ${stores.length} dokumen berhasil ditulis ke Firestore.\n`);
  process.exit(0);
}

importStores().catch((err) => {
  console.error('❌ Import gagal:', err);
  process.exit(1);
});
