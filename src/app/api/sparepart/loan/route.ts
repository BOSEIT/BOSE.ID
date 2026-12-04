import { NextResponse } from 'next/server';
import { FieldValue } from 'firebase-admin/firestore';
import { dbAdmin, verifyFirebaseToken } from '@/lib/firebaseAdmin';

const ROMAN_MONTHS = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI', 'XII'];

async function authorizeWarehouseStaff(request: Request) {
  const user = await verifyFirebaseToken(request);
  if (!user) return null;
  const snap = await dbAdmin.collection('users').doc(user.uid).get();
  const u = snap.data();
  if (!u || u.isApproved === false) return null;
  const allowed = u.role === 'SUPERADMIN' ||
    u.role === 'ADMIN' ||
    !!u.permissions?.sparepartApproval ||
    !!u.permissions?.spareparts ||
    !!u.permissions?.frontliner;
  if (!allowed) return null;
  return { uid: user.uid, email: user.email, name: u.fullName || u.firstName || user.email || 'Staff' };
}

export async function POST(request: Request) {
  const actor = await authorizeWarehouseStaff(request);
  if (!actor) return NextResponse.json({ error: 'Tidak memiliki izin akses peminjaman sparepart.' }, { status: 403 });

  let body: any;
  try { body = await request.json(); } catch { return NextResponse.json({ error: 'Body tidak valid' }, { status: 400 }); }

  const { action } = body;

  // 1. CREATE LOAN — satu No. PJ boleh berisi banyak sparepart (satu dokumen per sparepart).
  if (action === 'create') {
    const { storeName, reqBy, customerName, customerPhone, customNoPJ, date = new Date().toISOString().split('T')[0] } = body;
    const raw: any[] = Array.isArray(body.items) ? body.items : [{ sparepartId: body.sparepartId, qty: body.qty, customPrice: body.customPrice, note: body.note }];
    const items = raw.map(i => ({
      sparepartId: String(i?.sparepartId || ''),
      qty: Math.max(1, Math.floor(Number(i?.qty) || 1)),
      price: typeof i?.customPrice === 'number' ? i.customPrice : null,
      note: String(i?.note || '').trim(),
    }));
    if (!items.length || items.length > 50 || items.some(i => !i.sparepartId || i.sparepartId.includes('/'))) return NextResponse.json({ error: 'Pilih sparepart yang dipinjamkan.' }, { status: 400 });
    if (!storeName) return NextResponse.json({ error: 'Toko tujuan wajib diisi.' }, { status: 400 });
    if (!customerName) return NextResponse.json({ error: 'Nama customer wajib diisi.' }, { status: 400 });

    try {
      const result = await dbAdmin.runTransaction(async (tx) => {
        const ids = Array.from(new Set(items.map(i => i.sparepartId)));
        const snaps = await tx.getAll(...ids.map(id => dbAdmin.collection('spareparts').doc(id)));
        const parts = new Map(snaps.map(s => [s.id, s]));
        // Stok dicek per sparepart (baris yang sama dijumlah) sebelum ada yang ditulis.
        for (const id of ids) {
          const snap = parts.get(id);
          if (!snap?.exists) throw new Error('Sparepart tidak ditemukan.');
          const p = snap.data()!;
          const need = items.filter(i => i.sparepartId === id).reduce((n, i) => n + i.qty, 0);
          if (!p.unlimitedStock && (Number(p.stock) || 0) < need) throw new Error(`Stok ${p.name} tidak cukup (tersedia ${Number(p.stock) || 0}, diminta ${need}).`);
        }

        let noPJ = customNoPJ?.trim();
        if (!noPJ) {
          const now = new Date();
          const countSnap = await tx.get(dbAdmin.collection('store_part_loans').where('date', '>=', `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-01`));
          noPJ = `${String(countSnap.size + 1).padStart(3, '0')}/PJ/${ROMAN_MONTHS[now.getMonth()]}/${String(now.getFullYear()).slice(-2)}`;
        }

        for (const id of ids) {
          if (parts.get(id)!.data()!.unlimitedStock) continue;
          tx.update(parts.get(id)!.ref, {
            stock: FieldValue.increment(-items.filter(i => i.sparepartId === id).reduce((n, i) => n + i.qty, 0)),
            updatedAt: FieldValue.serverTimestamp(),
            lastUpdatedBy: actor.name,
          });
        }

        for (const item of items) {
          const p = parts.get(item.sparepartId)!.data()!;
          tx.set(dbAdmin.collection('store_part_loans').doc(), {
            noPJ, date, storeName, reqBy: reqBy || '', customerName, customerPhone: customerPhone || '',
            sparepartId: item.sparepartId, sparepartName: p.name || '', partNumber: p.partNumber || '',
            qty: item.qty, price: item.price ?? (p.price || 0), note: item.note, status: 'BORROWED',
            stockDeducted: true, createdBy: actor.name, createdByEmail: actor.email,
            createdAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp(),
          });
          tx.set(dbAdmin.collection('sparepart_usage_log').doc(), {
            sparepartId: item.sparepartId, sparepartName: p.name || '', quantity: item.qty, actionType: 'LOAN_TO_STORE',
            note: `Pinjaman Toko ${storeName} (Cust: ${customerName}) · No PJ: ${noPJ}${item.note ? ` · ${item.note}` : ''}`,
            approvedBy: actor.name, approvedByUid: actor.uid, usedAt: FieldValue.serverTimestamp(), source: 'STORE_LOAN',
          });
        }
        return { noPJ, count: items.length };
      });

      return NextResponse.json({ success: true, ...result });
    } catch (err: any) {
      return NextResponse.json({ error: err.message || 'Gagal membuat pinjaman sparepart.' }, { status: 400 });
    }
  }

  // EDIT SEMUA ISIAN. Stok gudang hanya disesuaikan kalau diminta dan barangnya masih di luar gudang.
  if (action === 'update') {
    const { loanId, fields = {}, adjustStock } = body;
    if (!loanId) return NextResponse.json({ error: 'ID pinjaman tidak valid' }, { status: 400 });
    try {
      await dbAdmin.runTransaction(async (tx) => {
        const loanRef = dbAdmin.collection('store_part_loans').doc(String(loanId));
        const snap = await tx.get(loanRef);
        if (!snap.exists) throw new Error('Data pinjaman tidak ditemukan');
        const loan = snap.data()!;
        const patch: Record<string, any> = {};
        for (const k of ['date', 'noPJ', 'storeName', 'reqBy', 'customerName', 'customerPhone', 'note', 'invoiceNumber', 'returnCode']) {
          if (typeof fields[k] === 'string') patch[k] = fields[k].trim();
        }
        if (patch.storeName === '' || patch.customerName === '') throw new Error('Toko dan nama customer wajib diisi.');
        if (fields.price !== undefined) patch.price = Math.max(0, Number(fields.price) || 0);
        const qty = fields.qty !== undefined ? Math.max(1, Math.floor(Number(fields.qty) || 1)) : loan.qty || 1;
        const sparepartId = typeof fields.sparepartId === 'string' && fields.sparepartId && !fields.sparepartId.includes('/') ? fields.sparepartId : loan.sparepartId;
        patch.qty = qty;

        const partChanged = sparepartId !== loan.sparepartId;
        const moved = partChanged || qty !== (loan.qty || 1);
        const ref = (id: string) => dbAdmin.collection('spareparts').doc(id);
        const newPart = sparepartId ? await tx.get(ref(sparepartId)) : null;
        const oldPart = partChanged && loan.sparepartId ? await tx.get(ref(loan.sparepartId)) : newPart;
        if (partChanged) {
          if (!newPart?.exists) throw new Error('Sparepart baru tidak ditemukan.');
          Object.assign(patch, { sparepartId, sparepartName: newPart.data()!.name || '', partNumber: newPart.data()!.partNumber || '' });
        }
        if (moved && adjustStock && loan.status !== 'RETURNED') {
          const deltas = new Map<string, number>();
          if (oldPart?.exists && !oldPart.data()!.unlimitedStock) deltas.set(oldPart.id, loan.qty || 1);
          if (newPart?.exists && !newPart.data()!.unlimitedStock) deltas.set(newPart.id, (deltas.get(newPart.id) || 0) - qty);
          for (const [id, delta] of deltas) {
            const stock = Number((id === newPart?.id ? newPart : oldPart)!.data()!.stock) || 0;
            if (stock + delta < 0) throw new Error(`Stok tidak cukup untuk perubahan ini (tersedia ${stock}).`);
            if (delta) tx.update(ref(id), { stock: FieldValue.increment(delta), updatedAt: FieldValue.serverTimestamp(), lastUpdatedBy: actor.name });
          }
        }
        tx.update(loanRef, { ...patch, updatedAt: FieldValue.serverTimestamp(), updatedBy: actor.name });
        tx.set(dbAdmin.collection('sparepart_usage_log').doc(), {
          sparepartId, sparepartName: patch.sparepartName || loan.sparepartName || '', quantity: qty, actionType: 'LOAN_EDITED',
          note: `Edit pinjaman ${patch.noPJ || loan.noPJ}${moved ? ` · ${loan.sparepartName} x${loan.qty} → x${qty}${adjustStock ? ' (stok disesuaikan)' : ' (stok tidak diubah)'}` : ''}`,
          approvedBy: actor.name, approvedByUid: actor.uid, usedAt: FieldValue.serverTimestamp(), source: 'STORE_LOAN_EDIT',
        });
      });
      return NextResponse.json({ success: true });
    } catch (err: any) {
      return NextResponse.json({ error: err.message || 'Gagal menyimpan perubahan.' }, { status: 400 });
    }
  }

  // 2. INVOICE (CUSTOMER JADI BELI)
  if (action === 'invoice') {
    const { loanId, invoiceNumber } = body;
    if (!loanId) return NextResponse.json({ error: 'ID pinjaman tidak valid' }, { status: 400 });
    if (!invoiceNumber?.trim()) return NextResponse.json({ error: 'Nomor invoice wajib diisi' }, { status: 400 });

    const loanRef = dbAdmin.collection('store_part_loans').doc(loanId);
    const snap = await loanRef.get();
    if (!snap.exists) return NextResponse.json({ error: 'Data pinjaman tidak ditemukan' }, { status: 404 });
    const loan = snap.data()!;

    if (loan.status === 'INVOICED') {
      return NextResponse.json({ error: 'Pinjaman ini sudah di-invoice sebelumnya.' }, { status: 400 });
    }
    if (loan.status === 'RETURNED') {
      return NextResponse.json({ error: 'Pinjaman ini sudah diretur ke gudang.' }, { status: 400 });
    }

    await loanRef.update({
      status: 'INVOICED',
      invoiceNumber: invoiceNumber.trim(),
      invoicedAt: FieldValue.serverTimestamp(),
      invoicedBy: actor.name,
      updatedAt: FieldValue.serverTimestamp(),
    });

    return NextResponse.json({ success: true, loanId });
  }

  // 3. RETURN (BARANG KEMBALI KE GUDANG)
  if (action === 'return') {
    const { loanId, customReturnCode, returnNote, restock } = body;
    if (!loanId) return NextResponse.json({ error: 'ID pinjaman tidak valid' }, { status: 400 });

    try {
      const result = await dbAdmin.runTransaction(async (tx) => {
        const loanRef = dbAdmin.collection('store_part_loans').doc(loanId);
        const snap = await tx.get(loanRef);
        if (!snap.exists) throw new Error('Data pinjaman tidak ditemukan');
        const loan = snap.data()!;

        if (loan.status === 'RETURNED') throw new Error('Pinjaman ini sudah diretur.');
        if (loan.status === 'INVOICED') throw new Error('Pinjaman ini sudah di-invoice (laku).');

        // Generate return code: RT2611-001
        let returnCode = customReturnCode?.trim();
        if (!returnCode) {
          const now = new Date();
          const yy = String(now.getFullYear()).slice(-2);
          const mm = String(now.getMonth() + 1).padStart(2, '0');
          const countSnap = await dbAdmin.collection('store_part_loans')
            .where('status', '==', 'RETURNED')
            .get();
          const seq = countSnap.size + 1;
          returnCode = `RT${yy}${mm}-${String(seq).padStart(3, '0')}`;
        }

        // Data lama/import tidak pernah memotong stok: ditambah hanya kalau petugas memilih begitu.
        const giveBack = typeof restock === 'boolean' ? restock : loan.stockDeducted === true;
        const partRef = dbAdmin.collection('spareparts').doc(loan.sparepartId);
        const partSnap = await tx.get(partRef);
        if (partSnap.exists) {
          const partData = partSnap.data()!;
          if (giveBack && !partData.unlimitedStock) {
            tx.update(partRef, {
              stock: FieldValue.increment(loan.qty || 1),
              updatedAt: FieldValue.serverTimestamp(),
              lastUpdatedBy: actor.name,
            });
          }
        }

        // Update dokumen loan
        tx.update(loanRef, {
          status: 'RETURNED',
          returnCode,
          returnedAt: FieldValue.serverTimestamp(),
          returnedBy: actor.name,
          returnNote: returnNote?.trim() || '',
          updatedAt: FieldValue.serverTimestamp(),
        });

        // Log riwayat pengembalian
        const logRef = dbAdmin.collection('sparepart_usage_log').doc();
        tx.set(logRef, {
          sparepartId: loan.sparepartId,
          sparepartName: loan.sparepartName || '',
          quantity: loan.qty || 1,
          actionType: 'LOAN_RETURNED',
          note: `Retur Fisik Toko ${loan.storeName} (Cust: ${loan.customerName}) · Kode RT: ${returnCode}${returnNote ? ` · ${returnNote}` : ''}`,
          approvedBy: actor.name,
          approvedByUid: actor.uid,
          usedAt: FieldValue.serverTimestamp(),
          source: 'STORE_LOAN_RETURN',
        });

        return { returnCode };
      });

      return NextResponse.json({ success: true, ...result });
    } catch (err: any) {
      return NextResponse.json({ error: err.message || 'Gagal memproses retur barang.' }, { status: 400 });
    }
  }

  // 4. UPDATE CATATAN / NOTE
  if (action === 'update_note') {
    const { loanId, note } = body;
    if (!loanId) return NextResponse.json({ error: 'ID pinjaman tidak valid' }, { status: 400 });
    await dbAdmin.collection('store_part_loans').doc(loanId).update({
      note: note?.trim() || '',
      updatedAt: FieldValue.serverTimestamp(),
    });
    return NextResponse.json({ success: true, loanId });
  }

  // 5. DELETE LOAN (HANYA JIKA MASIH BORROWED - BATALKAN)
  if (action === 'delete') {
    const { loanId, restock } = body;
    if (!loanId) return NextResponse.json({ error: 'ID pinjaman tidak valid' }, { status: 400 });

    try {
      await dbAdmin.runTransaction(async (tx) => {
        const loanRef = dbAdmin.collection('store_part_loans').doc(loanId);
        const snap = await tx.get(loanRef);
        if (!snap.exists) throw new Error('Data tidak ditemukan');
        const loan = snap.data()!;

        // Jika status masih BORROWED, balikin stok
        if (loan.status === 'BORROWED' && (typeof restock === 'boolean' ? restock : loan.stockDeducted === true)) {
          const partRef = dbAdmin.collection('spareparts').doc(loan.sparepartId);
          const partSnap = await tx.get(partRef);
          if (partSnap.exists && !partSnap.data()?.unlimitedStock) {
            tx.update(partRef, {
              stock: FieldValue.increment(loan.qty || 1),
              updatedAt: FieldValue.serverTimestamp(),
            });
          }
        }

        tx.delete(loanRef);
      });
      return NextResponse.json({ success: true });
    } catch (err: any) {
      return NextResponse.json({ error: err.message || 'Gagal menghapus pinjaman.' }, { status: 400 });
    }
  }

  // 6. BULK IMPORT EXCEL
  if (action === 'bulk_import') {
    const { items } = body;
    if (!Array.isArray(items) || items.length === 0) {
      return NextResponse.json({ error: 'Tidak ada data untuk diimpor' }, { status: 400 });
    }

    try {
      const batch = dbAdmin.batch();
      for (const item of items) {
        const ref = dbAdmin.collection('store_part_loans').doc();
        batch.set(ref, {
          noPJ: item.noPJ || '',
          date: item.date || new Date().toISOString().split('T')[0],
          storeName: item.storeName || 'Toko',
          reqBy: item.reqBy || '',
          customerName: item.customerName || 'Customer',
          customerPhone: item.customerPhone || '',
          sparepartId: item.sparepartId || '',
          sparepartName: item.sparepartName || '',
          partNumber: item.partNumber || '',
          qty: item.qty || 1,
          price: item.price || 0,
          note: item.note || '',
          status: item.status || 'BORROWED',
          stockDeducted: false, // hasil import: stok tidak dipotong
          ...(item.invoiceNumber ? { invoiceNumber: item.invoiceNumber } : {}),
          ...(item.returnCode ? { returnCode: item.returnCode } : {}),
          createdBy: actor.name,
          createdByEmail: actor.email,
          createdAt: FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp(),
        });

        // Catat ke usage log
        const logRef = dbAdmin.collection('sparepart_usage_log').doc();
        batch.set(logRef, {
          sparepartId: item.sparepartId || '',
          sparepartName: item.sparepartName || '',
          partNumber: item.partNumber || '',
          quantity: item.qty || 1,
          actionType: item.status === 'RETURNED' ? 'LOAN_RETURNED' : 'LOAN_TO_STORE',
          storeName: item.storeName || '',
          customerName: item.customerName || '',
          note: `Import Form Pinjaman Toko ${item.storeName} · No PJ: ${item.noPJ}${item.note ? ` · ${item.note}` : ''}`,
          approvedBy: actor.name,
          usedAt: FieldValue.serverTimestamp(),
          source: item.status === 'RETURNED' ? 'STORE_LOAN_RETURN' : 'STORE_LOAN',
        });
      }
      await batch.commit();
      return NextResponse.json({ success: true, count: items.length });
    } catch (err: any) {
      return NextResponse.json({ error: err.message || 'Gagal menyimpan bulk import' }, { status: 400 });
    }
  }

  return NextResponse.json({ error: 'Aksi tidak didukung' }, { status: 400 });
}

