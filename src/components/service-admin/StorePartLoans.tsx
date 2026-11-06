'use client';

import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  ArrowLeftRight, Plus, Search, X, Download, CheckCircle2, RotateCcw,
  Store, User, Phone, Calendar, DollarSign, Package, Edit3, Trash2,
  Upload, ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight,
  Copy, Check, Layers, Filter, Sparkles, AlertCircle
} from 'lucide-react';
import { db } from '@/lib/firebase';
import { collection, onSnapshot } from 'firebase/firestore';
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
  if (!name) return 'bg-gray-100 text-gray-700';
  const colors = [
    'bg-blue-100 text-blue-800 border-blue-200',
    'bg-purple-100 text-purple-800 border-purple-200',
    'bg-amber-100 text-amber-800 border-amber-200',
    'bg-emerald-100 text-emerald-800 border-emerald-200',
    'bg-rose-100 text-rose-800 border-rose-200',
    'bg-indigo-100 text-indigo-800 border-indigo-200',
    'bg-teal-100 text-teal-800 border-teal-200',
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

  // Pagination State
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);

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

    const unsubParts = onSnapshot(collection(db, 'spareparts'), (snap) => {
      setSpareparts(snap.docs.map(doc => ({ id: doc.id, ...doc.data() })));
    });

    return () => {
      unsubLoans();
      unsubParts();
    };
  }, []);

  // Copy helper
  const handleCopy = (text: string, id: string) => {
    if (!text) return;
    navigator.clipboard.writeText(text);
    setCopiedId(id);
    toast.success(`Disalin: ${text}`, { duration: 1200 });
    setTimeout(() => setCopiedId(null), 2000);
  };

  // Distinct Months list
  const availableMonths = useMemo(() => {
    const map = new Map<string, string>();
    const monthNames = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];

    loans.forEach(l => {
      if (l.date && l.date.length >= 7) {
        const ym = l.date.slice(0, 7); // e.g. "2026-11"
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
      // Filter Status
      if (statusFilter !== 'ALL' && item.status !== statusFilter) return false;

      // Filter Toko
      if (storeFilter !== 'ALL' && item.storeName?.toLowerCase() !== storeFilter.toLowerCase()) return false;

      // Filter Bulan
      if (monthFilter !== 'ALL' && item.date && !item.date.startsWith(monthFilter)) return false;

      // Search Query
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
    if (!formSparepartId) {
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
      const res = await fetch('/api/sparepart/loan', {
        method: 'POST',
        headers: await authHeaders(),
        body: JSON.stringify({
          action: 'create',
          sparepartId: formSparepartId,
          storeName: formStoreName.trim(),
          reqBy: formReqBy.trim(),
          customerName: formCustomerName.trim(),
          customerPhone: formCustomerPhone.trim(),
          qty: formQty,
          customPrice: typeof formPrice === 'number' ? formPrice : 0,
          customNoPJ: formNoPJ.trim(),
          note: formNote.trim(),
          date: formDate,
        }),
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Gagal meminjamkan sparepart');

      toast.success(`Pinjaman ${data.noPJ || ''} berhasil dibuat & stok terpotong!`, { id: toastId });
      setIsCreateModalOpen(false);
      resetForm();
    } catch (err: any) {
      toast.error(err.message, { id: toastId });
    } finally {
      setIsSubmitting(false);
    }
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

    const toastId = toast.loading('Memproses retur & mengembalikan stok gudang...');
    try {
      const apiRes = await fetch('/api/sparepart/loan', {
        method: 'POST',
        headers: await authHeaders(),
        body: JSON.stringify({
          action: 'return',
          loanId: loan.id,
          customReturnCode: res.value.trim(),
        }),
      });
      const data = await apiRes.json().catch(() => ({}));
      if (!apiRes.ok) throw new Error(data.error || 'Gagal proses retur');
      toast.success(`Barang diterima di gudang! Stok bertambah kembali (+${loan.qty}). Kode Retur: ${data.returnCode}`, { id: toastId });
    } catch (err: any) {
      toast.error(err.message, { id: toastId });
    }
  };

  // Action: Edit Note / SN
  const handleEditNote = async (loan: StorePartLoan) => {
    const res = await PremiumConfirm.fire({
      title: 'Edit Keterangan / SN',
      text: `Update keterangan untuk ${loan.noPJ}:`,
      input: 'text',
      inputValue: loan.note || '',
      inputPlaceholder: 'Contoh: PPI - sn. 081367Z51130476AE',
      showCancelButton: true,
      confirmButtonText: 'Simpan',
      cancelButtonText: 'Batal',
    });

    if (!res.isConfirmed) return;

    try {
      const apiRes = await fetch('/api/sparepart/loan', {
        method: 'POST',
        headers: await authHeaders(),
        body: JSON.stringify({
          action: 'update_note',
          loanId: loan.id,
          note: res.value || '',
        }),
      });
      const data = await apiRes.json().catch(() => ({}));
      if (!apiRes.ok) throw new Error(data.error || 'Gagal update keterangan');
      toast.success('Keterangan berhasil diperbarui.');
    } catch (err: any) {
      toast.error(err.message);
    }
  };

  // Action: Delete / Cancel Loan
  const handleDelete = async (loan: StorePartLoan) => {
    const res = await PremiumConfirm.fire({
      title: 'Batalkan Pinjaman?',
      text: `Apakah Anda yakin ingin membatalkan pinjaman ${loan.noPJ} (${loan.sparepartName})? Stok gudang akan dikembalikan (+${loan.qty}).`,
      icon: 'warning',
      showCancelButton: true,
      confirmButtonText: 'Ya, Batalkan & Balikkan Stok',
      cancelButtonText: 'Batal',
    });

    if (!res.isConfirmed) return;

    const toastId = toast.loading('Membatalkan pinjaman...');
    try {
      const apiRes = await fetch('/api/sparepart/loan', {
        method: 'POST',
        headers: await authHeaders(),
        body: JSON.stringify({
          action: 'delete',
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

  // Export to Excel (Matching Ci Vina's Spreadsheet Format)
  const handleExportExcel = () => {
    if (!filteredLoans.length) {
      toast.error('Tidak ada data untuk diekspor.');
      return;
    }

    const rows = filteredLoans.map((l, idx) => ({
      'NO': idx + 1,
      'TGL': l.date || '',
      'NO DD / NO PJ': l.noPJ || '',
      'NAMA CUSTOMER': l.customerName || '',
      'QTY': l.qty || 1,
      'KETERANGAN': l.sparepartName || '',
      'PART NUMBER': l.partNumber || '',
      'REQ BY': l.storeName ? `${l.storeName}: ${l.reqBy || '-'}` : (l.reqBy || ''),
      'PRICE': l.price || 0,
      'INVOICE / RETUR': l.status === 'INVOICED' ? (l.invoiceNumber || 'INVOICE') : l.status === 'RETURNED' ? (l.returnCode || 'RETUR') : 'DIPINJAM',
      'KETERANGAN (SN)': l.note || '',
    }));

    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Pinjaman Sparepart Toko');

    const now = new Date();
    const dateStr = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}`;
    XLSX.writeFile(wb, `Laporan_Pinjaman_Sparepart_Toko_${dateStr}.xlsx`);
    toast.success(`${rows.length} data berhasil diekspor ke Excel!`);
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
          // STRICT FILTER: Only rows with real customer names are allowed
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
    <div className="h-full overflow-y-auto custom-scrollbar p-3 sm:p-6 bg-slate-50/50">
      <div className="max-w-[1440px] mx-auto space-y-5">
        
        {/* HEADER SECTION */}
        <div className="bg-white border border-slate-200/80 rounded-2xl p-4 sm:p-5 shadow-xs">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <div className="w-11 h-11 bg-slate-900 text-white rounded-2xl flex items-center justify-center shadow-xs">
                <ArrowLeftRight size={22} />
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <h1 className="text-xl font-black uppercase tracking-tight text-slate-900">
                    Pinjaman Sparepart Toko
                  </h1>
                  <span className="bg-slate-100 text-slate-600 text-[11px] font-mono font-bold px-2 py-0.5 rounded-full border border-slate-200">
                    {loans.length} Total
                  </span>
                </div>
                <p className="text-xs text-slate-500 font-medium mt-0.5">
                  Pencatatan sirkulasi part titipan toko cabang (bukan pemakaian tiket langsung) hingga invoice laku atau retur kembali ke gudang.
                </p>
              </div>
            </div>

            {/* ACTION BUTTONS */}
            <div className="flex items-center gap-2 flex-wrap">
              <input
                type="file"
                accept=".xlsx,.xls"
                ref={fileInputRef}
                onChange={handleImportExcelFile}
                className="hidden"
              />
              <button
                type="button"
                disabled={isImporting}
                onClick={() => fileInputRef.current?.click()}
                className="px-3.5 py-2.5 bg-white border border-slate-200 hover:border-slate-400 rounded-xl text-xs font-bold text-slate-700 hover:text-black flex items-center gap-1.5 transition shadow-2xs disabled:opacity-50 cursor-pointer"
              >
                <Upload size={14} className="text-blue-600" />
                <span>{isImporting ? 'Mengimpor...' : 'Import Excel'}</span>
              </button>

              <button
                type="button"
                onClick={handleExportExcel}
                className="px-3.5 py-2.5 bg-white border border-slate-200 hover:border-slate-400 rounded-xl text-xs font-bold text-slate-700 hover:text-black flex items-center gap-1.5 transition shadow-2xs cursor-pointer"
              >
                <Download size={14} className="text-emerald-600" />
                <span>Export Excel</span>
              </button>

              <button
                type="button"
                onClick={handleOpenCreate}
                className="px-4 py-2.5 bg-slate-950 hover:bg-slate-800 text-white rounded-xl text-xs font-bold uppercase tracking-wider flex items-center gap-1.5 transition shadow-xs hover:shadow cursor-pointer"
              >
                <Plus size={16} />
                <span>Pinjamkan ke Toko</span>
              </button>
            </div>
          </div>
        </div>

        {/* STATS OVERVIEW CARDS */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
          {/* SEDANG DI TOKO */}
          <div className="bg-white border border-amber-200/90 rounded-2xl p-4 shadow-xs relative overflow-hidden group hover:border-amber-400 transition-colors">
            <div className="flex items-center justify-between mb-2">
              <span className="text-[10px] font-black uppercase tracking-wider text-amber-700">Sedang di Toko</span>
              <div className="w-8 h-8 rounded-xl bg-amber-50 text-amber-600 flex items-center justify-center border border-amber-200">
                <Package size={16} />
              </div>
            </div>
            <div className="flex items-baseline gap-1.5">
              <span className="text-2xl font-black text-slate-900">{borrowedCount}</span>
              <span className="text-xs font-bold text-amber-600">unit part</span>
            </div>
            <p className="text-[11px] font-medium text-slate-500 mt-1">
              Nilai: <span className="font-mono font-bold text-slate-800">Rp {borrowedValue.toLocaleString('id-ID')}</span>
            </p>
          </div>

          {/* LAKU (INVOICED) */}
          <div className="bg-white border border-emerald-200/90 rounded-2xl p-4 shadow-xs relative overflow-hidden group hover:border-emerald-400 transition-colors">
            <div className="flex items-center justify-between mb-2">
              <span className="text-[10px] font-black uppercase tracking-wider text-emerald-700">Laku (Invoiced)</span>
              <div className="w-8 h-8 rounded-xl bg-emerald-50 text-emerald-600 flex items-center justify-center border border-emerald-200">
                <CheckCircle2 size={16} />
              </div>
            </div>
            <div className="flex items-baseline gap-1.5">
              <span className="text-2xl font-black text-slate-900">{invoicedCount}</span>
              <span className="text-xs font-bold text-emerald-600">transaksi</span>
            </div>
            <p className="text-[11px] font-medium text-slate-500 mt-1">
              Sudah dibayar / Invoice Xero terbit
            </p>
          </div>

          {/* DIRETUR KE GUDANG */}
          <div className="bg-white border border-blue-200/90 rounded-2xl p-4 shadow-xs relative overflow-hidden group hover:border-blue-400 transition-colors">
            <div className="flex items-center justify-between mb-2">
              <span className="text-[10px] font-black uppercase tracking-wider text-blue-700">Diretur ke Gudang</span>
              <div className="w-8 h-8 rounded-xl bg-blue-50 text-blue-600 flex items-center justify-center border border-blue-200">
                <RotateCcw size={16} />
              </div>
            </div>
            <div className="flex items-baseline gap-1.5">
              <span className="text-2xl font-black text-slate-900">{returnedCount}</span>
              <span className="text-xs font-bold text-blue-600">unit part</span>
            </div>
            <p className="text-[11px] font-medium text-slate-500 mt-1">
              Fisik kembali & stok gudang nambah
            </p>
          </div>

          {/* TOTAL CATATAN */}
          <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-xs relative overflow-hidden group hover:border-slate-400 transition-colors">
            <div className="flex items-center justify-between mb-2">
              <span className="text-[10px] font-black uppercase tracking-wider text-slate-500">Total Catatan</span>
              <div className="w-8 h-8 rounded-xl bg-slate-50 text-slate-600 flex items-center justify-center border border-slate-200">
                <Layers size={16} />
              </div>
            </div>
            <div className="flex items-baseline gap-1.5">
              <span className="text-2xl font-black text-slate-900">{loans.length}</span>
              <span className="text-xs font-bold text-slate-500">pinjaman</span>
            </div>
            <p className="text-[11px] font-medium text-slate-500 mt-1">
              Arsip Januari s/d Sekarang
            </p>
          </div>
        </div>

        {/* FILTER & SEARCH TOOLBAR */}
        <div className="bg-white border border-slate-200/80 rounded-2xl p-3 sm:p-4 shadow-xs space-y-3">
          
          {/* ROW 1: STATUS TABS */}
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div className="flex items-center gap-1.5 overflow-x-auto pb-1 lg:pb-0 custom-scrollbar">
              <button
                type="button"
                onClick={() => setStatusFilter('ALL')}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold transition whitespace-nowrap cursor-pointer ${
                  statusFilter === 'ALL'
                    ? 'bg-slate-950 text-white shadow-2xs'
                    : 'bg-slate-100 hover:bg-slate-200 text-slate-600'
                }`}
              >
                Semua ({loans.length})
              </button>

              <button
                type="button"
                onClick={() => setStatusFilter('BORROWED')}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold transition whitespace-nowrap flex items-center gap-1.5 cursor-pointer ${
                  statusFilter === 'BORROWED'
                    ? 'bg-amber-600 text-white shadow-2xs'
                    : 'bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200/60'
                }`}
              >
                <span className="w-2 h-2 rounded-full bg-amber-400 animate-pulse" />
                Dipinjam di Toko ({borrowedCount})
              </button>

              <button
                type="button"
                onClick={() => setStatusFilter('INVOICED')}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold transition whitespace-nowrap flex items-center gap-1.5 cursor-pointer ${
                  statusFilter === 'INVOICED'
                    ? 'bg-emerald-600 text-white shadow-2xs'
                    : 'bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200/60'
                }`}
              >
                <CheckCircle2 size={13} />
                Laku / Invoice ({invoicedCount})
              </button>

              <button
                type="button"
                onClick={() => setStatusFilter('RETURNED')}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold transition whitespace-nowrap flex items-center gap-1.5 cursor-pointer ${
                  statusFilter === 'RETURNED'
                    ? 'bg-blue-600 text-white shadow-2xs'
                    : 'bg-blue-50 hover:bg-blue-100 text-blue-800 border border-blue-200/60'
                }`}
              >
                <RotateCcw size={13} />
                Retur ke Gudang ({returnedCount})
              </button>
            </div>

            {/* QUICK STAT FILTER SUMMARY */}
            <div className="text-xs text-slate-500 font-medium flex items-center gap-2 self-end lg:self-auto">
              <span>Menampilkan <b className="text-slate-900">{filteredLoans.length}</b> dari {loans.length} data</span>
              {(statusFilter !== 'ALL' || storeFilter !== 'ALL' || monthFilter !== 'ALL' || searchTerm) && (
                <button
                  type="button"
                  onClick={() => {
                    setStatusFilter('ALL');
                    setStoreFilter('ALL');
                    setMonthFilter('ALL');
                    setSearchTerm('');
                  }}
                  className="text-xs font-bold text-rose-600 hover:text-rose-800 underline ml-1 cursor-pointer"
                >
                  Reset Filter
                </button>
              )}
            </div>
          </div>

          {/* ROW 2: SEARCH + PERIODE + STORE DROPDOWNS */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-2 pt-2 border-t border-slate-100">
            {/* SEARCH INPUT */}
            <div className="lg:col-span-6 relative">
              <Search size={15} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                placeholder="Cari Customer, Part Number, No PJ, Toko, Invoice, SN..."
                value={searchTerm}
                onChange={e => setSearchTerm(e.target.value)}
                className="w-full bg-slate-50 border border-slate-200 pl-10 pr-9 py-2 rounded-xl text-xs font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-950 placeholder:text-slate-400 transition"
              />
              {searchTerm && (
                <button
                  onClick={() => setSearchTerm('')}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-black cursor-pointer"
                >
                  <X size={14} />
                </button>
              )}
            </div>

            {/* PERIODE / BULAN DROPDOWN */}
            <div className="lg:col-span-3 relative">
              <Calendar size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
              <select
                value={monthFilter}
                onChange={e => setMonthFilter(e.target.value)}
                className="w-full bg-slate-50 border border-slate-200 pl-8 pr-7 py-2 rounded-xl text-xs font-bold text-slate-700 focus:outline-none focus:ring-2 focus:ring-slate-950 cursor-pointer appearance-none"
              >
                <option value="ALL">Semua Bulan</option>
                {availableMonths.map(([ym, label]) => (
                  <option key={ym} value={ym}>{label}</option>
                ))}
              </select>
            </div>

            {/* TOKO DROPDOWN */}
            <div className="lg:col-span-3 relative">
              <Store size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
              <select
                value={storeFilter}
                onChange={e => setStoreFilter(e.target.value)}
                className="w-full bg-slate-50 border border-slate-200 pl-8 pr-7 py-2 rounded-xl text-xs font-bold text-slate-700 focus:outline-none focus:ring-2 focus:ring-slate-950 cursor-pointer appearance-none"
              >
                <option value="ALL">Semua Toko</option>
                {availableStores.map(s => (
                  <option key={s} value={s}>{s}</option>
                ))}
              </select>
            </div>
          </div>
        </div>

        {/* DATA TABLE CONTAINER */}
        <div className="bg-white border border-slate-200/80 rounded-2xl shadow-xs overflow-hidden">
          {loading ? (
            <div className="py-24 text-center">
              <div className="w-9 h-9 border-4 border-slate-200 border-t-slate-900 rounded-full animate-spin mx-auto mb-3" />
              <p className="text-xs font-bold text-slate-500">Memuat data pinjaman toko...</p>
            </div>
          ) : filteredLoans.length === 0 ? (
            <div className="py-20 text-center px-4">
              <div className="w-12 h-12 bg-slate-100 rounded-2xl flex items-center justify-center mx-auto mb-3 text-slate-400">
                <AlertCircle size={24} />
              </div>
              <h3 className="text-sm font-black text-slate-900">Tidak ada pinjaman toko yang cocok</h3>
              <p className="text-xs text-slate-500 mt-1 max-w-sm mx-auto">
                Coba sesuaikan kata kunci pencarian, filter status, toko, atau pilih periode bulan lain.
              </p>
              {(statusFilter !== 'ALL' || storeFilter !== 'ALL' || monthFilter !== 'ALL' || searchTerm) && (
                <button
                  type="button"
                  onClick={() => {
                    setStatusFilter('ALL');
                    setStoreFilter('ALL');
                    setMonthFilter('ALL');
                    setSearchTerm('');
                  }}
                  className="mt-3 px-3 py-1.5 bg-slate-900 text-white rounded-xl text-xs font-bold hover:bg-slate-800 transition cursor-pointer"
                >
                  Bersihkan Filter
                </button>
              )}
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead className="sticky top-0 z-10 bg-slate-100/90 backdrop-blur-xs border-b border-slate-200 text-[10px] font-black uppercase tracking-wider text-slate-500 select-none">
                  <tr>
                    <th className="py-3 px-3.5 w-36">No. PJ & Tgl</th>
                    <th className="py-3 px-3.5 min-w-[150px]">Customer</th>
                    <th className="py-3 px-3.5 w-40">Toko & Pemohon</th>
                    <th className="py-3 px-3.5 min-w-[260px]">Sparepart & Part Number</th>
                    <th className="py-3 px-3.5 text-right w-28">Harga</th>
                    <th className="py-3 px-3.5 text-center w-40">Status / Ref</th>
                    <th className="py-3 px-3.5 text-right w-36">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 font-medium">
                  {paginatedLoans.map((l, rowIdx) => {
                    const isBorrowed = l.status === 'BORROWED';
                    const isInvoiced = l.status === 'INVOICED';
                    const isReturned = l.status === 'RETURNED';

                    return (
                      <tr
                        key={l.id}
                        className={`hover:bg-slate-50/90 transition-colors ${
                          rowIdx % 2 === 0 ? 'bg-white' : 'bg-slate-50/30'
                        }`}
                      >
                        {/* NO PJ & TANGGAL */}
                        <td className="py-3.5 px-3.5 whitespace-nowrap align-top">
                          <div className="flex items-center gap-1.5">
                            <span className="font-mono font-bold text-slate-900 bg-slate-100 border border-slate-200 px-2 py-0.5 rounded text-[11px] block w-fit">
                              {l.noPJ || '—'}
                            </span>
                            <button
                              type="button"
                              onClick={() => handleCopy(l.noPJ, `pj-${l.id}`)}
                              className="text-slate-400 hover:text-slate-800 p-0.5 transition cursor-pointer"
                              title="Salin No. PJ"
                            >
                              {copiedId === `pj-${l.id}` ? (
                                <Check size={12} className="text-emerald-600" />
                              ) : (
                                <Copy size={12} />
                              )}
                            </button>
                          </div>
                          <span className="text-[11px] text-slate-500 mt-1 block flex items-center gap-1">
                            <Calendar size={11} className="text-slate-400" /> {formatDateIndo(l.date)}
                          </span>
                        </td>

                        {/* CUSTOMER */}
                        <td className="py-3.5 px-3.5 whitespace-nowrap align-top">
                          <div className="flex items-center gap-2">
                            <div className={`w-7 h-7 rounded-full border flex items-center justify-center font-bold text-xs shrink-0 ${getInitialColor(l.customerName)}`}>
                              {(l.customerName || '?').charAt(0).toUpperCase()}
                            </div>
                            <div className="min-w-0">
                              <span className="font-bold text-slate-900 block truncate" title={l.customerName}>
                                {l.customerName}
                              </span>
                              {l.customerPhone ? (
                                <span className="font-mono text-[10px] text-slate-500 flex items-center gap-1 mt-0.5">
                                  <Phone size={10} className="text-slate-400" /> {l.customerPhone}
                                </span>
                              ) : (
                                <span className="text-[10px] text-slate-400 block mt-0.5">Customer Toko</span>
                              )}
                            </div>
                          </div>
                        </td>

                        {/* TOKO & REQ BY */}
                        <td className="py-3.5 px-3.5 whitespace-nowrap align-top">
                          <div className="inline-flex items-center gap-1 bg-indigo-50 border border-indigo-200/80 text-indigo-700 px-2 py-0.5 rounded-lg text-xs font-bold">
                            <Store size={12} />
                            <span>{l.storeName || 'Toko'}</span>
                          </div>
                          <p className="text-[10px] text-slate-500 mt-1 truncate" title={l.reqBy}>
                            Req: <b className="text-slate-700 font-semibold">{l.reqBy || '—'}</b>
                          </p>
                        </td>

                        {/* SPAREPART & PART NUMBER */}
                        <td className="py-3.5 px-3.5 min-w-[260px] align-top">
                          <div className="flex items-start justify-between gap-2">
                            <div className="flex-1">
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <span className="font-bold text-slate-900 text-xs">
                                  {l.sparepartName}
                                </span>
                                {l.qty > 1 && (
                                  <span className="bg-slate-900 text-white text-[9px] font-black px-1.5 py-0.5 rounded">
                                    x{l.qty}
                                  </span>
                                )}
                              </div>

                              {/* Part Number Badge */}
                              {l.partNumber && (
                                <div className="flex items-center gap-1 mt-1">
                                  <span className="font-mono text-[11px] font-bold text-slate-700 bg-slate-100 border border-slate-200 px-2 py-0.5 rounded inline-block">
                                    PN: {l.partNumber}
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() => handleCopy(l.partNumber!, `pn-${l.id}`)}
                                    className="text-slate-400 hover:text-slate-800 p-0.5 transition cursor-pointer"
                                    title="Salin Part Number"
                                  >
                                    {copiedId === `pn-${l.id}` ? (
                                      <Check size={11} className="text-emerald-600" />
                                    ) : (
                                      <Copy size={11} />
                                    )}
                                  </button>
                                </div>
                              )}

                              {/* Note / SN pill */}
                              {l.note && (
                                <div className="mt-1 flex items-center gap-1 text-[10px] font-mono text-slate-600 bg-slate-50 border border-slate-200/80 rounded px-2 py-1 max-w-sm">
                                  <span className="truncate flex-1" title={l.note}>{l.note}</span>
                                  <button
                                    type="button"
                                    onClick={() => handleCopy(l.note!, `sn-${l.id}`)}
                                    className="text-slate-400 hover:text-slate-800 shrink-0 cursor-pointer"
                                    title="Salin Keterangan / SN"
                                  >
                                    {copiedId === `sn-${l.id}` ? (
                                      <Check size={11} className="text-emerald-600" />
                                    ) : (
                                      <Copy size={11} />
                                    )}
                                  </button>
                                </div>
                              )}
                            </div>
                          </div>
                        </td>

                        {/* HARGA */}
                        <td className="py-3.5 px-3.5 text-right whitespace-nowrap align-top font-mono font-bold text-slate-800 text-xs">
                          {l.price ? `Rp ${l.price.toLocaleString('id-ID')}` : '—'}
                        </td>

                        {/* STATUS / REFERENSI */}
                        <td className="py-3.5 px-3.5 text-center whitespace-nowrap align-top">
                          {isBorrowed && (
                            <span className="inline-flex items-center gap-1.5 bg-amber-50 text-amber-900 border border-amber-200 px-2.5 py-1 rounded-lg font-black text-[10px] uppercase tracking-wider">
                              <span className="w-1.5 h-1.5 rounded-full bg-amber-500 animate-pulse" />
                              Dipinjam
                            </span>
                          )}

                          {isInvoiced && (
                            <div className="inline-flex flex-col items-center">
                              <span className="inline-flex items-center gap-1 bg-emerald-50 text-emerald-800 border border-emerald-200 px-2 py-0.5 rounded text-[10px] font-black uppercase tracking-wider">
                                <CheckCircle2 size={11} /> Laku
                              </span>
                              {l.invoiceNumber && (
                                <span className="font-mono text-[10px] font-black text-emerald-700 bg-emerald-50/50 border border-emerald-100 px-1.5 py-0.5 rounded mt-1">
                                  {l.invoiceNumber}
                                </span>
                              )}
                            </div>
                          )}

                          {isReturned && (
                            <div className="inline-flex flex-col items-center">
                              <span className="inline-flex items-center gap-1 bg-blue-50 text-blue-800 border border-blue-200 px-2 py-0.5 rounded text-[10px] font-black uppercase tracking-wider">
                                <RotateCcw size={11} /> Retur Gudang
                              </span>
                              {l.returnCode && (
                                <span className="font-mono text-[10px] font-black text-blue-700 bg-blue-50/50 border border-blue-100 px-1.5 py-0.5 rounded mt-1">
                                  {l.returnCode}
                                </span>
                              )}
                            </div>
                          )}
                        </td>

                        {/* AKSI */}
                        <td className="py-3.5 px-3.5 text-right whitespace-nowrap align-top">
                          <div className="flex items-center justify-end gap-1">
                            {isBorrowed && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => handleInvoice(l)}
                                  className="px-2.5 py-1 bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-[10px] rounded-lg transition shadow-2xs flex items-center gap-1 cursor-pointer"
                                  title="Customer beli: Masukkan No. Invoice Xero"
                                >
                                  <CheckCircle2 size={11} /> Invoice
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleReturn(l)}
                                  className="px-2.5 py-1 bg-white hover:bg-blue-50 text-blue-700 border border-blue-200 font-bold text-[10px] rounded-lg transition flex items-center gap-1 cursor-pointer"
                                  title="Customer batal: Barang fisik kembali ke gudang & stok bertambah"
                                >
                                  <RotateCcw size={11} /> Retur
                                </button>
                              </>
                            )}

                            <button
                              type="button"
                              onClick={() => handleEditNote(l)}
                              className="p-1.5 hover:bg-slate-100 text-slate-500 hover:text-black rounded-lg transition cursor-pointer"
                              title="Edit Keterangan / Serial Number"
                            >
                              <Edit3 size={13} />
                            </button>

                            {isBorrowed && (
                              <button
                                type="button"
                                onClick={() => handleDelete(l)}
                                className="p-1.5 hover:bg-rose-50 text-slate-400 hover:text-rose-600 rounded-lg transition cursor-pointer"
                                title="Batalkan Pinjaman"
                              >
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
          )}

          {/* PAGINATION FOOTER */}
          {filteredLoans.length > 0 && (
            <div className="p-3 sm:p-4 bg-slate-50/70 border-t border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              
              {/* ITEM COUNT & PAGE SIZE SELECTOR */}
              <div className="flex items-center gap-3">
                <p className="text-xs text-slate-600 font-medium">
                  Menampilkan <b className="text-slate-900">{startIndex + 1}</b> - <b className="text-slate-900">{endIndex}</b> dari <b className="text-slate-900">{filteredLoans.length}</b> data
                </p>

                <div className="flex items-center gap-1.5 text-xs text-slate-500">
                  <span className="hidden sm:inline">| Baris:</span>
                  <select
                    value={pageSize}
                    onChange={e => setPageSize(Number(e.target.value))}
                    className="bg-white border border-slate-200 rounded-lg px-2 py-1 text-xs font-bold text-slate-800 focus:outline-none focus:ring-1 focus:ring-black cursor-pointer"
                  >
                    <option value={15}>15</option>
                    <option value={25}>25</option>
                    <option value={50}>50</option>
                    <option value={100}>100</option>
                  </select>
                </div>
              </div>

              {/* PAGINATION BUTTONS */}
              <div className="flex items-center gap-1 self-center sm:self-auto">
                {/* First Page */}
                <button
                  type="button"
                  disabled={currentPage === 1}
                  onClick={() => setCurrentPage(1)}
                  className="p-1.5 bg-white border border-slate-200 rounded-lg text-slate-600 hover:text-black hover:bg-slate-100 disabled:opacity-40 disabled:cursor-not-allowed transition shadow-2xs cursor-pointer"
                  title="Halaman Pertama"
                >
                  <ChevronsLeft size={14} />
                </button>

                {/* Prev */}
                <button
                  type="button"
                  disabled={currentPage === 1}
                  onClick={() => setCurrentPage(p => Math.max(1, p - 1))}
                  className="p-1.5 bg-white border border-slate-200 rounded-lg text-slate-600 hover:text-black hover:bg-slate-100 disabled:opacity-40 disabled:cursor-not-allowed transition shadow-2xs cursor-pointer"
                  title="Halaman Sebelumnya"
                >
                  <ChevronLeft size={14} />
                </button>

                {/* Page Pill Indicators */}
                <div className="flex items-center gap-1 mx-1">
                  {(() => {
                    const pages: (number | string)[] = [];
                    if (totalPages <= 7) {
                      for (let i = 1; i <= totalPages; i++) pages.push(i);
                    } else {
                      if (currentPage <= 4) {
                        pages.push(1, 2, 3, 4, 5, '...', totalPages);
                      } else if (currentPage >= totalPages - 3) {
                        pages.push(1, '...', totalPages - 4, totalPages - 3, totalPages - 2, totalPages - 1, totalPages);
                      } else {
                        pages.push(1, '...', currentPage - 1, currentPage, currentPage + 1, '...', totalPages);
                      }
                    }

                    return pages.map((page, idx) => {
                      if (page === '...') {
                        return (
                          <span key={`dots-${idx}`} className="px-1.5 text-xs text-slate-400 font-bold select-none">
                            ...
                          </span>
                        );
                      }
                      const isCurrent = page === currentPage;
                      return (
                        <button
                          key={`page-${page}`}
                          type="button"
                          onClick={() => setCurrentPage(Number(page))}
                          className={`w-7 h-7 rounded-lg text-xs font-bold transition flex items-center justify-center cursor-pointer ${
                            isCurrent
                              ? 'bg-slate-950 text-white shadow-2xs'
                              : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-100'
                          }`}
                        >
                          {page}
                        </button>
                      );
                    });
                  })()}
                </div>

                {/* Next */}
                <button
                  type="button"
                  disabled={currentPage === totalPages}
                  onClick={() => setCurrentPage(p => Math.min(totalPages, p + 1))}
                  className="p-1.5 bg-white border border-slate-200 rounded-lg text-slate-600 hover:text-black hover:bg-slate-100 disabled:opacity-40 disabled:cursor-not-allowed transition shadow-2xs cursor-pointer"
                  title="Halaman Selanjutnya"
                >
                  <ChevronRight size={14} />
                </button>

                {/* Last Page */}
                <button
                  type="button"
                  disabled={currentPage === totalPages}
                  onClick={() => setCurrentPage(totalPages)}
                  className="p-1.5 bg-white border border-slate-200 rounded-lg text-slate-600 hover:text-black hover:bg-slate-100 disabled:opacity-40 disabled:cursor-not-allowed transition shadow-2xs cursor-pointer"
                  title="Halaman Terakhir"
                >
                  <ChevronsRight size={14} />
                </button>
              </div>

            </div>
          )}
        </div>

      </div>

      {/* MODAL: PINJAMKAN SPAREPART KE TOKO */}
      {isCreateModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl max-w-lg w-full p-6 shadow-2xl border border-slate-100 animate-in fade-in zoom-in-95 duration-150 max-h-[90vh] overflow-y-auto custom-scrollbar">
            
            {/* MODAL HEADER */}
            <div className="flex items-start justify-between pb-3 border-b border-slate-100 mb-4">
              <div className="flex items-center gap-2.5">
                <span className="p-2 bg-slate-900 text-white rounded-xl">
                  <ArrowLeftRight size={18} />
                </span>
                <div>
                  <h3 className="text-base font-black uppercase tracking-tight text-slate-900">
                    Pinjamkan Sparepart ke Toko
                  </h3>
                  <p className="text-[11px] text-slate-500 font-medium">
                    Stok gudang akan otomatis dipotong saat disimpan.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsCreateModalOpen(false)}
                className="p-1.5 rounded-xl hover:bg-slate-100 text-slate-400 hover:text-black transition cursor-pointer"
              >
                <X size={18} />
              </button>
            </div>

            {/* FORM */}
            <form onSubmit={handleCreateLoan} className="space-y-4">
              
              {/* BARIS 1: TANGGAL & NO PJ */}
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-[10px] font-black uppercase tracking-wider text-slate-500 block mb-1">
                    Tanggal
                  </label>
                  <input
                    type="date"
                    value={formDate}
                    onChange={e => setFormDate(e.target.value)}
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-950"
                    required
                  />
                </div>
                <div>
                  <label className="text-[10px] font-black uppercase tracking-wider text-slate-500 block mb-1">
                    No. PJ / No. Surat
                  </label>
                  <input
                    type="text"
                    value={formNoPJ}
                    onChange={e => setFormNoPJ(e.target.value)}
                    placeholder="001/PJ/XI/26"
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs font-bold font-mono text-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-950"
                  />
                </div>
              </div>

              {/* BARIS 2: TOKO TUJUAN & PIC */}
              <div>
                <label className="text-[10px] font-black uppercase tracking-wider text-slate-500 block mb-1">
                  Toko Tujuan (Cabang)
                </label>
                <div className="flex gap-1.5 flex-wrap mb-2">
                  {COMMON_STORES.slice(0, 8).map(st => (
                    <button
                      key={st}
                      type="button"
                      onClick={() => setFormStoreName(st)}
                      className={`px-2.5 py-1 rounded-lg text-[10px] font-bold border transition cursor-pointer ${formStoreName === st ? 'bg-slate-950 text-white border-slate-950' : 'bg-slate-50 hover:bg-slate-100 text-slate-600 border-slate-200'}`}
                    >
                      {st}
                    </button>
                  ))}
                </div>
                <input
                  type="text"
                  value={formStoreName}
                  onChange={e => setFormStoreName(e.target.value)}
                  placeholder="Ketik nama toko (misal: PIM, MOI, Plaza Indonesia)"
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-950"
                  required
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-[10px] font-black uppercase tracking-wider text-slate-500 block mb-1">
                    PIC Toko / Req By
                  </label>
                  <input
                    type="text"
                    value={formReqBy}
                    onChange={e => setFormReqBy(e.target.value)}
                    placeholder="Nama staf (misal: Dhani, Adila)"
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-950"
                  />
                </div>
                <div>
                  <label className="text-[10px] font-black uppercase tracking-wider text-slate-500 block mb-1">
                    Nama Customer
                  </label>
                  <input
                    type="text"
                    value={formCustomerName}
                    onChange={e => setFormCustomerName(e.target.value)}
                    placeholder="Nama pembeli (misal: Ka Bella)"
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-950"
                    required
                  />
                </div>
              </div>

              {/* BARIS 3: PILIH SPAREPART */}
              <div>
                <label className="text-[10px] font-black uppercase tracking-wider text-slate-500 block mb-1">
                  Pilih Sparepart / Aksesoris
                </label>
                <div className="relative mb-1.5">
                  <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                  <input
                    type="text"
                    value={formPartSearch}
                    onChange={e => {
                      setFormPartSearch(e.target.value);
                      if (formSparepartId) setFormSparepartId('');
                    }}
                    placeholder="Ketik nama sparepart atau Part Number..."
                    className="w-full bg-slate-50 border border-slate-200 pl-9 pr-3 py-2 rounded-xl text-xs font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-950"
                  />
                </div>

                {/* Dropdown Hasil Pencarian Part */}
                {!formSparepartId && (
                  <div className="max-h-40 overflow-y-auto border border-slate-200 rounded-xl divide-y divide-slate-100 bg-white shadow-xs custom-scrollbar">
                    {selectableParts.map(p => (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => handleSelectPart(p)}
                        className="w-full text-left px-3 py-2 hover:bg-slate-50 transition flex items-center justify-between text-xs cursor-pointer"
                      >
                        <div className="min-w-0 flex-1">
                          <p className="font-bold text-slate-900 truncate">{p.name}</p>
                          <p className="text-[10px] font-mono text-slate-400">
                            {p.partNumber ? `PN: ${p.partNumber}` : 'Tanpa PN'} · Stok: <b className={p.unlimitedStock ? 'text-blue-600' : (p.stock > 0 ? 'text-green-600' : 'text-red-600')}>{p.unlimitedStock ? 'Unlimited' : (p.stock ?? 0)} pcs</b>
                          </p>
                        </div>
                        <span className="font-mono text-[10px] font-bold text-slate-700 ml-2">
                          Rp {(p.price || 0).toLocaleString('id-ID')}
                        </span>
                      </button>
                    ))}
                  </div>
                )}

                {/* Info Part Terpilih */}
                {selectedPart && (
                  <div className="bg-indigo-50/70 border border-indigo-100 rounded-xl p-2.5 mt-1.5 flex items-center justify-between">
                    <div>
                      <p className="text-xs font-black text-indigo-950">{selectedPart.name}</p>
                      <p className="text-[10px] font-mono text-indigo-700">
                        {selectedPart.partNumber && `PN: ${selectedPart.partNumber} · `}
                        Sisa Stok Gudang: <b>{selectedPart.unlimitedStock ? 'Unlimited' : `${selectedPart.stock} pcs`}</b>
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => { setFormSparepartId(''); setFormPartSearch(''); }}
                      className="text-[10px] font-bold text-indigo-600 hover:text-black underline cursor-pointer"
                    >
                      Ganti
                    </button>
                  </div>
                )}
              </div>

              {/* BARIS 4: QTY & HARGA */}
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-[10px] font-black uppercase tracking-wider text-slate-500 block mb-1">
                    Jumlah (Qty)
                  </label>
                  <input
                    type="number"
                    min="1"
                    value={formQty}
                    onChange={e => setFormQty(Math.max(1, Number(e.target.value) || 1))}
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs font-bold text-center text-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-950"
                    required
                  />
                </div>
                <div>
                  <label className="text-[10px] font-black uppercase tracking-wider text-slate-500 block mb-1">
                    Harga Jual (Rp)
                  </label>
                  <input
                    type="number"
                    min="0"
                    value={formPrice}
                    onChange={e => setFormPrice(Number(e.target.value) || 0)}
                    placeholder="1000000"
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs font-bold font-mono text-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-950"
                  />
                </div>
              </div>

              {/* BARIS 5: KETERANGAN / SERIAL NUMBER */}
              <div>
                <label className="text-[10px] font-black uppercase tracking-wider text-slate-500 block mb-1">
                  Keterangan (Serial Number / PPI)
                </label>
                <input
                  type="text"
                  value={formNote}
                  onChange={e => setFormNote(e.target.value)}
                  placeholder="Contoh: PPI - sn. 081367Z51130476AE"
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs font-bold font-mono text-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-950"
                />
              </div>

              {/* ACTION BUTTONS */}
              <div className="flex gap-2 pt-3 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setIsCreateModalOpen(false)}
                  className="flex-1 py-2.5 rounded-xl text-xs font-bold text-slate-600 hover:bg-slate-100 transition cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="flex-1 py-2.5 rounded-xl text-xs font-bold uppercase tracking-wider bg-slate-950 hover:bg-slate-800 text-white transition disabled:opacity-50 cursor-pointer shadow-xs"
                >
                  {isSubmitting ? 'Menyimpan...' : 'Simpan Pinjaman'}
                </button>
              </div>

            </form>

          </div>
        </div>
      )}

    </div>
  );
}
