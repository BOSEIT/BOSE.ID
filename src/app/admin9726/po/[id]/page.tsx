"use client";

import { useEffect, useState } from 'react';
import { db, auth } from '@/lib/firebase';
import { collection, query, where, getDocs, updateDoc, doc } from 'firebase/firestore';
import { useParams } from 'next/navigation';
import { Printer, CheckCircle } from 'lucide-react';

export default function PurchaseOrderPrintPage() {
  const params = useParams();
  const [poData, setPoData] = useState<any>(null);
  const [poDocId, setPoDocId] = useState<string>('');
  const [loading, setLoading] = useState(true);
  const [approving, setApproving] = useState(false);
  const [approved, setApproved] = useState(false);

  useEffect(() => {
    if (!params?.id) return;
    const fetchPO = async () => {
      try {
        const q = query(collection(db, "internal_po"), where("poId", "==", params.id));
        const snapshot = await getDocs(q);
        if (!snapshot.empty) {
          const docSnap = snapshot.docs[0];
          setPoData(docSnap.data());
          setPoDocId(docSnap.id);
          if (docSnap.data()?.status === 'APPROVED' || docSnap.data()?.status === 'RECEIVED') {
            setApproved(true);
          }
        }
      } catch (error) {
        console.error("Gagal memuat PO:", error);
      } finally {
        setLoading(false);
        setTimeout(() => window.print(), 800);
      }
    };
    fetchPO();
  }, [params?.id]);

  const handleApprovePO = async () => {
    if (!poDocId) return;
    setApproving(true);
    try {
      await updateDoc(doc(db, 'internal_po', poDocId), {
        status: 'APPROVED',
        approvedAt: new Date().toISOString(),
        approvedBy: auth.currentUser?.email || 'admin',
      });
      setPoData((prev: any) => ({ ...prev, status: 'APPROVED' }));
      setApproved(true);
    } catch (error) {
      console.error("Gagal approve PO:", error);
    } finally {
      setApproving(false);
    }
  };

  if (loading) return <div className="p-10 font-mono text-xs uppercase animate-pulse text-gray-500 text-center min-h-screen">Membentuk Dokumen PO...</div>;
  if (!poData) return <div className="p-10 font-mono font-bold text-red-500 text-center">PO DOCUMENT NOT FOUND</div>;

  return (
    <div className="min-h-screen bg-gray-100 flex justify-center py-8 print:py-0 print:bg-white font-sans text-black">
      <div className="fixed top-6 right-6 flex items-center gap-3 print:hidden">
        {approved ? (
          <span className="flex items-center gap-2 bg-emerald-600 text-white px-5 py-3 rounded-full font-black text-xs uppercase tracking-widest shadow-xl">
            <CheckCircle size={14} /> Approved
          </span>
        ) : (
          <button
            onClick={handleApprovePO}
            disabled={approving}
            className="flex items-center gap-2 bg-blue-600 text-white px-5 py-3 rounded-full font-black text-xs uppercase tracking-widest shadow-xl hover:bg-blue-700 transition-all disabled:opacity-50">
            <CheckCircle size={14} /> {approving ? 'Approving...' : 'Approve PO'}
          </button>
        )}
        <button onClick={() => window.print()} className="bg-black text-white px-6 py-3 rounded-full font-black text-xs uppercase tracking-widest shadow-xl flex items-center gap-2">
          <Printer size={14} /> Cetak PO
        </button>
      </div>

      <div className="bg-white w-full max-w-[210mm] min-h-[297mm] p-16 shadow-2xl print:shadow-none print:w-full print:max-w-full print:p-0">
        
        {/* HEADER */}
        <div className="flex justify-between items-start border-b-4 border-black pb-8 mb-8">
          <div>
            <h1 className="text-4xl font-black uppercase tracking-tighter">Purchase Order</h1>
            <p className="text-sm font-bold text-gray-500 tracking-widest uppercase mt-1">Internal Restock Request</p>
          </div>
          <div className="text-right">
            <h2 className="text-3xl font-black uppercase tracking-widest">BOSE</h2>
            <p className="text-[10px] font-bold text-gray-400 mt-1">PT Prima Audio Indonesia</p>
          </div>
        </div>

        {/* METADATA */}
        <div className="grid grid-cols-2 gap-8 mb-12">
          <div>
            <p className="text-[10px] font-bold text-gray-400 uppercase tracking-widest mb-1">Requesting Branch</p>
            <p className="font-black text-lg uppercase">{poData.requestingStore.replace(/-/g, ' ')}</p>
            <p className="text-sm font-medium text-gray-600 mt-1">Admin: {poData.requestedBy}</p>
          </div>
          <div className="text-right">
            <p className="text-[10px] font-bold text-gray-400 uppercase tracking-widest mb-1">PO Number</p>
            <p className="font-black text-lg">{poData.poId}</p>
            <p className="text-sm font-medium text-gray-600 mt-1">Date: {new Date(poData.timestamp).toLocaleDateString('id-ID', { dateStyle: 'long' })}</p>
          </div>
        </div>

        {/* ITEMS TABLE */}
        <table className="w-full text-left border-collapse mb-16">
          <thead>
            <tr className="border-b-2 border-black text-[11px] uppercase tracking-widest text-gray-500">
              <th className="py-4 font-bold text-black w-12">No</th>
              <th className="py-4 font-bold text-black">SKU Description</th>
              <th className="py-4 font-bold text-black">Variant</th>
              <th className="py-4 font-bold text-center text-black">Current Stock</th>
              <th className="py-4 font-bold text-right text-black">Requested Qty</th>
            </tr>
          </thead>
          <tbody className="text-sm">
            {poData.items.map((item: any, i: number) => (
              <tr key={i} className="border-b border-gray-200">
                <td className="py-4 font-bold text-gray-400">{i + 1}</td>
                <td className="py-4 font-bold">{item.name}</td>
                <td className="py-4 text-xs font-bold uppercase tracking-wider text-gray-600">{item.variant}</td>
                <td className="py-4 text-center font-bold text-red-600">{item.currentStock}</td>
                <td className="py-4 text-right font-black text-lg">{item.requestQty}</td>
              </tr>
            ))}
          </tbody>
        </table>

        {/* SIGNATURES */}
        <div className="flex justify-between mt-32 pt-8">
          <div className="text-center w-64">
            <div className="border-b border-black mb-2"></div>
            <p className="font-bold text-xs uppercase tracking-widest">Branch Manager</p>
            <p className="text-[10px] text-gray-400 mt-1">{poData.requestedBy}</p>
          </div>
          <div className="text-center w-64">
            <div className="border-b border-black mb-2"></div>
            <p className="font-bold text-xs uppercase tracking-widest">Warehouse / Logistics</p>
            <p className="text-[10px] text-gray-400 mt-1">Approval Signature</p>
          </div>
        </div>

      </div>
    </div>
  );
}