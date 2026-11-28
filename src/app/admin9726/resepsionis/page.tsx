"use client";

import { useEffect, useState } from 'react';
import { onAuthStateChanged } from 'firebase/auth';
import { doc, getDoc } from 'firebase/firestore';
import { auth, db } from '@/lib/firebase';
import { activeTickets, listenWarm } from '@/lib/firestoreSaver';
import { getServiceAccess } from '@/lib/adminNav';
import ReceptionDesk, { type ReceptionTicket } from '@/components/service-admin/ReceptionDesk';
import SmartScanModal from '@/components/service-admin/SmartScanModal';
import ProcessTicketModal from '@/components/service-admin/ProcessTicketModal';
import TicketDrawer from '@/components/service-admin/TicketDrawer';
import { useRouter } from 'next/navigation';

interface ReceptionPageAgent {
  uid: string;
  email?: string;
  role?: string;
  storeId?: string;
  name?: string;
  fullName?: string;
  firstName?: string;
  [key: string]: unknown;
}

export default function ReceptionistStandalonePage() {
  const router = useRouter();
  const [agent, setAgent] = useState<ReceptionPageAgent | null>(null);
  const [loading, setLoading] = useState(true);
  const [tickets, setTickets] = useState<ReceptionTicket[]>([]);
  const [scanOpen, setScanOpen] = useState(false);
  const [detailTicket, setDetailTicket] = useState<ReceptionTicket | null>(null);
  const [processTicket, setProcessTicket] = useState<ReceptionTicket | null>(null);
  const [exitRequest, setExitRequest] = useState<{ ticket: ReceptionTicket; seq: number } | null>(null);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (user) => {
      if (!user) {
        setAgent(null);
        setLoading(false);
        return;
      }
      try {
        const snap = await getDoc(doc(db, 'users', user.uid));
        const data = snap.exists() ? snap.data() : {};
        setAgent({ uid: user.uid, ...data, email: user.email ?? undefined, name: data.fullName || data.firstName || user.displayName || undefined });
      } catch {
        setAgent(null);
      } finally {
        setLoading(false);
      }
    });
    return () => unsub();
  }, []);

  useEffect(() => {
    if (!agent) return;
    const unsub = listenWarm(
      'active-tickets',
      activeTickets(),
      (snap) => setTickets(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Record<string, unknown>) }) as ReceptionTicket)),
      () => {}
    );
    return () => unsub();
  }, [agent]);

  if (loading) {
    return (
      <div className="h-[calc(100dvh-56px)] flex items-center justify-center bg-[#F5F5F7]">
        <div className="w-8 h-8 border-4 border-gray-300 border-t-black rounded-full animate-spin" />
      </div>
    );
  }

  const access = getServiceAccess(agent);
  if (!agent || (!access.canAccessReception && !access.isAfterSales)) {
    return (
      <div className="h-[calc(100dvh-56px)] flex flex-col items-center justify-center bg-[#F5F5F7] gap-3 p-6 text-center">
        <p className="text-sm font-bold text-black">Akses halaman Resepsionis tidak tersedia untuk akun ini.</p>
        <button
          type="button"
          onClick={() => router.replace('/admin9726/service')}
          className="px-4 py-2 rounded-xl bg-black text-white text-xs font-bold"
        >
          Kembali ke Service Center
        </button>
      </div>
    );
  }

  return (
    <div className="min-h-[calc(100dvh-56px)] md:h-[calc(100dvh-56px)] flex flex-col md:overflow-hidden bg-[#F6F6F8]">
      <ReceptionDesk
        agent={agent}
        tickets={tickets}
        onOpenScanner={() => setScanOpen(true)}
        onOpenTicketDetail={(tk) => setDetailTicket(tk)}
        externalExitRequest={exitRequest}
      />

      <SmartScanModal
        isOpen={scanOpen}
        onClose={() => setScanOpen(false)}
        agent={agent}
        tickets={tickets}
        onOpenTicketProcess={(tk) => {
          if (access.isAfterSales && !access.useDedicatedReception) {
            setProcessTicket(tk as ReceptionTicket);
          } else {
            setExitRequest({ ticket: tk as ReceptionTicket, seq: Date.now() });
          }
        }}
        onVerifyExitInReception={(tk) => setExitRequest({ ticket: tk as ReceptionTicket, seq: Date.now() })}
      />

      <ProcessTicketModal
        ticket={processTicket}
        agent={agent}
        workspaceScope="frontdesk"
        readOnly={access.canAccessFrontliner}
        onClose={() => setProcessTicket(null)}
      />

      {detailTicket && (
        <TicketDrawer
          ticket={detailTicket}
          agent={agent}
          initialTab="info"
          readOnly={!access.isAfterSales}
          onClose={() => setDetailTicket(null)}
        />
      )}
    </div>
  );
}
