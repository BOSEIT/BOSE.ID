import { NextResponse } from 'next/server';
import { FieldValue } from 'firebase-admin/firestore';
import { dbAdmin, verifyFirebaseToken } from '@/lib/firebaseAdmin';
import { buildHandoffSignal } from '@/lib/ticketHandoff';
import { sendPushToRoles } from '@/lib/pushNotify';

// POST /api/sparepart/approve — aksi Warehouse atas permintaan sparepart.
//   kind: 'ticket' → part yang ditag teknisi di tiket servis (lib/partApproval)
//   kind: 'store'  → request kiriman part dari toko (store_part_requests)
//   action: 'approve'      → stok dipotong + dicatat di sparepart_usage_log, lalu
//                            tiket lanjut / request toko jadi DIKIRIM (SHIPPED)
//   action: 'out_of_stock' → ditandai stok kosong; masih bisa di-ACC begitu stok masuk
// Lewat Admin SDK (bukan dari browser) karena rules `spareparts` cuma ngizinin
// ADMIN/SUPERADMIN nulis, sementara warehouse bisa role apa aja yang dikasih izin.

type Item = { sparepartId: string; name?: string; qty: number };

async function authorizeWarehouse(request: Request) {
  const user = await verifyFirebaseToken(request);
  if (!user) return null;
  const snap = await dbAdmin.collection('users').doc(user.uid).get();
  const u = snap.data();
  if (!u || u.isApproved === false) return null;
  const allowed = u.role === 'SUPERADMIN' || !!u.permissions?.sparepartApproval;
  if (!allowed) return null;
  return { uid: user.uid, email: user.email, name: u.fullName || u.firstName || user.email || 'Warehouse' };
}

export async function POST(request: Request) {
  const actor = await authorizeWarehouse(request);
  if (!actor) return NextResponse.json({ error: 'Tidak punya izin ACC Sparepart (Warehouse).' }, { status: 403 });

  let body: { kind?: string; id?: string; action?: string; items?: Item[]; note?: string };
  try { body = await request.json(); } catch { return NextResponse.json({ error: 'Body tidak valid' }, { status: 400 }); }
  const { kind, id, action, note } = body;
  if (!id || !['ticket', 'store'].includes(kind || '') || !['approve', 'out_of_stock'].includes(action || '')) {
    return NextResponse.json({ error: 'Parameter tidak lengkap' }, { status: 400 });
  }

  const ref = kind === 'ticket' ? dbAdmin.collection('tickets').doc(id) : dbAdmin.collection('store_part_requests').doc(id);

  try {
    const outcome = await dbAdmin.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      if (!snap.exists) throw new Error('NOT_FOUND');
      const data = snap.data()!;
      const current = kind === 'ticket' ? data.partApproval : data;
      if (!current || !['PENDING', 'OUT_OF_STOCK'].includes(current.status)) throw new Error('ALREADY_PROCESSED');

      // Warehouse boleh koreksi qty pas ACC; item di luar permintaan diabaikan.
      const requested: Item[] = current.items || [];
      const qtyOverride = new Map((body.items || []).map(i => [i.sparepartId, Math.max(1, Math.floor(Number(i.qty) || 1))]));
      const items = requested.map(i => ({ ...i, qty: qtyOverride.get(i.sparepartId) ?? Math.max(1, Number(i.qty) || 1) }));

      if (action === 'out_of_stock') {
        const fields = { status: 'OUT_OF_STOCK', outOfStockNote: note || '', outOfStockByName: actor.name, outOfStockAt: FieldValue.serverTimestamp() };
        if (kind === 'ticket') {
          tx.update(ref, {
            partApproval: { ...current, ...fields },
            ...buildHandoffSignal({ target: 'ADMIN', byRole: 'WAREHOUSE', byName: actor.name, note: 'Stok sparepart kosong di Gudang', timestampValue: FieldValue.serverTimestamp() }),
          });
        } else {
          tx.update(ref, fields);
        }
        return { items, data };
      }

      // Baca semua stok dulu (aturan transaksi: semua read sebelum write).
      const partRefs = items.map(i => dbAdmin.collection('spareparts').doc(i.sparepartId));
      const partSnaps = await Promise.all(partRefs.map(r => tx.get(r)));
      partSnaps.forEach((ps, idx) => {
        const p = ps.data();
        if (!ps.exists || !p) throw new Error(`PART_MISSING:${items[idx].name || items[idx].sparepartId}`);
        if (!p.unlimitedStock && (p.stock ?? 0) < items[idx].qty) {
          throw new Error(`INSUFFICIENT:${p.name || items[idx].name}:${p.stock ?? 0}`);
        }
      });

      partSnaps.forEach((ps, idx) => {
        if (!ps.data()?.unlimitedStock) tx.update(partRefs[idx], { stock: FieldValue.increment(-items[idx].qty) });
        tx.set(dbAdmin.collection('sparepart_usage_log').doc(), {
          sparepartId: items[idx].sparepartId,
          sparepartName: ps.data()?.name || items[idx].name || '',
          quantity: items[idx].qty,
          ...(kind === 'ticket'
            ? {
                ticketId: id,
                productName: data.productName || '',
                customerName: data.customerName || '',
                serialNumber: data.serialNumber || '',
                usedBy: current.requestedByName || data.assignedTechName || data.technician || 'Teknisi',
                technicianName: current.requestedByName || data.assignedTechName || data.technician || 'Teknisi',
              }
            : {
                storeRequestId: id,
                storeId: data.storeId || '',
                storeName: data.storeName || data.storeId || '',
                usedBy: `Toko ${data.storeName || data.storeId || ''}`.trim(),
              }),
          approvedBy: actor.name,
          approvedByUid: actor.uid,
          usedAt: FieldValue.serverTimestamp(),
          source: kind === 'ticket' ? 'SERVICE_TICKET' : 'STORE_REQUEST',
        });
      });

      const approvedFields = { status: 'APPROVED', items, approvedByName: actor.name, approvedByEmail: actor.email, approvedAt: FieldValue.serverTimestamp() };
      if (kind === 'ticket') {
        tx.update(ref, {
          partApproval: { ...current, ...approvedFields },
          partApprovalPending: false,
          partApprovedItems: FieldValue.arrayUnion(...items.map(i => ({ sparepartId: i.sparepartId, name: i.name || '', qty: i.qty }))),
          ...buildHandoffSignal({ target: 'TECH', byRole: 'WAREHOUSE', byName: actor.name, note: 'Sparepart di-ACC Gudang · Siap dikerjakan', timestampValue: FieldValue.serverTimestamp() }),
          updatedAt: FieldValue.serverTimestamp(),
        });
      } else {
        tx.update(ref, { ...approvedFields, status: 'SHIPPED', shippedAt: FieldValue.serverTimestamp() });
      }
      return { items, data };
    });

    const itemsText = outcome.items.map(i => `${i.name || i.sparepartId} x${i.qty}`).join(', ');
    if (kind === 'ticket') {
      const text = action === 'approve'
        ? `✅ [SPAREPART DI-ACC WAREHOUSE]\n${itemsText}\nDi-ACC oleh ${actor.name}. Stok sudah dipotong — tiket bisa lanjut.`
        : `⚠️ [SPAREPART STOK KOSONG]\n${itemsText}\nDitandai stok kosong oleh ${actor.name}${note ? ` (${note})` : ''}. Tiket ditahan sampai warehouse ACC setelah stok masuk.`;
      await ref.collection('internalMessages').add({ text, senderId: actor.uid, senderName: actor.name, isAdmin: true, createdAt: FieldValue.serverTimestamp() });
      await ref.collection('logs').add({ text: text.replace(/\n/g, ' '), createdAt: FieldValue.serverTimestamp() });
      await ref.update({ unreadAdminInternal: true });

      const productLabel = String(outcome.data?.productName || id);
      if (action === 'approve') {
        await sendPushToRoles(['TECH', 'TECHNICIAN', 'SUPERADMIN'], {
          title: `Sparepart ACC — #${id}`,
          body: `${productLabel}: ${itemsText} siap dipasang (di-ACC ${actor.name}).`,
          url: '/admin9726/service',
          tag: `part-acc-${id}`,
        });
      } else {
        await sendPushToRoles(['AFTER_SALES', 'ADMIN', 'SUPERADMIN'], {
          title: `Sparepart Stok Kosong — #${id}`,
          body: `${productLabel}: ${itemsText} kosong (${actor.name}).`,
          url: '/admin9726/service',
          tag: `part-oos-${id}`,
        });
      }
    }

    return NextResponse.json({ ok: true });
  } catch (err: any) {
    const msg: string = err?.message || '';
    if (msg === 'NOT_FOUND') return NextResponse.json({ error: 'Data tidak ditemukan.' }, { status: 404 });
    if (msg === 'ALREADY_PROCESSED') return NextResponse.json({ error: 'Permintaan ini sudah diproses.' }, { status: 409 });
    if (msg.startsWith('INSUFFICIENT:')) {
      const [, name, stock] = msg.split(':');
      return NextResponse.json({ error: `Stok "${name}" tidak cukup (tersisa ${stock}). Tandai Stok Kosong atau update stok dulu.` }, { status: 409 });
    }
    if (msg.startsWith('PART_MISSING:')) return NextResponse.json({ error: `Sparepart "${msg.slice(13)}" tidak ada di master.` }, { status: 409 });
    console.error('[/api/sparepart/approve]', msg);
    return NextResponse.json({ error: 'Terjadi kesalahan server.' }, { status: 500 });
  }
}
