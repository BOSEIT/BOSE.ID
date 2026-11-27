'use client';

import EnterSearchInput from '@/components/admin/EnterSearchInput';
import React, { useMemo, useRef, useState } from 'react';
import * as XLSX from 'xlsx';
import toast from 'react-hot-toast';
import {
  Check,
  CheckCircle2,
  Copy,
  Edit3,
  FileSpreadsheet,
  Layers,
  Maximize2,
  Minimize2,
  Package,
  PackageCheck,
  Plus,
  Search,
  Trash2,
  Truck,
  Upload,
  X,
} from 'lucide-react';
import { authHeaders } from '@/lib/ticketAccess';
import { PremiumConfirm } from '@/lib/premiumAlert';
import { SearchPickerInput } from './SparepartTagPicker';
import TablePagination from './TablePagination';
import {
  formatDateShortID,
  formatNextPONumber,
  inferProductCategory,
  matchServiceProduct,
  matchSparepartRecord,
  normalizePOStatus,
  parsePOExcelRows,
  PO_STATUS_META,
  resolveCategoryFromContext,
  type BrandItem,
  type ParsedPOExcelRow,
  type ServiceProductItem,
  type SparepartMasterItem,
  type SparepartPORecord,
  type SparepartPOStatus,
} from '@/lib/sparepartPo';

interface SparepartPOPanelProps {
  pos: SparepartPORecord[];
  spareparts: SparepartMasterItem[];
  serviceProducts: ServiceProductItem[];
  brands: BrandItem[];
  currentUserLabel: string;
  prefillSparepart?: SparepartMasterItem | null;
  initialSearch?: string;
  onClearPrefill?: () => void;
  onRefreshPOs?: () => void;
}

interface BatchDraftItem {
  sparepartId: string;
  sku: string;
  sparepartName: string;
  brand: string;
  relatedProductId: string;
  relatedProduct: string;
  productCategory: string;
  categoryAuto?: boolean;
  requestQty: string;
  unit: string;
  costPrice: string;
  sellingPrice: string;
  hsCode: string;
  note: string;
}

const emptyDraftItem = (): BatchDraftItem => ({
  sparepartId: '',
  sku: '',
  sparepartName: '',
  brand: 'Bose',
  relatedProductId: '',
  relatedProduct: '',
  productCategory: '',
  categoryAuto: false,
  requestQty: '1',
  unit: 'PCS',
  costPrice: '',
  sellingPrice: '',
  hsCode: '',
  note: '',
});

const getErrorMessage = (err: unknown, fallback = 'Terjadi kesalahan'): string =>
  err instanceof Error ? err.message : fallback;

function resolveSparepartContext(
  sp: SparepartMasterItem | null | undefined,
  serviceProducts: ServiceProductItem[]
) {
  const prod = sp?.productId ? serviceProducts.find(p => p.id === sp.productId) : null;
  const relatedName = prod?.name || sp?.relatedProduct || '';
  const category = resolveCategoryFromContext({
    sparepart: sp,
    product: prod,
    relatedProductName: relatedName,
    brand: sp?.brand || prod?.brand,
  });
  return {
    relatedProductId: sp?.productId || prod?.id || '',
    relatedProduct: relatedName,
    productCategory: category,
  };
}

const CATEGORY_BADGE: Record<string, string> = {
  CE: 'bg-sky-50 text-sky-700',
  PRO: 'bg-violet-50 text-violet-700',
  Breville: 'bg-amber-50 text-amber-800',
};

export default function SparepartPOPanel({
  pos,
  spareparts,
  serviceProducts,
  brands,
  currentUserLabel,
  prefillSparepart,
  initialSearch = '',
  onClearPrefill,
  onRefreshPOs,
}: SparepartPOPanelProps) {
  const [search, setSearch] = useState(initialSearch);
  const [statusFilter, setStatusFilter] = useState<'ALL' | SparepartPOStatus>('ALL');
  const [categoryFilter, setCategoryFilter] = useState<string>('ALL');
  const [poNumberFilter, setPoNumberFilter] = useState<string>('ALL');
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [isExpanded, setIsExpanded] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  // Batch Create PO Modal (initialized lazily when prefillSparepart is provided)
  const [showCreateModal, setShowCreateModal] = useState(() => Boolean(prefillSparepart));
  const [createHeader, setCreateHeader] = useState(() => {
    if (prefillSparepart) {
      return {
        poNumber: formatNextPONumber(pos),
        requestDate: new Date().toISOString().slice(0, 10),
        supplier: prefillSparepart.brand === 'Breville' ? 'Breville' : 'Bose Corporation',
        requestedBy: currentUserLabel || 'Gudang',
        status: 'ORDERED' as SparepartPOStatus,
        syncToMaster: true,
      };
    }
    return {
      poNumber: '',
      requestDate: new Date().toISOString().slice(0, 10),
      supplier: '',
      requestedBy: '',
      status: 'ORDERED' as SparepartPOStatus,
      syncToMaster: true,
    };
  });
  const [createItems, setCreateItems] = useState<BatchDraftItem[]>(() => {
    if (!prefillSparepart) return [emptyDraftItem()];
    const ctx = resolveSparepartContext(prefillSparepart, serviceProducts);
    return [
      {
        sparepartId: prefillSparepart.id || '',
        sku: prefillSparepart.partNumber || '',
        sparepartName: prefillSparepart.name || '',
        brand: prefillSparepart.brand || 'Bose',
        relatedProductId: ctx.relatedProductId,
        relatedProduct: ctx.relatedProduct,
        productCategory: ctx.productCategory,
        requestQty: String(prefillSparepart.suggestedQty || 1),
        unit: 'PCS',
        costPrice: prefillSparepart.costPrice ? String(prefillSparepart.costPrice) : '',
        sellingPrice: prefillSparepart.price ? String(prefillSparepart.price) : '',
        hsCode: prefillSparepart.hsCode || '',
        note: prefillSparepart.defaultNote || '',
      },
    ];
  });
  const [isCreating, setIsCreating] = useState(false);

  // Receive / Arrival Modal
  const [receiveTarget, setReceiveTarget] = useState<SparepartPORecord | null>(null);
  const [receiveForm, setReceiveForm] = useState({
    qty: '1',
    arrivalDate: new Date().toISOString().slice(0, 10),
    costPrice: '',
    sellingPrice: '',
    hsCode: '',
    note: '',
  });
  const [isReceiving, setIsReceiving] = useState(false);

  // Edit Item Modal
  const [editTarget, setEditTarget] = useState<SparepartPORecord | null>(null);
  const [editForm, setEditForm] = useState({
    poNumber: '',
    sku: '',
    sparepartName: '',
    brand: 'Bose',
    relatedProductId: '',
    relatedProduct: '',
    productCategory: '',
    requestQty: '1',
    unit: 'PCS',
    costPrice: '',
    sellingPrice: '',
    status: 'ORDERED' as SparepartPOStatus,
    requestDate: '',
    requestedBy: '',
    supplier: '',
    note: '',
    arrivalQty: '0',
    arrivalDate: '',
    hsCode: '',
    syncToMaster: true,
  });
  const [isSavingEdit, setIsSavingEdit] = useState(false);

  // Excel Import Preview Modal
  const excelInputRef = useRef<HTMLInputElement>(null);
  const [importPreview, setImportPreview] = useState<{
    fileName: string;
    items: ParsedPOExcelRow[];
    applyStock: boolean;
    syncToMaster: boolean;
  } | null>(null);
  const [isImporting, setIsImporting] = useState(false);

  const productById = useMemo(
    () => new Map(serviceProducts.map(p => [p.id, p])),
    [serviceProducts]
  );

  const resolveItemContext = useMemo(() => {
    return (sp: SparepartMasterItem) => {
      const prod = sp?.productId ? productById.get(sp.productId) : null;
      const relatedName = prod?.name || sp?.relatedProduct || '';
      const category = resolveCategoryFromContext({
        sparepart: sp,
        product: prod,
        relatedProductName: relatedName,
        brand: sp?.brand || prod?.brand,
      });
      return {
        relatedProductId: sp?.productId || prod?.id || '',
        relatedProduct: relatedName,
        productCategory: category,
      };
    };
  }, [productById]);

  const handleCopy = (text: string, id: string, label: string) => {
    if (!text) return;
    navigator.clipboard.writeText(text);
    setCopiedId(id);
    toast.success(`${label} disalin: ${text}`, { duration: 1400 });
    setTimeout(() => setCopiedId(null), 1500);
  };

  // Distinct PO Numbers for dropdown filter
  const poNumberOptions = useMemo(() => {
    const map = new Map<string, number>();
    for (const po of pos) {
      const num = String(po.poNumber || '').trim();
      if (!num) continue;
      map.set(num, (map.get(num) || 0) + 1);
    }
    return Array.from(map.entries()).sort((a, b) => b[0].localeCompare(a[0]));
  }, [pos]);

  // Enrich PO records with live master sparepart/product fallbacks if any field wasn't stored
  const enrichedPOs = useMemo(() => {
    const spById = new Map(spareparts.map(s => [s.id, s]));
    return pos.map(raw => {
      const sp = raw.sparepartId ? spById.get(raw.sparepartId) : null;
      const prodId = raw.relatedProductId || sp?.productId || '';
      const prod = prodId ? productById.get(prodId) : null;
      const status = normalizePOStatus(raw.status);
      const relatedProduct =
        raw.relatedProduct || prod?.name || sp?.relatedProduct || '';
      const productCategory = resolveCategoryFromContext({
        explicitCategory: raw.productCategory,
        product: prod,
        sparepart: sp,
        relatedProductName: relatedProduct,
        brand: raw.brand || sp?.brand || prod?.brand,
      });

      return {
        ...raw,
        status,
        sku: raw.sku || sp?.partNumber || '',
        sparepartName: raw.sparepartName || sp?.name || '',
        brand: raw.brand || sp?.brand || 'Bose',
        relatedProductId: prodId,
        relatedProduct,
        productCategory,
        requestQty: Number(raw.requestQty) || 0,
        arrivalQty: Number(raw.arrivalQty) || 0,
        costPrice: Number(raw.costPrice) || 0,
        sellingPrice: Number(raw.sellingPrice) || 0,
      } as SparepartPORecord;
    });
  }, [pos, spareparts, productById]);

  const stats = useMemo(() => {
    const uniquePOs = new Set<string>();
    let draftCount = 0;
    let orderedCount = 0;
    let partialCount = 0;
    let receivedCount = 0;
    let outstandingQty = 0;
    let totalArrivedQty = 0;
    let totalCostValue = 0;

    for (const p of enrichedPOs) {
      if (p.poNumber) uniquePOs.add(p.poNumber);
      if (p.status === 'DRAFT') draftCount++;
      else if (p.status === 'ORDERED') orderedCount++;
      else if (p.status === 'PARTIAL') partialCount++;
      else if (p.status === 'RECEIVED') receivedCount++;

      if (p.status === 'DRAFT' || p.status === 'ORDERED' || p.status === 'PARTIAL') {
        outstandingQty += Math.max(0, p.requestQty - p.arrivalQty);
      }
      totalArrivedQty += p.arrivalQty;
      if (p.status !== 'CANCELLED') {
        totalCostValue += (p.costPrice || 0) * (p.requestQty || 0);
      }
    }

    return {
      totalItems: enrichedPOs.length,
      uniquePOCount: uniquePOs.size,
      draftCount,
      orderedCount,
      partialCount,
      receivedCount,
      outstandingQty,
      totalArrivedQty,
      totalCostValue,
    };
  }, [enrichedPOs]);

  const filteredPOs = useMemo(() => {
    const q = search.toLowerCase().trim();
    return enrichedPOs.filter(po => {
      if (statusFilter !== 'ALL' && po.status !== statusFilter) return false;
      if (categoryFilter !== 'ALL') {
        const cat = (po.productCategory || '').toUpperCase();
        if (categoryFilter === 'EMPTY' ? !!cat : cat !== categoryFilter.toUpperCase()) return false;
      }
      if (poNumberFilter !== 'ALL' && (po.poNumber || '') !== poNumberFilter) return false;
      if (!q) return true;
      return (
        (po.poNumber || '').toLowerCase().includes(q) ||
        (po.sku || '').toLowerCase().includes(q) ||
        (po.sparepartName || '').toLowerCase().includes(q) ||
        (po.relatedProduct || '').toLowerCase().includes(q) ||
        (po.productCategory || '').toLowerCase().includes(q) ||
        (po.hsCode || '').toLowerCase().includes(q) ||
        (po.supplier || '').toLowerCase().includes(q) ||
        (po.requestedBy || '').toLowerCase().includes(q) ||
        (po.note || '').toLowerCase().includes(q)
      );
    });
  }, [enrichedPOs, statusFilter, categoryFilter, poNumberFilter, search]);

  const totalPages = Math.max(1, Math.ceil(filteredPOs.length / pageSize));
  const safePage = Math.min(currentPage, totalPages);

  const paginatedPOs = useMemo(() => {
    const start = (safePage - 1) * pageSize;
    return filteredPOs.slice(start, start + pageSize);
  }, [filteredPOs, safePage, pageSize]);

  const callPOApi = async (payload: Record<string, unknown>) => {
    const res = await fetch('/api/sparepart/po', {
      method: 'POST',
      headers: await authHeaders(),
      body: JSON.stringify(payload),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `Gagal (${res.status})`);
    return data;
  };

  const closeCreateModal = () => {
    setShowCreateModal(false);
    if (prefillSparepart) onClearPrefill?.();
  };

  // ── OPEN CREATE MODAL ─────────────────────────────────────────────────────
  const handleOpenCreate = () => {
    setCreateHeader({
      poNumber: formatNextPONumber(pos),
      requestDate: new Date().toISOString().slice(0, 10),
      supplier: 'Bose Corporation',
      requestedBy: currentUserLabel || 'Gudang',
      status: 'ORDERED',
      syncToMaster: true,
    });
    setCreateItems([emptyDraftItem()]);
    setShowCreateModal(true);
  };

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!createHeader.poNumber.trim()) return toast.error('Nomor PO wajib diisi!');
    const valid = createItems.filter(i => i.sparepartName.trim() || i.sku.trim());
    if (valid.length === 0) return toast.error('Isi minimal 1 sparepart!');

    setIsCreating(true);
    const toastId = toast.loading(`Menyimpan PO ${createHeader.poNumber}...`);
    try {
      const res = await callPOApi({
        action: 'create_batch',
        poNumber: createHeader.poNumber.trim(),
        requestDate: createHeader.requestDate,
        supplier: createHeader.supplier.trim(),
        requestedBy: createHeader.requestedBy.trim(),
        status: createHeader.status,
        syncToMaster: createHeader.syncToMaster,
        items: valid.map(i => ({
          sparepartId: i.sparepartId || undefined,
          sku: i.sku.trim(),
          sparepartName: i.sparepartName.trim(),
          brand: i.brand || 'Bose',
          relatedProductId: i.relatedProductId,
          relatedProduct: i.relatedProduct.trim(),
          productCategory: i.productCategory,
          requestQty: Math.max(1, Number(i.requestQty) || 1),
          unit: i.unit || 'PCS',
          costPrice: Number(i.costPrice) || 0,
          sellingPrice: Number(i.sellingPrice) || 0,
          hsCode: i.hsCode.trim(),
          note: i.note.trim(),
        })),
      });
      toast.success(`PO ${res.poNumber} tersimpan (${res.count} item)!`, { id: toastId });
      closeCreateModal();
      onRefreshPOs?.();
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Gagal menyimpan PO'), { id: toastId });
    } finally {
      setIsCreating(false);
    }
  };

  // ── QUICK STATUS CHANGE (e.g. Draft -> Ordered) ───────────────────────────
  const handleQuickStatus = async (po: SparepartPORecord, status: SparepartPOStatus) => {
    setBusyId(po.id);
    const toastId = toast.loading('Memperbarui status PO...');
    try {
      await callPOApi({ action: 'update_status', id: po.id, status });
      toast.success(`Status diubah ke ${PO_STATUS_META[status].label}`, { id: toastId });
      onRefreshPOs?.();
    } catch (err: unknown) {
      toast.error(getErrorMessage(err), { id: toastId });
    } finally {
      setBusyId(null);
    }
  };

  // ── OPEN RECEIVE (ARRIVAL) MODAL ──────────────────────────────────────────
  const handleOpenReceive = (po: SparepartPORecord) => {
    const remaining = Math.max(1, po.requestQty - po.arrivalQty);
    setReceiveTarget(po);
    setReceiveForm({
      qty: String(remaining),
      arrivalDate: new Date().toISOString().slice(0, 10),
      costPrice: po.costPrice ? String(po.costPrice) : '',
      sellingPrice: po.sellingPrice ? String(po.sellingPrice) : '',
      hsCode: po.hsCode || '',
      note: '',
    });
  };

  const handleReceiveSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!receiveTarget) return;
    const qty = Math.floor(Number(receiveForm.qty) || 0);
    if (qty <= 0) return toast.error('Arrival Qty minimal 1');

    setIsReceiving(true);
    const toastId = toast.loading('Mencatat kedatangan & memperbarui stok...');
    try {
      const res = await callPOApi({
        action: 'receive',
        id: receiveTarget.id,
        qty,
        arrivalDate: receiveForm.arrivalDate,
        costPrice: receiveForm.costPrice !== '' ? Number(receiveForm.costPrice) || 0 : undefined,
        sellingPrice: receiveForm.sellingPrice !== '' ? Number(receiveForm.sellingPrice) || 0 : undefined,
        hsCode: receiveForm.hsCode.trim(),
        note: receiveForm.note.trim(),
      });

      const waitingT = res?.waitingApprovals?.tickets || [];
      const waitingS = res?.waitingApprovals?.storeRequests || [];
      const waitingMsg =
        waitingT.length + waitingS.length > 0
          ? ` Ada ${waitingT.length} tiket & ${waitingS.length} request toko menunggu ACC!`
          : '';

      toast.success(
        `Stok +${qty} pcs masuk dari PO ${receiveTarget.poNumber || ''} (${res.newStatus}).${waitingMsg}`,
        { id: toastId, duration: waitingMsg ? 7000 : 4000 }
      );
      setReceiveTarget(null);
      onRefreshPOs?.();
    } catch (err: unknown) {
      toast.error(getErrorMessage(err), { id: toastId });
    } finally {
      setIsReceiving(false);
    }
  };

  // ── OPEN EDIT MODAL ───────────────────────────────────────────────────────
  const handleOpenEdit = (po: SparepartPORecord) => {
    setEditTarget(po);
    setEditForm({
      poNumber: po.poNumber || '',
      sku: po.sku || '',
      sparepartName: po.sparepartName || '',
      brand: po.brand || 'Bose',
      relatedProductId: po.relatedProductId || '',
      relatedProduct: po.relatedProduct || '',
      productCategory: po.productCategory || '',
      requestQty: String(po.requestQty || 1),
      unit: po.unit || 'PCS',
      costPrice: po.costPrice ? String(po.costPrice) : '',
      sellingPrice: po.sellingPrice ? String(po.sellingPrice) : '',
      status: po.status,
      requestDate: po.requestDate || '',
      requestedBy: po.requestedBy || '',
      supplier: po.supplier || '',
      note: po.note || '',
      arrivalQty: String(po.arrivalQty || 0),
      arrivalDate: po.arrivalDate || '',
      hsCode: po.hsCode || '',
      syncToMaster: true,
    });
  };

  const handleEditSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editTarget) return;
    setIsSavingEdit(true);
    const toastId = toast.loading('Menyimpan perubahan PO...');
    try {
      await callPOApi({
        action: 'update_item',
        id: editTarget.id,
        poNumber: editForm.poNumber.trim(),
        sku: editForm.sku.trim(),
        sparepartName: editForm.sparepartName.trim(),
        brand: editForm.brand,
        relatedProductId: editForm.relatedProductId,
        relatedProduct: editForm.relatedProduct.trim(),
        productCategory: editForm.productCategory,
        requestQty: Math.max(1, Number(editForm.requestQty) || 1),
        unit: editForm.unit || 'PCS',
        costPrice: Number(editForm.costPrice) || 0,
        sellingPrice: Number(editForm.sellingPrice) || 0,
        status: editForm.status,
        requestDate: editForm.requestDate,
        requestedBy: editForm.requestedBy.trim(),
        supplier: editForm.supplier.trim(),
        note: editForm.note.trim(),
        arrivalQty: Math.max(0, Number(editForm.arrivalQty) || 0),
        arrivalDate: editForm.arrivalDate,
        hsCode: editForm.hsCode.trim(),
        syncToMaster: editForm.syncToMaster,
      });
      toast.success('Baris PO diperbarui!', { id: toastId });
      setEditTarget(null);
      onRefreshPOs?.();
    } catch (err: unknown) {
      toast.error(getErrorMessage(err), { id: toastId });
    } finally {
      setIsSavingEdit(false);
    }
  };

  // ── DELETE PO ITEM ────────────────────────────────────────────────────────
  const handleDeleteItem = async (po: SparepartPORecord) => {
    const hasArrival = po.arrivalQty > 0;
    const confirmRes = await PremiumConfirm.fire({
      title: `Hapus PO ${po.poNumber || ''}?`,
      text: hasArrival
        ? `Item "${po.sparepartName}" sudah pernah mencatat kedatangan ${po.arrivalQty} pcs. Hapus data PO ini? (Stok gudang tetap aman atau bisa dicentang opsi tarik stok).`
        : `Yakin hapus "${po.sparepartName}" dari daftar PO?`,
      ...(hasArrival
        ? {
            input: 'checkbox',
            inputPlaceholder: `Kurangi juga stok gudang sebanyak -${po.arrivalQty} pcs`,
          }
        : {}),
      showCancelButton: true,
      confirmButtonText: 'Ya, Hapus',
      cancelButtonText: 'Batal',
    });
    if (!confirmRes.isConfirmed) return;

    setBusyId(po.id);
    const toastId = toast.loading('Menghapus item PO...');
    try {
      await callPOApi({
        action: 'delete_item',
        id: po.id,
        reverseStock: hasArrival ? !!confirmRes.value : false,
      });
      toast.success('Item PO dihapus.', { id: toastId });
      onRefreshPOs?.();
    } catch (err: unknown) {
      toast.error(getErrorMessage(err), { id: toastId });
    } finally {
      setBusyId(null);
    }
  };

  // ── EXCEL IMPORT ──────────────────────────────────────────────────────────
  const handleExcelFileSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const buf = await file.arrayBuffer();
      const wb = XLSX.read(buf, { type: 'array' });
      const fallbackPo = file.name.replace(/\.(xlsx?|csv)$/i, '').trim();
      const allItems: ParsedPOExcelRow[] = [];

      for (const sheetName of wb.SheetNames) {
        const sheet = wb.Sheets[sheetName];
        const rows: unknown[][] = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '', raw: false });
        const parsed = parsePOExcelRows(rows, { defaultPoNumber: fallbackPo });
        for (const item of parsed.items) {
          // Enrich preview with matched master product/category
          const sp = matchSparepartRecord(item.sku, item.sparepartName, spareparts);
          const prodMatch = item.relatedProduct
            ? matchServiceProduct(item.relatedProduct, item.brand, serviceProducts)
            : { product: null, resolvedName: '', category: '' };
          const spCtx = sp ? resolveItemContext(sp) : null;
          allItems.push({
            ...item,
            relatedProduct: prodMatch.resolvedName || spCtx?.relatedProduct || item.relatedProduct,
            productCategory: item.productCategory || prodMatch.category || spCtx?.productCategory || '',
          });
        }
      }

      if (allItems.length === 0) {
        toast.error('Tidak ada baris PO yang terbaca dari Excel. Cek format header (PART NUMBER / SKU & DESCRIPTIONS / NAMA PRODUK).');
        return;
      }

      setImportPreview({
        fileName: file.name,
        items: allItems,
        applyStock: allItems.some(i => i.arrivalQty > 0),
        syncToMaster: true,
      });
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Gagal membaca file Excel'));
    } finally {
      if (excelInputRef.current) excelInputRef.current.value = '';
    }
  };

  const handleConfirmImport = async () => {
    if (!importPreview) return;
    setIsImporting(true);
    const toastId = toast.loading(`Mengimpor ${importPreview.items.length} baris PO...`);
    try {
      const res = await callPOApi({
        action: 'bulk_import',
        items: importPreview.items,
        applyStock: importPreview.applyStock,
        syncToMaster: importPreview.syncToMaster,
      });
      toast.success(
        `Selesai! ${res.importedCount} item masuk${res.skippedCount ? `, ${res.skippedCount} duplikat dilewati` : ''}${res.newSparepartsCreated ? `, ${res.newSparepartsCreated} SKU baru ditambah ke Master` : ''}.`,
        { id: toastId, duration: 6000 }
      );
      setImportPreview(null);
      onRefreshPOs?.();
    } catch (err: unknown) {
      toast.error(getErrorMessage(err), { id: toastId });
    } finally {
      setIsImporting(false);
    }
  };

  const panelBody = (
    <div className={isExpanded ? 'fixed inset-0 z-[110] bg-[#F8FAFC] flex flex-col p-4 sm:p-6 overflow-y-auto custom-scrollbar' : 'space-y-5'}>
      <div className={isExpanded ? 'max-w-[1800px] w-full mx-auto space-y-5' : 'space-y-5'}>
        {/* Header Bar */}
        <div className="bg-white border border-slate-200/80 rounded-2xl p-4 sm:p-5 shadow-xs flex flex-col xl:flex-row xl:items-center justify-between gap-4">
          <div className="flex items-start gap-3.5">
            <div className="w-11 h-11 bg-slate-900 text-white rounded-2xl flex items-center justify-center shrink-0 shadow-xs">
              <Package size={20} />
            </div>
            <div>
              <div className="flex items-center gap-2.5 flex-wrap">
                <h2 className="text-lg font-bold text-slate-900">PO Sparepart</h2>
                <span className="bg-slate-100 text-slate-700 border border-slate-200 font-mono text-xs font-bold px-2.5 py-0.5 rounded-full">
                  {stats.uniquePOCount} No. PO &middot; {stats.totalItems} Item
                </span>
              </div>
              <p className="text-xs text-slate-500 mt-0.5">
                Monitor order sparepart ke supplier, sinkron ke Master Sparepart &amp; Produk (CE/PRO), serta catat kedatangan bertahap.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            <input
              ref={excelInputRef}
              type="file"
              accept=".xlsx,.xls,.csv"
              onChange={handleExcelFileSelect}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => excelInputRef.current?.click()}
              className="px-3.5 py-2.5 bg-white border border-slate-200 hover:border-slate-300 hover:bg-slate-50 rounded-xl text-xs font-bold text-slate-700 flex items-center gap-1.5 transition shadow-2xs cursor-pointer"
            >
              <Upload size={14} className="text-blue-600" /> Import Excel PO
            </button>
            <button
              type="button"
              onClick={() => setIsExpanded(v => !v)}
              className="px-3.5 py-2.5 bg-white border border-slate-200 hover:border-slate-300 hover:bg-slate-50 rounded-xl text-xs font-bold text-slate-700 flex items-center gap-1.5 transition shadow-2xs cursor-pointer"
              title={isExpanded ? 'Kecilkan tampilan' : 'Perlebar tampilan tabel (Fullscreen)'}
            >
              {isExpanded ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
              <span className="hidden sm:inline">{isExpanded ? 'Keluar Lebar' : 'Mode Lebar'}</span>
            </button>
            <button
              type="button"
              onClick={handleOpenCreate}
              className="px-4 py-2.5 bg-slate-950 hover:bg-slate-800 text-white rounded-xl text-xs font-bold flex items-center gap-1.5 transition shadow-sm cursor-pointer"
            >
              <Plus size={15} /> Buat PO Sparepart
            </button>
          </div>
        </div>

        {/* KPI Cards */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
          <div className="bg-white border border-slate-200/80 rounded-2xl p-4 shadow-2xs">
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs font-bold text-slate-500">Total Item PO</span>
              <span className="w-8 h-8 rounded-xl bg-slate-100 text-slate-600 flex items-center justify-center">
                <Layers size={15} />
              </span>
            </div>
            <p className="text-2xl font-bold text-slate-900">{stats.totalItems}</p>
            <p className="text-[11px] text-slate-500 mt-1">
              Dari <b>{stats.uniquePOCount}</b> nomor PO
            </p>
          </div>

          <div className="bg-white border border-slate-200/80 rounded-2xl p-4 shadow-2xs">
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs font-bold text-blue-700">Ordered / Draft</span>
              <span className="w-8 h-8 rounded-xl bg-blue-50 text-blue-600 flex items-center justify-center">
                <Truck size={15} />
              </span>
            </div>
            <p className="text-2xl font-bold text-slate-900">{stats.orderedCount + stats.draftCount}</p>
            <p className="text-[11px] text-slate-500 mt-1">
              Outstanding: <b className="text-blue-700">{stats.outstandingQty} pcs</b> belum tiba
            </p>
          </div>

          <div className="bg-white border border-slate-200/80 rounded-2xl p-4 shadow-2xs">
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs font-bold text-amber-700">Partial Datang</span>
              <span className="w-8 h-8 rounded-xl bg-amber-50 text-amber-600 flex items-center justify-center">
                <Package size={15} />
              </span>
            </div>
            <p className="text-2xl font-bold text-slate-900">{stats.partialCount}</p>
            <p className="text-[11px] text-slate-500 mt-1">Datang sebagian, sisa menyusul</p>
          </div>

          <div className="bg-white border border-slate-200/80 rounded-2xl p-4 shadow-2xs">
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs font-bold text-emerald-700">Selesai (Received)</span>
              <span className="w-8 h-8 rounded-xl bg-emerald-50 text-emerald-600 flex items-center justify-center">
                <CheckCircle2 size={15} />
              </span>
            </div>
            <p className="text-2xl font-bold text-slate-900">{stats.receivedCount}</p>
            <p className="text-[11px] text-slate-500 mt-1">
              Total tiba: <b className="text-emerald-700">{stats.totalArrivedQty} pcs</b>
            </p>
          </div>
        </div>

        {/* Filter & Search Bar */}
        <div className="bg-white border border-slate-200/80 rounded-2xl p-4 shadow-2xs space-y-3.5">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div className="flex items-center gap-1.5 overflow-x-auto pb-1 lg:pb-0 custom-scrollbar">
              {(
                [
                  ['ALL', `Semua (${enrichedPOs.length})`],
                  ['DRAFT', `Draft (${stats.draftCount})`],
                  ['ORDERED', `Ordered (${stats.orderedCount})`],
                  ['PARTIAL', `Partial (${stats.partialCount})`],
                  ['RECEIVED', `Received (${stats.receivedCount})`],
                  ['CANCELLED', 'Cancelled'],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => {
                    setStatusFilter(key);
                    setCurrentPage(1);
                  }}
                  className={`px-3.5 py-2 rounded-xl text-xs font-bold whitespace-nowrap transition cursor-pointer ${
                    statusFilter === key
                      ? 'bg-slate-950 text-white shadow-2xs'
                      : 'bg-slate-100 hover:bg-slate-200 text-slate-600'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            {(statusFilter !== 'ALL' || categoryFilter !== 'ALL' || poNumberFilter !== 'ALL' || search) && (
              <button
                type="button"
                onClick={() => {
                  setStatusFilter('ALL');
                  setCategoryFilter('ALL');
                  setPoNumberFilter('ALL');
                  setSearch('');
                  setCurrentPage(1);
                }}
                className="text-xs font-bold text-rose-600 hover:text-rose-800 underline self-end lg:self-auto cursor-pointer"
              >
                Reset Filter
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-3 pt-3 border-t border-slate-100">
            <div className="lg:col-span-6 relative">
              <Search size={15} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
              <EnterSearchInput
                placeholder="Cari No. PO, SKU, Nama Produk, Related Produk, HS Code, Req By, Note ↵"
                value={search}
                onSearch={(term) => {
                  setSearch(term);
                  setCurrentPage(1);
                }}
                className="w-full bg-slate-50 border border-slate-200 pl-10 pr-8 py-2.5 rounded-xl text-xs font-semibold text-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-950 focus:bg-white transition"
              />
              {search && (
                <button
                  type="button"
                  aria-label="Hapus pencarian"
                  onClick={() => {
                    setSearch('');
                    setCurrentPage(1);
                  }}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-black cursor-pointer"
                >
                  <X size={14} />
                </button>
              )}
            </div>

            <div className="lg:col-span-3">
              <select
                value={poNumberFilter}
                onChange={e => {
                  setPoNumberFilter(e.target.value);
                  setCurrentPage(1);
                }}
                className="w-full bg-slate-50 border border-slate-200 px-3.5 py-2.5 rounded-xl text-xs font-bold text-slate-700 focus:outline-none focus:ring-2 focus:ring-slate-950 cursor-pointer"
              >
                <option value="ALL">Semua No. PO ({poNumberOptions.length})</option>
                {poNumberOptions.map(([num, count]) => (
                  <option key={num} value={num}>
                    PO {num} ({count} item)
                  </option>
                ))}
              </select>
            </div>

            <div className="lg:col-span-3">
              <select
                value={categoryFilter}
                onChange={e => {
                  setCategoryFilter(e.target.value);
                  setCurrentPage(1);
                }}
                className="w-full bg-slate-50 border border-slate-200 px-3.5 py-2.5 rounded-xl text-xs font-bold text-slate-700 focus:outline-none focus:ring-2 focus:ring-slate-950 cursor-pointer"
              >
                <option value="ALL">Semua Kategori (CE / PRO / Breville)</option>
                <option value="CE">CE (Consumer Electronics)</option>
                <option value="PRO">PRO (Professional)</option>
                <option value="BREVILLE">Breville</option>
                <option value="EMPTY">Belum Ada Kategori</option>
              </select>
            </div>
          </div>
        </div>

        {/* Main Roomy & Calm Table */}
        <div className="bg-white border border-slate-200/80 rounded-2xl shadow-2xs overflow-hidden">
          {filteredPOs.length === 0 ? (
            <div className="py-20 text-center px-4">
              <Package size={36} className="text-slate-300 mx-auto mb-3" />
              <p className="text-sm font-semibold text-slate-600">
                {pos.length === 0 ? 'Belum ada PO Sparepart' : 'Tidak ada PO yang cocok dengan filter'}
              </p>
              <p className="text-xs text-slate-400 mt-1">
                Klik &quot;Buat PO Sparepart&quot; atau &quot;Import Excel PO&quot; untuk menambahkan data PO.
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto custom-scrollbar">
              <table className="w-full min-w-[1620px] text-left border-collapse text-[13px]">
                <thead className="sticky top-0 z-20 bg-slate-50/95 backdrop-blur-xs border-b border-slate-200 text-xs font-semibold text-slate-500 select-none">
                  <tr>
                    <th className="py-3.5 px-3 w-12 text-center sticky left-0 z-30 bg-slate-50/95 border-r border-slate-100">
                      No
                    </th>
                    <th className="py-3.5 px-4 w-32 sticky left-12 z-30 bg-slate-50/95 border-r border-slate-200/70">
                      No. PO
                    </th>
                    <th className="py-3.5 px-4 w-36">SKU</th>
                    <th className="py-3.5 px-4 min-w-[230px]">Nama Produk</th>
                    <th className="py-3.5 px-4 min-w-[175px]">Related Produk</th>
                    <th className="py-3.5 px-3 text-center w-24">Kategori</th>
                    <th className="py-3.5 px-3 text-center w-24">Qty Req</th>
                    <th className="py-3.5 px-4 text-right w-32">Modal</th>
                    <th className="py-3.5 px-4 text-right w-32">Harga Jual</th>
                    <th className="py-3.5 px-3 text-center w-28">Status</th>
                    <th className="py-3.5 px-4 w-32">Tgl Request</th>
                    <th className="py-3.5 px-4 min-w-[170px]">Note</th>
                    <th className="py-3.5 px-3 text-center w-28">Arrival Qty</th>
                    <th className="py-3.5 px-4 w-32">Arrival Date</th>
                    <th className="py-3.5 px-4 w-32">HS Code</th>
                    <th className="py-3.5 px-4 text-right w-36 sticky right-0 z-30 bg-slate-50/95 border-l border-slate-200/70">
                      Aksi
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {paginatedPOs.map((po, idx) => {
                    const rowNo = (safePage - 1) * pageSize + idx + 1;
                    const meta = PO_STATUS_META[po.status];
                    const progressPct =
                      po.requestQty > 0
                        ? Math.min(100, Math.round((po.arrivalQty / po.requestQty) * 100))
                        : 0;
                    const batches = Array.isArray(po.arrivals) ? po.arrivals : [];
                    const showProgressBar = po.status !== 'CANCELLED' && po.arrivalQty < po.requestQty;

                    return (
                      <tr key={po.id} className="group bg-white hover:bg-slate-50/90 transition-colors">
                        {/* NO */}
                        <td className="py-3.5 px-3 text-center font-mono text-xs text-slate-400 tabular-nums align-top sticky left-0 z-10 bg-white group-hover:bg-slate-50 border-r border-slate-100/80 transition-colors">
                          {rowNo}
                        </td>

                        {/* NO. PO */}
                        <td className="py-3.5 px-4 align-top whitespace-nowrap sticky left-12 z-10 bg-white group-hover:bg-slate-50 border-r border-slate-100 transition-colors">
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => {
                                setPoNumberFilter(po.poNumber || 'ALL');
                                setCurrentPage(1);
                              }}
                              className="font-mono text-xs font-semibold text-slate-900 hover:text-blue-600 cursor-pointer transition"
                              title="Filter No. PO ini"
                            >
                              {po.poNumber || '—'}
                            </button>
                            {po.poNumber && (
                              <button
                                type="button"
                                onClick={() => handleCopy(po.poNumber, `po-${po.id}`, 'No. PO')}
                                className={`p-0.5 cursor-pointer transition-opacity ${
                                  copiedId === `po-${po.id}`
                                    ? 'opacity-100 text-emerald-600'
                                    : 'opacity-0 group-hover:opacity-100 text-slate-400 hover:text-slate-800'
                                }`}
                                title="Salin No. PO"
                              >
                                {copiedId === `po-${po.id}` ? <Check size={12} /> : <Copy size={12} />}
                              </button>
                            )}
                          </div>
                          {po.requestedBy && (
                            <p className="text-[11px] text-slate-400 mt-0.5 truncate max-w-[110px]">
                              {po.requestedBy}
                            </p>
                          )}
                        </td>

                        {/* SKU */}
                        <td className="py-3.5 px-4 align-top whitespace-nowrap">
                          {po.sku ? (
                            <div className="flex items-center gap-1.5">
                              <span className="font-mono text-xs font-medium text-slate-700">
                                {po.sku}
                              </span>
                              <button
                                type="button"
                                onClick={() => handleCopy(po.sku, `sku-${po.id}`, 'SKU')}
                                className={`p-0.5 cursor-pointer transition-opacity ${
                                  copiedId === `sku-${po.id}`
                                    ? 'opacity-100 text-emerald-600'
                                    : 'opacity-0 group-hover:opacity-100 text-slate-400 hover:text-slate-800'
                                }`}
                                title="Salin SKU"
                              >
                                {copiedId === `sku-${po.id}` ? <Check size={12} /> : <Copy size={12} />}
                              </button>
                            </div>
                          ) : (
                            <span className="text-slate-300">—</span>
                          )}
                        </td>

                        {/* NAMA PRODUK */}
                        <td className="py-3.5 px-4 align-top">
                          <p className="font-semibold text-slate-900 leading-snug">
                            {po.sparepartName}
                          </p>
                          {(po.brand || po.supplier) && (
                            <p className="text-[11px] text-slate-400 mt-0.5 truncate max-w-[230px]">
                              {[po.brand, po.supplier].filter(Boolean).join(' · ')}
                            </p>
                          )}
                        </td>

                        {/* RELATED PRODUK */}
                        <td className="py-3.5 px-4 align-top">
                          {po.relatedProduct ? (
                            <span className="text-xs font-medium text-slate-700 leading-snug block">
                              {po.relatedProduct}
                            </span>
                          ) : (
                            <span className="text-slate-300">—</span>
                          )}
                        </td>

                        {/* PRODUK KATEGORI (CE/PRO) */}
                        <td className="py-3.5 px-3 text-center align-top whitespace-nowrap">
                          {po.productCategory ? (
                            <span
                              className={`inline-block text-[11px] font-semibold px-2.5 py-0.5 rounded-full ${
                                CATEGORY_BADGE[po.productCategory] || 'bg-slate-100 text-slate-600'
                              }`}
                            >
                              {po.productCategory}
                            </span>
                          ) : (
                            <span className="text-slate-300">—</span>
                          )}
                        </td>

                        {/* QTY REQUEST */}
                        <td className="py-3.5 px-3 text-center align-top whitespace-nowrap tabular-nums">
                          <span className="font-semibold text-slate-900">{po.requestQty}</span>
                          <span className="text-[11px] text-slate-400 ml-1">
                            {po.unit || 'pcs'}
                          </span>
                        </td>

                        {/* MODAL */}
                        <td className="py-3.5 px-4 text-right align-top whitespace-nowrap font-mono text-xs tabular-nums text-slate-600">
                          {po.costPrice > 0 ? (
                            `Rp ${po.costPrice.toLocaleString('id-ID')}`
                          ) : (
                            <span className="text-slate-300 font-sans">—</span>
                          )}
                        </td>

                        {/* HARGA JUAL */}
                        <td className="py-3.5 px-4 text-right align-top whitespace-nowrap font-mono text-xs font-semibold tabular-nums text-slate-900">
                          {po.sellingPrice > 0 ? (
                            `Rp ${po.sellingPrice.toLocaleString('id-ID')}`
                          ) : (
                            <span className="text-slate-300 font-sans font-normal">—</span>
                          )}
                        </td>

                        {/* STATUS */}
                        <td className="py-3.5 px-3 text-center align-top whitespace-nowrap">
                          <span
                            className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-semibold ${meta.badgeCls}`}
                          >
                            <span className={`w-1.5 h-1.5 rounded-full ${meta.dotCls}`} />
                            {meta.label}
                          </span>
                        </td>

                        {/* TANGGAL REQUEST */}
                        <td className="py-3.5 px-4 align-top whitespace-nowrap text-xs text-slate-600">
                          {formatDateShortID(po.requestDate)}
                        </td>

                        {/* NOTE */}
                        <td className="py-3.5 px-4 align-top max-w-[200px]">
                          {po.note ? (
                            <p
                              className="text-slate-500 text-xs leading-relaxed line-clamp-2"
                              title={po.note}
                            >
                              {po.note}
                            </p>
                          ) : (
                            <span className="text-slate-300">—</span>
                          )}
                        </td>

                        {/* ARRIVAL QTY */}
                        <td className="py-3.5 px-3 align-top text-center whitespace-nowrap">
                          <div className="inline-flex flex-col items-center gap-1">
                            <span
                              className={`font-mono text-xs font-semibold tabular-nums ${
                                po.arrivalQty >= po.requestQty
                                  ? 'text-emerald-700'
                                  : po.arrivalQty > 0
                                  ? 'text-amber-700'
                                  : 'text-slate-400'
                              }`}
                            >
                              {po.arrivalQty} / {po.requestQty}
                            </span>
                            {showProgressBar && (
                              <div className="w-16 h-1 bg-slate-100 rounded-full overflow-hidden">
                                <div
                                  className={`h-full rounded-full transition-all ${
                                    po.arrivalQty > 0 ? 'bg-amber-500' : 'bg-slate-200'
                                  }`}
                                  style={{ width: `${progressPct}%` }}
                                />
                              </div>
                            )}
                          </div>
                        </td>

                        {/* ARRIVAL DATE */}
                        <td className="py-3.5 px-4 align-top whitespace-nowrap">
                          {po.arrivalDate ? (
                            <div>
                              <span className="text-xs font-medium text-emerald-700">
                                {formatDateShortID(po.arrivalDate)}
                              </span>
                              {batches.length > 1 && (
                                <p className="text-[11px] text-slate-400">
                                  {batches.length} batch
                                </p>
                              )}
                            </div>
                          ) : (
                            <span className="text-slate-300">—</span>
                          )}
                        </td>

                        {/* HS CODE */}
                        <td className="py-3.5 px-4 align-top whitespace-nowrap">
                          {po.hsCode ? (
                            <span className="font-mono text-xs text-slate-600">
                              {po.hsCode}
                            </span>
                          ) : (
                            <span className="text-slate-300">—</span>
                          )}
                        </td>

                        {/* AKSI */}
                        <td className="py-3.5 px-4 text-right align-top whitespace-nowrap sticky right-0 z-10 bg-white group-hover:bg-slate-50 border-l border-slate-100 transition-colors">
                          <div className="flex items-center justify-end gap-1.5">
                            {po.status === 'DRAFT' && (
                              <button
                                type="button"
                                disabled={busyId === po.id}
                                onClick={() => handleQuickStatus(po, 'ORDERED')}
                                className="px-2.5 py-1.5 bg-blue-600 hover:bg-blue-700 text-white rounded-lg text-[11px] font-semibold transition cursor-pointer disabled:opacity-50"
                                title="Tandai sudah diorder ke supplier"
                              >
                                Order
                              </button>
                            )}
                            {(po.status === 'ORDERED' || po.status === 'PARTIAL') && (
                              <button
                                type="button"
                                disabled={busyId === po.id}
                                onClick={() => handleOpenReceive(po)}
                                className="px-2.5 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-[11px] font-semibold flex items-center gap-1 transition cursor-pointer disabled:opacity-50"
                                title="Catat barang datang (partial atau full)"
                              >
                                <PackageCheck size={12} /> Terima
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => handleOpenEdit(po)}
                              className="p-1.5 text-slate-400 hover:text-slate-900 hover:bg-slate-100 rounded-lg transition cursor-pointer"
                              title="Edit baris PO"
                            >
                              <Edit3 size={14} />
                            </button>
                            <button
                              type="button"
                              disabled={busyId === po.id}
                              onClick={() => handleDeleteItem(po)}
                              className="p-1.5 text-slate-300 hover:text-rose-600 hover:bg-rose-50 rounded-lg transition cursor-pointer"
                              title="Hapus baris PO"
                            >
                              <Trash2 size={14} />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          <TablePagination
            currentPage={safePage}
            totalPages={totalPages}
            totalItems={filteredPOs.length}
            pageSize={pageSize}
            onPageChange={setCurrentPage}
            onPageSizeChange={size => {
              setPageSize(size);
              setCurrentPage(1);
            }}
            itemLabel="item PO"
          />
        </div>
      </div>

      {/* ───────────────────────────────────────────────────────────────────────
          MODAL: BUAT PO SPAREPART (BATCH MULTI-ITEM)
         ─────────────────────────────────────────────────────────────────────── */}
      {showCreateModal && (
        <div
          className="fixed inset-0 z-[130] bg-slate-950/50 backdrop-blur-xs flex items-center justify-center p-3 sm:p-5"
          onClick={closeCreateModal}
        >
          <div
            className="bg-[#F8FAFC] rounded-3xl shadow-2xl w-full max-w-5xl max-h-[92vh] flex flex-col border border-slate-200 animate-in fade-in zoom-in-95 duration-150 overflow-hidden"
            onClick={e => e.stopPropagation()}
          >
            {/* Header */}
            <div className="px-6 py-4 bg-white border-b border-slate-200/80 flex items-center justify-between shrink-0">
              <div>
                <h3 className="text-base font-semibold text-slate-900">Buat PO Sparepart Baru</h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Kategori CE / PRO terisi otomatis sesuai produk terkait, dan dapat diubah bila part dipakai di produk lain.
                </p>
              </div>
              <button
                type="button"
                aria-label="Tutup"
                onClick={closeCreateModal}
                className="p-2 rounded-xl hover:bg-slate-100 text-slate-400 hover:text-slate-900 cursor-pointer transition"
              >
                <X size={18} />
              </button>
            </div>

            <form id="create-po-form" onSubmit={handleCreateSubmit} className="flex-1 overflow-y-auto custom-scrollbar p-5 sm:p-6 space-y-5">
              {/* Batch Header */}
              <div className="bg-white border border-slate-200/80 p-4 rounded-2xl shadow-2xs">
                <p className="text-[11px] font-semibold text-slate-400 uppercase tracking-wider mb-3">
                  Informasi Dokumen PO
                </p>
                <div className="grid grid-cols-2 sm:grid-cols-5 gap-3.5">
                  <div>
                    <label className="text-xs font-medium text-slate-600 block mb-1">No. PO *</label>
                    <input
                      required
                      type="text"
                      value={createHeader.poNumber}
                      onChange={e => setCreateHeader({ ...createHeader, poNumber: e.target.value })}
                      placeholder="2611-001"
                      className="w-full px-3 py-2 bg-slate-50/70 focus:bg-white border border-slate-200 rounded-xl text-xs font-mono font-semibold text-slate-900 focus:outline-none focus:border-slate-900 transition"
                    />
                  </div>
                  <div>
                    <label className="text-xs font-medium text-slate-600 block mb-1">Tgl Request</label>
                    <input
                      type="date"
                      value={createHeader.requestDate}
                      onChange={e => setCreateHeader({ ...createHeader, requestDate: e.target.value })}
                      className="w-full px-3 py-2 bg-slate-50/70 focus:bg-white border border-slate-200 rounded-xl text-xs font-medium text-slate-900 focus:outline-none focus:border-slate-900 transition"
                    />
                  </div>
                  <div>
                    <label className="text-xs font-medium text-slate-600 block mb-1">Pemohon / Req By</label>
                    <input
                      type="text"
                      value={createHeader.requestedBy}
                      onChange={e => setCreateHeader({ ...createHeader, requestedBy: e.target.value })}
                      placeholder="GUDANG / Nama"
                      className="w-full px-3 py-2 bg-slate-50/70 focus:bg-white border border-slate-200 rounded-xl text-xs font-medium text-slate-900 focus:outline-none focus:border-slate-900 transition"
                    />
                  </div>
                  <div>
                    <label className="text-xs font-medium text-slate-600 block mb-1">Supplier</label>
                    <input
                      type="text"
                      value={createHeader.supplier}
                      onChange={e => setCreateHeader({ ...createHeader, supplier: e.target.value })}
                      placeholder="Bose / Breville"
                      className="w-full px-3 py-2 bg-slate-50/70 focus:bg-white border border-slate-200 rounded-xl text-xs font-medium text-slate-900 focus:outline-none focus:border-slate-900 transition"
                    />
                  </div>
                  <div>
                    <label className="text-xs font-medium text-slate-600 block mb-1">Status Awal</label>
                    <select
                      value={createHeader.status}
                      onChange={e => setCreateHeader({ ...createHeader, status: e.target.value as SparepartPOStatus })}
                      className="w-full px-3 py-2 bg-slate-50/70 focus:bg-white border border-slate-200 rounded-xl text-xs font-medium text-slate-900 focus:outline-none focus:border-slate-900 cursor-pointer transition"
                    >
                      <option value="ORDERED">Ordered</option>
                      <option value="DRAFT">Draft</option>
                    </select>
                  </div>
                </div>
              </div>

              {/* Line Items */}
              <div className="space-y-4">
                {createItems.map((item, idx) => {
                  const qtyNum = Math.max(0, Number(item.requestQty) || 0);
                  const costNum = Math.max(0, Number(item.costPrice) || 0);
                  const rowSubtotal = qtyNum * costNum;

                  return (
                    <div
                      key={idx}
                      className="p-5 rounded-2xl border border-slate-200/80 bg-white shadow-2xs space-y-4"
                    >
                      <div className="flex items-center justify-between pb-2.5 border-b border-slate-100">
                        <div className="flex items-center gap-2.5">
                          <span className="text-xs font-semibold text-slate-700 bg-slate-100 px-2.5 py-1 rounded-lg">
                            Item #{idx + 1}
                          </span>
                          {item.productCategory && (
                            <span
                              className={`text-[11px] font-semibold px-2.5 py-0.5 rounded-full ${
                                CATEGORY_BADGE[item.productCategory] || 'bg-slate-100 text-slate-600'
                              }`}
                            >
                              {item.productCategory}
                            </span>
                          )}
                        </div>
                        <div className="flex items-center gap-3">
                          {rowSubtotal > 0 && (
                            <span className="text-xs text-slate-500 tabular-nums">
                              Est. Modal: <b className="text-slate-800">Rp {rowSubtotal.toLocaleString('id-ID')}</b>
                            </span>
                          )}
                          {createItems.length > 1 && (
                            <button
                              type="button"
                              onClick={() => setCreateItems(prev => prev.filter((_, i) => i !== idx))}
                              className="text-slate-400 hover:text-rose-600 text-xs font-medium flex items-center gap-1 cursor-pointer transition"
                            >
                              <Trash2 size={13} /> Hapus
                            </button>
                          )}
                        </div>
                      </div>

                      {/* Baris 1: Identitas Part */}
                      <div className="grid grid-cols-1 md:grid-cols-12 gap-3.5">
                        <div className="md:col-span-6">
                          <label className="text-xs font-medium text-slate-600 block mb-1">
                            Cari / Nama Sparepart *
                          </label>
                          <SearchPickerInput
                            value={item.sparepartName}
                            placeholder="Ketik nama sparepart atau SKU..."
                            options={spareparts}
                            maxResults={10}
                            getLabel={sp => sp.name}
                            getSubLabel={sp => {
                              const spCtx = resolveItemContext(sp);
                              return [
                                sp.partNumber ? `SKU: ${sp.partNumber}` : '',
                                sp.brand,
                                spCtx.relatedProduct,
                                spCtx.productCategory ? `[${spCtx.productCategory}]` : '',
                                sp.unlimitedStock ? 'Unlimited' : `Stok: ${sp.stock ?? 0}`,
                              ]
                                .filter(Boolean)
                                .join(' · ');
                            }}
                            getSearchText={sp =>
                              `${sp.name || ''} ${sp.partNumber || ''} ${sp.relatedProduct || ''} ${sp.brand || ''}`
                            }
                            onTextChange={val =>
                              setCreateItems(prev =>
                                prev.map((row, i) => {
                                  if (i !== idx) return row;
                                  const nextName = val;
                                  const autoCat = !row.relatedProduct
                                    ? inferProductCategory(nextName, row.brand)
                                    : row.productCategory;
                                  return {
                                    ...row,
                                    sparepartName: nextName,
                                    sparepartId: '',
                                    productCategory: row.relatedProduct ? row.productCategory : autoCat,
                                    categoryAuto: !row.relatedProduct && Boolean(autoCat),
                                  };
                                })
                              )
                            }
                            onSelect={sp => {
                              const ctx = resolveItemContext(sp);
                              setCreateItems(prev =>
                                prev.map((row, i) =>
                                  i === idx
                                    ? {
                                        ...row,
                                        sparepartId: sp.id,
                                        sku: sp.partNumber || row.sku,
                                        sparepartName: sp.name || '',
                                        brand: sp.brand || row.brand || 'Bose',
                                        relatedProductId: ctx.relatedProductId,
                                        relatedProduct: ctx.relatedProduct,
                                        productCategory: ctx.productCategory,
                                        categoryAuto: Boolean(ctx.productCategory),
                                        costPrice: sp.costPrice ? String(sp.costPrice) : row.costPrice,
                                        sellingPrice: sp.price ? String(sp.price) : row.sellingPrice,
                                        hsCode: sp.hsCode || row.hsCode,
                                      }
                                    : row
                                )
                              );
                            }}
                          />
                        </div>

                        <div className="md:col-span-4">
                          <label className="text-xs font-medium text-slate-600 block mb-1">SKU / Part Number</label>
                          <input
                            type="text"
                            value={item.sku}
                            onChange={e =>
                              setCreateItems(prev =>
                                prev.map((row, i) => (i === idx ? { ...row, sku: e.target.value } : row))
                              )
                            }
                            placeholder="869763-002S"
                            className="w-full px-3 py-2.5 bg-slate-50/70 focus:bg-white border border-slate-200 rounded-xl text-xs font-mono font-medium text-slate-900 focus:outline-none focus:border-slate-900 transition"
                          />
                        </div>

                        <div className="md:col-span-2">
                          <label className="text-xs font-medium text-slate-600 block mb-1">Brand</label>
                          <select
                            value={item.brand}
                            onChange={e =>
                              setCreateItems(prev =>
                                prev.map((row, i) => {
                                  if (i !== idx) return row;
                                  const nextBrand = e.target.value;
                                  const autoCat = inferProductCategory(
                                    row.relatedProduct || row.sparepartName,
                                    nextBrand
                                  );
                                  return {
                                    ...row,
                                    brand: nextBrand,
                                    productCategory: autoCat || row.productCategory,
                                    categoryAuto: Boolean(autoCat),
                                  };
                                })
                              )
                            }
                            className="w-full px-3 py-2.5 bg-slate-50/70 focus:bg-white border border-slate-200 rounded-xl text-xs font-medium text-slate-900 focus:outline-none focus:border-slate-900 cursor-pointer transition"
                          >
                            <option value="Bose">Bose</option>
                            <option value="Breville">Breville</option>
                            {brands
                              .filter(b => !['Bose', 'Breville'].includes(b.name))
                              .map(b => (
                                <option key={b.id} value={b.name}>
                                  {b.name}
                                </option>
                              ))}
                          </select>
                        </div>
                      </div>

                      {/* Baris 2: Related Produk & Auto-Kategori */}
                      <div className="grid grid-cols-1 md:grid-cols-12 gap-3.5 p-3.5 rounded-xl bg-slate-50/80 border border-slate-200/60">
                        <div className="md:col-span-7">
                          <label className="text-xs font-medium text-slate-600 block mb-1">
                            Related Produk (Bose / Breville)
                          </label>
                          <SearchPickerInput
                            value={item.relatedProduct}
                            placeholder="Pilih / ketik produk tujuan part ini (mis. S1 Pro+, QC Ultra, 901)..."
                            options={serviceProducts.filter(p => !p.isPartBom)}
                            maxResults={12}
                            getLabel={p => p.name}
                            getSubLabel={p => {
                              const autoCat = resolveCategoryFromContext({ product: p });
                              return [p.brand, autoCat].filter(Boolean).join(' · ');
                            }}
                            getSearchText={p => {
                              const autoCat = resolveCategoryFromContext({ product: p });
                              return `${p.name || ''} ${p.brand || ''} ${autoCat}`;
                            }}
                            onTextChange={val =>
                              setCreateItems(prev =>
                                prev.map((row, i) => {
                                  if (i !== idx) return row;
                                  const autoCat = inferProductCategory(val, row.brand);
                                  return {
                                    ...row,
                                    relatedProduct: val,
                                    relatedProductId: '',
                                    productCategory: val.trim() ? autoCat : row.productCategory,
                                    categoryAuto: Boolean(val.trim() && autoCat),
                                  };
                                })
                              )
                            }
                            onSelect={p => {
                              const nextBrand = p.brand || item.brand;
                              const resolvedCat = resolveCategoryFromContext({
                                product: p,
                                brand: nextBrand,
                              });
                              setCreateItems(prev =>
                                prev.map((row, i) =>
                                  i === idx
                                    ? {
                                        ...row,
                                        relatedProductId: p.id,
                                        relatedProduct: p.name || '',
                                        brand: nextBrand,
                                        productCategory: resolvedCat,
                                        categoryAuto: Boolean(resolvedCat),
                                      }
                                    : row
                                )
                              );
                            }}
                          />
                        </div>

                        <div className="md:col-span-5">
                          <div className="flex items-center justify-between mb-1">
                            <label className="text-xs font-medium text-slate-600">Kategori Produk</label>
                            {item.categoryAuto && item.productCategory && (
                              <span className="text-[10px] font-medium text-emerald-700 bg-emerald-50 px-1.5 py-0.5 rounded">
                                Auto dari produk
                              </span>
                            )}
                          </div>
                          <div className="grid grid-cols-3 gap-1.5 bg-white p-1 rounded-xl border border-slate-200">
                            {(['CE', 'PRO', 'Breville'] as const).map(cat => {
                              const active = item.productCategory === cat;
                              return (
                                <button
                                  key={cat}
                                  type="button"
                                  onClick={() =>
                                    setCreateItems(prev =>
                                      prev.map((row, i) =>
                                        i === idx
                                          ? { ...row, productCategory: active ? '' : cat, categoryAuto: false }
                                          : row
                                      )
                                    )
                                  }
                                  className={`py-1.5 px-2 rounded-lg text-xs font-semibold transition cursor-pointer ${
                                    active
                                      ? cat === 'PRO'
                                        ? 'bg-violet-600 text-white shadow-2xs'
                                        : cat === 'CE'
                                        ? 'bg-sky-600 text-white shadow-2xs'
                                        : 'bg-amber-600 text-white shadow-2xs'
                                      : 'text-slate-600 hover:bg-slate-100'
                                  }`}
                                >
                                  {cat}
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      </div>

                      {/* Baris 3: Qty, Harga & Bea Cukai */}
                      <div className="grid grid-cols-2 md:grid-cols-12 gap-3.5">
                        <div className="md:col-span-2">
                          <label className="text-xs font-medium text-slate-600 block mb-1">Qty Request *</label>
                          <input
                            type="number"
                            min="1"
                            required
                            value={item.requestQty}
                            onChange={e =>
                              setCreateItems(prev =>
                                prev.map((row, i) => (i === idx ? { ...row, requestQty: e.target.value } : row))
                              )
                            }
                            className="w-full px-3 py-2.5 bg-slate-50/70 focus:bg-white border border-slate-200 rounded-xl text-xs font-semibold text-center tabular-nums focus:outline-none focus:border-slate-900 transition"
                          />
                        </div>

                        <div className="md:col-span-3">
                          <label className="text-xs font-medium text-slate-600 block mb-1">Modal (Rp)</label>
                          <input
                            type="number"
                            min="0"
                            placeholder="0"
                            value={item.costPrice}
                            onChange={e =>
                              setCreateItems(prev =>
                                prev.map((row, i) => (i === idx ? { ...row, costPrice: e.target.value } : row))
                              )
                            }
                            className="w-full px-3 py-2.5 bg-slate-50/70 focus:bg-white border border-slate-200 rounded-xl text-xs font-mono font-medium text-right tabular-nums focus:outline-none focus:border-slate-900 transition"
                          />
                        </div>

                        <div className="md:col-span-3">
                          <label className="text-xs font-medium text-slate-600 block mb-1">Harga Jual (Rp)</label>
                          <input
                            type="number"
                            min="0"
                            placeholder="0"
                            value={item.sellingPrice}
                            onChange={e =>
                              setCreateItems(prev =>
                                prev.map((row, i) =>
                                  i === idx ? { ...row, sellingPrice: e.target.value } : row
                                )
                              )
                            }
                            className="w-full px-3 py-2.5 bg-slate-50/70 focus:bg-white border border-slate-200 rounded-xl text-xs font-mono font-medium text-right tabular-nums focus:outline-none focus:border-slate-900 transition"
                          />
                        </div>

                        <div className="md:col-span-4">
                          <label className="text-xs font-medium text-slate-600 block mb-1">HS Code (Manual)</label>
                          <input
                            type="text"
                            placeholder="Mis. 8518.90.00"
                            value={item.hsCode}
                            onChange={e =>
                              setCreateItems(prev =>
                                prev.map((row, i) => (i === idx ? { ...row, hsCode: e.target.value } : row))
                              )
                            }
                            className="w-full px-3 py-2.5 bg-slate-50/70 focus:bg-white border border-slate-200 rounded-xl text-xs font-mono font-medium focus:outline-none focus:border-slate-900 transition"
                          />
                        </div>
                      </div>

                      {/* Baris 4: Note */}
                      <div>
                        <input
                          type="text"
                          placeholder="Catatan item / keperluan tiket (opsional)..."
                          value={item.note}
                          onChange={e =>
                            setCreateItems(prev =>
                              prev.map((row, i) => (i === idx ? { ...row, note: e.target.value } : row))
                            )
                          }
                          className="w-full px-3 py-2 bg-slate-50/70 focus:bg-white border border-slate-200 rounded-xl text-xs text-slate-700 focus:outline-none focus:border-slate-900 transition"
                        />
                      </div>
                    </div>
                  );
                })}

                <button
                  type="button"
                  onClick={() => setCreateItems(prev => [...prev, emptyDraftItem()])}
                  className="w-full py-3 bg-white border border-dashed border-slate-300 hover:border-slate-900 rounded-2xl text-xs font-semibold text-slate-600 hover:text-slate-900 flex items-center justify-center gap-1.5 transition cursor-pointer"
                >
                  <Plus size={15} /> Tambah Item Sparepart Lain di PO Ini
                </button>
              </div>
            </form>

            {/* Sticky Footer */}
            <div className="px-6 py-4 bg-white border-t border-slate-200/80 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shrink-0">
              <div className="space-y-1">
                <div className="flex items-center gap-3 text-xs text-slate-600">
                  <span>
                    <b className="text-slate-900">{createItems.length}</b> item
                  </span>
                  <span className="text-slate-300">·</span>
                  <span>
                    Total <b className="text-slate-900">{createItems.reduce((s, r) => s + Math.max(0, Number(r.requestQty) || 0), 0)}</b> pcs
                  </span>
                  {createItems.some(r => Number(r.costPrice) > 0) && (
                    <>
                      <span className="text-slate-300">·</span>
                      <span className="tabular-nums">
                        Est. Modal{' '}
                        <b className="text-slate-900">
                          Rp{' '}
                          {createItems
                            .reduce(
                              (s, r) =>
                                s + Math.max(0, Number(r.requestQty) || 0) * Math.max(0, Number(r.costPrice) || 0),
                              0
                            )
                            .toLocaleString('id-ID')}
                        </b>
                      </span>
                    </>
                  )}
                </div>
                <label className="flex items-center gap-2 text-[11px] font-medium text-emerald-800 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={createHeader.syncToMaster}
                    onChange={e => setCreateHeader({ ...createHeader, syncToMaster: e.target.checked })}
                    className="accent-emerald-600 w-3.5 h-3.5"
                  />
                  <span>Sinkronkan Modal, Harga Jual, HS Code, &amp; Related Produk ke Master Sparepart</span>
                </label>
              </div>

              <div className="flex items-center justify-end gap-2.5">
                <button
                  type="button"
                  onClick={closeCreateModal}
                  className="px-5 py-2.5 rounded-xl text-xs font-semibold text-slate-600 hover:bg-slate-100 cursor-pointer transition"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  form="create-po-form"
                  disabled={isCreating}
                  className="px-6 py-2.5 rounded-xl text-xs font-semibold bg-slate-950 hover:bg-slate-800 text-white disabled:opacity-50 cursor-pointer shadow-xs transition"
                >
                  {isCreating ? 'Menyimpan...' : `Simpan PO (${createItems.length} item)`}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ───────────────────────────────────────────────────────────────────────
          MODAL: TERIMA BARANG (PARTIAL / FULL ARRIVAL)
         ─────────────────────────────────────────────────────────────────────── */}
      {receiveTarget && (
        <div
          className="fixed inset-0 z-[130] bg-black/60 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setReceiveTarget(null)}
        >
          <div
            className="bg-white rounded-3xl shadow-2xl w-full max-w-lg p-6 border border-slate-200 animate-in fade-in zoom-in-95 duration-150 max-h-[90vh] overflow-y-auto custom-scrollbar"
            onClick={e => e.stopPropagation()}
          >
            <div className="flex items-start justify-between mb-4">
              <div>
                <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
                  <PackageCheck size={18} className="text-emerald-600" /> Catat Kedatangan PO
                </h3>
                <p className="text-xs font-bold text-slate-700 mt-1">{receiveTarget.sparepartName}</p>
                <p className="text-[11px] font-mono text-slate-500 mt-0.5">
                  PO: {receiveTarget.poNumber || '—'} · SKU: {receiveTarget.sku || '—'}
                </p>
              </div>
              <button
                type="button"
                aria-label="Tutup"
                onClick={() => setReceiveTarget(null)}
                className="p-1.5 rounded-xl hover:bg-slate-100 text-slate-400 hover:text-black cursor-pointer"
              >
                <X size={18} />
              </button>
            </div>

            <div className="grid grid-cols-3 gap-2.5 bg-slate-50 border border-slate-200 rounded-2xl p-3.5 mb-4 text-center">
              <div>
                <span className="text-[10px] font-bold text-slate-400 uppercase block">Qty Request</span>
                <span className="text-base font-bold text-slate-900">{receiveTarget.requestQty}</span>
              </div>
              <div>
                <span className="text-[10px] font-bold text-emerald-600 uppercase block">Sudah Datang</span>
                <span className="text-base font-bold text-emerald-700">{receiveTarget.arrivalQty}</span>
              </div>
              <div>
                <span className="text-[10px] font-bold text-amber-600 uppercase block">Sisa</span>
                <span className="text-base font-bold text-amber-700">
                  {Math.max(0, receiveTarget.requestQty - receiveTarget.arrivalQty)}
                </span>
              </div>
            </div>

            {Array.isArray(receiveTarget.arrivals) && receiveTarget.arrivals.length > 0 && (
              <div className="mb-4 bg-emerald-50/60 border border-emerald-200 rounded-xl p-3 space-y-1">
                <p className="text-[11px] font-bold text-emerald-800">Riwayat Kedatangan Sebelumnya:</p>
                {receiveTarget.arrivals.map((b, i) => (
                  <p key={i} className="text-[11px] text-emerald-900">
                    Batch {i + 1}: <b>+{b.qty} pcs</b> pada {formatDateShortID(b.date)}
                    {b.note ? ` (${b.note})` : ''}
                  </p>
                ))}
              </div>
            )}

            <form onSubmit={handleReceiveSubmit} className="space-y-3.5">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-bold text-slate-500 block mb-1">Arrival Qty (Batch Ini) *</label>
                  <input
                    type="number"
                    min="1"
                    required
                    value={receiveForm.qty}
                    onChange={e => setReceiveForm({ ...receiveForm, qty: e.target.value })}
                    className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm font-bold text-center focus:outline-none focus:border-emerald-600"
                  />
                </div>
                <div>
                  <label className="text-xs font-bold text-slate-500 block mb-1">Arrival Date *</label>
                  <input
                    type="date"
                    required
                    value={receiveForm.arrivalDate}
                    onChange={e => setReceiveForm({ ...receiveForm, arrivalDate: e.target.value })}
                    className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold focus:outline-none focus:border-emerald-600"
                  />
                </div>
              </div>

              <div className="grid grid-cols-3 gap-2.5">
                <div>
                  <label className="text-[11px] font-bold text-slate-500 block mb-1">Modal (Rp)</label>
                  <input
                    type="number"
                    min="0"
                    placeholder="Opsional"
                    value={receiveForm.costPrice}
                    onChange={e => setReceiveForm({ ...receiveForm, costPrice: e.target.value })}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-mono font-bold text-right focus:outline-none focus:border-black"
                  />
                </div>
                <div>
                  <label className="text-[11px] font-bold text-slate-500 block mb-1">Harga Jual (Rp)</label>
                  <input
                    type="number"
                    min="0"
                    placeholder="Opsional"
                    value={receiveForm.sellingPrice}
                    onChange={e => setReceiveForm({ ...receiveForm, sellingPrice: e.target.value })}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-mono font-bold text-right focus:outline-none focus:border-black"
                  />
                </div>
                <div>
                  <label className="text-[11px] font-bold text-slate-500 block mb-1">HS Code</label>
                  <input
                    type="text"
                    placeholder="Manual"
                    value={receiveForm.hsCode}
                    onChange={e => setReceiveForm({ ...receiveForm, hsCode: e.target.value })}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-mono font-bold focus:outline-none focus:border-black"
                  />
                </div>
              </div>

              <div>
                <label className="text-xs font-bold text-slate-500 block mb-1">Catatan Kedatangan (Opsional)</label>
                <input
                  type="text"
                  placeholder="Mis. Dus AWB / partial batch 1..."
                  value={receiveForm.note}
                  onChange={e => setReceiveForm({ ...receiveForm, note: e.target.value })}
                  className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-medium focus:outline-none focus:border-black"
                />
              </div>

              <p className="text-[11px] text-slate-500 bg-blue-50 border border-blue-200 rounded-xl p-3">
                Menyimpan akan otomatis <b>menambah stok Master Sparepart</b>, mencatat log ke <b>Riwayat Mutasi</b>, dan mengecek tiket/request yang sedang menunggu stok.
              </p>

              <div className="flex gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={() => setReceiveTarget(null)}
                  className="flex-1 py-2.5 rounded-xl text-xs font-bold border border-slate-200 text-slate-600 hover:bg-slate-50 cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={isReceiving}
                  className="flex-1 py-2.5 rounded-xl text-xs font-bold bg-emerald-600 hover:bg-emerald-700 text-white disabled:opacity-50 cursor-pointer"
                >
                  {isReceiving ? 'Menyimpan...' : 'Simpan Kedatangan'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ───────────────────────────────────────────────────────────────────────
          MODAL: EDIT BARIS PO
         ─────────────────────────────────────────────────────────────────────── */}
      {editTarget && (
        <div
          className="fixed inset-0 z-[130] bg-black/60 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setEditTarget(null)}
        >
          <div
            className="bg-white rounded-3xl shadow-2xl w-full max-w-3xl p-6 border border-slate-200 animate-in fade-in zoom-in-95 duration-150 max-h-[90vh] overflow-y-auto custom-scrollbar"
            onClick={e => e.stopPropagation()}
          >
            <div className="flex items-center justify-between pb-4 border-b border-slate-100 mb-4">
              <div>
                <h3 className="text-base font-bold text-slate-900">Edit Detail PO Sparepart</h3>
                <p className="text-xs text-slate-500">{editTarget.sparepartName}</p>
              </div>
              <button
                type="button"
                aria-label="Tutup"
                onClick={() => setEditTarget(null)}
                className="p-2 rounded-xl hover:bg-slate-100 text-slate-400 hover:text-black cursor-pointer"
              >
                <X size={18} />
              </button>
            </div>

            <form onSubmit={handleEditSubmit} className="space-y-4">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div>
                  <label className="text-[11px] font-bold text-slate-500 block mb-1">No. PO</label>
                  <input
                    type="text"
                    required
                    value={editForm.poNumber}
                    onChange={e => setEditForm({ ...editForm, poNumber: e.target.value })}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-mono font-bold"
                  />
                </div>
                <div>
                  <label className="text-[11px] font-bold text-slate-500 block mb-1">SKU</label>
                  <input
                    type="text"
                    value={editForm.sku}
                    onChange={e => setEditForm({ ...editForm, sku: e.target.value })}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-mono font-bold"
                  />
                </div>
                <div>
                  <label className="text-[11px] font-bold text-slate-500 block mb-1">Status</label>
                  <select
                    value={editForm.status}
                    onChange={e => setEditForm({ ...editForm, status: e.target.value as SparepartPOStatus })}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold"
                  >
                    <option value="DRAFT">Draft</option>
                    <option value="ORDERED">Ordered</option>
                    <option value="PARTIAL">Partial</option>
                    <option value="RECEIVED">Received</option>
                    <option value="CANCELLED">Cancelled</option>
                  </select>
                </div>
                <div>
                  <label className="text-[11px] font-bold text-slate-500 block mb-1">Kategori</label>
                  <select
                    value={editForm.productCategory}
                    onChange={e => setEditForm({ ...editForm, productCategory: e.target.value })}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold"
                  >
                    <option value="">—</option>
                    <option value="CE">CE</option>
                    <option value="PRO">PRO</option>
                    <option value="Breville">Breville</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="text-[11px] font-bold text-slate-500 block mb-1">Nama Produk</label>
                  <input
                    type="text"
                    required
                    value={editForm.sparepartName}
                    onChange={e => setEditForm({ ...editForm, sparepartName: e.target.value })}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold"
                  />
                </div>
                <div>
                  <label className="text-[11px] font-bold text-slate-500 block mb-1">Related Produk (Bose / Breville)</label>
                  <SearchPickerInput
                    value={editForm.relatedProduct}
                    placeholder="Cari produk terkait..."
                    options={serviceProducts.filter(p => !p.isPartBom)}
                    maxResults={10}
                    getLabel={p => p.name}
                    getSubLabel={p => [p.brand, resolveCategoryFromContext({ product: p })].filter(Boolean).join(' · ')}
                    getSearchText={p => `${p.name || ''} ${p.brand || ''} ${resolveCategoryFromContext({ product: p })}`}
                    onTextChange={val => {
                      const autoCat = inferProductCategory(val, editForm.brand);
                      setEditForm({
                        ...editForm,
                        relatedProduct: val,
                        relatedProductId: '',
                        productCategory: val.trim() ? autoCat || editForm.productCategory : editForm.productCategory,
                      });
                    }}
                    onSelect={p => {
                      const nextBrand = p.brand || editForm.brand;
                      const autoCat = resolveCategoryFromContext({ product: p, brand: nextBrand });
                      setEditForm({
                        ...editForm,
                        relatedProductId: p.id,
                        relatedProduct: p.name || '',
                        brand: nextBrand,
                        productCategory: autoCat || editForm.productCategory,
                      });
                    }}
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div>
                  <label className="text-[11px] font-bold text-slate-500 block mb-1">Qty Request</label>
                  <input
                    type="number"
                    min="1"
                    value={editForm.requestQty}
                    onChange={e => setEditForm({ ...editForm, requestQty: e.target.value })}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-center"
                  />
                </div>
                <div>
                  <label className="text-[11px] font-bold text-slate-500 block mb-1">Modal (Rp)</label>
                  <input
                    type="number"
                    min="0"
                    value={editForm.costPrice}
                    onChange={e => setEditForm({ ...editForm, costPrice: e.target.value })}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-mono font-bold text-right"
                  />
                </div>
                <div>
                  <label className="text-[11px] font-bold text-slate-500 block mb-1">Harga Jual (Rp)</label>
                  <input
                    type="number"
                    min="0"
                    value={editForm.sellingPrice}
                    onChange={e => setEditForm({ ...editForm, sellingPrice: e.target.value })}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-mono font-bold text-right"
                  />
                </div>
                <div>
                  <label className="text-[11px] font-bold text-slate-500 block mb-1">HS Code</label>
                  <input
                    type="text"
                    value={editForm.hsCode}
                    onChange={e => setEditForm({ ...editForm, hsCode: e.target.value })}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-mono font-bold"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div>
                  <label className="text-[11px] font-bold text-slate-500 block mb-1">Tgl Request</label>
                  <input
                    type="date"
                    value={editForm.requestDate}
                    onChange={e => setEditForm({ ...editForm, requestDate: e.target.value })}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold"
                  />
                </div>
                <div>
                  <label className="text-[11px] font-bold text-slate-500 block mb-1">Arrival Qty</label>
                  <input
                    type="number"
                    min="0"
                    value={editForm.arrivalQty}
                    onChange={e => setEditForm({ ...editForm, arrivalQty: e.target.value })}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-center"
                  />
                </div>
                <div>
                  <label className="text-[11px] font-bold text-slate-500 block mb-1">Arrival Date</label>
                  <input
                    type="date"
                    value={editForm.arrivalDate}
                    onChange={e => setEditForm({ ...editForm, arrivalDate: e.target.value })}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold"
                  />
                </div>
                <div>
                  <label className="text-[11px] font-bold text-slate-500 block mb-1">Req By</label>
                  <input
                    type="text"
                    value={editForm.requestedBy}
                    onChange={e => setEditForm({ ...editForm, requestedBy: e.target.value })}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="text-[11px] font-bold text-slate-500 block mb-1">Supplier</label>
                  <input
                    type="text"
                    value={editForm.supplier}
                    onChange={e => setEditForm({ ...editForm, supplier: e.target.value })}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold"
                  />
                </div>
                <div>
                  <label className="text-[11px] font-bold text-slate-500 block mb-1">Note</label>
                  <input
                    type="text"
                    value={editForm.note}
                    onChange={e => setEditForm({ ...editForm, note: e.target.value })}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-medium"
                  />
                </div>
              </div>

              <label className="flex items-center gap-2 text-xs font-bold text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-xl p-3 cursor-pointer">
                <input
                  type="checkbox"
                  checked={editForm.syncToMaster}
                  onChange={e => setEditForm({ ...editForm, syncToMaster: e.target.checked })}
                  className="accent-emerald-600"
                />
                Sinkronkan Modal, Harga Jual, HS Code, &amp; Related Produk ke Master Sparepart
              </label>

              <div className="flex justify-end gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={() => setEditTarget(null)}
                  className="px-5 py-2.5 rounded-xl text-xs font-bold border border-slate-200 text-slate-600 hover:bg-slate-50 cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={isSavingEdit}
                  className="px-6 py-2.5 rounded-xl text-xs font-bold bg-slate-950 hover:bg-slate-800 text-white disabled:opacity-50 cursor-pointer"
                >
                  {isSavingEdit ? 'Menyimpan...' : 'Simpan Perubahan'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ───────────────────────────────────────────────────────────────────────
          MODAL: PREVIEW IMPORT EXCEL PO
         ─────────────────────────────────────────────────────────────────────── */}
      {importPreview && (
        <div
          className="fixed inset-0 z-[130] bg-black/60 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => !isImporting && setImportPreview(null)}
        >
          <div
            className="bg-white rounded-3xl shadow-2xl w-full max-w-4xl max-h-[88vh] flex flex-col border border-slate-200 animate-in fade-in zoom-in-95 duration-150"
            onClick={e => e.stopPropagation()}
          >
            <div className="p-5 border-b border-slate-100 flex items-center justify-between bg-slate-50/70 rounded-t-3xl">
              <div className="flex items-center gap-2.5">
                <span className="p-2 bg-blue-50 text-blue-700 rounded-xl">
                  <FileSpreadsheet size={18} />
                </span>
                <div>
                  <h3 className="text-sm font-bold text-slate-900">
                    Preview Import Excel PO ({importPreview.items.length} baris)
                  </h3>
                  <p className="text-xs text-slate-500">{importPreview.fileName}</p>
                </div>
              </div>
              <button
                type="button"
                disabled={isImporting}
                onClick={() => setImportPreview(null)}
                className="p-1.5 rounded-xl hover:bg-slate-200/70 text-slate-400 hover:text-black cursor-pointer"
              >
                <X size={18} />
              </button>
            </div>

            <div className="p-4 border-b border-slate-100 space-y-2 bg-white">
              <label className="flex items-center gap-2 text-xs font-bold text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={importPreview.applyStock}
                  onChange={e =>
                    setImportPreview({ ...importPreview, applyStock: e.target.checked })
                  }
                  className="accent-emerald-600"
                />
                Tambah stok Master Sparepart &amp; catat Riwayat Mutasi untuk item yang sudah Arrival (&gt; 0)
              </label>
              <label className="flex items-center gap-2 text-xs font-bold text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={importPreview.syncToMaster}
                  onChange={e =>
                    setImportPreview({ ...importPreview, syncToMaster: e.target.checked })
                  }
                  className="accent-blue-600"
                />
                Sinkronkan data baru (SKU baru, Modal, Harga Jual, HS Code, Related Produk) ke Master Sparepart
              </label>
            </div>

            <div className="flex-1 overflow-auto custom-scrollbar">
              <table className="w-full text-left border-collapse text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 sticky top-0 font-bold text-slate-500">
                  <tr>
                    <th className="py-2.5 px-3">No. PO</th>
                    <th className="py-2.5 px-3">SKU</th>
                    <th className="py-2.5 px-3">Nama Produk</th>
                    <th className="py-2.5 px-3">Related Produk</th>
                    <th className="py-2.5 px-3 text-center">Kategori</th>
                    <th className="py-2.5 px-3 text-center">Qty Req</th>
                    <th className="py-2.5 px-3 text-center">Arrival</th>
                    <th className="py-2.5 px-3">Arrival Date</th>
                    <th className="py-2.5 px-3">Req By</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {importPreview.items.map((it, idx) => (
                    <tr key={idx}>
                      <td className="py-2.5 px-3 font-mono font-bold">{it.poNumber || '—'}</td>
                      <td className="py-2.5 px-3 font-mono">{it.sku}</td>
                      <td className="py-2.5 px-3 font-bold text-slate-900">{it.sparepartName}</td>
                      <td className="py-2.5 px-3 text-indigo-700">{it.relatedProduct || '—'}</td>
                      <td className="py-2.5 px-3 text-center font-bold">{it.productCategory || '—'}</td>
                      <td className="py-2.5 px-3 text-center font-bold">{it.requestQty}</td>
                      <td className="py-2.5 px-3 text-center font-bold text-emerald-700">{it.arrivalQty}</td>
                      <td className="py-2.5 px-3 whitespace-nowrap">{formatDateShortID(it.arrivalDate)}</td>
                      <td className="py-2.5 px-3">{it.requestedBy || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="p-4 bg-slate-50 border-t border-slate-100 rounded-b-3xl flex justify-end gap-2.5">
              <button
                type="button"
                disabled={isImporting}
                onClick={() => setImportPreview(null)}
                className="px-4 py-2.5 rounded-xl text-xs font-bold border border-slate-200 text-slate-600 hover:bg-slate-100 cursor-pointer"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={isImporting}
                onClick={handleConfirmImport}
                className="px-5 py-2.5 rounded-xl text-xs font-bold bg-slate-950 hover:bg-slate-800 text-white disabled:opacity-50 cursor-pointer"
              >
                {isImporting ? 'Mengimpor...' : `Konfirmasi Import (${importPreview.items.length} baris)`}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );

  return panelBody;
}
