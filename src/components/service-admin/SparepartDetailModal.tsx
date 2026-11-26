'use client';

import { useMemo, useState } from 'react';
import {
  Calendar,
  Check,
  Copy,
  FileText,
  Package,
  PackageCheck,
  Plus,
  Truck,
  Users,
  X,
} from 'lucide-react';
import toast from 'react-hot-toast';
import {
  formatDateShortID,
  isActivePOStatus,
  normalizePOStatus,
  parsePartNumberTokens,
  PO_STATUS_META,
  resolveCategoryFromContext,
  type ServiceProductItem,
  type SparepartMasterItem,
  type SparepartPORecord,
} from '@/lib/sparepartPo';

interface SparepartDetailModalProps {
  sparepart: SparepartMasterItem;
  serviceProducts: ServiceProductItem[];
  pos: SparepartPORecord[];
  onClose: () => void;
  onCreatePO: (sp: SparepartMasterItem) => void;
  onOpenCustomers: (sp: SparepartMasterItem) => void;
  onJumpToPO?: (poNumber: string) => void;
}

export default function SparepartDetailModal({
  sparepart,
  serviceProducts,
  pos,
  onClose,
  onCreatePO,
  onOpenCustomers,
  onJumpToPO,
}: SparepartDetailModalProps) {
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const handleCopy = (val: string, key: string, label: string) => {
    if (!val) return;
    navigator.clipboard.writeText(val);
    setCopiedKey(key);
    toast.success(`${label} disalin: ${val}`, { duration: 1400 });
    setTimeout(() => setCopiedKey(null), 1500);
  };

  const relatedProductName = useMemo(() => {
    if (sparepart.productId) {
      const found = serviceProducts.find(p => p.id === sparepart.productId);
      if (found?.name) return found.name;
    }
    return sparepart.relatedProduct || '';
  }, [sparepart, serviceProducts]);

  const category = useMemo(() => {
    const found = sparepart.productId ? serviceProducts.find(p => p.id === sparepart.productId) : null;
    return resolveCategoryFromContext({
      sparepart,
      product: found,
      relatedProductName,
      brand: sparepart.brand || found?.brand,
    });
  }, [sparepart, serviceProducts, relatedProductName]);

  const partPOs = useMemo(() => {
    const spId = sparepart.id;
    const pn = String(sparepart.partNumber || '').trim().toUpperCase();
    const pnTokens = parsePartNumberTokens(pn);
    const spName = String(sparepart.name || '').trim().toLowerCase();

    return pos
      .filter(po => {
        if (po.sparepartId && po.sparepartId === spId) return true;
        const poSku = String(po.sku || '').trim().toUpperCase();
        if (pn && poSku && (poSku === pn || pnTokens.includes(poSku))) return true;
        if (spName && String(po.sparepartName || '').trim().toLowerCase() === spName) return true;
        return false;
      })
      .sort((a, b) => {
        const da = a.arrivalDate || a.requestDate || a.createdAt || '';
        const db = b.arrivalDate || b.requestDate || b.createdAt || '';
        return db.localeCompare(da);
      });
  }, [pos, sparepart]);

  const summary = useMemo(() => {
    let onOrderQty = 0;
    let totalArrivedQty = 0;
    let latestArrivalDate = '';
    let latestArrivalPo = '';

    for (const po of partPOs) {
      const st = normalizePOStatus(po.status);
      if (isActivePOStatus(st)) {
        onOrderQty += Math.max(0, (Number(po.requestQty) || 0) - (Number(po.arrivalQty) || 0));
      }
      const arrQty = Number(po.arrivalQty) || 0;
      totalArrivedQty += arrQty;
      if (arrQty > 0 && po.arrivalDate) {
        if (!latestArrivalDate || po.arrivalDate > latestArrivalDate) {
          latestArrivalDate = po.arrivalDate;
          latestArrivalPo = po.poNumber || '';
        }
      }
    }

    return { onOrderQty, totalArrivedQty, latestArrivalDate, latestArrivalPo };
  }, [partPOs]);

  return (
    <div
      className="fixed inset-0 z-[120] bg-black/60 backdrop-blur-xs flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="bg-white rounded-3xl shadow-2xl w-full max-w-4xl max-h-[88vh] flex flex-col border border-slate-200 animate-in fade-in zoom-in-95 duration-150"
        onClick={e => e.stopPropagation()}
      >
        {/* Header */}
        <div className="p-5 sm:p-6 border-b border-slate-100 bg-slate-50/80 rounded-t-3xl flex items-start justify-between gap-4 shrink-0">
          <div className="min-w-0 flex-1 space-y-2">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="p-2 bg-slate-900 text-white rounded-xl shrink-0">
                <Package size={18} />
              </span>
              <div className="min-w-0">
                <h3 className="text-base sm:text-lg font-bold text-slate-900 leading-tight">
                  {sparepart.name}
                </h3>
                <div className="flex items-center gap-2 flex-wrap mt-1">
                  {sparepart.partNumber && (
                    <span className="inline-flex items-center gap-1 font-mono text-xs font-bold bg-white border border-slate-200 px-2 py-0.5 rounded-md text-slate-800">
                      SKU: {sparepart.partNumber}
                      <button
                        type="button"
                        onClick={() => handleCopy(sparepart.partNumber || '', 'sku', 'SKU')}
                        className="text-slate-400 hover:text-black cursor-pointer"
                        title="Salin SKU"
                      >
                        {copiedKey === 'sku' ? <Check size={11} className="text-emerald-600" /> : <Copy size={11} />}
                      </button>
                    </span>
                  )}
                  {sparepart.brand && (
                    <span className="text-xs font-bold px-2 py-0.5 rounded-md bg-slate-200/80 text-slate-700">
                      {sparepart.brand}
                    </span>
                  )}
                  {category && (
                    <span
                      className={`text-xs font-bold px-2 py-0.5 rounded-md border ${
                        category === 'PRO'
                          ? 'bg-purple-50 border-purple-200 text-purple-700'
                          : category === 'CE'
                          ? 'bg-blue-50 border-blue-200 text-blue-700'
                          : 'bg-amber-50 border-amber-200 text-amber-800'
                      }`}
                    >
                      {category}
                    </span>
                  )}
                  {relatedProductName && (
                    <span className="text-xs font-semibold text-indigo-700 bg-indigo-50 border border-indigo-200 px-2 py-0.5 rounded-md">
                      Produk: {relatedProductName}
                    </span>
                  )}
                </div>
              </div>
            </div>

            <div className="flex items-center gap-3 flex-wrap pt-1 text-xs">
              <span className="bg-white border border-slate-200 px-2.5 py-1 rounded-lg font-semibold text-slate-600">
                Stok Saat Ini:{' '}
                <b
                  className={
                    sparepart.unlimitedStock
                      ? 'text-blue-600'
                      : (sparepart.stock ?? 0) === 0
                      ? 'text-rose-600'
                      : (sparepart.stock ?? 0) <= 3
                      ? 'text-amber-600'
                      : 'text-emerald-600'
                  }
                >
                  {sparepart.unlimitedStock ? 'Unlimited' : `${sparepart.stock ?? 0} pcs`}
                </b>
              </span>
              <span className="bg-white border border-slate-200 px-2.5 py-1 rounded-lg font-semibold text-slate-600">
                Modal:{' '}
                <b className="font-mono text-slate-900">
                  {sparepart.costPrice ? `Rp ${Number(sparepart.costPrice).toLocaleString('id-ID')}` : '—'}
                </b>
              </span>
              <span className="bg-white border border-slate-200 px-2.5 py-1 rounded-lg font-semibold text-slate-600">
                Harga Jual:{' '}
                <b className="font-mono text-slate-900">
                  {sparepart.price ? `Rp ${Number(sparepart.price).toLocaleString('id-ID')}` : '—'}
                </b>
              </span>
              {sparepart.hsCode && (
                <span className="bg-white border border-slate-200 px-2.5 py-1 rounded-lg font-semibold text-slate-600">
                  HS Code: <b className="font-mono text-slate-900">{sparepart.hsCode}</b>
                </span>
              )}
            </div>
          </div>

          <button
            type="button"
            aria-label="Tutup"
            onClick={onClose}
            className="p-2 rounded-xl hover:bg-slate-200/70 text-slate-400 hover:text-black transition cursor-pointer"
          >
            <X size={18} />
          </button>
        </div>

        {/* Summary KPI Strip */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 p-4 sm:px-6 border-b border-slate-100 bg-white shrink-0">
          <div className="rounded-2xl border border-slate-200/80 bg-slate-50/70 p-3.5">
            <p className="text-[11px] font-bold text-slate-500 uppercase tracking-wider flex items-center gap-1.5">
              <FileText size={13} className="text-slate-400" /> Total Riwayat PO
            </p>
            <p className="text-xl font-bold text-slate-900 mt-1">{partPOs.length} PO</p>
          </div>
          <div className="rounded-2xl border border-blue-200/70 bg-blue-50/50 p-3.5">
            <p className="text-[11px] font-bold text-blue-700 uppercase tracking-wider flex items-center gap-1.5">
              <Truck size={13} /> Sedang Dipesan (On Order)
            </p>
            <p className="text-xl font-bold text-blue-900 mt-1">{summary.onOrderQty} pcs</p>
          </div>
          <div className="rounded-2xl border border-emerald-200/70 bg-emerald-50/50 p-3.5">
            <p className="text-[11px] font-bold text-emerald-700 uppercase tracking-wider flex items-center gap-1.5">
              <PackageCheck size={13} /> Total Datang & Terakhir Tiba
            </p>
            <p className="text-xl font-bold text-emerald-900 mt-1">
              {summary.totalArrivedQty} pcs
              {summary.latestArrivalDate && (
                <span className="text-xs font-semibold text-emerald-700 ml-2">
                  · {formatDateShortID(summary.latestArrivalDate)}
                  {summary.latestArrivalPo ? ` (${summary.latestArrivalPo})` : ''}
                </span>
              )}
            </p>
          </div>
        </div>

        {/* PO History List */}
        <div className="flex-1 overflow-y-auto custom-scrollbar p-4 sm:p-6">
          <div className="flex items-center justify-between mb-3">
            <h4 className="text-xs font-bold uppercase tracking-widest text-slate-500 flex items-center gap-2">
              <Calendar size={14} className="text-amber-600" />
              Riwayat PO & Tanggal Kedatangan Sparepart
            </h4>
          </div>

          {partPOs.length === 0 ? (
            <div className="py-12 text-center border border-dashed border-slate-200 rounded-2xl bg-slate-50/50">
              <Package size={32} className="text-slate-300 mx-auto mb-2" />
              <p className="text-sm font-bold text-slate-500">Belum ada riwayat PO untuk sparepart ini</p>
              <p className="text-xs text-slate-400 mt-1">
                Klik tombol &quot;Buat PO Sparepart Ini&quot; di bawah untuk membuat purchase order baru.
              </p>
            </div>
          ) : (
            <div className="border border-slate-200 rounded-2xl overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-500 font-bold">
                    <tr>
                      <th className="py-3 px-4">No. PO</th>
                      <th className="py-3 px-4">Tgl Request</th>
                      <th className="py-3 px-4">Pemohon / Supplier</th>
                      <th className="py-3 px-4 text-center">Qty Req</th>
                      <th className="py-3 px-4 text-center">Arrival Qty</th>
                      <th className="py-3 px-4">Arrival Date & Batch</th>
                      <th className="py-3 px-4 text-right">Modal</th>
                      <th className="py-3 px-4 text-center">Status</th>
                      <th className="py-3 px-4">Note</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {partPOs.map(po => {
                      const st = normalizePOStatus(po.status);
                      const meta = PO_STATUS_META[st];
                      const batches = Array.isArray(po.arrivals) ? po.arrivals : [];

                      return (
                        <tr key={po.id} className="hover:bg-slate-50/70 transition">
                          <td className="py-3.5 px-4 whitespace-nowrap align-top">
                            <div className="flex items-center gap-1.5">
                              {onJumpToPO && po.poNumber ? (
                                <button
                                  type="button"
                                  onClick={() => {
                                    onClose();
                                    onJumpToPO(po.poNumber);
                                  }}
                                  className="font-mono font-bold text-slate-900 bg-slate-100 hover:bg-slate-200 border border-slate-200 px-2 py-0.5 rounded-md cursor-pointer transition"
                                  title="Buka di tab Riwayat PO"
                                >
                                  {po.poNumber}
                                </button>
                              ) : (
                                <span className="font-mono font-bold text-slate-900 bg-slate-100 border border-slate-200 px-2 py-0.5 rounded-md">
                                  {po.poNumber || '—'}
                                </span>
                              )}
                              {po.poNumber && (
                                <button
                                  type="button"
                                  onClick={() => handleCopy(po.poNumber, `po-${po.id}`, 'No. PO')}
                                  className="text-slate-400 hover:text-black cursor-pointer"
                                >
                                  {copiedKey === `po-${po.id}` ? (
                                    <Check size={12} className="text-emerald-600" />
                                  ) : (
                                    <Copy size={12} />
                                  )}
                                </button>
                              )}
                            </div>
                          </td>
                          <td className="py-3.5 px-4 whitespace-nowrap align-top text-slate-600 font-medium">
                            {formatDateShortID(po.requestDate || po.createdAt?.slice(0, 10))}
                          </td>
                          <td className="py-3.5 px-4 align-top">
                            <p className="font-bold text-slate-800">{po.requestedBy || '—'}</p>
                            {po.supplier && <p className="text-[11px] text-slate-400">{po.supplier}</p>}
                          </td>
                          <td className="py-3.5 px-4 text-center font-bold text-slate-900 align-top">
                            {po.requestQty} {po.unit || 'PCS'}
                          </td>
                          <td className="py-3.5 px-4 text-center align-top">
                            <span
                              className={`font-bold ${
                                (po.arrivalQty || 0) >= po.requestQty
                                  ? 'text-emerald-700'
                                  : (po.arrivalQty || 0) > 0
                                  ? 'text-amber-700'
                                  : 'text-slate-400'
                              }`}
                            >
                              {po.arrivalQty || 0} / {po.requestQty}
                            </span>
                          </td>
                          <td className="py-3.5 px-4 align-top">
                            {po.arrivalDate ? (
                              <div className="space-y-1">
                                <span className="inline-flex items-center gap-1 font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-md whitespace-nowrap">
                                  <Calendar size={11} /> {formatDateShortID(po.arrivalDate)}
                                </span>
                                {batches.length > 1 && (
                                  <div className="space-y-0.5 pl-1 border-l-2 border-emerald-200">
                                    {batches.map((b, bi) => (
                                      <p key={bi} className="text-[10px] text-slate-500 whitespace-nowrap">
                                        Batch {bi + 1}: <b>+{b.qty}</b> ({formatDateShortID(b.date)})
                                      </p>
                                    ))}
                                  </div>
                                )}
                              </div>
                            ) : (
                              <span className="text-slate-400">Belum datang</span>
                            )}
                          </td>
                          <td className="py-3.5 px-4 text-right font-mono font-bold text-slate-800 whitespace-nowrap align-top">
                            {po.costPrice ? `Rp ${Number(po.costPrice).toLocaleString('id-ID')}` : '—'}
                          </td>
                          <td className="py-3.5 px-4 text-center align-top whitespace-nowrap">
                            <span
                              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-[11px] font-bold ${meta.badgeCls}`}
                            >
                              <span className={`w-1.5 h-1.5 rounded-full ${meta.dotCls}`} />
                              {meta.label}
                            </span>
                          </td>
                          <td className="py-3.5 px-4 align-top max-w-[180px]">
                            <p className="text-slate-600 truncate" title={po.note || ''}>
                              {po.note || '—'}
                            </p>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="p-4 sm:px-6 bg-slate-50 border-t border-slate-100 rounded-b-3xl flex flex-wrap items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2 flex-wrap">
            <button
              type="button"
              onClick={() => {
                onClose();
                onCreatePO(sparepart);
              }}
              className="px-4 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold flex items-center gap-1.5 transition cursor-pointer shadow-xs"
            >
              <Plus size={14} /> Buat PO Sparepart Ini
            </button>
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenCustomers(sparepart);
              }}
              className="px-4 py-2.5 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 rounded-xl text-xs font-bold flex items-center gap-1.5 transition cursor-pointer"
            >
              <Users size={14} /> Lihat Customer Pemakai
            </button>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="px-5 py-2.5 bg-slate-900 hover:bg-slate-800 text-white rounded-xl text-xs font-bold transition cursor-pointer"
          >
            Tutup
          </button>
        </div>
      </div>
    </div>
  );
}
