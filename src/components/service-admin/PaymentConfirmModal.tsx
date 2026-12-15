"use client";

import { useEffect, useState, type ComponentType } from 'react';
import {
  Wallet,
  X,
  Camera,
  User,
  Package,
  Ban,
  CheckCircle2,
  CreditCard,
  ExternalLink,
  Copy,
  RefreshCw,
} from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import { storage } from '@/lib/firebase';
import { ref, uploadBytes, getDownloadURL } from 'firebase/storage';
import toast from 'react-hot-toast';
import { outstandingCancelFee } from '@/lib/ticketCancel';
import { billedRepairAmount } from '@/lib/serviceBilling';
import { authHeaders } from '@/lib/ticketAccess';
import { isDokuClientEnabled } from '@/lib/dokuConfig';
import { isUnpricedTicket } from '@/lib/ticketHandoff';

export interface PaymentConfirmTicket {
  id?: string;
  productName?: string;
  userName?: string;
  techNotes?: string;
  isCancelled?: boolean;
  cancelFee?: number;
  cancelFeePaid?: boolean;
  paymentConfirmed?: boolean;
  paymentConfirmedAmount?: number;
  paymentStatus?: string;
  paymentMethod?: string;
  voidCheck?: boolean;
  partDiscontinued?: boolean;
  noFaultFound?: boolean;
  isWarranty?: boolean;
  dokuPayment?: {
    invoiceNumber?: string;
    url?: string;
    status?: string;
    amount?: number;
    env?: string;
    channel?: string;
    paidAtIso?: string;
  };
  [key: string]: unknown;
}

interface PaymentConfirmModalProps {
  isOpen: boolean;
  ticket: PaymentConfirmTicket;
  onClose: () => void;
  onConfirm: (amount: number, method: string, customerPhotoUrl: string, itemPhotoUrl: string, photoBypassed: boolean) => Promise<void>;
  // Cuma Front Desk (staff akses penuh) yang boleh lewatin foto bukti — staff
  // yang cuma dikasih permission Frontliner (mode terbatas) WAJIB selalu foto,
  // ngga dikasih checkbox-nya sama sekali.
  canBypassPhotoProof?: boolean;
}

const MANUAL_PAYMENT_METHODS = [
  'Cash',
  'Transfer',
  'QRIS',
  'EDC',
  'Gratis (Void)',
  'Gratis (Garansi)',
  'Gratis (Part Discontinued)',
  'Gratis (Tanpa Biaya)',
];

// Satu input foto (customer ATAU barang) — preview lokal langsung dari file yang
// dipilih, upload beneran baru kejadian pas submit (bukan pas pilih file), biar
// kalau staff batal nggak nyampah file kepake di Storage.
function PhotoPicker({ label, icon: Icon, file, onChange }: { label: string; icon: ComponentType<{ size?: number }>; file: File | null; onChange: (f: File | null) => void }) {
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
            <span className="text-[10px] font-bold uppercase tracking-widest">Ambil/Pilih Foto</span>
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

function resolveDefaultAmount(ticket: PaymentConfirmTicket): { totalDue: number; alreadyPaid: number; outstanding: number; isPaid: boolean } {
  if (!ticket) return { totalDue: 0, alreadyPaid: 0, outstanding: 0, isPaid: false };
  const totalDue = ticket.isCancelled
    ? Math.max(0, Number(ticket.cancelFee) || 0)
    : Math.max(0, billedRepairAmount(ticket));
  const alreadyPaid =
    ticket.isCancelled && ticket.cancelFeePaid
      ? totalDue
      : ticket.paymentConfirmed || ticket.paymentStatus === 'PAID' || ticket.paymentStatus === 'PARTIAL'
      ? Math.max(0, Number(ticket.paymentConfirmedAmount) || 0)
      : 0;
  const outstanding = ticket.isCancelled
    ? Math.max(0, outstandingCancelFee(ticket) - (ticket.paymentConfirmed ? alreadyPaid : 0))
    : Math.max(0, totalDue - alreadyPaid);
  const isPaid = totalDue > 0 && outstanding === 0 && (!!ticket.paymentConfirmed || ticket.paymentStatus === 'PAID');
  return { totalDue, alreadyPaid, outstanding, isPaid };
}

function resolveInitialMethod(ticket: PaymentConfirmTicket, outstanding: number): string {
  if (ticket?.isCancelled) return outstanding > 0 ? 'Cash' : 'Gratis (Tanpa Biaya)';
  if (ticket?.voidCheck) return 'Gratis (Void)';
  if (ticket?.partDiscontinued) return 'Gratis (Part Discontinued)';
  if (ticket?.noFaultFound && outstanding === 0) return 'Gratis (Unit Aman)';
  if (ticket?.isWarranty && outstanding === 0) return 'Gratis (Garansi)';
  if (outstanding > 0) return 'Cash';
  return 'Gratis (Tanpa Biaya)';
}

function PaymentConfirmModalInner({
  ticket,
  onClose,
  onConfirm,
  canBypassPhotoProof = false,
}: Omit<PaymentConfirmModalProps, 'isOpen'>) {
  const dokuEnabled = isDokuClientEnabled();
  const billing = resolveDefaultAmount(ticket);
  const [amount, setAmount] = useState(() => String(billing.isPaid ? billing.alreadyPaid : billing.outstanding));
  const [method, setMethod] = useState(() =>
    billing.isPaid ? String(ticket?.paymentMethod || 'DOKU') : resolveInitialMethod(ticket, billing.outstanding)
  );
  const [payMode, setPayMode] = useState<'DOKU' | 'MANUAL'>(() => (dokuEnabled && billing.outstanding > 0 ? 'DOKU' : 'MANUAL'));
  const [dokuSession, setDokuSession] = useState<{
    invoiceNumber: string;
    url: string;
    status: string;
    amount: number;
    env?: string;
  } | null>(() =>
    ticket?.dokuPayment?.url && ticket?.dokuPayment?.status === 'PENDING'
      ? {
          invoiceNumber: ticket.dokuPayment.invoiceNumber || '',
          url: ticket.dokuPayment.url,
          status: ticket.dokuPayment.status,
          amount: Number(ticket.dokuPayment.amount || billing.outstanding),
          env: ticket.dokuPayment.env,
        }
      : null
  );
  const [dokuBusy, setDokuBusy] = useState<'create' | 'check' | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [customerPhoto, setCustomerPhoto] = useState<File | null>(null);
  const [itemPhoto, setItemPhoto] = useState<File | null>(null);
  const [bypassPhoto, setBypassPhoto] = useState(false);

  const isZeroCost = !!ticket?.voidCheck || !!ticket?.partDiscontinued || (billing.totalDue === 0 && !billing.isPaid);
  const livePaid = billing.isPaid;

  // Polling status DOKU otomatis tiap 4 detik selama ada QR/link pending yang terbuka di kasir
  useEffect(() => {
    if (!dokuEnabled || !ticket?.id || livePaid || !dokuSession || dokuSession.status !== 'PENDING') return;
    let active = true;
    const timer = setInterval(async () => {
      try {
        const res = await fetch('/api/service/doku/status', {
          method: 'POST',
          headers: await authHeaders(),
          body: JSON.stringify({ ticketId: ticket.id, invoiceNumber: dokuSession.invoiceNumber }),
        });
        const data = await res.json().catch(() => ({}));
        if (!active) return;
        if (res.ok && data.paid) {
          toast.success(`Pembayaran DOKU lunas (${data.paymentMethod || 'DOKU'})!`);
          setDokuSession(prev => (prev ? { ...prev, status: 'PAID' } : null));
        } else if (res.ok && (data.status === 'EXPIRED' || data.status === 'FAILED')) {
          setDokuSession(prev => (prev ? { ...prev, status: data.status } : null));
        }
      } catch {
        // abaikan gangguan sesaat saat polling
      }
    }, 4000);

    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [ticket?.id, livePaid, dokuSession]);

  const handleGenerateDoku = async (forceNew = false) => {
    if (!ticket?.id || dokuBusy) return;
    setDokuBusy('create');
    try {
      const res = await fetch('/api/service/doku/checkout', {
        method: 'POST',
        headers: await authHeaders(),
        body: JSON.stringify({ ticketId: ticket.id, mode: 'store_pos', forceNew }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.status === 409 && data.alreadyPaid) {
        toast.success('Pembayaran di DOKU sudah lunas!');
        return;
      }
      if (!res.ok || !data.paymentUrl) {
        throw new Error(data.error || 'Gagal membuat link pembayaran DOKU.');
      }
      setDokuSession({
        invoiceNumber: data.invoiceNumber,
        url: data.paymentUrl,
        status: 'PENDING',
        amount: Number(data.amount || billing.outstanding),
        env: data.env,
      });
      toast.success(data.reused ? 'Link pembayaran DOKU siap discan/dibuka' : 'Link/QR DOKU berhasil dibuat!');
    } catch (err: unknown) {
      toast.error((err instanceof Error ? err.message : '') || 'Gagal menghubungi DOKU');
    } finally {
      setDokuBusy(null);
    }
  };

  const handleCheckDokuNow = async () => {
    if (!ticket?.id || dokuBusy) return;
    setDokuBusy('check');
    try {
      const res = await fetch('/api/service/doku/status', {
        method: 'POST',
        headers: await authHeaders(),
        body: JSON.stringify({ ticketId: ticket.id, invoiceNumber: dokuSession?.invoiceNumber }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Gagal cek status DOKU');
      if (data.paid) {
        toast.success(`Pembayaran DOKU Lunas (${data.paymentMethod || 'DOKU'})!`);
      } else if (data.status === 'EXPIRED' || data.status === 'FAILED') {
        toast.error('Link DOKU kedaluwarsa — klik Buat Ulang QR/Link DOKU.');
        setDokuSession(prev => (prev ? { ...prev, status: data.status } : null));
      } else {
        toast('Pembayaran DOKU masih menunggu penyelesaian pelanggan.', { icon: '⏳' });
      }
    } catch (err: unknown) {
      toast.error((err instanceof Error ? err.message : '') || 'Gagal cek status DOKU');
    } finally {
      setDokuBusy(null);
    }
  };

  const amountNum = livePaid ? billing.alreadyPaid : Number(amount);
  const finalMethod = livePaid ? String(ticket?.paymentMethod || 'DOKU') : method;
  const photoOk = (canBypassPhotoProof && bypassPhoto) || (!!customerPhoto && !!itemPhoto);
  // Bila ada tagihan belum lunas dan kasir masih di mode DOKU, tombol tutup terkunci sampai DOKU PAID (atau pilih Manual)
  const paymentSatisfied = livePaid || isZeroCost || payMode === 'MANUAL';
  const isValid =
    paymentSatisfied &&
    photoOk &&
    (livePaid || isZeroCost || (amount.trim() !== '' && !isNaN(amountNum) && amountNum >= 0));

  const handleSubmit = async () => {
    if (!isValid) return;
    setSubmitting(true);
    try {
      if (canBypassPhotoProof && bypassPhoto) {
        await onConfirm(amountNum, finalMethod, '', '', true);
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
        await onConfirm(amountNum, finalMethod, customerPhotoUrl, itemPhotoUrl, false);
      } catch (uploadErr) {
        toast.dismiss(uploadToastId);
        toast.error('Gagal mengunggah foto bukti. Coba lagi.');
        throw uploadErr;
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[200] bg-black/60 flex items-center justify-center p-4 backdrop-blur-sm">
      <div className="bg-white rounded-3xl w-full max-w-md shadow-2xl overflow-hidden max-h-[92vh] flex flex-col">
        <div className="p-5 sm:p-6 border-b border-gray-100 flex justify-between items-center bg-emerald-50 shrink-0">
          <h3 className="font-black text-emerald-700 uppercase tracking-widest text-sm flex items-center gap-2">
            {isZeroCost ? <Package size={18} /> : livePaid ? <CheckCircle2 size={18} /> : <Wallet size={18} />}
            {isZeroCost
              ? 'Serah Terima Unit'
              : livePaid
              ? 'Serah Terima (Sudah Lunas)'
              : 'Pembayaran & Serah Terima'}
          </h3>
          <button aria-label="Tutup" onClick={onClose} className="text-emerald-500 hover:text-emerald-700 cursor-pointer"><X size={20} /></button>
        </div>

        <div className="p-5 sm:p-6 overflow-y-auto custom-scrollbar space-y-4">
          <p className="text-xs text-gray-500 leading-relaxed">
            {isZeroCost
              ? <>Konfirmasi perangkat sudah diserahkan kembali kepada pelanggan <b>{ticket?.userName || ''}</b> (bebas biaya). Tiket akan ditutup permanen.</>
              : livePaid
              ? <>Pembayaran pelanggan <b>{ticket?.userName || ''}</b> sudah terverifikasi lunas. Lengkapi bukti foto serah terima fisik untuk menutup tiket.</>
              : dokuEnabled
              ? <>Selesaikan pembayaran tagihan pelanggan <b>{ticket?.userName || ''}</b> melalui DOKU di kasir sebelum menyerahkan perangkat &amp; menutup tiket.</>
              : <>Konfirmasi pembayaran dan bukti fisik perangkat telah diserahkan kembali kepada pelanggan <b>{ticket?.userName || ''}</b>. Tiket akan ditutup permanen.</>}
          </p>

          {isUnpricedTicket(ticket as Parameters<typeof isUnpricedTicket>[0]) && (
            <div className="p-3 bg-amber-50 border border-amber-300 rounded-xl text-xs text-amber-900">
              <b>Harga servis belum diisi / belum disetujui.</b> Cek dulu ke After Sales sebelum unit diserahkan.
            </div>
          )}

          {ticket?.isCancelled && (
            <div className="p-3 bg-red-50 border border-red-200 rounded-xl text-xs">
              <p className="font-bold text-red-700 flex items-center gap-1.5"><Ban size={13}/> Perbaikan Dibatalkan</p>
              <p className="text-[11px] text-red-600 mt-1 leading-relaxed">
                {billing.outstanding > 0
                  ? <>Tagih Cancel Fee <b>Rp {billing.outstanding.toLocaleString('id-ID')}</b> saat serah terima. Tiket masuk arsip sebagai Cancelled.</>
                  : <>Tanpa biaya{ticket.cancelFeePaid ? ' (cancel fee sudah lunas)' : ''}. Tiket masuk arsip sebagai Cancelled.</>}
              </p>
            </div>
          )}

          {ticket?.voidCheck && (
            <div className="p-3 bg-gray-50 border border-gray-200 rounded-xl text-xs">
              <p className="font-bold text-gray-700 flex items-center gap-1.5"><Ban size={13} className="text-gray-500"/> Tiket Void (Bebas Biaya)</p>
              {ticket.techNotes && <p className="text-[11px] text-gray-600 mt-1 leading-relaxed">Catatan teknisi: <b>{ticket.techNotes}</b></p>}
            </div>
          )}

          {ticket?.noFaultFound && !ticket?.voidCheck && (
            <div className="p-3 bg-teal-50 border border-teal-200 rounded-xl text-xs">
              <p className="font-bold text-teal-800 flex items-center gap-1.5"><Package size={13} className="text-teal-600"/> Unit Aman / Normal Saat Dicek</p>
              {ticket.techNotes && <p className="text-[11px] text-teal-700 mt-1 leading-relaxed">Catatan teknisi: <b>{ticket.techNotes}</b></p>}
            </div>
          )}

          {/* SUDAH LUNAS VIA DOKU / PEMBAYARAN TERKONFIRMASI */}
          {livePaid && (
            <div className="p-4 rounded-2xl bg-emerald-50 border border-emerald-200 space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="text-[10px] font-black uppercase tracking-widest text-emerald-700 flex items-center gap-1">
                  <CheckCircle2 size={13} /> Pembayaran Lunas
                </span>
                <span className="text-xs font-black bg-emerald-600 text-white px-2.5 py-0.5 rounded-full">
                  {ticket?.paymentMethod || 'DOKU'}
                </span>
              </div>
              <p className="text-xl font-black text-emerald-950 tabular-nums">
                Rp {billing.alreadyPaid.toLocaleString('id-ID')}
              </p>
              {ticket?.dokuPayment?.invoiceNumber && (
                <p className="text-[11px] font-mono text-emerald-700">
                  Ref DOKU: {ticket.dokuPayment.invoiceNumber}
                </p>
              )}
              <p className="text-[11px] text-emerald-700">
                Tidak perlu ditagih ulang di kasir — langsung lakukan serah terima fisik.
              </p>
            </div>
          )}

          {/* BELUM LUNAS & ADA TAGIHAN: ARAHKAN KE DOKU */}
          {!livePaid && billing.outstanding > 0 && (
            <div className="space-y-3">
              <div className="p-4 rounded-2xl bg-slate-900 text-white flex items-center justify-between">
                <div>
                  <p className="text-[10px] font-bold uppercase tracking-widest text-slate-400">
                    {billing.alreadyPaid > 0 ? 'Sisa Tagihan' : 'Total Tagihan'}
                  </p>
                  <p className="text-xl font-black tabular-nums mt-0.5">
                    Rp {billing.outstanding.toLocaleString('id-ID')}
                  </p>
                  {ticket?.paymentPreference === 'PAY_AT_PICKUP' && (
                    <p className="text-[10px] text-amber-300 font-semibold mt-0.5">
                      Opsi customer: Bayar saat pengambilan di toko
                    </p>
                  )}
                </div>
                <CreditCard size={24} className="text-white/30 shrink-0" />
              </div>

              {/* Tab Switcher: DOKU vs Manual Kasir (hanya muncul bila DOKU aktif) */}
              {dokuEnabled && (
                <div className="grid grid-cols-2 gap-1.5 bg-gray-100 p-1 rounded-xl">
                  <button
                    type="button"
                    onClick={() => setPayMode('DOKU')}
                    className={`py-2 px-3 rounded-lg text-xs font-bold transition cursor-pointer flex items-center justify-center gap-1.5 ${
                      payMode === 'DOKU' ? 'bg-white text-slate-900 shadow-2xs' : 'text-gray-500 hover:text-gray-800'
                    }`}
                  >
                    <CreditCard size={13} className="text-blue-600" /> Bayar DOKU
                  </button>
                  <button
                    type="button"
                    onClick={() => setPayMode('MANUAL')}
                    className={`py-2 px-3 rounded-lg text-xs font-bold transition cursor-pointer ${
                      payMode === 'MANUAL' ? 'bg-white text-slate-900 shadow-2xs' : 'text-gray-500 hover:text-gray-800'
                    }`}
                  >
                    Kasir Manual
                  </button>
                </div>
              )}

              {dokuEnabled && payMode === 'DOKU' ? (
                <div className="p-4 rounded-2xl border border-blue-200 bg-blue-50/50 space-y-3">
                  {!dokuSession || dokuSession.status === 'EXPIRED' || dokuSession.status === 'FAILED' ? (
                    <div className="text-center space-y-2.5">
                      <p className="text-xs text-slate-600 font-medium leading-relaxed">
                        {dokuSession
                          ? 'Link DOKU sebelumnya sudah kedaluwarsa. Buat QR / link DOKU baru untuk dibayar customer di kasir.'
                          : 'Buat QR / halaman pembayaran DOKU untuk customer (QRIS, Virtual Account, Kartu, atau E-Wallet).'}
                      </p>
                      <button
                        type="button"
                        disabled={!!dokuBusy}
                        onClick={() => handleGenerateDoku(Boolean(dokuSession))}
                        className="w-full py-3 px-4 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold flex items-center justify-center gap-2 transition cursor-pointer disabled:opacity-50 shadow-xs"
                      >
                        <CreditCard size={14} />
                        {dokuBusy === 'create'
                          ? 'Membuat Link DOKU...'
                          : dokuSession
                          ? 'Buat Ulang QR / Link DOKU'
                          : `Buat QR / Link Bayar DOKU`}
                      </button>
                    </div>
                  ) : (
                    <div className="space-y-3">
                      <div className="flex items-center justify-between text-[11px]">
                        <span className="font-bold text-blue-800 flex items-center gap-1">
                          <span className="w-2 h-2 rounded-full bg-amber-500 animate-pulse" />
                          Menunggu Pembayaran ({dokuSession.env === 'production' ? 'Prod' : 'Sandbox'})
                        </span>
                        <span className="font-mono text-slate-500">{dokuSession.invoiceNumber}</span>
                      </div>

                      <div className="flex flex-col items-center bg-white p-3.5 rounded-2xl border border-blue-100 shadow-2xs">
                        <QRCodeSVG value={dokuSession.url} size={156} includeMargin />
                        <p className="text-[10px] text-gray-500 font-medium mt-2 text-center">
                          Scan QR dengan HP pelanggan, atau buka halaman checkout DOKU di bawah:
                        </p>
                      </div>

                      <div className="grid grid-cols-2 gap-2">
                        <a
                          href={dokuSession.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="py-2.5 px-3 rounded-xl bg-slate-950 hover:bg-slate-800 text-white text-xs font-bold flex items-center justify-center gap-1.5 transition"
                        >
                          <ExternalLink size={13} /> Buka DOKU
                        </a>
                        <button
                          type="button"
                          onClick={() => {
                            navigator.clipboard.writeText(dokuSession.url);
                            toast.success('Link pembayaran DOKU disalin!');
                          }}
                          className="py-2.5 px-3 rounded-xl bg-white border border-gray-200 hover:border-gray-400 text-gray-700 text-xs font-bold flex items-center justify-center gap-1.5 transition cursor-pointer"
                        >
                          <Copy size={13} /> Salin Link
                        </button>
                      </div>

                      <button
                        type="button"
                        disabled={!!dokuBusy}
                        onClick={handleCheckDokuNow}
                        className="w-full py-2 px-3 rounded-xl bg-white border border-blue-200 hover:bg-blue-100/70 text-blue-800 text-xs font-bold flex items-center justify-center gap-1.5 transition cursor-pointer disabled:opacity-50"
                      >
                        <RefreshCw size={12} className={dokuBusy === 'check' ? 'animate-spin' : ''} />
                        {dokuBusy === 'check' ? 'Mengecek status DOKU...' : 'Cek Status Pembayaran (Auto-cek aktif)'}
                      </button>
                    </div>
                  )}
                </div>
              ) : (
                <div className="space-y-3 p-4 rounded-2xl border border-gray-200 bg-gray-50/70">
                  <div>
                    <label className="text-[10px] font-bold text-gray-400 uppercase tracking-widest mb-1.5 block">Nominal Diterima</label>
                    <div className="relative">
                      <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-gray-400 font-bold text-sm">Rp</span>
                      <input
                        type="number"
                        min="0"
                        value={amount}
                        onChange={(e) => setAmount(e.target.value)}
                        className="w-full pl-10 pr-4 py-2.5 bg-white border border-gray-200 rounded-xl font-black text-sm text-gray-800 focus:outline-none focus:border-emerald-400"
                      />
                    </div>
                  </div>
                  <div>
                    <label className="text-[10px] font-bold text-gray-400 uppercase tracking-widest mb-1.5 block">Metode Kasir Manual</label>
                    <select
                      value={method}
                      onChange={(e) => setMethod(e.target.value)}
                      className="w-full px-3.5 py-2.5 bg-white border border-gray-200 rounded-xl font-bold text-sm text-gray-800 focus:outline-none focus:border-emerald-400"
                    >
                      {MANUAL_PAYMENT_METHODS.map(m => <option key={m} value={m}>{m}</option>)}
                    </select>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Foto Serah Terima */}
          <div>
            <div className="flex items-center justify-between mb-2">
              <p className="text-[10px] font-bold text-gray-400 uppercase tracking-widest">Bukti Serah Terima {bypassPhoto ? '(Dilewati)' : '(Wajib)'}</p>
              {canBypassPhotoProof && (
                <label className="flex items-center gap-1.5 text-[10px] font-bold text-gray-500 cursor-pointer select-none">
                  <input type="checkbox" checked={bypassPhoto} onChange={(e) => setBypassPhoto(e.target.checked)} className="accent-emerald-600" />
                  Lewati foto
                </label>
              )}
            </div>
            {!bypassPhoto && (
              <div className="grid grid-cols-2 gap-3">
                <PhotoPicker label="Foto Customer" icon={User} file={customerPhoto} onChange={setCustomerPhoto} />
                <PhotoPicker label="Foto Barang" icon={Package} file={itemPhoto} onChange={setItemPhoto} />
              </div>
            )}
            {bypassPhoto && (
              <p className="text-[10px] text-amber-600 bg-amber-50 border border-amber-100 rounded-lg px-3 py-2 leading-relaxed">
                Bukti foto dilewati — tercatat di tiket sebagai &quot;dilewati oleh Front Desk&quot;, bukan bukti serah terima biasa.
              </p>
            )}
          </div>
        </div>

        <div className="p-5 sm:p-6 border-t border-gray-100 flex gap-2 bg-white shrink-0">
          <button onClick={onClose} disabled={submitting} className="flex-1 py-3 text-xs font-bold text-gray-500 bg-gray-100 hover:bg-gray-200 rounded-xl transition disabled:opacity-50 cursor-pointer">Batal</button>
          <button
            onClick={handleSubmit}
            disabled={submitting || !isValid}
            className="flex-[2] py-3 text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-700 rounded-xl transition disabled:opacity-50 cursor-pointer"
          >
            {submitting
              ? 'Menyimpan...'
              : !paymentSatisfied
              ? 'Menunggu Pembayaran DOKU...'
              : 'Konfirmasi & Tutup Tiket'}
          </button>
        </div>
      </div>
    </div>
  );
}

// Modal terpusat buat langkah PENUTUP tiket servis (baik jalur pickup di toko yang
// sama, maupun jalur "Arrived at Store" setelah dikirim dari service center pusat).
// Sengaja dipakai bareng oleh TicketManagement.tsx (Kanban) & AdminChatRoom.tsx (Chat Room).
export default function PaymentConfirmModal({ isOpen, ticket, onClose, onConfirm, canBypassPhotoProof = false }: PaymentConfirmModalProps) {
  if (!isOpen || !ticket) return null;
  return (
    <PaymentConfirmModalInner
      key={ticket.id}
      ticket={ticket}
      onClose={onClose}
      onConfirm={onConfirm}
      canBypassPhotoProof={canBypassPhotoProof}
    />
  );
}
