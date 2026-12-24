"use client";

import { escapeHtml } from '@/lib/escapeHtml';
import { Fragment, useState, useEffect, useRef } from 'react';
import { getAllTickets } from '@/lib/firestoreSaver';
import EnterSearchInput from '@/components/admin/EnterSearchInput';
import { ARCHIVE_PAGE_SIZE, archiveOfAgent, browseArchive, countArchive, isArchived, searchArchive, type ArchivePage, type ArchiveTicket } from '@/lib/archiveQuery';
import { db } from "@/lib/firebase";
import { collection, deleteDoc, doc, updateDoc, serverTimestamp, addDoc } from 'firebase/firestore';
import { Archive, ChevronRight, Ban, Trash2, Search, CheckCircle2, RotateCcw, RefreshCw, ChevronLeft, Printer, Clock, Wrench } from 'lucide-react';
import toast from 'react-hot-toast';
import { PremiumConfirm } from '@/lib/premiumAlert';
import { promptRestoreCancelledTicket } from '@/lib/ticketRestore';
import { saveReplacementSerial } from '@/lib/ticketOps';
import TicketStageTimes from './TicketStageTimes';
import MonthPicker from './MonthPicker';
import { PageHeader } from './ui';
import { createdMonthKey, invoiceDateOf, isCancelledTicket } from '@/lib/serviceBilling';
import { useAdminNav } from '@/components/admin/AdminNavContext';
import { maskName, PII_BLUR_CLASS } from '@/lib/piiMask';

const formatIndoDate = (val: any) => {
  if (!val) return '-';
  try {
    const d = val.toDate ? val.toDate() : new Date(val);
    if (isNaN(d.getTime())) return '-';
    return d.toLocaleDateString('id-ID');
  } catch {
    return '-';
  }
};

interface TicketArchiveProps {
  agent: any;
  scope: 'master' | 'tech';
  activeBrandFilter: string;
  allowMineToggle?: boolean;
  initialFilterMode?: 'all' | 'mine';
}

export default function TicketArchive({
  agent,
  scope,
  activeBrandFilter,
  allowMineToggle = false,
  initialFilterMode = 'all',
}: TicketArchiveProps) {
  const { viewerOnly } = useAdminNav();
  const [searchTerm, setSearchTerm] = useState(''); // kata kunci yang dipakai (diisi saat Enter)
  const [filterMonth, setFilterMonth] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [currentPage, setCurrentPage] = useState(1);
  const [timesOpenId, setTimesOpenId] = useState<string | null>(null);
  const [techFilterMode, setTechFilterMode] = useState<'all' | 'mine'>(initialFilterMode);
  const showFilterToggle = scope === 'tech' || allowMineToggle;
  // Telusuri: halaman diambil satu-satu dari database.
  const [pages, setPages] = useState<ArchivePage[]>([]);
  const [total, setTotal] = useState<number | null>(null);
  // Daftar yang sudah lengkap di browser: hasil cari cepat, arsip saya, atau seluruh arsip.
  const [list, setList] = useState<ArchiveTicket[] | null>(null);
  const [searchAll, setSearchAll] = useState(false);
  const requestRef = useRef(0);
  const itemsPerPage = ARCHIVE_PAGE_SIZE;
  const mine = showFilterToggle && techFilterMode === 'mine';
  const submitted = !searchAll && searchTerm.length >= 3 ? searchTerm : ''; // cari cepat ke database
  const mode: 'all' | 'search' | 'mine' | 'browse' = searchAll ? 'all' : submitted ? 'search' : mine ? 'mine' : 'browse';
  const filter = { brand: activeBrandFilter, month: filterMonth };

  const load = async (work: () => Promise<void>) => {
    const id = ++requestRef.current;
    setIsLoading(true);
    setLoadError('');
    try { await work(); }
    catch (err: any) {
      console.warn('Archive fetch error:', err.message);
      if (id === requestRef.current) setLoadError('Gagal memuat arsip. Coba Refresh.');
    }
    if (id === requestRef.current) setIsLoading(false);
  };

  const fetchArchive = (force = false) => {
    if (!agent) return;
    setCurrentPage(1);
    setPages([]);
    setList(null);
    setTotal(null);
    load(async () => {
      const id = requestRef.current;
      const current = () => id === requestRef.current;
      if (mode === 'all') {
        const all = await getAllTickets({ force });
        if (current()) setList(all.docs.map(d => ({ ...d.data, id: d.id }) as ArchiveTicket).filter(isArchived));
      } else if (mode === 'search') {
        const found = await searchArchive(db, submitted);
        if (current()) setList(found);
      } else if (mode === 'mine') {
        const own = await archiveOfAgent(db, agent.email);
        if (current()) setList(own);
      } else {
        const [first, count] = await Promise.all([browseArchive(db, filter), countArchive(db, filter).catch(() => null)]);
        if (current()) { setPages([first]); setTotal(count); }
      }
    });
  };

  // Hanya mode "telusuri" yang bergantung pada brand & bulan; daftar lengkap disaring di browser.
  const queryKey = `${agent?.email}|${scope}|${mode}|${mode === 'search' ? submitted : ''}|${mode === 'browse' ? `${activeBrandFilter}|${filterMonth}` : ''}`;
  useEffect(() => {
    fetchArchive();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [queryKey]);

  useEffect(() => {
    setCurrentPage(1);
  }, [searchTerm, filterMonth, activeBrandFilter, techFilterMode]);

  const goNext = () => {
    if (mode !== 'browse' || currentPage < pages.length) { setCurrentPage(p => p + 1); return; }
    const cursor = pages[pages.length - 1]?.next;
    if (!cursor) return;
    load(async () => {
      const id = requestRef.current;
      const next = await browseArchive(db, filter, cursor);
      if (id !== requestRef.current) return;
      setPages(prev => [...prev, next]);
      setCurrentPage(p => p + 1);
    });
  };

  const removeFromLists = (id: string) => {
    setPages(prev => prev.map(pg => ({ ...pg, rows: pg.rows.filter(t => t.id !== id) })));
    setList(prev => prev && prev.filter(t => t.id !== id));
    setTotal(prev => (prev === null ? prev : Math.max(0, prev - 1)));
  };

  const handleFillSerial = async (ticket: any) => {
    const serial = await saveReplacementSerial(ticket, agent);
    if (!serial) return;
    const patch = (t: ArchiveTicket) => (t.id === ticket.id ? { ...t, replacementSerial: serial } : t);
    setPages(prev => prev.map(pg => ({ ...pg, rows: pg.rows.map(patch) })));
    setList(prev => prev && prev.map(patch));
  };

  const handleReopen = async (ticket: any) => {
    const id = ticket.id;
    // Tiket batal: pakai alur pulihkan (bersihin semua field batal + pilih tujuan,
    // mis. unit udah diperbaiki → langsung serah terima, bukan balik ke antrean).
    if (isCancelledTicket(ticket)) {
      if (await promptRestoreCancelledTicket(ticket, agent?.name || agent?.email || 'Admin')) {
        removeFromLists(id);
      }
      return;
    }
    // Tiket Walk-In / stok internal nggak pernah lewat tahap Konsultasi (langsung
    // masuk antrean teknisi dari awal) — balikin ke Consultation buat jenis ini
    // malah nampilin pesan "bawa perangkat ke Service Center" yang salah konteks,
    // padahal barangnya udah/lagi ada di tangan kita.
    const skipConsultation = ticket.ticketType === 'INTERNAL_STOCK_REPAIR' || ticket.origin === 'walk_in';
    const targetStatus = skipConsultation ? 'In Queue' : 'Consultation';
    const targetLabel = skipConsultation ? 'Antrean Teknisi' : 'Konsultasi';
    const autoMessage = skipConsultation
      ? '🔄 Tiket ini dibuka kembali dan masuk kembali ke antrean pengecekan teknisi.'
      : '🔄 Tiket ini dibuka kembali dan akan diproses ulang.';

    const result = await PremiumConfirm.fire({
      title: 'Buka Kembali Tiket?',
      html: `Tiket <b>${escapeHtml(id)}</b> akan diaktifkan kembali (kembali ke tahap ${targetLabel}) untuk lanjut diproses.`,
      icon: 'question',
      confirmButtonText: 'Ya, Buka Kembali',
      cancelButtonText: 'Batal',
    });
    if (!result.isConfirmed) return;
    const toastId = toast.loading("Membuka kembali tiket...");
    try {
      await updateDoc(doc(db, "tickets", id), {
        status: targetStatus,
        updatedAt: serverTimestamp(),
        lastMessage: autoMessage,
        cancelFee: null,
        cancelFeePaid: null,
        isCancelled: null,
        // Tiket yang di-cancel langsung dari In Queue bisa masih bawa flag "Request
        // Ambil Duluan" yang belum kelar — biar reopen nggak nyangkutin status lama.
        requestTakeBy: null,
        requestTakeName: null,
        requestTakeStatus: null,
        voidCheck: false,
        partDiscontinued: false,
        noFaultFound: false,
        ...(skipConsultation ? { techQueuedAt: serverTimestamp() } : {}),
        unreadCustomer: true,
      });
      await addDoc(collection(db, `tickets/${id}/messages`), {
        text: autoMessage,
        senderId: 'system', senderName: 'System Update', isSystem: true, createdAt: serverTimestamp(),
      });
      await addDoc(collection(db, `tickets/${id}/logs`), {
        text: `${agent?.role || 'Admin'} membuka kembali tiket dari Arsip.`, createdAt: serverTimestamp(),
      });
      // [+] Data ini gak lagi realtime, jadi hapus optimis dari list lokal (statusnya udah bukan Closed/Cancelled).
      removeFromLists(id);
      toast.success("Tiket berhasil dibuka kembali.", { id: toastId });
    } catch (error) {
      toast.error("Gagal membuka kembali tiket.", { id: toastId });
    }
  };

  const handleDelete = async (id: string) => {
    const result = await PremiumConfirm.fire({
      title: 'Hapus Permanen?',
      html: `Tiket <b>${escapeHtml(id)}</b> akan dihapus dari histori secara permanen dan tidak dapat dikembalikan.`,
      icon: 'warning',
      confirmButtonText: 'Ya, Hapus',
      cancelButtonText: 'Batal',
    });
    if (!result.isConfirmed) return;
    const toastId = toast.loading("Menghapus data tiket...");
    try {
      await deleteDoc(doc(db, "tickets", id));
      removeFromLists(id);
      toast.success("Tiket berhasil dihapus permanen.", { id: toastId });
    } catch (error) {
      toast.error("Gagal menghapus tiket.", { id: toastId });
    }
  };

  const matches = (t: ArchiveTicket) => {
    if (!isArchived(t)) return false;
    if (activeBrandFilter !== 'All' && t.brand !== activeBrandFilter) return false;
    if (showFilterToggle && techFilterMode === 'mine' && t.agentEmail !== agent?.email) return false;
    
    // Bulan arsip = bulan tiket DIBUAT, bukan bulan tiket selesai atau masuk arsip.
    if (filterMonth && createdMonthKey(t) !== filterMonth) return false;

    // Hasil cari cepat sudah cocok dari database; teks bebas hanya di "semua arsip" / "arsip saya".
    if (mode === 'search' || !searchTerm) return true;
    const term = searchTerm.toLowerCase().trim();
    const termNoDash = term.replace(/-/g, '');
    const inv = (t.invoiceNumber || '').toLowerCase();
    // Cari berdasarkan nominal — buat After Sales yang nerima transferan customer
    // tapi gak tau itu buat tiket yang mana (toko sering lupa infoin nomor tiketnya).
    const digitsOnly = searchTerm.replace(/\D/g, '');
    const matchAmount = digitsOnly.length >= 3 && [t.totalCost, t.repairCost, t.cost, t.paymentConfirmedAmount]
      .some(v => v != null && String(Math.round(Number(v))).includes(digitsOnly));
    return (
      t.id.toLowerCase().includes(term) ||
      (inv && (inv.includes(term) || (termNoDash && inv.replace(/-/g, '').includes(termNoDash)))) ||
      (t.linkedOrderId && t.linkedOrderId.toLowerCase().includes(term)) ||
      (t.orderId && t.orderId.toLowerCase().includes(term)) ||
      (t.snReference?.orderId && t.snReference.orderId.toLowerCase().includes(term)) ||
      t.userName?.toLowerCase().includes(term) ||
      t.userEmail?.toLowerCase().includes(term) ||
      t.productName?.toLowerCase().includes(term) ||
      (t.agentEmail && t.agentEmail.toLowerCase().includes(term)) ||
      (t.agentName && t.agentName.toLowerCase().includes(term)) ||
      (t.serialNumber && t.serialNumber.toLowerCase().includes(term)) ||
      (t.snReference?.sn && t.snReference.sn.toLowerCase().includes(term)) ||
      (t.techNotes && t.techNotes.toLowerCase().includes(term)) ||
      (t.issueSummary && t.issueSummary.toLowerCase().includes(term)) ||
      ((t.neededSpareparts || []).some((p: any) => p.name?.toLowerCase().includes(term))) ||
      ((t.partApprovedItems || []).some((p: any) => p.name?.toLowerCase().includes(term))) ||
      matchAmount
    );
  };

  const filteredTickets = (list ?? [])
    .filter(matches)
    .sort((a, b) => (b.updatedAt?.toMillis?.() || 0) - (a.updatedAt?.toMillis?.() || 0));
  const totalPages = Math.max(1, Math.ceil(filteredTickets.length / itemsPerPage));
  const paginatedTickets = mode === 'browse'
    ? pages[currentPage - 1]?.rows ?? []
    : filteredTickets.slice((currentPage - 1) * itemsPerPage, currentPage * itemsPerPage);
  const hasNext = mode === 'browse'
    ? currentPage < pages.length || !!pages[pages.length - 1]?.next
    : currentPage < totalPages;
  const summary = mode === 'browse'
    ? `${total !== null ? `${total} tiket · Halaman ${currentPage} / ${Math.max(1, Math.ceil(total / itemsPerPage))}` : `Halaman ${currentPage}`}`
    : `${filteredTickets.length} tiket · Halaman ${currentPage} / ${totalPages}`;
  const tooShort = !searchAll && !mine && searchTerm.length > 0 && searchTerm.length < 3;
  const emptyText = isLoading ? 'Memuat arsip…' : loadError || (mode === 'search' ? 'Tidak ketemu lewat cari cepat. Coba "Cari di semua arsip".' : 'Tidak ada data arsip yang cocok.');

  return (
    <div className="p-4 md:p-8 h-full flex flex-col bg-[#F8FAFC]">
      <div className="shrink-0">
        <PageHeader
          icon={Archive}
          title="Arsip"
          badge={<span className="text-xs bg-gray-200 text-gray-600 px-2.5 py-0.5 rounded-full font-semibold">{scope === 'master' ? 'Master' : 'Arsip Teknisi'}</span>}
          description="Histori tiket yang telah selesai atau dibatalkan."
        />
        {showFilterToggle && (
          <div className="flex bg-gray-200 p-0.5 rounded-xl mb-3 w-full sm:w-fit">
            <button type="button" onClick={() => setTechFilterMode('all')} className={`flex-1 sm:flex-none px-3 py-2 md:py-1 rounded-lg text-xs font-bold transition ${techFilterMode === 'all' ? 'bg-black text-white' : 'text-gray-600 hover:text-black'}`}>Semua Arsip</button>
            <button type="button" onClick={() => setTechFilterMode('mine')} className={`flex-1 sm:flex-none px-3 py-2 md:py-1 rounded-lg text-xs font-bold transition ${techFilterMode === 'mine' ? 'bg-black text-white' : 'text-gray-600 hover:text-black'}`}>Tiket Saya</button>
          </div>
        )}
        <div className="mb-4 md:mb-6">
        {tooShort && <p className="mb-2 text-xs font-semibold text-amber-800">Ketik minimal 3 huruf atau angka, lalu Enter.</p>}
        <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center gap-2 md:gap-3 w-full">
           <button onClick={() => fetchArchive(true)} disabled={isLoading} title="Refresh data" className="w-full sm:w-auto bg-white hover:bg-gray-50 border border-gray-200 text-gray-600 px-4 py-2.5 rounded-xl text-xs font-semibold flex items-center justify-center gap-2 transition-all active:scale-95 disabled:opacity-50 shrink-0">
             <RefreshCw size={14} className={isLoading ? 'animate-spin' : ''}/> {isLoading ? '' : 'Refresh'}
           </button>
           <div className="relative w-full sm:w-64 md:w-72">
              <Search size={16} className="absolute left-4 top-1/2 -translate-y-1/2 text-gray-400" />
              <EnterSearchInput
                placeholder={searchAll ? 'Cari di semua arsip, Enter' : 'Tiket / SN / HP / nama, Enter'}
                aria-label="Cari arsip"
                value={searchTerm}
                onSearch={setSearchTerm}
                className="w-full pl-10 pr-4 py-2.5 bg-white border border-gray-200 rounded-xl text-xs font-bold focus:outline-none focus:border-black focus:ring-2 focus:ring-black/5 transition"
              />
           </div>

           {(searchTerm || searchAll) && (
             <button type="button" onClick={() => { setSearchTerm(''); setSearchAll(false); }}
               className="w-full sm:w-auto px-4 py-2.5 rounded-xl border border-gray-200 bg-white text-xs font-semibold text-gray-600 hover:border-black">
               Tutup pencarian
             </button>
           )}
           {!searchAll && searchTerm && (
             <button type="button" onClick={() => setSearchAll(true)} title="Memuat seluruh arsip: untuk nama tengah, catatan teknisi, sparepart, atau nominal"
               className="w-full sm:w-auto px-4 py-2.5 rounded-xl bg-black text-white text-xs font-semibold">
               Cari di semua arsip
             </button>
           )}

           <MonthPicker value={filterMonth} onChange={setFilterMonth} label="Tiket Dibuat" />
        </div>
        </div>
      </div>

      <div className="bg-white rounded-2xl md:rounded-[2rem] shadow-sm border border-gray-100 flex-1 flex flex-col min-h-0 overflow-hidden">
        <div className="hidden md:block flex-1 overflow-auto custom-scrollbar">
          <table className="w-full text-left text-sm">
            <thead className="sticky top-0 bg-gray-50 z-10">
              <tr className="text-xs text-gray-400 font-bold border-b border-gray-100">
                <th className="p-5">Ticket ID & Tanggal</th>
                <th className="p-5">Pelanggan</th>
                <th className="p-5">Perangkat & SN</th>
                <th className="p-5">Kendala & Tindakan Teknisi</th>
                <th className="p-5">Status Akhir</th>
                <th className="p-5">Teknisi</th>
                <th className="p-5 text-center">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-50">
              {paginatedTickets.map(t => {
                const isClosed = t.status === 'Closed';
                const dateCreated = formatIndoDate(t.createdAt || t.updatedAt);
                const doneRaw = invoiceDateOf(t) || (t.updatedAt?.toDate ? t.updatedAt.toDate() : null);
                const dateDone = doneRaw ? doneRaw.toLocaleDateString('id-ID', {day: 'numeric', month: 'short', year: 'numeric'}) : '-';
                
                return (
                  <Fragment key={t.id}>
                  <tr className="hover:bg-gray-50/50 transition-colors group">
                    <td className="p-5">
                       <p className="font-bold text-black">{t.id}</p>
                       {t.invoiceNumber && (
                         <p className="text-xs font-bold font-mono text-emerald-700 mt-0.5" title="No. Invoice">{t.invoiceNumber}</p>
                       )}
                       <div className="text-xs text-gray-400 mt-1 space-y-0.5 font-medium">
                         <p><span className="font-bold text-gray-500">Dibuat:</span> {dateCreated}</p>
                         <p><span className="font-bold text-gray-500">Selesai:</span> {dateDone}</p>
                       </div>
                    </td>
                    <td className={`p-5 text-gray-600 font-medium ${viewerOnly ? PII_BLUR_CLASS : ''}`}>
                      {viewerOnly ? maskName(t.userName || t.userEmail || 'Tamu') : (t.userName || t.userEmail || 'Tamu')}
                    </td>
                    <td className="p-5">
                       <span className="font-bold text-gray-900 block">{t.productName}</span>
                       <div className="flex items-center gap-1.5 mt-1 mb-1.5 flex-wrap">
                          {t.brand && <span className="text-xs font-bold text-gray-500 uppercase bg-gray-100 px-1.5 py-0.5 rounded border border-gray-200">{t.brand}</span>}
                          {(t.serialNumber && t.serialNumber !== '-') || t.snReference?.sn ? (
                            <span className="text-xs font-bold font-mono text-gray-700 bg-gray-100 px-1.5 py-0.5 rounded border border-gray-200">
                              SN: {t.serialNumber && t.serialNumber !== '-' ? t.serialNumber : t.snReference?.sn}
                            </span>
                          ) : (
                            <span className="text-xs text-gray-400 font-mono">SN: —</span>
                          )}
                       </div>
                    </td>
                    <td className="p-5 max-w-sm">
                       {t.issueSummary && (
                         <div className="mb-1.5">
                           <span className="text-xs font-bold text-gray-400 block">Kendala Awal:</span>
                           <p className="text-xs text-gray-700 font-medium line-clamp-2">{t.issueSummary}</p>
                         </div>
                       )}
                       {t.techNotes && (
                         <div className="bg-amber-50/90 border border-amber-200 rounded-lg p-2 mt-1">
                           <span className="text-xs font-bold text-amber-700 flex items-center gap-1">
                             <Wrench size={10} /> Tindakan / Diagnosa:
                           </span>
                           <p className="text-xs text-amber-950 font-medium whitespace-pre-line mt-0.5">{t.techNotes}</p>
                         </div>
                       )}
                       {((t.partApprovedItems && t.partApprovedItems.length > 0) || (t.neededSpareparts && t.neededSpareparts.length > 0)) && (
                         <div className="mt-1.5 flex flex-wrap gap-1">
                           {(t.partApprovedItems || t.neededSpareparts || []).map((p: any, idx: number) => (
                             <span key={idx} className="text-xs font-bold bg-gray-100 text-gray-700 border border-gray-200 px-1.5 py-0.5 rounded">
                               Part: {p.name} {p.qty ? `x${p.qty}` : ''}
                             </span>
                           ))}
                         </div>
                       )}
                    </td>
                    <td className="p-5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <div className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-extrabold border ${isClosed ? 'bg-emerald-50 text-emerald-700 border-emerald-200' : 'bg-red-50 text-red-600 border-red-200'}`}>
                           {isClosed ? <CheckCircle2 size={12}/> : <Ban size={12}/>}
                           {t.status}
                        </div>
                        {(t.voidCheck || t.status === 'Void') && (
                          <span className="inline-flex items-center px-2 py-1 rounded-lg text-xs font-bold bg-slate-900 text-white">
                            VOID
                          </span>
                        )}
                        {t.partDiscontinued && (
                          <span className="inline-flex items-center px-2 py-1 rounded-lg text-xs font-bold bg-rose-600 text-white">
                            PART DISCONTINUED
                          </span>
                        )}
                        {t.noFaultFound && (
                          <span className="inline-flex items-center px-2 py-1 rounded-lg text-xs font-bold bg-teal-600 text-white">
                            UNIT AMAN
                          </span>
                        )}
                        {t.isWarranty && (
                          <span className="inline-flex items-center px-2 py-1 rounded-lg text-xs font-bold bg-amber-50 text-amber-600 border border-amber-200">
                            Garansi
                          </span>
                        )}
                        {t.isExchange && (
                          <span className="inline-flex items-center px-2 py-1 rounded-lg text-xs font-bold bg-blue-50 text-blue-600 border border-blue-200">
                            Tukar Baru
                          </span>
                        )}
                        {t.isExchange && (t.replacementSerial ? (
                          <span className="w-full text-[11px] font-mono text-gray-500">SN pengganti: {t.replacementSerial}</span>
                        ) : t.status === 'Closed' && (
                          <button onClick={() => handleFillSerial(t)} className="text-[11px] font-bold text-black underline underline-offset-2">
                            Isi SN pengganti
                          </button>
                        ))}
                      </div>
                    </td>
                    <td className="p-5 text-[11px] font-bold text-indigo-600">
                      {t.agentName || (t.agentEmail ? t.agentEmail.split('@')[0] : '-')}
                    </td>
                    <td className="p-5 text-center">
                      <div className="flex justify-center items-center gap-2">
                        <button onClick={() => setTimesOpenId(timesOpenId === t.id ? null : t.id)} className="inline-flex items-center gap-1 text-xs font-bold text-gray-600 bg-white border border-gray-200 hover:border-black hover:text-black px-3 py-1.5 rounded-lg transition">
                          <Clock size={12}/> Waktu
                        </button>
                        <a href={`/service/${t.id}`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-xs font-bold text-black border border-gray-200 px-3 py-2 rounded-xl hover:bg-black hover:text-white transition">
                          Riwayat <ChevronRight size={12}/>
                        </a>
                        <a href={`/service-invoice/${t.id}`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-xs font-bold text-emerald-700 border border-emerald-200 px-3 py-2 rounded-xl hover:bg-emerald-600 hover:text-white transition" title="Cetak ulang invoice">
                          <Printer size={12}/> Invoice
                        </a>
                        {scope === 'master' && (
                          <>
                            <button onClick={() => handleReopen(t)} className="inline-flex items-center gap-1 text-xs font-bold text-blue-600 border border-blue-200 px-3 py-2 rounded-xl hover:bg-blue-600 hover:text-white transition" title="Buka Kembali Tiket">
                              <RotateCcw size={12}/> Buka Kembali
                            </button>
                            <button onClick={() => handleDelete(t.id)} aria-label="Hapus permanen" className="text-red-400 hover:text-red-600 bg-white border border-gray-200 hover:border-red-200 p-2 rounded-xl transition" title="Hapus Permanen">
                              <Trash2 size={14} />
                            </button>
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                  {timesOpenId === t.id && (
                    <tr className="bg-gray-50/60">
                      <td colSpan={7} className="px-5 py-4">
                        <div className="max-w-xl ml-auto"><TicketStageTimes ticket={t} /></div>
                      </td>
                    </tr>
                  )}
                  </Fragment>
                )
              })}
              {paginatedTickets.length === 0 && (
                <tr>
                  <td colSpan={7} className="text-center py-20">
                    <Archive size={40} className="mx-auto text-gray-200 mb-4" />
                    <p className="text-gray-400 text-xs font-bold">{emptyText}</p>
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <div className="md:hidden flex-1 overflow-y-auto custom-scrollbar divide-y divide-gray-100">
          {paginatedTickets.map(t => {
            const isClosed = t.status === 'Closed';
            const sn = (t.serialNumber && t.serialNumber !== '-') ? t.serialNumber : t.snReference?.sn;
            return (
              <div key={t.id} className="p-4 space-y-2.5">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="font-bold text-black truncate">{t.id}</p>
                    {t.invoiceNumber && <p className="text-xs font-mono text-emerald-700">{t.invoiceNumber}</p>}
                  </div>
                  <div className="flex items-center gap-1 shrink-0 flex-wrap justify-end">
                    {(t.voidCheck || t.status === 'Void') && <span className="px-2 py-1 rounded-lg text-[10px] font-bold bg-slate-900 text-white">VOID</span>}
                    {t.partDiscontinued && <span className="px-2 py-1 rounded-lg text-[10px] font-bold bg-rose-600 text-white">DISCONTINUED</span>}
                    <span className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-bold border ${isClosed ? 'bg-emerald-50 text-emerald-700 border-emerald-200' : 'bg-red-50 text-red-600 border-red-200'}`}>
                      {isClosed ? <CheckCircle2 size={12}/> : <Ban size={12}/>}{t.status}
                    </span>
                  </div>
                </div>
                <p className="text-sm text-gray-900"><span className="font-semibold">{t.productName}</span>{sn ? <span className="text-xs font-mono text-gray-500"> · {sn}</span> : null}</p>
                <p className="text-xs text-gray-500">
                  <span className={viewerOnly ? PII_BLUR_CLASS : ''}>
                    {viewerOnly ? maskName(t.userName || t.userEmail || 'Tamu') : (t.userName || t.userEmail || 'Tamu')}
                  </span>
                  {' · Teknisi: '}{t.agentName || (t.agentEmail ? t.agentEmail.split('@')[0] : '-')}
                </p>
                {t.issueSummary && <p className="text-xs text-gray-700 line-clamp-2">{t.issueSummary}</p>}
                {t.techNotes && <p className="text-xs text-amber-950 bg-amber-50 border border-amber-200 rounded-lg p-2 whitespace-pre-line line-clamp-4">{t.techNotes}</p>}
                <div className="flex flex-wrap gap-2 pt-1">
                  <button onClick={() => setTimesOpenId(timesOpenId === t.id ? null : t.id)} className="inline-flex items-center gap-1 text-xs font-semibold text-gray-700 border border-gray-200 px-3 min-h-[40px] rounded-xl"><Clock size={14}/> Waktu</button>
                  <a href={`/service/${t.id}`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-xs font-semibold text-black border border-gray-200 px-3 min-h-[40px] rounded-xl">Riwayat <ChevronRight size={14}/></a>
                  <a href={`/service-invoice/${t.id}`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 border border-emerald-200 px-3 min-h-[40px] rounded-xl"><Printer size={14}/> Invoice</a>
                  {scope === 'master' && (
                    <>
                      <button onClick={() => handleReopen(t)} className="inline-flex items-center gap-1 text-xs font-semibold text-blue-600 border border-blue-200 px-3 min-h-[40px] rounded-xl"><RotateCcw size={14}/> Buka Kembali</button>
                      <button onClick={() => handleDelete(t.id)} aria-label="Hapus permanen" className="text-red-500 border border-gray-200 px-3 min-h-[40px] rounded-xl"><Trash2 size={16} /></button>
                    </>
                  )}
                </div>
                {timesOpenId === t.id && <TicketStageTimes ticket={t} />}
              </div>
            );
          })}
          {paginatedTickets.length === 0 && (
            <div className="text-center py-16">
              <Archive size={36} className="mx-auto text-gray-200 mb-3" />
              <p className="text-gray-400 text-sm">{emptyText}</p>
            </div>
          )}
        </div>
        {(paginatedTickets.length > 0 || currentPage > 1) && (
          <div className="flex items-center justify-between px-6 py-4 border-t border-gray-100 shrink-0">
            <p className="text-xs font-bold text-gray-400">
              {summary}
            </p>
            <div className="flex items-center gap-2">
              <button aria-label="Halaman sebelumnya" onClick={() => setCurrentPage(p => Math.max(1, p - 1))} disabled={currentPage === 1} className="p-2 rounded-lg border border-gray-200 text-gray-500 hover:bg-gray-50 disabled:opacity-30 disabled:cursor-not-allowed transition">
                <ChevronLeft size={16} />
              </button>
              <button aria-label="Halaman berikutnya" onClick={goNext} disabled={!hasNext || isLoading} className="p-2 rounded-lg border border-gray-200 text-gray-500 hover:bg-gray-50 disabled:opacity-30 disabled:cursor-not-allowed transition">
                <ChevronRight size={16} />
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}