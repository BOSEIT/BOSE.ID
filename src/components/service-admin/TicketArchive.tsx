"use client";

import { useState, useEffect } from 'react';
import { db } from "@/lib/firebase";
import { collection, query, getDocs, where, deleteDoc, doc, updateDoc, serverTimestamp, addDoc } from 'firebase/firestore';
import { Archive, ChevronRight, Ban, Trash2, Search, CalendarDays, Download, CheckCircle2, RotateCcw, RefreshCw, ChevronLeft, FileSpreadsheet } from 'lucide-react';
import toast from 'react-hot-toast';
import { PremiumConfirm } from '@/lib/premiumAlert';
import * as XLSX from 'xlsx';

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
  const [isExportingXero, setIsExportingXero] = useState(false);
  const [currentPage, setCurrentPage] = useState(1);
  const itemsPerPage = 20;

  // [+] EFISIENSI: arsip = data historis, ga perlu realtime live-sync terus-menerus.
  // Tarik sekali saat dibuka, bisa refresh manual kalau butuh data terbaru.
  const fetchArchive = async () => {
    if (!agent) return;
    setIsLoading(true);
    try {
      // Catatan: agentEmail sengaja tetap difilter di client (bukan digabung ke query 'in'
      // di atas) supaya ga butuh composite index tambahan di Firestore.
      const q = query(collection(db, "tickets"), where("status", "in", ["Closed", "Cancelled"]));
      const snapshot = await getDocs(q);
      let data = snapshot.docs.map(document => ({ id: document.id, ...document.data() as any }));
      if (scope === 'tech') {
        data = data.filter(t => t.agentEmail === agent.email);
      }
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
    
    if (filterMonth) {
      if (!t.updatedAt) return false;
      const date = t.updatedAt.toDate ? t.updatedAt.toDate() : new Date(t.updatedAt);
      const ticketMonthStr = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
      if (ticketMonthStr !== filterMonth) return false;
    }

    if (!searchTerm) return true;
    const term = searchTerm.toLowerCase();
    return (
      t.id.toLowerCase().includes(term) ||
      t.userName?.toLowerCase().includes(term) ||
      t.userEmail?.toLowerCase().includes(term) ||
      t.productName?.toLowerCase().includes(term) ||
      (t.agentEmail && t.agentEmail.toLowerCase().includes(term))
    );
  });

  const totalPages = Math.max(1, Math.ceil(filteredTickets.length / itemsPerPage));
  const paginatedTickets = filteredTickets.slice((currentPage - 1) * itemsPerPage, currentPage * itemsPerPage);

  const handleExportExcel = () => {
    if (filteredTickets.length === 0) {
      toast.error("Tidak ada data arsip untuk diexport.");
      return;
    }

    const dataForExcel = filteredTickets.map((t, index) => ({
      "No": index + 1,
      "Ticket ID": t.id,
      "Tgl Selesai / Batal": t.updatedAt?.toDate ? t.updatedAt.toDate().toLocaleDateString('id-ID') : '-',
      "Pelanggan": t.userName || t.userEmail || 'Tamu',
      "No. Telepon": t.phone || '-',
      "Merk": t.brand || '-',
      "Perangkat": t.productName || '-',
      "Toko/Cabang": t.location || 'Pusat',
      "Keluhan Akhir": t.issueSummary || '-',
      "Kelengkapan": t.kelengkapan || '-',
      "Diagnosa Teknisi": t.techNotes || '-',
      "Teknisi Penanggung Jawab": t.agentName || (t.agentEmail ? t.agentEmail.split('@')[0] : '-'),
      "Status Akhir": t.status,
      "Garansi": t.isWarranty ? 'Ya (Claim)' : 'Tidak',
      "Total Biaya": Number(t.repairCost) || Number(t.totalCost) || Number(t.cost) || 0
    }));

    const worksheet = XLSX.utils.json_to_sheet(dataForExcel);
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, "Arsip Service");

    const wscols = [{wch: 5}, {wch: 18}, {wch: 15}, {wch: 20}, {wch: 15}, {wch: 15}, {wch: 25}, {wch: 15}, {wch: 35}, {wch: 25}, {wch: 35}, {wch: 25}, {wch: 15}, {wch: 10}, {wch: 15}];
    worksheet['!cols'] = wscols;

    const roleName = scope === 'master' ? 'Admin' : 'Teknisi';
    const fileName = `Arsip_Service_${roleName}_${activeBrandFilter}_${filterMonth || 'Semua_Waktu'}.xlsx`;
    XLSX.writeFile(workbook, fileName);
    toast.success(`Arsip Excel berhasil diunduh!`);
  };

  const DONE_STATUSES = ['Closed', 'Completed', 'Ready to Pickup', 'Shipped to Store', 'Shipped to Customer'];
  const formatXeroDate = (d: Date) => `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`;

  // Export baris per item (bukan per tiket) buat import ke XERO — satu tiket dengan
  // 3 sparepart jadi 3 baris dengan *InvoiceNumber yang sama (format bulk-invoice XERO).
  // Sumbernya semua tiket yang biayanya udah di-ACC pelanggan (costStatus Approved),
  // bukan cuma yang udah Closed/Cancelled di arsip ini — begitu di-ACC, itu udah
  // penjualan yang perlu dicatat, biarpun unitnya masih di proses perbaikan.
  const handleExportXero = async () => {
    setIsExportingXero(true);
    const toastId = toast.loading('Menyiapkan export invoice XERO...');
    try {
      const q = query(collection(db, 'tickets'), where('costStatus', '==', 'Approved'));
      const snap = await getDocs(q);
      let source = snap.docs.map(d => ({ id: d.id, ...d.data() as any }));

      if (activeBrandFilter !== 'All') source = source.filter(t => t.brand === activeBrandFilter);
      if (filterMonth) {
        source = source.filter(t => {
          const raw = t.completedAt || t.updatedAt;
          if (!raw) return false;
          const date = raw.toDate ? raw.toDate() : new Date(raw);
          const monthStr = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
          return monthStr === filterMonth;
        });
      }

      const rows: any[] = [];
      source.forEach(t => {
        const finishedRaw = t.completedAt || t.updatedAt;
        const finishedDate = finishedRaw?.toDate ? finishedRaw.toDate() : (finishedRaw ? new Date(finishedRaw) : new Date());
        const dateStr = formatXeroDate(finishedDate);
        const contactName = t.userName || t.guestName || t.userEmail || 'Pelanggan';
        const sn = t.serialNumber || t.snReference?.sn || '';
        const reference = `${t.productName || ''}${sn && sn !== 'NO-SN' && sn !== '-' ? ` - ${sn}` : ''}`;
        const statusLabel = DONE_STATUSES.includes(t.status) ? 'Completed' : 'On Progress';
        const warrantyLabel = t.isWarranty ? 'Yes' : 'No';
        const items: any[] = t.costDetails && t.costDetails.length > 0
          ? t.costDetails
          : [{ name: 'Biaya Perbaikan', price: Number(t.totalCost || t.repairCost || 0), productId: '', coaCode: '' }];

        items.forEach(item => {
          rows.push({
            '*ContactName': contactName,
            '*InvoiceNumber': t.id,
            'Reference': reference,
            '*InvoiceDate': dateStr,
            '*DueDate': dateStr,
            'InventoryItemCode': item.productId || '',
            '*Description': item.name,
            '*Quantity': 1,
            '*UnitAmount': Number(item.price) || 0,
            'Discount': 0,
            '*AccountCode': item.coaCode || '',
            '*TaxType': 'Include Tax',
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
      worksheet['!cols'] = [{ wch: 22 }, { wch: 16 }, { wch: 30 }, { wch: 12 }, { wch: 12 }, { wch: 16 }, { wch: 35 }, { wch: 10 }, { wch: 14 }, { wch: 10 }, { wch: 14 }, { wch: 14 }, { wch: 10 }, { wch: 14 }];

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
          <h1 className="text-3xl font-black uppercase tracking-widest text-black flex items-center gap-3">
             <Archive className="text-blue-600"/> Data Arsip 
             <span className="text-sm bg-gray-200 text-gray-600 px-3 py-1 rounded-full ml-2 align-middle">{scope === 'master' ? 'Master' : 'Pribadi'}</span>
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
                placeholder="Cari ID, Nama, Email, Perangkat..."
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                className="w-full pl-10 pr-4 py-2.5 bg-white border border-gray-200 rounded-xl text-xs font-bold focus:outline-none focus:border-black focus:ring-2 focus:ring-black/5 transition"
              />
           </div>

           <div className="flex items-center gap-2 bg-white px-3 py-2.5 rounded-xl border border-gray-200 w-full sm:w-auto">
              <CalendarDays size={16} className="text-gray-400" />
              <input 
                 type="month" 
                 value={filterMonth}
                 onChange={(e) => setFilterMonth(e.target.value)}
                 className="bg-transparent text-xs font-bold text-gray-700 outline-none cursor-pointer"
              />
           </div>

           <button
             onClick={handleExportExcel}
             className="w-full sm:w-auto flex justify-center items-center gap-2 bg-emerald-600 hover:bg-emerald-700 text-white px-5 py-2.5 rounded-xl text-[10px] font-bold uppercase tracking-widest transition-all active:scale-95 shrink-0"
           >
             <Download size={16} /> Export
           </button>

           {scope === 'master' && (
             <button
               onClick={handleExportXero}
               disabled={isExportingXero}
               title="Export baris invoice sparepart (per item) siap import ke XERO — mengikuti filter Merk & Bulan di atas"
               className="w-full sm:w-auto flex justify-center items-center gap-2 bg-indigo-600 hover:bg-indigo-700 text-white px-5 py-2.5 rounded-xl text-[10px] font-bold uppercase tracking-widest transition-all active:scale-95 shrink-0 disabled:opacity-50"
             >
               <FileSpreadsheet size={16} className={isExportingXero ? 'animate-pulse' : ''} /> {isExportingXero ? 'Menyiapkan...' : 'Export Invoice XERO'}
             </button>
           )}
        </div>
      </header>

      <div className="bg-white rounded-[2rem] shadow-sm border border-gray-100 flex-1 flex flex-col min-h-0 overflow-hidden">
        <div className="flex-1 overflow-auto custom-scrollbar">
          <table className="w-full text-left text-sm">
            <thead className="sticky top-0 bg-gray-50 z-10">
              <tr className="text-[10px] text-gray-400 font-black uppercase tracking-widest border-b border-gray-100">
                <th className="p-5">Ticket ID & Waktu Selesai</th>
                <th className="p-5">Pelanggan</th>
                <th className="p-5">Perangkat & Kendala</th>
                <th className="p-5">Status Akhir</th>
                {scope === 'master' && <th className="p-5">Teknisi</th>}
                <th className="p-5 text-center">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-50">
              {paginatedTickets.map(t => {
                const isClosed = t.status === 'Closed';
                const dateDone = t.updatedAt?.toDate ? t.updatedAt.toDate().toLocaleDateString('id-ID', {day: 'numeric', month: 'short', year: 'numeric'}) : '-';
                
                return (
                  <tr key={t.id} className="hover:bg-gray-50/50 transition-colors group">
                    <td className="p-5">
                       <p className="font-bold text-black">{t.id}</p>
                       <p className="text-[9px] font-bold text-gray-400 uppercase tracking-widest mt-1">{dateDone}</p>
                    </td>
                    <td className="p-5 text-gray-600 font-medium">{t.userName || t.userEmail || 'Tamu'}</td>
                    <td className="p-5">
                       <span className="font-bold text-gray-800">{t.productName}</span>
                       <div className="flex items-center gap-1.5 mt-1.5 mb-1.5">
                          {t.brand && <span className="text-[8px] font-bold text-gray-500 uppercase bg-gray-100 px-1.5 py-0.5 rounded border border-gray-200">{t.brand}</span>}
                       </div>
                       <p className="text-[10px] text-gray-500 line-clamp-1">{t.issueSummary}</p>
                    </td>
                    <td className="p-5">
                      <div className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[9px] font-extrabold uppercase tracking-widest border ${isClosed ? 'bg-emerald-50 text-emerald-700 border-emerald-200' : 'bg-red-50 text-red-600 border-red-200'}`}>
                         {isClosed ? <CheckCircle2 size={12}/> : <Ban size={12}/>}
                         {t.status}
                      </div>
                    </td>
                    {scope === 'master' && (
                      <td className="p-5 text-[11px] font-bold text-indigo-600">
                        {t.agentName || (t.agentEmail ? t.agentEmail.split('@')[0] : '-')}
                      </td>
                    )}
                    <td className="p-5 text-center">
                      <div className="flex justify-center items-center gap-2">
                        <a href={`/service/${t.id}`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-[9px] font-bold text-black border border-gray-200 px-3 py-2 rounded-xl hover:bg-black hover:text-white transition uppercase tracking-widest">
                          Riwayat <ChevronRight size={12}/>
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