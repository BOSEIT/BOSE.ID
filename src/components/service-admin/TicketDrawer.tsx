"use client";

import { useEffect } from 'react';
import TicketWorkspace, { type TicketWorkspaceTab, type TicketWorkspaceEdit } from './TicketWorkspace';

// Panel samping tiket untuk Info, Cetak Dokumen, Chat, dan Logs (terpisah dari modal Proses tengah).
export default function TicketDrawer({ ticket, agent, initialTab, initialEdit, readOnly, onClose, onOpenFullChat, onOpenProcess }: {
  ticket: any;
  agent: any;
  initialTab?: TicketWorkspaceTab;
  initialEdit?: TicketWorkspaceEdit;
  readOnly?: boolean;
  onClose: () => void;
  onOpenFullChat?: () => void;
  onOpenProcess?: () => void;
}) {
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose]);

  return (
    <>
      <div className="svc-side-backdrop fixed inset-0 z-[99] bg-black/40" onClick={onClose} aria-hidden="true" />
      <aside role="dialog" aria-modal="true" aria-label={`Tiket ${ticket.id}`} className="svc-mobile fixed top-0 right-0 h-dvh w-full sm:w-[540px] lg:w-[640px] z-[100] bg-white shadow-[-16px_0_50px_rgba(0,0,0,0.18)] border-l border-gray-200">
        <TicketWorkspace
          ticket={ticket}
          agent={agent}
          layout="drawer"
          initialTab={initialTab}
          initialEdit={initialEdit}
          readOnly={readOnly}
          onClose={onClose}
          onOpenFullChat={onOpenFullChat}
          onOpenProcess={onOpenProcess}
        />
      </aside>
    </>
  );
}
