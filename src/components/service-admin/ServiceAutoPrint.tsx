"use client";

import { useEffect, useRef, useState } from 'react';
import { collection, getDocs, query, where } from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { getSavedPrinter, PRINT_SHEET_ATTR, printSheets, type PrintKind } from '@/lib/qzPrint';
import ServiceHandoverDocument from '@/components/ServiceHandoverDocument';
import ServiceLabelSheet from '@/components/ServiceLabelSheet';

export type AutoPrintStatus = 'sending' | 'sent' | 'failed';

// Cetak otomatis begitu tiket Walk-In dibuat, cuma ke printer yang sudah diatur di komputer
// ini. Label dan surat digambar di sini (di luar layar), jadi nggak perlu buka tab.
export default function ServiceAutoPrint({ batchId, storeName, onStatus }: {
  batchId: string;
  storeName: string;
  onStatus: (kind: PrintKind, status: AutoPrintStatus) => void;
}) {
  const [tickets, setTickets] = useState<any[]>([]);
  const started = useRef(false);
  const labelRoot = useRef<HTMLDivElement>(null);
  const a4Root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const kinds = (['label', 'a4'] as PrintKind[]).filter(getSavedPrinter);
    if (started.current || kinds.length === 0) return;
    started.current = true;
    kinds.forEach(kind => onStatus(kind, 'sending'));
    getDocs(query(collection(db, 'tickets'), where('batchId', '==', batchId)))
      .then(snap => setTickets(snap.docs.map(d => ({ id: d.id, ...d.data() as any })).sort((a, b) => a.id.localeCompare(b.id))))
      .catch(error => {
        console.error('Gagal memuat tiket untuk cetak otomatis:', error);
        kinds.forEach(kind => onStatus(kind, 'failed'));
      });
  }, [batchId, onStatus]);

  useEffect(() => {
    if (tickets.length === 0) return;
    // Jeda singkat biar logo surat selesai dimuat sebelum digambar.
    const timer = setTimeout(async () => {
      for (const kind of ['label', 'a4'] as PrintKind[]) {
        const printer = getSavedPrinter(kind);
        if (!printer) continue;
        try {
          const root = kind === 'label' ? labelRoot.current : a4Root.current;
          await printSheets(kind, printer, Array.from(root?.querySelectorAll<HTMLElement>(`[${PRINT_SHEET_ATTR}]`) ?? []));
          onStatus(kind, 'sent');
        } catch (error) {
          console.error(`Cetak otomatis ${kind} gagal:`, error);
          onStatus(kind, 'failed');
        }
      }
    }, 700);
    return () => clearTimeout(timer);
    // onStatus sengaja nggak jadi pemicu: cetak cuma sekali begitu tiket termuat.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tickets]);

  if (tickets.length === 0) return null;

  return (
    <div aria-hidden className="fixed -left-[9999px] top-0">
      <div ref={labelRoot}>
        {tickets.map(ticket => <ServiceLabelSheet key={ticket.id} ticket={ticket} storeName={storeName} />)}
      </div>
      <div ref={a4Root}><ServiceHandoverDocument tickets={tickets} storeName={storeName} /></div>
    </div>
  );
}
