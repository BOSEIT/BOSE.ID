"use client";

import EnterSearchInput from '@/components/admin/EnterSearchInput';
import { useState, useEffect, useMemo } from 'react';
import { db } from "@/lib/firebase";
import { collection, query, onSnapshot, where, limit } from 'firebase/firestore';
import { listenWarm, spareparts as sparepartsRef } from '@/lib/firestoreSaver';
import { PackageCheck, PackageX, Store, Wrench, Clock, Search, X, Phone, Hash, User, ShieldCheck, Plus, Package, PackagePlus } from 'lucide-react';
import toast from 'react-hot-toast';
import { authHeaders } from '@/lib/ticketAccess';
import { PremiumConfirm } from '@/lib/premiumAlert';

// Panel Warehouse Sparepart — satu tempat buat ACC semua permintaan part:
//  1. Part yang ditag teknisi di tiket servis (tiket ditahan sampai di-ACC)
//  2. Request kiriman part dari toko (store_part_requests)
// Cuma ada ACC atau "Stok Kosong" (bisa di-ACC belakangan begitu stok masuk) — nggak
// ada tolak, biar alurnya cepat. Stok dipotong di server: api/sparepart/approve.

type Row = {
  kind: 'ticket' | 'store';
  id: string;
  title: string;
  subtitle: string;
  requestedBy: string;
  requestedAt: any;
  status: string;
  items: { sparepartId: string; name: string; qty: number }[];
  customerName?: string;
  customerPhone?: string;
  pin?: string;
  invoiceNumber?: string;
  serialNumber?: string;
  userEmail?: string;
  note?: string;
};

const timeAgo = (ts: any) => {
  if (!ts) return '';
  const ms = ts.toDate ? ts.toDate().getTime() : new Date(ts).getTime();
  const mins = Math.floor((Date.now() - ms) / 60000);
  if (mins < 60) return `${mins} mnt lalu`;
  if (mins < 1440) return `${Math.floor(mins / 60)} jam lalu`;
  return `${Math.floor(mins / 1440)} hari lalu`;
};

import { isActivePOStatus, normalizePOStatus, type SparepartMasterItem, type SparepartPORecord } from '@/lib/sparepartPo';

interface SparepartApprovalsProps {
  onNavigateToInventory?: () => void;
  onNavigateToCreatePO?: (sparepart: SparepartMasterItem) => void;
}

export default function SparepartApprovals({
  onNavigateToInventory,
  onNavigateToCreatePO,
}: SparepartApprovalsProps = {}) {
  const [ticketRows, setTicketRows] = useState<Row[]>([]);
  const [storeRows, setStoreRows] = useState<Row[]>([]);
  const [recentStore, setRecentStore] = useState<any[]>([]);
  const [stockById, setStockById] = useState<Record<string, { stock: number; unlimited: boolean; partNumber?: string; raw?: SparepartMasterItem }>>({});
  const [activePOsByPartId, setActivePOsByPartId] = useState<Record<string, SparepartPORecord[]>>({});
  const [qtyEdits, setQtyEdits] = useState<Record<string, number>>({});
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [searchTerm, setSearchTerm] = useState('');

  // Quick Restock state
  const [restockModal, setRestockModal] = useState<{ sparepartId: string; name: string; currentStock: number; partNumber?: string } | null>(null);
  const [restockQty, setRestockQty] = useState(1);
  const [restockUnlimited, setRestockUnlimited] = useState(false);
  const [isSubmittingRestock, setIsSubmittingRestock] = useState(false);

  const handleExecuteRestock = async () => {
    if (!restockModal) return;
    setIsSubmittingRestock(true);
    const toastId = toast.loading('Memperbarui stok fisik...');
    try {
      const res = await fetch('/api/sparepart/restock', {
        method: 'POST',
        headers: await authHeaders(),
        body: JSON.stringify({
          sparepartId: restockModal.sparepartId,
          delta: restockUnlimited ? 0 : restockQty,
          unlimited: restockUnlimited,
          note: `Quick Restock (+${restockQty}) via panel ACC Sparepart`
        })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Gagal update stok');

      // Update local state real-time
      setStockById(prev => ({
        ...prev,
        [restockModal.sparepartId]: {
          stock: restockUnlimited ? 0 : (restockModal.currentStock + restockQty),
          unlimited: restockUnlimited
        }
      }));

      toast.success(restockUnlimited ? 'Stok diubah jadi Unlimited!' : `Stok "${restockModal.name}" ditambah +${restockQty}!`, { id: toastId });
      setRestockModal(null);
      setRestockQty(1);
      setRestockUnlimited(false);
    } catch (e: any) {
      toast.error(e.message, { id: toastId });
    } finally {
      setIsSubmittingRestock(false);
    }
  };

  useEffect(() => {
    const noop = (err: any) => console.warn('Supressed sparepart-approvals sync:', err?.message);
    const unsubTickets = onSnapshot(query(collection(db, 'tickets'), where('partApprovalPending', '==', true)), snap => {
      setTicketRows(snap.docs.map(d => {
        const t: any = d.data();
        return {
          kind: 'ticket', id: d.id,
          title: t.productName || 'Unit',
          subtitle: `${d.id} · ${t.brand || 'Bose'} · ${t.status}`,
          requestedBy: t.partApproval?.requestedByName || 'Teknisi',
          requestedAt: t.partApproval?.requestedAt,
          status: t.partApproval?.status || 'PENDING',
          items: t.partApproval?.items || [],
          customerName: t.userName || t.guestName || '',
          customerPhone: t.userPhone || t.phone || t.guestPhone || '',
          pin: t.pin || t.servicePin || '',
          invoiceNumber: t.invoiceNumber || '',
          serialNumber: t.serialNumber && t.serialNumber !== '-' ? t.serialNumber : (t.snReference?.sn || ''),
          userEmail: t.userEmail || t.guestEmail || '',
        } as Row;
      }));
    }, noop);
    const unsubStore = onSnapshot(query(collection(db, 'store_part_requests'), where('status', 'in', ['PENDING', 'OUT_OF_STOCK'])), snap => {
      setStoreRows(snap.docs.map(d => {
        const r: any = d.data();
        return {
          kind: 'store', id: d.id,
          title: r.storeName || r.storeId || 'Toko',
          subtitle: r.note ? `Keperluan: ${r.note}` : 'Request kiriman sparepart',
          requestedBy: r.requestedByName || 'Staf toko',
          requestedAt: r.createdAt,
          status: r.status,
          items: r.items || [],
          note: r.note || '',
          userEmail: r.requestedByEmail || '',
        } as Row;
      }));
    }, noop);
    // Diurutkan di client — `in` + orderBy butuh composite index Firestore.
    const unsubRecent = onSnapshot(query(collection(db, 'store_part_requests'), where('status', 'in', ['SHIPPED', 'RECEIVED']), limit(100)), snap => {
      const rows = snap.docs.map(d => ({ id: d.id, ...d.data() as any }));
      rows.sort((a, b) => (b.createdAt?.toMillis?.() || 0) - (a.createdAt?.toMillis?.() || 0));
      setRecentStore(rows.slice(0, 15));
    }, noop);
    const unsubParts = listenWarm('spareparts', sparepartsRef(), snap => {
      const map: Record<string, { stock: number; unlimited: boolean; partNumber?: string; raw?: any }> = {};
      snap.docs.forEach(d => {
        const data = d.data();
        map[d.id] = {
          stock: data.stock ?? 0,
          unlimited: !!data.unlimitedStock,
          partNumber: data.partNumber || '',
          raw: { id: d.id, ...data },
        };
      });
      setStockById(map);
    }, noop);
    const unsubPO = onSnapshot(collection(db, 'sparepart_po'), snap => {
      const poMap: Record<string, SparepartPORecord[]> = {};
      snap.docs.forEach(d => {
        const po = { id: d.id, ...(d.data() as any) } as SparepartPORecord;
        if (!isActivePOStatus(po.status)) return;
        if (!po.sparepartId) return;
        (poMap[po.sparepartId] ??= []).push({ ...po, status: normalizePOStatus(po.status) });
      });
      setActivePOsByPartId(poMap);
    }, noop);
    return () => { unsubTickets(); unsubStore(); unsubRecent(); unsubParts(); unsubPO(); };
  }, []);

  const cleanQuery = searchTerm.toLowerCase().trim();
  const filterRow = (row: Row, q: string) => {
    if (!q) return true;
    const digitsOnly = q.replace(/\D/g, '');
    const matchId = row.id.toLowerCase().includes(q);
    const matchTitle = row.title.toLowerCase().includes(q);
    const matchSubtitle = row.subtitle.toLowerCase().includes(q);
    const matchReqBy = row.requestedBy?.toLowerCase().includes(q);
    const matchCust = row.customerName?.toLowerCase().includes(q);
    const matchEmail = row.userEmail?.toLowerCase().includes(q);
    const matchPin = row.pin?.toLowerCase().includes(q);
    const matchInv = row.invoiceNumber?.toLowerCase().includes(q);
    const matchSN = row.serialNumber?.toLowerCase().includes(q);
    const matchNote = row.note?.toLowerCase().includes(q);
    const matchPhone = digitsOnly.length >= 3 && row.customerPhone && row.customerPhone.replace(/\D/g, '').includes(digitsOnly);
    const matchItem = row.items.some(i => {
      const pNo = (i as any).partNumber || stockById[i.sparepartId]?.partNumber || '';
      return (
        i.name.toLowerCase().includes(q) ||
        i.sparepartId.toLowerCase().includes(q) ||
        (pNo && pNo.toLowerCase().includes(q))
      );
    });
    return matchId || matchTitle || matchSubtitle || matchReqBy || matchCust || matchEmail || matchPin || matchInv || matchSN || matchNote || matchPhone || matchItem;
  };

  const filteredTicketRows = useMemo(() => ticketRows.filter(r => filterRow(r, cleanQuery)), [ticketRows, cleanQuery]);
  const filteredStoreRows = useMemo(() => storeRows.filter(r => filterRow(r, cleanQuery)), [storeRows, cleanQuery]);

  const act = async (row: Row, action: 'approve' | 'out_of_stock') => {
    let note = '';
    if (action === 'out_of_stock') {
      const res = await PremiumConfirm.fire({
        title: 'Tandai Stok Kosong?',
        text: row.kind === 'ticket' ? 'Tiket tetap tertahan sampai Anda ACC setelah stok masuk.' : 'Request toko tetap terbuka sampai Anda ACC setelah stok masuk.',
        input: 'text', inputPlaceholder: 'Catatan (opsional): mis. ETA stok minggu depan',
        showCancelButton: true, confirmButtonText: 'Tandai Stok Kosong', cancelButtonText: 'Batal',
      });
      if (!res.isConfirmed) return;
      note = String(res.value || '');
    }
    const key = `${row.kind}:${row.id}`;
    setBusyKey(key);
    try {
      const res = await fetch('/api/sparepart/approve', {
        method: 'POST',
        headers: await authHeaders(),
        body: JSON.stringify({
          kind: row.kind, id: row.id, action, note,
          items: row.items.map(i => ({ sparepartId: i.sparepartId, qty: qtyEdits[`${key}:${i.sparepartId}`] ?? i.qty })),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Gagal memproses');
      toast.success(action === 'approve' ? 'Sparepart di-ACC, stok dipotong.' : 'Ditandai stok kosong.');
    } catch (e: any) {
      toast.error(e.message);
    } finally {
      setBusyKey(null);
    }
  };

  const renderRow = (row: Row) => {
    const key = `${row.kind}:${row.id}`;
    const isOut = row.status === 'OUT_OF_STOCK';
    return (
      <div key={key} className={`bg-white border rounded-2xl p-4 shadow-sm hover:shadow-md transition-shadow ${isOut ? 'border-red-200' : 'border-gray-200/80'}`}>
        <div className="flex items-start justify-between gap-3 mb-3">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5 flex-wrap mb-1.5">
              <span className="font-mono text-xs font-bold text-black bg-gray-100 px-2 py-0.5 rounded border border-gray-200">
                {row.id}
              </span>
              {row.pin && (
                <span className="text-[10px] font-bold font-mono text-purple-700 bg-purple-50 px-1.5 py-0.5 rounded border border-purple-200">
                  PIN: {row.pin}
                </span>
              )}
              {row.invoiceNumber && (
                <span className="text-[10px] font-bold font-mono text-emerald-700 bg-emerald-50 px-1.5 py-0.5 rounded border border-emerald-200">
                  {row.invoiceNumber}
                </span>
              )}
              {row.serialNumber && (
                <span className="text-[10px] font-bold font-mono text-gray-600 bg-gray-50 px-1.5 py-0.5 rounded border border-gray-200">
                  SN: {row.serialNumber}
                </span>
              )}
            </div>
            <p className="text-sm font-bold text-black truncate">{row.title}</p>
            {row.customerName ? (
              <div className="text-[11px] font-medium text-gray-700 mt-1 flex items-center gap-2 flex-wrap">
                <span className="font-bold flex items-center gap-1 text-gray-800"><User size={11} className="text-gray-400" />{row.customerName}</span>
                {row.customerPhone && (
                  <span className="text-gray-500 font-mono text-[10px] flex items-center gap-0.5 bg-gray-100 px-1.5 py-0.5 rounded">
                    <Phone size={10} />{row.customerPhone}
                  </span>
                )}
              </div>
            ) : null}
            <p className="text-xs font-bold text-gray-400 mt-1 truncate">{row.subtitle}</p>
            <p className="text-[10px] text-gray-500 mt-1 flex items-center gap-1"><Clock size={10} /> {row.requestedBy} · {timeAgo(row.requestedAt)}</p>
          </div>
          {isOut && <span className="shrink-0 bg-red-100 text-red-600 text-xs font-bold px-2 py-1 rounded-md">Stok Kosong</span>}
        </div>
        <div className="space-y-1.5 mb-4">
          {row.items.map(i => {
            const s = stockById[i.sparepartId];
            const pNo = (i as any).partNumber || s?.partNumber;
            const qtyKey = `${key}:${i.sparepartId}`;
            const qty = qtyEdits[qtyKey] ?? i.qty;
            const short = s && !s.unlimited && s.stock < qty;
            return (
              <div key={i.sparepartId} className="flex items-center justify-between gap-2 bg-gray-50 rounded-lg px-3 py-2">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <p className="text-xs font-bold text-black truncate">{i.name}</p>
                    {pNo && (
                      <span className="font-mono text-[10px] font-bold text-indigo-700 bg-indigo-50 border border-indigo-200 px-1.5 py-0.5 rounded shrink-0">
                        PN: {pNo}
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-2 mt-0.5 flex-wrap">
                    <p className={`text-[10px] font-bold ${short ? 'text-red-600 font-bold' : 'text-gray-400'}`}>
                      Stok: {s ? (s.unlimited ? 'Unlimited' : s.stock) : '—'}
                    </p>
                    <button
                      type="button"
                      onClick={() => {
                        setRestockModal({ sparepartId: i.sparepartId, name: i.name, currentStock: s?.stock ?? 0, partNumber: pNo });
                        setRestockQty(Math.max(1, qty - (s?.stock ?? 0)));
                        setRestockUnlimited(false);
                      }}
                      className={`text-xs font-bold px-2 py-0.5 rounded flex items-center gap-1 transition ${short ? 'bg-amber-100 hover:bg-amber-200 text-amber-800 border border-amber-300 shadow-xs' : 'bg-gray-100 hover:bg-gray-200 text-gray-600 border border-gray-200'}`}
                      title="Update atau tambah stok fisik barang ini"
                    >
                      <Plus size={10} /> Tambah Stok
                    </button>
                    {(() => {
                      const activePOs = activePOsByPartId[i.sparepartId] || [];
                      if (activePOs.length > 0) {
                        const first = activePOs[0];
                        const rem = activePOs.reduce((sum, p) => sum + Math.max(0, (Number(p.requestQty) || 0) - (Number(p.arrivalQty) || 0)), 0);
                        return (
                          <span className="text-[10px] font-bold bg-blue-50 text-blue-700 border border-blue-200 px-2 py-0.5 rounded">
                            PO {first.poNumber || 'Aktif'} (+{rem} pcs)
                          </span>
                        );
                      }
                      if ((short || isOut) && onNavigateToCreatePO && s?.raw) {
                        return (
                          <button
                            type="button"
                            onClick={() =>
                              onNavigateToCreatePO({
                                ...s.raw!,
                                id: s.raw!.id || i.sparepartId,
                                suggestedQty: Math.max(1, qty - (s?.stock ?? 0)),
                                defaultNote: `Untuk ${row.kind === 'ticket' ? `Tiket ${row.id}` : `Request ${row.title}`}`,
                              })
                            }
                            className="text-[11px] font-bold bg-blue-600 hover:bg-blue-700 text-white px-2 py-0.5 rounded flex items-center gap-1 transition cursor-pointer"
                            title="Buat PO ke supplier untuk part ini"
                          >
                            <Plus size={10} /> Buat PO
                          </button>
                        );
                      }
                      return null;
                    })()}
                  </div>
                </div>
                <input
                  type="number" min={1} value={qty}
                  onChange={e => setQtyEdits(prev => ({ ...prev, [qtyKey]: Math.max(1, Number(e.target.value) || 1) }))}
                  className="w-16 border border-gray-200 rounded-lg px-2 py-1.5 text-xs font-bold text-center bg-white"
                  title="Jumlah yang disetujui"
                />
              </div>
            );
          })}
        </div>
        <div className="flex gap-2">
          <button disabled={busyKey === key} onClick={() => act(row, 'approve')} className="flex-1 bg-black text-white py-2.5 rounded-xl text-xs font-bold hover:bg-gray-800 disabled:opacity-50 flex items-center justify-center gap-1.5 transition">
            <PackageCheck size={13} /> {row.kind === 'store' ? 'ACC & Kirim' : 'ACC'}
          </button>
          {!isOut && (
            <button disabled={busyKey === key} onClick={() => act(row, 'out_of_stock')} className="flex-1 bg-white border border-gray-200 text-red-600 py-2.5 rounded-xl text-xs font-bold hover:bg-red-50 disabled:opacity-50 flex items-center justify-center gap-1.5 transition">
              <PackageX size={13} /> Stok Kosong
            </button>
          )}
        </div>
      </div>
    );
  };

  const empty = (text: string) => <div className="text-center text-xs font-bold text-gray-400 py-10 border border-dashed border-gray-200 rounded-2xl bg-white/50">{text}</div>;

  const totalMatching = filteredTicketRows.length + filteredStoreRows.length;

  return (
    <div className="h-full overflow-y-auto custom-scrollbar p-4 sm:p-8 bg-gray-50/50">
      <div className="max-w-5xl mx-auto space-y-8">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <h2 className="text-xl font-bold text-black flex items-center gap-2">
              <PackageCheck className="text-green-600" /> ACC Sparepart
            </h2>
            <p className="text-xs text-gray-500 mt-1">Permintaan dari teknisi & toko. ACC langsung memotong stok — tiket teknisi otomatis bisa lanjut.</p>
          </div>
          
          <div className="flex items-center gap-2 flex-wrap">
            {onNavigateToInventory && (
              <button
                type="button"
                onClick={onNavigateToInventory}
                className="px-3.5 py-2.5 bg-white border border-gray-200 hover:border-black rounded-xl text-xs font-bold text-gray-700 hover:text-black flex items-center gap-1.5 transition shadow-xs"
              >
                <Package size={14} className="text-green-600" /> Buka Katalog Sparepart ↗
              </button>
            )}

            {/* SEARCH BAR */}
            <div className="relative w-full md:w-80">
              <Search size={15} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-gray-400" />
              <EnterSearchInput
                placeholder="Cari ID, Nama, No. HP, PIN, Invoice, SN, Part Number ↵"
                value={searchTerm}
                onSearch={(term) => setSearchTerm(term)}
                className="w-full bg-white border border-gray-200 pl-10 pr-9 py-2.5 rounded-xl text-xs font-bold text-black focus:outline-none focus:ring-2 focus:ring-black placeholder:text-gray-400 shadow-xs"
              />
              {searchTerm && (
                <button aria-label="Tutup" onClick={() => setSearchTerm('')} className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400 hover:text-black">
                  <X size={14} />
                </button>
              )}
            </div>
          </div>
        </div>

        {searchTerm && (
          <div className="flex items-center justify-between text-xs font-bold text-gray-500 bg-gray-100 px-3.5 py-2 rounded-xl">
            <span>Hasil pencarian "{searchTerm}": {totalMatching} ditemukan</span>
            <button onClick={() => setSearchTerm('')} className="text-black hover:underline text-[11px]">Reset</button>
          </div>
        )}

        <section>
          <h3 className="text-xs font-bold text-gray-500 mb-3 flex items-center gap-2">
            <Wrench size={13} /> Dari Teknisi ({filteredTicketRows.length}{searchTerm ? ` / ${ticketRows.length}` : ''})
          </h3>
          {filteredTicketRows.length ? (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">{filteredTicketRows.map(renderRow)}</div>
          ) : (
            empty(searchTerm ? 'Tidak ada tiket teknisi yang cocok dengan pencarian.' : 'Tidak ada permintaan sparepart dari teknisi.')
          )}
        </section>

        <section>
          <h3 className="text-xs font-bold text-gray-500 mb-3 flex items-center gap-2">
            <Store size={13} /> Request Toko ({filteredStoreRows.length}{searchTerm ? ` / ${storeRows.length}` : ''})
          </h3>
          {filteredStoreRows.length ? (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">{filteredStoreRows.map(renderRow)}</div>
          ) : (
            empty(searchTerm ? 'Tidak ada request toko yang cocok dengan pencarian.' : 'Tidak ada request sparepart dari toko.')
          )}
        </section>

        {recentStore.length > 0 && (
          <section>
            <h3 className="text-xs font-bold text-gray-500 mb-3">Kiriman Toko Terakhir</h3>
            <div className="bg-white border border-gray-100 rounded-2xl divide-y divide-gray-50">
              {recentStore.map(r => (
                <div key={r.id} className="flex items-center justify-between gap-3 px-4 py-3">
                  <div className="min-w-0">
                    <p className="text-xs font-bold text-black truncate">{r.storeName || r.storeId}</p>
                    <p className="text-[10px] text-gray-400 truncate">{(r.items || []).map((i: any) => `${i.name} x${i.qty}`).join(', ')}</p>
                  </div>
                  <span className={`shrink-0 text-xs font-bold px-2 py-1 rounded-md ${r.status === 'RECEIVED' ? 'bg-green-100 text-green-700' : 'bg-blue-100 text-blue-700'}`}>
                    {r.status === 'RECEIVED' ? 'Diterima Toko' : 'Dikirim'}
                  </span>
                </div>
              ))}
            </div>
          </section>
        )}
      </div>

      {/* QUICK RESTOCK MODAL */}
      {restockModal && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-sm w-full p-5 shadow-2xl border border-gray-100 animate-in fade-in zoom-in-95 duration-150">
            <div className="flex items-start justify-between mb-3">
              <div>
                <h3 className="text-sm font-bold uppercase tracking-tight text-black flex items-center gap-1.5">
                  <PackagePlus size={16} className="text-amber-600" /> Update Stok Fisik Gudang
                </h3>
                <p className="text-xs font-bold text-gray-800 mt-1">{restockModal.name}</p>
                {restockModal.partNumber && (
                  <p className="text-[10px] font-mono font-bold text-indigo-700 bg-indigo-50 border border-indigo-200 px-1.5 py-0.5 rounded inline-block mt-0.5">
                    PN: {restockModal.partNumber}
                  </p>
                )}
                <p className="text-[10px] text-gray-400 font-medium mt-1">Stok sistem saat ini: <b className="text-red-600">{restockModal.currentStock} pcs</b></p>
              </div>
              <button aria-label="Tutup" onClick={() => setRestockModal(null)} className="p-1 rounded-lg hover:bg-gray-100 text-gray-400 hover:text-black">
                <X size={16} />
              </button>
            </div>

            <div className="space-y-3 my-4">
              <div>
                <label className="text-xs font-bold text-gray-400 block mb-1.5">
                  Tambah Jumlah Fisik di Rak
                </label>
                <div className="flex items-center gap-2">
                  <input
                    type="number"
                    min="1"
                    value={restockQty}
                    onChange={e => setRestockQty(Math.max(1, Number(e.target.value) || 1))}
                    className="w-24 bg-gray-50 border border-gray-200 rounded-xl px-3 py-2 text-sm font-bold text-center focus:outline-none focus:ring-2 focus:ring-black"
                  />
                  <div className="flex gap-1 flex-1">
                    {[1, 2, 5, 10].map(amt => (
                      <button
                        key={amt}
                        type="button"
                        onClick={() => setRestockQty(amt)}
                        className={`flex-1 py-2 rounded-xl text-xs font-bold border transition ${restockQty === amt ? 'bg-black text-white border-black' : 'bg-gray-100 hover:bg-gray-200 border-gray-200 text-gray-700'}`}
                      >
                        +{amt}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <label className="flex items-center gap-2 p-2.5 bg-blue-50 border border-blue-200 rounded-xl text-xs font-bold text-blue-700 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={restockUnlimited}
                  onChange={e => setRestockUnlimited(e.target.checked)}
                  className="accent-blue-600 rounded"
                />
                <span>Set sebagai Stok Unlimited (Selalu Tersedia)</span>
              </label>
            </div>

            <div className="flex gap-2 pt-2 border-t border-gray-100">
              <button
                type="button"
                onClick={() => setRestockModal(null)}
                className="flex-1 py-2.5 rounded-xl text-xs font-bold text-gray-600 hover:bg-gray-100 transition"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={isSubmittingRestock}
                onClick={handleExecuteRestock}
                className="flex-1 py-2.5 rounded-xl text-xs font-bold bg-black hover:bg-gray-800 text-white transition disabled:opacity-50"
              >
                {isSubmittingRestock ? 'Menyimpan...' : 'Simpan Stok'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
