"use client";

import { Fragment, useState, useEffect } from 'react';
import { db, auth } from "@/lib/firebase";
import { collection, query, getDocs, where, deleteDoc, doc, updateDoc, serverTimestamp, addDoc } from 'firebase/firestore';
import { Archive, ChevronRight, Ban, Trash2, Search, Download, CheckCircle2, RotateCcw, RefreshCw, ChevronLeft, FileSpreadsheet, Printer, Clock, Wrench } from 'lucide-react';
import toast from 'react-hot-toast';
import { PremiumConfirm } from '@/lib/premiumAlert';
import { promptRestoreCancelledTicket } from '@/lib/ticketRestore';
import * as XLSX from 'xlsx';
import TicketStageTimes from './TicketStageTimes';
import MonthPicker from './MonthPicker';
import { exportUnifiedTicketsExcel } from '@/lib/ticketExportHelper';
import { buildServiceInvoice, createdMonthKey, invoiceDateOf, isBillable, isCancelledTicket } from '@/lib/serviceBilling';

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
}

export default function TicketArchive({ agent, scope, activeBrandFilter }: TicketArchiveProps) {
  const [tickets, setTickets] = useState<any[]>([]);
  const [searchTerm, setSearchTerm] = useState('');
  const [filterMonth, setFilterMonth] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [isExportingExcel, setIsExportingExcel] = useState(false);
  const [isExportingXero, setIsExportingXero] = useState(false);
  const [currentPage, setCurrentPage] = useState(1);
  const [timesOpenId, setTimesOpenId] = useState<string | null>(null);
  const [techFilterMode, setTechFilterMode] = useState<'all' | 'mine'>('all');
  const itemsPerPage = 20;

  // [+] EFISIENSI: arsip = data historis, ga perlu realtime live-sync terus-menerus.
  // Tarik sekali saat dibuka, bisa refresh manual kalau butuh data terbaru.
  const fetchArchive = async () => {
    if (!agent) return;
    setIsLoading(true);
    try {
      // Catatan: agentEmail sengaja difilter di client supaya teknisi bisa beralih
      // antara lihat riwayat semua teknisi (buat tracking unit) dan kerjaan sendiri.
      const q = query(collection(db, "tickets"), where("status", "in", ["Closed", "Cancelled"]));
      const snapshot = await getDocs(q);
      let data = snapshot.docs.map(document => ({ id: document.id, ...document.data() as any }));
      data.sort((a, b) => (b.updatedAt?.toMillis() || 0) - (a.updatedAt?.toMillis() || 0));
      setTickets(data);
    } catch (err: any) {
      console.warn("Archive fetch error:", err.message);
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    fetchArchive();
  }, [agent, scope]);

  useEffect(() => {
    setCurrentPage(1);
  }, [searchTerm, filterMonth, activeBrandFilter]);

  const handleReopen = async (ticket: any) => {
    const id = ticket.id;
    // Tiket batal: pakai alur pulihkan (bersihin semua field batal + pilih tujuan,
    // mis. unit udah diperbaiki → langsung serah terima, bukan balik ke antrean).
    if (isCancelledTicket(ticket)) {
      if (await promptRestoreCancelledTicket(ticket, agent?.name || agent?.email || 'Admin')) {
        setTickets(prev => prev.filter(t => t.id !== id));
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
      html: `Tiket <b>${id}</b> akan diaktifkan kembali (kembali ke tahap ${targetLabel}) untuk lanjut diproses.`,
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
      setTickets(prev => prev.filter(t => t.id !== id));
      toast.success("Tiket berhasil dibuka kembali.", { id: toastId });
    } catch (error) {
      toast.error("Gagal membuka kembali tiket.", { id: toastId });
    }
  };

  const handleDelete = async (id: string) => {
    const result = await PremiumConfirm.fire({
      title: 'Hapus Permanen?',
      html: `Tiket <b>${id}</b> akan dihapus dari histori secara permanen dan tidak dapat dikembalikan.`,
      icon: 'warning',
      confirmButtonText: 'Ya, Hapus',
      cancelButtonText: 'Batal',
    });
    if (!result.isConfirmed) return;
    const toastId = toast.loading("Menghapus data tiket...");
    try {
      await deleteDoc(doc(db, "tickets", id));
      setTickets(prev => prev.filter(t => t.id !== id));
      toast.success("Tiket berhasil dihapus permanen.", { id: toastId });
    } catch (error) {
      toast.error("Gagal menghapus tiket.", { id: toastId });
    }
  };

  const filteredTickets = tickets.filter(t => {
    if (activeBrandFilter !== 'All' && t.brand !== activeBrandFilter) return false;
    if (scope === 'tech' && techFilterMode === 'mine' && t.agentEmail !== agent?.email) return false;
    
    // Bulan arsip = bulan tiket DIBUAT, bukan bulan tiket selesai atau masuk arsip.
    if (filterMonth && createdMonthKey(t) !== filterMonth) return false;

    if (!searchTerm) return true;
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
  });

  const totalPages = Math.max(1, Math.ceil(filteredTickets.length / itemsPerPage));
  const paginatedTickets = filteredTickets.slice((currentPage - 1) * itemsPerPage, currentPage * itemsPerPage);

  const formatXeroDate = (d: Date) => `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`;

  // Export baris per item (bukan per tiket) buat import ke XERO — satu tiket dengan
  // 3 sparepart jadi 3 baris dengan *InvoiceNumber yang sama (format bulk-invoice XERO).
  // Sumbernya tiket yang biayanya udah di-ACC (costStatus Approved) + tiket batal yang
  // kena cancel fee, dan CUMA yang unitnya udah selesai / dibatalkan. Dulu tiket yang
  // masih on progress ikut, dengan tanggal = updatedAt yang geser tiap ada edit — tiket
  // yang sama bisa kebawa di export beberapa bulan (dobel di XERO).
  // *InvoiceNumber = nomor invoice (bulan selesai), bukan ID tiket (bulan masuk).
  // Ngikutin isi tabel: filter bulan dibuat, merk, dan pencarian.
  const handleExportExcel = () => {
    if (filteredTickets.length === 0) { toast.error('Tidak ada data arsip untuk diexport.'); return; }
    setIsExportingExcel(true);
    try {
      exportUnifiedTicketsExcel({
        tickets: filteredTickets,
        fileName: `Arsip_Service_${activeBrandFilter === 'All' ? 'Semua_Brand' : activeBrandFilter}_${filterMonth || 'Semua_Bulan'}.xlsx`,
        sheetName: 'Arsip Tiket',
      });
      toast.success(`${filteredTickets.length} tiket berhasil diexport!`);
    } catch (err) {
      console.error(err);
      toast.error('Gagal export Excel.');
    } finally {
      setIsExportingExcel(false);
    }
  };

  const handleExportXero = async () => {
    setIsExportingXero(true);
    const toastId = toast.loading('Menyiapkan export invoice XERO...');
    try {
      // Tiket batal yang belum pernah di-ACC (mis. batal setelah penawaran ditolak) tetap
      // punya cancel fee — dulu nggak ikut ke-export sama sekali karena query cuma Approved.
      const [approvedSnap, cancelFeeSnap] = await Promise.all([
        getDocs(query(collection(db, 'tickets'), where('costStatus', '==', 'Approved'))),
        getDocs(query(collection(db, 'tickets'), where('cancelFee', '>', 0))),
      ]);
      const byId = new Map<string, any>();
      [...approvedSnap.docs, ...cancelFeeSnap.docs].forEach(d => byId.set(d.id, { id: d.id, ...d.data() as any }));
      let source = Array.from(byId.values()).filter(t => isBillable(t) && invoiceDateOf(t));

      if (activeBrandFilter !== 'All') source = source.filter(t => t.brand === activeBrandFilter);
      if (filterMonth) source = source.filter(t => createdMonthKey(t) === filterMonth);

      if (source.length === 0) {
        toast.error('Tidak ada invoice yang cocok untuk diexport.', { id: toastId });
        return;
      }

      // Pastikan semua tiket punya nomor invoice (dibuat server-side, sekali aja).
      const numRes = await fetch('/api/service/invoice-number', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${await auth.currentUser?.getIdToken() ?? ''}` },
        body: JSON.stringify({ ticketIds: source.map(t => t.id) }),
      });
      if (!numRes.ok) throw new Error('Gagal membuat nomor invoice');
      const { numbers } = await numRes.json();
      if (numbers) {
        setTickets(prev => prev.map(t => numbers[t.id] ? { ...t, invoiceNumber: numbers[t.id] } : t));
      }

      source.sort((a, b) => invoiceDateOf(a)!.getTime() - invoiceDateOf(b)!.getTime());

      const rows: any[] = [];
      source.forEach(t => {
        const finishedDate = invoiceDateOf(t)!;
        const dateStr = formatXeroDate(finishedDate);
        const invoiceNumber = numbers?.[t.id] || t.id;
        const contactName = t.userName || t.guestName || t.userEmail || 'Pelanggan';
        const sn = t.serialNumber || t.snReference?.sn || '';
        const reference = `${t.productName || ''}${sn && sn !== 'NO-SN' && sn !== '-' ? ` - ${sn}` : ''}`;
        const statusLabel = isCancelledTicket(t) ? 'Cancelled' : 'Completed';
        const warrantyLabel = t.isWarranty ? 'Yes' : 'No';
        // Baris invoice dari lib/serviceBilling (sama dengan halaman invoice & email):
        // tiket batal cuma cancel fee, tiket yang dipulihkan pakai rincian biaya terbaru.
        const inv = buildServiceInvoice(t);
        const items: any[] = inv.lines.map(l => ({ name: l.name, price: l.unitPrice, quantity: l.qty, isFree: l.isFree, productId: l.productId, coaCode: l.coaCode }));
        // Diskon nominal (costDiscount) — dulu nggak ikut ke XERO, jadi total invoice di
        // XERO lebih gede dari yang beneran dibayar pelanggan.
        if (inv.discount > 0) {
          items.push({ name: 'Diskon', price: -inv.discount, quantity: 1, productId: '', coaCode: items[0]?.coaCode || '' });
        }

        items.forEach((item: any) => {
          rows.push({
            '*ContactName': contactName,
            '*InvoiceNumber': invoiceNumber,
            'Reference': `${t.id}${reference ? ` · ${reference}` : ''}`,
            '*InvoiceDate': dateStr,
            '*DueDate': dateStr,
            'InventoryItemCode': item.productId || '',
            // Item per-item bisa gratis (checkbox Garansi di form pengajuan biaya) meski
            // tiketnya sendiri nggak full-garansi — harga tetap nilai penuh pengajuan,
            // gratisnya lewat Discount 100% (bukan UnitAmount 0) biar nilai part kecatat.
            '*Description': item.isFree ? `${item.name} (GRATIS - Garansi)` : item.name,
            '*Quantity': Number(item.quantity || item.qty || 1),
            '*UnitAmount': Number(item.price) || 0,
            'Discount': item.isFree ? 100 : 0,
            '*AccountCode': item.coaCode || '',
            '*TaxType': 'Include Tax',
            'Category': t.productCategory || '',
            'Warranty': warrantyLabel,
            'Status': statusLabel,
          });
        });
      });

      if (rows.length === 0) {
        toast.error('Tidak ada invoice yang cocok untuk diexport.', { id: toastId });
        return;
      }

      const worksheet = XLSX.utils.json_to_sheet(rows);
      const workbook = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(workbook, worksheet, 'Invoices');
      worksheet['!cols'] = [{ wch: 22 }, { wch: 16 }, { wch: 30 }, { wch: 12 }, { wch: 12 }, { wch: 16 }, { wch: 35 }, { wch: 10 }, { wch: 14 }, { wch: 10 }, { wch: 14 }, { wch: 14 }, { wch: 10 }, { wch: 10 }, { wch: 14 }];

      XLSX.writeFile(workbook, `Invoice_XERO_${activeBrandFilter}_${filterMonth || 'Semua_Waktu'}.xlsx`);
      toast.success(`${rows.length} baris invoice berhasil diexport!`, { id: toastId });
    } catch (err) {
      console.error(err);
      toast.error('Gagal export invoice XERO.', { id: toastId });
    } finally {
      setIsExportingXero(false);
    }
  };

  return (
    <div className="p-6 md:p-10 h-full flex flex-col bg-[#F8FAFC]">
      <header className="mb-8 flex flex-col md:flex-row md:items-end justify-between gap-6 shrink-0">
        <div>
          <h1 className="text-3xl font-black uppercase tracking-widest text-black flex items-center gap-3 flex-wrap">
             <Archive className="text-blue-600"/> Data Arsip 
             <span className="text-sm bg-gray-200 text-gray-600 px-3 py-1 rounded-full">{scope === 'master' ? 'Master' : 'Arsip Teknisi'}</span>
             {scope === 'tech' && (
               <div className="flex bg-gray-200 p-0.5 rounded-xl ml-1">
                 <button
                   type="button"
                   onClick={() => setTechFilterMode('all')}
                   className={`px-3 py-1 rounded-lg text-xs font-bold transition ${techFilterMode === 'all' ? 'bg-black text-white shadow-xs' : 'text-gray-600 hover:text-black'}`}
                 >
                   Semua Teknisi (Histori Unit)
                 </button>
                 <button
                   type="button"
                   onClick={() => setTechFilterMode('mine')}
                   className={`px-3 py-1 rounded-lg text-xs font-bold transition ${techFilterMode === 'mine' ? 'bg-black text-white shadow-xs' : 'text-gray-600 hover:text-black'}`}
                 >
                   Tiket Saya Saja
                 </button>
               </div>
             )}
          </h1>
          <p className="text-sm text-gray-500 mt-2 font-medium">Kumpulan histori tiket yang telah selesai atau dibatalkan.</p>
        </div>

        <div className="flex flex-col sm:flex-row items-center gap-3">
           <button onClick={fetchArchive} disabled={isLoading} title="Refresh data" className="w-full sm:w-auto bg-white hover:bg-gray-50 border border-gray-200 text-gray-600 px-4 py-2.5 rounded-xl text-xs font-black flex items-center justify-center gap-2 transition-all active:scale-95 uppercase tracking-wider disabled:opacity-50 shrink-0">
             <RefreshCw size={14} className={isLoading ? 'animate-spin' : ''}/> {isLoading ? '' : 'Refresh'}
           </button>
           <div className="relative w-full sm:w-64">
              <Search size={16} className="absolute left-4 top-1/2 -translate-y-1/2 text-gray-400" />
              <input
                type="text"
                placeholder="Cari ID, No. Invoice, Nama, Email, Perangkat, SN, atau Nominal..."
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                className="w-full pl-10 pr-4 py-2.5 bg-white border border-gray-200 rounded-xl text-xs font-bold focus:outline-none focus:border-black focus:ring-2 focus:ring-black/5 transition"
              />
           </div>

           <MonthPicker value={filterMonth} onChange={setFilterMonth} label="Tiket Dibuat" />

           {scope === 'master' && (
             <button
               onClick={handleExportExcel}
               disabled={isExportingExcel || isLoading}
               title="Export isi tabel ini ke Excel — mengikuti filter bulan dibuat, merk, dan pencarian"
               className="w-full sm:w-auto flex justify-center items-center gap-2 bg-emerald-600 hover:bg-emerald-700 text-white px-5 py-2.5 rounded-xl text-[10px] font-bold uppercase tracking-widest transition-all active:scale-95 shrink-0 disabled:opacity-50"
             >
               <Download size={16} /> Export Excel ({filteredTickets.length})
             </button>
           )}

           {scope === 'master' && (
             <button
               onClick={handleExportXero}
               disabled={isExportingXero}
               title="Export baris invoice sparepart (per item) siap import ke XERO — mengikuti filter Merk & Bulan Tiket Dibuat di atas"
               className="w-full sm:w-auto flex justify-center items-center gap-2 bg-indigo-600 hover:bg-indigo-700 text-white px-5 py-2.5 rounded-xl text-[10px] font-bold uppercase tracking-widest transition-all active:scale-95 shrink-0 disabled:opacity-50"
             >
               <FileSpreadsheet size={16} /> {isExportingXero ? 'Menyiapkan...' : 'Export Invoice XERO'}
             </button>
           )}
        </div>
      </header>

      <div className="bg-white rounded-[2rem] shadow-sm border border-gray-100 flex-1 flex flex-col min-h-0 overflow-hidden">
        <div className="flex-1 overflow-auto custom-scrollbar">
          <table className="w-full text-left text-sm">
            <thead className="sticky top-0 bg-gray-50 z-10">
              <tr className="text-[10px] text-gray-400 font-black uppercase tracking-widest border-b border-gray-100">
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
                         <p className="text-[10px] font-bold font-mono text-emerald-700 mt-0.5" title="No. Invoice">{t.invoiceNumber}</p>
                       )}
                       <div className="text-[9px] text-gray-400 mt-1 space-y-0.5 font-medium">
                         <p><span className="font-bold text-gray-500">Dibuat:</span> {dateCreated}</p>
                         <p><span className="font-bold text-gray-500">Selesai:</span> {dateDone}</p>
                       </div>
                    </td>
                    <td className="p-5 text-gray-600 font-medium">{t.userName || t.userEmail || 'Tamu'}</td>
                    <td className="p-5">
                       <span className="font-bold text-gray-900 block">{t.productName}</span>
                       <div className="flex items-center gap-1.5 mt-1 mb-1.5 flex-wrap">
                          {t.brand && <span className="text-[8px] font-bold text-gray-500 uppercase bg-gray-100 px-1.5 py-0.5 rounded border border-gray-200">{t.brand}</span>}
                          {(t.serialNumber && t.serialNumber !== '-') || t.snReference?.sn ? (
                            <span className="text-[9px] font-bold font-mono text-gray-700 bg-gray-100 px-1.5 py-0.5 rounded border border-gray-200">
                              SN: {t.serialNumber && t.serialNumber !== '-' ? t.serialNumber : t.snReference?.sn}
                            </span>
                          ) : (
                            <span className="text-[9px] text-gray-400 font-mono">SN: —</span>
                          )}
                       </div>
                    </td>
                    <td className="p-5 max-w-sm">
                       {t.issueSummary && (
                         <div className="mb-1.5">
                           <span className="text-[8px] font-black uppercase tracking-wider text-gray-400 block">Kendala Awal:</span>
                           <p className="text-xs text-gray-700 font-medium line-clamp-2">{t.issueSummary}</p>
                         </div>
                       )}
                       {t.techNotes && (
                         <div className="bg-amber-50/90 border border-amber-200 rounded-lg p-2 mt-1">
                           <span className="text-[8px] font-black uppercase tracking-wider text-amber-700 flex items-center gap-1">
                             <Wrench size={10} /> Tindakan / Diagnosa:
                           </span>
                           <p className="text-xs text-amber-950 font-medium whitespace-pre-line mt-0.5">{t.techNotes}</p>
                         </div>
                       )}
                       {((t.partApprovedItems && t.partApprovedItems.length > 0) || (t.neededSpareparts && t.neededSpareparts.length > 0)) && (
                         <div className="mt-1.5 flex flex-wrap gap-1">
                           {(t.partApprovedItems || t.neededSpareparts || []).map((p: any, idx: number) => (
                             <span key={idx} className="text-[8px] font-bold bg-gray-100 text-gray-700 border border-gray-200 px-1.5 py-0.5 rounded">
                               Part: {p.name} {p.qty ? `x${p.qty}` : ''}
                             </span>
                           ))}
                         </div>
                       )}
                    </td>
                    <td className="p-5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <div className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[9px] font-extrabold uppercase tracking-widest border ${isClosed ? 'bg-emerald-50 text-emerald-700 border-emerald-200' : 'bg-red-50 text-red-600 border-red-200'}`}>
                           {isClosed ? <CheckCircle2 size={12}/> : <Ban size={12}/>}
                           {t.status}
                        </div>
                        {t.isWarranty && (
                          <span className="inline-flex items-center px-2 py-1 rounded-lg text-[8px] font-black uppercase tracking-widest bg-amber-50 text-amber-600 border border-amber-200">
                            Garansi
                          </span>
                        )}
                        {t.isExchange && (
                          <span className="inline-flex items-center px-2 py-1 rounded-lg text-[8px] font-black uppercase tracking-widest bg-blue-50 text-blue-600 border border-blue-200">
                            Tukar Baru
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="p-5 text-[11px] font-bold text-indigo-600">
                      {t.agentName || (t.agentEmail ? t.agentEmail.split('@')[0] : '-')}
                    </td>
                    <td className="p-5 text-center">
                      <div className="flex justify-center items-center gap-2">
                        <button onClick={() => setTimesOpenId(timesOpenId === t.id ? null : t.id)} className="inline-flex items-center gap-1 text-[9px] font-bold text-gray-600 bg-white border border-gray-200 hover:border-black hover:text-black px-3 py-1.5 rounded-lg uppercase tracking-widest transition">
                          <Clock size={12}/> Waktu
                        </button>
                        <a href={`/service/${t.id}`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-[9px] font-bold text-black border border-gray-200 px-3 py-2 rounded-xl hover:bg-black hover:text-white transition uppercase tracking-widest">
                          Riwayat <ChevronRight size={12}/>
                        </a>
                        <a href={`/service-invoice/${t.id}`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-[9px] font-bold text-emerald-700 border border-emerald-200 px-3 py-2 rounded-xl hover:bg-emerald-600 hover:text-white transition uppercase tracking-widest" title="Cetak ulang invoice">
                          <Printer size={12}/> Invoice
                        </a>
                        {scope === 'master' && (
                          <>
                            <button onClick={() => handleReopen(t)} className="inline-flex items-center gap-1 text-[9px] font-bold text-blue-600 border border-blue-200 px-3 py-2 rounded-xl hover:bg-blue-600 hover:text-white transition uppercase tracking-widest" title="Buka Kembali Tiket">
                              <RotateCcw size={12}/> Buka Kembali
                            </button>
                            <button onClick={() => handleDelete(t.id)} className="text-red-400 hover:text-red-600 bg-white border border-gray-200 hover:border-red-200 p-2 rounded-xl transition" title="Hapus Permanen">
                              <Trash2 size={14} />
                            </button>
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                  {timesOpenId === t.id && (
                    <tr className="bg-gray-50/60">
                      <td colSpan={scope === 'master' ? 6 : 5} className="px-5 py-4">
                        <div className="max-w-xl ml-auto"><TicketStageTimes ticket={t} /></div>
                      </td>
                    </tr>
                  )}
                  </Fragment>
                )
              })}
              {filteredTickets.length === 0 && (
                <tr>
                  <td colSpan={scope === 'master' ? 6 : 5} className="text-center py-20">
                    <Archive size={40} className="mx-auto text-gray-200 mb-4" />
                    <p className="text-gray-400 text-xs font-bold uppercase tracking-widest">Tidak ada data arsip yang cocok.</p>
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        {filteredTickets.length > 0 && (
          <div className="flex items-center justify-between px-6 py-4 border-t border-gray-100 shrink-0">
            <p className="text-[10px] font-bold text-gray-400 uppercase tracking-widest">
              {filteredTickets.length} tiket &middot; Halaman {currentPage} / {totalPages}
            </p>
            <div className="flex items-center gap-2">
              <button onClick={() => setCurrentPage(p => Math.max(1, p - 1))} disabled={currentPage === 1} className="p-2 rounded-lg border border-gray-200 text-gray-500 hover:bg-gray-50 disabled:opacity-30 disabled:cursor-not-allowed transition">
                <ChevronLeft size={16} />
              </button>
              <button onClick={() => setCurrentPage(p => Math.min(totalPages, p + 1))} disabled={currentPage === totalPages} className="p-2 rounded-lg border border-gray-200 text-gray-500 hover:bg-gray-50 disabled:opacity-30 disabled:cursor-not-allowed transition">
                <ChevronRight size={16} />
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}