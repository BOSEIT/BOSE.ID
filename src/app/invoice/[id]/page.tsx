"use client";

import { useEffect, useState } from 'react';
import { auth } from '@/lib/firebase';
import { onAuthStateChanged } from 'firebase/auth';
import { useParams, useSearchParams } from 'next/navigation';
import Image from 'next/image';
import { Printer, ShieldCheck, QrCode, X } from 'lucide-react';

export default function UniversalInvoicePage() {
  const params = useParams();
  const searchParams = useSearchParams();
  const [order, setOrder] = useState<any>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!params?.id) return;

    const unsubscribe = onAuthStateChanged(auth, async (user) => {
      try {
        const emailParam = searchParams.get('email') || '';
        let url = `/api/orders/lookup?orderId=${encodeURIComponent(params.id as string)}`;
        if (!user && emailParam) url += `&email=${encodeURIComponent(emailParam)}`;

        // For logged-in admins/staff, pass auth token for extra privileges
        const headers: Record<string, string> = {};
        if (user) {
          const token = await user.getIdToken();
          headers['Authorization'] = `Bearer ${token}`;
        }

        const res = await fetch(url, { headers });
        if (res.ok) {
          setOrder(await res.json());
        }
      } catch (error) {
        console.error("Gagal memuat invoice:", error);
      } finally {
        setLoading(false);
        setTimeout(() => window.print(), 800);
      }
    });

    return () => unsubscribe();
  }, [params?.id]);

  if (loading) return <div className="p-10 font-sans tracking-widest text-xs uppercase animate-pulse text-gray-400 flex items-center justify-center min-h-screen">Generating Luxury Document...</div>;
  if (!order) return <div className="p-10 font-sans font-bold text-red-500 text-center">ACCESS DENIED • SECURITY VIOLATION OR INVALID INVOICE ID</div>;

  return (
    <div className="min-h-screen bg-[#111115] p-8 flex justify-center print:p-0 print:bg-white font-sans text-black">

      <div className="fixed top-6 right-6 flex items-center gap-3 print:hidden">
        <button onClick={() => window.print()} className="bg-white text-black border border-white hover:bg-black hover:text-white px-6 py-3 rounded-none font-black text-xs uppercase tracking-widest shadow-[0_10px_30px_rgba(0,0,0,0.5)] transition-all duration-300 flex items-center gap-2">
          <Printer size={14} /> Print Document
        </button>
        <button onClick={() => window.close()} className="bg-white/10 text-white border border-white/20 hover:bg-white/20 w-10 h-10 rounded-full flex items-center justify-center shadow-[0_10px_30px_rgba(0,0,0,0.5)] transition-all duration-300">
          <X size={16} />
        </button>
      </div>

      <div className="bg-white w-full max-w-[210mm] min-h-[297mm] p-16 shadow-[0_20px_50px_rgba(0,0,0,0.3)] print:shadow-none print:w-full print:max-w-full print:p-0 flex flex-col justify-between">

        <div>
          <div className="bg-[#131317] text-white p-8 mb-12 flex justify-between items-center rounded-sm">
            <div>
              <h1 className="text-[10px] font-black tracking-[0.4em] text-gray-400 uppercase">Official Store Receipt</h1>
              <p className="text-3xl font-black tracking-tighter mt-1">{order.orderId}</p>
            </div>
            <Image src="/bose-logo.png" alt="Bose" width={110} height={28} className="object-contain brightness-0 invert" />
          </div>

          <div className="grid grid-cols-3 gap-8 mb-12 text-sm border-b border-gray-100 pb-8">
            <div>
              <h3 className="text-[10px] font-black text-gray-400 uppercase tracking-widest mb-3">Issued By</h3>
              <p className="font-black text-[#131317]">PT Solusi Inti Manunggal</p>
              <p className="text-xs text-gray-500 mt-1.5 leading-relaxed font-medium">
                Authorized Bose Distributor<br/>
                Jakarta, Indonesia<br/>
                <span className="text-[#131317] font-bold">support@bettersound.id</span>
              </p>
            </div>

            <div>
              <h3 className="text-[10px] font-black text-gray-400 uppercase tracking-widest mb-3">Delivered To</h3>
              <p className="font-black text-[#131317] uppercase">{order.customerName}</p>
              <p className="text-xs text-gray-500 mt-1.5 leading-relaxed font-medium">
                {order.address?.street}<br/>
                {order.address?.city}, {order.address?.zip}<br/>
                M: {order.address?.phone}
              </p>
            </div>

            <div className="text-right">
              <h3 className="text-[10px] font-black text-gray-400 uppercase tracking-widest mb-3">Transaction Info</h3>
              <p className="text-xs font-bold text-gray-500">Date: <span className="text-[#131317] font-black">{new Date(order.createdAt).toLocaleDateString('en-US', { day: 'numeric', month: 'long', year: 'numeric' })}</span></p>
              <p className="text-xs font-bold text-gray-500 mt-1">Status: <span className="bg-green-100 text-green-800 px-2 py-0.5 rounded text-[10px] font-black uppercase tracking-widest ml-1">{order.status}</span></p>
              <p className="text-xs font-bold text-gray-500 mt-1">Gateway: <span className="text-[#131317] font-black uppercase">{order.paymentMethod || 'Midtrans Secure'}</span></p>
            </div>
          </div>

          <table className="w-full text-left border-collapse mb-12">
            <thead>
              <tr className="border-b border-black text-[10px] uppercase tracking-[0.2em] text-gray-400">
                <th className="py-3 font-black text-black">Premium Audio Line</th>
                <th className="py-3 font-black text-center text-black w-20">Qty</th>
                <th className="py-3 font-black text-right text-black w-36">Unit Price</th>
                <th className="py-3 font-black text-right text-black w-40">Amount</th>
              </tr>
            </thead>
            <tbody className="text-sm">
              {order.items?.map((item: any, i: number) => {
                const sns: string[] = item.serialNumbers?.filter(Boolean) ||
                  order.scannedSNs?.[item.id]?.filter(Boolean) ||
                  (item.serialNumber ? [item.serialNumber] : []);
                return (
                <tr key={i} className="border-b border-gray-100 hover:bg-gray-50/50">
                  <td className="py-5">
                    <p className="font-black text-[#131317] text-[15px]">{item.name}</p>
                    <p className="text-[10px] text-gray-400 font-bold uppercase tracking-widest mt-1">Color Option: <span className="text-black">{item.color || 'Standard'}</span></p>
                    {sns.length > 0 && (
                      <p className="text-[10px] text-gray-400 font-bold uppercase tracking-widest mt-0.5">
                        S/N: <span className="text-black">{sns.join(' / ')}</span>
                      </p>
                    )}
                  </td>
                  <td className="py-5 text-center font-bold text-[#131317]">{item.quantity}</td>
                  <td className="py-5 text-right font-medium text-gray-600">Rp {item.price.toLocaleString('id-ID')}</td>
                  <td className="py-5 text-right font-black text-[#131317] text-[15px]">Rp {(item.price * item.quantity).toLocaleString('id-ID')}</td>
                </tr>
                );
              })}
            </tbody>
          </table>

          <div className="flex justify-between items-start mt-8 bg-[#fcfcfc] border border-gray-100 p-6 rounded">
            <div className="hidden sm:flex items-center gap-4 text-gray-400 max-w-[50%]">
              <QrCode size={48} strokeWidth={1} className="text-[#131317]" />
              <div>
                <div className="text-[9px] font-black text-green-700 uppercase tracking-widest flex items-center gap-1">
                  <ShieldCheck size={12}/> Secured & Verified Receipt
                </div>
                <p className="text-[10px] font-medium leading-tight mt-1 text-gray-400">Scan QR Code ini untuk memverifikasi keaslian garansi resmi PT Inti Berkat Jaya di sistem pusat kami.</p>
              </div>
            </div>

            <div className="w-full sm:w-5/12 space-y-3 text-sm font-medium">
              <div className="flex justify-between text-gray-500">
                <span>Subtotal</span>
                <span className="font-bold text-black">Rp {(order.totalAmount - (order.taxAmount || 0) - (order.shippingCost || 0) + (order.discount || 0) + ((order.pointsUsed || 0) * 100)).toLocaleString('id-ID')}</span>
              </div>
              <div className="flex justify-between text-gray-500">
                <span>Logistic Delivery (JNE){order.shippingSubsidy > 0 ? ` — Rp ${((order.shippingCost || 0) + (order.shippingSubsidy || 0)).toLocaleString('id-ID')}` : ''}</span>
                <span className="font-bold text-black">Rp {(order.shippingCost || 0).toLocaleString('id-ID')}</span>
              </div>
              {order.shippingSubsidy > 0 && (
                <div className="flex justify-between text-green-600 font-bold text-[12px]">
                  <span>Shipping Subsidy (Ditanggung Perusahaan)</span>
                  <span>- Rp {order.shippingSubsidy.toLocaleString('id-ID')}</span>
                </div>
              )}
              <div className="flex justify-between text-gray-500 border-t border-gray-100 pt-2 mt-2">
                <span>Taxes ({order.taxRate || 11}% Included)</span>
                <span className="font-bold text-black">
                  Rp {(order.taxAmount || Math.round((order.totalAmount - (order.shippingCost || 0) + (order.discount || 0)) - ((order.totalAmount - (order.shippingCost || 0) + (order.discount || 0)) / (1 + ((order.taxRate || 11) / 100))))).toLocaleString('id-ID')}
                </span>
              </div>
              {order.discount > 0 && (
                <div className="flex justify-between text-green-600 font-bold">
                  <span>Exclusive Promo</span>
                  <span>- Rp {order.discount.toLocaleString('id-ID')}</span>
                </div>
              )}
              <div className="flex justify-between py-3 pt-4 text-black border-t-2 border-black">
                <span className="text-xs font-black uppercase tracking-[0.2em]">Total Paid</span>
                <span className="text-xl font-black tracking-tight text-[#131317]">Rp {order.totalAmount?.toLocaleString('id-ID')}</span>
              </div>
            </div>
          </div>
        </div>

        <div className="mt-16 border-t border-gray-100 pt-8 flex justify-between items-center text-[10px] font-bold text-gray-400 uppercase tracking-widest">
          <span>PT INTI BERKAT JAYA © {new Date().getFullYear()}</span>
          <span className="tracking-[0.3em] font-black text-black">SOUND IS POWER</span>
        </div>

      </div>
    </div>
  );
}
