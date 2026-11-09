"use client";

import { useEffect, useState } from 'react';
import { db } from '@/lib/firebase';
import { doc, getDoc } from 'firebase/firestore';
import { useParams } from 'next/navigation';
import { Printer } from 'lucide-react';

export default function ZReportPrintPage() {
  const params = useParams();
  const [shift, setShift] = useState<any>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!params?.id) return;

    const fetchZReport = async () => {
      try {
        const docRef = doc(db, "pos_shifts", params.id as string);
        const docSnap = await getDoc(docRef);
        if (docSnap.exists()) {
          setShift({ id: docSnap.id, ...docSnap.data() });
        }
      } catch (error) {
        console.error("Gagal memuat Z-Report:", error);
      } finally {
        setLoading(false);
        // Otomatis trigger dialog print browser
        setTimeout(() => window.print(), 800); 
      }
    };

    fetchZReport();
  }, [params?.id]);

  if (loading) return <div className="p-10 font-mono text-xs uppercase animate-pulse text-gray-500 text-center min-h-screen">Loading Report...</div>;
  if (!shift) return <div className="p-10 font-mono font-bold text-red-500 text-center">SHIFT RECORD NOT FOUND</div>;

  return (
    <div className="min-h-screen bg-gray-100 flex justify-center py-8 print:py-0 print:bg-white font-mono text-black">
      
      {/* Tombol Print Manual (Sembunyi saat diprint) */}
      <button onClick={() => window.print()} className="fixed top-4 right-4 bg-black text-white px-4 py-2 rounded-md font-bold text-xs uppercase tracking-widest print:hidden shadow-lg flex items-center gap-2">
        <Printer size={14} /> Print
      </button>

      {/* Kanvas Kertas Struk 80mm (~300px) */}
      <div className="bg-white w-full max-w-[320px] p-4 shadow-xl print:shadow-none print:max-w-full print:p-0">
        
        {/* HEADER */}
        <div className="text-center mb-6 border-b-2 border-black pb-4 border-dashed">
          <h1 className="text-xl font-black uppercase tracking-widest mb-1">Z-REPORT (END OF DAY)</h1>
          <p className="text-xs font-bold uppercase">{shift.storeId?.replace(/-/g, ' ') || 'STORE BRANCH'}</p>
          <p className="text-[10px] mt-1">PT Inti Berkat Jaya</p>
        </div>

        {/* METADATA SHIFT */}
        <div className="text-[11px] mb-6 space-y-1">
          <div className="flex justify-between"><span>SESSION ID</span><span className="font-bold">{shift.id.substring(0, 8).toUpperCase()}</span></div>
          <div className="flex justify-between"><span>KASIR</span><span className="font-bold uppercase">{shift.cashierName}</span></div>
          <div className="flex justify-between mt-2">
            <span>BUKA</span>
            <span>{new Date(shift.startTime).toLocaleString('id-ID', { dateStyle: 'short', timeStyle: 'short' })}</span>
          </div>
          <div className="flex justify-between">
            <span>TUTUP</span>
            <span>{shift.endTime ? new Date(shift.endTime).toLocaleString('id-ID', { dateStyle: 'short', timeStyle: 'short' }) : 'N/A'}</span>
          </div>
        </div>

        {/* FINANCIAL RECONCILIATION */}
        <div className="border-t-2 border-black border-dashed pt-4 mb-4">
          <p className="text-[10px] font-bold mb-3 text-center">--- REKONSILIASI KEUANGAN ---</p>
          
          <div className="space-y-1.5 text-[11px]">
            <div className="flex justify-between">
              <span>PENJUALAN TUNAI (CASH)</span>
              <span>Rp {(shift.cashSales || 0).toLocaleString('id-ID')}</span>
            </div>
            <div className="flex justify-between">
              <span>PENJUALAN DIGITAL (EDC)</span>
              <span>Rp {(shift.midtransSales || 0).toLocaleString('id-ID')}</span>
            </div>
            <div className="flex justify-between font-bold pt-2 mt-2 border-t border-gray-300">
              <span>TOTAL OMZET SHIFT INI</span>
              <span>Rp {(shift.totalSales || 0).toLocaleString('id-ID')}</span>
            </div>
          </div>
        </div>

        {/* DRAWER & CASH CALCULATION */}
        <div className="border-t-2 border-black border-dashed pt-4 mb-6">
          <p className="text-[10px] font-bold mb-3 text-center">--- PENGHITUNGAN LACI KASIR ---</p>
          
          <div className="space-y-1.5 text-[11px]">
            <div className="flex justify-between text-gray-600">
              <span>MODAL AWAL (PETTY CASH)</span>
              <span>Rp {shift.startCash.toLocaleString('id-ID')}</span>
            </div>
            <div className="flex justify-between text-gray-600">
              <span>+ TRANSAKSI TUNAI MASUK</span>
              <span>Rp {(shift.cashSales || 0).toLocaleString('id-ID')}</span>
            </div>
            <div className="flex justify-between font-bold pt-2 mt-2 border-t border-gray-300">
              <span>TOTAL WAJIB DI SISTEM (A)</span>
              <span>Rp {shift.expectedEndCash.toLocaleString('id-ID')}</span>
            </div>
            <div className="flex justify-between font-bold mt-1">
              <span>UANG FISIK DIHITUNG (B)</span>
              <span>Rp {(shift.actualEndCash || 0).toLocaleString('id-ID')}</span>
            </div>
          </div>
        </div>

        {/* VARIANCE RESULT */}
        <div className="border-2 border-black p-3 text-center mb-6">
          <p className="text-[10px] font-bold mb-1">SELISIH UANG TUNAI (B - A)</p>
          <p className="text-lg font-black">
            {shift.variance > 0 ? '+' : ''}Rp {(shift.variance || 0).toLocaleString('id-ID')}
          </p>
          <p className="text-[9px] mt-1 uppercase">
            {shift.variance === 0 ? 'SEIMBANG (BALANCED)' : shift.variance < 0 ? 'MINUS (SHORTAGE)' : 'LEBIH (OVERAGE)'}
          </p>
        </div>

        {/* FOOTER */}
        <div className="text-center text-[10px] space-y-4 mt-6 pt-4 border-t border-black border-dashed">
          <p>Harap lampirkan kertas ini bersama<br/>dengan setoran uang tunai fisik.</p>
          
          <div className="flex justify-between mt-8 pt-8">
            <div className="text-center w-1/2">
              <p>___________________</p>
              <p className="mt-1 font-bold">KASIR</p>
            </div>
            <div className="text-center w-1/2">
              <p>___________________</p>
              <p className="mt-1 font-bold">STORE MANAGER</p>
            </div>
          </div>
          <p className="pt-8">.</p>
        </div>

      </div>
    </div>
  );
}