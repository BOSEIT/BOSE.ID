"use client";

import { useEffect, useState } from 'react';
import { db } from '@/lib/firebase';
import { collection, query, where, getDocs, doc, getDoc } from 'firebase/firestore';
import { useParams } from 'next/navigation';
import { Printer } from 'lucide-react';
import { UNCLAIMED_DAYS } from '@/lib/unclaimedPolicy';

// Versi batch dari /label/service/[id] — buat Walk-In Ticket yang ngajuin banyak
// unit sekaligus. Satu print job, satu label per unit (page-break di antara tiap
// label) + 1 slip tracking (bose.id/service + PIN) di halaman terakhir — semuanya
// dalam SATU window.print(), biar staff cuma sekali klik "Print" di dialog browser
// buat nyetak semuanya, nggak perlu bolak-balik 2 popup/2 dialog print terpisah.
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
        setTimeout(() => window.print(), 500);
      }
    };

    fetchData();
  }, [params?.batchId]);

  if (loading) return <div className="p-6 font-mono text-[10px] uppercase animate-pulse text-gray-500 text-center min-h-screen">Loading Labels...</div>;
  if (tickets.length === 0) return <div className="p-6 font-mono font-bold text-red-500 text-center text-xs">TIKET TIDAK DITEMUKAN</div>;

  return (
    <div className="min-h-screen print:min-h-0 bg-gray-100 flex flex-col items-center gap-4 print:gap-0 py-8 print:py-0 print:bg-white font-mono text-black">
      <style>{`
        @media print {
          @page { size: 40mm 30mm; margin: 0; }
          html, body { width: 40mm; }
        }
      `}</style>

      <button onClick={() => window.print()} className="fixed top-4 right-4 bg-black text-white px-4 py-2 rounded-md font-bold text-xs uppercase tracking-widest print:hidden shadow-lg flex items-center gap-2">
        <Printer size={14} /> Print {tickets.length} Label + Slip
      </button>

      {tickets.map((ticket, i) => {
        const tanggal = ticket.createdAt?.toDate
          ? ticket.createdAt.toDate().toLocaleDateString('id-ID', { day: '2-digit', month: 'short', year: 'numeric' })
          : new Date().toLocaleDateString('id-ID', { day: '2-digit', month: 'short', year: 'numeric' });

        return (
          <div
            key={ticket.id}
            // Ukuran box dulu pakai px (151x113, perkiraan 96dpi dari 40x30mm) — beda
            // basis satuan dari @page yang mm, browser bisa beda dikit cara bulatinnya
            // pas nyetak, ngaco makin lama makin parah tiap halaman nambah. Samain ke
            // mm langsung biar match persis sama @page, ga ada potensi selisih pembulatan.
            className="bg-white border border-gray-300 shadow-xl print:shadow-none print:border-0 w-[40mm] h-[30mm] p-[2mm] flex flex-col overflow-hidden"
            style={{ breakAfter: 'page' }}
          >
            <div className="shrink-0">
              <p className="text-[7px] font-bold tracking-widest uppercase leading-none">{ticket.id}</p>
              <p className="text-[9px] font-black uppercase leading-tight mt-1 line-clamp-1">{ticket.userName || ticket.guestName || 'Pelanggan'}</p>
            </div>
            <p className="text-[7px] leading-snug line-clamp-4 flex-1 mt-1">{ticket.issueSummary || '-'}</p>
            <div className="shrink-0 flex justify-between items-end text-[6.5px] font-bold uppercase border-t border-black pt-0.5 leading-none">
              <span className="truncate max-w-[60%]">{storeName || ticket.location || '-'}</span>
              <span className="shrink-0">{tanggal}</span>
            </div>
          </div>
        );
      })}

      {/* Slip tracking — halaman terakhir di print job yang sama, dicetak pakai printer label thermal kecil (40x30mm)
          yang sama dengan label unit, dikasih ke customer buat tracking mandiri dan bukti syarat 90 hari. */}
      {(() => {
        const pin = tickets[0].trackingPin || '-';
        const isBreville = tickets[0].brand === 'Breville';
        const trackPath = isBreville ? 'bose.id/breville/service' : 'bose.id/service';
        return (
          <div className="bg-white border border-gray-300 shadow-xl print:shadow-none print:border-0 w-[40mm] h-[30mm] p-[1.8mm] flex flex-col justify-between items-center text-center overflow-hidden">
            <div>
              <p className="text-[6.5px] font-bold uppercase tracking-widest leading-none text-gray-700">Tanda Terima &amp; Tracking</p>
              <p className="text-[8px] font-black uppercase leading-tight mt-0.5">{trackPath}</p>
            </div>
            <div>
              <p className="text-[5px] uppercase tracking-widest text-gray-500 leading-none">PIN Tracking</p>
              <p className="text-[14px] font-black tracking-[2.5px] mt-0.5 leading-none">{pin}</p>
              {tickets.length > 1 && (
                <p className="text-[5px] text-gray-500 mt-0.5 leading-none">Berlaku untuk {tickets.length} unit</p>
              )}
            </div>
            <div className="border-t border-black pt-0.5 w-full">
              <p className="text-[5px] font-black uppercase leading-none text-black">Batas Ambil: {UNCLAIMED_DAYS} Hari</p>
              <p className="text-[4.5px] font-medium text-black leading-tight mt-0.5">Unit tdk diambil &gt;{UNCLAIMED_DAYS} hari stlh siap diambil diproses daur ulang tnpa ganti rugi.</p>
            </div>
          </div>
        );
      })()}
    </div>
  );
}
