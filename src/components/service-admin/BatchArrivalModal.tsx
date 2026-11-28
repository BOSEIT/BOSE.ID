"use client";

import EnterSearchInput from '@/components/admin/EnterSearchInput';
import { useState, useMemo } from 'react';
import { db, storage, auth } from '@/lib/firebase';
import { doc, updateDoc, serverTimestamp, addDoc, collection, query, where, getDocs } from 'firebase/firestore';
import { ref as storageRef, uploadBytes, getDownloadURL } from 'firebase/storage';
import { X, Package, CheckCircle2, AlertTriangle, Search, Barcode, Upload, CheckSquare, Square } from 'lucide-react';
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
    <div
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center sm:p-5 bg-black/60 backdrop-blur-sm animate-in fade-in duration-200"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="bg-white w-full sm:max-w-3xl h-[88dvh] sm:h-auto sm:max-h-[88vh] rounded-t-3xl sm:rounded-3xl shadow-2xl border border-black/10 flex flex-col overflow-hidden"
      >
        {/* Header Ringkas */}
        <div className="px-4 sm:px-6 py-3.5 border-b border-black/6 flex items-center justify-between gap-3 shrink-0 bg-white">
          <div className="flex items-center gap-2.5 min-w-0 flex-wrap">
            <h2 className="text-base sm:text-lg font-bold text-[#111113]">Paket Cabang</h2>
            <span className="text-[11px] font-bold px-2.5 py-0.5 rounded-full bg-black/6 text-[#111113]">
              {totalInTransit} transit
            </span>
            {overdueCount > 0 && (
              <span className="text-[11px] font-bold px-2.5 py-0.5 rounded-full bg-rose-50 text-rose-700">
                {overdueCount} &gt; 3 hari
              </span>
            )}
          </div>
          <button
            aria-label="Tutup"
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-full hover:bg-black/5 text-gray-500 hover:text-black flex items-center justify-center transition shrink-0"
          >
            <X size={18} />
          </button>
        </div>

        {/* Filter Bar Padat & Rapi */}
        <div className="px-4 sm:px-6 py-3 bg-white border-b border-black/6 space-y-2 shrink-0">
          <div className="relative">
            <Search size={15} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-gray-400 pointer-events-none" />
            <EnterSearchInput
              placeholder="Cari ID tiket, nama, produk, atau SN..."
              value={searchQuery}
              onSearch={(term) => setSearchQuery(term)}
              className="w-full h-10 pl-9 pr-3 bg-[#F6F6F8] border border-transparent focus:bg-white focus:border-black rounded-xl text-xs sm:text-sm font-medium outline-none transition"
            />
          </div>

          <div className="grid grid-cols-2 gap-2">
            <select
              value={selectedStore}
              onChange={(e) => setSelectedStore(e.target.value)}
              className="h-9 px-2.5 bg-[#F6F6F8] rounded-xl text-xs font-semibold text-[#111113] focus:outline-none truncate"
            >
              <option value="ALL">Semua Cabang</option>
              {stores.map(s => (
                <option key={s.id} value={s.id}>{s.name || s.id}</option>
              ))}
            </select>

            <select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as 'longest' | 'newest')}
              className="h-9 px-2.5 bg-[#F6F6F8] rounded-xl text-xs font-semibold text-[#111113] focus:outline-none truncate"
            >
              <option value="longest">Terlama di Jalan</option>
              <option value="newest">Terbaru Dibuat</option>
            </select>
          </div>

          <div className="flex items-center justify-between gap-2 pt-0.5">
            <form onSubmit={handleBarcodeSubmit} className="flex items-center gap-1.5 flex-1 min-w-0 max-w-[230px]">
              <div className="relative flex-1 min-w-0">
                <Barcode size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-gray-400 pointer-events-none" />
                <input
                  type="text"
                  placeholder="Scan / ketik SN..."
                  value={barcodeInput}
                  onChange={(e) => setBarcodeInput(e.target.value)}
                  className="w-full h-8 pl-7 pr-2 bg-[#F6F6F8] border border-black/8 rounded-lg text-[11px] font-mono font-bold text-[#111113] focus:outline-none focus:border-black"
                />
              </div>
              <button
                type="submit"
                className="h-8 px-2.5 bg-[#111113] text-white rounded-lg text-[11px] font-bold shrink-0"
              >
                Pilih
              </button>
            </form>

            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={() => handleSelectAllFiltered(true)}
                className="h-8 px-2.5 bg-black/5 hover:bg-black/10 rounded-lg text-[11px] font-bold text-[#111113] transition"
              >
                Semua ({filteredTickets.length})
              </button>
              {checkedCount > 0 && (
                <button
                  type="button"
                  onClick={() => handleSelectAllFiltered(false)}
                  className="h-8 px-2 text-[11px] font-bold text-gray-500 hover:text-black"
                >
                  Reset
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Warning Discrepancy Alert */}
        {selectedStore !== 'ALL' && uncheckedInFilter.length > 0 && checkedCount > 0 && (
          <div className="px-4 py-2 bg-amber-50 border-b border-amber-200 flex items-center gap-2 text-xs text-amber-800 font-semibold shrink-0">
            <AlertTriangle size={14} className="text-amber-600 shrink-0" />
            <span>
              Masih ada {uncheckedInFilter.length} unit belum dipilih dari cabang ini.
            </span>
          </div>
        )}

        {/* Daftar Tiket Transit Bersih */}
        <div className="flex-1 overflow-y-auto p-3 sm:p-5 space-y-2 custom-scrollbar bg-[#F6F6F8]">
          {filteredTickets.length === 0 ? (
            <div className="text-center py-14 text-gray-400">
              <Package size={32} className="mx-auto mb-2 opacity-40" />
              <p className="text-xs font-semibold">
                {inTransitTickets.length === 0
                  ? 'Tidak ada unit dalam perjalanan transit'
                  : 'Tidak ada unit yang cocok'}
              </p>
            </div>
          ) : (
            filteredTickets.map(t => {
              const isChecked = !!checkedTicketIds[t.id];
              const elapsed = getElapsedTransitInfo(t.createdAt, t.deviceShippedAt || t.inTransitAt);
              const originBranchName = t.location
                ? (stores.find(s => s.id === t.location)?.name || t.location)
                : '';

              return (
                <div
                  key={t.id}
                  onClick={() => handleToggleCheck(t.id)}
                  className={`p-3.5 sm:p-4 rounded-2xl border transition cursor-pointer space-y-2.5 ${
                    isChecked
                      ? 'bg-white border-black ring-1 ring-black/15 shadow-xs'
                      : 'bg-white border-black/8 hover:border-black/30'
                  }`}
                >
                  <div className="flex items-start gap-3">
                    <button
                      type="button"
                      onClick={(e) => { e.stopPropagation(); handleToggleCheck(t.id); }}
                      className="mt-0.5 text-[#111113] shrink-0"
                    >
                      {isChecked ? <CheckSquare size={19} /> : <Square size={19} className="text-gray-300" />}
                    </button>

                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono text-[11px] font-bold text-gray-500">#{t.id}</span>
                        <span
                          className={`text-[11px] font-bold shrink-0 ${
                            elapsed.isOverdue
                              ? 'text-rose-600'
                              : elapsed.isWarning
                              ? 'text-amber-700'
                              : 'text-gray-400'
                          }`}
                        >
                          {elapsed.text}
                        </span>
                      </div>

                      <p className="text-sm font-bold text-[#111113] leading-snug">{t.productName || '-'}</p>

                      <p className="text-xs text-gray-500 truncate">
                        {[originBranchName, t.userName || 'Walk-In', t.serialNumber && t.serialNumber !== '-' ? `SN ${t.serialNumber}` : '']
                          .filter(Boolean)
                          .join(' · ')}
                      </p>

                      {t.kelengkapan && (
                        <p className="text-[11px] text-gray-500 line-clamp-1">
                          Kelengkapan: {t.kelengkapan}
                        </p>
                      )}
                    </div>
                  </div>

                  {/* Catatan & Foto hanya muncul rapi saat unit dipilih */}
                  {isChecked && (
                    <div
                      onClick={(e) => e.stopPropagation()}
                      className="flex items-center gap-2 pl-7 pt-2 border-t border-black/6"
                    >
                      <input
                        type="text"
                        placeholder="Catatan fisik (opsional)..."
                        value={arrivalNotes[t.id] || ''}
                        onChange={(e) => setArrivalNotes(prev => ({ ...prev, [t.id]: e.target.value }))}
                        className="flex-1 min-w-0 h-9 px-3 text-xs bg-[#F6F6F8] border border-black/8 rounded-xl focus:bg-white focus:outline-none focus:border-black"
                      />
                      <label
                        className={`h-9 px-3 text-xs rounded-xl border flex items-center gap-1 cursor-pointer shrink-0 transition ${
                          photoFiles[t.id]
                            ? 'bg-emerald-50 text-emerald-700 border-emerald-300 font-bold'
                            : 'bg-[#F6F6F8] text-gray-600 border-black/8 hover:border-black'
                        }`}
                      >
                        <Upload size={13} />
                        <span className="text-[11px] font-bold">
                          {photoFiles[t.id] ? 'Foto ✓' : 'Foto'}
                        </span>
                        <input
                          type="file"
                          accept="image/*"
                          className="hidden"
                          onChange={(e) => {
                            const file = e.target.files?.[0];
                            if (file) setPhotoFiles(prev => ({ ...prev, [t.id]: file }));
                          }}
                        />
                      </label>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>

        {/* Footer 1 Baris Rapi */}
        <div className="px-4 sm:px-6 py-3.5 bg-white border-t border-black/8 flex items-center justify-between gap-3 shrink-0 pb-[calc(14px+env(safe-area-inset-bottom))]">
          <p className="text-xs text-gray-500 font-medium shrink-0">
            Terpilih: <strong className="text-[#111113] font-bold">{checkedCount}</strong>/{filteredTickets.length}
          </p>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onClose}
              disabled={isSubmitting}
              className="h-10 px-4 bg-[#F4F4F6] hover:bg-gray-200 text-[#111113] rounded-xl text-xs font-bold transition whitespace-nowrap"
            >
              Batal
            </button>
            <button
              type="button"
              onClick={handleProcessArrival}
              disabled={isSubmitting || checkedCount === 0}
              className="h-10 px-4 sm:px-5 bg-[#111113] hover:bg-black text-white rounded-xl text-xs font-bold transition disabled:opacity-40 inline-flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer"
            >
              <CheckCircle2 size={14} />
              <span>{isSubmitting ? 'Memproses...' : `Terima (${checkedCount})`}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

