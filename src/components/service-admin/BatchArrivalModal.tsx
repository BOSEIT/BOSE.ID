"use client";

import EnterSearchInput from '@/components/admin/EnterSearchInput';
import { useState, useMemo } from 'react';
import { db, storage, auth } from '@/lib/firebase';
import { doc, updateDoc, serverTimestamp, addDoc, collection, query, where, getDocs } from 'firebase/firestore';
import { ref as storageRef, uploadBytes, getDownloadURL } from 'firebase/storage';
import { X, Package, CheckCircle2, AlertTriangle, Search, Barcode, Store, Upload, CheckSquare, Square, FileText, Calendar, Clock, ArrowDownUp } from 'lucide-react';
import toast from 'react-hot-toast';
import { PremiumConfirm } from '@/lib/premiumAlert';
import { buildHandoffSignal } from '@/lib/ticketHandoff';

interface BatchArrivalModalProps {
  isOpen: boolean;
  onClose: () => void;
  tickets: any[];
  stores: Array<{ id: string; name?: string }>;
  agent: any;
}

export default function BatchArrivalModal({
  isOpen,
  onClose,
  tickets,
  stores,
  agent
}: BatchArrivalModalProps) {
  const [selectedStore, setSelectedStore] = useState<string>('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [barcodeInput, setBarcodeInput] = useState('');
  const [checkedTicketIds, setCheckedTicketIds] = useState<Record<string, boolean>>({});
  const [arrivalNotes, setArrivalNotes] = useState<Record<string, string>>({});
  const [photoFiles, setPhotoFiles] = useState<Record<string, File>>({});
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [sortBy, setSortBy] = useState<'longest' | 'newest'>('longest'); // Default: urutkan yang paling lama di jalan di atas!

  // Format tanggal dan jam pembuatan tiket
  const formatDateTime = (timestamp: any) => {
    if (!timestamp) return '-';
    const d = timestamp.toDate ? timestamp.toDate() : new Date(timestamp);
    if (isNaN(d.getTime())) return '-';
    return d.toLocaleString('id-ID', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit'
    }) + ' WIB';
  };

  // Hitung durasi waktu yang sudah berjalan sejak tiket dibuat / dikirim
  const getElapsedTransitInfo = (createdAt: any, shippedAt?: any) => {
    // Utamakan shippedAt jika ada, fallback ke createdAt
    const refTs = shippedAt || createdAt;
    if (!refTs) return { text: '-', isOverdue: false, isWarning: false, totalHours: 0 };
    const ms = typeof refTs === 'string'
      ? new Date(refTs).getTime()
      : (refTs.toDate ? refTs.toDate().getTime() : (refTs.toMillis ? refTs.toMillis() : new Date(refTs).getTime()));
    if (isNaN(ms)) return { text: '-', isOverdue: false, isWarning: false, totalHours: 0 };

    const diffMs = Math.max(0, Date.now() - ms);
    const diffMins = Math.floor(diffMs / 60000);
    const diffHours = Math.floor(diffMins / 60);
    const diffDays = Math.floor(diffHours / 24);
    const remHours = diffHours % 24;

    let text = '';
    if (diffDays > 0) {
      text = remHours > 0 ? `${diffDays} hari ${remHours} jam` : `${diffDays} hari`;
    } else if (diffHours > 0) {
      const remMins = diffMins % 60;
      text = remMins > 0 ? `${diffHours} jam ${remMins} mnt` : `${diffHours} jam`;
    } else if (diffMins > 0) {
      text = `${diffMins} menit`;
    } else {
      text = 'Baru saja';
    }

    const isOverdue = diffHours >= 72; // > 3 hari
    const isWarning = diffHours >= 48 && diffHours < 72; // 2 - 3 hari

    return {
      text,
      isOverdue,
      isWarning,
      totalHours: diffHours
    };
  };

  // Filter tiket yang sedang dalam transit menuju pusat
  const inTransitTickets = useMemo(() => {
    return tickets.filter(t => t.status === 'In Transit to Center');
  }, [tickets]);

  // Filter & sortir berdasarkan toko asal, pencarian, dan durasi transit
  const filteredTickets = useMemo(() => {
    const list = inTransitTickets.filter(t => {
      const matchStore = selectedStore === 'ALL' || (t.location === selectedStore || t.originStore === selectedStore);
      if (!matchStore) return false;

      if (!searchQuery.trim()) return true;
      const q = searchQuery.toLowerCase().trim();
      const qNoDash = q.replace(/-/g, '');
      const inv = (t.invoiceNumber || '').toLowerCase();
      const matchId = t.id?.toLowerCase().includes(q) || (inv && (inv.includes(q) || (qNoDash && inv.replace(/-/g, '').includes(qNoDash)))) || t.linkedOrderId?.toLowerCase().includes(q) || t.orderId?.toLowerCase().includes(q);
      const matchName = t.productName?.toLowerCase().includes(q) || t.userName?.toLowerCase().includes(q);
      const matchSN = t.serialNumber?.toLowerCase().includes(q);
      return matchId || matchName || matchSN;
    });

    return [...list].sort((a, b) => {
      const getMs = (t: any) => {
        const ts = t.deviceShippedAt || t.inTransitAt || t.createdAt;
        if (!ts) return 0;
        return ts.toDate ? ts.toDate().getTime() : (typeof ts === 'string' ? new Date(ts).getTime() : (ts.toMillis ? ts.toMillis() : new Date(ts).getTime()));
      };
      const timeA = getMs(a);
      const timeB = getMs(b);

      if (sortBy === 'longest') {
        // Terlama di jalan (timestamp terkecil/paling lampau) di urutan paling atas
        return timeA - timeB;
      } else {
        // Terbaru dibuat di atas
        return timeB - timeA;
      }
    });
  }, [inTransitTickets, selectedStore, searchQuery, sortBy]);

  // Hitung jumlah paket transit yang kritis (> 3 hari / 72 jam)
  const overdueCount = useMemo(() => {
    return inTransitTickets.filter(t => {
      const ts = t.deviceShippedAt || t.inTransitAt || t.createdAt;
      if (!ts) return false;
      const ms = ts.toDate ? ts.toDate().getTime() : (typeof ts === 'string' ? new Date(ts).getTime() : 0);
      return (Date.now() - ms) > 72 * 3600 * 1000;
    }).length;
  }, [inTransitTickets]);

  if (!isOpen) return null;

  const handleToggleCheck = (ticketId: string) => {
    setCheckedTicketIds(prev => ({
      ...prev,
      [ticketId]: !prev[ticketId]
    }));
  };

  const handleSelectAllFiltered = (selectAll: boolean) => {
    const next: Record<string, boolean> = { ...checkedTicketIds };
    filteredTickets.forEach(t => {
      next[t.id] = selectAll;
    });
    setCheckedTicketIds(next);
  };

  const handleBarcodeSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const code = barcodeInput.trim().toLowerCase();
    if (!code) return;

    // Cari tiket yang cocok dengan ID atau SN
    const match = inTransitTickets.find(t =>
      t.id.toLowerCase() === code ||
      t.id.toLowerCase().slice(0, 8) === code ||
      (t.serialNumber && t.serialNumber.toLowerCase() === code)
    );

    if (match) {
      setCheckedTicketIds(prev => ({ ...prev, [match.id]: true }));
      toast.success(`Unit ${match.productName} (#${match.id.slice(0, 8)}) berhasil diceklis!`);
      setBarcodeInput('');
    } else {
      toast.error('Barcode / ID tiket tidak ditemukan di daftar transit.');
    }
  };

  const checkedCount = Object.keys(checkedTicketIds).filter(id => checkedTicketIds[id]).length;
  const totalInTransit = inTransitTickets.length;
  const uncheckedInFilter = filteredTickets.filter(t => !checkedTicketIds[t.id]);

  const handleProcessArrival = async () => {
    const ticketsToReceive = inTransitTickets.filter(t => checkedTicketIds[t.id]);
    if (ticketsToReceive.length === 0) {
      toast.error('Pilih minimal 1 unit yang telah diterima secara fisik.');
      return;
    }

    // Peringatan jika ada selisih unit dalam toko yang sama (anti barang hilang)
    if (uncheckedInFilter.length > 0 && selectedStore !== 'ALL') {
      const res = await PremiumConfirm.fire({
        title: 'Ada selisih paket',
        html: `Ada <b>${uncheckedInFilter.length} unit</b> dari cabang ini yang belum dicentang.<br/><br/>Apakah paket memang kurang atau ada barang yang belum sampai? Unit yang tidak dicentang tetap berstatus "In Transit to Center".`,
        icon: 'warning',
        confirmButtonText: 'Ya, lanjutkan',
        cancelButtonText: 'Kembali',
      });
      if (!res.isConfirmed) return;
    }

    setIsSubmitting(true);
    const toastId = toast.loading(`Memproses penerimaan ${ticketsToReceive.length} unit...`);

    try {
      const receiverName = agent?.name || agent?.email || 'Front Desk Pusat';

      for (const t of ticketsToReceive) {
        let photoUrl = '';
        if (photoFiles[t.id]) {
          try {
            const pRef = storageRef(storage, `ticket_arrival/${t.id}/${Date.now()}_${photoFiles[t.id].name}`);
            const snap = await uploadBytes(pRef, photoFiles[t.id]);
            photoUrl = await getDownloadURL(snap.ref);
          } catch (err) {
            console.error('Error upload photo arrival:', err);
          }
        }

        const note = arrivalNotes[t.id]?.trim();

        // Update status tiket ke antrean teknisi (In Queue)
        await updateDoc(doc(db, 'tickets', t.id), {
          status: 'In Queue',
          inQueueAt: serverTimestamp(),
          receivedAt: serverTimestamp(),
          receivedBy: receiverName,
          arrivalNote: note || null,
          arrivalPhotoUrl: photoUrl || null,
          ...buildHandoffSignal({
            target: 'TECH',
            byRole: 'ADMIN',
            byName: receiverName,
            note: 'Paket cabang tiba · Masuk antrean',
            timestampValue: serverTimestamp(),
          }),
          updatedAt: serverTimestamp(),
          unreadCustomer: true,
          lastMessage: `Perangkat Anda (${t.productName}) telah diterima di Service Center Pusat dan menunggu antrean pengecekan teknisi.`
        });

        // Kirim notifikasi chat ke pelanggan & chatroom toko
        await addDoc(collection(db, `tickets/${t.id}/messages`), {
          text: `📦 Halo ${t.userName || 'Pelanggan'}! Perangkat Anda (${t.productName}) telah tiba di Service Center Pusat dan saat ini berada di Area Service (menunggu antrean pengecekan teknisi). Kami akan segera mengabarkan perkembangan diagnosanya!${note ? `\n\nCatatan penerimaan fisik: ${note}` : ''}`,
          senderId: 'system',
          senderName: 'Sistem Penerimaan Paket',
          isSystem: true,
          createdAt: serverTimestamp()
        });

        // Catat log audit tiket
        await addDoc(collection(db, `tickets/${t.id}/logs`), {
          text: `Penerimaan Paket Cabang: Unit diterima fisik di Service Center Pusat oleh ${receiverName}. Status berubah ke In Queue.${note ? ` Catatan: "${note}".` : ''}`,
          createdAt: serverTimestamp()
        });

        // Kirim email notifikasi ke Customer & Toko Cabang
        try {
          const authToken = await auth.currentUser?.getIdToken() ?? '';
          let branchStaffEmail = t.storeStaffEmail || '';
          const storeObj = stores.find((s: any) => s.id === t.location || s.id === t.originStore);
          const storeNameLabel = storeObj?.name || t.location || t.originStore || '';

          if (!branchStaffEmail && (t.originStore || t.location)) {
            try {
              const storeIdToLookup = t.originStore || t.location;
              const qStaff = query(collection(db, "users"), where("storeId", "==", storeIdToLookup));
              const staffDocs = await getDocs(qStaff);
              const foundEmails = staffDocs.docs.map(d => d.data().email).filter(Boolean);
              if (foundEmails.length > 0) branchStaffEmail = foundEmails[0];
            } catch (errStaff) {
              console.warn("Lookup staff error:", errStaff);
            }
          }

          // 1. Kirim Email Notifikasi ke Customer jika email valid
          if (t.userEmail && !t.userEmail.endsWith('.local')) {
            fetch('/api/send-service-email', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${authToken}` },
              body: JSON.stringify({
                email: t.userEmail,
                ticketId: t.id,
                action: 'DEVICE_ARRIVED',
                customerName: t.userName,
                productName: t.productName,
                brand: t.brand,
                pin: t.trackingPin,
                storeName: storeNameLabel,
                storeStaffEmail: branchStaffEmail || undefined,
                receivedByName: receiverName
              })
            }).catch(errEmail => console.error('Error send customer email:', errEmail));
          }

          // 2. Kirim Email Konfirmasi ke Staff Toko Cabang Pengirim
          if (branchStaffEmail) {
            fetch('/api/send-service-email', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${authToken}` },
              body: JSON.stringify({
                email: branchStaffEmail,
                ticketId: t.id,
                action: 'STORE_STAFF_UNIT_ARRIVED',
                customerName: t.userName,
                productName: t.productName,
                brand: t.brand,
                serialNumber: t.serialNumber,
                issue: t.issueSummary || t.issue,
                storeName: storeNameLabel,
                receivedByName: receiverName
              })
            }).catch(errStaffEmail => console.error('Error send branch staff email:', errStaffEmail));
          }
        } catch (errNotification) {
          console.warn('Error sending arrival emails:', errNotification);
        }
      }

      toast.success(`Berhasil menerima ${ticketsToReceive.length} unit ke antrean teknisi!`, { id: toastId });
      setCheckedTicketIds({});
      setArrivalNotes({});
      setPhotoFiles({});
      onClose();
    } catch (err: any) {
      console.error('Error batch arrival:', err);
      toast.error('Gagal memproses penerimaan unit: ' + (err.message || 'Error'), { id: toastId });
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-5 bg-black/60 backdrop-blur-sm animate-in fade-in duration-200">
      <div className="bg-white w-full max-w-4xl max-h-[92vh] rounded-3xl shadow-2xl border border-gray-100 flex flex-col overflow-hidden">
        {/* Header Modal */}
        <div className="p-4 sm:p-6 border-b border-gray-100 flex items-center justify-between shrink-0 bg-slate-50/70">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-indigo-600 text-white flex items-center justify-center shadow-md shadow-indigo-600/20">
              <Package size={20} />
            </div>
            <div>
              <h2 className="text-base sm:text-lg font-black text-gray-900 flex items-center gap-2 flex-wrap">
                Penerimaan Paket Cabang / Ekspedisi
                <span className="text-xs font-bold px-2.5 py-0.5 rounded-full bg-indigo-100 text-indigo-700">
                  {totalInTransit} Unit Transit
                </span>
                {overdueCount > 0 && (
                  <span className="text-xs font-bold px-2 py-0.5 rounded-full bg-rose-100 text-rose-700 border border-rose-200 flex items-center gap-1">
                    ⚠️ {overdueCount} Paket &gt; 3 Hari di Jalan
                  </span>
                )}
              </h2>
              <p className="text-xs text-gray-500 font-medium">
                Verifikasi fisik kedatangan unit dari toko cabang ke Service Center Pusat
              </p>
            </div>
          </div>
          <button aria-label="Tutup"
            type="button"
            onClick={onClose}
            className="w-9 h-9 rounded-xl hover:bg-gray-200/60 text-gray-400 hover:text-black flex items-center justify-center transition"
          >
            <X size={18} />
          </button>
        </div>

        {/* Filter Bar & Barcode Scan */}
        <div className="p-3 sm:p-4 bg-white border-b border-gray-100 flex flex-wrap items-center gap-2.5 shrink-0">
          {/* Toko Filter */}
          <div className="flex items-center gap-1.5 shrink-0">
            <Store size={14} className="text-gray-400" />
            <select
              value={selectedStore}
              onChange={(e) => setSelectedStore(e.target.value)}
              className="px-2.5 py-1.5 bg-gray-50 border border-gray-200 rounded-xl text-xs font-bold text-gray-700 focus:outline-none focus:border-indigo-600"
            >
              <option value="ALL">Semua Cabang Toko</option>
              {stores.map(s => (
                <option key={s.id} value={s.id}>{s.name || s.id}</option>
              ))}
            </select>
          </div>

          {/* Cari Manual */}
          <div className="relative flex-1 min-w-[180px]">
            <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
            <EnterSearchInput
              placeholder="Cari ID tiket / nama / SN ↵"
              value={searchQuery}
              onSearch={(term) => setSearchQuery(term)}
              className="w-full pl-8 pr-3 py-1.5 bg-gray-50 border border-gray-200 rounded-xl text-xs font-medium focus:outline-none focus:border-indigo-600"
            />
          </div>

          {/* Urutkan / Sort Filter */}
          <div className="flex items-center gap-1.5 shrink-0">
            <ArrowDownUp size={13} className="text-gray-400" />
            <select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as any)}
              className="px-2.5 py-1.5 bg-gray-50 border border-gray-200 rounded-xl text-xs font-bold text-gray-700 focus:outline-none focus:border-indigo-600"
            >
              <option value="longest">⏱️ Urut: Terlama di Jalan</option>
              <option value="newest">🆕 Urut: Terbaru Dibuat</option>
            </select>
          </div>

          {/* Barcode Scanner / Input Input Cepat (Opsional) */}
          <form onSubmit={handleBarcodeSubmit} className="flex items-center gap-1.5 shrink-0">
            <div className="relative w-44">
              <Barcode size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-indigo-500" />
              <input
                type="text"
                placeholder="Scan / Ketik SN..."
                value={barcodeInput}
                onChange={(e) => setBarcodeInput(e.target.value)}
                className="w-full pl-8 pr-2 py-1.5 bg-indigo-50/50 border border-indigo-200 rounded-xl text-xs font-mono font-bold text-indigo-950 focus:outline-none focus:border-indigo-600 placeholder:text-indigo-300"
              />
            </div>
            <button
              type="submit"
              className="px-2.5 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-bold transition shadow-xs"
            >
              Ceklis
            </button>
          </form>

          {/* Quick toggle all */}
          <div className="flex items-center gap-1 shrink-0 ml-auto">
            <button
              type="button"
              onClick={() => handleSelectAllFiltered(true)}
              className="px-2.5 py-1 bg-gray-100 hover:bg-gray-200 rounded-lg text-[10px] font-bold text-gray-700 transition"
            >
              Pilih Semua ({filteredTickets.length})
            </button>
            <button
              type="button"
              onClick={() => handleSelectAllFiltered(false)}
              className="px-2 py-1 hover:bg-gray-100 rounded-lg text-[10px] font-bold text-gray-500 transition"
            >
              Reset
            </button>
          </div>
        </div>

        {/* Warning Discrepancy Alert */}
        {selectedStore !== 'ALL' && uncheckedInFilter.length > 0 && checkedCount > 0 && (
          <div className="px-4 py-2 bg-amber-50 border-b border-amber-200 flex items-center gap-2 text-xs text-amber-800 font-semibold shrink-0">
            <AlertTriangle size={15} className="text-amber-600 shrink-0" />
            <span>
              Perhatian: Masih ada <strong>{uncheckedInFilter.length} unit</strong> dari cabang ini yang belum diceklis. Pastikan paket tidak ada yang tertinggal atau tercecer di ekspedisi.
            </span>
          </div>
        )}

        {/* Daftar Tiket Transit */}
        <div className="flex-1 overflow-y-auto p-3 sm:p-5 space-y-2.5 custom-scrollbar bg-slate-50/40">
          {filteredTickets.length === 0 ? (
            <div className="text-center py-16 text-gray-400">
              <Package size={36} className="mx-auto mb-2 opacity-40 text-gray-400" />
              <p className="text-xs font-bold uppercase tracking-wider">
                {inTransitTickets.length === 0
                  ? 'Tidak ada unit dalam perjalanan transit'
                  : 'Tidak ada unit yang cocok dengan filter'}
              </p>
            </div>
          ) : (
            filteredTickets.map(t => {
              const isChecked = !!checkedTicketIds[t.id];
              return (
                <div
                  key={t.id}
                  onClick={() => handleToggleCheck(t.id)}
                  className={`p-3.5 rounded-2xl border transition-all cursor-pointer flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 ${
                    isChecked
                      ? 'bg-indigo-50/70 border-indigo-300 ring-2 ring-indigo-500/20 shadow-xs'
                      : 'bg-white border-gray-200/80 hover:border-gray-300'
                  }`}
                >
                  {/* Left: Checkbox & Product Info */}
                  <div className="flex items-start gap-3 min-w-0 flex-1">
                    <button
                      type="button"
                      onClick={(e) => { e.stopPropagation(); handleToggleCheck(t.id); }}
                      className="mt-0.5 text-indigo-600 shrink-0"
                    >
                      {isChecked ? <CheckSquare size={20} /> : <Square size={20} className="text-gray-300" />}
                    </button>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-mono text-[10px] font-black text-gray-400">#{t.id.slice(0, 10)}</span>
                        <span className="font-black text-xs text-gray-900 truncate">{t.productName}</span>
                        {t.location && (
                          <span className="text-[10px] font-bold px-2 py-0.2 rounded-md bg-gray-100 text-gray-600">
                            📍 {stores.find(s => s.id === t.location)?.name || t.location}
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-2 text-[11px] text-gray-500 font-medium mt-1 flex-wrap">
                        <span>Customer: <strong className="text-gray-800">{t.userName || 'Walk-In'}</strong></span>
                        {t.serialNumber && t.serialNumber !== '-' && (
                          <>
                            <span>·</span>
                            <span className="font-mono text-gray-500">SN: {t.serialNumber}</span>
                          </>
                        )}
                        {t.kelengkapan && (
                          <>
                            <span>·</span>
                            <span className="text-amber-700 bg-amber-50 px-1.5 py-0.2 rounded text-[10px] font-bold">
                              Kelengkapan: {t.kelengkapan}
                            </span>
                          </>
                        )}
                      </div>

                      {/* [+] WAKTU TIKET DIBUAT & DURASI BERJALAN SAMPAI KE SERVICE CENTER */}
                      {(() => {
                        const elapsed = getElapsedTransitInfo(t.createdAt, t.deviceShippedAt || t.inTransitAt);
                        return (
                          <div className="mt-2.5 flex items-center gap-2 flex-wrap">
                            {/* Chip Waktu Tiket Dibuat */}
                            <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-100 border border-slate-200/90 text-[11px] text-gray-700 font-medium shadow-2xs">
                              <Calendar size={12} className="text-slate-500" />
                              <span>Tiket Dibuat: <strong className="text-gray-900 font-bold">{formatDateTime(t.createdAt)}</strong></span>
                            </div>

                            {/* Chip Berapa Lama Berjalan */}
                            <div className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-bold border shadow-2xs transition ${
                              elapsed.isOverdue
                                ? 'bg-rose-50 text-rose-700 border-rose-300 ring-1 ring-rose-400/30'
                                : elapsed.isWarning
                                ? 'bg-amber-50 text-amber-800 border-amber-300'
                                : 'bg-indigo-50 text-indigo-700 border-indigo-200'
                            }`}>
                              <Clock size={12} className={elapsed.isOverdue ? 'text-rose-600' : elapsed.isWarning ? 'text-amber-600' : 'text-indigo-600'} />
                              <span>
                                {elapsed.isOverdue ? '⚠️ Transit Kritis: ' : elapsed.isWarning ? '⏳ Transit Cukup Lama: ' : '⏱️ Berjalan: '}
                                <strong className="font-black underline decoration-dotted">{elapsed.text}</strong>
                              </span>
                            </div>

                            {/* Waktu Kirim Cabang (jika ada timestamp spesifik saat klik kirim ke pusat) */}
                            {t.deviceShippedAt && (
                              <span className="text-[10px] text-gray-400 font-medium">
                                (Kirim cabang: {formatDateTime(t.deviceShippedAt)})
                              </span>
                            )}
                          </div>
                        );
                      })()}
                    </div>
                  </div>

                  {/* Right: Checklist kondisi, catatan, dan foto opsional */}
                  <div
                    onClick={(e) => e.stopPropagation()}
                    className="flex flex-wrap items-center gap-2 w-full sm:w-auto shrink-0 pt-2 sm:pt-0 border-t sm:border-t-0 border-gray-100"
                  >
                    {/* Input catatan kondisi */}
                    <div className="relative">
                      <input
                        type="text"
                        placeholder="Catatan fisik (opsional)..."
                        value={arrivalNotes[t.id] || ''}
                        onChange={(e) => {
                          const val = e.target.value;
                          setArrivalNotes(prev => ({ ...prev, [t.id]: val }));
                          if (val && !checkedTicketIds[t.id]) {
                            setCheckedTicketIds(prev => ({ ...prev, [t.id]: true }));
                          }
                        }}
                        className="px-2.5 py-1 text-xs bg-white border border-gray-200 rounded-xl w-48 sm:w-56 focus:outline-none focus:border-indigo-600"
                      />
                    </div>

                    {/* Upload foto paket (opsional) */}
                    <label
                      title="Upload foto paket / unit saat tiba (opsional)"
                      className={`px-2.5 py-1 text-xs rounded-xl border flex items-center gap-1 cursor-pointer transition ${
                        photoFiles[t.id]
                          ? 'bg-emerald-50 text-emerald-700 border-emerald-300 font-bold'
                          : 'bg-gray-50 text-gray-500 border-gray-200 hover:bg-gray-100'
                      }`}
                    >
                      <Upload size={12} />
                      <span className="text-[10px] font-bold">
                        {photoFiles[t.id] ? 'Foto ✓' : '+ Foto'}
                      </span>
                      <input
                        type="file"
                        accept="image/*"
                        className="hidden"
                        onChange={(e) => {
                          const file = e.target.files?.[0];
                          if (file) {
                            setPhotoFiles(prev => ({ ...prev, [t.id]: file }));
                            setCheckedTicketIds(prev => ({ ...prev, [t.id]: true }));
                          }
                        }}
                      />
                    </label>
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Modal Footer */}
        <div className="p-4 sm:p-5 bg-white border-t border-gray-100 flex flex-col sm:flex-row items-center justify-between gap-3 shrink-0">
          <div className="text-xs text-gray-500 font-medium">
            Terpilih: <strong className="text-indigo-600 font-black text-sm">{checkedCount}</strong> dari {filteredTickets.length} unit
            {checkedCount > 0 && (
              <span className="text-gray-400 ml-2">
                (Akan otomatis diubah ke status <strong className="text-gray-700">In Queue / Antrean Teknisi</strong> dan dikirimkan notifikasi chat)
              </span>
            )}
          </div>

          <div className="flex items-center gap-2 w-full sm:w-auto">
            <button
              type="button"
              onClick={onClose}
              disabled={isSubmitting}
              className="px-4 py-2 bg-gray-100 hover:bg-gray-200 text-gray-700 rounded-xl text-xs font-bold transition flex-1 sm:flex-initial"
            >
              Batal
            </button>
            <button
              type="button"
              onClick={handleProcessArrival}
              disabled={isSubmitting || checkedCount === 0}
              className="px-5 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-black uppercase tracking-wider transition shadow-md shadow-indigo-600/20 disabled:opacity-50 flex items-center justify-center gap-2 flex-1 sm:flex-initial cursor-pointer"
            >
              <CheckCircle2 size={14} />
              <span>{isSubmitting ? 'Memproses...' : `Konfirmasi Terima (${checkedCount} Unit)`}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

