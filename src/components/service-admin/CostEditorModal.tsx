"use client";

import { useState, useEffect } from 'react';
import { db, auth } from '@/lib/firebase';
import { collection, doc, updateDoc, addDoc, getDocs, serverTimestamp } from 'firebase/firestore';
import { readWarm, spareparts as sparepartsRef } from '@/lib/firestoreSaver';
import { X, DollarSign, Plus, Trash2, Check, Send } from 'lucide-react';
import toast from 'react-hot-toast';
import { computeCharges } from '@/lib/serviceBilling';
import { costProposalFields, costDirectSaveFields } from '@/lib/ticketCost';
import { canDirectSaveCost } from '@/lib/serviceRoles';
import { SearchPickerInput } from './SparepartTagPicker';

// Editor biaya perbaikan: ajukan ke pelanggan (butuh ACC) atau simpan langsung.
// Dulu cuma ada di Admin Chat Room — dipisah biar bisa dibuka juga langsung dari
// kartu Kanban Ticket Manager tanpa pindah halaman.

const EMPTY_ITEM = () => ({ name: '', price: '', quantity: '1', isApproved: false, isFree: false, productId: '', coaId: '', coaQuery: '', sparepartId: '' });

function initialCostState(t: any, spareparts: any[], coaList: any[]) {
  const existingItems = t.costDetails?.length
    ? t.costDetails.map((i: any) => ({
        name: i.name || '',
        price: i.price !== undefined ? String(i.price) : '',
        quantity: i.quantity !== undefined ? String(i.quantity) : (i.qty !== undefined ? String(i.qty) : '1'),
        isApproved: !!i.isApproved,
        isFree: !!i.isFree,
        productId: i.productId || '',
        coaId: i.coaId || '',
        coaQuery: i.coaCode ? `${i.coaCode} — ${i.coaName || ''}` : undefined,
        sparepartId: i.sparepartId || ''
      }))
    // Belum pernah diajukan biaya sama sekali — tapi teknisi udah nge-tag sparepart
    // pas diagnosa (dari pickupModal/reportModal). Kebawa otomatis ke sini biar Admin
    // nggak perlu nyari & pilih ulang, tinggal isi harga yang di master masih kosong.
    : t.neededSpareparts?.length
    ? t.neededSpareparts.map((tag: any) => {
        const sp = spareparts.find(s => s.id === tag.sparepartId);
        const coa = coaList.find(c => c.id === sp?.defaultCoaId);
        return {
          name: tag.name || sp?.name || '',
          price: sp?.price !== undefined && sp?.price !== null ? String(sp.price) : '',
          quantity: '1',
          isApproved: false,
          isFree: false,
          productId: sp?.partNumber || '',
          coaId: sp?.defaultCoaId || '',
          coaQuery: coa ? `${coa.code} — ${coa.name}` : '',
          sparepartId: tag.sparepartId || ''
        };
      })
    : [EMPTY_ITEM()];
  return {
    items: existingItems,
    notes: t.costNotes || '',
    discount: t.costDiscount ? String(t.costDiscount) : ''
  };
}

export default function CostEditorModal({ ticket, agent, isTechnician = false, onClose }: {
  ticket: any;
  agent: any;
  isTechnician?: boolean;
  onClose: () => void;
}) {
  const [spareparts, setSpareparts] = useState<any[]>([]);
  const [coaList, setCoaList] = useState<any[]>([]);
  const [costModal, setCostModal] = useState<{ items: any[]; notes: string; discount: string } | null>(null);

  // Master sparepart & COA dibaca sekali pas modal dibuka — isi awal item (dari tag
  // sparepart teknisi) butuh harga master, jadi form baru ditampilkan setelah kebaca.
  useEffect(() => {
    let cancelled = false;
    Promise.all([readWarm('spareparts', sparepartsRef()), getDocs(collection(db, 'chart_of_accounts'))])
      .then(([spSnap, coaSnap]) => {
        if (cancelled) return;
        const sps = spSnap.docs.map(d => ({ id: d.id, ...d.data() as any }));
        const coas = coaSnap.docs.map(d => ({ id: d.id, ...d.data() as any }));
        setSpareparts(sps);
        setCoaList(coas);
        setCostModal(initialCostState(ticket, sps, coas));
      })
      .catch(() => {
        if (cancelled) return;
        setCostModal(initialCostState(ticket, [], []));
      });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ticket?.id]);

  if (!costModal) {
    return (
      <div className="svc-mobile fixed inset-0 z-[200] bg-black/60 backdrop-blur-sm flex items-end md:items-center justify-center md:p-4">
        <div className="bg-white px-8 py-6 rounded-3xl shadow-2xl text-xs font-bold text-gray-500 uppercase tracking-widest">Memuat data biaya...</div>
      </div>
    );
  }

  const handleAddCostItem = () => {
    setCostModal({ ...costModal, items: [...costModal.items, EMPTY_ITEM()] });
  };
  const handleRemoveCostItem = (index: number) => {
    const newItems = costModal.items.filter((_, i) => i !== index);
    setCostModal({ ...costModal, items: newItems });
  };

  const submitCostProposal = async () => {
    const validItems = costModal.items
      // Item gratis boleh nol/kosong harganya (mis. jasa cek doang, gratis) — cuma item
      // BERBAYAR yang wajib ada nominal, biar admin nggak kelewat nulis 0 tanpa sadar.
      .filter(item => item.name.trim() !== '' && (item.isFree || Number(item.price) > 0))
      .map((item: any) => {
        const coa = coaList.find(c => c.id === item.coaId);
        const qty = Math.max(1, parseInt(String(item.quantity || item.qty || '1'), 10) || 1);
        // coaQuery cuma buffer teks pencarian di UI — jangan ikut kesimpen ke Firestore.
        return {
          name: item.name.trim(),
          price: item.price,
          quantity: qty,
          isApproved: item.isApproved,
          isFree: !!item.isFree,
          productId: item.productId || '',
          coaId: item.coaId || '',
          coaCode: coa?.code || '',
          coaName: coa?.name || '',
          sparepartId: item.sparepartId || '',
        };
      });
    if (validItems.length === 0) return toast.error("Minimal harus ada 1 komponen dengan harga valid!");

    // Nilai total komponen (buat catatan internal) VS yang beneran ditagih ke customer
    // (item yang dicentang Gratis nggak ikut dijumlah) — dua angka ini BISA beda kalau
    // sebagian item di-cover garansi dan sebagian nggak (partial coverage).
    // Nominal (diskon di-clamp, item gratis nggak dihitung) + status: lihat lib/ticketCost.
    // Unit yang udah selesai dikerjain nggak diturunin balik ke 'Waiting Approval'; badge
    // 🛡️ Garansi otomatis nyala kalau ada item yang dicentang gratis.
    const { fullValue, discount, total: finalTotal, hasFreeItem: hasAnyFreeItem } = computeCharges(validItems, costModal.discount);
    const paidSoFar = Number(ticket?.paymentConfirmedAmount || 0);
    const paymentSyncFields = paidSoFar > 0
      ? {
          paymentConfirmed: finalTotal <= paidSoFar,
          paymentStatus: finalTotal <= paidSoFar ? 'PAID' : 'PARTIAL',
        }
      : {};
    const toastId = toast.loading("Mengirim pengajuan harga...");

    try {
      await updateDoc(doc(db, "tickets", ticket.id), {
        ...costProposalFields(ticket, validItems, costModal.discount),
        ...paymentSyncFields,
        costNotes: costModal.notes || "",
        updatedAt: serverTimestamp(),
        unreadCustomer: true,
        lastMessage: "Pemberitahuan Biaya Perbaikan"
      });

      // Rincian per-item: item gratis ditandai GRATIS, item bayar tetap nampilin
      // nominal (dikali kuantiti jika qty > 1) — BUKAN lagi "gratis semua atau bayar semua" kayak dulu, karena garansi
      // sering cuma nanggung sebagian (mis. sparepart di-cover, jasa servis tetap bayar).
      let detailText = validItems.map(item => {
        const qty = Number(item.quantity) || 1;
        const lineTotal = item.isFree ? 0 : Number(item.price || 0) * qty;
        const qtyStr = qty > 1 ? ` (${qty}x @ Rp ${Number(item.price || 0).toLocaleString('id-ID')})` : '';
        return `- ${item.name}${qtyStr}: ${item.isFree ? 'GRATIS (Garansi)' : `Rp ${lineTotal.toLocaleString('id-ID')}`}`;
      }).join('\n');
      let totalLine = finalTotal === 0
        ? 'GRATIS (Ditanggung Garansi)'
        : hasAnyFreeItem
          ? `Rp ${finalTotal.toLocaleString('id-ID')} (sebagian ditanggung garansi — nilai penuh Rp ${fullValue.toLocaleString('id-ID')})`
          : `Rp ${finalTotal.toLocaleString('id-ID')}`;
      let msgText = `[PENGAJUAN BIAYA PERBAIKAN]\n\nTim teknisi kami telah melakukan pengecekan dan berikut adalah rincian komponen/jasa yang dibutuhkan:\n\n${detailText}${discount > 0 ? `\n\n*Diskon: -Rp ${discount.toLocaleString('id-ID')}*` : ''}\n\n*Total Ditagih: ${totalLine}*`;

      if (costModal.notes) msgText += `\n\n*Catatan Tambahan:* ${costModal.notes}`;
      msgText += `\n\nSilakan klik tombol Setuju atau Tolak di halaman tiket Anda.`;

      await addDoc(collection(db, `tickets/${ticket.id}/messages`), {
        text: msgText, senderId: 'system', senderName: 'Sistem Billing', isSystem: true, createdAt: serverTimestamp()
      });
      await addDoc(collection(db, `tickets/${ticket.id}/logs`), { text: `Admin mengajukan biaya perbaikan — Total Ditagih: ${totalLine}`, createdAt: serverTimestamp() });

      // [+] TEMBAK EMAIL TAGIHAN
      if (ticket.userEmail) {
        const emailMsg = finalTotal === 0
          ? `Perbaikan Anda GRATIS — ditanggung penuh oleh garansi ${ticket.brand || 'Bose'}. Silakan cek & setujui melalui tautan tiket Anda.`
          : hasAnyFreeItem
            ? `Sebagian biaya perbaikan Anda ditanggung garansi. Total yang perlu dibayar: Rp ${finalTotal.toLocaleString('id-ID')}. Silakan cek rincian dan setujui melalui tautan tiket Anda.`
            : `Kami telah melampirkan rincian biaya perbaikan sebesar Rp ${finalTotal.toLocaleString('id-ID')}. Silakan cek dan setujui melalui tautan tiket Anda.`;
        fetch('/api/send-service-email', {
          method: 'POST', headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${await auth.currentUser?.getIdToken() ?? ''}` },
          body: JSON.stringify({ email: ticket.userEmail, ticketId: ticket.id, status: 'Waiting Approval', brand: ticket.brand, message: emailMsg })
        }).catch(err => console.warn("Email error:", err));
      }

      // Balikin harga yang barusan diketik/dipilih admin ke master sparepart, biar
      // pengajuan berikutnya udah keisi harga terbaru otomatis — hanya buat item yang
      // memang dipilih dari master (punya sparepartId), bukan item ketik bebas.
      validItems.forEach(item => {
        if (item.sparepartId && Number(item.price) > 0) {
          updateDoc(doc(db, 'spareparts', item.sparepartId), { price: Number(item.price) }).catch(() => {});
        }
      });

      toast.success("Pengajuan harga terkirim ke pelanggan!", { id: toastId });
      onClose();
    } catch (e) { toast.error("Gagal mengajukan harga.", { id: toastId }); }
  };

  const saveCostDirectly = async () => {
    const validItems = costModal.items
      .filter(item => item.name && item.name.trim() !== '' && (item.isFree || Number(item.price) > 0))
      .map((item: any) => {
        const coa = coaList.find(c => c.id === item.coaId);
        const qty = Math.max(1, parseInt(String(item.quantity || item.qty || '1'), 10) || 1);
        return {
          name: item.name.trim(),
          price: Number(item.price || 0),
          quantity: qty,
          isApproved: true,
          isFree: !!item.isFree,
          productId: item.productId || '',
          coaId: item.coaId || '',
          coaCode: coa?.code || item.coaCode || '',
          coaName: coa?.name || item.coaName || '',
          sparepartId: item.sparepartId || '',
        };
      });

    if (validItems.length === 0) return toast.error("Minimal harus ada 1 komponen dengan harga valid!");

    const { total: finalTotal } = computeCharges(validItems, costModal.discount);
    const paidSoFar = Number(ticket?.paymentConfirmedAmount || 0);
    const paymentSyncFields = paidSoFar > 0
      ? {
          paymentConfirmed: finalTotal <= paidSoFar,
          paymentStatus: finalTotal <= paidSoFar ? 'PAID' : 'PARTIAL',
        }
      : {};
    const directFields = costDirectSaveFields(ticket, validItems, costModal.discount, agent?.name || agent?.email);
    const toTech = directFields.status === 'Approved - Ready to Repair';
    const toPart = directFields.status === 'Waiting Sparepart';
    const toastId = toast.loading("Menyimpan rincian biaya...");

    try {
      await updateDoc(doc(db, "tickets", ticket.id), {
        ...directFields,
        ...paymentSyncFields,
        costNotes: costModal.notes || "",
        updatedAt: serverTimestamp(),
      });

      validItems.forEach(item => {
        if (item.sparepartId && Number(item.price) > 0) {
          updateDoc(doc(db, 'spareparts', item.sparepartId), { price: Number(item.price) }).catch(() => {});
        }
      });

      const userLabel = isTechnician ? `Teknisi ${agent.name || agent.email}` : `Admin ${agent.name || agent.email}`;
      await addDoc(collection(db, `tickets/${ticket.id}/logs`), {
        text: `${userLabel} memperbarui rincian biaya perbaikan menjadi Rp ${finalTotal.toLocaleString('id-ID')} (disimpan langsung tanpa approval).${toTech ? ' Tiket diteruskan ke antrean perbaikan teknisi.' : toPart ? ' Tiket menunggu sparepart.' : ''}`,
        createdAt: serverTimestamp(),
      });

      toast.success(toTech ? 'Biaya disimpan — tiket diteruskan ke teknisi!' : toPart ? 'Biaya disimpan — tiket menunggu sparepart.' : 'Biaya perbaikan berhasil disimpan!', { id: toastId });
      onClose();
    } catch (e: any) {
      toast.error(e?.message || "Gagal menyimpan biaya.", { id: toastId });
    }
  };

  return (
      <div className="svc-mobile fixed inset-0 z-[200] bg-black/60 backdrop-blur-sm flex items-end md:items-center justify-center md:p-4">
        <div className="bg-white p-8 max-md:p-5 max-md:pb-[calc(1.25rem+env(safe-area-inset-bottom))] rounded-3xl max-md:rounded-b-none max-md:max-w-none max-md:max-h-[92dvh] max-md:overflow-y-auto max-w-lg w-full shadow-2xl relative max-h-[90vh] flex flex-col">
          <button aria-label="Tutup" onClick={onClose} className="absolute top-5 right-5 text-gray-400 hover:text-black"><X size={20} /></button>
          <div className="w-16 h-16 bg-green-50 text-green-600 rounded-full flex items-center justify-center mx-auto mb-4 shrink-0"><DollarSign size={32}/></div>
          <h3 className="text-xl font-extrabold mb-1 uppercase tracking-widest text-center text-black shrink-0">
            {ticket?.costStatus === 'Approved' ? 'Edit Biaya Perbaikan' : 'Atur / Ajukan Biaya'}
          </h3>
          <p className="text-[11px] text-gray-400 text-center mb-2">
            {canDirectSaveCost(agent) ? 'Ubah rincian biaya atau harga. Klik "Simpan Langsung" untuk memproses tanpa perlu persetujuan ulang pelanggan.' : 'Ubah rincian biaya atau harga, lalu ajukan ke pelanggan untuk disetujui.'}
          </p>
          {Number(ticket?.paymentConfirmedAmount || 0) > 0 && (
            <div className="mb-2 px-3.5 py-2.5 rounded-2xl bg-emerald-50 border border-emerald-200 text-[11px] text-emerald-900">
              <b>Sudah dibayar:</b> Rp {Number(ticket.paymentConfirmedAmount).toLocaleString('id-ID')} ({ticket.paymentMethod || 'DOKU'}). Jika nominal diubah lebih besar, sistem otomatis hanya menagih selisih kekurangannya.
            </div>
          )}
          
          <div className="flex-1 overflow-y-auto pr-2 custom-scrollbar space-y-3 mb-4 mt-2">
            {costModal.items.map((item, index) => (
              <div key={index} className="flex items-start gap-3 p-3.5 rounded-2xl border bg-gray-50 border-gray-100">
                <div className="flex-1 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-[10px] font-black text-gray-400 uppercase tracking-widest">
                      Item #{index + 1}
                    </span>
                    {item.isApproved && (
                      <span className="text-[10px] bg-emerald-100 text-emerald-700 font-bold uppercase tracking-widest px-2 py-0.5 rounded">
                        Telah Disetujui
                      </span>
                    )}
                  </div>
                  <SearchPickerInput
                    value={item.name}
                    placeholder="Cari Sparepart (Nama, No. Part, atau Product ID)..."
                    options={spareparts}
                    getLabel={sp => sp.name}
                    getSubLabel={sp => [sp.partNumber, sp.productId, sp.brand].filter(Boolean).join(' · ') || undefined as any}
                    getSearchText={sp => `${sp.name} ${sp.partNumber || ''} ${sp.productId || ''}`}
                    onTextChange={(val) => {
                      const newItems: any[] = [...costModal.items];
                      newItems[index].name = val;
                      newItems[index].productId = '';
                      newItems[index].sparepartId = '';
                      setCostModal({ ...costModal, items: newItems });
                    }}
                    onSelect={(sp) => {
                      const newItems: any[] = [...costModal.items];
                      newItems[index].name = sp.name;
                      // Harga master jadi harga awal — kalau admin ngetik ulang, harga baru itu
                      // yang nanti balik ditimpakan ke master sparepart pas disimpan (lihat write-back).
                      newItems[index].price = sp.price !== undefined && sp.price !== null ? String(sp.price) : '';
                      // Field ini ("productId" di costDetails, tampil sbg "Product ID" di invoice
                      // pelanggan) HARUS diisi dari No. Part (partNumber) — BUKAN dari sp.productId,
                      // yang sebenernya ID internal Firestore relasi "Untuk Produk Apa?" (mis.
                      // "9O8o71rLlJITLsbcUXE5"), nggak berarti apa-apa buat pelanggan.
                      newItems[index].productId = sp.partNumber || '';
                      newItems[index].sparepartId = sp.id;
                      newItems[index].coaId = sp.defaultCoaId || newItems[index].coaId || '';
                      const coa = coaList.find(c => c.id === newItems[index].coaId);
                      newItems[index].coaQuery = coa ? `${coa.code} — ${coa.name}` : '';
                      setCostModal({ ...costModal, items: newItems });
                    }}
                  />

                  <div className="flex items-center gap-2">
                    <div className="w-20 shrink-0 relative">
                      <input
                        type="number"
                        min="1"
                        placeholder="1"
                        value={item.quantity ?? '1'}
                        onChange={(e) => {
                          const newItems = [...costModal.items];
                          newItems[index].quantity = e.target.value;
                          setCostModal({ ...costModal, items: newItems });
                        }}
                        className="w-full pl-7 pr-1.5 py-2 bg-white border border-gray-200 rounded-xl text-xs font-bold text-center focus:outline-none focus:border-black"
                        title="Jumlah / Qty"
                      />
                      <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-[10px] font-black text-gray-400 uppercase pointer-events-none">
                        Qty
                      </span>
                    </div>
                    <div className="flex-1 flex items-center gap-1.5">
                      <span className="text-xs font-extrabold text-gray-400">Rp</span>
                      <input
                        type="number" placeholder="Harga Satuan"
                        value={item.price} onChange={(e) => {
                           const newItems = [...costModal.items];
                           newItems[index].price = e.target.value;
                           setCostModal({ ...costModal, items: newItems });
                        }}
                        className="w-full px-3.5 py-2 bg-white border border-gray-200 rounded-xl text-xs font-bold focus:outline-none focus:border-black disabled:bg-gray-100 disabled:text-gray-400"
                      />
                    </div>
                  </div>

                  {Number(item.quantity || 1) > 1 && !item.isFree && Number(item.price || 0) > 0 && (
                    <div className="text-[10px] font-bold text-gray-500 text-right pr-1">
                      Subtotal: <span className="text-black font-extrabold">Rp {(Number(item.price || 0) * (Math.max(1, parseInt(item.quantity, 10) || 1))).toLocaleString('id-ID')}</span>
                    </div>
                  )}

                  <label className="flex items-center gap-2 px-1 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={!!item.isFree}
                      onChange={(e) => {
                        const newItems = [...costModal.items];
                        // Harga part TETAP disimpan walau gratis — yang nol cuma tagihannya
                        // (isFree). Laporan Excel butuh nilai aslinya buat kolom Harga +
                        // Diskon 100%, bukan harga 0.
                        newItems[index].isFree = e.target.checked;
                        setCostModal({ ...costModal, items: newItems });
                      }}
                      className="w-4 h-4 rounded accent-emerald-600"
                    />
                    <span className="text-[10px] font-bold text-emerald-700 uppercase tracking-widest">Gratis (Ditanggung Garansi)</span>
                  </label>

                  <div className="flex items-center gap-2">
                    <input
                      type="text" placeholder="No. Part (Opsional)"
                      value={item.productId || ''} onChange={(e) => {
                        const newItems: any[] = [...costModal.items];
                        newItems[index].productId = e.target.value;
                        setCostModal({ ...costModal, items: newItems });
                      }}
                      className="w-full px-4 py-2 bg-white border border-gray-200 rounded-xl text-xs font-bold focus:outline-none focus:border-black"
                    />
                    <SearchPickerInput
                      value={item.coaQuery ?? (coaList.find(c => c.id === item.coaId) ? `${coaList.find(c => c.id === item.coaId)?.code} — ${coaList.find(c => c.id === item.coaId)?.name}` : '')}
                      placeholder="Cari COA (Kode atau Nama)..."
                      options={coaList}
                      getLabel={c => c.code}
                      getSubLabel={c => c.name}
                      getSearchText={c => `${c.code} ${c.name}`}
                      onTextChange={(val) => {
                        const newItems: any[] = [...costModal.items];
                        newItems[index].coaQuery = val;
                        newItems[index].coaId = '';
                        setCostModal({ ...costModal, items: newItems });
                      }}
                      onSelect={(c) => {
                        const newItems: any[] = [...costModal.items];
                        newItems[index].coaId = c.id;
                        newItems[index].coaQuery = `${c.code} — ${c.name}`;
                        setCostModal({ ...costModal, items: newItems });
                      }}
                    />
                  </div>
                </div>
                
                {costModal.items.length > 1 && (
                  <button aria-label="Hapus Komponen" onClick={() => handleRemoveCostItem(index)} className="p-2.5 text-red-400 hover:text-red-600 bg-white border border-gray-200 hover:bg-red-50 rounded-xl transition mt-5" title="Hapus Komponen"><Trash2 size={15}/></button>
                )}
              </div>
            ))}

            <button onClick={handleAddCostItem} className="w-full py-3 border-2 border-dashed border-gray-300 text-gray-500 rounded-2xl text-[10px] font-bold uppercase tracking-widest hover:border-black hover:text-black transition flex items-center justify-center gap-2">
              <Plus size={14}/> Tambah Komponen
            </button>
          </div>
          
          <div className="mb-4 px-2">
            <label className="text-[10px] font-bold text-gray-400 uppercase tracking-widest mb-1 block">Catatan Tambahan (Opsional)</label>
            <textarea 
              rows={2}
              value={costModal.notes}
              onChange={(e) => setCostModal({ ...costModal, notes: e.target.value })}
              className="w-full px-4 py-3 bg-gray-50 border border-gray-200 rounded-xl text-xs font-medium focus:outline-none focus:border-black resize-none"
            ></textarea>
          </div>

          <div className="pt-4 border-t border-gray-100 shrink-0">
             <div className="flex justify-between items-center mb-1 px-2 text-[10px] font-bold text-gray-400 uppercase tracking-widest">
                <span>Nilai Total Komponen</span>
                <span>Rp {costModal.items.reduce((sum, item) => sum + (Number(item.price || 0) * (Math.max(1, parseInt(item.quantity, 10) || 1))), 0).toLocaleString('id-ID')}</span>
             </div>
             <div className="flex justify-between items-center mb-3 px-2">
                <span className="text-[10px] font-bold text-gray-400 uppercase tracking-widest">Diskon</span>
                <div className="flex items-center gap-1.5">
                   <span className="text-xs font-extrabold text-gray-400">Rp</span>
                   <input
                      type="number" min="0" placeholder="0"
                      value={costModal.discount || ''}
                      onChange={(e) => setCostModal({ ...costModal, discount: e.target.value })}
                      className="w-32 px-3 py-1.5 bg-white border border-gray-200 rounded-lg text-xs font-bold text-right focus:outline-none focus:border-black"
                   />
                </div>
             </div>
             <div className="flex justify-between items-center mb-5 px-2">
                <span className="text-sm font-extrabold text-gray-500 uppercase tracking-widest">Total Ditagih:</span>
                <span className="text-2xl font-black text-black">
                   Rp {Math.max(0, costModal.items.reduce((sum, item) => sum + (item.isFree ? 0 : (Number(item.price || 0) * (Math.max(1, parseInt(item.quantity, 10) || 1)))), 0) - (Number(costModal.discount) || 0)).toLocaleString('id-ID')}
                </span>
             </div>
             <div className="flex flex-col sm:flex-row gap-2.5">
                <button
                  type="button"
                  onClick={onClose}
                  className="py-3 px-4 bg-gray-100 text-gray-600 text-[10px] font-bold uppercase tracking-widest rounded-xl hover:bg-gray-200 transition"
                >
                  Batal
                </button>
                {canDirectSaveCost(agent) && <button
                  type="button"
                  onClick={saveCostDirectly}
                  className="flex-1 py-3 px-4 bg-emerald-600 text-white text-[10px] font-bold uppercase tracking-widest rounded-xl hover:bg-emerald-700 transition flex items-center justify-center gap-1.5 shadow-sm"
                  title="Simpan perubahan biaya langsung tanpa approval pelanggan"
                >
                  <Check size={14}/> Simpan Langsung (Tanpa Approval)
                </button>}
                <button
                  type="button"
                  onClick={submitCostProposal}
                  className="py-3 px-4 bg-black text-white text-[10px] font-bold uppercase tracking-widest rounded-xl hover:bg-gray-800 transition flex items-center justify-center gap-1.5"
                  title="Ajukan biaya ke pelanggan agar disetujui di tiket"
                >
                  <Send size={14}/> Ajukan ke Pelanggan
                </button>
             </div>
          </div>
        </div>
      </div>
  );
}
