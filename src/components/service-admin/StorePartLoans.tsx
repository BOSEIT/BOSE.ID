'use client';

import EnterSearchInput from '@/components/admin/EnterSearchInput';
import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  ArrowLeftRight, Plus, Search, X, CheckCircle2, RotateCcw,
  Store, User, Phone, Calendar, DollarSign, Package, Edit3, Trash2,
  Upload, ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight,
  Copy, Check, Layers, Filter, Sparkles, AlertCircle, Eye, ArrowUpRight
} from 'lucide-react';
import { db } from '@/lib/firebase';
import { collection, onSnapshot } from 'firebase/firestore';
import { listenWarm, spareparts as sparepartsRef } from '@/lib/firestoreSaver';
import { authHeaders } from '@/lib/ticketAccess';
import toast from 'react-hot-toast';
import { PremiumConfirm } from '@/lib/premiumAlert';
import * as XLSX from 'xlsx';

export interface StorePartLoan {
  id: string;
  noPJ: string;
  date: string;
  storeName: string;
  reqBy: string;
  customerName: string;
  customerPhone?: string;
  sparepartId: string;
  sparepartName: string;
  partNumber?: string;
  qty: number;
  price: number;
  note?: string;
  status: 'BORROWED' | 'INVOICED' | 'RETURNED';
  invoiceNumber?: string;
  invoicedAt?: any;
  invoicedBy?: string;
  returnCode?: string;
  returnedAt?: any;
  returnedBy?: string;
  returnNote?: string;
  stockDeducted?: boolean;
  createdBy?: string;
  createdAt?: any;
}

const COMMON_STORES = ['PIM', 'MOI', 'Plaza Indonesia', 'Senayan City', 'Grand Indonesia', 'Pakuwon Mall', 'LMP', 'AP', 'PS', 'PP', 'TP4', 'BPN', 'MBG', 'Canggu'];

function formatDateIndo(dateStr?: string) {
  if (!dateStr) return '—';
  try {
    const d = new Date(dateStr);
    if (isNaN(d.getTime())) return dateStr;
    const months = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
    return `${String(d.getDate()).padStart(2, '0')} ${months[d.getMonth()]} ${d.getFullYear()}`;
  } catch {
    return dateStr;
  }
}

function getInitialColor(name?: string) {
  if (!name) return 'bg-slate-100 text-slate-700 border-slate-200';
  const colors = [
    'bg-blue-50 text-blue-700 border-blue-200/80',
    'bg-purple-50 text-purple-700 border-purple-200/80',
    'bg-amber-50 text-amber-700 border-amber-200/80',
    'bg-emerald-50 text-emerald-700 border-emerald-200/80',
    'bg-rose-50 text-rose-700 border-rose-200/80',
    'bg-indigo-50 text-indigo-700 border-indigo-200/80',
    'bg-teal-50 text-teal-700 border-teal-200/80',
  ];
  let sum = 0;
  for (let i = 0; i < name.length; i++) sum += name.charCodeAt(i);
  return colors[sum % colors.length];
}

export default function StorePartLoans() {
  const [loans, setLoans] = useState<StorePartLoan[]>([]);
  const [spareparts, setSpareparts] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [isImporting, setIsImporting] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Filter & Search State
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'BORROWED' | 'INVOICED' | 'RETURNED'>('ALL');
  const [storeFilter, setStoreFilter] = useState('ALL');
  const [monthFilter, setMonthFilter] = useState('ALL');
  const [searchTerm, setSearchTerm] = useState('');

  // Pagination State (Default 25 rows)
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);

  // Modal State: Create Loan
  const [isCreateModalOpen, setIsCreateModalOpen] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Form State
  const [formDate, setFormDate] = useState(() => new Date().toISOString().split('T')[0]);
  const [formNoPJ, setFormNoPJ] = useState('');
  const [formStoreName, setFormStoreName] = useState('');
  const [formReqBy, setFormReqBy] = useState('');
  const [formCustomerName, setFormCustomerName] = useState('');
  const [formCustomerPhone, setFormCustomerPhone] = useState('');
  const [formSparepartId, setFormSparepartId] = useState('');
  const [formPartSearch, setFormPartSearch] = useState('');
  const [formQty, setFormQty] = useState(1);
  const [formPrice, setFormPrice] = useState<number | ''>('');
  const [formNote, setFormNote] = useState('');

  // Satu pinjaman bisa banyak sparepart: baris yang sudah ditambahkan, dan pinjaman yang sedang diedit.
  type LoanItem = { sparepartId: string; name: string; qty: number; price: number; note: string };
  const [formItems, setFormItems] = useState<LoanItem[]>([]);
  const [editing, setEditing] = useState<StorePartLoan | null>(null);
  const [formInvoice, setFormInvoice] = useState('');
  const [formReturnCode, setFormReturnCode] = useState('');
  const [adjustStock, setAdjustStock] = useState(true);

  // Realtime Listeners
  useEffect(() => {
    const unsubLoans = onSnapshot(collection(db, 'store_part_loans'), (snap) => {
      const data = snap.docs.map(doc => ({ id: doc.id, ...doc.data() } as StorePartLoan));
      data.sort((a, b) => {
        const timeA = a.createdAt?.toMillis ? a.createdAt.toMillis() : new Date(a.date).getTime();
        const timeB = b.createdAt?.toMillis ? b.createdAt.toMillis() : new Date(b.date).getTime();
        return timeB - timeA;
      });
      setLoans(data);
      setLoading(false);
    }, (err) => {
      console.warn('Gagal ambil data pinjaman:', err);
      setLoading(false);
    });

    const unsubParts = listenWarm('spareparts', sparepartsRef(), (snap) => {
      setSpareparts(snap.docs.map(doc => ({ id: doc.id, ...doc.data() })));
    });

    return () => {
      unsubLoans();
      unsubParts();
    };
  }, []);

  // Copy helper
  const handleCopy = (text: string, id: string, label: string = 'Teks') => {
    if (!text) return;
    navigator.clipboard.writeText(text);
    setCopiedId(id);
    toast.success(`${label} disalin: ${text}`, { duration: 1500 });
    setTimeout(() => setCopiedId(null), 2000);
  };

  // Distinct Months list
  const availableMonths = useMemo(() => {
    const map = new Map<string, string>();
    const monthNames = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];

    loans.forEach(l => {
      if (l.date && l.date.length >= 7) {
        const ym = l.date.slice(0, 7);
        if (!map.has(ym)) {
          const [y, m] = ym.split('-');
          const mIdx = parseInt(m, 10) - 1;
          const label = `${monthNames[mIdx] || m} ${y}`;
          map.set(ym, label);
        }
      }
    });

    return Array.from(map.entries()).sort((a, b) => b[0].localeCompare(a[0]));
  }, [loans]);

  // Unique Store List
  const availableStores = useMemo(() => {
    const set = new Set<string>();
    loans.forEach(l => { if (l.storeName) set.add(l.storeName); });
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [loans]);

  // Reset to page 1 when any filter changes
  useEffect(() => {
    setCurrentPage(1);
  }, [statusFilter, storeFilter, monthFilter, searchTerm, pageSize]);

  // Filtered Loans
  const filteredLoans = useMemo(() => {
    const q = searchTerm.toLowerCase().trim();
    const digitsOnly = q.replace(/\D/g, '');

    return loans.filter(item => {
      if (statusFilter !== 'ALL' && item.status !== statusFilter) return false;
      if (storeFilter !== 'ALL' && item.storeName?.toLowerCase() !== storeFilter.toLowerCase()) return false;
      if (monthFilter !== 'ALL' && item.date && !item.date.startsWith(monthFilter)) return false;

      if (!q) return true;
      const matchNoPJ = item.noPJ?.toLowerCase().includes(q);
      const matchStore = item.storeName?.toLowerCase().includes(q);
      const matchReqBy = item.reqBy?.toLowerCase().includes(q);
      const matchCustomer = item.customerName?.toLowerCase().includes(q);
      const matchPartName = item.sparepartName?.toLowerCase().includes(q);
      const matchPartNumber = item.partNumber?.toLowerCase().includes(q);
      const matchInvoice = item.invoiceNumber?.toLowerCase().includes(q);
      const matchReturnCode = item.returnCode?.toLowerCase().includes(q);
      const matchNote = item.note?.toLowerCase().includes(q);
      const matchPhone = digitsOnly.length >= 3 && item.customerPhone && item.customerPhone.replace(/\D/g, '').includes(digitsOnly);

      return (
        matchNoPJ || matchStore || matchReqBy || matchCustomer ||
        matchPartName || matchPartNumber || matchInvoice ||
        matchReturnCode || matchNote || matchPhone
      );
    });
  }, [loans, statusFilter, storeFilter, monthFilter, searchTerm]);

  // Pagination Calculation
  const totalPages = Math.max(1, Math.ceil(filteredLoans.length / pageSize));
  const startIndex = (currentPage - 1) * pageSize;
  const endIndex = Math.min(startIndex + pageSize, filteredLoans.length);
  const paginatedLoans = useMemo(() => {
    return filteredLoans.slice(startIndex, endIndex);
  }, [filteredLoans, startIndex, endIndex]);

  // Statistics
  const borrowedCount = useMemo(() => loans.filter(l => l.status === 'BORROWED').length, [loans]);
  const invoicedCount = useMemo(() => loans.filter(l => l.status === 'INVOICED').length, [loans]);
  const returnedCount = useMemo(() => loans.filter(l => l.status === 'RETURNED').length, [loans]);
  const borrowedValue = useMemo(() => {
    return loans.filter(l => l.status === 'BORROWED').reduce((acc, curr) => acc + ((curr.price || 0) * (curr.qty || 1)), 0);
  }, [loans]);

  // Selected Sparepart Details
  const selectedPart = useMemo(() => {
    return spareparts.find(p => p.id === formSparepartId);
  }, [spareparts, formSparepartId]);

  // Filtered Spareparts for Dropdown
  const selectableParts = useMemo(() => {
    const q = formPartSearch.toLowerCase().trim();
    if (!q) return spareparts.slice(0, 50);
    return spareparts.filter(p =>
      (p.name && p.name.toLowerCase().includes(q)) ||
      (p.partNumber && p.partNumber.toLowerCase().includes(q))
    ).slice(0, 50);
  }, [spareparts, formPartSearch]);

  // Reset Create Form
  const resetForm = () => {
    setFormDate(new Date().toISOString().split('T')[0]);
    setFormNoPJ('');
    setFormStoreName('');
    setFormReqBy('');
    setFormCustomerName('');
    setFormCustomerPhone('');
    setFormSparepartId('');
    setFormPartSearch('');
    setFormQty(1);
    setFormPrice('');
    setFormNote('');
    setFormItems([]);
    setEditing(null);
  };

  const closeForm = () => { setIsCreateModalOpen(false); resetForm(); };

  const openEdit = (l: StorePartLoan) => {
    resetForm();
    setEditing(l);
    setFormDate(l.date || '');
    setFormNoPJ(l.noPJ || '');
    setFormStoreName(l.storeName || '');
    setFormReqBy(l.reqBy || '');
    setFormCustomerName(l.customerName || '');
    setFormCustomerPhone(l.customerPhone || '');
    setFormSparepartId(l.sparepartId || '');
    setFormPartSearch(`${l.sparepartName}${l.partNumber ? ` (PN: ${l.partNumber})` : ''}`);
    setFormQty(l.qty || 1);
    setFormPrice(l.price || 0);
    setFormNote(l.note || '');
    setFormInvoice(l.invoiceNumber || '');
    setFormReturnCode(l.returnCode || '');
    setAdjustStock(l.stockDeducted === true);
    setIsCreateModalOpen(true);
  };

  // Baris yang sedang diisi (sudah pilih sparepart) -> item.
  const draftItem = (): LoanItem | null => formSparepartId
    ? { sparepartId: formSparepartId, name: selectedPart?.name || formPartSearch, qty: formQty, price: typeof formPrice === 'number' ? formPrice : 0, note: formNote.trim() }
    : null;

  const addItem = () => {
    const item = draftItem();
    if (!item) { toast.error('Pilih sparepart dulu.'); return; }
    setFormItems(list => [...list, item]);
    setFormSparepartId('');
    setFormPartSearch('');
    setFormQty(1);
    setFormPrice('');
    setFormNote('');
  };

  // Open Create Modal with Auto No PJ
  const handleOpenCreate = () => {
    resetForm();
    const now = new Date();
    const romanMonths = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI', 'XII'];
    const roman = romanMonths[now.getMonth()] || 'XI';
    const yy = String(now.getFullYear()).slice(-2);
    const countThisMonth = loans.filter(l => {
      const d = new Date(l.date);
      return d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth();
    }).length + 1;
    setFormNoPJ(`${String(countThisMonth).padStart(3, '0')}/PJ/${roman}/${yy}`);
    setIsCreateModalOpen(true);
  };

  // Select part in form
  const handleSelectPart = (p: any) => {
    setFormSparepartId(p.id);
    setFormPrice(p.price || 0);
    setFormPartSearch(`${p.name} ${p.partNumber ? `(PN: ${p.partNumber})` : ''}`);
  };

  // Submit Create Loan
  const handleCreateLoan = async (e: React.FormEvent) => {
    e.preventDefault();
    const items = [...formItems, ...(draftItem() ? [draftItem()!] : [])];
    if (!editing && items.length === 0) {
      toast.error('Pilih sparepart yang akan dipinjamkan.');
      return;
    }
    if (!formStoreName.trim()) {
      toast.error('Pilih atau ketik toko tujuan.');
      return;
    }
    if (!formCustomerName.trim()) {
      toast.error('Nama customer wajib diisi.');
      return;
    }

    setIsSubmitting(true);
    const toastId = toast.loading('Memproses pinjaman sparepart...');

    try {
      const header = { storeName: formStoreName.trim(), reqBy: formReqBy.trim(), customerName: formCustomerName.trim(), customerPhone: formCustomerPhone.trim(), date: formDate };
      const res = await fetch('/api/sparepart/loan', {
        method: 'POST',
        headers: await authHeaders(),
        body: JSON.stringify(editing
          ? { action: 'update', loanId: editing.id, adjustStock, fields: { ...header, noPJ: formNoPJ, qty: formQty, price: typeof formPrice === 'number' ? formPrice : 0, note: formNote, sparepartId: formSparepartId || editing.sparepartId, ...(editing.status === 'INVOICED' ? { invoiceNumber: formInvoice } : {}), ...(editing.status === 'RETURNED' ? { returnCode: formReturnCode } : {}) } }
          : { action: 'create', ...header, customNoPJ: formNoPJ.trim(), items: items.map(i => ({ sparepartId: i.sparepartId, qty: i.qty, customPrice: i.price, note: i.note })) }),
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Gagal menyimpan pinjaman');

      toast.success(editing ? 'Perubahan tersimpan.' : `Pinjaman ${data.noPJ || ''} (${items.length} sparepart) tersimpan, stok terpotong.`, { id: toastId });
      closeForm();
    } catch (err: any) {
      toast.error(err.message, { id: toastId });
    } finally {
      setIsSubmitting(false);
    }
  };

  // Data lama/import tidak pernah memotong stok: petugas yang memutuskan ditambah atau tidak. null = batal.
  const askRestock = async (loan: StorePartLoan): Promise<boolean | null> => {
    if (loan.stockDeducted) return true;
    const res = await PremiumConfirm.fire({
      title: 'Tambah ke stok gudang?',
      text: `${loan.sparepartName} (${loan.qty}) ini data lama hasil import, stoknya tidak dipotong oleh aplikasi. Tambahkan hanya kalau angka stok gudang sekarang belum menghitung barang ini.`,
      icon: 'question',
      showCancelButton: true,
      confirmButtonText: 'Ya, tambah stok',
      cancelButtonText: 'Tidak, stok tetap',
    });
    if (res.isConfirmed) return true;
    return String(res.dismiss) === 'cancel' ? false : null;
  };

  // Action: Invoice (Laku)
  const handleInvoice = async (loan: StorePartLoan) => {
    const res = await PremiumConfirm.fire({
      title: 'Customer Deal / Terbit Invoice',
      text: `Masukkan No. Invoice Xero/POS untuk transaksi ${loan.sparepartName} (Customer: ${loan.customerName}):`,
      input: 'text',
      inputPlaceholder: 'Contoh: 2611-001 atau INV-2026-XERO',
      showCancelButton: true,
      confirmButtonText: 'Konfirmasi Laku & Catat Invoice',
      cancelButtonText: 'Batal',
    });

    if (!res.isConfirmed || !res.value) return;

    const toastId = toast.loading('Menyimpan data invoice...');
    try {
      const apiRes = await fetch('/api/sparepart/loan', {
        method: 'POST',
        headers: await authHeaders(),
        body: JSON.stringify({
          action: 'invoice',
          loanId: loan.id,
          invoiceNumber: res.value.trim(),
        }),
      });
      const data = await apiRes.json().catch(() => ({}));
      if (!apiRes.ok) throw new Error(data.error || 'Gagal catat invoice');
      toast.success(`Pinjaman ${loan.noPJ} berhasil di-invoice!`, { id: toastId });
    } catch (err: any) {
      toast.error(err.message, { id: toastId });
    }
  };

  // Action: Return (Fisik Balik ke Gudang)
  const handleReturn = async (loan: StorePartLoan) => {
    const now = new Date();
    const yy = String(now.getFullYear()).slice(-2);
    const mm = String(now.getMonth() + 1).padStart(2, '0');
    const returnedCountNow = loans.filter(l => l.status === 'RETURNED').length + 1;
    const defaultReturnCode = `RT${yy}${mm}-${String(returnedCountNow).padStart(3, '0')}`;

    const res = await PremiumConfirm.fire({
      title: 'Barang Kembali ke Gudang (Retur)',
      text: `Fisik ${loan.sparepartName} (Qty: ${loan.qty}) kembali ke gudang. Kode Retur:`,
      input: 'text',
      inputValue: defaultReturnCode,
      inputPlaceholder: 'Kode Retur (misal RT2611-001)',
      showCancelButton: true,
      confirmButtonText: 'Konfirmasi Terima Fisik & Balikkan Stok',
      cancelButtonText: 'Batal',
    });

    if (!res.isConfirmed || !res.value) return;
    const restock = await askRestock(loan);
    if (restock === null) return;

    const toastId = toast.loading('Memproses retur & mengembalikan stok gudang...');
    try {
      const apiRes = await fetch('/api/sparepart/loan', {
        method: 'POST',
        headers: await authHeaders(),
        body: JSON.stringify({
          action: 'return',
          restock,
          loanId: loan.id,
          customReturnCode: res.value.trim(),
        }),
      });
      const data = await apiRes.json().catch(() => ({}));
      if (!apiRes.ok) throw new Error(data.error || 'Gagal proses retur');
      toast.success(`Barang diterima di gudang${restock ? `, stok +${loan.qty}` : ', stok tidak diubah'}. Kode retur: ${data.returnCode}`, { id: toastId });
    } catch (err: any) {
      toast.error(err.message, { id: toastId });
    }
  };

  // Action: Delete / Cancel Loan
  const handleDelete = async (loan: StorePartLoan) => {
    const res = await PremiumConfirm.fire({
      title: 'Batalkan Pinjaman?',
      text: `Batalkan pinjaman ${loan.noPJ} (${loan.sparepartName})?${loan.stockDeducted ? ` Stok gudang dikembalikan (+${loan.qty}).` : ''}`,
      icon: 'warning',
      showCancelButton: true,
      confirmButtonText: 'Ya, batalkan',
      cancelButtonText: 'Batal',
    });

    if (!res.isConfirmed) return;
    const restock = await askRestock(loan);
    if (restock === null) return;

    const toastId = toast.loading('Membatalkan pinjaman...');
    try {
      const apiRes = await fetch('/api/sparepart/loan', {
        method: 'POST',
        headers: await authHeaders(),
        body: JSON.stringify({
          action: 'delete',
          restock,
          loanId: loan.id,
        }),
      });
      const data = await apiRes.json().catch(() => ({}));
      if (!apiRes.ok) throw new Error(data.error || 'Gagal menghapus pinjaman');
      toast.success('Pinjaman berhasil dibatalkan.', { id: toastId });
    } catch (err: any) {
      toast.error(err.message, { id: toastId });
    }
  };

  // Excel Import Handler
  const handleImportExcelFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setIsImporting(true);
    const toastId = toast.loading('Membaca & memproses file Excel...');

    try {
      const buffer = await file.arrayBuffer();
      const wb = XLSX.read(buffer, { type: 'array' });

      const partByPN = new Map<string, any>();
      spareparts.forEach(p => {
        if (p.partNumber) partByPN.set(String(p.partNumber).trim().toLowerCase(), p);
      });

      const existingSet = new Set(
        loans.map(l => `${l.noPJ}_${l.customerName}_${l.partNumber}`.toLowerCase())
      );

      const itemsToImport: any[] = [];

      for (const sheetName of wb.SheetNames) {
        const ws = wb.Sheets[sheetName];
        const rows: any[][] = XLSX.utils.sheet_to_json(ws, { header: 1 });
        let headerIdx = -1;
        for (let i = 0; i < Math.min(10, rows.length); i++) {
          const r = rows[i];
          if (r && r.some(c => typeof c === 'string' && (c.includes('NO DD') || c.includes('PART NUMBER') || c.includes('NAMA CUSTOMER')))) {
            headerIdx = i;
            break;
          }
        }
        if (headerIdx === -1) continue;

        const headers = rows[headerIdx].map(h => (h ? String(h).trim().toUpperCase() : ''));
        const colNoDD = headers.findIndex(h => h && (h.includes('NO DD') || h.includes('NO PJ')));
        const colCust = headers.findIndex(h => h && (h.includes('NAMA CUSTOMER') || h.includes('CUSTOMER')));
        const colPN = headers.findIndex(h => h && (h.includes('PART NUMBER') || h.includes('PN')));
        const colReqBy = headers.findIndex(h => h && (h.includes('REQ BY') || h.includes('REQUEST')));
        const colInvRetur = headers.findIndex(h => h && (h.includes('INV') || h.includes('RETUR')));
        const colTgl = headers.findIndex(h => h && (h.includes('TGL') || h.includes('DATE')));

        const isNovStyle = headers.includes('TO') && headers.indexOf('TO') === 3;
        let lastNoDD = '';
        let lastDate = '';
        let lastCust = '';
        let lastReqBy = '';
        let lastStore = '';

        const dataRows = rows.slice(headerIdx + 1);
        for (const r of dataRows) {
          if (!r || r.length === 0) continue;

          let noDD = '';
          let cust = '';
          let qty = 1;
          let partName = '';
          let pn = '';
          let reqBy = '';
          let price = 0;
          let invRet = '';
          let note = '';

          if (isNovStyle) {
            noDD = r[2] ? String(r[2]).trim() : '';
            cust = r[4] ? String(r[4]).trim() : '';
            qty = typeof r[5] === 'number' && r[5] > 0 ? r[5] : 1;
            partName = r[6] ? String(r[6]).trim() : '';
            pn = r[7] ? String(r[7]).trim() : '';
            reqBy = r[8] ? String(r[8]).trim() : '';
            price = typeof r[10] === 'number' ? r[10] : 0;
            invRet = r[11] || r[12] ? String(r[11] || r[12]).trim() : '';
            note = r[14] || r[13] ? String(r[14] || r[13]).trim() : '';
            if (r[1]) {
              const p = typeof r[1] === 'number' ? XLSX.SSF.parse_date_code(r[1]) : null;
              if (p) lastDate = `${p.y}-${String(p.m).padStart(2, '0')}-${String(p.d).padStart(2, '0')}`;
            }
          } else {
            noDD = colNoDD !== -1 && r[colNoDD] ? String(r[colNoDD]).trim() : '';
            cust = colCust !== -1 && r[colCust] ? String(r[colCust]).trim() : '';
            qty = typeof r[4] === 'number' && r[4] > 0 ? r[4] : 1;
            partName = r[5] ? String(r[5]).trim() : '';
            pn = colPN !== -1 && r[colPN] ? String(r[colPN]).trim() : '';
            reqBy = colReqBy !== -1 && r[colReqBy] ? String(r[colReqBy]).trim() : '';
            price = typeof r[8] === 'number' ? r[8] : (typeof r[9] === 'number' ? r[9] : 0);
            invRet = colInvRetur !== -1 && r[colInvRetur] ? String(r[colInvRetur]).trim() : '';
            note = r[11] || r[12] ? String(r[11] || r[12]).trim() : '';
            if (colTgl !== -1 && r[colTgl]) {
              const p = typeof r[colTgl] === 'number' ? XLSX.SSF.parse_date_code(r[colTgl]) : null;
              if (p) lastDate = `${p.y}-${String(p.m).padStart(2, '0')}-${String(p.d).padStart(2, '0')}`;
            }
          }

          if (noDD) lastNoDD = noDD;
          if (cust) lastCust = cust;
          if (reqBy) {
            lastReqBy = reqBy;
            lastStore = reqBy.split(':')[0]?.trim() || 'Toko';
          }

          const effectiveCust = (cust || lastCust).trim();
          if (!effectiveCust || effectiveCust === '-' || effectiveCust.toLowerCase() === 'customer') {
            continue;
          }

          if (!partName && !pn) {
            continue;
          }

          const dedupeKey = `${lastNoDD}_${effectiveCust}_${pn}`.toLowerCase();
          if (existingSet.has(dedupeKey)) continue;

          let status = 'BORROWED';
          let invoiceNumber = '';
          let returnCode = '';

          const upperInv = invRet.toUpperCase();
          if (upperInv.includes('RT') || upperInv.includes('RETUR') || upperInv.includes('CANCEL')) {
            status = 'RETURNED';
            returnCode = invRet;
          } else if (invRet && invRet !== '-' && invRet !== 'null') {
            status = 'INVOICED';
            invoiceNumber = invRet;
          }

          const matchedPart = pn ? partByPN.get(pn.toLowerCase()) : null;
          const sparepartId = matchedPart ? matchedPart.id : (pn ? `imported_${pn.replace(/[^a-zA-Z0-9]/g, '_')}` : 'imported_sparepart');
          const finalPartName = partName || (matchedPart ? matchedPart.name : 'Sparepart');

          itemsToImport.push({
            noPJ: lastNoDD,
            date: lastDate || new Date().toISOString().split('T')[0],
            storeName: lastStore || 'Toko',
            reqBy: lastReqBy,
            customerName: effectiveCust,
            sparepartId,
            sparepartName: finalPartName,
            partNumber: pn,
            qty,
            price: price || (matchedPart?.price || 0),
            note,
            status,
            ...(invoiceNumber ? { invoiceNumber } : {}),
            ...(returnCode ? { returnCode } : {}),
          });
          existingSet.add(dedupeKey);
        }
      }

      if (itemsToImport.length === 0) {
        toast.error('Tidak ada data baru yang bisa diimpor (mungkin sudah ada di sistem).', { id: toastId });
        return;
      }

      const chunkSize = 200;
      let totalImported = 0;
      for (let i = 0; i < itemsToImport.length; i += chunkSize) {
        const chunk = itemsToImport.slice(i, i + chunkSize);
        const res = await fetch('/api/sparepart/loan', {
          method: 'POST',
          headers: await authHeaders(),
          body: JSON.stringify({
            action: 'bulk_import',
            items: chunk,
          }),
        });
        if (!res.ok) throw new Error('Gagal simpan ke database');
        totalImported += chunk.length;
      }

      toast.success(`Berhasil mengimpor ${totalImported} data pinjaman toko!`, { id: toastId });
    } catch (err: any) {
      toast.error(err.message || 'Gagal memproses file Excel', { id: toastId });
    } finally {
      setIsImporting(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  return (
    <div className="svc-loans h-full overflow-y-auto custom-scrollbar p-4 md:p-8 bg-[#FAFAFA] text-black">
      <div className="max-w-[1360px] mx-auto space-y-6">

        {/* HEADER */}
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-5 border-b border-black/10">
          <div>
            <p className="text-[11px] font-bold uppercase tracking-[0.16em] text-neutral-400 mb-1">Gudang &amp; Sparepart</p>
            <h1 className="text-2xl md:text-[34px] leading-tight font-bold tracking-[-0.03em] text-black flex items-center gap-3 flex-wrap">
              <span>Pinjaman Toko</span>
              <span className="text-xs font-mono font-semibold text-neutral-500 border border-black/15 px-2.5 py-0.5">{loans.length}</span>
            </h1>
            <p className="text-xs md:text-sm text-neutral-500 mt-1">
              Pantau sparepart titipan cabang hingga terbit invoice penjualan atau diretur ke gudang.
            </p>
          </div>

          <div className="flex items-center gap-2.5 flex-wrap shrink-0">
            <input type="file" accept=".xlsx,.xls" ref={fileInputRef} onChange={handleImportExcelFile} className="hidden" />
            <button
              type="button"
              disabled={isImporting}
              onClick={() => fileInputRef.current?.click()}
              className="h-10 px-4 bg-white border border-black/15 hover:border-black text-xs font-semibold text-black inline-flex items-center gap-2 transition-colors disabled:opacity-50 cursor-pointer"
            >
              <Upload size={14} />
              <span>{isImporting ? 'Mengimpor...' : 'Import Excel'}</span>
            </button>
            <button
              type="button"
              onClick={handleOpenCreate}
              className="h-10 px-4 bg-black hover:bg-neutral-800 text-white text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer"
            >
              <Plus size={14} />
              <span>Pinjamkan ke Toko</span>
            </button>
          </div>
        </div>

        {/* STATS STRIP */}
        <div className="grid grid-cols-2 lg:grid-cols-4 border border-black/10 bg-white divide-y lg:divide-y-0 divide-x divide-black/10">
          <div className="p-5">
            <span className="text-[10px] font-bold uppercase tracking-[0.14em] text-amber-600">Sedang di Toko</span>
            <p className="mt-2 text-2xl md:text-3xl font-bold tabular-nums text-black">{borrowedCount} <span className="text-xs font-normal text-neutral-400">unit</span></p>
            <p className="text-xs text-neutral-500 mt-1 tabular-nums">Nilai: <strong className="text-black">Rp {borrowedValue.toLocaleString('id-ID')}</strong></p>
          </div>
          <div className="p-5">
            <span className="text-[10px] font-bold uppercase tracking-[0.14em] text-emerald-700">Laku (Invoiced)</span>
            <p className="mt-2 text-2xl md:text-3xl font-bold tabular-nums text-black">{invoicedCount} <span className="text-xs font-normal text-neutral-400">transaksi</span></p>
            <p className="text-xs text-neutral-500 mt-1">Terbit invoice Xero / POS</p>
          </div>
          <div className="p-5">
            <span className="text-[10px] font-bold uppercase tracking-[0.14em] text-neutral-400">Diretur ke Gudang</span>
            <p className="mt-2 text-2xl md:text-3xl font-bold tabular-nums text-black">{returnedCount} <span className="text-xs font-normal text-neutral-400">unit</span></p>
            <p className="text-xs text-neutral-500 mt-1">Fisik kembali ke gudang</p>
          </div>
          <div className="p-5">
            <span className="text-[10px] font-bold uppercase tracking-[0.14em] text-neutral-400">Total Catatan</span>
            <p className="mt-2 text-2xl md:text-3xl font-bold tabular-nums text-black">{loans.length} <span className="text-xs font-normal text-neutral-400">pinjaman</span></p>
            <p className="text-xs text-neutral-500 mt-1">Semua periode tercatat</p>
          </div>
        </div>

        {/* FILTER & SEARCH TOOLBAR */}
        <div className="space-y-4">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 border-b border-black/10">
            <div className="flex items-center gap-6 overflow-x-auto custom-scrollbar">
              {[
                { key: 'ALL' as const, label: `Semua (${loans.length})` },
                { key: 'BORROWED' as const, label: `Dipinjam di Toko (${borrowedCount})` },
                { key: 'INVOICED' as const, label: `Laku / Invoice (${invoicedCount})` },
                { key: 'RETURNED' as const, label: `Retur ke Gudang (${returnedCount})` },
              ].map(t => (
                <button
                  key={t.key}
                  type="button"
                  onClick={() => setStatusFilter(t.key)}
                  className={`pb-3 text-xs whitespace-nowrap border-b-2 -mb-px transition-colors cursor-pointer ${
                    statusFilter === t.key ? 'border-black text-black font-semibold' : 'border-transparent text-neutral-400 hover:text-black font-medium'
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>
            <div className="flex items-center gap-3 pb-2 lg:pb-3 text-xs text-neutral-500">
              <span className="tabular-nums"><strong className="text-black">{filteredLoans.length}</strong> data cocok</span>
              {(statusFilter !== 'ALL' || storeFilter !== 'ALL' || monthFilter !== 'ALL' || searchTerm) && (
                <button
                  type="button"
                  onClick={() => { setStatusFilter('ALL'); setStoreFilter('ALL'); setMonthFilter('ALL'); setSearchTerm(''); }}
                  className="font-semibold text-red-600 hover:underline cursor-pointer"
                >
                  Reset
                </button>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-3">
            <div className="lg:col-span-6 relative flex items-center border-b border-black/20 focus-within:border-black h-10">
              <Search size={15} className="text-neutral-400 mr-2.5 shrink-0" />
              <EnterSearchInput
                placeholder="Cari Customer, Part Number, No PJ, Toko, Invoice, SN ↵"
                value={searchTerm}
                onSearch={(term) => setSearchTerm(term)}
                className="w-full bg-transparent text-sm outline-none placeholder:text-neutral-400"
              />
              {searchTerm && (
                <button aria-label="Tutup" onClick={() => setSearchTerm('')} className="text-neutral-400 hover:text-black cursor-pointer ml-2">
                  <X size={14} />
                </button>
              )}
            </div>
            <div className="lg:col-span-3">
              <select
                value={monthFilter}
                onChange={e => setMonthFilter(e.target.value)}
                className="w-full h-10 bg-white border border-black/15 px-3 text-xs font-medium text-black outline-none focus:border-black cursor-pointer"
              >
                <option value="ALL">Semua Bulan (Periode)</option>
                {availableMonths.map(([ym, label]) => (
                  <option key={ym} value={ym}>{label}</option>
                ))}
              </select>
            </div>
            <div className="lg:col-span-3">
              <select
                value={storeFilter}
                onChange={e => setStoreFilter(e.target.value)}
                className="w-full h-10 bg-white border border-black/15 px-3 text-xs font-medium text-black outline-none focus:border-black cursor-pointer"
              >
                <option value="ALL">Semua Toko Cabang</option>
                {availableStores.map(s => (
                  <option key={s} value={s}>{s}</option>
                ))}
              </select>
            </div>
          </div>
        </div>

        {/* DATA TABLE */}
        <div className="bg-white border border-black/10 overflow-hidden">
          {loading ? (
            <div className="py-24 text-center text-xs text-neutral-400">Memuat data pinjaman toko…</div>
          ) : filteredLoans.length === 0 ? (
            <div className="py-20 text-center px-4">
              <AlertCircle size={28} className="mx-auto mb-3 text-neutral-300" />
              <h3 className="text-sm font-semibold text-black">Tidak ada pinjaman toko yang cocok</h3>
              <p className="text-xs text-neutral-500 mt-1">Coba sesuaikan kata kunci pencarian atau filter status/toko.</p>
            </div>
          ) : (
            <>
              {/* MOBILE */}
              <div className="md:hidden divide-y divide-black/10">
                {paginatedLoans.map(l => {
                  const isBorrowed = l.status === 'BORROWED';
                  const isInvoiced = l.status === 'INVOICED';
                  const isReturned = l.status === 'RETURNED';
                  return (
                    <div key={`m-${l.id}`} className="p-4 space-y-2.5 bg-white">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="font-mono font-bold text-black text-xs">{l.noPJ || '—'}</span>
                            <span className="text-xs text-neutral-400 tabular-nums">{formatDateIndo(l.date)}</span>
                          </div>
                          <p className="font-semibold text-black text-sm mt-1">{l.customerName}</p>
                          <p className="text-xs text-neutral-500">{l.storeName || 'Toko'} · {l.reqBy || '—'}</p>
                        </div>
                        <div className="text-right shrink-0">
                          {isBorrowed && <span className="text-xs font-semibold text-amber-600">● Dipinjam</span>}
                          {isInvoiced && <span className="text-xs font-semibold text-emerald-700">● Laku {l.invoiceNumber ? `· ${l.invoiceNumber}` : ''}</span>}
                          {isReturned && <span className="text-xs font-semibold text-neutral-600">● Retur {l.returnCode ? `· ${l.returnCode}` : ''}</span>}
                          <p className="font-mono font-bold text-black text-xs mt-1 tabular-nums">{l.price ? `Rp ${l.price.toLocaleString('id-ID')}` : '—'}</p>
                        </div>
                      </div>
                      <div className="border-t border-black/10 pt-2 text-xs space-y-0.5">
                        <p className="font-semibold text-black">{l.sparepartName} {l.qty > 1 ? `(x${l.qty})` : ''}</p>
                        {l.partNumber && <p className="font-mono text-[11px] text-neutral-500">PN: {l.partNumber}</p>}
                        {l.note && <p className="font-mono text-[11px] text-neutral-500 break-words">{l.note}</p>}
                      </div>
                      <div className="flex items-center justify-end gap-2 pt-1">
                        {isBorrowed && (
                          <>
                            <button type="button" onClick={() => handleInvoice(l)} className="px-3 py-1.5 bg-black text-white font-semibold text-xs">Invoice</button>
                            <button type="button" onClick={() => handleReturn(l)} className="px-3 py-1.5 border border-black/15 text-black font-semibold text-xs">Retur</button>
                          </>
                        )}
                        <button type="button" onClick={() => openEdit(l)} className="p-1.5 border border-black/15 text-neutral-600" aria-label="Edit"><Edit3 size={13} /></button>
                        {isBorrowed && <button type="button" onClick={() => handleDelete(l)} className="p-1.5 border border-black/15 text-red-600" aria-label="Batalkan"><Trash2 size={13} /></button>}
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* DESKTOP */}
              <div className="hidden md:block overflow-x-auto custom-scrollbar">
                <table className="w-full text-left text-xs border-collapse">
                  <thead className="sticky top-0 z-20 bg-white border-b border-black/10 text-[11px] uppercase tracking-[0.14em] text-neutral-400 select-none">
                    <tr>
                      <th className="py-3.5 px-5 font-semibold w-[140px]">No. PJ &amp; Tgl</th>
                      <th className="py-3.5 px-5 font-semibold min-w-[200px]">Customer &amp; Cabang</th>
                      <th className="py-3.5 px-5 font-semibold min-w-[230px]">Sparepart &amp; Catatan</th>
                      <th className="py-3.5 px-5 font-semibold text-right w-[180px]">Harga &amp; Status</th>
                      <th className="sticky right-0 z-30 bg-white py-3.5 px-5 font-semibold text-right w-[190px] border-l border-black/10">Aksi</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-black/10">
                    {paginatedLoans.map((l) => {
                      const isBorrowed = l.status === 'BORROWED';
                      const isInvoiced = l.status === 'INVOICED';
                      const isReturned = l.status === 'RETURNED';

                      return (
                        <tr key={l.id} className="bg-white hover:bg-neutral-50 transition-colors group">
                          <td className="py-4 px-5 whitespace-nowrap align-top">
                            <div className="flex items-center gap-1.5">
                              <span className="font-mono font-bold text-black text-xs">{l.noPJ || '—'}</span>
                              <button type="button" onClick={() => handleCopy(l.noPJ, `pj-${l.id}`, 'No. PJ')} className="text-neutral-400 hover:text-black transition cursor-pointer" title="Salin No. PJ">
                                {copiedId === `pj-${l.id}` ? <Check size={12} className="text-emerald-700" /> : <Copy size={12} />}
                              </button>
                            </div>
                            <span className="text-[11px] text-neutral-400 mt-1 block tabular-nums">{formatDateIndo(l.date)}</span>
                          </td>

                          <td className="py-4 px-5 align-top">
                            <p className="font-semibold text-black text-sm truncate max-w-[200px]" title={l.customerName}>{l.customerName}</p>
                            <p className="text-xs text-neutral-500 mt-0.5">
                              <strong className="text-black font-medium">{l.storeName || 'Toko'}</strong>
                              {l.reqBy ? ` · ${l.reqBy}` : ''}
                            </p>
                            {l.customerPhone && (
                              <span className="font-mono text-[11px] text-neutral-400 block mt-0.5 tabular-nums">{l.customerPhone}</span>
                            )}
                          </td>

                          <td className="py-4 px-5 align-top max-w-[300px]">
                            <p className="font-semibold text-black text-sm leading-snug">
                              {l.sparepartName} {l.qty > 1 && <span className="text-xs font-mono text-neutral-500">(×{l.qty})</span>}
                            </p>
                            {l.partNumber && (
                              <div className="flex items-center gap-1.5 mt-1">
                                <span className="font-mono text-[11px] text-neutral-500">PN: {l.partNumber}</span>
                                <button type="button" onClick={() => handleCopy(l.partNumber!, `pn-${l.id}`, 'Part Number')} className="text-neutral-400 hover:text-black cursor-pointer">
                                  {copiedId === `pn-${l.id}` ? <Check size={11} className="text-emerald-700" /> : <Copy size={11} />}
                                </button>
                              </div>
                            )}
                            {l.note && (
                              <div className="flex items-center gap-1.5 mt-1 text-[11px] font-mono text-neutral-500 max-w-[270px]">
                                <span className="truncate">{l.note}</span>
                                <button type="button" onClick={() => handleCopy(l.note!, `sn-${l.id}`, 'Keterangan / SN')} className="text-neutral-400 hover:text-black shrink-0 cursor-pointer">
                                  {copiedId === `sn-${l.id}` ? <Check size={11} className="text-emerald-700" /> : <Copy size={11} />}
                                </button>
                              </div>
                            )}
                          </td>

                          <td className="py-4 px-5 text-right whitespace-nowrap align-top">
                            <div className="font-bold text-black text-sm tabular-nums">{l.price ? `Rp ${l.price.toLocaleString('id-ID')}` : '—'}</div>
                            <div className="mt-1 space-y-0.5">
                              {isBorrowed && <span className="text-xs font-semibold text-amber-600 block">● Dipinjam</span>}
                              {isInvoiced && (
                                <span className="text-xs font-semibold text-emerald-700 block">
                                  ● Laku {l.invoiceNumber && <span className="font-mono text-neutral-500 font-normal">({l.invoiceNumber})</span>}
                                </span>
                              )}
                              {isReturned && (
                                <span className="text-xs font-semibold text-neutral-600 block">
                                  ● Retur {l.returnCode && <span className="font-mono text-neutral-400 font-normal">({l.returnCode})</span>}
                                </span>
                              )}
                            </div>
                          </td>

                          <td className="sticky right-0 z-10 bg-white group-hover:bg-neutral-50 py-4 px-5 text-right whitespace-nowrap align-top border-l border-black/10">
                            <div className="flex items-center justify-end gap-1.5">
                              {isBorrowed && (
                                <>
                                  <button type="button" onClick={() => handleInvoice(l)} className="h-8 px-3 bg-black hover:bg-neutral-800 text-white font-semibold text-xs transition-colors cursor-pointer" title="Customer deal: Masukkan No. Invoice Xero">
                                    Invoice
                                  </button>
                                  <button type="button" onClick={() => handleReturn(l)} className="h-8 px-3 bg-white hover:border-black text-black border border-black/15 font-semibold text-xs transition-colors cursor-pointer" title="Barang kembali ke gudang">
                                    Retur
                                  </button>
                                </>
                              )}
                              <button aria-label="Edit pinjaman" type="button" onClick={() => openEdit(l)} className="h-8 w-8 inline-flex items-center justify-center border border-black/10 text-neutral-500 hover:text-black hover:border-black transition-colors cursor-pointer">
                                <Edit3 size={13} />
                              </button>
                              {isBorrowed && (
                                <button aria-label="Batalkan Pinjaman" type="button" onClick={() => handleDelete(l)} className="h-8 w-8 inline-flex items-center justify-center border border-black/10 text-neutral-400 hover:text-red-600 hover:border-red-600 transition-colors cursor-pointer">
                                  <Trash2 size={13} />
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </>
          )}

          {/* PAGINATION BAR */}
          {filteredLoans.length > 0 && (
            <div className="px-5 py-4 bg-white border-t border-black/10 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="flex items-center gap-4 text-xs text-neutral-500">
                <p className="tabular-nums">
                  Menampilkan <strong className="text-black">{startIndex + 1}–{endIndex}</strong> dari <strong className="text-black">{filteredLoans.length}</strong> data
                </p>
                <select
                  value={pageSize}
                  onChange={e => setPageSize(Number(e.target.value))}
                  className="bg-white border border-black/15 px-2.5 py-1 text-xs font-semibold text-black outline-none cursor-pointer"
                >
                  <option value={10}>10 baris</option>
                  <option value={25}>25 baris</option>
                  <option value={50}>50 baris</option>
                  <option value={100}>100 baris</option>
                </select>
              </div>

              <div className="flex items-center gap-1 self-center sm:self-auto">
                <button aria-label="Halaman Pertama" type="button" disabled={currentPage === 1} onClick={() => setCurrentPage(1)} className="w-8 h-8 border border-black/15 text-neutral-600 hover:border-black disabled:opacity-40 flex items-center justify-center cursor-pointer"><ChevronsLeft size={14} /></button>
                <button aria-label="Halaman Sebelumnya" type="button" disabled={currentPage === 1} onClick={() => setCurrentPage(p => Math.max(1, p - 1))} className="w-8 h-8 border border-black/15 text-neutral-600 hover:border-black disabled:opacity-40 flex items-center justify-center cursor-pointer"><ChevronLeft size={14} /></button>
                <span className="px-3 text-xs font-semibold tabular-nums">{currentPage} / {totalPages}</span>
                <button aria-label="Halaman Selanjutnya" type="button" disabled={currentPage === totalPages} onClick={() => setCurrentPage(p => Math.min(totalPages, p + 1))} className="w-8 h-8 border border-black/15 text-neutral-600 hover:border-black disabled:opacity-40 flex items-center justify-center cursor-pointer"><ChevronRight size={14} /></button>
                <button aria-label="Halaman Terakhir" type="button" disabled={currentPage === totalPages} onClick={() => setCurrentPage(totalPages)} className="w-8 h-8 border border-black/15 text-neutral-600 hover:border-black disabled:opacity-40 flex items-center justify-center cursor-pointer"><ChevronsRight size={14} /></button>
              </div>
            </div>
          )}
        </div>

      </div>

      {/* MODAL: PINJAMKAN SPAREPART KE TOKO */}
      {isCreateModalOpen && (
        <div className="svc-side fixed inset-0 z-50 bg-black/50 flex items-end md:items-stretch justify-end md:p-3">
          <div className="svc-loans bg-white w-full md:max-w-lg p-6 border border-black/15 rounded-3xl max-h-[92dvh] md:max-h-none overflow-y-auto custom-scrollbar">
            <div className="flex items-start justify-between pb-4 border-b border-black/10 mb-5">
              <div>
                <p className="text-xs text-neutral-500">Gudang → Cabang</p>
                <h3 className="text-lg font-bold tracking-tight text-black mt-0.5">{editing ? 'Edit pinjaman' : 'Pinjamkan sparepart ke toko'}</h3>
                <p className="text-xs text-neutral-500 mt-0.5">{editing ? 'Semua isian bisa diubah.' : 'Bisa banyak sparepart sekaligus. Stok gudang dipotong saat disimpan.'}</p>
              </div>
              <button aria-label="Tutup" type="button" onClick={closeForm} className="text-neutral-400 hover:text-black cursor-pointer">
                <X size={18} />
              </button>
            </div>

            <form onSubmit={handleCreateLoan} className="space-y-4">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-[10px] font-bold uppercase tracking-[0.14em] text-neutral-400 block mb-1">Tanggal</label>
                  <input type="date" value={formDate} onChange={e => setFormDate(e.target.value)} className="w-full border border-black/15 px-3 py-2 text-xs font-medium text-black outline-none focus:border-black" required />
                </div>
                <div>
                  <label className="text-[10px] font-bold uppercase tracking-[0.14em] text-neutral-400 block mb-1">No. PJ / No. Surat</label>
                  <input type="text" value={formNoPJ} onChange={e => setFormNoPJ(e.target.value)} placeholder="001/PJ/XI/26" className="w-full border border-black/15 px-3 py-2 text-xs font-mono font-semibold text-black outline-none focus:border-black" />
                </div>
              </div>

              <div>
                <label className="text-[10px] font-bold uppercase tracking-[0.14em] text-neutral-400 block mb-1.5">Toko Tujuan</label>
                <div className="flex gap-1.5 flex-wrap mb-2">
                  {COMMON_STORES.slice(0, 8).map(st => (
                    <button key={st} type="button" onClick={() => setFormStoreName(st)}
                      className={`px-2.5 py-1 text-[11px] font-semibold border transition-colors cursor-pointer ${formStoreName === st ? 'bg-black text-white border-black' : 'bg-white text-neutral-600 border-black/15 hover:border-black'}`}>
                      {st}
                    </button>
                  ))}
                </div>
                <input type="text" value={formStoreName} onChange={e => setFormStoreName(e.target.value)} placeholder="Ketik nama toko (misal: PIM, MOI, GI)" className="w-full border border-black/15 px-3 py-2 text-xs font-medium text-black outline-none focus:border-black" required />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-[10px] font-bold uppercase tracking-[0.14em] text-neutral-400 block mb-1">PIC Toko / Req By</label>
                  <input type="text" value={formReqBy} onChange={e => setFormReqBy(e.target.value)} placeholder="Nama staf" className="w-full border border-black/15 px-3 py-2 text-xs font-medium text-black outline-none focus:border-black" />
                </div>
                <div>
                  <label className="text-[10px] font-bold uppercase tracking-[0.14em] text-neutral-400 block mb-1">Nama Customer</label>
                  <input type="text" value={formCustomerName} onChange={e => setFormCustomerName(e.target.value)} placeholder="Nama pembeli" className="w-full border border-black/15 px-3 py-2 text-xs font-medium text-black outline-none focus:border-black" required />
                </div>
              </div>

              <div>
                <label className="text-[10px] font-bold uppercase tracking-[0.14em] text-neutral-400 block mb-1">Pilih Sparepart / Aksesoris</label>
                <div className="relative mb-1.5">
                  <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-neutral-400" />
                  <input
                    type="text"
                    value={formPartSearch}
                    onChange={e => { setFormPartSearch(e.target.value); if (formSparepartId) setFormSparepartId(''); }}
                    placeholder="Ketik nama sparepart atau Part Number..."
                    className="w-full border border-black/15 pl-9 pr-3 py-2 text-xs font-medium text-black outline-none focus:border-black"
                  />
                </div>
                {!formSparepartId && (
                  <div className="max-h-40 overflow-y-auto border border-black/15 divide-y divide-black/10 bg-white custom-scrollbar">
                    {selectableParts.map(p => (
                      <button key={p.id} type="button" onClick={() => handleSelectPart(p)} className="w-full text-left px-3 py-2 hover:bg-neutral-50 transition flex items-center justify-between text-xs cursor-pointer">
                        <div className="min-w-0 flex-1">
                          <p className="font-semibold text-black truncate">{p.name}</p>
                          <p className="text-[11px] font-mono text-neutral-500">
                            {p.partNumber ? `PN: ${p.partNumber}` : 'Tanpa PN'} · Stok: {p.unlimitedStock ? 'Unlimited' : `${p.stock ?? 0} pcs`}
                          </p>
                        </div>
                        <span className="font-mono text-xs font-semibold text-black ml-2 tabular-nums">Rp {(p.price || 0).toLocaleString('id-ID')}</span>
                      </button>
                    ))}
                  </div>
                )}
                {selectedPart && (
                  <div className="bg-neutral-50 border border-black/15 p-3 mt-1.5 flex items-center justify-between">
                    <div>
                      <p className="text-xs font-semibold text-black">{selectedPart.name}</p>
                      <p className="text-[11px] font-mono text-neutral-500">
                        {selectedPart.partNumber && `PN: ${selectedPart.partNumber} · `}Sisa stok: {selectedPart.unlimitedStock ? 'Unlimited' : `${selectedPart.stock} pcs`}
                      </p>
                    </div>
                    <button type="button" onClick={() => { setFormSparepartId(''); setFormPartSearch(''); }} className="text-xs font-semibold underline cursor-pointer">Ganti</button>
                  </div>
                )}
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-[10px] font-bold uppercase tracking-[0.14em] text-neutral-400 block mb-1">Jumlah (Qty)</label>
                  <input type="number" min="1" value={formQty} onChange={e => setFormQty(Math.max(1, Number(e.target.value) || 1))} className="w-full border border-black/15 px-3 py-2 text-xs font-bold tabular-nums text-black outline-none focus:border-black" required />
                </div>
                <div>
                  <label className="text-[10px] font-bold uppercase tracking-[0.14em] text-neutral-400 block mb-1">Harga Jual (Rp)</label>
                  <input type="number" min="0" value={formPrice} onChange={e => setFormPrice(Number(e.target.value) || 0)} placeholder="1000000" className="w-full border border-black/15 px-3 py-2 text-xs font-mono font-semibold tabular-nums text-black outline-none focus:border-black" />
                </div>
              </div>

              <div>
                <label className="text-[10px] font-bold uppercase tracking-[0.14em] text-neutral-400 block mb-1">Keterangan (Serial Number / PPI)</label>
                <input type="text" value={formNote} onChange={e => setFormNote(e.target.value)} placeholder="Contoh: PPI - sn. 081367Z51130476AE" className="w-full border border-black/15 px-3 py-2 text-xs font-mono text-black outline-none focus:border-black" />
              </div>

              <div>
                <label className="text-xs font-semibold text-neutral-500 block mb-1">No. HP customer</label>
                <input type="tel" value={formCustomerPhone} onChange={e => setFormCustomerPhone(e.target.value)} className="w-full border border-black/15 px-3 py-2 text-xs text-black outline-none focus:border-black" />
              </div>

              {!editing && (
                <div className="space-y-2">
                  <button type="button" onClick={addItem} disabled={!formSparepartId} className="w-full py-2.5 border border-blue-300 text-blue-700 rounded-full text-xs font-semibold disabled:opacity-40">+ Tambah sparepart lain</button>
                  {formItems.map((it, i) => (
                    <div key={i} className="flex items-center justify-between gap-3 border border-black/10 rounded-2xl px-3 py-2 text-xs">
                      <div className="min-w-0">
                        <p className="font-semibold truncate">{it.name}</p>
                        <p className="text-neutral-500">{it.qty} × Rp {it.price.toLocaleString('id-ID')}{it.note ? ` · ${it.note}` : ''}</p>
                      </div>
                      <button type="button" onClick={() => setFormItems(list => list.filter((_, j) => j !== i))} aria-label="Hapus baris" className="text-rose-600 shrink-0"><Trash2 size={14} /></button>
                    </div>
                  ))}
                </div>
              )}

              {editing?.status === 'INVOICED' && (
                <div>
                  <label className="text-xs font-semibold text-neutral-500 block mb-1">No. invoice</label>
                  <input type="text" value={formInvoice} onChange={e => setFormInvoice(e.target.value)} className="w-full border border-black/15 px-3 py-2 text-xs font-mono outline-none focus:border-black" />
                </div>
              )}
              {editing?.status === 'RETURNED' && (
                <div>
                  <label className="text-xs font-semibold text-neutral-500 block mb-1">Kode retur</label>
                  <input type="text" value={formReturnCode} onChange={e => setFormReturnCode(e.target.value)} className="w-full border border-black/15 px-3 py-2 text-xs font-mono outline-none focus:border-black" />
                </div>
              )}
              {editing && editing.status !== 'RETURNED' && (formQty !== (editing.qty || 1) || (!!formSparepartId && formSparepartId !== editing.sparepartId)) && (
                <label className="flex items-start gap-2 rounded-2xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
                  <input type="checkbox" checked={adjustStock} onChange={e => setAdjustStock(e.target.checked)} className="mt-0.5" />
                  <span>Sesuaikan stok gudang ({editing.qty} {editing.sparepartName} dikembalikan, {formQty} dipotong). {editing.stockDeducted ? '' : 'Ini data lama hasil import, jadi bawaannya tidak mengubah stok.'}</span>
                </label>
              )}

              <div className="flex gap-2.5 pt-4 border-t border-black/10">
                <button type="button" onClick={closeForm} className="flex-1 py-2.5 border border-black/15 text-xs font-semibold text-neutral-600 hover:border-black cursor-pointer">Batal</button>
                <button type="submit" disabled={isSubmitting} className="flex-1 py-2.5 text-xs font-semibold bg-black hover:bg-neutral-800 text-white disabled:opacity-50 cursor-pointer">
                  {isSubmitting ? 'Menyimpan...' : editing ? 'Simpan perubahan' : formItems.length ? `Simpan ${formItems.length + (formSparepartId ? 1 : 0)} sparepart` : 'Simpan pinjaman'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

    </div>
  );
}
