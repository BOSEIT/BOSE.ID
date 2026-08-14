"use client";

import { useEffect, useState } from 'react';
import { db, auth } from '@/lib/firebase';
import { doc, getDoc } from 'firebase/firestore';
import { onAuthStateChanged } from 'firebase/auth';
import { useParams, useSearchParams } from 'next/navigation';
import Image from 'next/image';
import { Printer, ShieldCheck, X } from 'lucide-react';

const STAFF_ROLES = ['SUPERADMIN', 'ADMIN', 'AFTER_SALES', 'TECH'];

export default function ServiceInvoicePage() {
  const params = useParams();
  const searchParams = useSearchParams();
  const [ticket, setTicket] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [authorized, setAuthorized] = useState(false);

  useEffect(() => {
    if (!params?.id) return;
    const pin = searchParams.get('pin');

    const unsubscribe = onAuthStateChanged(auth, async (authUser) => {
      try {
        const snap = await getDoc(doc(db, "tickets", params.id as string));
        if (!snap.exists()) return;
        const data = { id: snap.id, ...snap.data() as any };

        // Tiga jalur akses: PIN tracking yang bener, pemilik tiket yang login,
        // atau staff. Tanpa salah satu ini, data pelanggan (nama/email/telepon/
        // biaya) nggak boleh kebuka cuma modal nebak ID tiket di URL.
        let ok = !!(pin && data.trackingPin && pin === data.trackingPin);
        if (!ok && authUser && !authUser.isAnonymous) {
          if (authUser.uid === data.userId) {
            ok = true;
          } else {
            const userSnap = await getDoc(doc(db, "users", authUser.uid));
            const role = userSnap.exists() ? userSnap.data().role : null;
            if (role && STAFF_ROLES.includes(role)) ok = true;
          }
        }

        if (ok) {
          setTicket(data);
          setAuthorized(true);
        }
      } catch (error) {
        console.error("Gagal memuat invoice:", error);
      } finally {
        setLoading(false);
      }
    });

    return () => unsubscribe();
  }, [params?.id]);

  useEffect(() => {
    if (authorized) setTimeout(() => window.print(), 800);
  }, [authorized]);

  if (loading) return <div className="p-10 font-sans tracking-widest text-xs uppercase animate-pulse text-gray-400 flex items-center justify-center min-h-screen">Memuat Invoice...</div>;
  if (!authorized || !ticket) return <div className="p-10 font-sans font-bold text-red-500 text-center min-h-screen flex items-center justify-center">AKSES DITOLAK — TAUTAN TIDAK VALID ATAU SUDAH KEDALUARSA</div>;

  const items: { name: string; price: string | number; productId?: string; coaCode?: string; coaName?: string }[] = ticket.costDetails || [];
  const total = Number(ticket.totalCost || ticket.repairCost || 0);
  const hasCost = items.length > 0 || total > 0;
  const finishedDate = ticket.completedAt?.toDate ? ticket.completedAt.toDate() : (ticket.updatedAt?.toDate ? ticket.updatedAt.toDate() : null);

  // Tiket batal (dengan Cancel Fee) sebelumnya nggak dibaca sama sekali di halaman ini —
  // jatuh ke tampilan "Tidak Ada Biaya" yang salah, padahal ada tagihan cancel fee.
  const isCancelled = ['Cancelled', 'Cancelled - Pending Payment'].includes(ticket.status);
  const cancelFee = Number(ticket.cancelFee || 0);
  const isCancelInvoice = isCancelled && cancelFee > 0;
  const isVoidInvoice = !!ticket.voidCheck && !hasCost && !isCancelInvoice;
  const invoiceTitle = isCancelInvoice ? 'Invoice Pembatalan' : 'Invoice Perbaikan';

  return (
    <div className="min-h-screen bg-[#111115] p-4 sm:p-8 flex justify-center print:p-0 print:bg-white font-sans text-black">

      <div className="fixed top-4 right-4 sm:top-6 sm:right-6 flex items-center gap-2 sm:gap-3 print:hidden z-10">
        <button onClick={() => window.print()} className="bg-white text-black border border-white hover:bg-black hover:text-white px-4 sm:px-6 py-2.5 sm:py-3 rounded-none font-black text-[10px] sm:text-xs uppercase tracking-widest shadow-[0_10px_30px_rgba(0,0,0,0.5)] transition-all duration-300 flex items-center gap-2">
          <Printer size={14} /> <span className="hidden sm:inline">Print Invoice</span>
        </button>
        <button onClick={() => window.close()} className="bg-white/10 text-white border border-white/20 hover:bg-white/20 w-9 h-9 sm:w-10 sm:h-10 rounded-full flex items-center justify-center shadow-[0_10px_30px_rgba(0,0,0,0.5)] transition-all duration-300 shrink-0">
          <X size={16} />
        </button>
      </div>

      <div className="bg-white w-full max-w-[210mm] print:min-h-[297mm] p-6 sm:p-10 md:p-16 mt-16 sm:mt-0 shadow-[0_20px_50px_rgba(0,0,0,0.3)] print:shadow-none print:w-full print:max-w-full print:p-0 flex flex-col justify-between">

        <div>
          <div className="bg-[#131317] text-white p-5 sm:p-8 mb-8 sm:mb-12 flex flex-col sm:flex-row gap-4 sm:gap-0 justify-between sm:items-center rounded-sm">
            <div className="min-w-0">
              <h1 className="text-[10px] font-black tracking-[0.4em] text-gray-400 uppercase">{invoiceTitle}</h1>
              <p className="text-xl sm:text-3xl font-black tracking-tighter mt-1 break-all">{ticket.id}</p>
            </div>
            <Image src="/bose-logo.png" alt="Bose" width={110} height={28} className="object-contain brightness-0 invert shrink-0" />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-6 sm:gap-8 mb-8 sm:mb-12 text-sm border-b border-gray-100 pb-8">
            <div>
              <h3 className="text-[10px] font-black text-gray-400 uppercase tracking-widest mb-3">Diterbitkan Oleh</h3>
              <p className="font-black text-[#131317]">Bose Service Center</p>
              <p className="text-xs text-gray-500 mt-1.5 leading-relaxed font-medium">
                Authorized Bose Service Center<br/>
                Jakarta, Indonesia<br/>
                <span className="text-[#131317] font-bold">support@bettersound.id</span>
              </p>
            </div>

            <div>
              <h3 className="text-[10px] font-black text-gray-400 uppercase tracking-widest mb-3">Pelanggan</h3>
              <p className="font-black text-[#131317] uppercase">{ticket.userName || ticket.guestName || 'Pelanggan'}</p>
              <p className="text-xs text-gray-500 mt-1.5 leading-relaxed font-medium">
                {ticket.productName}<br/>
                {(ticket.serialNumber || ticket.snReference?.sn) && <>S/N: {ticket.serialNumber || ticket.snReference?.sn}<br/></>}
                {ticket.userEmail && <>{ticket.userEmail}<br/></>}
                {ticket.phone && <span className="text-[#131317] font-bold">{ticket.phone}</span>}
              </p>
              {ticket.kelengkapan && (
                <p className="text-[10px] text-gray-400 mt-2 leading-relaxed"><span className="font-black text-gray-600 uppercase tracking-widest text-[9px] block mb-0.5">Kelengkapan</span>{ticket.kelengkapan}</p>
              )}
            </div>

            <div className="text-right">
              <h3 className="text-[10px] font-black text-gray-400 uppercase tracking-widest mb-3">Info Servis</h3>
              <p className="text-xs font-bold text-gray-500">Selesai: <span className="text-[#131317] font-black">{finishedDate ? finishedDate.toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric' }) : '-'}</span></p>
              <p className="text-xs font-bold text-gray-500 mt-1">Status: <span className={`px-2 py-0.5 rounded text-[10px] font-black uppercase tracking-widest ml-1 ${isCancelled ? 'bg-red-100 text-red-800' : ['Completed', 'Closed', 'Ready to Pickup'].includes(ticket.status) ? 'bg-green-100 text-green-800' : 'bg-amber-100 text-amber-800'}`}>{ticket.status}</span></p>
              {ticket.voidCheck && <p className="text-xs font-bold text-gray-500 mt-1">Hasil: <span className="text-[#131317] font-black uppercase">Dicek, Tidak Ada Kerusakan</span></p>}
              {isCancelInvoice && <p className="text-xs font-bold text-gray-500 mt-1">Pembayaran: <span className={`px-2 py-0.5 rounded text-[10px] font-black uppercase tracking-widest ml-1 ${ticket.cancelFeePaid ? 'bg-green-100 text-green-800' : 'bg-orange-100 text-orange-800'}`}>{ticket.cancelFeePaid ? 'Lunas' : 'Menunggu Pembayaran'}</span></p>}
            </div>
          </div>

          {isCancelInvoice ? (
            <>
              <div className="overflow-x-auto mb-12">
                <table className="w-full text-left border-collapse min-w-[420px]">
                  <thead>
                    <tr className="border-b border-black text-[10px] uppercase tracking-[0.2em] text-gray-400">
                      <th className="py-3 font-black text-black">Deskripsi</th>
                      <th className="py-3 font-black text-right text-black w-40">Biaya</th>
                    </tr>
                  </thead>
                  <tbody className="text-sm">
                    <tr className="border-b border-gray-100">
                      <td className="py-5 font-black text-[#131317] text-[15px]">Biaya Pembatalan / Pengecekan Unit</td>
                      <td className="py-5 text-right font-black text-[#131317] text-[15px]">Rp {cancelFee.toLocaleString('id-ID')}</td>
                    </tr>
                  </tbody>
                </table>
              </div>

              <div className="flex justify-end">
                <div className="w-full sm:w-5/12 space-y-3 text-sm font-medium">
                  <div className="flex justify-between py-3 pt-4 text-black border-t-2 border-black">
                    <span className="text-xs font-black uppercase tracking-[0.2em]">Total Tagihan</span>
                    <span className="text-xl font-black tracking-tight text-[#131317]">Rp {cancelFee.toLocaleString('id-ID')}</span>
                  </div>
                </div>
              </div>
            </>
          ) : hasCost ? (
            <>
              <div className="overflow-x-auto mb-12">
                <table className="w-full text-left border-collapse min-w-[420px]">
                  <thead>
                    <tr className="border-b border-black text-[10px] uppercase tracking-[0.2em] text-gray-400">
                      <th className="py-3 font-black text-black">Deskripsi</th>
                      <th className="py-3 font-black text-black w-32">Product ID</th>
                      <th className="py-3 font-black text-black w-40">COA</th>
                      <th className="py-3 font-black text-right text-black w-40">Biaya</th>
                    </tr>
                  </thead>
                  <tbody className="text-sm">
                    {items.map((item, i) => (
                      <tr key={i} className="border-b border-gray-100 hover:bg-gray-50/50">
                        <td className="py-5 font-black text-[#131317] text-[15px]">{item.name}</td>
                        <td className="py-5 text-xs font-bold text-gray-500">{item.productId || '—'}</td>
                        <td className="py-5 text-xs font-bold text-gray-500">{item.coaCode ? `${item.coaCode} — ${item.coaName || ''}` : '—'}</td>
                        <td className="py-5 text-right font-black text-[#131317] text-[15px]">Rp {Number(item.price).toLocaleString('id-ID')}</td>
                      </tr>
                    ))}
                    {items.length === 0 && (
                      <tr className="border-b border-gray-100">
                        <td className="py-5 font-black text-[#131317] text-[15px]" colSpan={3}>Biaya Perbaikan</td>
                        <td className="py-5 text-right font-black text-[#131317] text-[15px]">Rp {total.toLocaleString('id-ID')}</td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>

              {ticket.costNotes && (
                <p className="text-xs text-gray-500 mb-8 -mt-8 leading-relaxed"><span className="font-black text-gray-700 uppercase tracking-widest text-[10px] block mb-1">Catatan</span>{ticket.costNotes}</p>
              )}

              <div className="flex justify-end">
                <div className="w-full sm:w-5/12 space-y-3 text-sm font-medium">
                  <div className="flex justify-between py-3 pt-4 text-black border-t-2 border-black">
                    <span className="text-xs font-black uppercase tracking-[0.2em]">Total Biaya</span>
                    <span className="text-xl font-black tracking-tight text-[#131317]">Rp {total.toLocaleString('id-ID')}</span>
                  </div>
                </div>
              </div>
            </>
          ) : (
            <div className="bg-[#fcfcfc] border border-gray-100 rounded p-8 text-center mb-12">
              <ShieldCheck size={32} className="text-green-600 mx-auto mb-3" strokeWidth={1.5}/>
              <p className="font-black text-[#131317] uppercase tracking-widest text-sm">Tidak Ada Biaya</p>
              <p className="text-xs text-gray-500 mt-1.5">{isVoidInvoice ? 'Unit sudah dicek — tidak ditemukan kerusakan. Servis gratis.' : 'Servis gratis / ditanggung garansi.'}</p>
            </div>
          )}
        </div>

        <div className="mt-16 border-t border-gray-100 pt-8 flex justify-between items-center text-[10px] font-bold text-gray-400 uppercase tracking-widest">
          <span>BOSE SERVICE CENTER © {new Date().getFullYear()}</span>
          <span className="tracking-[0.3em] font-black text-black">SOUND IS POWER</span>
        </div>

      </div>
    </div>
  );
}
