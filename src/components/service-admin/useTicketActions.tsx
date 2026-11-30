"use client";

import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Archive, Ban, Calendar, CheckCircle2, Clock, DollarSign, MessageSquare, Package, Pencil, RotateCcw, Send, X } from 'lucide-react';
import toast from 'react-hot-toast';
import { confirmTicketHandover } from '@/lib/ticketHandover';
import { isOnTechBench, isUnitWithUs } from '@/lib/ticketCancel';
import { promptRestoreCancelledTicket } from '@/lib/ticketRestore';
import { isFrontlinerAgent, isTechnicianAgent } from '@/lib/serviceRoles';
import { billedTotal } from '@/lib/serviceBilling';
import { needsPolicyConfirmation, policyConfirmationFields } from '@/lib/ticketTransitionFields';
import { unclaimedPolicyShort } from '@/lib/unclaimedPolicy';
import { PremiumConfirm } from '@/lib/premiumAlert';
import type { TicketAction, TicketActionEffect, TicketActionIconName } from '@/lib/ticketActions';
import {
  cancelTicket, confirmScheduledShipment, finishExchange, markExchange, markTicketVoid, resolveUnclaimedUnit,
  retractCostProposal, scheduleStoreShipment, shipToCustomer, transitionTicketStatus,
} from '@/lib/ticketOps';
import CostEditorModal from './CostEditorModal';
import PaymentConfirmModal from './PaymentConfirmModal';

const ICONS: Record<TicketActionIconName, React.ComponentType<{ size?: number; className?: string }>> = {
  check: CheckCircle2, send: Send, package: Package, dollar: DollarSign, message: MessageSquare, ban: Ban,
  archive: Archive, undo: RotateCcw, pencil: Pencil, calendar: Calendar, x: X,
};

export function TicketActionIcon({ name, size = 13, className }: { name: TicketActionIconName; size?: number; className?: string }) {
  const Icon = ICONS[name];
  return <Icon size={size} className={className} />;
}

type StatusEffect = Extract<TicketActionEffect, { kind: 'status' }>;
const EMPTY_SHIPPING = { ticket: null as any, type: 'store' as 'store' | 'customer', storeName: '', courier: '', trackingNumber: '', scheduledDate: '' };

// Eksekutor aksi tiket + modal-modalnya. Dipasang di Kanban dan panel tiket, jadi modal
// konfirmasi, batal, kirim, serah terima, dan biaya cuma punya satu versi.
export function useTicketActions({ agent, stores, onOpenChat, onBatchArrival }: {
  agent: any;
  stores: any[];
  onOpenChat?: (ticket: any) => void;
  onBatchArrival?: () => void;
}) {
  const [confirm, setConfirm] = useState<{ ticket: any; effect: StatusEffect } | null>(null);
  const [cancel, setCancel] = useState<{ ticket: any; fee: string } | null>(null);
  const [voidModal, setVoidModal] = useState<{ ticket: any; reason: string } | null>(null);
  const [shipping, setShipping] = useState(EMPTY_SHIPPING);
  const [paymentTicket, setPaymentTicket] = useState<any>(null);
  const [costTicket, setCostTicket] = useState<any>(null);
  const [policyAck, setPolicyAck] = useState(false);
  const [mounted, setMounted] = useState(false);
  useEffect(() => { setMounted(true); }, []);

  const actor = agent?.name || agent?.email || 'Staff';

  const run = (ticket: any, action: Pick<TicketAction, 'effect'>) => {
    const effect = action.effect;
    switch (effect.kind) {
      case 'status': setPolicyAck(false); setConfirm({ ticket, effect }); break;
      case 'handover': setPaymentTicket(ticket); break;
      case 'shipping': {
        const defaultType = ['Ready to Pickup', 'Arrived at Store'].includes(String(ticket?.status || ''))
          ? ('customer' as const)
          : ('store' as const);
        setShipping({
          ...EMPTY_SHIPPING,
          type: defaultType,
          ticket,
          storeName: ticket.scheduledShipStore || stores.find(s => s.id === ticket.location)?.name || '',
          scheduledDate: ticket.scheduledShipDate || '',
        });
        break;
      }
      case 'confirmShipment': confirmScheduledShipment(ticket, stores); break;
      case 'cost': setCostTicket(ticket); break;
      case 'retractCost': retractCostProposal(ticket); break;
      case 'cancel': setCancel({ ticket, fee: effect.fee }); break;
      case 'exchange': markExchange(ticket, agent, effect.fromCostApproval); break;
      case 'finishExchange': finishExchange(ticket, agent); break;
      case 'void': setVoidModal({ ticket, reason: ticket?.voidReason || ticket?.techNotes || '' }); break;
      case 'restore': promptRestoreCancelledTicket(ticket, actor); break;
      case 'unclaimed': resolveUnclaimedUnit(ticket, agent); break;
      case 'batchArrival': onBatchArrival?.(); break;
      case 'chat': onOpenChat?.(ticket); break;
    }
  };

  const executeConfirm = async () => {
    if (!confirm) return;
    const { ticket, effect } = confirm;
    const askPolicy = needsPolicyConfirmation(ticket, effect.action);
    if (askPolicy && !policyAck) return;
    setConfirm(null);
    const extraFields = { ...(effect.extraFields || {}), ...(askPolicy ? policyConfirmationFields(agent) : {}) };
    await transitionTicketStatus({ ticket, action: effect.action, agent, autoMessage: effect.autoMessage, silent: effect.silent, extraFields, stores });
  };

  const executeCancel = async () => {
    if (!cancel) return;
    const { ticket, fee } = cancel;
    setCancel(null);
    await cancelTicket(ticket, fee, agent);
  };

  const executeVoid = async () => {
    if (!voidModal) return;
    const ok = await markTicketVoid(voidModal.ticket, voidModal.reason, agent);
    if (ok) setVoidModal(null);
  };

  const executeShipping = async () => {
    if (shipping.type === 'customer' && shipping.ticket) {
      const t = shipping.ticket;
      const totalBill = Math.max(0, billedTotal(t));
      const dokuPaid = t.dokuPayment?.status === 'PAID';
      const isPaid = Boolean(t.paymentConfirmed || t.paymentStatus === 'PAID' || t.cancelFeePaid || dokuPaid);
      if (totalBill > 0 && !isPaid) {
        const res = await PremiumConfirm.fire({
          title: 'Tagihan Belum Lunas',
          text: `Tiket ini memiliki tagihan Rp ${totalBill.toLocaleString('id-ID')} yang belum tercatat lunas. Tetap kirim ke ekspedisi?`,
          icon: 'warning',
          showCancelButton: true,
          confirmButtonText: 'Tetap Kirim',
          cancelButtonText: 'Batal',
        });
        if (!res.isConfirmed) return;
      }
    }
    const done = shipping.type === 'store'
      ? await scheduleStoreShipment(shipping.ticket, shipping.storeName, shipping.scheduledDate)
      : await shipToCustomer(shipping.ticket, shipping.courier, shipping.trackingNumber);
    if (done) setShipping(EMPTY_SHIPPING);
  };

  const executeHandover = async (amount: number, method: string, customerPhotoUrl: string, itemPhotoUrl: string, photoBypassed: boolean) => {
    if (!paymentTicket) return;
    const toastId = toast.loading('Menyimpan konfirmasi...');
    try {
      const { isZeroCost } = await confirmTicketHandover({ ticket: paymentTicket, agent, amount, method, customerPhotoUrl, itemPhotoUrl, photoBypassed });
      toast.success(isZeroCost ? 'Tiket ditutup & unit diserahkan!' : 'Tiket ditutup & pembayaran tercatat!', { id: toastId });
    } catch {
      toast.error('Gagal menyimpan konfirmasi', { id: toastId });
    } finally {
      setPaymentTicket(null);
    }
  };

  const cancelHint = !cancel ? '' : !isUnitWithUs(cancel.ticket)
    ? 'Unit belum kami terima — tiket langsung ditutup.'
    : isOnTechBench(cancel.ticket)
    ? 'Unit sedang di meja teknisi — dikembalikan ke teknisi dulu untuk copot part / rakit ulang, lalu otomatis masuk Pickup / Pengiriman. Cancel fee (isi 0 kalau gratis) ditagih saat serah terima.'
    : 'Unit masuk kolom Pickup / Pengiriman untuk dikembalikan ke customer. Cancel fee (isi 0 kalau gratis) ditagih saat serah terima.';

  // Lewat portal: panel tiket bisa kebuka di dalam drawer, modal harus tetap di atas semuanya.
  const modals = mounted ? createPortal(
    <>
      {costTicket && <CostEditorModal ticket={costTicket} agent={agent} isTechnician={isTechnicianAgent(agent)} onClose={() => setCostTicket(null)} />}

      <PaymentConfirmModal
        isOpen={!!paymentTicket}
        ticket={paymentTicket}
        onClose={() => setPaymentTicket(null)}
        onConfirm={executeHandover}
        canBypassPhotoProof={!isFrontlinerAgent(agent)}
      />

      {confirm && (
        <div className="svc-mobile fixed inset-0 z-[200] bg-black/60 backdrop-blur-sm flex items-end md:items-center justify-center md:p-4">
          <div className="bg-white p-8 max-md:p-5 max-md:pb-[calc(1.25rem+env(safe-area-inset-bottom))] rounded-3xl max-md:rounded-b-none max-md:max-w-none max-md:max-h-[92dvh] max-md:overflow-y-auto max-w-sm w-full shadow-2xl relative">
            <button onClick={() => setConfirm(null)} aria-label="Tutup" className="absolute top-5 right-5 text-gray-400 hover:text-black"><X size={20} /></button>
            <div className={`w-16 h-16 rounded-full flex items-center justify-center mx-auto mb-4 ${confirm.effect.action.includes('Cancel') ? 'bg-red-50 text-red-600' : 'bg-blue-50 text-blue-600'}`}>
              {confirm.effect.action.includes('Cancel') ? <Ban size={32} /> : <Clock size={32} />}
            </div>
            <h3 className="text-xl font-extrabold mb-2 uppercase tracking-widest text-center text-black">{confirm.effect.title}</h3>
            <p className="text-gray-500 mb-6 text-sm text-center">{confirm.effect.message}</p>
            {needsPolicyConfirmation(confirm.ticket, confirm.effect.action) && (
              <label className={`flex items-start gap-2.5 p-3 mb-6 rounded-xl border cursor-pointer select-none transition ${policyAck ? 'border-green-300 bg-green-50' : 'border-amber-300 bg-amber-50'}`}>
                <input type="checkbox" checked={policyAck} onChange={e => setPolicyAck(e.target.checked)} className="accent-green-600 w-4 h-4 mt-0.5 shrink-0" />
                <span className="text-[10px] leading-relaxed text-gray-700">
                  <b className="uppercase tracking-widest">Pelanggan sudah diinformasikan &amp; setuju:</b> {unclaimedPolicyShort()}
                </span>
              </label>
            )}
            <div className="flex gap-3">
              <button onClick={() => setConfirm(null)} className="flex-1 py-3.5 bg-gray-100 text-gray-600 text-[10px] font-bold uppercase tracking-widest rounded-xl hover:bg-gray-200 transition">Batal</button>
              <button onClick={executeConfirm} disabled={needsPolicyConfirmation(confirm.ticket, confirm.effect.action) && !policyAck} className={`flex-1 py-3.5 text-white text-[10px] font-bold uppercase tracking-widest rounded-xl transition disabled:opacity-40 disabled:cursor-not-allowed ${confirm.effect.action.includes('Cancel') ? 'bg-red-600 hover:bg-red-700' : 'bg-black hover:bg-gray-800'}`}>Lanjutkan</button>
            </div>
          </div>
        </div>
      )}

      {cancel && (
        <div className="fixed inset-0 z-[200] bg-black/60 flex items-center justify-center p-4 backdrop-blur-sm">
          <div className="bg-white p-8 max-md:p-5 max-md:pb-[calc(1.25rem+env(safe-area-inset-bottom))] rounded-3xl max-md:rounded-b-none max-md:max-w-none max-md:max-h-[92dvh] max-md:overflow-y-auto max-w-sm w-full shadow-2xl text-center">
            <Ban size={40} className="mx-auto text-red-500 mb-4" />
            <h3 className="text-xl font-black uppercase tracking-widest mb-2 text-red-600">Batalkan Perbaikan</h3>
            <p className="text-xs text-gray-500 leading-relaxed">{cancelHint}</p>
            {isUnitWithUs(cancel.ticket) && (
              <>
                <label className="text-[10px] font-bold text-gray-400 uppercase tracking-widest mt-4 block">Cancel Fee (Rp)</label>
                <input type="number" min={0} value={cancel.fee} onChange={e => setCancel({ ...cancel, fee: e.target.value })} className="w-full bg-gray-50 border border-gray-200 rounded-xl py-3 px-4 text-center font-black mt-1 outline-none focus:border-red-400" />
              </>
            )}
            <div className="flex gap-3 mt-6">
              <button onClick={() => setCancel(null)} className="flex-1 py-3 bg-gray-100 font-bold rounded-xl text-xs uppercase hover:bg-gray-200">Batal</button>
              <button onClick={executeCancel} className="flex-1 py-3 bg-red-600 text-white font-bold rounded-xl text-xs uppercase hover:bg-red-700">Proses Batal</button>
            </div>
          </div>
        </div>
      )}

      {voidModal && (
        <div className="fixed inset-0 z-[200] bg-black/60 flex items-center justify-center p-4 backdrop-blur-sm">
          <div className="bg-white p-7 max-md:p-5 max-md:pb-[calc(1.25rem+env(safe-area-inset-bottom))] rounded-3xl max-md:rounded-b-none max-md:max-w-none max-w-sm w-full shadow-2xl">
            <div className="w-12 h-12 rounded-2xl bg-slate-100 text-slate-700 flex items-center justify-center mx-auto mb-3">
              <Ban size={24} />
            </div>
            <h3 className="text-base font-black uppercase tracking-widest text-center text-slate-900">Tandai Tiket Void</h3>
            <p className="text-xs text-gray-500 text-center mt-1 leading-relaxed">
              Tiket dipindahkan ke kolom <b>Void</b> di Teknisi &amp; After Sales tanpa biaya perbaikan.
            </p>
            <label className="text-[10px] font-bold text-gray-500 uppercase tracking-widest mt-4 block">Alasan / Catatan Void *</label>
            <textarea
              rows={3}
              value={voidModal.reason}
              onChange={e => setVoidModal({ ...voidModal, reason: e.target.value })}
              placeholder="Contoh: Tidak ada kerusakan komponen / klaim batal / unit double tiket"
              className="w-full bg-gray-50 border border-gray-200 rounded-xl p-3 text-xs font-medium mt-1.5 outline-none focus:border-slate-500 resize-none"
            />
            <div className="flex gap-3 mt-5">
              <button type="button" onClick={() => setVoidModal(null)} className="flex-1 py-3 bg-gray-100 font-bold rounded-xl text-xs uppercase hover:bg-gray-200">Batal</button>
              <button type="button" onClick={executeVoid} disabled={!voidModal.reason.trim()} className="flex-1 py-3 bg-slate-900 text-white font-bold rounded-xl text-xs uppercase hover:bg-black disabled:opacity-40">Simpan Void</button>
            </div>
          </div>
        </div>
      )}

      {shipping.ticket && (
        <div className="fixed inset-0 z-[200] flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
          <div className="bg-white rounded-3xl w-full max-w-md overflow-hidden shadow-2xl">
            <div className="p-6 border-b border-gray-100 flex justify-between items-center bg-blue-50">
              <h3 className="font-black text-blue-600 uppercase tracking-widest text-sm flex items-center gap-2"><Package size={18} /> Proses Pengiriman</h3>
              <button onClick={() => setShipping(EMPTY_SHIPPING)} aria-label="Tutup" className="text-blue-400 hover:text-blue-600"><X size={20} /></button>
            </div>
            <div className="p-6">
              <div className="flex bg-gray-100 p-1 rounded-xl mb-6">
                <button onClick={() => setShipping({ ...shipping, type: 'store' })} className={`flex-1 py-2 rounded-lg text-[10px] font-black uppercase tracking-widest transition-all ${shipping.type === 'store' ? 'bg-white shadow-sm text-black' : 'text-gray-400 hover:text-gray-600'}`}>Ke Cabang Toko</button>
                <button onClick={() => setShipping({ ...shipping, type: 'customer' })} className={`flex-1 py-2 rounded-lg text-[10px] font-black uppercase tracking-widest transition-all ${shipping.type === 'customer' ? 'bg-white shadow-sm text-black' : 'text-gray-400 hover:text-gray-600'}`}>Ke Alamat Customer</button>
              </div>

              {shipping.type === 'store' ? (
                <div className="mb-6 space-y-4">
                  <div>
                    <label className="text-[10px] font-bold text-gray-400 uppercase tracking-widest mb-2 block">Pilih Cabang Tujuan</label>
                    <select value={shipping.storeName} onChange={e => setShipping({ ...shipping, storeName: e.target.value })} className="w-full px-4 py-3 bg-gray-50 border border-gray-200 rounded-xl font-bold text-sm text-gray-800 focus:outline-none focus:border-blue-300">
                      <option value="">-- Pilih Toko --</option>
                      {stores.map(store => <option key={store.id} value={store.name}>{store.name}</option>)}
                    </select>
                  </div>
                  <div>
                    <label className="text-[10px] font-bold text-gray-400 uppercase tracking-widest mb-2 block">Tanggal Kirim</label>
                    <input type="date" value={shipping.scheduledDate} onChange={e => setShipping({ ...shipping, scheduledDate: e.target.value })} className="w-full px-4 py-3 bg-gray-50 border border-gray-200 rounded-xl font-bold text-sm text-gray-800 focus:outline-none focus:border-blue-300" />
                    <p className="text-[10px] text-gray-400 font-medium mt-1.5 leading-relaxed">Status tiket tetap sampai tanggal ini — muncul sebagai reminder di Master Dashboard, baru dieksekusi manual pas harinya tiba.</p>
                  </div>
                </div>
              ) : (
                <div className="mb-6 space-y-4">
                  <div>
                    <label className="text-[10px] font-bold text-gray-400 uppercase tracking-widest mb-2 block">Pilih Kurir</label>
                    <select value={shipping.courier} onChange={e => setShipping({ ...shipping, courier: e.target.value })} className="w-full px-4 py-3 bg-gray-50 border border-gray-200 rounded-xl font-bold text-sm text-gray-800 focus:outline-none focus:border-blue-300">
                      <option value="">-- Pilih Kurir --</option>
                      <option value="JNE">JNE Express</option>
                      <option value="JNT">J&amp;T Express</option>
                      <option value="Sicepat">SiCepat Ekspres</option>
                      <option value="Paxel">Paxel</option>
                      <option value="Lalamove">Lalamove / Grab / Gojek</option>
                    </select>
                  </div>
                  <div>
                    <label className="text-[10px] font-bold text-gray-400 uppercase tracking-widest mb-2 block">Nomor Resi</label>
                    <input type="text" value={shipping.trackingNumber} onChange={e => setShipping({ ...shipping, trackingNumber: e.target.value.toUpperCase() })} placeholder="Masukkan Resi / Link Tracking" className="w-full px-4 py-3 bg-gray-50 border border-gray-200 rounded-xl font-bold text-sm text-gray-800 focus:outline-none focus:border-blue-300" />
                  </div>
                </div>
              )}

              <div className="flex gap-2 border-t border-gray-100 pt-6">
                <button onClick={() => setShipping(EMPTY_SHIPPING)} className="flex-1 py-3.5 text-xs font-bold text-gray-500 bg-gray-100 hover:bg-gray-200 rounded-xl transition">Kembali</button>
                <button onClick={executeShipping} className="flex-[2] py-3.5 text-xs font-bold text-white bg-blue-600 hover:bg-blue-700 rounded-xl transition flex items-center justify-center gap-2"><Send size={14} /> {shipping.type === 'store' ? 'Jadwalkan Pengiriman' : 'Kirim & Informasikan'}</button>
              </div>
            </div>
          </div>
        </div>
      )}
    </>,
    document.body
  ) : null;

  return { run, modals };
}
