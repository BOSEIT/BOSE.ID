"use client";

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { collection, onSnapshot, query, where } from 'firebase/firestore';
import { activeTickets } from '@/lib/firestoreSaver';
import {
  Ban, Bell, CheckCircle2, Clock, Copy, DollarSign, Inbox, Layers, MessageSquare, Package, Play, Plus, ShieldAlert, Sparkles, Truck, Wrench,
} from 'lucide-react';
import toast from 'react-hot-toast';
import { db } from '@/lib/firebase';
import {
  getAdminHandoff, handoffTimestampMs, isAdminCompletedReadyTicket, isCostPendingTicket, isUnreadHandoffFor,
} from '@/lib/ticketHandoff';
import { getTicketAgeDays } from '@/lib/slaCheck';
import { isTicketPendingPart } from '@/lib/serviceSummaryMetrics';
import {
  formatCompactAge, getShortStatusLabel, isCustomerChatWaiting, isDeskTicketSlaRed, playDeskNotificationChime, ticketTimestampMs,
} from '@/lib/serviceDeskHelpers';
import { createSnapshotToastGate, type SnapshotAlertItem } from '@/lib/serviceNotificationGuard';
import ServiceDeskShell, { DeskQueueStepper, type DeskFolderGroup } from './ServiceDeskShell';
import TicketWorkspace from './TicketWorkspace';
import BatchArrivalModal from './BatchArrivalModal';
import { Dropdown, MenuItem, Chevron } from './ui';

//eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyRecord = Record<string, any>;
type DeskTicket = AnyRecord & { id: string };
type DeskStore = AnyRecord & { id: string; name?: string; isServiceCenter?: boolean };

interface EnterpriseServiceDeskProps {
  agent: AnyRecord | null;
  activeBrandFilter: string;
  setActiveTab: (tab: string) => void;
  setSelectedChatTicketId: (id: string) => void;
  readOnly?: boolean;
  onSwitchMode?: (mode: 'kanban' | 'list' | 'desk') => void;
  onOpenWalkIn?: () => void;
  onOpenDuplicate?: () => void;
  duplicateCount?: number;
}

type FolderId =
  | 'ACTION'
  | 'UNREAD'
  | 'CHAT'
  | 'PRICING'
  | 'COMPLETED_READY'
  | 'VOID'
  | 'READY_OUT'
  | 'LOGISTICS'
  | 'WAITING_CUST'
  | 'WAITING_PART'
  | 'WITH_TECH'
  | 'INBOUND'
  | 'AGING_30'
  | 'ALL';

type SortOrder = 'priority' | 'oldest' | 'newest';

export default function EnterpriseServiceDesk({
  agent,
  activeBrandFilter,
  setActiveTab,
  setSelectedChatTicketId,
  readOnly = false,
  onSwitchMode,
  onOpenWalkIn,
  onOpenDuplicate,
  duplicateCount = 0,
}: EnterpriseServiceDeskProps) {
  const [tickets, setTickets] = useState<DeskTicket[]>([]);
  const [stores, setStores] = useState<DeskStore[]>([]);
  const [activeFolder, setActiveFolder] = useState<FolderId>('ACTION');
  const [storeScope, setStoreScope] = useState<string>('ALL');
  const [sortOrder, setSortOrder] = useState<SortOrder>('priority');
  const [searchQuery, setSearchQuery] = useState('');
  const [limit, setLimit] = useState(60);
  const [playMode, setPlayMode] = useState(false);
  const [selectedTicketId, setSelectedTicketId] = useState<string | null>(null);
  const [lastSelectedIdx, setLastSelectedIdx] = useState(0);
  const [batchArrivalOpen, setBatchArrivalOpen] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const adminHandoffIdsRef = useRef<Set<string>>(new Set());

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
    const q = activeTickets();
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
            if (isUnreadHandoffFor(t, 'ADMIN') && !adminHandoffIdsRef.current.has(t.id) && toastGate.isFreshTimestamp(t.lastHandoffAt)) {
              alerts.push({
                id: `desk:${t.id}`,
                message: `Update ${String(t.lastHandoffNote || t.status || '')}: ${String(t.productName || t.userName || t.id)}`,
                icon: '🔔',
                duration: 5000,
              });
            }
          });
          toastGate.emitBatch(alerts, toast, playDeskNotificationChime);
        }

        adminHandoffIdsRef.current = new Set(
          list.filter(t => isUnreadHandoffFor(t, 'ADMIN')).map(t => t.id)
        );
      },
      err => console.warn('Service Desk tickets sync error:', err.message)
    );
    return () => {
      unsubStores();
      unsubTickets();
    };
  }, [agent]);

  const getStoreName = (code?: string) => (code ? stores.find(s => s.id === code)?.name || code : 'Pusat');
  const agentStoreId = agent?.storeId;

  const scopedTickets = useMemo(() => {
    return tickets.filter(t => {
      if (activeBrandFilter !== 'All' && t.brand !== activeBrandFilter) return false;
      if (storeScope === 'MY_STORE' && agentStoreId) {
        if (t.location !== agentStoreId && t.originStore !== agentStoreId) return false;
      } else if (storeScope !== 'ALL' && storeScope !== 'MY_STORE') {
        if (t.location !== storeScope && t.originStore !== storeScope) return false;
      }
      return true;
    });
  }, [tickets, activeBrandFilter, storeScope, agentStoreId]);

  const inTransitCount = useMemo(
    () => scopedTickets.filter(t => t.status === 'In Transit to Center').length,
    [scopedTickets]
  );

  const matchFolder = (t: DeskTicket, folder: FolderId): boolean => {
    if (folder === 'ALL') return true;
    if (folder === 'UNREAD') return isUnreadHandoffFor(t, 'ADMIN');
    if (folder === 'CHAT') return isCustomerChatWaiting(t);
    if (folder === 'PRICING') {
      return (
        isCostPendingTicket(t) ||
        t.status === 'Waiting Pricing' ||
        t.status === 'Waiting Cancel' ||
        t.costStatus === 'Offer Rejected' ||
        t.costStatus === 'Rejected'
      );
    }
    if (folder === 'COMPLETED_READY') return isAdminCompletedReadyTicket(t);
    if (folder === 'VOID') return t.status === 'Void' || (t.status === 'Completed' && !!t.voidCheck);
    if (folder === 'READY_OUT') return ['Ready to Pickup', 'Ready to Ship', 'Cancelled - Pending Payment'].includes(t.status);
    if (folder === 'LOGISTICS') {
      return ['In Transit to Center', 'Shipped to Store', 'Arrived at Store', 'Shipped to Customer'].includes(t.status);
    }
    if (folder === 'WAITING_CUST') return t.status === 'Waiting Approval';
    if (folder === 'WAITING_PART') return isTicketPendingPart(t);
    if (folder === 'WITH_TECH') {
      return (
        ['In Queue', 'On Check', 'Waiting Sparepart', 'Approved - Ready to Repair', 'In Repair', 'Cancel Perbaikan'].includes(t.status) &&
        !isCostPendingTicket(t)
      );
    }
    if (folder === 'INBOUND') return ['Consultation', 'Awaiting Device'].includes(t.status);
    if (folder === 'AGING_30') return getTicketAgeDays(t) >= 30;
    if (folder === 'ACTION') {
      const h = getAdminHandoff(t);
      return (
        isUnreadHandoffFor(t, 'ADMIN') ||
        isCustomerChatWaiting(t) ||
        h.actionNeeded ||
        h.owner === 'ADMIN' ||
        h.owner === 'BRANCH' ||
        matchFolder(t, 'PRICING') ||
        matchFolder(t, 'COMPLETED_READY') ||
        matchFolder(t, 'VOID') ||
        matchFolder(t, 'READY_OUT') ||
        matchFolder(t, 'LOGISTICS')
      );
    }
    return true;
  };

  const folderCounts = useMemo(() => {
    const keys: FolderId[] = [
      'ACTION', 'UNREAD', 'CHAT', 'PRICING', 'COMPLETED_READY', 'VOID', 'READY_OUT', 'LOGISTICS',
      'WAITING_CUST', 'WAITING_PART', 'WITH_TECH', 'INBOUND', 'AGING_30', 'ALL',
    ];
    const counts = {} as Record<FolderId, number>;
    keys.forEach(k => { counts[k] = 0; });
    for (const t of scopedTickets) {
      for (const k of keys) {
        if (matchFolder(t, k)) counts[k] += 1;
      }
    }
    return counts;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scopedTickets, nowMs]);

  const folderGroups: DeskFolderGroup[] = [
    {
      title: 'Aksi After Sales',
      items: [
        { id: 'ACTION', label: 'Perlu Aksi Saya', count: folderCounts.ACTION, icon: Inbox },
        { id: 'UNREAD', label: 'Update Baru', count: folderCounts.UNREAD, icon: Bell, dotTone: 'amber' },
        { id: 'CHAT', label: 'Chat Menunggu', count: folderCounts.CHAT, icon: MessageSquare, dotTone: 'rose' },
        { id: 'PRICING', label: 'Harga & Nego', count: folderCounts.PRICING, icon: DollarSign },
        { id: 'COMPLETED_READY', label: 'Selesai · Set Ready', count: folderCounts.COMPLETED_READY, icon: CheckCircle2, dotTone: 'emerald' },
        { id: 'VOID', label: 'Void', count: folderCounts.VOID, icon: Ban },
        { id: 'READY_OUT', label: 'Siap Ambil / Kirim', count: folderCounts.READY_OUT, icon: Package },
        { id: 'LOGISTICS', label: 'Cabang & Kurir', count: folderCounts.LOGISTICS, icon: Truck, dotTone: 'sky' },
      ],
    },
    {
      title: 'Pemantauan',
      items: [
        { id: 'WAITING_CUST', label: 'Tunggu ACC Cust', count: folderCounts.WAITING_CUST, icon: Clock },
        { id: 'WAITING_PART', label: 'Tunggu Sparepart', count: folderCounts.WAITING_PART, icon: Package, dotTone: 'amber' },
        { id: 'WITH_TECH', label: 'Di Meja Teknisi', count: folderCounts.WITH_TECH, icon: Wrench },
        { id: 'INBOUND', label: 'Konsultasi & Inbound', count: folderCounts.INBOUND, icon: Layers },
        { id: 'AGING_30', label: 'Aging ≥ 30 Hari', count: folderCounts.AGING_30, icon: ShieldAlert, dotTone: 'amber' },
      ],
    },
    {
      title: 'Semua',
      items: [
        { id: 'ALL', label: 'Semua Tiket Aktif', count: folderCounts.ALL, icon: Layers },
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
        String(t.phone || '').toLowerCase().includes(q) ||
        String(t.productName || '').toLowerCase().includes(q) ||
        String(t.serialNumber || '').toLowerCase().includes(q) ||
        String(t.snReference?.sn || '').toLowerCase().includes(q) ||
        String(t.trackingPin || '').toLowerCase().includes(q)
      );
    });

    return [...pool].sort((a, b) => {
      if (sortOrder === 'oldest') {
        return (ticketTimestampMs(a.createdAt) || ticketTimestampMs(a.updatedAt)) -
          (ticketTimestampMs(b.createdAt) || ticketTimestampMs(b.updatedAt));
      }
      if (sortOrder === 'newest') {
        return (ticketTimestampMs(b.updatedAt) || ticketTimestampMs(b.createdAt)) -
          (ticketTimestampMs(a.updatedAt) || ticketTimestampMs(a.createdAt));
      }
      const unreadDiff = (isUnreadHandoffFor(b, 'ADMIN') ? 1 : 0) - (isUnreadHandoffFor(a, 'ADMIN') ? 1 : 0);
      if (unreadDiff !== 0) return unreadDiff;
      if (isUnreadHandoffFor(a, 'ADMIN') && isUnreadHandoffFor(b, 'ADMIN')) {
        const hd = handoffTimestampMs(b.lastHandoffAt) - handoffTimestampMs(a.lastHandoffAt);
        if (hd !== 0) return hd;
      }
      const chatDiff = (isCustomerChatWaiting(b) ? 1 : 0) - (isCustomerChatWaiting(a) ? 1 : 0);
      if (chatDiff !== 0) return chatDiff;
      const prioScore = (t: DeskTicket) => (t.isWarranty ? 2 : 0) + (t.isPriority ? 1 : 0);
      const prioDiff = prioScore(b) - prioScore(a);
      if (prioDiff !== 0) return prioDiff;
      return (ticketTimestampMs(a.createdAt) || ticketTimestampMs(a.updatedAt)) -
        (ticketTimestampMs(b.createdAt) || ticketTimestampMs(b.updatedAt));
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scopedTickets, activeFolder, searchQuery, sortOrder, nowMs]);

  const ticketsById = useMemo(() => {
    const map = new Map<string, DeskTicket>();
    for (const t of tickets) map.set(t.id, t);
    return map;
  }, [tickets]);

  const activeTicket = useMemo(() => {
    if (!selectedTicketId) return null;
    const foundInQueue = queueItems.find(t => t.id === selectedTicketId);
    if (foundInQueue) return foundInQueue;
    if (playMode) {
      if (queueItems.length === 0) return null;
      return queueItems[Math.min(lastSelectedIdx, queueItems.length - 1)] || queueItems[0];
    }
    return ticketsById.get(selectedTicketId) || null;
  }, [selectedTicketId, queueItems, playMode, lastSelectedIdx, ticketsById]);

  const handleSelectFolder = (id: string) => {
    setActiveFolder(id as FolderId);
    setLimit(60);
    setSelectedTicketId(null);
    setLastSelectedIdx(0);
  };

  const handleSelectItem = (item: DeskTicket | null) => {
    if (!item) {
      setSelectedTicketId(null);
      return;
    }
    const idx = queueItems.findIndex(x => x.id === item.id);
    if (idx >= 0) setLastSelectedIdx(idx);
    setSelectedTicketId(item.id);
  };

  const togglePlayMode = () => {
    setPlayMode(prev => {
      const next = !prev;
      if (next && !selectedTicketId && queueItems.length > 0) {
        setSelectedTicketId(queueItems[0].id);
        setLastSelectedIdx(0);
      }
      return next;
    });
  };

  const folderStripExtra = (
    <div className="flex items-center gap-1.5">
      <select
        aria-label="Filter Cabang"
        value={storeScope}
        onChange={(e) => { setStoreScope(e.target.value); setSelectedTicketId(null); }}
        className="h-7 px-2.5 bg-white border border-gray-200 rounded-lg text-xs font-semibold text-gray-800 focus:outline-none focus:border-gray-900"
      >
        <option value="ALL">Semua Cabang</option>
        {agent?.storeId && <option value="MY_STORE">Cabang Saya</option>}
        {stores.map(s => (
          <option key={s.id} value={s.id}>{s.name || s.id}</option>
        ))}
      </select>
      {inTransitCount > 0 && !readOnly && (
        <button
          type="button"
          onClick={() => setBatchArrivalOpen(true)}
          className="h-7 px-2.5 rounded-lg bg-sky-50 border border-sky-200 hover:bg-sky-100 text-sky-900 text-xs font-bold flex items-center gap-1.5 transition"
        >
          <Package size={12} />
          <span>Paket Cabang</span>
          <span className="font-mono text-[10px] bg-sky-600 text-white px-1.5 rounded-full leading-tight">{inTransitCount}</span>
        </button>
      )}
    </div>
  );

  const listToolbarExtra = (
    <div className="flex items-center gap-1.5 shrink-0">
      <select
        aria-label="Urutkan antrean"
        value={sortOrder}
        onChange={(e) => setSortOrder(e.target.value as SortOrder)}
        className="h-7 px-2 bg-slate-50 border border-gray-200 rounded-lg text-[11px] font-semibold text-gray-700 focus:outline-none focus:border-gray-900"
      >
        <option value="priority">Prioritas</option>
        <option value="oldest">Terlama</option>
        <option value="newest">Terbaru</option>
      </select>
      <button
        type="button"
        onClick={togglePlayMode}
        aria-pressed={playMode}
        title="Auto-Lanjut: otomatis buka tiket berikutnya di antrean setelah tiket selesai diproses"
        className={`h-7 px-2 rounded-lg text-[11px] font-bold flex items-center gap-1 border transition ${
          playMode
            ? 'bg-gray-900 text-white border-gray-900'
            : 'bg-white text-gray-600 border-gray-200 hover:border-gray-400'
        }`}
      >
        <Play size={10} className={playMode ? 'fill-white' : ''} />
        <span>Auto</span>
      </button>
    </div>
  );

  const renderRow = (ticket: DeskTicket) => {
    const unreadHandoff = isUnreadHandoffFor(ticket, 'ADMIN');
    const chatWaiting = isCustomerChatWaiting(ticket);
    const slaRed = isDeskTicketSlaRed(ticket);
    const totalCost = Number(ticket.totalCost ?? ticket.repairCost ?? 0);
    const isInternal = ticket.ticketType === 'INTERNAL_STOCK_REPAIR';
    const customerName = isInternal
      ? String(ticket.snReference?.sn || ticket.serialNumber || 'Stok Internal')
      : String(ticket.userName || 'Walk-In');

    const rightTag = ticket.voidCheck || ticket.status === 'Void'
      ? { text: 'VOID', cls: 'text-slate-900 font-bold' }
      : ticket.partDiscontinued
      ? { text: 'DISCONT', cls: 'text-rose-600 font-bold' }
      : ticket.noFaultFound && totalCost === 0
      ? { text: 'UNIT AMAN', cls: 'text-teal-700 font-bold' }
      : ticket.isExchange
      ? { text: 'Tukar Baru', cls: 'text-amber-700 font-semibold' }
      : totalCost > 0
      ? { text: ticket.noFaultFound ? `Aman · Rp ${totalCost.toLocaleString('id-ID')}` : `Rp ${totalCost.toLocaleString('id-ID')}`, cls: 'text-gray-800 font-semibold font-mono' }
      : ticket.isWarranty
      ? { text: 'Garansi', cls: 'text-amber-700 font-semibold' }
      : null;

    return (
      <div className={`px-3.5 py-2.5 ${unreadHandoff ? 'bg-amber-50/35' : ''}`}>
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 min-w-0">
            {(unreadHandoff || chatWaiting) && (
              <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${chatWaiting ? 'bg-rose-500' : 'bg-amber-500'}`} />
            )}
            <span className="text-[11px] font-mono text-gray-400 shrink-0">#{ticket.id.slice(0, 10)}</span>
            <span className="text-[11px] font-semibold text-gray-600 truncate">
              · {getShortStatusLabel(ticket)}
            </span>
          </div>
          <span className={`text-[11px] font-mono tabular-nums shrink-0 ${slaRed ? 'text-rose-600 font-bold' : 'text-gray-400'}`}>
            {formatCompactAge(ticket.createdAt, nowMs)}
          </span>
        </div>

        <p className="text-[13px] font-semibold text-gray-900 truncate mt-0.5">
          {String(ticket.productName || 'Perangkat Servis')}
        </p>

        <div className="flex items-center justify-between gap-2 mt-0.5 text-[11px] text-gray-500">
          <span className="truncate">
            {customerName} · {getStoreName(String(ticket.location || ticket.originStore || ''))}
          </span>
          {rightTag && <span className={`shrink-0 text-[11px] ${rightTag.cls}`}>{rightTag.text}</span>}
        </div>

        {(unreadHandoff && ticket.lastHandoffNote) ? (
          <p className="text-[11px] font-medium text-amber-800 truncate mt-1">
            Baru: {String(ticket.lastHandoffNote)}
          </p>
        ) : chatWaiting && ticket.lastMessage ? (
          <p className="text-[11px] font-medium text-rose-600 truncate mt-1">
            Chat: {String(ticket.lastMessage)}
          </p>
        ) : null}
      </div>
    );
  };

  const topBar = (
    <>
      <div className="flex items-center gap-2.5 min-w-0">
        <h1 className="text-sm font-extrabold text-gray-900 truncate">Ticket Manager</h1>
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700 border border-indigo-200 text-[11px] font-bold">
          <Sparkles size={11} /> Flow Baru
        </span>
      </div>

      <div className="flex items-center gap-2 flex-wrap">
        <Dropdown
          label="Aksi"
          panelClassName="w-[240px]"
          triggerClassName="relative flex items-center gap-1.5 h-8 px-3 rounded-xl border border-gray-200 bg-white text-xs font-semibold text-gray-700 hover:bg-gray-50 transition"
          trigger={(open) => (
            <>
              <span>Aksi</span>
              <Chevron open={open} />
              {(inTransitCount > 0 || duplicateCount > 0) && (
                <span className="absolute -top-0.5 -right-0.5 w-2 h-2 rounded-full bg-rose-500 ring-2 ring-white" />
              )}
            </>
          )}
        >
          {(close) => (
            <>
              {!readOnly && (
                <MenuItem
                  icon={Package}
                  label="Paket cabang"
                  hint="Terima unit kiriman cabang"
                  badge={inTransitCount}
                  onClick={() => { setBatchArrivalOpen(true); close(); }}
                />
              )}
              {onOpenDuplicate && (
                <MenuItem
                  icon={Copy}
                  label="Cek tiket dobel"
                  hint="Tiket aktif pelanggan sama"
                  badge={duplicateCount}
                  onClick={() => { onOpenDuplicate(); close(); }}
                />
              )}
            </>
          )}
        </Dropdown>
        {onSwitchMode && (
          <div className="flex bg-gray-100 p-0.5 rounded-xl border border-gray-200/70" role="group" aria-label="Mode tampilan">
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
              List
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
        {onOpenWalkIn && !readOnly && (
          <button
            type="button"
            onClick={onOpenWalkIn}
            className="h-8 px-3 rounded-xl bg-black hover:bg-gray-800 text-white text-xs font-bold flex items-center gap-1 transition active:scale-95"
          >
            <Plus size={14} /> Walk-In
          </button>
        )}
      </div>
    </>
  );

  return (
    <div className="h-full min-h-0 flex flex-col">
      <ServiceDeskShell
        topBar={topBar}
        folderStripExtra={folderStripExtra}
        folderGroups={folderGroups}
        activeFolderId={activeFolder}
        onSelectFolder={handleSelectFolder}
        searchQuery={searchQuery}
        onSearchChange={(q) => { setSearchQuery(q); setLimit(60); }}
        listToolbarExtra={listToolbarExtra}
        searchNotice={
          searchQuery.trim() ? (
            <p className="text-[11px] font-medium text-gray-500">
              Menampilkan semua hasil pencarian dari tiket aktif.
            </p>
          ) : undefined
        }
        items={queueItems}
        totalCount={queueItems.length}
        limit={limit}
        onLoadMore={() => setLimit(l => l + 60)}
        selectedItem={activeTicket}
        onSelectItem={handleSelectItem}
        renderRow={(item) => renderRow(item)}
        emptyListText="Antrean kosong untuk filter ini."
        emptyDetailTitle="Pilih tiket untuk diproses"
        emptyDetailHint="Proses status, diagnosa, dokumen cetak, dan riwayat chat pelanggan tampil langsung di layar ini tanpa pop-up buka-tutup."
        renderDetail={(ticket, nav) => (
          <TicketWorkspace
            key={ticket.id}
            ticket={ticket}
            agent={agent}
            layout="page"
            variant="desk"
            readOnly={readOnly}
            onBack={() => handleSelectItem(null)}
            onOpenFullChat={() => {
              setSelectedChatTicketId(ticket.id);
              setActiveTab('admin_chat');
            }}
            headerExtra={<DeskQueueStepper nav={nav} />}
          />
        )}
      />

      <BatchArrivalModal
        isOpen={batchArrivalOpen}
        onClose={() => setBatchArrivalOpen(false)}
        tickets={tickets}
        stores={stores}
        agent={agent}
      />
    </div>
  );
}
