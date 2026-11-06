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

  // 1. CREATE LOAN
  if (action === 'create') {
    const {
      sparepartId,
      storeName,
      reqBy,
      customerName,
      customerPhone,
      qty = 1,
      customPrice,
      customNoPJ,
      note = '',
      date = new Date().toISOString().split('T')[0],
    } = body;

    if (!sparepartId) return NextResponse.json({ error: 'Pilih sparepart yang dipinjamkan.' }, { status: 400 });
    if (!storeName) return NextResponse.json({ error: 'Toko tujuan wajib diisi.' }, { status: 400 });
    if (!customerName) return NextResponse.json({ error: 'Nama customer wajib diisi.' }, { status: 400 });

    const numQty = Math.max(1, Number(qty) || 1);

    try {
      const result = await dbAdmin.runTransaction(async (tx) => {
        const partRef = dbAdmin.collection('spareparts').doc(sparepartId);
        const partSnap = await tx.get(partRef);
        if (!partSnap.exists) throw new Error('Sparepart tidak ditemukan.');
        const partData = partSnap.data()!;

        const isUnlimited = !!partData.unlimitedStock;
        const currentStock = Number(partData.stock) || 0;

        if (!isUnlimited && currentStock < numQty) {
          throw new Error(`Stok di gudang tidak mencukupi (tersedia: ${currentStock}, diminta: ${numQty}).`);
        }

        // Generate No. PJ jika tidak diinput manual
        let noPJ = customNoPJ?.trim();
        if (!noPJ) {
          const now = new Date();
          const monthIdx = now.getMonth();
          const roman = ROMAN_MONTHS[monthIdx] || 'XI';
          const yy = String(now.getFullYear()).slice(-2);
          
          // Hitung urutan di bulan berjalan
          const countSnap = await dbAdmin.collection('store_part_loans')
            .where('date', '>=', `${now.getFullYear()}-${String(monthIdx + 1).padStart(2, '0')}-01`)
            .get();
          const seq = countSnap.size + 1;
          noPJ = `${String(seq).padStart(3, '0')}/PJ/${roman}/${yy}`;
        }

        // Potong stok jika tidak unlimited
        if (!isUnlimited) {
          tx.update(partRef, {
            stock: FieldValue.increment(-numQty),
            updatedAt: FieldValue.serverTimestamp(),
            lastUpdatedBy: actor.name,
          });
        }

        const loanRef = dbAdmin.collection('store_part_loans').doc();
        const price = typeof customPrice === 'number' ? customPrice : (partData.price || 0);

        const newLoan = {
          noPJ,
          date,
          storeName,
          reqBy: reqBy || '',
          customerName,
          customerPhone: customerPhone || '',
          sparepartId,
          sparepartName: partData.name || '',
          partNumber: partData.partNumber || '',
          qty: numQty,
          price,
          note: note.trim(),
          status: 'BORROWED',
          createdBy: actor.name,
          createdByEmail: actor.email,
          createdAt: FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp(),
        };

        tx.set(loanRef, newLoan);

        // Catat di sparepart_usage_log
        const logRef = dbAdmin.collection('sparepart_usage_log').doc();
        tx.set(logRef, {
          sparepartId,
          sparepartName: partData.name || '',
          quantity: numQty,
          actionType: 'LOAN_TO_STORE',
          note: `Pinjaman Toko ${storeName} (Cust: ${customerName}) · No PJ: ${noPJ}${note ? ` · ${note}` : ''}`,
          approvedBy: actor.name,
          approvedByUid: actor.uid,
          usedAt: FieldValue.serverTimestamp(),
          source: 'STORE_LOAN',
        });

        return { id: loanRef.id, noPJ };
      });

      return NextResponse.json({ success: true, ...result });
    } catch (err: any) {
      return NextResponse.json({ error: err.message || 'Gagal membuat pinjaman sparepart.' }, { status: 400 });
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
    const { loanId, customReturnCode, returnNote } = body;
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

        // Balikkan stok gudang
        const partRef = dbAdmin.collection('spareparts').doc(loan.sparepartId);
        const partSnap = await tx.get(partRef);
        if (partSnap.exists) {
          const partData = partSnap.data()!;
          if (!partData.unlimitedStock) {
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
    const { loanId } = body;
    if (!loanId) return NextResponse.json({ error: 'ID pinjaman tidak valid' }, { status: 400 });

    try {
      await dbAdmin.runTransaction(async (tx) => {
        const loanRef = dbAdmin.collection('store_part_loans').doc(loanId);
        const snap = await tx.get(loanRef);
        if (!snap.exists) throw new Error('Data tidak ditemukan');
        const loan = snap.data()!;

        // Jika status masih BORROWED, balikin stok
        if (loan.status === 'BORROWED') {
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

