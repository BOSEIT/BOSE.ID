"use client";

import { useEffect, useState } from 'react';
import { db } from '@/lib/firebase';
import { doc, getDoc } from 'firebase/firestore';
import { useParams } from 'next/navigation';
import { Printer } from 'lucide-react';

// Label sticker buat ditempel ke unit servis (termasuk barang kecil kayak casing
// earbuds) — dibuka via window.open() abis Walk-In Ticket dibuat, langsung trigger
// dialog print browser (nggak bisa full-silent, browser tetap nampilin dialog Print,
// tapi udah otomatis kepencet begitu halaman ini kebuka).
// Ukuran default 30mm x 20mm — cukup kecil buat ditempel di barang mungil.
export default function ServiceLabelPage() {
  const params = useParams();
  const [ticket, setTicket] = useState<any>(null);
  const [storeName, setStoreName] = useState('');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!params?.id) return;

    const fetchData = async () => {
      try {
        const snap = await getDoc(doc(db, "tickets", params.id as string));
        if (snap.exists()) {
          const data = { id: snap.id, ...snap.data() as any };
          setTicket(data);
          if (data.location) {
            const storeSnap = await getDoc(doc(db, "stores", data.location));
            setStoreName(storeSnap.exists() ? storeSnap.data().name : data.location);
          }
        }
      } catch (error) {
        console.error("Gagal memuat label tiket:", error);
      } finally {
        setLoading(false);
        setTimeout(() => window.print(), 500);
      }
    };

    fetchData();
  }, [params?.id]);

  if (loading) return <div className="p-6 font-mono text-[10px] uppercase animate-pulse text-gray-500 text-center min-h-screen">Loading Label...</div>;
  if (!ticket) return <div className="p-6 font-mono font-bold text-red-500 text-center text-xs">TIKET TIDAK DITEMUKAN</div>;

  const tanggal = ticket.createdAt?.toDate
    ? ticket.createdAt.toDate().toLocaleDateString('id-ID', { day: '2-digit', month: 'short', year: 'numeric' })
    : new Date().toLocaleDateString('id-ID', { day: '2-digit', month: 'short', year: 'numeric' });

  return (
    <div className="min-h-screen bg-gray-100 flex flex-col items-center gap-4 py-8 print:py-0 print:bg-white font-mono text-black">
      <style>{`
        @media print {
          @page { size: 30mm 20mm; margin: 0; }
          html, body { width: 30mm; height: 20mm; }
        }
      `}</style>

      <button onClick={() => window.print()} className="fixed top-4 right-4 bg-black text-white px-4 py-2 rounded-md font-bold text-xs uppercase tracking-widest print:hidden shadow-lg flex items-center gap-2">
        <Printer size={14} /> Print Label
      </button>

      {/* Kanvas Label 30mm x 20mm (~113px x 76px @ 96dpi) — cukup kecil buat casing earbuds dkk */}
      <div className="bg-white border border-gray-300 shadow-xl print:shadow-none print:border-0 w-[113px] h-[76px] p-[1.5mm] flex flex-col justify-between overflow-hidden">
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
    </div>
  );
}
