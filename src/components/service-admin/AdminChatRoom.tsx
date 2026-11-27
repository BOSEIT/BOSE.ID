"use client";

import EnterSearchInput from '@/components/admin/EnterSearchInput';
import React, { useState, useEffect } from 'react';
import { db } from '@/lib/firebase';
import { collection, query, onSnapshot, where } from 'firebase/firestore';
import { activeTickets } from '@/lib/firestoreSaver';
import { Search, MessageCircle, RotateCcw, Kanban } from 'lucide-react';
import { MARK_COLORS } from '@/lib/ticketMarks';
import { compareWaitingHumanPriority, getHumanReplyBadge, isBotRepliedUnread, isTicketWaitingHumanReply } from '@/lib/ticketReplyPriority';
import TicketWorkspace from './TicketWorkspace';

interface AdminChatRoomProps {
  agent: any;
  activeBrandFilter: string;
  selectedChatTicketId: string | null;
  setActiveTab: (tab: string) => void;
  setSelectedChatTicketId?: (id: string | null) => void;
}

export default function AdminChatRoom({ agent, activeBrandFilter, selectedChatTicketId, setSelectedChatTicketId }: AdminChatRoomProps) {
  const [tickets, setTickets] = useState<any[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedTicket, setSelectedTicket] = useState<any>(null);
  const [statusFilter, setStatusFilter] = useState('All');
  const [replyQueueFilter, setReplyQueueFilter] = useState<'ALL' | 'WAJIB' | 'PUSHED'>('ALL');
  const [approvalKanbanMode, setApprovalKanbanMode] = useState(false); // [+] Togle sidebar: pisahin tiket "Menunggu Approval" vs "Sudah Approval" biaya jadi 2 kolom kanban
  const [stores, setStores] = useState<any[]>([]);
  const [marks, setMarks] = useState<any[]>([]);

  const handleSelectTicket = (ticket: any) => setSelectedTicket(ticket);

  useEffect(() => {
    if (!agent) return;
    const unsubStores = onSnapshot(collection(db, 'stores'), snap => setStores(snap.docs.map(d => ({ id: d.id, ...d.data() }))), (err) => console.warn("Stores sync error:", err.message));
    const unsubMarks = onSnapshot(collection(db, 'ticket_marks'), snap => setMarks(snap.docs.map(d => ({ id: d.id, ...d.data() }))), (err) => console.warn("Marks sync error:", err.message));
    return () => { unsubStores(); unsubMarks(); };
  }, [agent]);

  // [+] EFISIENSI: default view cuma listen tiket aktif (bukan seluruh histori Cancelled/Closed).
  // Kalau admin pilih filter status spesifik (termasuk arsip), query di-scope ke status itu saja.
  useEffect(() => {
    if (!agent) return; // [+] GUARD AUTHENTICATION

    const qTickets = statusFilter === 'All'
      ? activeTickets()
      : query(collection(db, "tickets"), where("status", "==", statusFilter));

    const unsubTickets = onSnapshot(qTickets, (snapshot) => {
      let data = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() as any }));
      data.sort((a, b) => (b.updatedAt?.toMillis() || 0) - (a.updatedAt?.toMillis() || 0));
      setTickets(data);
    }, (err) => console.warn("Tickets sync error:", err.message));

    return () => unsubTickets();
  }, [agent, statusFilter]);

  // BUG SERIUS yang udah kefix: selectedChatTicketId (dari "Chat →" di Dispatcher/
  // Workspace) sebelumnya nggak pernah di-clear setelah dipakai. Karena efek ini
  // depend ke `tickets` (yang berubah TERUS-MENERUS — status apapun, flag apapun,
  // di ticket manapun), efek ini re-run tiap kali, dan tiap kali nemu
  // selectedChatTicketId basi (dari kunjungan chat yang lama) masih beda dari tiket
  // yang lagi dibuka manual sekarang → DIPAKSA balik ke tiket lama itu. Ini yang
  // bikin "lagi di user A, eh malah pindah/ngirim ke user B" pas lagi apes waktunya
  // pas sama update ticket apapun. Fix: begitu dipakai sekali, langsung di-clear.
  useEffect(() => {
    if (!selectedChatTicketId) return;
    const ticketToSelect = tickets.find(t => t.id === selectedChatTicketId);
    if (ticketToSelect) {
      handleSelectTicket(ticketToSelect);
      setSelectedChatTicketId?.(null);
    }
  }, [selectedChatTicketId, tickets]);

  const waitingHumanCount = tickets.filter(t => (activeBrandFilter === 'All' || t.brand === activeBrandFilter) && isTicketWaitingHumanReply(t)).length;
  const pushedCustomerCount = tickets.filter(t => (activeBrandFilter === 'All' || t.brand === activeBrandFilter) && t.humanRequested && isTicketWaitingHumanReply(t)).length;

  const filteredTickets = tickets.filter(t => {
    // Status sudah di-scope di query Firestore-nya (lihat useEffect di atas), tinggal filter brand & search di sini.
    if (activeBrandFilter !== 'All' && t.brand !== activeBrandFilter) return false;
    if (replyQueueFilter === 'WAJIB' && !isTicketWaitingHumanReply(t)) return false;
    if (replyQueueFilter === 'PUSHED' && !(t.humanRequested && isTicketWaitingHumanReply(t))) return false;
    if (searchQuery) {
      const q = searchQuery.toLowerCase().trim();
      const qNoDash = q.replace(/-/g, '');
      const inv = (t.invoiceNumber || '').toLowerCase();
      return (
        (qNoDash && t.id.replace(/-/g, '').toLowerCase().includes(qNoDash)) ||
        (inv && (inv.includes(q) || (qNoDash && inv.replace(/-/g, '').includes(qNoDash)))) ||
        (t.linkedOrderId && t.linkedOrderId.toLowerCase().includes(q)) ||
        (t.orderId && t.orderId.toLowerCase().includes(q)) ||
        (t.snReference?.orderId && t.snReference.orderId.toLowerCase().includes(q)) ||
        (t.userName && t.userName.toLowerCase().includes(q)) ||
        (t.userEmail && t.userEmail.toLowerCase().includes(q)) ||
        (t.productName && t.productName.toLowerCase().includes(q)) ||
        (t.trackingPin && t.trackingPin.toLowerCase().includes(q)) ||
        (t.serialNumber && t.serialNumber.toLowerCase().includes(q)) ||
        (t.snReference?.sn && t.snReference.sn.toLowerCase().includes(q))
      );
    }
    return true;
  }).sort((a, b) => (replyQueueFilter !== 'ALL' ? compareWaitingHumanPriority(a, b) : 0));

  // [+] Kolom kanban approval biaya — dipetakan langsung dari costStatus yang sudah dipakai
  // di alur "Atur / Ajukan Biaya" (lihat costModal), bukan status field yang baru.
  const waitingCostApprovalTickets = filteredTickets.filter(t => t.costStatus === 'Awaiting Approval');
  const approvedCostTickets = filteredTickets.filter(t => t.costStatus === 'Approved');

  const renderTicketCard = (ticket: any) => {
    const replyBadge = getHumanReplyBadge(ticket);
    const botUnread = isBotRepliedUnread(ticket);
    return (
    <div key={ticket.id} onClick={() => handleSelectTicket(ticket)} className={`p-5 border-b border-gray-50 cursor-pointer transition-all border-l-4 ${selectedTicket?.id === ticket.id ? 'bg-indigo-50/50 border-l-indigo-600' : `hover:bg-gray-50 ${getStatusBorderColor(ticket.status)}`}`}>
      <div className="flex justify-between items-start mb-2">
        <span className="text-[10px] font-black text-gray-400 uppercase tracking-widest font-mono">{ticket.id}</span>
        <div className="flex items-center gap-1.5 shrink-0">
          <span className="text-[10px] font-bold text-gray-300" title={`Dibuat: ${getFullDate(ticket.createdAt)}`}>{getTimeElapsed(ticket.createdAt)}</span>
          {(replyBadge.active || botUnread) && (
            <span
              title={replyBadge.active ? replyBadge.label : 'Ada chat customer (sudah dibalas bot, belum dibuka admin)'}
              className={`w-2.5 h-2.5 rounded-full ${replyBadge.level === 'customer_pushed' ? 'bg-red-500' : replyBadge.active ? 'bg-amber-500' : 'bg-indigo-500'}`}
            />
          )}
          {ticket.unreadAdminInternal && <span title="Pesan/diagnosa baru dari teknisi" className="w-2.5 h-2.5 bg-blue-500 rounded-full"></span>}
        </div>
      </div>
      <h3 className={`font-extrabold text-sm mb-1 line-clamp-1 ${selectedTicket?.id === ticket.id ? 'text-indigo-900' : 'text-black'}`}>{ticket.userName || 'Pelanggan'}</h3>
       <div className="flex flex-wrap items-center gap-1.5 mb-2 mt-1.5">
          {replyBadge.active && (
            <span className={`px-1.5 py-0.5 rounded text-[10px] font-black uppercase tracking-widest border ${
              replyBadge.level === 'customer_pushed'
                ? 'bg-rose-600 text-white border-rose-600'
                : 'bg-amber-50 text-amber-800 border-amber-300'
            }`}>
              {replyBadge.level === 'customer_pushed' ? '🙋 Minta Staf' : '🟠 Wajib Jawab'}
              {replyBadge.overdue24h ? ' >24J' : replyBadge.overdue4h ? ` ${replyBadge.hoursWaiting}J` : ''}
            </span>
          )}
          {!replyBadge.active && botUnread && (
            <span className="px-1.5 py-0.5 rounded text-[10px] font-black uppercase tracking-widest border bg-amber-50 text-amber-800 border-amber-300">
              🤖 Dijawab AI · Perlu Cek
            </span>
          )}
          {ticket.duplicateHintTicketId && !ticket.mergedIntoTicketId && (
            <span className="px-1.5 py-0.5 rounded text-[10px] font-black uppercase tracking-widest border bg-fuchsia-50 text-fuchsia-700 border-fuchsia-200">
              🔗 Dobel: #{ticket.duplicateHintTicketId}
            </span>
          )}
          {ticket.brand && <span className="bg-gray-100 text-gray-500 px-1.5 py-0.5 rounded text-[10px] font-bold uppercase tracking-widest border border-gray-200">{ticket.brand}</span>}
          {(ticket.voidCheck || ticket.status === 'Void') && <span className="bg-slate-900 text-white px-1.5 py-0.5 rounded text-[10px] font-black uppercase tracking-widest">VOID</span>}
          {ticket.partDiscontinued && <span className="bg-rose-600 text-white px-1.5 py-0.5 rounded text-[10px] font-black uppercase tracking-widest">PART DISCONTINUED</span>}
          {ticket.noFaultFound && <span className="bg-teal-600 text-white px-1.5 py-0.5 rounded text-[10px] font-black uppercase tracking-widest">UNIT AMAN</span>}
          {ticket.status === 'Cancel Perbaikan' && <span className="bg-rose-600 text-white px-1.5 py-0.5 rounded text-[10px] font-black uppercase tracking-widest">COPOT PART</span>}
          {ticket.costStatus === 'Offer Rejected' && ticket.status !== 'Cancel Perbaikan' && <span className="bg-rose-100 text-rose-700 border border-rose-200 px-1.5 py-0.5 rounded text-[10px] font-black uppercase tracking-widest">BIAYA DITOLAK</span>}
          {ticket.isExchange && <span className="bg-amber-500 text-white px-1.5 py-0.5 rounded text-[10px] font-black uppercase tracking-widest flex items-center gap-1 shadow-sm"><RotateCcw size={9}/> TUKAR BARU</span>}
          {ticket.customerPolicyResponse?.accepted === false && <span className="bg-red-600 text-white px-1.5 py-0.5 rounded text-[10px] font-black uppercase tracking-widest">Tolak 90 Hari</span>}
          {ticket.isPriority && <span className="bg-red-50 text-red-600 px-1.5 py-0.5 rounded text-[10px] font-black uppercase tracking-widest border border-red-100 flex items-center gap-1">🔥 PRIORITAS</span>}
          {ticket.isWarranty && <span className="bg-amber-50 text-amber-600 px-1.5 py-0.5 rounded text-[10px] font-black uppercase tracking-widest border border-amber-100 flex items-center gap-1">🛡️ GARANSI</span>}
          {ticket.location && <span className="bg-blue-50 text-blue-600 px-1.5 py-0.5 rounded text-[10px] font-black uppercase tracking-widest border border-blue-100 flex items-center gap-1">📍 {getStoreName(ticket.location)}</span>}
          {ticket.mark && getMark(ticket.mark) && <span className={`px-1.5 py-0.5 rounded text-[10px] font-black uppercase tracking-widest border ${MARK_COLORS[getMark(ticket.mark)?.color] || MARK_COLORS.gray}`}>{getMark(ticket.mark)?.name}</span>}
          {ticket.unitOrigin === 'LN' && <span className="px-1.5 py-0.5 rounded text-[10px] font-black uppercase tracking-widest border bg-orange-50 text-orange-600 border-orange-200">🌏 LN</span>}
       </div>
      <p className="text-[11px] text-gray-500 line-clamp-1 font-medium">{ticket.lastMessage || ticket.issueSummary}</p>
    </div>
    );
  };

  // [+] Resolve kode cabang (mis. "gi") jadi nama toko yang bisa dibaca (mis. "Grand Indonesia")
  const getStoreName = (code: string) => stores.find(s => s.id === code)?.name || code;
  const getMark = (id: string) => marks.find(m => m.id === id);

  // [+] Tanggal & jam lengkap tiket dibuat — biar keliatan sudah berapa lama prosesnya berjalan
  const getFullDate = (timestamp: any) => {
    if (!timestamp) return '-';
    const d = timestamp.toDate ? timestamp.toDate() : new Date(timestamp);
    return d.toLocaleString('id-ID', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' }) + ' WIB';
  };

  const getTimeElapsed = (timestamp: any) => {
    if (!timestamp) return '';
    const ms = timestamp.toDate ? timestamp.toDate().getTime() : new Date(timestamp).getTime();
    const diffMins = Math.floor((Date.now() - ms) / 60000);
    if (diffMins < 1) return 'Baru saja';
    if (diffMins < 60) return `${diffMins}m lalu`;
    const diffHrs = Math.floor(diffMins / 60);
    if (diffHrs < 24) return `${diffHrs}j lalu`;
    return `${Math.floor(diffHrs / 24)}h lalu`;
  };

  const getStatusBorderColor = (status: string) => {
     const s = status || '';
     if (['Consultation', 'Awaiting Device', 'In Transit to Center', 'In Queue'].includes(s)) return 'border-l-blue-400';
     if (['On Check', 'Waiting Pricing', 'Waiting Sparepart', 'Waiting Approval', 'Approved - Ready to Repair', 'In Repair'].includes(s)) return 'border-l-purple-400';
     if (['Waiting Cancel', 'Cancelled - Pending Payment', 'Cancelled'].includes(s)) return 'border-l-red-400';
     if (s === 'Void') return 'border-l-slate-400';
     if (['Ready to Pickup', 'Ready to Ship', 'Shipped to Store', 'Arrived at Store', 'Shipped to Customer', 'Completed', 'Closed'].includes(s)) return 'border-l-emerald-400';
     return 'border-l-gray-300';
  };

  return (
    <div className="h-full flex bg-[#F8FAFC]">
      {/* SIDEBAR TIKET */}
      <div className={`w-full ${approvalKanbanMode ? 'md:w-[560px]' : 'md:w-80'} bg-white border-r border-gray-200 flex flex-col shrink-0 transition-all ${selectedTicket ? 'hidden md:flex' : 'flex'}`}>
        <div className="p-6 max-md:p-3 border-b border-gray-100">
          <h2 className="max-md:hidden text-xl font-bold text-black flex items-center gap-2 mb-4">
            <MessageCircle className="text-blue-600"/> Chat Room
          </h2>
          <div className="relative mb-2">
            <Search size={16} className="absolute left-4 top-1/2 -translate-y-1/2 text-gray-400" />
            <EnterSearchInput placeholder="Cari Nama, Email, ID, Invoice, PIN ↵" value={searchQuery} onSearch={(term) => setSearchQuery(term)} className="w-full pl-10 pr-4 py-3 max-md:h-11 bg-gray-50 border border-transparent rounded-xl text-xs font-semibold focus:outline-none focus:border-gray-300 focus:bg-white transition" />
          </div>
          <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className="w-full px-3 py-2 max-md:h-11 bg-white border border-gray-200 rounded-lg text-xs font-bold text-gray-600 focus:outline-none focus:border-indigo-400 cursor-pointer mb-3">
             <option value="All">Semua Status</option>
             <option value="Consultation">Consultation — Konsultasi</option>
             <option value="Awaiting Device">Awaiting Device — Menunggu Unit</option>
             <option value="In Transit to Center">In Transit to Center — Dikirim ke Pusat</option>
             <option value="In Queue">In Queue — Antre Teknisi</option>
             <option value="On Check">On Check — Sedang Dicek</option>
             <option value="Waiting Pricing">Waiting Pricing — Menunggu Harga</option>
             <option value="Waiting Sparepart">Waiting Sparepart — Tunggu Sparepart</option>
             <option value="Waiting Approval">Waiting Approval — Tunggu ACC</option>
             <option value="Approved - Ready to Repair">Approved - Ready to Repair — Siap Repair</option>
             <option value="In Repair">In Repair — Sedang Diperbaiki</option>
             <option value="Cancel Perbaikan">Cancel Perbaikan — Copot Part</option>
             <option value="Waiting Cancel">Waiting Cancel — Menunggu Batal</option>
             <option value="Cancelled - Pending Payment">Cancelled - Pending Payment — Tunggu Bayar</option>
             <option value="Completed">Completed — Selesai Service</option>
             <option value="Void">Void</option>
             <option value="Ready to Pickup">Ready to Pickup — Siap Diambil</option>
             <option value="Ready to Ship">Ready to Ship — Siap Dikirim</option>
             <option value="Shipped to Store">Shipped to Store — Dikirim ke Toko</option>
             <option value="Arrived at Store">Arrived at Store — Tiba di Toko</option>
             <option value="Shipped to Customer">Shipped to Customer — Dikirim ke Pelanggan</option>
             <option value="Closed">Closed — Diarsipkan</option>
             <option value="Cancelled">Cancelled — Dibatalkan</option>
          </select>
          <div className="flex gap-1.5 mb-3 flex-wrap">
            {([
              { id: 'ALL' as const, label: 'Semua' },
              { id: 'WAJIB' as const, label: `Wajib Jawab (${waitingHumanCount})` },
              { id: 'PUSHED' as const, label: `Minta Staf (${pushedCustomerCount})` },
            ]).map((qTab) => (
              <button
                key={qTab.id}
                type="button"
                onClick={() => setReplyQueueFilter(qTab.id)}
                className={`px-2.5 py-1 rounded-lg text-[10px] font-black uppercase tracking-wider border transition cursor-pointer ${
                  replyQueueFilter === qTab.id
                    ? qTab.id === 'PUSHED'
                      ? 'bg-rose-600 text-white border-rose-600'
                      : 'bg-black text-white border-black'
                    : 'bg-gray-50 text-gray-600 border-gray-200 hover:bg-gray-100'
                }`}
              >
                {qTab.label}
              </button>
            ))}
          </div>
          <div className="flex items-center justify-between px-0.5">
            <span className="text-[10px] font-bold text-gray-400 uppercase tracking-widest flex items-center gap-1.5">
              <Kanban size={12}/> Kanban Approval Biaya
            </span>
            <button
              type="button"
              onClick={() => setApprovalKanbanMode(v => !v)}
              className={`relative w-11 h-6 rounded-full transition-colors shrink-0 ${approvalKanbanMode ? 'bg-indigo-600' : 'bg-gray-200'}`}
              aria-pressed={approvalKanbanMode}
              title="Pisahkan tiket berdasarkan status approval biaya (Menunggu / Sudah Approval)"
            >
              <span className={`absolute top-0.5 left-0.5 w-5 h-5 bg-white rounded-full shadow transition-transform ${approvalKanbanMode ? 'translate-x-5' : 'translate-x-0'}`} />
            </button>
          </div>
        </div>

        {approvalKanbanMode ? (
          <div className="flex-1 flex min-h-0 divide-x divide-gray-100">
            <div className="flex-1 min-w-0 flex flex-col">
              <div className="shrink-0 bg-amber-50 border-b border-amber-100 px-3 py-2 flex items-center justify-between">
                <span className="text-[10px] font-black text-amber-700 uppercase tracking-widest">Menunggu Approval</span>
                <span className="text-[10px] font-black text-amber-700 bg-amber-100 rounded-full px-2 py-0.5">{waitingCostApprovalTickets.length}</span>
              </div>
              <div className="flex-1 overflow-y-auto custom-scrollbar">
                {waitingCostApprovalTickets.map(renderTicketCard)}
                {waitingCostApprovalTickets.length === 0 && <div className="p-6 text-center"><p className="text-[10px] font-bold text-gray-300 uppercase tracking-widest">Kosong</p></div>}
              </div>
            </div>
            <div className="flex-1 min-w-0 flex flex-col">
              <div className="shrink-0 bg-emerald-50 border-b border-emerald-100 px-3 py-2 flex items-center justify-between">
                <span className="text-[10px] font-black text-emerald-700 uppercase tracking-widest">Sudah Approval</span>
                <span className="text-[10px] font-black text-emerald-700 bg-emerald-100 rounded-full px-2 py-0.5">{approvedCostTickets.length}</span>
              </div>
              <div className="flex-1 overflow-y-auto custom-scrollbar">
                {approvedCostTickets.map(renderTicketCard)}
                {approvedCostTickets.length === 0 && <div className="p-6 text-center"><p className="text-[10px] font-bold text-gray-300 uppercase tracking-widest">Kosong</p></div>}
              </div>
            </div>
          </div>
        ) : (
          <div className="flex-1 overflow-y-auto custom-scrollbar">
            {filteredTickets.map(renderTicketCard)}
            {filteredTickets.length === 0 && <div className="p-8 text-center"><p className="text-[10px] font-bold text-gray-400 uppercase tracking-widest">Tidak ada pesan</p></div>}
          </div>
        )}
      </div>

      <div className={`flex-1 min-w-0 flex flex-col h-full bg-[#F8FAFC] ${!selectedTicket ? 'hidden md:flex' : 'flex'}`}>
        {!selectedTicket ? (
          <div className="flex-1 flex flex-col items-center justify-center text-center p-8">
            <div className="w-24 h-24 bg-white rounded-full flex items-center justify-center text-gray-200 mb-6 border border-gray-100"><MessageCircle size={40} /></div>
            <h2 className="text-xl font-black text-gray-300 uppercase tracking-widest mb-2">Pilih Obrolan</h2>
            <p className="text-sm font-medium text-gray-400">Pilih tiket di sidebar untuk mulai merespon pelanggan.</p>
          </div>
        ) : (
          <TicketWorkspace ticket={selectedTicket} agent={agent} layout="page" onBack={() => setSelectedTicket(null)} />
        )}
      </div>
    </div>
  );
}
