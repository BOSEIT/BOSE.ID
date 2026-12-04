"use client";

import { useEffect, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { db } from '@/lib/firebase';
import { collection, doc, onSnapshot, query, where } from 'firebase/firestore';
import { listenWarm, spareparts as sparepartsRef } from '@/lib/firestoreSaver';
import { X } from 'lucide-react';
import { isTechnicianAgent } from '@/lib/serviceRoles';
import TicketProcessView from './TicketProcessView';

//eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyTicket = Record<string, any> & { id: string };
//eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyAgent = Record<string, any> | null;
//eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyStore = Record<string, any> & { id: string; name?: string; isServiceCenter?: boolean };
type SparepartOption = { id: string; name: string; partNumber?: string; productId?: string; stock?: number };

interface ProcessTicketModalProps {
  ticket: AnyTicket | null;
  agent: AnyAgent;
  workspaceScope?: 'tech' | 'frontdesk';
  readOnly?: boolean;
  onClose: () => void;
  onOpenInfo?: (ticket: AnyTicket) => void;
  onOpenChat?: (ticket: AnyTicket) => void;
}

const emptySubscribe = () => () => {};

function ProcessTicketBody({
  ticket,
  agent,
  workspaceScope,
  readOnly,
  onClose,
  onOpenInfo,
  onOpenChat,
}: Omit<ProcessTicketModalProps, 'ticket'> & { ticket: AnyTicket }) {
  const isTechnician = isTechnicianAgent(agent) || workspaceScope === 'tech';

  const [liveTicket, setLiveTicket] = useState<AnyTicket>(ticket);
  const [stores, setStores] = useState<AnyStore[]>([]);
  const [spareparts, setSpareparts] = useState<SparepartOption[]>([]);
  const [queueTickets, setQueueTickets] = useState<AnyTicket[]>([]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  useEffect(() => {
    const unsubTicket = onSnapshot(doc(db, 'tickets', ticket.id), (snap) => {
      if (snap.exists()) setLiveTicket({ id: snap.id, ...snap.data() });
    }, () => {});
    const unsubStores = onSnapshot(collection(db, 'stores'), (snap) => {
      setStores(snap.docs.map(d => ({ id: d.id, ...d.data() })));
    }, () => {});
    const unsubParts = listenWarm('spareparts', sparepartsRef(), (snap) => {
      setSpareparts(snap.docs.map(d => ({ id: d.id, name: String(d.data().name || ''), ...d.data() })));
    }, () => {});
    return () => {
      unsubTicket();
      unsubStores();
      unsubParts();
    };
  }, [ticket.id]);

  useEffect(() => {
    if (!isTechnician) return;
    return onSnapshot(
      query(collection(db, 'tickets'), where('status', 'in', ['In Queue', 'On Check', 'In Repair'])),
      (snap) => setQueueTickets(snap.docs.map(d => ({ id: d.id, ...d.data() }))),
      () => {}
    );
  }, [isTechnician]);

  const storeName = liveTicket.location
    ? (stores.find(s => s.id === liveTicket.location)?.name || liveTicket.location)
    : '';

  return createPortal(
    <div
      className="svc-mobile svc-side fixed inset-0 z-[120] bg-black/50 backdrop-blur-xs flex items-end md:items-stretch justify-center md:justify-end md:p-3"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={`Proses tiket ${liveTicket.id}`}
    >
      <div
        className="bg-[#F8FAFC] w-full max-w-lg rounded-3xl max-md:rounded-b-none max-h-[90dvh] md:max-h-none flex flex-col overflow-hidden shadow-2xl border border-gray-200"
        onClick={(e) => e.stopPropagation()}
      >
        <header className="bg-white px-5 py-4 border-b border-gray-100 flex items-start justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 flex-wrap mb-1">
              <span className="text-[11px] font-mono font-bold text-gray-400">#{liveTicket.id}</span>
              <span className="bg-gray-900 text-white text-[11px] px-2.5 py-0.5 rounded-full font-bold">{liveTicket.status}</span>
              {liveTicket.isWarranty && <span className="bg-amber-50 text-amber-800 border border-amber-200 text-[11px] px-2 py-0.5 rounded-full font-bold">Garansi</span>}
              {!liveTicket.isWarranty && liveTicket.isPriority && <span className="bg-rose-50 text-rose-700 border border-rose-200 text-[11px] px-2 py-0.5 rounded-full font-bold">Prioritas</span>}
            </div>
            <h2 className="text-sm font-extrabold text-gray-900 truncate">{liveTicket.productName || 'Unit Service'}</h2>
            <p className="text-[11px] text-gray-500 font-medium truncate">
              {liveTicket.userName || 'Pelanggan'}{storeName ? ` · ${storeName}` : ''}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup popup proses"
            className="p-2 rounded-xl text-gray-400 hover:text-black hover:bg-gray-100 transition shrink-0"
          >
            <X size={18} />
          </button>
        </header>

        <div className="flex-1 overflow-y-auto p-4 max-md:pb-[calc(1rem+env(safe-area-inset-bottom))] custom-scrollbar">
          <TicketProcessView
            ticket={liveTicket}
            agent={agent}
            stores={stores}
            spareparts={spareparts}
            queueTickets={queueTickets}
            workspaceScope={workspaceScope}
            readOnly={readOnly}
            onOpenInfo={onOpenInfo ? () => { onClose(); onOpenInfo(liveTicket); } : undefined}
            onOpenChat={onOpenChat ? () => { onClose(); onOpenChat(liveTicket); } : undefined}
          />
        </div>
      </div>
    </div>,
    document.body
  );
}

/**
 * Panel samping kanan (desktop) / sheet bawah (HP) khusus untuk memproses perubahan status tiket,
 * terpisah sepenuhnya dari side drawer (`TicketDrawer`) agar tidak bercampur dengan Info, Print, maupun Chat.
 */
export default function ProcessTicketModal({
  ticket,
  agent,
  workspaceScope,
  readOnly = false,
  onClose,
  onOpenInfo,
  onOpenChat,
}: ProcessTicketModalProps) {
  const isClient = useSyncExternalStore(emptySubscribe, () => true, () => false);
  if (!ticket || !isClient || typeof document === 'undefined') return null;

  return (
    <ProcessTicketBody
      key={ticket.id}
      ticket={ticket}
      agent={agent}
      workspaceScope={workspaceScope}
      readOnly={readOnly}
      onClose={onClose}
      onOpenInfo={onOpenInfo}
      onOpenChat={onOpenChat}
    />
  );
}
