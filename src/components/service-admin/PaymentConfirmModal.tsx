"use client";

import { useEffect, useState } from 'react';
import { Wallet, X, Camera, User, Package, Ban, CheckCircle2 } from 'lucide-react';
import { storage } from '@/lib/firebase';
import { ref, uploadBytes, getDownloadURL } from 'firebase/storage';
import toast from 'react-hot-toast';
import { outstandingCancelFee } from '@/lib/ticketCancel';
import { billedRepairAmount } from '@/lib/serviceBilling';

interface PaymentConfirmModalProps {
  isOpen: boolean;
  ticket: any;
  onClose: () => void;
  onConfirm: (amount: number, method: string, customerPhotoUrl: string, itemPhotoUrl: string, photoBypassed: boolean) => Promise<void>;
  // Cuma Front Desk (staff akses penuh) yang boleh lewatin foto bukti — staff
  // yang cuma dikasih permission Frontliner (mode terbatas) WAJIB selalu foto,
  // ngga dikasih checkbox-nya sama sekali.
  canBypassPhotoProof?: boolean;
}

const PAYMENT_METHODS = ['Cash', 'Transfer', 'QRIS', 'EDC', 'Gratis (Void)', 'Gratis (Garansi)', 'Gratis (Part Discontinued)', 'Gratis (Tanpa Biaya)'];

// Satu input foto (customer ATAU barang) — preview lokal langsung dari file yang
// dipilih, upload beneran baru kejadian pas submit (bukan pas pilih file), biar
// kalau staff batal nggak nyampah file kepake di Storage.
function PhotoPicker({ label, icon: Icon, file, onChange }: { label: string; icon: any; file: File | null; onChange: (f: File | null) => void }) {
  const previewUrl = file ? URL.createObjectURL(file) : null;
  return (
    <div>
      <label className="text-[10px] font-bold text-gray-400 uppercase tracking-widest mb-2 flex items-center gap-1.5"><Icon size={11}/> {label}</label>
      <label className="relative flex items-center justify-center h-24 border-2 border-dashed border-gray-200 rounded-xl cursor-pointer hover:border-emerald-400 transition overflow-hidden bg-gray-50">
        {previewUrl ? (
          <img src={previewUrl} alt={label} className="w-full h-full object-cover" />
        ) : (
          <div className="flex flex-col items-center gap-1 text-gray-300">
            <Camera size={20} />
            <span className="text-[9px] font-bold uppercase tracking-widest">Ambil/Pilih Foto</span>
          </div>
        )}
        <input
          type="file"
          accept="image/*"
          capture="environment"
          className="hidden"
          onChange={(e) => onChange(e.target.files?.[0] || null)}
        />
      </label>
    </div>
  );
}

// Modal terpusat buat langkah PENUTUP tiket servis (baik jalur pickup di toko yang
// sama, maupun jalur "Arrived at Store" setelah dikirim dari service center pusat).
// Sengaja dipakai bareng oleh TicketManagement.tsx (Kanban) & AdminChatRoom.tsx (Chat
// Room) — sebelumnya dua tempat itu masing-masing nutup tiket langsung tanpa nyatet
// nominal/metode bayar sama sekali, jadi After Sales nggak punya cara nyocokin uang
// masuk ke tiket mana. Satu komponen ini yang jadi sumber kebenaran biar dua tempat
// itu nggak makin menyimpang.
export default function PaymentConfirmModal({ isOpen, ticket, onClose, onConfirm, canBypassPhotoProof = false }: PaymentConfirmModalProps) {
  const [amount, setAmount] = useState('0');
  const [method, setMethod] = useState('Cash');
  const [submitting, setSubmitting] = useState(false);
  const [customerPhoto, setCustomerPhoto] = useState<File | null>(null);
  const [itemPhoto, setItemPhoto] = useState<File | null>(null);
  const [bypassPhoto, setBypassPhoto] = useState(false);

  useEffect(() => {
    if (isOpen && ticket) {
      // Tiket batal: yang ditagih cuma cancel fee (kalau belum lunas), bukan penawaran
      // biaya perbaikan yang udah ditolak.
      const defaultAmount = ticket.isCancelled
        ? outstandingCancelFee(ticket)
        : billedRepairAmount(ticket);
      setAmount(String(defaultAmount));
      if (ticket.isCancelled) {
        setMethod(defaultAmount > 0 ? 'Cash' : 'Gratis (Tanpa Biaya)');
      } else if (ticket.voidCheck) {
        setMethod('Gratis (Void)');
      } else if (ticket.partDiscontinued) {
        setMethod('Gratis (Part Discontinued)');
      } else if (ticket.isWarranty && defaultAmount === 0) {
        // Garansi sebagian (masih ada item bayar) tetap ditagih — dulu langsung "Gratis".
        setMethod('Gratis (Garansi)');
      } else if (defaultAmount > 0) {
        setMethod('Cash');
      } else {
        setMethod('Gratis (Tanpa Biaya)');
      }
      setSubmitting(false);
      setCustomerPhoto(null);
      setItemPhoto(null);
      setBypassPhoto(false);
    }
  }, [isOpen, ticket]);

  if (!isOpen) return null;

  const amountNum = Number(amount);
  // Foto customer + foto barang WAJIB kecuali Front Desk secara eksplisit
  // nyentang bypass — bukti serah terima fisik, biar ngga ada sengketa "saya
  // belum ambil" di kemudian hari. Frontliner ngga pernah dikasih opsi ini.
  const photoOk = (canBypassPhotoProof && bypassPhoto) || (!!customerPhoto && !!itemPhoto);
  const isValid = amount.trim() !== '' && !isNaN(amountNum) && amountNum >= 0 && photoOk;

  const handleSubmit = async () => {
    if (!isValid) return;
    setSubmitting(true);
    try {
      if (canBypassPhotoProof && bypassPhoto) {
        await onConfirm(amountNum, method, '', '', true);
        return;
      }
      if (!customerPhoto || !itemPhoto) return;
      const uploadToastId = toast.loading('Mengunggah foto bukti serah terima...');
      try {
        const [customerSnap, itemSnap] = await Promise.all([
          uploadBytes(ref(storage, `pickup_proofs/${ticket.id}/customer_${Date.now()}_${customerPhoto.name}`), customerPhoto),
          uploadBytes(ref(storage, `pickup_proofs/${ticket.id}/item_${Date.now()}_${itemPhoto.name}`), itemPhoto),
        ]);
        const [customerPhotoUrl, itemPhotoUrl] = await Promise.all([
          getDownloadURL(customerSnap.ref),
          getDownloadURL(itemSnap.ref),
        ]);
        toast.dismiss(uploadToastId);
        await onConfirm(amountNum, method, customerPhotoUrl, itemPhotoUrl, false);
      } catch (uploadErr) {
        toast.dismiss(uploadToastId);
        toast.error('Gagal mengunggah foto bukti. Coba lagi.');
        throw uploadErr;
      }
    } finally {
      setSubmitting(false);
    }
  };

  const isZeroCost = !!ticket?.voidCheck || !!ticket?.partDiscontinued || amountNum === 0;

  return (
    <div className="fixed inset-0 z-[200] bg-black/60 flex items-center justify-center p-4 backdrop-blur-sm">
      <div className="bg-white rounded-3xl w-full max-w-sm shadow-2xl overflow-hidden">
        <div className="p-6 border-b border-gray-100 flex justify-between items-center bg-emerald-50">
          <h3 className="font-black text-emerald-700 uppercase tracking-widest text-sm flex items-center gap-2">
            {isZeroCost ? <Package size={18} /> : <Wallet size={18} />} {isZeroCost ? 'Serah Terima Unit' : 'Diambil & Bayar'}
          </h3>
          <button onClick={onClose} className="text-emerald-400 hover:text-emerald-600"><X size={20} /></button>
        </div>
        <div className="p-6">
          <p className="text-xs text-gray-500 mb-4 leading-relaxed">
            {isZeroCost
              ? <>Konfirmasi perangkat sudah diserahkan kembali kepada pelanggan <b>{ticket?.userName || ''}</b> (bebas biaya). Tiket akan ditutup permanen.</>
              : <>Konfirmasi perangkat sudah diserahkan ke pelanggan <b>{ticket?.userName || ''}</b> dan pembayaran sudah diterima di toko. Tiket akan ditutup permanen.</>}
          </p>

          {ticket?.isCancelled && (
            <div className="mb-4 p-3 bg-red-50 border border-red-200 rounded-xl text-xs">
              <p className="font-bold text-red-700 flex items-center gap-1.5"><Ban size={13}/> Perbaikan Dibatalkan</p>
              <p className="text-[11px] text-red-600 mt-1 leading-relaxed">
                {outstandingCancelFee(ticket) > 0
                  ? <>Tagih Cancel Fee <b>Rp {outstandingCancelFee(ticket).toLocaleString('id-ID')}</b> saat serah terima. Tiket masuk arsip sebagai Cancelled.</>
                  : <>Tanpa biaya{ticket.cancelFeePaid ? ' (cancel fee sudah lunas)' : ''}. Tiket masuk arsip sebagai Cancelled.</>}
              </p>
            </div>
          )}

          {ticket?.voidCheck && (
            <div className="mb-4 p-3 bg-gray-50 border border-gray-200 rounded-xl text-xs">
              <p className="font-bold text-gray-700 flex items-center gap-1.5"><Ban size={13} className="text-gray-500"/> Tiket Void (Bebas Biaya)</p>
              {ticket.techNotes && <p className="text-[11px] text-gray-600 mt-1 leading-relaxed">Catatan teknisi: <b>{ticket.techNotes}</b></p>}
            </div>
          )}

          <label className="text-[10px] font-bold text-gray-400 uppercase tracking-widest mb-2 block">Nominal Diterima</label>
          <div className="relative mb-4">
            <span className="absolute left-4 top-1/2 -translate-y-1/2 text-gray-400 font-bold text-sm">Rp</span>
            <input
              type="number"
              min="0"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              className="w-full pl-10 pr-4 py-3 bg-gray-50 border border-gray-200 rounded-xl font-black text-sm text-gray-800 focus:outline-none focus:border-emerald-400"
            />
          </div>

          <label className="text-[10px] font-bold text-gray-400 uppercase tracking-widest mb-2 block">Metode Pembayaran</label>
          <select
            value={method}
            onChange={(e) => setMethod(e.target.value)}
            className="w-full px-4 py-3 bg-gray-50 border border-gray-200 rounded-xl font-bold text-sm text-gray-800 focus:outline-none focus:border-emerald-400 mb-6"
          >
            {PAYMENT_METHODS.map(m => <option key={m} value={m}>{m}</option>)}
          </select>

          <div className="flex items-center justify-between mb-2">
            <p className="text-[10px] font-bold text-gray-400 uppercase tracking-widest">Bukti Serah Terima {bypassPhoto ? '(Dilewati)' : '(Wajib)'}</p>
            {canBypassPhotoProof && (
              <label className="flex items-center gap-1.5 text-[9px] font-bold text-gray-500 cursor-pointer select-none">
                <input type="checkbox" checked={bypassPhoto} onChange={(e) => setBypassPhoto(e.target.checked)} className="accent-emerald-600" />
                Lewati foto
              </label>
            )}
          </div>
          {!bypassPhoto && (
            <div className="grid grid-cols-2 gap-3 mb-6">
              <PhotoPicker label="Foto Customer" icon={User} file={customerPhoto} onChange={setCustomerPhoto} />
              <PhotoPicker label="Foto Barang" icon={Package} file={itemPhoto} onChange={setItemPhoto} />
            </div>
          )}
          {bypassPhoto && (
            <p className="text-[10px] text-amber-600 bg-amber-50 border border-amber-100 rounded-lg px-3 py-2 mb-6 leading-relaxed">
              Bukti foto dilewati — tercatat di tiket sebagai "dilewati oleh Front Desk", bukan bukti serah terima biasa.
            </p>
          )}

          <div className="flex gap-2">
            <button onClick={onClose} disabled={submitting} className="flex-1 py-3.5 text-xs font-bold text-gray-500 bg-gray-100 hover:bg-gray-200 rounded-xl transition disabled:opacity-50">Batal</button>
            <button onClick={handleSubmit} disabled={submitting || !isValid} className="flex-[2] py-3.5 text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-700 rounded-xl transition disabled:opacity-50">
              {submitting ? 'Menyimpan...' : 'Konfirmasi & Tutup Tiket'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
