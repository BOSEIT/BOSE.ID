import { NextResponse } from 'next/server';
import { FieldValue, Timestamp } from 'firebase-admin/firestore';
import { dbAdmin, verifyFirebaseToken } from '@/lib/firebaseAdmin';
import {
  matchServiceProduct,
  matchSparepartRecord,
  normalizePOStatus,
  sanitizePartDocId,
  type ParsedPOExcelRow,
  type POArrivalEntry,
  type ServiceProductItem,
  type SparepartMasterItem,
  type SparepartPOStatus,
} from '@/lib/sparepartPo';

async function authorizePOStaff(request: Request) {
  const user = await verifyFirebaseToken(request);
  if (!user) return null;
  const snap = await dbAdmin.collection('users').doc(user.uid).get();
  const u = snap.data();
  if (!u || u.isApproved === false) return null;
  const allowed =
    u.role === 'SUPERADMIN' ||
    u.role === 'ADMIN' ||
    !!u.permissions?.sparepartApproval ||
    !!u.permissions?.spareparts;
  if (!allowed) return null;
  return {
    uid: user.uid,
    email: user.email || '',
    name: u.fullName || u.firstName || user.email || 'Staff',
  };
}

function stripUndefined(obj: Record<string, unknown>) {
  return Object.fromEntries(Object.entries(obj).filter(([, v]) => v !== undefined));
}

function buildMasterSyncPayload(params: {
  costPrice?: number;
  sellingPrice?: number;
  hsCode?: string;
  productCategory?: string;
  relatedProductId?: string;
  relatedProduct?: string;
  actorName: string;
}) {
  const out: Record<string, unknown> = {
    updatedAt: FieldValue.serverTimestamp(),
    lastUpdatedBy: params.actorName,
  };
  if (typeof params.costPrice === 'number' && params.costPrice > 0) out.costPrice = params.costPrice;
  if (typeof params.sellingPrice === 'number' && params.sellingPrice > 0) out.price = params.sellingPrice;
  if (params.hsCode && params.hsCode.trim()) out.hsCode = params.hsCode.trim();
  if (params.productCategory && params.productCategory.trim()) out.category = params.productCategory.trim();
  if (params.relatedProductId !== undefined && params.relatedProductId !== '') {
    out.productId = params.relatedProductId;
  }
  if (params.relatedProduct !== undefined && params.relatedProduct !== '') {
    out.relatedProduct = params.relatedProduct;
  }
  return out;
}

export async function GET(request: Request) {
  const actor = await authorizePOStaff(request);
  if (!actor) return NextResponse.json({ error: 'Tidak punya akses PO Sparepart.' }, { status: 403 });

  const snap = await dbAdmin
    .collection('sparepart_po')
    .orderBy('createdAt', 'desc')
    .get();
  const items = snap.docs.map(d => ({ id: d.id, ...d.data() }));
  return NextResponse.json({ items });
}

export async function POST(request: Request) {
  const actor = await authorizePOStaff(request);
  if (!actor) return NextResponse.json({ error: 'Tidak punya izin mengelola PO Sparepart.' }, { status: 403 });

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: 'Body JSON tidak valid.' }, { status: 400 });
  }

  const action = String(body?.action || '');

  // ───────────────────────────────────────────────────────────────────────────
  // 1. CREATE BATCH (1 or multiple items under a shared PO Number)
  // ───────────────────────────────────────────────────────────────────────────
  if (action === 'create_batch') {
    const rawItems = (Array.isArray(body.items) ? body.items : []) as Array<Record<string, unknown>>;
    if (rawItems.length === 0) {
      return NextResponse.json({ error: 'Tambahkan minimal 1 item sparepart.' }, { status: 400 });
    }

    const poNumberInput = String(body.poNumber || '').trim();
    if (!poNumberInput) {
      return NextResponse.json({ error: 'Nomor PO wajib diisi.' }, { status: 400 });
    }

    const requestDate = String(body.requestDate || new Date().toISOString().slice(0, 10)).trim();
    const supplier = String(body.supplier || '').trim();
    const requestedBy = String(body.requestedBy || actor.name).trim();
    const batchStatus = normalizePOStatus(String(body.status || 'ORDERED'));
    const syncToMaster = body.syncToMaster !== false;

    const [spSnap, prodSnap] = await Promise.all([
      dbAdmin.collection('spareparts').get(),
      dbAdmin.collection('service_products').get(),
    ]);
    const allSpareparts: SparepartMasterItem[] = spSnap.docs.map(d => ({
      id: d.id,
      ...(d.data() as Omit<SparepartMasterItem, 'id'>),
    }));
    const existingSpIds = new Set(spSnap.docs.map(d => d.id));
    const allProducts: ServiceProductItem[] = prodSnap.docs.map(d => ({
      id: d.id,
      ...(d.data() as Omit<ServiceProductItem, 'id'>),
    }));

    const batch = dbAdmin.batch();
    const nowIso = new Date().toISOString();
    const createdIds: string[] = [];

    for (const item of rawItems) {
      const sku = String(item.sku || item.partNumber || '').trim();
      const sparepartName = String(item.sparepartName || item.name || '').trim();
      if (!sparepartName && !sku) continue;

      const brand = String(item.brand || (sku.toUpperCase().startsWith('SP') ? 'Breville' : 'Bose')).trim();
      const requestQty = Math.max(1, Math.floor(Number(item.requestQty) || 1));
      const costPrice = Math.max(0, Number(item.costPrice) || 0);
      const sellingPrice = Math.max(0, Number(item.sellingPrice) || 0);
      const hsCode = String(item.hsCode || '').trim();
      const note = String(item.note || '').trim();
      const unit = String(item.unit || 'PCS').trim();

      let matchedSp = item.sparepartId
        ? allSpareparts.find(s => s.id === item.sparepartId) || null
        : null;
      if (!matchedSp) {
        matchedSp = matchSparepartRecord(sku, sparepartName, allSpareparts);
      }

      let relatedProductId = String(item.relatedProductId || matchedSp?.productId || '').trim();
      let relatedProduct = String(item.relatedProduct || matchedSp?.relatedProduct || '').trim();
      let productCategory = String(item.productCategory || matchedSp?.category || '').trim();

      if (relatedProductId) {
        const prod = allProducts.find(p => p.id === relatedProductId);
        if (prod) {
          if (!relatedProduct) relatedProduct = prod.name || '';
          if (!productCategory && prod.category) productCategory = prod.category;
        }
      } else if (relatedProduct) {
        const prodMatch = matchServiceProduct(relatedProduct, brand, allProducts);
        if (prodMatch.product) {
          relatedProductId = prodMatch.product.id;
          relatedProduct = prodMatch.resolvedName;
        }
        if (!productCategory && prodMatch.category) productCategory = prodMatch.category;
      }

      let sparepartId = matchedSp?.id || '';
      if (!sparepartId) {
        const candidateId = sku ? sanitizePartDocId(sku) : '';
        const newRef =
          candidateId && !existingSpIds.has(candidateId)
            ? dbAdmin.collection('spareparts').doc(candidateId)
            : dbAdmin.collection('spareparts').doc();
        sparepartId = newRef.id;
        existingSpIds.add(sparepartId);
        const newPartDoc = {
          name: sparepartName || sku,
          partNumber: sku,
          brand,
          productId: relatedProductId,
          relatedProduct,
          category: productCategory,
          stock: 0,
          unlimitedStock: false,
          defaultCoaId: '',
          price: sellingPrice,
          costPrice,
          hsCode,
          createdAt: FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp(),
          lastUpdatedBy: actor.name,
        };
        batch.set(newRef, newPartDoc);
        allSpareparts.push({ id: sparepartId, ...newPartDoc });
      } else if (syncToMaster) {
        batch.update(
          dbAdmin.collection('spareparts').doc(sparepartId),
          buildMasterSyncPayload({
            costPrice,
            sellingPrice,
            hsCode,
            productCategory,
            relatedProductId: relatedProductId || undefined,
            relatedProduct: relatedProduct || undefined,
            actorName: actor.name,
          })
        );
      }

      // Sync category ke service_products jika kosong & sudah pilih CE/PRO
      if (relatedProductId && (productCategory === 'CE' || productCategory === 'PRO')) {
        const targetProd = allProducts.find(p => p.id === relatedProductId);
        if (targetProd && !targetProd.category) {
          batch.update(dbAdmin.collection('service_products').doc(relatedProductId), {
            category: productCategory,
          });
          targetProd.category = productCategory;
        }
      }

      const poRef = dbAdmin.collection('sparepart_po').doc();
      createdIds.push(poRef.id);
      batch.set(poRef, {
        poNumber: poNumberInput,
        sparepartId,
        sku: sku || matchedSp?.partNumber || '',
        sparepartName: sparepartName || matchedSp?.name || sku,
        brand,
        relatedProductId,
        relatedProduct,
        productCategory,
        requestQty,
        unit,
        costPrice,
        sellingPrice,
        status: batchStatus,
        requestDate,
        requestedBy: String(item.requestedBy || requestedBy).trim(),
        supplier,
        note,
        arrivalQty: 0,
        arrivalDate: '',
        arrivals: [],
        hsCode,
        stockSynced: false,
        createdAt: nowIso,
        createdBy: actor.email || actor.name,
        updatedAt: nowIso,
      });
    }

    if (createdIds.length === 0) {
      return NextResponse.json({ error: 'Tidak ada item valid untuk dibuatkan PO.' }, { status: 400 });
    }

    await batch.commit();
    return NextResponse.json({ success: true, count: createdIds.length, poNumber: poNumberInput, ids: createdIds });
  }

  // ───────────────────────────────────────────────────────────────────────────
  // 2. UPDATE ITEM (Edit PO row + optional sync back to Master Sparepart)
  // ───────────────────────────────────────────────────────────────────────────
  if (action === 'update_item') {
    const id = String(body.id || '').trim();
    if (!id) return NextResponse.json({ error: 'ID PO wajib ada.' }, { status: 400 });

    const poRef = dbAdmin.collection('sparepart_po').doc(id);
    const poSnap = await poRef.get();
    if (!poSnap.exists) return NextResponse.json({ error: 'Data PO tidak ditemukan.' }, { status: 404 });
    const current = poSnap.data()!;

    const requestQty = Math.max(1, Math.floor(Number(body.requestQty ?? current.requestQty) || 1));
    const arrivalQty = Math.max(0, Math.floor(Number(body.arrivalQty ?? current.arrivalQty) || 0));
    const arrivalDate = body.arrivalDate !== undefined ? String(body.arrivalDate || '').trim() : (current.arrivalDate || '');
    const costPrice = Math.max(0, Number(body.costPrice ?? current.costPrice) || 0);
    const sellingPrice = Math.max(0, Number(body.sellingPrice ?? current.sellingPrice) || 0);
    const hsCode = body.hsCode !== undefined ? String(body.hsCode || '').trim() : (current.hsCode || '');
    const sku = body.sku !== undefined ? String(body.sku || '').trim() : (current.sku || '');
    const sparepartName = body.sparepartName !== undefined ? String(body.sparepartName || '').trim() : (current.sparepartName || '');
    const relatedProductId = body.relatedProductId !== undefined ? String(body.relatedProductId || '').trim() : (current.relatedProductId || '');
    const relatedProduct = body.relatedProduct !== undefined ? String(body.relatedProduct || '').trim() : (current.relatedProduct || '');
    const productCategory = body.productCategory !== undefined ? String(body.productCategory || '').trim() : (current.productCategory || '');

    let nextStatus: SparepartPOStatus = body.status
      ? normalizePOStatus(String(body.status))
      : normalizePOStatus(current.status);
    if (!body.status && nextStatus !== 'CANCELLED' && nextStatus !== 'DRAFT') {
      if (arrivalQty >= requestQty) nextStatus = 'RECEIVED';
      else if (arrivalQty > 0) nextStatus = 'PARTIAL';
      else nextStatus = 'ORDERED';
    }

    const updateFields = stripUndefined({
      poNumber: body.poNumber !== undefined ? String(body.poNumber).trim() : current.poNumber,
      sku,
      sparepartName,
      brand: body.brand !== undefined ? String(body.brand).trim() : current.brand,
      relatedProductId,
      relatedProduct,
      productCategory,
      requestQty,
      unit: body.unit !== undefined ? String(body.unit).trim() : current.unit,
      costPrice,
      sellingPrice,
      status: nextStatus,
      requestDate: body.requestDate !== undefined ? String(body.requestDate || '').trim() : current.requestDate,
      requestedBy: body.requestedBy !== undefined ? String(body.requestedBy || '').trim() : current.requestedBy,
      supplier: body.supplier !== undefined ? String(body.supplier || '').trim() : current.supplier,
      note: body.note !== undefined ? String(body.note || '').trim() : current.note,
      arrivalQty,
      arrivalDate,
      hsCode,
      updatedAt: new Date().toISOString(),
    });

    const batch = dbAdmin.batch();
    batch.update(poRef, updateFields);

    const syncToMaster = body.syncToMaster !== false;
    if (syncToMaster && current.sparepartId) {
      const spSnap = await dbAdmin.collection('spareparts').doc(current.sparepartId).get();
      if (spSnap.exists) {
        batch.update(
          spSnap.ref,
          buildMasterSyncPayload({
            costPrice,
            sellingPrice,
            hsCode,
            productCategory,
            relatedProductId: body.relatedProductId !== undefined ? relatedProductId : undefined,
            relatedProduct: body.relatedProduct !== undefined ? relatedProduct : undefined,
            actorName: actor.name,
          })
        );
      }
    }

    if (relatedProductId && (productCategory === 'CE' || productCategory === 'PRO')) {
      const prodSnap = await dbAdmin.collection('service_products').doc(relatedProductId).get();
      if (prodSnap.exists && !prodSnap.data()?.category) {
        batch.update(prodSnap.ref, { category: productCategory });
      }
    }

    await batch.commit();
    return NextResponse.json({ success: true, id });
  }

  // ───────────────────────────────────────────────────────────────────────────
  // 3. UPDATE STATUS (Single or multiple PO IDs)
  // ───────────────────────────────────────────────────────────────────────────
  if (action === 'update_status') {
    const ids: string[] = Array.isArray(body.ids)
      ? body.ids.map(String)
      : body.id
      ? [String(body.id)]
      : [];
    if (ids.length === 0) return NextResponse.json({ error: 'ID PO wajib ada.' }, { status: 400 });

    const nextStatus = normalizePOStatus(String(body.status ?? ''));
    const batch = dbAdmin.batch();
    const nowIso = new Date().toISOString();
    for (const id of ids) {
      batch.update(dbAdmin.collection('sparepart_po').doc(id), {
        status: nextStatus,
        updatedAt: nowIso,
      });
    }
    await batch.commit();
    return NextResponse.json({ success: true, count: ids.length, status: nextStatus });
  }

  // ───────────────────────────────────────────────────────────────────────────
  // 4. RECEIVE / RECORD ARRIVAL (Partial or Full, atomic + usage log + waiting alerts)
  // ───────────────────────────────────────────────────────────────────────────
  if (action === 'receive') {
    const id = String(body.id || '').trim();
    const batchQty = Math.floor(Number(body.qty) || 0);
    const arrivalDate = String(body.arrivalDate || new Date().toISOString().slice(0, 10)).trim();
    const arrivalNote = String(body.note || '').trim();
    const hsCode = body.hsCode !== undefined ? String(body.hsCode || '').trim() : undefined;
    const costPrice = body.costPrice !== undefined ? Math.max(0, Number(body.costPrice) || 0) : undefined;
    const sellingPrice = body.sellingPrice !== undefined ? Math.max(0, Number(body.sellingPrice) || 0) : undefined;

    if (!id) return NextResponse.json({ error: 'ID PO wajib ada.' }, { status: 400 });
    if (batchQty <= 0) return NextResponse.json({ error: 'Jumlah kedatangan harus minimal 1.' }, { status: 400 });

    try {
      const outcome = await dbAdmin.runTransaction(async tx => {
        const poRef = dbAdmin.collection('sparepart_po').doc(id);
        const poSnap = await tx.get(poRef);
        if (!poSnap.exists) throw new Error('PO_NOT_FOUND');
        const po = poSnap.data()!;
        if (normalizePOStatus(po.status) === 'CANCELLED') throw new Error('PO_CANCELLED');

        const partId = String(po.sparepartId || '').trim();
        const partRef = partId ? dbAdmin.collection('spareparts').doc(partId) : null;
        const partSnap = partRef ? await tx.get(partRef) : null;

        const prevArrivalQty = Number(po.arrivalQty) || 0;
        const newArrivalQty = prevArrivalQty + batchQty;
        const requestQty = Math.max(1, Number(po.requestQty) || 1);
        const newStatus: SparepartPOStatus = newArrivalQty >= requestQty ? 'RECEIVED' : 'PARTIAL';

        const nowIso = new Date().toISOString();
        const prevArrivals: POArrivalEntry[] = Array.isArray(po.arrivals) ? po.arrivals : [];
        const newEntry: POArrivalEntry = {
          qty: batchQty,
          date: arrivalDate,
          ...(arrivalNote ? { note: arrivalNote } : {}),
          receivedBy: actor.name,
          receivedByUid: actor.uid,
          recordedAt: nowIso,
        };

        const latestArrivalDate =
          !po.arrivalDate || arrivalDate >= po.arrivalDate ? arrivalDate : po.arrivalDate;

        const resolvedCost = costPrice !== undefined ? costPrice : Number(po.costPrice) || 0;
        const resolvedSell = sellingPrice !== undefined ? sellingPrice : Number(po.sellingPrice) || 0;
        const resolvedHs = hsCode !== undefined ? hsCode : String(po.hsCode || '');

        tx.update(poRef, {
          arrivalQty: newArrivalQty,
          arrivalDate: latestArrivalDate,
          arrivals: [...prevArrivals, newEntry],
          status: newStatus,
          costPrice: resolvedCost,
          sellingPrice: resolvedSell,
          hsCode: resolvedHs,
          ...(arrivalNote && !po.note ? { note: arrivalNote } : {}),
          stockSynced: true,
          updatedAt: nowIso,
        });

        let resolvedPartId = partId;
        if (partRef && partSnap?.exists) {
          const pData = partSnap.data()!;
          const partUpdates: Record<string, unknown> = {
            ...buildMasterSyncPayload({
              costPrice: resolvedCost,
              sellingPrice: resolvedSell,
              hsCode: resolvedHs,
              productCategory: po.productCategory || undefined,
              actorName: actor.name,
            }),
            lastPoNumber: po.poNumber || '',
            lastArrivalDate: latestArrivalDate,
            lastArrivalQty: batchQty,
          };
          if (!pData.unlimitedStock) {
            partUpdates.stock = FieldValue.increment(batchQty);
          }
          tx.update(partRef, partUpdates);
        } else {
          // If sparepart master doc was missing/deleted, recreate cleanly so stock & audit stay intact
          const newPartRef = dbAdmin.collection('spareparts').doc(
            partId || sanitizePartDocId(po.sku || po.sparepartName || id) || id
          );
          resolvedPartId = newPartRef.id;
          tx.set(newPartRef, {
            name: po.sparepartName || po.sku || 'Sparepart',
            partNumber: po.sku || '',
            brand: po.brand || 'Bose',
            productId: po.relatedProductId || '',
            relatedProduct: po.relatedProduct || '',
            category: po.productCategory || '',
            stock: batchQty,
            unlimitedStock: false,
            defaultCoaId: '',
            price: resolvedSell,
            costPrice: resolvedCost,
            hsCode: resolvedHs,
            lastPoNumber: po.poNumber || '',
            lastArrivalDate: latestArrivalDate,
            lastArrivalQty: batchQty,
            createdAt: FieldValue.serverTimestamp(),
            updatedAt: FieldValue.serverTimestamp(),
            lastUpdatedBy: actor.name,
          });
          tx.update(poRef, { sparepartId: resolvedPartId });
        }

        // Write audit log to sparepart_usage_log
        const logRef = dbAdmin.collection('sparepart_usage_log').doc();
        tx.set(logRef, {
          sparepartId: resolvedPartId,
          sparepartName: po.sparepartName || '',
          partNumber: po.sku || '',
          brand: po.brand || '',
          quantity: batchQty,
          actionType: 'RESTOCK',
          source: 'WAREHOUSE_RESTOCK',
          poId: id,
          poNumber: po.poNumber || '',
          supplier: po.supplier || '',
          arrivalDate,
          note: `Kedatangan PO ${po.poNumber || id} (+${batchQty} pcs)${arrivalNote ? ` · ${arrivalNote}` : ''}`,
          approvedBy: actor.name,
          approvedByUid: actor.uid,
          usedAt: FieldValue.serverTimestamp(),
        });

        return {
          sparepartId: resolvedPartId,
          poNumber: po.poNumber || '',
          newStatus,
          newArrivalQty,
          latestArrivalDate,
        };
      });

      // Check waiting OOS / Pending tickets & store requests for this sparepart so Warehouse gets instant sync alert!
      const [pendingTicketsSnap, pendingStoreSnap] = await Promise.all([
        dbAdmin.collection('tickets').where('partApprovalPending', '==', true).get(),
        dbAdmin.collection('store_part_requests').where('status', 'in', ['PENDING', 'OUT_OF_STOCK']).get(),
      ]);

      const waitingTickets = pendingTicketsSnap.docs
        .filter(d => {
          const items = (d.data()?.partApproval?.items || []) as Array<{ sparepartId?: string }>;
          return items.some(i => i.sparepartId === outcome.sparepartId);
        })
        .map(d => ({
          id: d.id,
          productName: d.data()?.productName || '',
          status: d.data()?.partApproval?.status || 'PENDING',
        }));

      const waitingStores = pendingStoreSnap.docs
        .filter(d => {
          const items = (d.data()?.items || []) as Array<{ sparepartId?: string }>;
          return items.some(i => i.sparepartId === outcome.sparepartId);
        })
        .map(d => ({
          id: d.id,
          storeName: d.data()?.storeName || d.data()?.storeId || 'Toko',
          status: d.data()?.status || 'PENDING',
        }));

      return NextResponse.json({
        success: true,
        ...outcome,
        waitingApprovals: {
          tickets: waitingTickets,
          storeRequests: waitingStores,
        },
      });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : '';
      if (msg === 'PO_NOT_FOUND') return NextResponse.json({ error: 'Data PO tidak ditemukan.' }, { status: 404 });
      if (msg === 'PO_CANCELLED') return NextResponse.json({ error: 'PO sudah dibatalkan.' }, { status: 409 });
      console.error('[/api/sparepart/po receive]', err);
      return NextResponse.json({ error: 'Gagal mencatat kedatangan PO.' }, { status: 500 });
    }
  }

  // ───────────────────────────────────────────────────────────────────────────
  // 5. BULK IMPORT (From Excel — supports 2607-001.xlsx & standard PO sheets)
  // ───────────────────────────────────────────────────────────────────────────
  if (action === 'bulk_import') {
    const rawItems = (Array.isArray(body.items) ? body.items : []) as ParsedPOExcelRow[];
    if (rawItems.length === 0) {
      return NextResponse.json({ error: 'Tidak ada baris data untuk diimpor.' }, { status: 400 });
    }
    const applyStock = body.applyStock !== false;
    const syncToMaster = body.syncToMaster !== false;

    const [spSnap, prodSnap, existingPoSnap] = await Promise.all([
      dbAdmin.collection('spareparts').get(),
      dbAdmin.collection('service_products').get(),
      dbAdmin.collection('sparepart_po').get(),
    ]);

    const allSpareparts: SparepartMasterItem[] = spSnap.docs.map(d => ({
      id: d.id,
      ...(d.data() as Omit<SparepartMasterItem, 'id'>),
    }));
    const existingSpIds = new Set(spSnap.docs.map(d => d.id));
    const allProducts: ServiceProductItem[] = prodSnap.docs.map(d => ({
      id: d.id,
      ...(d.data() as Omit<ServiceProductItem, 'id'>),
    }));
    const existingKeys = new Set(
      existingPoSnap.docs.map(d => {
        const x = d.data();
        return `${String(x.poNumber || '').trim().toLowerCase()}::${String(x.sku || x.sparepartName || '').trim().toLowerCase()}`;
      })
    );

    let batch = dbAdmin.batch();
    let opsInBatch = 0;
    const commitIfFull = async () => {
      if (opsInBatch >= 380) {
        await batch.commit();
        batch = dbAdmin.batch();
        opsInBatch = 0;
      }
    };

    let importedCount = 0;
    let skippedCount = 0;
    let newSparepartsCreated = 0;
    let stockUpdatedCount = 0;
    const nowIso = new Date().toISOString();

    for (const row of rawItems) {
      const poNumber = String(row.poNumber || '').trim();
      const sku = String(row.sku || '').trim();
      const sparepartName = String(row.sparepartName || sku || '').trim();
      if (!sparepartName && !sku) continue;

      const dedupeKey = `${poNumber.toLowerCase()}::${(sku || sparepartName).toLowerCase()}`;
      if (poNumber && existingKeys.has(dedupeKey)) {
        skippedCount++;
        continue;
      }
      if (poNumber) existingKeys.add(dedupeKey);

      const brand = String(row.brand || (sku.toUpperCase().startsWith('SP') ? 'Breville' : 'Bose')).trim();
      const requestQty = Math.max(1, Math.floor(Number(row.requestQty) || 1));
      const arrivalQty = Math.max(0, Math.floor(Number(row.arrivalQty) || 0));
      const arrivalDate = String(row.arrivalDate || '').trim();
      const requestDate = String(row.requestDate || '').trim();
      const costPrice = Math.max(0, Number(row.costPrice) || 0);
      const sellingPrice = Math.max(0, Number(row.sellingPrice) || 0);
      const hsCode = String(row.hsCode || '').trim();
      const requestedBy = String(row.requestedBy || '').trim();
      const supplier = String(row.supplier || '').trim();
      const note = String(row.note || '').trim();
      const unit = String(row.unit || 'PCS').trim();
      const status = normalizePOStatus(
        row.status || (arrivalQty >= requestQty && arrivalQty > 0 ? 'RECEIVED' : arrivalQty > 0 ? 'PARTIAL' : 'ORDERED')
      );

      const matchedSp = matchSparepartRecord(sku, sparepartName, allSpareparts);
      let relatedProductId = String(matchedSp?.productId || '').trim();
      let relatedProduct = String(row.relatedProduct || matchedSp?.relatedProduct || '').trim();
      let productCategory = String(row.productCategory || matchedSp?.category || '').trim();

      const prodMatch = relatedProduct
        ? matchServiceProduct(relatedProduct, brand, allProducts)
        : { product: null, resolvedName: '', category: '' };

      if (!relatedProductId && prodMatch.product) {
        relatedProductId = prodMatch.product.id;
      }
      if (prodMatch.product && !relatedProduct) {
        relatedProduct = prodMatch.resolvedName;
      } else if (relatedProductId && !relatedProduct) {
        const byId = allProducts.find(p => p.id === relatedProductId);
        if (byId) relatedProduct = byId.name || '';
      }
      if (!productCategory) {
        if (relatedProductId) {
          const byId = allProducts.find(p => p.id === relatedProductId);
          if (byId?.category) productCategory = byId.category;
        }
        if (!productCategory && prodMatch.category) productCategory = prodMatch.category;
      }

      const willAddStock = applyStock && arrivalQty > 0;
      let sparepartId = matchedSp?.id || '';

      if (!matchedSp) {
        const candidateId = sku ? sanitizePartDocId(sku) : '';
        const newRef =
          candidateId && !existingSpIds.has(candidateId)
            ? dbAdmin.collection('spareparts').doc(candidateId)
            : dbAdmin.collection('spareparts').doc();
        sparepartId = newRef.id;
        existingSpIds.add(sparepartId);
        const newPart = {
          name: sparepartName,
          partNumber: sku,
          brand,
          productId: relatedProductId,
          relatedProduct,
          category: productCategory,
          stock: willAddStock ? arrivalQty : 0,
          unlimitedStock: false,
          defaultCoaId: '',
          price: sellingPrice,
          costPrice,
          hsCode,
          ...(poNumber ? { lastPoNumber: poNumber } : {}),
          ...(arrivalDate ? { lastArrivalDate: arrivalDate } : {}),
          ...(arrivalQty > 0 ? { lastArrivalQty: arrivalQty } : {}),
          createdAt: FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp(),
          lastUpdatedBy: actor.name,
        };
        batch.set(newRef, newPart);
        allSpareparts.push({ id: sparepartId, ...newPart });
        newSparepartsCreated++;
        if (willAddStock) stockUpdatedCount++;
        opsInBatch++;
        await commitIfFull();
      } else {
        const updates: Record<string, unknown> = {};
        if (syncToMaster) {
          Object.assign(
            updates,
            buildMasterSyncPayload({
              costPrice,
              sellingPrice,
              hsCode,
              productCategory,
              relatedProductId: !matchedSp.productId && relatedProductId ? relatedProductId : undefined,
              relatedProduct: !matchedSp.relatedProduct && relatedProduct ? relatedProduct : undefined,
              actorName: actor.name,
            })
          );
        }
        if (willAddStock && !matchedSp.unlimitedStock) {
          updates.stock = FieldValue.increment(arrivalQty);
          updates.lastPoNumber = poNumber;
          if (arrivalDate) updates.lastArrivalDate = arrivalDate;
          updates.lastArrivalQty = arrivalQty;
          updates.updatedAt = FieldValue.serverTimestamp();
          updates.lastUpdatedBy = actor.name;
          stockUpdatedCount++;
        }
        if (Object.keys(updates).length > 0) {
          batch.update(dbAdmin.collection('spareparts').doc(sparepartId), updates);
          opsInBatch++;
          await commitIfFull();
        }
      }

      const arrivals: POArrivalEntry[] =
        arrivalQty > 0
          ? [
              {
                qty: arrivalQty,
                date: arrivalDate || nowIso.slice(0, 10),
                note: `Import PO ${poNumber || ''}`.trim(),
                receivedBy: actor.name,
                receivedByUid: actor.uid,
                recordedAt: nowIso,
              },
            ]
          : [];

      const poRef = dbAdmin.collection('sparepart_po').doc();
      batch.set(poRef, {
        poNumber,
        sparepartId,
        sku: sku || matchedSp?.partNumber || '',
        sparepartName,
        brand,
        relatedProductId,
        relatedProduct,
        productCategory,
        requestQty,
        unit,
        costPrice,
        sellingPrice,
        status,
        requestDate,
        requestedBy: requestedBy || actor.name,
        supplier,
        note,
        arrivalQty,
        arrivalDate,
        arrivals,
        hsCode,
        stockSynced: willAddStock,
        createdAt: arrivalDate ? `${arrivalDate}T09:00:00.000Z` : nowIso,
        createdBy: actor.email || actor.name,
        updatedAt: nowIso,
      });
      importedCount++;
      opsInBatch++;
      await commitIfFull();

      if (willAddStock) {
        const parsedLogDate = arrivalDate ? new Date(`${arrivalDate}T09:00:00+07:00`) : null;
        const logDate =
          parsedLogDate && !isNaN(parsedLogDate.getTime())
            ? Timestamp.fromDate(parsedLogDate)
            : FieldValue.serverTimestamp();
        const logRef = dbAdmin.collection('sparepart_usage_log').doc();
        batch.set(logRef, {
          sparepartId,
          sparepartName,
          partNumber: sku,
          brand,
          quantity: arrivalQty,
          actionType: 'RESTOCK',
          source: 'WAREHOUSE_RESTOCK',
          poId: poRef.id,
          poNumber,
          supplier,
          arrivalDate,
          note: `Kedatangan PO ${poNumber || '-'} (+${arrivalQty} pcs)${requestedBy ? ` · Req: ${requestedBy}` : ''}`,
          approvedBy: actor.name,
          approvedByUid: actor.uid,
          usedAt: logDate,
        });
        opsInBatch++;
        await commitIfFull();
      }
    }

    if (opsInBatch > 0) await batch.commit();

    return NextResponse.json({
      success: true,
      importedCount,
      skippedCount,
      newSparepartsCreated,
      stockUpdatedCount,
    });
  }

  // ───────────────────────────────────────────────────────────────────────────
  // 6. DELETE ITEM (Optional safe stock rollback if requested)
  // ───────────────────────────────────────────────────────────────────────────
  if (action === 'delete_item') {
    const id = String(body.id || '').trim();
    const reverseStock = !!body.reverseStock;
    if (!id) return NextResponse.json({ error: 'ID PO wajib ada.' }, { status: 400 });

    await dbAdmin.runTransaction(async tx => {
      const poRef = dbAdmin.collection('sparepart_po').doc(id);
      const poSnap = await tx.get(poRef);
      if (!poSnap.exists) return;
      const po = poSnap.data()!;
      const arrQty = Number(po.arrivalQty) || 0;

      if (reverseStock && arrQty > 0 && po.sparepartId) {
        const spRef = dbAdmin.collection('spareparts').doc(po.sparepartId);
        const spSnap = await tx.get(spRef);
        if (spSnap.exists && !spSnap.data()?.unlimitedStock) {
          const curStock = Number(spSnap.data()?.stock) || 0;
          const nextStock = Math.max(0, curStock - arrQty);
          tx.update(spRef, {
            stock: nextStock,
            updatedAt: FieldValue.serverTimestamp(),
            lastUpdatedBy: actor.name,
          });
          tx.set(dbAdmin.collection('sparepart_usage_log').doc(), {
            sparepartId: po.sparepartId,
            sparepartName: po.sparepartName || '',
            partNumber: po.sku || '',
            quantity: arrQty,
            actionType: 'ADJUSTMENT',
            source: 'WAREHOUSE_RESTOCK',
            poId: id,
            poNumber: po.poNumber || '',
            note: `Pembatalan/Hapus PO ${po.poNumber || id} (-${arrQty} pcs)`,
            approvedBy: actor.name,
            approvedByUid: actor.uid,
            usedAt: FieldValue.serverTimestamp(),
          });
        }
      }

      tx.delete(poRef);
    });

    return NextResponse.json({ success: true });
  }

  return NextResponse.json({ error: 'Aksi tidak didukung.' }, { status: 400 });
}
