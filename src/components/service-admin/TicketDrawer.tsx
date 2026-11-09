"use client";

import { useEffect } from 'react';
import TicketWorkspace, { type TicketWorkspaceTab } from './TicketWorkspace';

// Panel tiket yang dibuka dari Kanban, Workspace teknisi, atau notifikasi.
export default function TicketDrawer({ ticket, agent, initialTab, readOnly, onClose, onOpenFullChat }: {
  ticket: any;
  agent: any;
  initialTab?: TicketWorkspaceTab;
  readOnly?: boolean;
  onClose: () => void;
  onOpenFullChat?: () => void;
}) {
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose]);

  return (
    <>
      <div className="fixed inset-0 z-[99] bg-black/40" onClick={onClose} aria-hidden="true" />
      <aside role="dialog" aria-modal="true" aria-label={`Tiket ${ticket.id}`} className="svc-mobile fixed top-0 right-0 h-dvh w-full sm:w-[480px] lg:w-[560px] z-[100] bg-white shadow-[-16px_0_50px_rgba(0,0,0,0.18)] border-l border-gray-200">
        <TicketWorkspace ticket={ticket} agent={agent} layout="drawer" initialTab={initialTab} readOnly={readOnly} onClose={onClose} onOpenFullChat={onOpenFullChat} />
      </aside>
    </>
  );
}
