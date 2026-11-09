import { NextResponse } from 'next/server';
import { FieldValue } from 'firebase-admin/firestore';
import { dbAdmin, verifyFirebaseToken } from '@/lib/firebaseAdmin';

async function authorizeWarehouse(request: Request) {
  const user = await verifyFirebaseToken(request);
  if (!user) return null;
  const snap = await dbAdmin.collection('users').doc(user.uid).get();
  const u = snap.data();
  if (!u || u.isApproved === false) return null;
  const allowed = u.role === 'SUPERADMIN' || !!u.permissions?.sparepartApproval || !!u.permissions?.spareparts;
  if (!allowed) return null;
  return { uid: user.uid, email: user.email, name: u.fullName || u.firstName || user.email || 'Warehouse' };
}

export async function POST(request: Request) {
  const actor = await authorizeWarehouse(request);
  if (!actor) return NextResponse.json({ error: 'Tidak punya hak akses update stok sparepart.' }, { status: 403 });

  let body: { sparepartId?: string; delta?: number; newStock?: number; unlimited?: boolean; note?: string };
  try { body = await request.json(); } catch { return NextResponse.json({ error: 'Body tidak valid' }, { status: 400 }); }

  const { sparepartId, delta, newStock, unlimited, note } = body;
  if (!sparepartId) return NextResponse.json({ error: 'ID Sparepart wajib ada' }, { status: 400 });

  const ref = dbAdmin.collection('spareparts').doc(sparepartId);
  const snap = await ref.get();
  if (!snap.exists) return NextResponse.json({ error: 'Sparepart tidak ditemukan' }, { status: 404 });

  const part = snap.data()!;
  const updateData: Record<string, any> = {
    updatedAt: FieldValue.serverTimestamp(),
    lastUpdatedBy: actor.name,
  };

  if (unlimited !== undefined) {
    updateData.unlimitedStock = !!unlimited;
  }

  if (typeof newStock === 'number') {
    updateData.stock = Math.max(0, newStock);
  } else if (typeof delta === 'number') {
    updateData.stock = FieldValue.increment(delta);
  }

  await ref.update(updateData);

  // Catat riwayat log jika ada penambahan
  const addedQty = typeof newStock === 'number' ? (newStock - (part.stock ?? 0)) : (delta ?? 0);
  if (addedQty !== 0) {
    await dbAdmin.collection('sparepart_usage_log').doc().set({
      sparepartId,
      sparepartName: part.name || '',
      quantity: Math.abs(addedQty),
      actionType: addedQty > 0 ? 'RESTOCK' : 'ADJUSTMENT',
      note: note || (addedQty > 0 ? `Quick Restock (+${addedQty}) via Warehouse` : `Koreksi Stok (${addedQty}) via Warehouse`),
      approvedBy: actor.name,
      approvedByUid: actor.uid,
      usedAt: FieldValue.serverTimestamp(),
      source: 'WAREHOUSE_RESTOCK',
    });
  }

  return NextResponse.json({ success: true, sparepartId });
}

