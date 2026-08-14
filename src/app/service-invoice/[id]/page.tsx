"use client";

import { useEffect, useState } from 'react';
import { db, auth } from '@/lib/firebase';
import { doc, getDoc, collection, getDocs } from 'firebase/firestore';
import { onAuthStateChanged } from 'firebase/auth';
import { useParams, useSearchParams } from 'next/navigation';
import Image from 'next/image';
import { Printer, ShieldCheck, X, Ban, ShieldAlert } from 'lucide-react';

const STAFF_ROLES = ['SUPERADMIN', 'ADMIN', 'AFTER_SALES', 'TECH'];

export default function ServiceInvoicePage() {
  const params = useParams();
  const searchParams = useSearchParams();
  const [ticket, setTicket] = useState<any>(null);
  const [storeName, setStoreName] = useState<string>('');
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

          if (data.location) {
            try {
              const storesSnap = await getDocs(collection(db, 'stores'));
              const store = storesSnap.docs.map(d => ({ id: d.id, ...d.data() as any })).find(s => s.id === data.location);
              setStoreName(store?.name || data.location);
            } catch {
              setStoreName(data.location);
            }
          }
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
  const isPartDiscontinuedInvoice = !!ticket.partDiscontinued && !hasCost && !isCancelInvoice;
  const invoiceTitle = isCancelInvoice ? 'Invoice Pembatalan' : 'Invoice Perbaikan';

  // Harga di sistem ini tax-inclusive (belum ada pemisahan pajak per item) — tampilkan
  // rincian PPN 11% dari total secara informatif, senada dengan invoice pembelian produk.
  const billedAmount = isCancelInvoice ? cancelFee : total;
  const ppnAmount = Math.round(billedAmount - (billedAmount / 1.11));
  const subtotalExclPpn = billedAmount - ppnAmount;

  const referenceLine = `${ticket.productName || ''}${(ticket.serialNumber || ticket.snReference?.sn) && ticket.serialNumber !== '-' ? ` — S/N ${ticket.serialNumber || ticket.snReference?.sn}` : ''}`;

  return (
    <div className="min-h-screen bg-[#e8e8ea] p-4 sm:p-8 flex justify-center print:p-0 print:bg-white font-sans text-black">

      <div className="fixed top-4 right-4 sm:top-6 sm:right-6 flex items-center gap-2 sm:gap-3 print:hidden z-10">
        <button onClick={() => window.print()} className="bg-black text-white border border-black hover:bg-white hover:text-black px-4 sm:px-6 py-2.5 sm:py-3 rounded-none font-black text-[10px] sm:text-xs uppercase tracking-widest shadow-[0_10px_30px_rgba(0,0,0,0.3)] transition-all duration-300 flex items-center gap-2">
          <Printer size={14} /> <span className="hidden sm:inline">Print Invoice</span>
        </button>
        <button onClick={() => window.close()} className="bg-black/10 text-black border border-black/20 hover:bg-black/20 w-9 h-9 sm:w-10 sm:h-10 rounded-full flex items-center justify-center shadow-[0_10px_30px_rgba(0,0,0,0.2)] transition-all duration-300 shrink-0">
          <X size={16} />
        </button>
      </div>

      <div className="bg-white w-full max-w-[210mm] print:min-h-[297mm] shadow-[0_20px_50px_rgba(0,0,0,0.2)] print:shadow-none print:w-full print:max-w-full flex flex-col text-[13px]">

        <div className="p-6 sm:p-10 md:p-14 flex-1">

          {/* LETTERHEAD */}
          <div className="flex flex-col sm:flex-row justify-between items-start gap-6 pb-6 border-b-2 border-black">
            <div className="flex items-start gap-4">
              <Image src="/bose-logo.png" alt="Bose" width={64} height={64} className="object-contain shrink-0" />
              <div>
                <p className="text-lg font-black tracking-tight text-[#131317] uppercase leading-tight">PT Prima Prestasi Indonesia</p>
                <p className="text-[11px] text-gray-500 mt-1 leading-relaxed font-medium max-w-[280px]">
                  Jalan Pantai Indah Kapuk, Rukan Theme Park Blok E 181, Kamal Muara - Penjaringan<br/>
                  Jakarta Utara, DKI Jakarta 14470, Indonesia
                </p>
                <p className="text-[11px] text-gray-500 mt-1 font-bold">Telp. 021-6918384 &amp; 021-6918483 — support@bettersound.id</p>
                <p className="text-[10px] text-gray-400 mt-1">NPWP: 86.264.523.1-044.000</p>
              </div>
            </div>

            <div className="text-left sm:text-right">
              <h1 className="text-3xl font-black tracking-tighter text-[#131317] uppercase">Invoice</h1>
              <p className="text-[10px] font-black text-gray-400 uppercase tracking-[0.3em] mt-0.5">{invoiceTitle}</p>
              <div className="mt-3 text-[11px] space-y-1">
                <p className="text-gray-500">Tanggal: <span className="font-black text-[#131317]">{finishedDate ? finishedDate.toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric' }) : '-'}</span></p>
                <p className="text-gray-500">No. Invoice: <span className="font-black text-[#131317]">{ticket.id}</span></p>
                {referenceLine && <p className="text-gray-500">Referensi: <span className="font-black text-[#131317]">{referenceLine}</span></p>}
              </div>
            </div>
          </div>

          {/* CUSTOMER / TOKO / INFO */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-6 sm:gap-8 my-8 text-sm">
            <div>
              <h3 className="text-[10px] font-black text-gray-400 uppercase tracking-widest mb-2">Pelanggan</h3>
              <p className="font-black text-[#131317] uppercase">{ticket.userName || ticket.guestName || 'Pelanggan'}</p>
              <p className="text-xs text-gray-500 mt-1.5 leading-relaxed font-medium">
                {ticket.userEmail && <>{ticket.userEmail}<br/></>}
                {ticket.phone && <span className="text-[#131317] font-bold">{ticket.phone}</span>}
              </p>
              {ticket.kelengkapan && (
                <p className="text-[10px] text-gray-400 mt-2 leading-relaxed"><span className="font-black text-gray-600 uppercase tracking-widest text-[9px] block mb-0.5">Kelengkapan</span>{ticket.kelengkapan}</p>
              )}
            </div>

            <div>
              <h3 className="text-[10px] font-black text-gray-400 uppercase tracking-widest mb-2">Toko / Cabang</h3>
              <p className="font-black text-[#131317]">{storeName || 'Service Center Pusat'}</p>
              <h3 className="text-[10px] font-black text-gray-400 uppercase tracking-widest mb-2 mt-4">Brand</h3>
              <p className="font-black text-[#131317]">{ticket.brand || '-'}</p>
            </div>

            <div className="sm:text-right">
              {isCancelInvoice && (
                <>
                  <h3 className="text-[10px] font-black text-gray-400 uppercase tracking-widest mb-2">Pembayaran</h3>
                  <span className={`inline-flex px-2.5 py-1 rounded text-[10px] font-black uppercase tracking-widest ${ticket.cancelFeePaid ? 'bg-green-100 text-green-800' : 'bg-orange-100 text-orange-800'}`}>{ticket.cancelFeePaid ? 'Lunas' : 'Menunggu Pembayaran'}</span>
                </>
              )}
            </div>
          </div>

          {/* HASIL ANALISA TEKNISI */}
          {ticket.techNotes && (
            <div className="mb-6 bg-gray-50 border border-gray-100 rounded p-4">
              <h3 className="text-[10px] font-black text-gray-500 uppercase tracking-widest mb-1.5">Hasil Analisa Teknisi</h3>
              <p className="text-xs text-gray-700 leading-relaxed whitespace-pre-line">{ticket.techNotes}</p>
            </div>
          )}

          {/* VOID / PART DISCONTINUED CALLOUT */}
          {ticket.voidCheck && (
            <div className="mb-6 flex items-start gap-3 bg-gray-50 border border-gray-200 rounded p-4">
              <Ban size={18} className="text-gray-500 mt-0.5 shrink-0" />
              <div>
                <p className="text-xs font-black text-[#131317] uppercase tracking-widest">Hasil Pemeriksaan: Tidak Ada Kerusakan</p>
                <p className="text-[11px] text-gray-500 mt-0.5">Unit telah diperiksa oleh teknisi dan tidak ditemukan kerusakan yang perlu diperbaiki.</p>
              </div>
            </div>
          )}
          {ticket.partDiscontinued && (
            <div className="mb-6 flex items-start gap-3 bg-orange-50 border border-orange-200 rounded p-4">
              <ShieldAlert size={18} className="text-orange-600 mt-0.5 shrink-0" />
              <div>
                <p className="text-xs font-black text-orange-800 uppercase tracking-widest">Sparepart Discontinued</p>
                <p className="text-[11px] text-orange-700 mt-0.5">
                  Sparepart yang dibutuhkan untuk perbaikan unit ini sudah tidak diproduksi/tidak tersedia sehingga perbaikan tidak dapat dilakukan.
                  {ticket.partDiscontinuedNote && <> Part: <b>{ticket.partDiscontinuedNote}</b>.</>}
                </p>
              </div>
            </div>
          )}

          {/* ITEMIZED TABLE */}
          {isCancelInvoice ? (
            <>
              <div className="overflow-x-auto mb-2">
                <table className="w-full text-left border-collapse min-w-[420px]">
                  <thead>
                    <tr className="border-b-2 border-black text-[10px] uppercase tracking-[0.15em] text-gray-500">
                      <th className="py-2.5 font-black text-black">Deskripsi</th>
                      <th className="py-2.5 font-black text-black w-16 text-center">Qty</th>
                      <th className="py-2.5 font-black text-right text-black w-40">Jumlah</th>
                    </tr>
                  </thead>
                  <tbody className="text-sm">
                    <tr className="border-b border-gray-100">
                      <td className="py-4 font-bold text-[#131317]">Biaya Pembatalan / Pengecekan Unit</td>
                      <td className="py-4 text-center text-gray-500">1</td>
                      <td className="py-4 text-right font-bold text-[#131317]">Rp {cancelFee.toLocaleString('id-ID')}</td>
                    </tr>
                  </tbody>
                </table>
              </div>
              <TotalsBlock subtotal={subtotalExclPpn} ppn={ppnAmount} total={cancelFee} label="Total Tagihan" />
            </>
          ) : hasCost ? (
            <>
              <div className="overflow-x-auto mb-2">
                <table className="w-full text-left border-collapse min-w-[480px]">
                  <thead>
                    <tr className="border-b-2 border-black text-[10px] uppercase tracking-[0.15em] text-gray-500">
                      <th className="py-2.5 font-black text-black">Deskripsi</th>
                      <th className="py-2.5 font-black text-black w-16 text-center">Qty</th>
                      <th className="py-2.5 font-black text-black w-36">COA</th>
                      <th className="py-2.5 font-black text-right text-black w-40">Jumlah</th>
                    </tr>
                  </thead>
                  <tbody className="text-sm">
                    {items.map((item, i) => (
                      <tr key={i} className="border-b border-gray-100">
                        <td className="py-4 font-bold text-[#131317]">{item.name}</td>
                        <td className="py-4 text-center text-gray-500">1</td>
                        <td className="py-4 text-xs font-bold text-gray-500">{item.coaCode ? `${item.coaCode} — ${item.coaName || ''}` : '—'}</td>
                        <td className="py-4 text-right font-bold text-[#131317]">Rp {Number(item.price).toLocaleString('id-ID')}</td>
                      </tr>
                    ))}
                    {items.length === 0 && (
                      <tr className="border-b border-gray-100">
                        <td className="py-4 font-bold text-[#131317]" colSpan={2}>Biaya Perbaikan</td>
                        <td className="py-4 text-xs font-bold text-gray-500">—</td>
                        <td className="py-4 text-right font-bold text-[#131317]">Rp {total.toLocaleString('id-ID')}</td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>

              {ticket.costNotes && (
                <p className="text-xs text-gray-500 mb-4 leading-relaxed"><span className="font-black text-gray-700 uppercase tracking-widest text-[10px] block mb-1">Catatan</span>{ticket.costNotes}</p>
              )}

              <TotalsBlock subtotal={subtotalExclPpn} ppn={ppnAmount} total={total} label="Total Biaya" />
            </>
          ) : (
            <div className="bg-[#fcfcfc] border border-gray-100 rounded p-8 text-center mb-8">
              <ShieldCheck size={32} className="text-green-600 mx-auto mb-3" strokeWidth={1.5}/>
              <p className="font-black text-[#131317] uppercase tracking-widest text-sm">Tidak Ada Biaya</p>
              <p className="text-xs text-gray-500 mt-1.5">
                {isPartDiscontinuedInvoice ? 'Sparepart tidak tersedia — servis tidak dapat dilakukan, tidak ada biaya.' : isVoidInvoice ? 'Unit sudah dicek — tidak ditemukan kerusakan. Servis gratis.' : 'Servis gratis / ditanggung garansi.'}
              </p>
            </div>
          )}

          {/* TERMS & CONDITIONS */}
          <div className="mt-10 pt-6 border-t border-gray-100">
            <h3 className="text-[10px] font-black text-gray-500 uppercase tracking-widest mb-3">Syarat &amp; Ketentuan</h3>
            <ol className="text-[10px] text-gray-500 leading-relaxed space-y-1.5 list-decimal list-inside">
              <li>Garansi terbatas kami mencakup seluruh komponen yang cacat material dan pengerjaan. Kerusakan akibat pemakaian yang tidak wajar/tidak semestinya, kecelakaan, kelembapan berlebih, serangga, pengemasan yang tidak tepat, petir, lonjakan listrik, atau modifikasi/pembongkaran tidak resmi tidak termasuk dalam cakupan garansi.</li>
              <li>Garansi penuh berlaku selama 2 (dua) bulan (60 hari) untuk kerusakan yang sama, sesuai cakupan garansi produk &amp; servis kami pada poin 1 di atas.</li>
              <li>Kami tidak bertanggung jawab atas barang yang dititipkan di service center kami dan tidak diambil dalam waktu 2 (dua) bulan, terhitung sejak kami memberikan konfirmasi bahwa barang telah selesai diperbaiki.</li>
              <li>Pembayaran dapat dilakukan secara tunai atau melalui rekening Bank BCA 528-5979-797 a/n PT Prima Prestasi Indonesia.</li>
            </ol>
          </div>

          {/* SIGNATURE */}
          <div className="mt-10 flex justify-between items-end gap-8">
            <div>
              <p className="text-[10px] font-bold text-gray-500 uppercase tracking-widest mb-1">Diterima dalam kondisi baik &amp; sesuai oleh:</p>
              <div className="w-48 border-b border-gray-300 h-14"></div>
              <p className="text-[10px] font-bold text-gray-500 mt-1 uppercase tracking-widest">Tanda Tangan &amp; Tanggal</p>
            </div>
            <div className="text-right">
              <p className="text-[10px] font-bold text-gray-500 uppercase tracking-widest">PT Prima Prestasi Indonesia</p>
            </div>
          </div>
        </div>

        <div className="border-t border-gray-100 px-6 sm:px-10 md:px-14 py-6 flex justify-between items-center text-[9px] font-bold text-gray-400 uppercase tracking-widest">
          <span>Jalan Pantai Indah Kapuk, Rukan Theme Park Blok E 181, Kamal Muara - Penjaringan, Jakarta Utara 14470</span>
          <span className="tracking-[0.3em] font-black text-black shrink-0 ml-4">SOUND IS POWER</span>
        </div>

      </div>
    </div>
  );
}

function TotalsBlock({ subtotal, ppn, total, label }: { subtotal: number; ppn: number; total: number; label: string }) {
  return (
    <div className="flex justify-end mb-8">
      <div className="w-full sm:w-5/12 space-y-2 text-sm">
        <div className="flex justify-between text-xs text-gray-500 font-medium">
          <span>Subtotal (sebelum PPN)</span>
          <span>Rp {subtotal.toLocaleString('id-ID')}</span>
        </div>
        <div className="flex justify-between text-xs text-gray-500 font-medium">
          <span>Termasuk PPN 11%</span>
          <span>Rp {ppn.toLocaleString('id-ID')}</span>
        </div>
        <div className="flex justify-between py-3 pt-3 text-black border-t-2 border-black">
          <span className="text-xs font-black uppercase tracking-[0.2em] self-center">{label}</span>
          <span className="text-xl font-black tracking-tight text-[#131317]">Rp {total.toLocaleString('id-ID')}</span>
        </div>
      </div>
    </div>
  );
}
