/**
 * Import PO Sparepart Excel (mis. /home/fahrezy/Downloads/2607-001.xlsx) ke Firestore.
 *
 * Dry-run:
 *   npx tsx scripts/import-po-excel.ts --dry-run /home/fahrezy/Downloads/2607-001.xlsx
 *
 * Execute:
 *   npx tsx scripts/import-po-excel.ts /home/fahrezy/Downloads/2607-001.xlsx
 */
import { readFileSync } from 'fs';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';
import * as XLSX from 'xlsx';
import { cert, getApps, initializeApp } from 'firebase-admin/app';
import { FieldValue, getFirestore, Timestamp } from 'firebase-admin/firestore';
import {
  matchServiceProduct,
  matchSparepartRecord,
  normalizePOStatus,
  parsePOExcelRows,
  sanitizePartDocId,
  type POArrivalEntry,
} from '../src/lib/sparepartPo';

const __dir = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const DRY_RUN = args.includes('--dry-run');
const NO_STOCK = args.includes('--no-stock');
const filePath =
  args.find(a => !a.startsWith('--')) || '/home/fahrezy/Downloads/2607-001.xlsx';

// Load .env.local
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

async function main() {
  console.log(`📄 Reading ${filePath} (DRY_RUN=${DRY_RUN}, APPLY_STOCK=${!NO_STOCK})`);
  const wb = XLSX.readFile(filePath);
  const fallbackPo = filePath.split('/').pop()?.replace(/\.(xlsx?|csv)$/i, '') || '';

  const parsedItems = [];
  for (const sheetName of wb.SheetNames) {
    const rows: any[][] = XLSX.utils.sheet_to_json(wb.Sheets[sheetName], {
      header: 1,
      defval: '',
      raw: false,
    });
    const res = parsePOExcelRows(rows, { defaultPoNumber: fallbackPo });
    parsedItems.push(...res.items);
  }

  console.log(`✅ Parsed ${parsedItems.length} rows.`);

  const [spSnap, prodSnap, existingPoSnap] = await Promise.all([
    db.collection('spareparts').get(),
    db.collection('service_products').get(),
    db.collection('sparepart_po').get(),
  ]);

  const allSpareparts: any[] = spSnap.docs.map(d => ({ id: d.id, ...d.data() }));
  const existingSpIds = new Set(spSnap.docs.map(d => d.id));
  const allProducts: any[] = prodSnap.docs.map(d => ({ id: d.id, ...d.data() }));
  const existingKeys = new Set(
    existingPoSnap.docs.map(d => {
      const x = d.data();
      return `${String(x.poNumber || '').trim().toLowerCase()}::${String(x.sku || x.sparepartName || '').trim().toLowerCase()}`;
    })
  );

  let batch = db.batch();
  let opsInBatch = 0;
  const commitIfFull = async () => {
    if (!DRY_RUN && opsInBatch >= 380) {
      await batch.commit();
      batch = db.batch();
      opsInBatch = 0;
    }
  };

  let imported = 0;
  let skipped = 0;
  let createdParts = 0;
  let updatedStock = 0;
  const nowIso = new Date().toISOString();

  for (const row of parsedItems) {
    const dedupeKey = `${row.poNumber.toLowerCase()}::${(row.sku || row.sparepartName).toLowerCase()}`;
    if (row.poNumber && existingKeys.has(dedupeKey)) {
      console.log(`⏭️  SKIP duplicate: ${row.poNumber} / ${row.sku}`);
      skipped++;
      continue;
    }
    if (row.poNumber) existingKeys.add(dedupeKey);

    const matchedSp = matchSparepartRecord(row.sku, row.sparepartName, allSpareparts);
    const prodMatch = row.relatedProduct
      ? matchServiceProduct(row.relatedProduct, row.brand, allProducts)
      : { product: null, resolvedName: '', category: '' };

    let relatedProductId = String(matchedSp?.productId || prodMatch.product?.id || '').trim();
    let relatedProduct = String(
      (relatedProductId && allProducts.find(p => p.id === relatedProductId)?.name) ||
        prodMatch.resolvedName ||
        matchedSp?.relatedProduct ||
        row.relatedProduct ||
        ''
    ).trim();
    let productCategory = String(
      row.productCategory ||
        (relatedProductId && allProducts.find(p => p.id === relatedProductId)?.category) ||
        matchedSp?.category ||
        prodMatch.category ||
        ''
    ).trim();

    const willAddStock = !NO_STOCK && row.arrivalQty > 0;
    let sparepartId = matchedSp?.id || '';

    if (!matchedSp) {
      const candidateId = row.sku ? sanitizePartDocId(row.sku) : '';
      const newRef =
        candidateId && !existingSpIds.has(candidateId)
          ? db.collection('spareparts').doc(candidateId)
          : db.collection('spareparts').doc();
      sparepartId = newRef.id;
      existingSpIds.add(sparepartId);
      const newPart = {
        name: row.sparepartName,
        partNumber: row.sku,
        brand: row.brand,
        productId: relatedProductId,
        relatedProduct,
        category: productCategory,
        stock: willAddStock ? row.arrivalQty : 0,
        unlimitedStock: false,
        defaultCoaId: '',
        price: row.sellingPrice,
        costPrice: row.costPrice,
        hsCode: row.hsCode,
        ...(row.poNumber ? { lastPoNumber: row.poNumber } : {}),
        ...(row.arrivalDate ? { lastArrivalDate: row.arrivalDate } : {}),
        ...(row.arrivalQty > 0 ? { lastArrivalQty: row.arrivalQty } : {}),
        createdAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
        lastUpdatedBy: 'Excel Import',
      };
      if (!DRY_RUN) {
        batch.set(newRef, newPart);
        opsInBatch++;
        await commitIfFull();
      }
      allSpareparts.push({ id: sparepartId, ...newPart });
      createdParts++;
      if (willAddStock) updatedStock++;
    } else {
      const spUpdates: Record<string, any> = {};
      if (!matchedSp.category && productCategory) spUpdates.category = productCategory;
      if (!matchedSp.productId && relatedProductId) spUpdates.productId = relatedProductId;
      if (!matchedSp.relatedProduct && relatedProduct) spUpdates.relatedProduct = relatedProduct;
      if (willAddStock && !matchedSp.unlimitedStock) {
        spUpdates.stock = FieldValue.increment(row.arrivalQty);
        spUpdates.lastPoNumber = row.poNumber;
        if (row.arrivalDate) spUpdates.lastArrivalDate = row.arrivalDate;
        spUpdates.lastArrivalQty = row.arrivalQty;
        spUpdates.updatedAt = FieldValue.serverTimestamp();
        spUpdates.lastUpdatedBy = 'Excel Import';
        updatedStock++;
      }
      if (!DRY_RUN && Object.keys(spUpdates).length > 0) {
        batch.update(db.collection('spareparts').doc(sparepartId), spUpdates);
        opsInBatch++;
        await commitIfFull();
      }
    }

    const arrivals: POArrivalEntry[] =
      row.arrivalQty > 0
        ? [
            {
              qty: row.arrivalQty,
              date: row.arrivalDate || nowIso.slice(0, 10),
              note: `Import Excel PO ${row.poNumber}`,
              receivedBy: 'Excel Import',
              recordedAt: nowIso,
            },
          ]
        : [];

    const poRef = db.collection('sparepart_po').doc();
    const status = normalizePOStatus(row.status);

    console.log(
      `${matchedSp ? 'LINK' : 'NEW '} | PO=${row.poNumber} | SKU=${row.sku} | ${row.sparepartName} | Rel=${relatedProduct || '-'} (${productCategory || '-'}) | Req=${row.requestQty} | Arr=${row.arrivalQty} (${row.arrivalDate}) | ReqBy=${row.requestedBy}`
    );

    if (!DRY_RUN) {
      batch.set(poRef, {
        poNumber: row.poNumber,
        sparepartId,
        sku: row.sku,
        sparepartName: row.sparepartName,
        brand: row.brand,
        relatedProductId,
        relatedProduct,
        productCategory,
        requestQty: row.requestQty,
        unit: row.unit,
        costPrice: row.costPrice,
        sellingPrice: row.sellingPrice,
        status,
        requestDate: row.requestDate,
        requestedBy: row.requestedBy,
        supplier: row.supplier,
        note: row.note,
        arrivalQty: row.arrivalQty,
        arrivalDate: row.arrivalDate,
        arrivals,
        hsCode: row.hsCode,
        stockSynced: willAddStock,
        createdAt: row.arrivalDate ? `${row.arrivalDate}T09:00:00.000Z` : nowIso,
        createdBy: 'Excel Import',
        updatedAt: nowIso,
      });
      opsInBatch++;
      await commitIfFull();

      if (willAddStock) {
        const parsedLogDate = row.arrivalDate ? new Date(`${row.arrivalDate}T09:00:00+07:00`) : null;
        const logDate =
          parsedLogDate && !isNaN(parsedLogDate.getTime())
            ? Timestamp.fromDate(parsedLogDate)
            : FieldValue.serverTimestamp();
        batch.set(db.collection('sparepart_usage_log').doc(), {
          sparepartId,
          sparepartName: row.sparepartName,
          partNumber: row.sku,
          brand: row.brand,
          quantity: row.arrivalQty,
          actionType: 'RESTOCK',
          source: 'WAREHOUSE_RESTOCK',
          poId: poRef.id,
          poNumber: row.poNumber,
          supplier: row.supplier,
          arrivalDate: row.arrivalDate,
          note: `Kedatangan PO ${row.poNumber} (+${row.arrivalQty} pcs)${row.requestedBy ? ` · Req: ${row.requestedBy}` : ''}`,
          approvedBy: 'Excel Import',
          approvedByUid: 'system',
          usedAt: logDate,
        });
        opsInBatch++;
        await commitIfFull();
      }
    }

    imported++;
  }

  if (!DRY_RUN && opsInBatch > 0) {
    await batch.commit();
  }

  console.log(
    `\n🎉 Done (DRY_RUN=${DRY_RUN}): imported=${imported}, skipped=${skipped}, newSpareparts=${createdParts}, stockUpdated=${updatedStock}`
  );
  process.exit(0);
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
