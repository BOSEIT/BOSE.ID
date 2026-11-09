"use client";

import { useState } from 'react';
import { authHeaders } from '@/lib/ticketAccess';
import { billedRepairAmount } from '@/lib/serviceBilling';
import { PremiumAlert, PremiumConfirm } from '@/lib/premiumAlert';
import { UNCLAIMED_DAYS } from '@/lib/unclaimedPolicy';
import { FileText, X, CreditCard } from 'lucide-react';

interface CostApprovalPopupProps {
  ticketId: string;
  ticket: any;
  onApproved?: () => void;
  onRejected?: () => void;
}

// Popup kompak buat persetujuan biaya perbaikan — dipakai bareng di /service/[id]
// (Bose) dan /breville/service (yang sebelumnya SAMA SEKALI nggak punya cara buat
// customer approve/reject harga). Auto muncul begitu ada penawaran menunggu,
// alur satu popup (bukan kartu inline + modal konfirmasi terpisah kayak sebelumnya).
export default function CostApprovalPopup({ ticketId, ticket, onApproved, onRejected }: CostApprovalPopupProps) {
  const [dismissed, setDismissed] = useState(false);
  const [completed, setCompleted] = useState(false);
  const [agreed, setAgreed] = useState(false);
  const [showAgreeError, setShowAgreeError] = useState(false);
  const [busy, setBusy] = useState<'approve' | 'reject' | null>(null);

  const total = billedRepairAmount(ticket);

  const handleDecision = async (approved: boolean) => {
    // Tombol SENGAJA selalu bisa dipencet (bukan disabled/pointer-events-none) — kalau
    // belum centang, kasih reaksi jelas (checkbox jadi merah + teks peringatan) daripada
    // diem aja kayak nggak ngapa-ngapain, yang bisa kelihatan kayak "rusak" lagi.
    // Centang ini pernyataan SETUJU, jadi cuma syarat buat Setuju — menolak nggak boleh
    // lewat pernyataan setuju, tapi tetap dikonfirmasi biar nggak kepencet.
    if (approved && !agreed) { setShowAgreeError(true); return; }
    if (!approved) {
      const confirm = await PremiumConfirm.fire({
        title: 'Tolak Penawaran?',
        text: 'Tim kami akan menghubungi Anda untuk proses selanjutnya.',
        icon: 'warning',
        showCancelButton: true,
        confirmButtonText: 'Ya, Tolak',
        cancelButtonText: 'Kembali',
      });
      if (!confirm.isConfirmed) return;
    }
    setBusy(approved ? 'approve' : 'reject');
    try {
      const pin = ticket?.trackingPin || (typeof window !== 'undefined' ? localStorage.getItem('saved_pin_bose') : '') || '';
      const res = await fetch('/api/service/cost-decision', {
        method: 'POST',
        headers: await authHeaders(),
        body: JSON.stringify({ ticketId, pin, approved, unclaimedPolicyAccepted: approved && agreed }),
      });
      const data = await res.json().catch(() => ({}));
      // Udah diputusin duluan (tab lain / double-tap) — bukan error, popup cukup ditutup;
      // status terbaru nyusul lewat onSnapshot tiket.
      if (res.status === 409) {
        setCompleted(true);
        PremiumAlert.fire({ title: 'Sudah Diproses', text: data.error || 'Penawaran biaya ini sudah diproses sebelumnya.', icon: 'info' });
        return;
      }
      if (!res.ok) {
        throw new Error(data.error || 'Gagal memproses konfirmasi biaya.');
      }

      setCompleted(true);
      if (approved) {
        onApproved?.();
      } else {
        onRejected?.();
      }
    } catch (err: any) {
      PremiumAlert.fire({
        title: 'Gagal Memproses',
        text: err?.message || 'Terjadi kesalahan saat menyimpan konfirmasi biaya. Silakan coba lagi.',
        icon: 'error',
      });
    } finally {
      setBusy(null);
    }
  };

  if (completed) return null;

  if (dismissed) {
    return (
      <button
        onClick={() => setDismissed(false)}
        className="fixed bottom-24 left-1/2 -translate-x-1/2 z-[90] bg-black text-white px-5 py-3 rounded-full text-[11px] font-bold uppercase tracking-widest shadow-2xl flex items-center gap-2 animate-pulse"
      >
        <FileText size={13} /> Ada Penawaran Biaya Menunggu
      </button>
    );
  }

  return (
    <div className="fixed inset-0 z-[100] bg-black/50 backdrop-blur-md flex items-center justify-center p-4">
      {/* [+] FIX: dulu overflow-hidden + tinggi konten mengikuti isi (deskripsi + list
          item + catatan + total + 2 tombol) — di HP dengan viewport pendek (apalagi kalau
          item biaya banyak), tombol Setuju/Tolak di paling bawah bisa kepotong di luar
          layar dan nggak ada cara buat scroll ke sana. Kelihatannya "nggak bisa dipencet"
          padahal cuma nggak bisa dijangkau. Sekarang kartu ini yang scroll sendiri. */}
      <div className="bg-white w-full max-w-sm rounded-[2rem] shadow-2xl relative max-h-[90vh] overflow-y-auto">
        <button onClick={() => setDismissed(true)} className="absolute top-4 right-4 z-10 w-7 h-7 bg-white/10 hover:bg-white/20 rounded-full flex items-center justify-center text-white transition"><X size={14} /></button>
        <div className="bg-[#131317] px-6 py-5 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 bg-white/10 rounded-xl flex items-center justify-center shrink-0"><FileText size={18} className="text-white" /></div>
            <div>
              <p className="text-white font-black text-xs uppercase tracking-widest leading-none">Quotation</p>
              <p className="text-white/40 text-[9px] font-bold uppercase tracking-widest mt-1.5">#{ticketId.replace(/-/g, '').slice(0, 12)}</p>
            </div>
          </div>
        </div>
        <div className="p-6">
          <p className="text-[13px] text-gray-600 leading-relaxed mb-4">
            Rincian biaya perbaikan <b className="text-black">{ticket.productName}</b> Anda:
          </p>

          {ticket.costDetails && ticket.costDetails.length > 0 && (
            <div className="space-y-1.5 mb-4 max-h-40 overflow-y-auto">
              {ticket.costDetails.map((item: any, idx: number) => {
                const qty = Number(item.quantity || item.qty || 1);
                const lineTotal = item.isFree ? 0 : Number(item.price || 0) * qty;
                return (
                  <div key={idx} className="flex justify-between items-center bg-gray-50 border border-gray-100 px-3.5 py-2.5 rounded-xl">
                    <div>
                      <span className="text-[11px] font-bold text-gray-600 block">{item.name}</span>
                      {qty > 1 && !item.isFree && Number(item.price || 0) > 0 && (
                        <span className="text-[10px] text-gray-400 font-medium">
                          {qty}x @ Rp {Number(item.price || 0).toLocaleString('id-ID')}
                        </span>
                      )}
                      {qty > 1 && item.isFree && (
                        <span className="text-[10px] text-gray-400 font-medium">
                          {qty} unit
                        </span>
                      )}
                    </div>
                    <span className={`text-xs font-black shrink-0 ${item.isFree ? 'text-emerald-600' : 'text-black'}`}>
                      {item.isFree ? 'GRATIS' : `Rp ${lineTotal.toLocaleString('id-ID')}`}
                    </span>
                  </div>
                );
              })}
            </div>
          )}

          {ticket.costNotes && (
            <div className="mb-4 bg-yellow-50 border border-yellow-100 p-3.5 rounded-xl">
              <p className="text-[9px] font-black text-yellow-600 uppercase tracking-widest mb-1">Catatan Spesialis</p>
              <p className="text-[11px] text-yellow-800 italic leading-relaxed">"{ticket.costNotes}"</p>
            </div>
          )}

          <div className="bg-[#131317] rounded-2xl p-5 flex justify-between items-center mb-5">
            <div>
              <p className="text-[9px] text-gray-400 uppercase font-bold tracking-widest mb-1">Total Tagihan</p>
              {/* total udah otomatis benar (cuma jumlahin item yang nggak dicentang
                  Gratis) — nggak perlu ngecek ticket.isWarranty lagi di sini, karena
                  garansi bisa cuma nanggung SEBAGIAN item, bukan selalu semuanya. */}
              <p className="text-xl font-black text-white">{total === 0 ? 'GRATIS' : `Rp ${total.toLocaleString('id-ID')}`}</p>
            </div>
            <CreditCard size={24} className="text-white/20" />
          </div>

          {/* Checkbox persetujuan biaya & pemahaman batas pengambilan unit */}
          <div className="mb-4">
            <label className={`flex items-start gap-2.5 cursor-pointer select-none rounded-2xl p-3 border transition-colors ${showAgreeError ? 'bg-red-50/80 border-red-200' : 'bg-gray-50/80 border-gray-100 hover:bg-gray-50'}`}>
              <input
                type="checkbox"
                checked={agreed}
                onChange={(e) => { setAgreed(e.target.checked); if (e.target.checked) setShowAgreeError(false); }}
                className={`w-4 h-4 mt-0.5 rounded shrink-0 ${showAgreeError ? 'accent-red-600 ring-2 ring-red-400' : 'accent-black'}`}
              />
              <div className="text-[11px] leading-relaxed">
                <span className={showAgreeError ? 'text-red-600 font-bold' : 'text-gray-900 font-bold'}>
                  Saya menyetujui rincian biaya perbaikan ini
                </span>
                <p className="text-[10px] text-gray-500 mt-0.5 leading-normal">
                  Memahami unit wajib diambil dalam {UNCLAIMED_DAYS} hari setelah siap diambil (atau akan diproses daur ulang tanpa ganti rugi).
                </p>
              </div>
            </label>
            {showAgreeError && (
              <p className="text-[10px] text-red-600 font-bold mt-1.5 ml-1">⚠ Centang dulu untuk menyetujui rincian biaya &amp; ketentuan.</p>
            )}
          </div>

          <div className="flex gap-3">
            <button onClick={() => handleDecision(false)} disabled={!!busy} className="flex-1 bg-white border border-gray-200 text-gray-600 py-3.5 rounded-xl text-[10px] font-bold uppercase tracking-widest hover:bg-gray-50 hover:text-red-600 hover:border-red-200 transition disabled:opacity-40">
              {busy === 'reject' ? '...' : 'Tolak'}
            </button>
            <button onClick={() => handleDecision(true)} disabled={!!busy} className="flex-1 bg-black text-white py-3.5 rounded-xl text-[10px] font-bold uppercase tracking-widest hover:bg-gray-800 transition disabled:opacity-40">
              {busy === 'approve' ? '...' : 'Setuju'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
