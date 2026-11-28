"use client";

import { QRCodeSVG } from 'qrcode.react';
import { PRINT_SHEET_ATTR } from '@/lib/qzPrint';

interface LabelTicket {
  id: string;
  trackingPin?: string;
  userName?: string;
  guestName?: string;
  issueSummary?: string;
  location?: string;
  createdAt?: { toDate?: () => Date } | string | number | null;
}

// Satu label unit 40x30mm lengkap dengan QR ID tiket untuk scan kamera HP / barcode scanner.
export default function ServiceLabelSheet({ ticket, storeName, breakAfter }: { ticket: LabelTicket; storeName: string; breakAfter?: boolean }) {
  const created = ticket.createdAt && typeof ticket.createdAt === 'object' && typeof ticket.createdAt.toDate === 'function'
    ? ticket.createdAt.toDate()
    : new Date();
  const tanggal = created.toLocaleDateString('id-ID', { day: '2-digit', month: 'short', year: 'numeric' });

  return (
    <div
      {...{ [PRINT_SHEET_ATTR]: '' }}
      // Ukuran box memakai mm langsung biar match persis sama @page 40x30mm.
      className="bg-white border border-gray-300 shadow-xl print:shadow-none print:border-0 w-[40mm] h-[30mm] p-[2mm] flex flex-col overflow-hidden font-mono text-black"
      style={breakAfter ? { breakAfter: 'page' } : undefined}
    >
      <div className="shrink-0">
        <div className="flex justify-between items-baseline gap-1">
          <p className="text-[7px] font-bold tracking-wider uppercase leading-none truncate min-w-0">{ticket.id}</p>
          <p className="text-[8.5px] font-black leading-none shrink-0">PIN {ticket.trackingPin || '-'}</p>
        </div>
        <p className="text-[8.5px] font-black uppercase leading-tight mt-0.5 line-clamp-1">{ticket.userName || ticket.guestName || 'Pelanggan'}</p>
      </div>
      <div className="flex-1 flex items-center gap-[1.5mm] min-h-0 mt-0.5">
        <p className="text-[6.5px] leading-snug line-clamp-4 flex-1 min-w-0">{ticket.issueSummary || '-'}</p>
        <div className="shrink-0 bg-white p-[0.4mm] border border-black/15">
          <QRCodeSVG value={String(ticket.id || '')} size={34} level="M" />
        </div>
      </div>
      <div className="shrink-0 flex justify-between items-end text-[6.5px] font-bold uppercase border-t border-black pt-0.5 leading-none">
        <span className="truncate max-w-[60%]">{storeName || ticket.location || '-'}</span>
        <span className="shrink-0">{tanggal}</span>
      </div>
    </div>
  );
}
