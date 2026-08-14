"use client";

import { useEffect, useState } from 'react';
import { db } from '@/lib/firebase';
import { collection, query, where, getDocs, doc, getDoc } from 'firebase/firestore';
import { useParams } from 'next/navigation';
import { Printer } from 'lucide-react';

// Versi batch dari /label/service/[id] — buat Walk-In Ticket yang ngajuin banyak
// unit sekaligus. Satu print job, satu label per unit (page-break di antara tiap
// label), biar printer thermal ngeprint semuanya berurutan sebagai sticker terpisah.
export default function ServiceLabelBatchPage() {
  const params = useParams();
  const [tickets, setTickets] = useState<any[]>([]);
  const [storeName, setStoreName] = useState('');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!params?.batchId) return;

    const fetchData = async () => {
      try {
        const q = query(collection(db, "tickets"), where("batchId", "==", params.batchId as string));
        const snap = await getDocs(q);
        const data = snap.docs.map(d => ({ id: d.id, ...d.data() as any }));
        setTickets(data);
        if (data[0]?.location) {
          const storeSnap = await getDoc(doc(db, "stores", data[0].location));
          setStoreName(storeSnap.exists() ? storeSnap.data().name : data[0].location);
        }
      } catch (error) {
        console.error("Gagal memuat label batch:", error);
      } finally {
        setLoading(false);
        setTimeout(() => window.print(), 500);
      }
    };

    fetchData();
  }, [params?.batchId]);

  if (loading) return <div className="p-6 font-mono text-[10px] uppercase animate-pulse text-gray-500 text-center min-h-screen">Loading Labels...</div>;
  if (tickets.length === 0) return <div className="p-6 font-mono font-bold text-red-500 text-center text-xs">TIKET TIDAK DITEMUKAN</div>;

  return (
    <div className="min-h-screen bg-gray-100 flex flex-col items-center gap-4 py-8 print:py-0 print:bg-white font-mono text-black">
      <style>{`
        @media print {
          @page { size: 30mm 20mm; margin: 0; }
          html, body { width: 30mm; height: 20mm; }
        }
      `}</style>

      <button onClick={() => window.print()} className="fixed top-4 right-4 bg-black text-white px-4 py-2 rounded-md font-bold text-xs uppercase tracking-widest print:hidden shadow-lg flex items-center gap-2">
        <Printer size={14} /> Print {tickets.length} Label
      </button>

      {tickets.map((ticket, i) => {
        const tanggal = ticket.createdAt?.toDate
          ? ticket.createdAt.toDate().toLocaleDateString('id-ID', { day: '2-digit', month: 'short', year: 'numeric' })
          : new Date().toLocaleDateString('id-ID', { day: '2-digit', month: 'short', year: 'numeric' });

        return (
          <div
            key={ticket.id}
            className="bg-white border border-gray-300 shadow-xl print:shadow-none print:border-0 w-[113px] h-[76px] p-[1.5mm] flex flex-col justify-between overflow-hidden"
            style={i < tickets.length - 1 ? { breakAfter: 'page' } : undefined}
          >
            <div>
              <p className="text-[5px] font-bold tracking-widest uppercase leading-none">{ticket.id}</p>
              <p className="text-[6.5px] font-black uppercase leading-tight mt-0.5 line-clamp-1">{ticket.userName || ticket.guestName || 'Pelanggan'}</p>
            </div>
            <p className="text-[5px] leading-snug line-clamp-1">{ticket.issueSummary || '-'}</p>
            <div className="flex justify-between items-end text-[5px] font-bold uppercase border-t border-black pt-[0.5px] leading-none">
              <span className="truncate max-w-[60%]">{storeName || ticket.location || '-'}</span>
              <span className="shrink-0">{tanggal}</span>
            </div>
          </div>
        );
      })}
    </div>
  );
}
