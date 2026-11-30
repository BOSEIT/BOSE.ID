"use client";

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { addDoc, collection, doc, getDoc, onSnapshot, query, runTransaction, serverTimestamp, where } from 'firebase/firestore';
import { Ban, Bell, Calendar, CheckCircle2, Clock, Inbox, Layers, Plus, Sparkles, Wrench, X } from 'lucide-react';
import toast from 'react-hot-toast';
import { auth, db } from '@/lib/firebase';
import {
  clearHandoffUnreadFor, formatHandoffAgo, getTechHandoff, handoffTimestampMs, isTechReadyForRepair, isTechWaitingAdminTicket, isUnreadHandoffFor,
} from '@/lib/ticketHandoff';
import {
  formatCompactAge, getShortStatusLabel, isDeskTicketSlaRed, playDeskNotificationChime, ticketTimestampMs,
} from '@/lib/serviceDeskHelpers';
import { createSnapshotToastGate, type SnapshotAlertItem } from '@/lib/serviceNotificationGuard';
import { showClickableSnapshotToast } from './snapshotAlertToast';
import ServiceDeskShell, { DeskQueueStepper, type DeskFolderGroup } from './ServiceDeskShell';
import TicketWorkspace from './TicketWorkspace';
import { formatDateFilterLabel, PRE_PHYSICAL_STATUSES, toLocalDateKey, type DateFilterSelection } from './TicketByDateModal';
import { canOverrideTechOwnership } from '@/lib/serviceRoles';
import { executeTechQuickFinish } from '@/lib/techQuickFinish';

//eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyRecord = Record<string, any>;
type DeskTicket = AnyRecord & { id: string };
type DeskStore = AnyRecord & { id: string; name?: string };

interface TechWorkbenchProps {
  agent: AnyRecord | null;
  activeBrandFilter: string;
  onSwitchMode?: (mode: 'kanban' | 'list' | 'desk') => void;
  dateFilter?: DateFilterSelection | null;
  onOpenByDate?: () => void;
  onClearDateFilter?: () => void;
}

type TechFolderId = 'MINE' | 'UNREAD' | 'READY_REPAIR' | 'IN_QUEUE' | 'WAITING' | 'VOID' | 'ALL';

export default function TechWorkbench({
  agent,
  activeBrandFilter,
  onSwitchMode,
  dateFilter = null,
  onOpenByDate,
  onClearDateFilter,
}: TechWorkbenchProps) {
  const [tickets, setTickets] = useState<DeskTicket[]>([]);
  const [stores, setStores] = useState<DeskStore[]>([]);
  const [activeFolder, setActiveFolder] = useState<TechFolderId>('MINE');
  const [searchQuery, setSearchQuery] = useState('');
  const [limit, setLimit] = useState(60);
  const [selectedTicketId, setSelectedTicketId] = useState<string | null>(null);
  const [claimingFifo, setClaimingFifo] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const techHandoffIdsRef = useRef<Set<string>>(new Set());

  const myIdentity = String(agent?.email || agent?.uid || '');

  useEffect(() => {
    const timer = setInterval(() => setNowMs(Date.now()), 60000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!agent) return;
    const toastGate = createSnapshotToastGate();
    const unsubStores = onSnapshot(
      collection(db, 'stores'),
      snap => setStores(snap.docs.map(d => ({ id: d.id, ...d.data() }))),
      err => console.warn('Stores sync error:', err.message)
    );

    const q = query(
      collection(db, 'tickets'),
      where('status', 'not-in', ['Consultation', 'Awaiting Device', 'In Transit to Center', 'Closed', 'Cancelled'])
    );
    const unsubTickets = onSnapshot(
      q,
      snapshot => {
        const list: DeskTicket[] = snapshot.docs.map(d => ({ id: d.id, ...d.data() }));
        setTickets(list);

        if (toastGate.canEmitForSnapshot(snapshot.metadata.fromCache)) {
          const alerts: SnapshotAlertItem[] = [];
          snapshot.docChanges().forEach(change => {
            if (change.type !== 'modified') return;
            const t: DeskTicket = { id: change.doc.id, ...change.doc.data() };
            if (isUnreadHandoffFor(t, 'TECH') && !techHandoffIdsRef.current.has(t.id) && toastGate.isFreshTimestamp(t.lastHandoffAt)) {
              alerts.push({
                id: `tech:${t.id}`,
                message: `Update ${String(t.lastHandoffNote || t.status || '')}: ${String(t.productName || t.id)}`,
                icon: '🔔',
                duration: 5000,
                onClick: () => setSelectedTicketId(t.id),
              });
            }
          });
          toastGate.emitBatch(alerts, showClickableSnapshotToast, playDeskNotificationChime);
        }

        techHandoffIdsRef.current = new Set(
          list.filter(t => isUnreadHandoffFor(t, 'TECH')).map(t => t.id)
        );
      },
      err => console.warn('Tech workbench sync error:', err.message)
    );

    return () => {
      unsubStores();
      unsubTickets();
    };
  }, [agent]);

  const getStoreName = (code?: string) => (code ? stores.find(s => s.id === code)?.name || code : 'Pusat');

  const scopedTickets = useMemo(() => {
    return tickets.filter(t => {
      if (['Consultation', 'Awaiting Device', 'In Transit to Center', 'Closed', 'Cancelled'].includes(String(t.status || ''))) {
        return false;
      }
      if (activeBrandFilter !== 'All' && t.brand !== activeBrandFilter) return false;
      if (dateFilter) {
        if (!dateFilter.includePreService && PRE_PHYSICAL_STATUSES.has(String(t.status || ''))) return false;
        const dayKey = toLocalDateKey(ticketTimestampMs(t.createdAt || t.updatedAt));
        if (!dayKey) return false;
        if (dateFilter.key.length === 7 ? !dayKey.startsWith(`${dateFilter.key}-`) : dayKey !== dateFilter.key) return false;
      }
      return true;
    });
  }, [tickets, activeBrandFilter, dateFilter]);

  const isReservedForOther = (t: DeskTicket) =>
    Boolean(t.requestTakeBy && t.requestTakeBy !== myIdentity && ['Pending', 'Approved'].includes(String(t.requestTakeStatus || '')));

  const oldestQueueTicketId = useMemo(() => {
    return [...tickets]
      .filter(t => t.status === 'In Queue' && !t.agentEmail && !isReservedForOther(t))
      .sort((a, b) => ticketTimestampMs(a.createdAt) - ticketTimestampMs(b.createdAt))[0]?.id;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tickets, myIdentity]);

  const isTechSupervisor = canOverrideTechOwnership(agent);

  const canTakeNow = (t: DeskTicket): boolean => {
    if (t.status !== 'In Queue' || t.agentEmail) return false;
    if (isTechSupervisor) return true;
    if (t.requestTakeBy === myIdentity && t.requestTakeStatus === 'Approved') return true;
    if (isReservedForOther(t)) return false;
    return t.id === oldestQueueTicketId || Boolean(t.isPriority);
  };

  const myQueueOrCheckCount = useMemo(
    () => tickets.filter(t => t.agentEmail === myIdentity && ['In Queue', 'On Check'].includes(String(t.status || ''))).length,
    [tickets, myIdentity]
  );

  const nextFifoCandidate = useMemo(() => {
    const candidates = scopedTickets.filter(canTakeNow);
    if (candidates.length === 0) return null;
    return [...candidates].sort((a, b) => {
      const aApproved = a.requestTakeBy === myIdentity && a.requestTakeStatus === 'Approved' ? 1 : 0;
      const bApproved = b.requestTakeBy === myIdentity && b.requestTakeStatus === 'Approved' ? 1 : 0;
      if (aApproved !== bApproved) return bApproved - aApproved;
      const aPrio = (a.isWarranty ? 2 : 0) + (a.isPriority ? 1 : 0);
      const bPrio = (b.isWarranty ? 2 : 0) + (b.isPriority ? 1 : 0);
      if (aPrio !== bPrio) return bPrio - aPrio;
      return ticketTimestampMs(a.createdAt) - ticketTimestampMs(b.createdAt);
    })[0];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scopedTickets, myIdentity, oldestQueueTicketId]);

  const handlePullNextFifo = async () => {
    if (!agent || claimingFifo) return;
    if (!isTechSupervisor && myQueueOrCheckCount >= 2) {
      toast.error('Maksimal 2 tiket di Antrean / Sedang Dicek sekaligus.');
      return;
    }
    if (!nextFifoCandidate) {
      toast.error('Tidak ada unit antrean siap ambil saat ini.');
      return;
    }

    setClaimingFifo(true);
    const ticketId = nextFifoCandidate.id;
    const agentName = String(agent.name || agent.email?.split('@')[0] || myIdentity || 'Teknisi');
    const ticketRef = doc(db, 'tickets', ticketId);
    const autoMessage = '⚙️ Teknisi mengambil tiket ini dan langsung mulai melakukan pengecekan menyeluruh pada perangkat Anda.';
    const toastId = toast.loading('Mengambil unit terlama...');

    try {
      await runTransaction(db, async (tx) => {
        const snap = await tx.get(ticketRef);
        if (!snap.exists()) throw new Error('NOT_FOUND');
        const data = snap.data();
        if (data.agentEmail && data.agentEmail !== myIdentity) throw new Error('ALREADY_TAKEN');
        if (!isTechSupervisor && data.requestTakeBy && data.requestTakeBy !== myIdentity && ['Pending', 'Approved'].includes(data.requestTakeStatus)) {
          throw new Error('RESERVED');
        }
        tx.update(ticketRef, {
          agentEmail: myIdentity,
          agentName,
          requestTakeBy: null,
          requestTakeName: null,
          requestTakeStatus: null,
          status: 'On Check',
          firstQueuedAt: data.firstQueuedAt || data.techQueuedAt || data.deviceArrivedAt || data.inQueueAt || serverTimestamp(),
          techQueuedAt: data.techQueuedAt || serverTimestamp(),
          assignedAt: serverTimestamp(),
          ...clearHandoffUnreadFor('TECH'),
          unreadCustomer: true,
          lastMessage: autoMessage,
          updatedAt: serverTimestamp(),
        });
      });

      await addDoc(collection(db, `tickets/${ticketId}/logs`), {
        text: `Teknisi ${agentName} mengambil alih tiket ini dan langsung memulai pengecekan.`,
        createdAt: serverTimestamp(),
      });
      await addDoc(collection(db, `tickets/${ticketId}/messages`), {
        text: autoMessage,
        senderId: 'system',
        senderName: 'System',
        isSystem: true,
        createdAt: serverTimestamp(),
      });

      setActiveFolder('MINE');
      setSelectedTicketId(ticketId);
      toast.success('Unit diambil & pengecekan dimulai!', { id: toastId });

      (async () => {
        try {
          const tSnap = await getDoc(ticketRef);
          if (tSnap.exists() && tSnap.data().userEmail) {
            const ticketData = tSnap.data();
            await fetch('/api/send-service-email', {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${await auth.currentUser?.getIdToken() ?? ''}`,
              },
              body: JSON.stringify({
                email: ticketData.userEmail,
                ticketId,
                status: 'On Check',
                brand: ticketData.brand,
                customerName: ticketData.userName,
                productName: ticketData.productName,
                message: autoMessage,
              }),
            });
          }
        } catch (emailErr) {
          console.warn('Email notifikasi On Check gagal:', emailErr);
        }
      })();
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : '';
      if (msg === 'ALREADY_TAKEN') toast.error('Unit baru saja diambil teknisi lain.', { id: toastId });
      else if (msg === 'RESERVED') toast.error('Unit sedang dipesan teknisi lain.', { id: toastId });
      else toast.error('Gagal mengambil unit dari antrean.', { id: toastId });
    } finally {
      setClaimingFifo(false);
    }
  };

  const isVoidTicket = (t: DeskTicket): boolean =>
    t.status === 'Void' || (Boolean(t.voidCheck) && ['Completed', 'Ready to Pickup', 'Ready to Ship'].includes(String(t.status || '')));

  const matchFolder = (t: DeskTicket, folder: TechFolderId): boolean => {
    const isMine = t.agentEmail === myIdentity;
    if (folder === 'ALL') return true;
    if (folder === 'VOID') return isVoidTicket(t);
    if (folder === 'UNREAD') return isUnreadHandoffFor(t, 'TECH');
    if (folder === 'READY_REPAIR') return isTechReadyForRepair(t);
    if (folder === 'IN_QUEUE') return t.status === 'In Queue';
    if (folder === 'WAITING') {
      return (
        !isVoidTicket(t) &&
        (isTechWaitingAdminTicket(t) ||
          ['Waiting Sparepart', 'Completed', 'Ready to Pickup', 'Ready to Ship'].includes(String(t.status || '')))
      );
    }
    if (folder === 'MINE') {
      return (
        isMine &&
        !isTechWaitingAdminTicket(t) &&
        (['In Queue', 'On Check', 'Approved - Ready to Repair', 'In Repair', 'Cancel Perbaikan'].includes(String(t.status || '')) ||
          (t.status === 'Waiting Sparepart' && isTechReadyForRepair(t)))
      );
    }
    return true;
  };

  const folderCounts = useMemo(() => {
    const keys: TechFolderId[] = ['MINE', 'UNREAD', 'READY_REPAIR', 'IN_QUEUE', 'WAITING', 'VOID', 'ALL'];
    const counts = {} as Record<TechFolderId, number>;
    keys.forEach(k => { counts[k] = 0; });
    for (const t of scopedTickets) {
      for (const k of keys) {
        if (matchFolder(t, k)) counts[k] += 1;
      }
    }
    return counts;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scopedTickets, myIdentity]);

  const folderGroups: DeskFolderGroup[] = [
    {
      title: 'Meja Kerja',
      items: [
        { id: 'MINE', label: 'Unit Saya', count: folderCounts.MINE, icon: Wrench },
        { id: 'UNREAD', label: 'Update After Sales', count: folderCounts.UNREAD, icon: Bell, dotTone: 'amber' },
        { id: 'READY_REPAIR', label: 'Siap Repair (ACC)', count: folderCounts.READY_REPAIR, icon: CheckCircle2, dotTone: 'emerald' },
      ],
    },
    {
      title: 'Antrean Lab',
      items: [
        { id: 'IN_QUEUE', label: 'Antrean Masuk (FIFO)', count: folderCounts.IN_QUEUE, icon: Inbox },
        { id: 'WAITING', label: 'Tunggu Admin / Part', count: folderCounts.WAITING, icon: Clock },
        { id: 'VOID', label: 'Void', count: folderCounts.VOID, icon: Ban },
      ],
    },
    {
      title: 'Semua',
      items: [
        { id: 'ALL', label: 'Semua Unit Aktif', count: folderCounts.ALL, icon: Layers },
      ],
    },
  ];

  const queueItems = useMemo(() => {
    const q = searchQuery.toLowerCase().trim();
    const qNoDash = q.replace(/-/g, '');
    const isSearching = q.length > 0;

    const pool = scopedTickets.filter(t => {
      if (!isSearching && !matchFolder(t, activeFolder)) return false;
      if (!isSearching) return true;
      const inv = String(t.invoiceNumber || '').toLowerCase();
      return (
        (qNoDash && t.id.replace(/-/g, '').toLowerCase().includes(qNoDash)) ||
        t.id.toLowerCase().includes(q) ||
        (inv && (inv.includes(q) || (qNoDash && inv.replace(/-/g, '').includes(qNoDash)))) ||
        String(t.userName || '').toLowerCase().includes(q) ||
        String(t.productName || '').toLowerCase().includes(q) ||
        String(t.serialNumber || '').toLowerCase().includes(q) ||
        String(t.snReference?.sn || '').toLowerCase().includes(q)
      );
    });

    return [...pool].sort((a, b) => {
      if (activeFolder === 'IN_QUEUE' && !isSearching) {
        const aPrio = (a.isWarranty ? 2 : 0) + (a.isPriority ? 1 : 0);
        const bPrio = (b.isWarranty ? 2 : 0) + (b.isPriority ? 1 : 0);
        if (aPrio !== bPrio) return bPrio - aPrio;
        return ticketTimestampMs(a.createdAt) - ticketTimestampMs(b.createdAt);
      }
      const unreadDiff = (isUnreadHandoffFor(b, 'TECH') ? 1 : 0) - (isUnreadHandoffFor(a, 'TECH') ? 1 : 0);
      if (unreadDiff !== 0) return unreadDiff;
      if (isUnreadHandoffFor(a, 'TECH') && isUnreadHandoffFor(b, 'TECH')) {
        const hd = handoffTimestampMs(b.lastHandoffAt) - handoffTimestampMs(a.lastHandoffAt);
        if (hd !== 0) return hd;
      }
      const prioScore = (t: DeskTicket) => (t.isWarranty ? 2 : 0) + (t.isPriority ? 1 : 0);
      const prioDiff = prioScore(b) - prioScore(a);
      if (prioDiff !== 0) return prioDiff;
      return ticketTimestampMs(a.techQueuedAt || a.createdAt) - ticketTimestampMs(b.techQueuedAt || b.createdAt);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scopedTickets, activeFolder, searchQuery, myIdentity]);

  const ticketsById = useMemo(() => {
    const map = new Map<string, DeskTicket>();
    for (const t of tickets) map.set(t.id, t);
    return map;
  }, [tickets]);

  const activeTicket = useMemo(() => {
    if (!selectedTicketId) return null;
    return ticketsById.get(selectedTicketId) || null;
  }, [selectedTicketId, ticketsById]);

  const folderStripExtra = (
    <div className="flex items-center gap-2">
      {!isTechSupervisor && (
        <span className="text-[11px] text-gray-500 font-medium hidden sm:inline">
          Slot cek: <b className={myQueueOrCheckCount >= 2 ? 'text-amber-600 font-mono' : 'text-gray-800 font-mono'}>{myQueueOrCheckCount}/2</b>
        </span>
      )}
      <button
        type="button"
        onClick={handlePullNextFifo}
        disabled={claimingFifo || (!isTechSupervisor && myQueueOrCheckCount >= 2) || !nextFifoCandidate}
        className="h-7 px-3 rounded-lg bg-black hover:bg-gray-800 text-white text-xs font-bold flex items-center gap-1.5 transition disabled:opacity-45 disabled:cursor-not-allowed"
      >
        <Plus size={13} />
        <span>{claimingFifo ? 'Mengambil...' : 'Ambil Unit (FIFO)'}</span>
        {nextFifoCandidate && (isTechSupervisor || myQueueOrCheckCount < 2) && (
          <span className="text-[10px] font-mono bg-white/15 px-1.5 rounded">#{nextFifoCandidate.id.slice(0, 4)}</span>
        )}
      </button>
    </div>
  );

  const renderRow = (ticket: DeskTicket) => {
    const unreadHandoff = isUnreadHandoffFor(ticket, 'TECH');
    const handoff = getTechHandoff(ticket, myIdentity);
    const slaRed = isDeskTicketSlaRed(ticket);
    const isMine = ticket.agentEmail === myIdentity;
    const picText = !ticket.agentEmail
      ? 'Belum diambil'
      : isMine
      ? 'Unit Saya'
      : `PIC: ${String(ticket.agentName || ticket.agentEmail?.split('@')[0] || '-')}`;

    const isInQueueUnassigned = ticket.status === 'In Queue' && !ticket.agentEmail;
    const isReqApproved = isInQueueUnassigned && ticket.requestTakeBy === myIdentity && ticket.requestTakeStatus === 'Approved';
    const isReqMinePending = isInQueueUnassigned && ticket.requestTakeBy === myIdentity && ticket.requestTakeStatus === 'Pending';
    const isReqOther = isInQueueUnassigned && isReservedForOther(ticket);
    const isFifoNow = isInQueueUnassigned && canTakeNow(ticket);

    const rightTag = ticket.voidCheck || ticket.status === 'Void'
      ? { text: 'VOID', cls: 'text-slate-900 font-bold' }
      : ticket.partDiscontinued
      ? { text: 'DISCONT', cls: 'text-rose-600 font-bold' }
      : ticket.noFaultFound
      ? { text: 'UNIT AMAN', cls: 'text-teal-700 font-bold' }
      : isReqApproved
      ? { text: 'ACC Ambil', cls: 'text-emerald-700 font-bold' }
      : isReqMinePending
      ? { text: 'Tunggu ACC Admin', cls: 'text-cyan-700 font-bold' }
      : isReqOther
      ? { text: `Request: ${String(ticket.requestTakeName || 'Teknisi').split(' ')[0]}`, cls: 'text-orange-600 font-bold' }
      : isFifoNow
      ? { text: 'Siap Ambil', cls: 'text-emerald-700 font-bold' }
      : isTechReadyForRepair(ticket)
      ? { text: 'Siap Repair', cls: 'text-emerald-700 font-semibold' }
      : ticket.isWarranty
      ? { text: 'Garansi', cls: 'text-amber-700 font-semibold' }
      : null;

    return (
      <div className={`px-3.5 py-2.5 ${unreadHandoff ? 'bg-amber-50/35' : ''}`}>
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 min-w-0">
            {unreadHandoff && <span className="w-1.5 h-1.5 rounded-full bg-amber-500 shrink-0" />}
            <span className="text-[11px] font-mono text-gray-400 shrink-0">#{ticket.id.slice(0, 10)}</span>
            <span className="text-[11px] font-semibold text-gray-600 truncate">
              · {getShortStatusLabel(ticket)}
            </span>
          </div>
          <span className={`text-[11px] font-mono tabular-nums shrink-0 ${slaRed ? 'text-rose-600 font-bold' : 'text-gray-400'}`}>
            {formatCompactAge(ticket.techQueuedAt || ticket.createdAt, nowMs)}
          </span>
        </div>

        <p className="text-[13px] font-semibold text-gray-900 truncate mt-0.5">
          {String(ticket.productName || 'Perangkat Servis')}
        </p>

        <div className="flex items-center justify-between gap-2 mt-0.5 text-[11px] text-gray-500">
          <span className="truncate">
            {String(ticket.userName || 'Pelanggan')} · {getStoreName(String(ticket.location || ''))} · {picText}
          </span>
          <div className="flex items-center gap-1.5 shrink-0">
            {(ticket.agentEmail === myIdentity || isTechSupervisor) && ['On Check', 'Approved - Ready to Repair', 'In Repair'].includes(String(ticket.status || '')) && (
              <button
                type="button"
                title="Quick Finish 1-Tap → Completed"
                onClick={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  void executeTechQuickFinish({
                    ticket,
                    agent,
                    preset: ticket.isWarranty || ticket.isWarrantyClaim ? 'WARRANTY' : 'NORMAL',
                  });
                }}
                className="px-1.5 py-0.5 rounded bg-emerald-600 hover:bg-emerald-700 text-white text-[10px] font-bold inline-flex items-center gap-0.5 transition active:scale-95"
              >
                <CheckCircle2 size={10} /> Beres
              </button>
            )}
            {rightTag && <span className={`text-[11px] ${rightTag.cls}`}>{rightTag.text}</span>}
          </div>
        </div>

        {unreadHandoff && ticket.lastHandoffNote ? (
          <p className="text-[11px] font-medium text-amber-800 truncate mt-1">
            Baru ({formatHandoffAgo(ticket.lastHandoffAt)}): {String(ticket.lastHandoffNote)}
          </p>
        ) : (
          <p className="text-[11px] text-gray-400 truncate mt-0.5">
            {ticket.techNotes ? String(ticket.techNotes) : String(ticket.issueSummary || handoff.badgeLabel)}
          </p>
        )}
      </div>
    );
  };

  const topBar = (
    <>
      <div className="flex items-center gap-2.5 min-w-0">
        <Wrench size={16} className="text-blue-600 shrink-0" />
        <h1 className="text-sm font-extrabold text-gray-900 truncate">Area Kerja Teknisi</h1>
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700 border border-indigo-200 text-[11px] font-bold">
          <Sparkles size={11} /> Flow Baru
        </span>
      </div>

      <div className="flex items-center gap-2 flex-wrap">
        {onOpenByDate && (
          <button
            type="button"
            onClick={onOpenByDate}
            className={`h-8 px-2.5 rounded-xl border text-xs font-bold inline-flex items-center gap-1.5 transition ${
              dateFilter
                ? 'border-black bg-black text-white shadow-2xs'
                : 'border-gray-200 bg-white text-gray-700 hover:border-black'
            }`}
            title="Filter unit aktif berdasarkan tanggal / bulan"
          >
            <Calendar size={13} className={dateFilter ? 'text-white/80' : 'text-gray-500'} />
            <span>{dateFilter ? formatDateFilterLabel(dateFilter.key) : 'By Date'}</span>
          </button>
        )}
        {onSwitchMode && (
          <div className="flex bg-gray-100 p-0.5 rounded-xl border border-gray-200/70" role="group" aria-label="Mode tampilan teknisi">
            <button
              type="button"
              onClick={() => onSwitchMode('kanban')}
              className="h-7 px-2.5 rounded-lg text-xs font-semibold text-gray-600 hover:text-black transition"
            >
              Papan
            </button>
            <button
              type="button"
              onClick={() => onSwitchMode('list')}
              className="h-7 px-2.5 rounded-lg text-xs font-semibold text-gray-600 hover:text-black transition"
            >
              Tabel
            </button>
            <button
              type="button"
              aria-pressed="true"
              className="h-7 px-2.5 rounded-lg text-xs font-bold bg-white text-black shadow-2xs flex items-center gap-1"
            >
              <Sparkles size={11} className="text-indigo-600" />
              <span>Flow Baru</span>
            </button>
          </div>
        )}
      </div>
    </>
  );

  return (
    <ServiceDeskShell
      topBar={topBar}
      folderStripExtra={folderStripExtra}
      folderGroups={folderGroups}
      activeFolderId={activeFolder}
      onSelectFolder={(id) => {
        setActiveFolder(id as TechFolderId);
        setLimit(60);
        setSelectedTicketId(null);
      }}
      searchQuery={searchQuery}
      onSearchChange={(q) => { setSearchQuery(q); setLimit(60); }}
      searchNotice={
        (searchQuery.trim() || dateFilter) ? (
          <div className="space-y-1">
            {dateFilter && (
              <div className="flex items-center justify-between gap-2 px-2 py-1 rounded-md bg-black text-white text-[11px] font-medium">
                <span className="truncate">Tanggal: {formatDateFilterLabel(dateFilter.key)}</span>
                {onClearDateFilter && (
                  <button
                    type="button"
                    onClick={onClearDateFilter}
                    aria-label="Hapus filter tanggal"
                    className="text-white/75 hover:text-white shrink-0"
                  >
                    <X size={12} />
                  </button>
                )}
              </div>
            )}
            {searchQuery.trim() && (
              <p className="text-[11px] font-medium text-gray-500">
                Hasil pencarian dari seluruh antrean lab aktif.
              </p>
            )}
          </div>
        ) : undefined
      }
      items={queueItems}
      totalCount={queueItems.length}
      limit={limit}
      onLoadMore={() => setLimit(l => l + 60)}
      selectedItem={activeTicket}
      onSelectItem={(item) => setSelectedTicketId(item?.id || null)}
      renderRow={renderRow}
      emptyListText="Tidak ada unit di kategori ini."
      emptyDetailTitle="Pilih unit di antrean atau klik Ambil Unit (FIFO)"
      emptyDetailHint="Pilih unit di Antrean Masuk untuk langsung Ambil & Cek (FIFO/Prioritas) atau ajukan Request Ambil Duluan (harus ACC Admin)."
      renderDetail={(ticket, nav) => (
        <TicketWorkspace
          key={ticket.id}
          ticket={ticket}
          agent={agent}
          layout="page"
          variant="desk"
          workspaceScope="tech"
          onBack={() => setSelectedTicketId(null)}
          headerExtra={<DeskQueueStepper nav={nav} />}
        />
      )}
    />
  );
}
