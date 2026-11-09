"use client";

import { useEffect, useRef, useState } from 'react';
import { db } from '@/lib/firebase';
import { collection, query, where, getDocs, doc, getDoc } from 'firebase/firestore';
import { useParams } from 'next/navigation';
import { Printer } from 'lucide-react';
import { PRINT_ROOT_CLASS, printOnlyRootCss } from '@/lib/serviceHandover';
import { printPage } from '@/lib/qzPrint';
import ServiceLabelSheet from '@/components/ServiceLabelSheet';

// Versi batch dari /label/service/[id] — buat Walk-In Ticket yang ngajuin banyak
// unit sekaligus. Satu print job, satu label per unit (page-break di antara tiap label).
// Label cuma penanda unit di ruang servis — link tracking & ketentuan buat customer
// ada di surat serah terima A4 (/serah-terima/[batchId]).
export default function ServiceLabelBatchPage() {
  const params = useParams();
  const [tickets, setTickets] = useState<any[]>([]);
  const [storeName, setStoreName] = useState('');
  const [loading, setLoading] = useState(true);
  const [status, setStatus] = useState('');
  const printedOnce = useRef(false);

  const runPrint = async () => {
    const result = await printPage('label');
    setStatus(result.direct ? `Terkirim ke ${result.printer}` : result.error || '');
    // Cetak langsung nggak butuh apa-apa lagi dari staf, jadi tab-nya nggak perlu dibiarkan.
    if (result.direct) setTimeout(() => window.close(), 800);
  };

  useEffect(() => {
    if (!params?.batchId) return;

    const fetchData = async () => {
      try {
        const q = query(collection(db, "tickets"), where("batchId", "==", params.batchId as string));
        const snap = await getDocs(q);
        let data = snap.docs.map(d => ({ id: d.id, ...d.data() as any }));
        // Tiket tanpa batchId (tiket lama / kiriman kurir dari rumah) — param-nya ID
        // tiket langsung, jadi cetak label 1 unit itu aja.
        if (data.length === 0) {
          const single = await getDoc(doc(db, "tickets", params.batchId as string));
          if (single.exists()) data = [{ id: single.id, ...single.data() as any }];
        }
        setTickets(data);
        if (data[0]?.location) {
          const storeSnap = await getDoc(doc(db, "stores", data[0].location));
          setStoreName(storeSnap.exists() ? storeSnap.data().name : data[0].location);
        }
      } catch (error) {
        console.error("Gagal memuat label batch:", error);
      } finally {
        setLoading(false);
      }
    };

    fetchData();
  }, [params?.batchId]);

  useEffect(() => {
    if (loading || tickets.length === 0 || printedOnce.current) return;
    printedOnce.current = true;
    const timer = setTimeout(runPrint, 500);
    return () => clearTimeout(timer);
  }, [loading, tickets.length]);

  if (loading) return <div className="p-6 font-mono text-[10px] uppercase animate-pulse text-gray-500 text-center min-h-screen">Loading Labels...</div>;
  if (tickets.length === 0) return <div className="p-6 font-mono font-bold text-red-500 text-center text-xs">TIKET TIDAK DITEMUKAN</div>;

  return (
    <div className={`${PRINT_ROOT_CLASS} min-h-screen print:min-h-0 bg-gray-100 flex flex-col items-center gap-4 print:gap-0 py-8 print:py-0 print:bg-white font-mono text-black`}>
      <style>{`
        @media print {
          @page { size: 40mm 30mm; margin: 0; }
          html, body { width: 40mm; }
          ${printOnlyRootCss}
        }
      `}</style>

      <button onClick={runPrint} className="fixed top-4 right-4 bg-black text-white px-4 py-2 rounded-md font-bold text-xs uppercase tracking-widest print:hidden shadow-lg flex items-center gap-2">
        <Printer size={14} /> Print {tickets.length} Label
      </button>

      {status && (
        <p className="fixed top-4 left-4 max-w-[60%] bg-white border border-gray-200 rounded-md px-3 py-2 text-xs font-sans font-bold shadow-lg print:hidden">{status}</p>
      )}

      {tickets.map((ticket, i) => (
        <ServiceLabelSheet key={ticket.id} ticket={ticket} storeName={storeName} breakAfter={i < tickets.length - 1} />
      ))}
    </div>
  );
}
