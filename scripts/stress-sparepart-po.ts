/**
 * Verification & stress tests for sparepartPo helpers + read-only Firestore check
 * confirming the imported PO 2607-001 records, master sparepart sync, and restock logs.
 *
 * Run:
 *   npx tsx scripts/stress-sparepart-po.ts
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'fs';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';
import * as XLSX from 'xlsx';
import { cert, getApps, initializeApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import {
  formatDateShortID,
  formatNextPONumber,
  inferProductCategory,
  isActivePOStatus,
  matchServiceProduct,
  matchSparepartRecord,
  normalizePOStatus,
  parseExcelDateToYMD,
  parsePartNumberTokens,
  parsePOExcelRows,
  sanitizePartDocId,
  type ServiceProductItem,
  type SparepartMasterItem,
} from '../src/lib/sparepartPo';

const __dir = dirname(fileURLToPath(import.meta.url));

function runHelperUnitTests() {
  console.log('1) Testing status normalization & active flags...');
  assert.equal(normalizePOStatus('DRAFT'), 'DRAFT');
  assert.equal(normalizePOStatus('draft'), 'DRAFT');
  assert.equal(normalizePOStatus('APPROVED'), 'ORDERED');
  assert.equal(normalizePOStatus('ON ORDER'), 'ORDERED');
  assert.equal(normalizePOStatus('SEBAGIAN'), 'PARTIAL');
  assert.equal(normalizePOStatus('partial'), 'PARTIAL');
  assert.equal(normalizePOStatus('DITERIMA'), 'RECEIVED');
  assert.equal(normalizePOStatus('DONE'), 'RECEIVED');
  assert.equal(normalizePOStatus('Received'), 'RECEIVED');
  assert.equal(normalizePOStatus('BATAL'), 'CANCELLED');
  assert.equal(normalizePOStatus('unknown_status'), 'DRAFT');
  assert.equal(isActivePOStatus('ORDERED'), true);
  assert.equal(isActivePOStatus('PARTIAL'), true);
  assert.equal(isActivePOStatus('RECEIVED'), false);
  assert.equal(isActivePOStatus('CANCELLED'), false);

  console.log('2) Testing date parsing & formatting...');
  assert.equal(parseExcelDateToYMD('2026-11-13'), '2026-11-13');
  assert.equal(parseExcelDateToYMD('13 Nov 2026'), '2026-11-13');
  assert.equal(parseExcelDateToYMD('13/11/2026'), '2026-11-13');
  assert.equal(parseExcelDateToYMD(''), '');
  assert.equal(formatDateShortID('2026-11-13'), '13 Nov 2026');
  assert.equal(formatDateShortID(''), '—');

  console.log('3) Testing PO numbering & SKU tokenization...');
  const fixedNow = new Date('2026-11-18T10:00:00Z');
  assert.equal(formatNextPONumber([], fixedNow), '2611-001');
  assert.equal(
    formatNextPONumber([{ poNumber: '2611-001' }, { poNumber: '2611-004' }, { poNumber: '2607-001' }], fixedNow),
    '2611-005'
  );
  assert.equal(sanitizePartDocId('763580-001S / 763580-003S'), '763580_001S_763580_003S');
  assert.deepEqual(
    parsePartNumberTokens('740558-0010 -> 886037-001S (new)'),
    ['740558-0010', '886037-001S']
  );

  console.log('4) Testing sparepart & service product matching + category inference...');
  const masterSample: SparepartMasterItem[] = [
    { id: '763580_001S_763580_003S', partNumber: '763580-001S / 763580-003S', name: 'Cushion QC 35 II', brand: 'Bose' },
    { id: '886037_001S', partNumber: '740558-0010 -> 886037-001S (new)', name: 'Power Supply S1', brand: 'Bose' },
  ];
  assert.equal(
    matchSparepartRecord('763580-003S', '', masterSample)?.id,
    '763580_001S_763580_003S'
  );
  assert.equal(
    matchSparepartRecord('886037-001S', '', masterSample)?.id,
    '886037_001S'
  );
  assert.equal(
    matchSparepartRecord('', 'Cushion QC 35 II', masterSample)?.id,
    '763580_001S_763580_003S'
  );

  const productsSample: ServiceProductItem[] = [
    { id: 'p_bma', name: 'BOSE MUSIC AMPLIFIER', brand: 'Bose', category: 'CE' },
    { id: 'p_s1p', name: 'BOSE S1 PRO+', brand: 'Bose', category: 'PRO' },
    { id: 'p_qcu', name: 'BOSE QUIETCOMFORT ULTRA HEADPHONES', brand: 'Bose' },
    { id: 'p_bes878', name: 'Breville Barista Pro', brand: 'Breville' },
  ];
  const mBma = matchServiceProduct('BMA', 'Bose', productsSample);
  assert.equal(mBma.product?.id, 'p_bma');
  assert.equal(mBma.category, 'CE');

  const mS1 = matchServiceProduct('S1 PRO +', 'Bose', productsSample);
  assert.equal(mS1.product?.id, 'p_s1p');
  assert.equal(mS1.category, 'PRO');

  const mQcu = matchServiceProduct('QC ULTRA', 'Bose', productsSample);
  assert.equal(mQcu.product?.id, 'p_qcu');
  assert.equal(mQcu.category, 'CE');

  assert.equal(inferProductCategory('S1 Pro +', 'Bose', ''), 'PRO');
  assert.equal(inferProductCategory('Barista Touch', 'Breville', ''), 'Breville');

  console.log('5) Testing flat export round-trip parsePOExcelRows...');
  const flatRows: unknown[][] = [
    [
      'NO',
      'NO PO',
      'SKU',
      'NAMA PRODUK',
      'RELATED PRODUK',
      'PRODUK KATEGORI',
      'QTY REQUEST',
      'MODAL',
      'HARGA JUAL',
      'STATUS',
      'TANGGAL REQUEST',
      'REQ BY',
      'SUPPLIER',
      'NOTE',
      'ARRIVAL QTY',
      'ARRIVAL DATE',
      'HS CODE',
    ],
    [1, '2611-002', '851341-0112', 'TWEETER S1 PRO+', 'S1 Pro +', 'PRO', 5, 'Rp 450.000', 750000, 'Sebagian', '2026-11-10', 'SULAEMAN', 'Bose', 'Urgent', 2, '2026-11-18', '85182990'],
    [2, '2611-002', '761979-1018', 'CUSHION KIT', 'QC Ultra', 'CE', 10, 120000, 250000, 'Ordered', '2026-11-10', 'GUDANG', 'Bose', '', 0, '', ''],
  ];
  const flatParsed = parsePOExcelRows(flatRows, { defaultPoNumber: 'FALLBACK' });
  assert.equal(flatParsed.items.length, 2);
  assert.equal(flatParsed.items[0].poNumber, '2611-002');
  assert.equal(flatParsed.items[0].status, 'PARTIAL');
  assert.equal(flatParsed.items[0].arrivalQty, 2);
  assert.equal(flatParsed.items[0].arrivalDate, '2026-11-18');
  assert.equal(flatParsed.items[0].costPrice, 450000);
  assert.equal(flatParsed.items[0].sellingPrice, 750000);
  assert.equal(flatParsed.items[0].hsCode, '85182990');
  assert.equal(flatParsed.items[1].status, 'ORDERED');

  console.log('6) Testing real /home/fahrezy/Downloads/2607-001.xlsx parsing...');
  const excelPath = '/home/fahrezy/Downloads/2607-001.xlsx';
  const wb = XLSX.readFile(excelPath);
  const firstSheet = wb.Sheets[wb.SheetNames[0]];
  const sheetRows: unknown[][] = XLSX.utils.sheet_to_json(firstSheet, {
    header: 1,
    defval: '',
    raw: false,
  });
  const realParsed = parsePOExcelRows(sheetRows, { defaultPoNumber: '2607-001' });
  assert.equal(realParsed.poNumberFromMeta, '2607-001');
  assert.equal(realParsed.arrivalDateFromMeta, '2026-11-13');
  assert.equal(realParsed.items.length, 24);
  for (const item of realParsed.items) {
    assert.equal(item.poNumber, '2607-001');
    assert.equal(item.status, 'RECEIVED');
    assert.equal(item.arrivalQty, item.requestQty);
    assert.equal(item.arrivalDate, '2026-11-13');
    assert.ok(item.sku.length > 0);
    assert.ok(item.sparepartName.length > 0);
  }
  console.log('   All helper & Excel unit tests passed!');
}

async function runReadOnlyFirestoreCheck() {
  console.log('7) Running read-only Firestore verification check for PO 2607-001...');
  const envPath = join(__dir, '../.env.local');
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

  if (!getApps().length) {
    initializeApp({
      credential: cert({
        projectId: process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID,
        clientEmail: process.env.FIREBASE_CLIENT_EMAIL,
        privateKey: process.env.FIREBASE_PRIVATE_KEY?.replace(/\\n/g, '\n'),
      }),
    });
  }
  const db = getFirestore();

  const poSnap = await db.collection('sparepart_po').where('poNumber', '==', '2607-001').get();
  assert.equal(poSnap.size, 24, `Expected 24 PO docs for 2607-001, got ${poSnap.size}`);

  let proCount = 0;
  let ceCount = 0;
  for (const doc of poSnap.docs) {
    const d = doc.data();
    assert.equal(d.status, 'RECEIVED');
    assert.equal(d.arrivalDate, '2026-11-13');
    assert.ok(d.arrivalQty > 0, `Expected arrivalQty > 0 for ${d.sku}`);
    assert.ok(d.sparepartId, `Missing sparepartId link on PO doc ${doc.id}`);
    if (d.productCategory === 'PRO') proCount++;
    if (d.productCategory === 'CE') ceCount++;
  }

  const newSkus = ['851341_0112', '761979_1018', '869441_0010', '868338_001S', '124894_1004'];
  for (const id of newSkus) {
    const sp = await db.collection('spareparts').doc(id).get();
    assert.ok(sp.exists, `Expected newly created sparepart doc ${id} to exist`);
    const stock = Number(sp.data()?.stock ?? 0);
    assert.ok(stock > 0, `Expected stock > 0 on ${id}, got ${stock}`);
  }

  const multiTokenDoc = await db.collection('spareparts').doc('763580_001S_763580_003S').get();
  assert.ok(multiTokenDoc.exists, 'Expected multi-token sparepart 763580_001S_763580_003S to exist');

  const logSnap = await db
    .collection('sparepart_usage_log')
    .where('poNumber', '==', '2607-001')
    .get();
  assert.equal(logSnap.size, 24, `Expected 24 WAREHOUSE_RESTOCK logs for 2607-001, got ${logSnap.size}`);
  for (const log of logSnap.docs) {
    assert.equal(log.data().source, 'WAREHOUSE_RESTOCK');
  }

  console.log(
    `   Verified Firestore: ${poSnap.size} PO docs (CE=${ceCount}, PRO=${proCount}), 5 new SKUs + multi-token SKU present, ${logSnap.size} WAREHOUSE_RESTOCK logs intact.`
  );
}

async function main() {
  runHelperUnitTests();
  await runReadOnlyFirestoreCheck();
  console.log('ALL SPAREPART PO STRESS & FIRESTORE CHECKS PASSED!');
}

main().catch(err => {
  console.error('STRESS TEST FAILED:', err);
  process.exit(1);
});
