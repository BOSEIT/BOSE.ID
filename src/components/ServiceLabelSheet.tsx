import { PRINT_SHEET_ATTR } from '@/lib/qzPrint';

// Satu label unit 40x30mm.
export default function ServiceLabelSheet({ ticket, storeName, breakAfter }: { ticket: any; storeName: string; breakAfter?: boolean }) {
  const tanggal = ticket.createdAt?.toDate
    ? ticket.createdAt.toDate().toLocaleDateString('id-ID', { day: '2-digit', month: 'short', year: 'numeric' })
    : new Date().toLocaleDateString('id-ID', { day: '2-digit', month: 'short', year: 'numeric' });

  return (
    <div
      {...{ [PRINT_SHEET_ATTR]: '' }}
      // Ukuran box dulu pakai px (151x113, perkiraan 96dpi dari 40x30mm) — beda
      // basis satuan dari @page yang mm, browser bisa beda dikit cara bulatinnya
      // pas nyetak, ngaco makin lama makin parah tiap halaman nambah. Samain ke
      // mm langsung biar match persis sama @page, ga ada potensi selisih pembulatan.
      className="bg-white border border-gray-300 shadow-xl print:shadow-none print:border-0 w-[40mm] h-[30mm] p-[2mm] flex flex-col overflow-hidden font-mono text-black"
      style={breakAfter ? { breakAfter: 'page' } : undefined}
    >
      <div className="shrink-0">
        <div className="flex justify-between items-baseline gap-1.5">
          <p className="text-[7px] font-bold tracking-wider uppercase leading-none truncate min-w-0">{ticket.id}</p>
          <p className="text-[9px] font-black leading-none shrink-0">PIN {ticket.trackingPin || '-'}</p>
        </div>
        <p className="text-[9px] font-black uppercase leading-tight mt-1 line-clamp-1">{ticket.userName || ticket.guestName || 'Pelanggan'}</p>
      </div>
      <p className="text-[7px] leading-snug line-clamp-4 flex-1 mt-1">{ticket.issueSummary || '-'}</p>
      <div className="shrink-0 flex justify-between items-end text-[6.5px] font-bold uppercase border-t border-black pt-0.5 leading-none">
        <span className="truncate max-w-[60%]">{storeName || ticket.location || '-'}</span>
        <span className="shrink-0">{tanggal}</span>
      </div>
    </div>
  );
}
