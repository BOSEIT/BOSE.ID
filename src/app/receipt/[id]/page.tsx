"use client";

import { useEffect, useState } from 'react';
import { db } from '@/lib/firebase';
import { collection, query, where, getDocs } from 'firebase/firestore';
import { useParams } from 'next/navigation';
import Image from 'next/image';
import { Printer, X } from 'lucide-react';

export default function ThermalReceiptPage() {
  const params = useParams();
  const [order, setOrder] = useState<any>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!params?.id) return;

    const fetchReceipt = async () => {
      try {
        const q = query(collection(db, "orders"), where("orderId", "==", params.id));
        const snapshot = await getDocs(q);
        if (!snapshot.empty) {
          setOrder(snapshot.docs[0].data());
        }
      } catch (error) {
        console.error("Gagal memuat struk:", error);
      } finally {
        setLoading(false);
        // Otomatis trigger dialog print browser
        setTimeout(() => window.print(), 800); 
      }
    };

    fetchReceipt();
  }, [params?.id]);

  if (loading) return <div className="p-10 font-mono text-xs uppercase animate-pulse text-gray-500 text-center min-h-screen">Printing...</div>;
  if (!order) return <div className="p-10 font-mono font-bold text-red-500 text-center">RECEIPT NOT FOUND</div>;

  return (
    <div className="min-h-screen bg-gray-100 flex justify-center py-8 print:py-0 print:bg-white font-mono text-black">
      
      {/* Tombol Print & Close */}
      <div className="fixed top-4 right-4 flex items-center gap-2 print:hidden">
        <button onClick={() => window.print()} className="bg-black text-white px-4 py-2 rounded-md font-bold text-xs uppercase tracking-widest shadow-lg flex items-center gap-2">
          <Printer size={14} /> Print
        </button>
        <button onClick={() => window.close()} className="bg-white border border-gray-200 text-gray-600 hover:text-black px-3 py-2 rounded-md font-bold text-xs shadow-lg flex items-center gap-1.5 transition-colors">
          <X size={14} /> Tutup
        </button>
      </div>

      {/* Kanvas Struk Thermal 80mm (~300px) */}
      <div className="bg-white w-full max-w-[320px] p-4 shadow-xl print:shadow-none print:max-w-full print:p-0">
        
        {/* HEADER TOKO */}
        <div className="text-center mb-6 border-b-2 border-black pb-4 border-dashed">
          <Image src="/bose-logo.png" alt="Bose" width={80} height={20} className="object-contain brightness-0 mx-auto mb-1" />
          <p className="text-xs font-bold uppercase">{order.storeId?.replace(/-/g, ' ') || 'RETAIL STORE'}</p>
          <p className="text-[10px] mt-1">PT Inti Berkat Jaya</p>
          <p className="text-[10px]">support@bettersound.id</p>
        </div>

        {/* METADATA TRANSAKSI */}
        <div className="text-[11px] mb-4 space-y-1">
          <div className="flex justify-between"><span>TANGGAL</span><span>{new Date(order.createdAt).toLocaleString('id-ID', { dateStyle: 'short', timeStyle: 'short' })}</span></div>
          <div className="flex justify-between"><span>RECEIPT</span><span>{order.orderId}</span></div>
          <div className="flex justify-between"><span>KASIR</span><span className="uppercase">{order.cashier || 'Admin'}</span></div>
          <div className="flex justify-between"><span>KUSTOMER</span><span className="uppercase">{order.customerName}</span></div>
        </div>

        {/* DAFTAR ITEM */}
        <div className="border-t border-black border-dashed pt-4 mb-4">
          <p className="text-[10px] font-bold mb-2">ITEMS:</p>
          {order.items?.map((item: any, i: number) => (
            <div key={i} className="text-[11px] mb-3 flex flex-col">
              <div className="flex justify-between items-start font-bold">
                <span className="flex-1 pr-2 leading-tight">{item.name}</span>
                <span>Rp{(item.price * item.quantity).toLocaleString('id-ID')}</span>
              </div>
              <div className="flex justify-between text-[10px] mt-0.5 text-gray-600">
                <span>{item.quantity}x @ Rp{item.price.toLocaleString('id-ID')}</span>
                <span>Var: {item.color?.substring(0, 8)}</span>
              </div>
              {(item.serialNumbers?.length > 0 || item.serialNumber) && (
                <div className="text-[9px] mt-0.5 text-gray-500 font-bold uppercase">
                  S/N: {item.serialNumbers?.filter(Boolean).join(' / ') || item.serialNumber}
                </div>
              )}
            </div>
          ))}
        </div>

        {/* SUMMARY & TOTAL */}
        <div className="border-t border-black border-dashed pt-3 pb-3 space-y-1 text-[11px]">
          <div className="flex justify-between">
            <span>SUBTOTAL</span>
            <span>Rp{(order.totalAmount - (order.taxAmount || 0) - (order.shippingCost || 0) + (order.discount || 0) + ((order.pointsUsed || 0) * 100)).toLocaleString('id-ID')}</span>
          </div>
          {order.discount > 0 && (
            <div className="flex justify-between">
              <span>DISCOUNT</span>
              <span>-Rp{order.discount.toLocaleString('id-ID')}</span>
            </div>
          )}
          {(order.shippingCost > 0 || order.shippingSubsidy > 0) && (
            <>
              <div className="flex justify-between">
                <span>ONGKOS KIRIM</span>
                <span>Rp{(order.shippingCost || 0).toLocaleString('id-ID')}</span>
              </div>
              {order.shippingSubsidy > 0 && (
                <div className="flex justify-between font-bold" style={{ color: '#16a34a' }}>
                  <span>SUBSIDI ONGKIR</span>
                  <span>-Rp{order.shippingSubsidy.toLocaleString('id-ID')}</span>
                </div>
              )}
            </>
          )}
          <div className="flex justify-between">
            <span>TAX ({order.taxRate || 11}%)</span>
            <span>INCLUDED</span>
          </div>
        </div>

        {/* GRAND TOTAL */}
        <div className="border-t-2 border-black border-dashed py-3 flex justify-between items-center text-lg font-black">
          <span>TOTAL</span>
          <span>Rp{order.totalAmount?.toLocaleString('id-ID')}</span>
        </div>

        {/* PAYMENT METHOD */}
        <div className="text-[11px] space-y-1 mb-6 border-b-2 border-black border-dashed pb-4">
          <div className="flex justify-between font-bold">
            <span>PAYMENT</span>
            <span className="uppercase">{order.paymentMethod}</span>
          </div>
          {order.splitCashAmount > 0 && (
            <div className="flex justify-between text-[10px]">
              <span>CASH PAID</span>
              <span>Rp{order.splitCashAmount.toLocaleString('id-ID')}</span>
            </div>
          )}
        </div>

        {/* FOOTER */}
        <div className="text-center text-[10px] space-y-1 mt-4">
          <p className="font-bold">THANK YOU FOR YOUR VISIT</p>
          <p>Please keep this receipt for warranty.</p>
          <p className="mt-4">*** BARANG YANG SUDAH DIBELI ***</p>
          <p>TIDAK DAPAT DITUKAR/DIKEMBALIKAN</p>
          <p className="mt-6">.</p>
        </div>

      </div>
    </div>
  );
}