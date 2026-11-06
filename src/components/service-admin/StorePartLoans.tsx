'use client';

import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  ArrowLeftRight, Plus, Search, X, Download, CheckCircle2, RotateCcw,
  FileText, Store, Clock, User, Phone, Tag, Calendar, DollarSign,
  Package, Edit3, Trash2, Filter, Upload
} from 'lucide-react';
import { db, auth } from '@/lib/firebase';
import { collection, onSnapshot, query, orderBy } from 'firebase/firestore';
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

const COMMON_STORES = ['PIM', 'MOI', 'Plaza Indonesia', 'Senayan City', 'Grand Indonesia', 'Pakuwon Mall'];

export default function StorePartLoans() {
  const [loans, setLoans] = useState<StorePartLoan[]>([]);
  const [spareparts, setSpareparts] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [isImporting, setIsImporting] = useState(false);

  // Filter & Search State
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'BORROWED' | 'INVOICED' | 'RETURNED'>('ALL');
  const [storeFilter, setStoreFilter] = useState('ALL');
  const [searchTerm, setSearchTerm] = useState('');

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

  // Filtered Loans
  const filteredLoans = useMemo(() => {
    const q = searchTerm.toLowerCase().trim();
    const digitsOnly = q.replace(/\D/g, '');

    return loans.filter(item => {
      // Filter Status
      if (statusFilter !== 'ALL' && item.status !== statusFilter) return false;

      // Filter Toko
      if (storeFilter !== 'ALL' && item.storeName.toLowerCase() !== storeFilter.toLowerCase()) return false;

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
  }, [loans, statusFilter, storeFilter, searchTerm]);

  // Statistics
  const borrowedCount = useMemo(() => loans.filter(l => l.status === 'BORROWED').length, [loans]);
  const invoicedCount = useMemo(() => loans.filter(l => l.status === 'INVOICED').length, [loans]);
  const returnedCount = useMemo(() => loans.filter(l => l.status === 'RETURNED').length, [loans]);
  const borrowedValue = useMemo(() => {
    return loans.filter(l => l.status === 'BORROWED').reduce((acc, curr) => acc + ((curr.price || 0) * (curr.qty || 1)), 0);
  }, [loans]);

  // Unique Store List
  const availableStores = useMemo(() => {
    const set = new Set<string>(COMMON_STORES);
    loans.forEach(l => { if (l.storeName) set.add(l.storeName); });
    return Array.from(set);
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
      title: 'Tandai Selesai (Input Invoice)',
      text: `Customer ${loan.customerName} sudah oke & bayar. Masukkan No. Invoice dari Xero/POS:`,
      input: 'text',
      inputPlaceholder: 'Contoh: INV-2026-11-0089',
      showCancelButton: true,
      confirmButtonText: 'Simpan Invoice',
      cancelButtonText: 'Batal',
      inputValidator: (val) => {
        if (!val || !val.trim()) return 'Nomor invoice wajib diisi!';
      },
    });

    if (!res.isConfirmed || !res.value) return;

    const toastId = toast.loading('Menyimpan nomor invoice...');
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
      if (!apiRes.ok) throw new Error(data.error || 'Gagal update invoice');
      toast.success(`Berhasil! Pinjaman ${loan.noPJ} ditandai Terjual (Invoice: ${res.value}).`, { id: toastId });
    } catch (err: any) {
      toast.error(err.message, { id: toastId });
    }
  };

  // Action: Return (Barang Kembali ke Gudang)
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
      text: `Hapus catatan peminjaman ${loan.noPJ}? Jika status masih dipinjam, stok gudang akan otomatis dikembalikan.`,
      icon: 'warning',
      showCancelButton: true,
      confirmButtonText: 'Ya, Batalkan',
      cancelButtonText: 'Kembali',
      confirmButtonColor: '#d33',
    });

    if (!res.isConfirmed) return;

    const toastId = toast.loading('Membatalkan peminjaman...');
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

  const handleImportExcelFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setIsImporting(true);
    const toastId = toast.loading('Membaca & memproses file Excel...');

    try {
      const buffer = await file.arrayBuffer();
      const wb = XLSX.read(buffer, { type: 'array' });

      // Buat peta partNumber ke sparepart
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

      // Kirim ke API dalam batch maksimal 200 per request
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
    <div className="h-full overflow-y-auto custom-scrollbar p-4 sm:p-8 bg-gray-50/50">
      <div className="max-w-7xl mx-auto space-y-6">
        
        {/* HEADER SECTION */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2">
              <span className="p-2 bg-indigo-50 text-indigo-700 rounded-xl">
                <ArrowLeftRight size={22} />
              </span>
              <div>
                <h2 className="text-xl font-black uppercase tracking-tight text-black">
                  Pinjaman Sparepart Toko
                </h2>
                <p className="text-xs text-gray-500 mt-0.5">
                  Kelola pengiriman & peminjaman sparepart ke toko (titipan) hingga terbit invoice atau retur kembali ke gudang.
                </p>
              </div>
            </div>
          </div>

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
              className="px-3.5 py-2.5 bg-white border border-gray-200 hover:border-black rounded-xl text-xs font-bold text-gray-700 hover:text-black flex items-center gap-1.5 transition shadow-xs disabled:opacity-50 cursor-pointer"
            >
              <Upload size={14} className="text-blue-600" /> {isImporting ? 'Mengimpor...' : 'Import Excel'}
            </button>

            <button
              type="button"
              onClick={handleExportExcel}
              className="px-3.5 py-2.5 bg-white border border-gray-200 hover:border-black rounded-xl text-xs font-bold text-gray-700 hover:text-black flex items-center gap-1.5 transition shadow-xs cursor-pointer"
            >
              <Download size={14} className="text-emerald-600" /> Export Excel
            </button>

            <button
              type="button"
              onClick={handleOpenCreate}
              className="px-4 py-2.5 bg-black hover:bg-gray-800 text-white rounded-xl text-xs font-bold uppercase tracking-wider flex items-center gap-1.5 transition shadow-sm cursor-pointer"
            >
              <Plus size={15} /> Pinjamkan ke Toko
            </button>
          </div>
        </div>

        {/* STATS OVERVIEW CARDS */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 sm:gap-4">
          <div className="bg-white border border-amber-200/80 rounded-2xl p-4 shadow-xs">
            <p className="text-[10px] font-black text-amber-700 uppercase tracking-wider">Sedang di Toko</p>
            <p className="text-2xl font-black text-amber-900 mt-1">{borrowedCount} <span className="text-xs font-bold text-amber-700">part</span></p>
            <p className="text-[11px] font-medium text-gray-400 mt-1">Nilai: Rp {borrowedValue.toLocaleString('id-ID')}</p>
          </div>

          <div className="bg-white border border-emerald-200/80 rounded-2xl p-4 shadow-xs">
            <p className="text-[10px] font-black text-emerald-700 uppercase tracking-wider">Laku (Invoiced)</p>
            <p className="text-2xl font-black text-emerald-900 mt-1">{invoicedCount} <span className="text-xs font-bold text-emerald-700">transaksi</span></p>
            <p className="text-[11px] font-medium text-gray-400 mt-1">Terbit invoice Xero/POS</p>
          </div>

          <div className="bg-white border border-blue-200/80 rounded-2xl p-4 shadow-xs">
            <p className="text-[10px] font-black text-blue-700 uppercase tracking-wider">Diretur ke Gudang</p>
            <p className="text-2xl font-black text-blue-900 mt-1">{returnedCount} <span className="text-xs font-bold text-blue-700">part</span></p>
            <p className="text-[11px] font-medium text-gray-400 mt-1">Fisik balik & stok nambah</p>
          </div>

          <div className="bg-white border border-gray-200 rounded-2xl p-4 shadow-xs">
            <p className="text-[10px] font-black text-gray-500 uppercase tracking-wider">Total Catatan</p>
            <p className="text-2xl font-black text-gray-900 mt-1">{loans.length} <span className="text-xs font-bold text-gray-400">data</span></p>
            <p className="text-[11px] font-medium text-gray-400 mt-1">Seluruh riwayat toko</p>
          </div>
        </div>

        {/* FILTER & SEARCH TOOLBAR */}
        <div className="bg-white border border-gray-200/80 rounded-2xl p-3 sm:p-4 shadow-xs space-y-3">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
            
            {/* TAB STATUS FILTER */}
            <div className="flex items-center gap-1.5 overflow-x-auto pb-1 md:pb-0 custom-scrollbar">
              <button
                type="button"
                onClick={() => setStatusFilter('ALL')}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold transition whitespace-nowrap ${statusFilter === 'ALL' ? 'bg-black text-white shadow-xs' : 'bg-gray-100 hover:bg-gray-200 text-gray-600'}`}
              >
                Semua ({loans.length})
              </button>
              <button
                type="button"
                onClick={() => setStatusFilter('BORROWED')}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold transition whitespace-nowrap flex items-center gap-1.5 ${statusFilter === 'BORROWED' ? 'bg-amber-600 text-white shadow-xs' : 'bg-amber-50 hover:bg-amber-100 text-amber-800'}`}
              >
                <span className="w-2 h-2 rounded-full bg-amber-400 animate-pulse" />
                Dipinjam di Toko ({borrowedCount})
              </button>
              <button
                type="button"
                onClick={() => setStatusFilter('INVOICED')}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold transition whitespace-nowrap flex items-center gap-1.5 ${statusFilter === 'INVOICED' ? 'bg-emerald-600 text-white shadow-xs' : 'bg-emerald-50 hover:bg-emerald-100 text-emerald-800'}`}
              >
                <CheckCircle2 size={13} />
                Laku / Invoice ({invoicedCount})
              </button>
              <button
                type="button"
                onClick={() => setStatusFilter('RETURNED')}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold transition whitespace-nowrap flex items-center gap-1.5 ${statusFilter === 'RETURNED' ? 'bg-blue-600 text-white shadow-xs' : 'bg-blue-50 hover:bg-blue-100 text-blue-800'}`}
              >
                <RotateCcw size={13} />
                Retur ke Gudang ({returnedCount})
              </button>
            </div>

            {/* TOKO DROPDOWN & SEARCH INPUT */}
            <div className="flex items-center gap-2">
              <div className="relative min-w-[130px]">
                <Store size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
                <select
                  value={storeFilter}
                  onChange={e => setStoreFilter(e.target.value)}
                  className="w-full bg-gray-50 border border-gray-200 pl-8 pr-7 py-2 rounded-xl text-xs font-bold text-gray-700 focus:outline-none focus:ring-2 focus:ring-black cursor-pointer appearance-none"
                >
                  <option value="ALL">Semua Toko</option>
                  {availableStores.map(s => (
                    <option key={s} value={s}>{s}</option>
                  ))}
                </select>
              </div>

              <div className="relative flex-1 md:w-72">
                <Search size={14} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-gray-400" />
                <input
                  type="text"
                  placeholder="Cari No. PJ, Toko, Customer, Part Number, Invoice, SN..."
                  value={searchTerm}
                  onChange={e => setSearchTerm(e.target.value)}
                  className="w-full bg-gray-50 border border-gray-200 pl-9 pr-8 py-2 rounded-xl text-xs font-bold text-black focus:outline-none focus:ring-2 focus:ring-black placeholder:text-gray-400"
                />
                {searchTerm && (
                  <button onClick={() => setSearchTerm('')} className="absolute right-2.5 top-1/2 -translate-y-1/2 text-gray-400 hover:text-black">
                    <X size={13} />
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>

        {/* DATA TABLE */}
        <div className="bg-white border border-gray-200/80 rounded-2xl shadow-xs overflow-hidden">
          {loading ? (
            <div className="py-20 text-center">
              <div className="w-8 h-8 border-4 border-gray-200 border-t-black rounded-full animate-spin mx-auto mb-2" />
              <p className="text-xs font-bold text-gray-400">Memuat data pinjaman toko...</p>
            </div>
          ) : filteredLoans.length === 0 ? (
            <div className="py-16 text-center">
              <p className="text-sm font-bold text-gray-400">Tidak ada data pinjaman toko yang cocok.</p>
              <p className="text-xs text-gray-400 mt-1">Coba sesuaikan filter atau tambahkan pinjaman baru.</p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-gray-50 border-b border-gray-100 text-[10px] font-black uppercase tracking-wider text-gray-400 select-none">
                  <tr>
                    <th className="py-3 px-3.5">Tgl & No. PJ</th>
                    <th className="py-3 px-3.5">Toko & PIC</th>
                    <th className="py-3 px-3.5">Customer</th>
                    <th className="py-3 px-3.5">Part & Keterangan</th>
                    <th className="py-3 px-3.5 text-right">Harga</th>
                    <th className="py-3 px-3.5 text-center">Status / Ref Akhir</th>
                    <th className="py-3 px-3.5 text-right">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {filteredLoans.map((l) => {
                    const isBorrowed = l.status === 'BORROWED';
                    const isInvoiced = l.status === 'INVOICED';
                    const isReturned = l.status === 'RETURNED';

                    return (
                      <tr key={l.id} className="hover:bg-gray-50/80 transition-colors">
                        {/* TGL & NO PJ */}
                        <td className="py-3 px-3.5 whitespace-nowrap">
                          <span className="font-mono font-black text-black bg-gray-100 border border-gray-200 px-2 py-0.5 rounded text-[11px] block w-fit">
                            {l.noPJ}
                          </span>
                          <span className="text-[10px] text-gray-400 mt-0.5 block flex items-center gap-1">
                            <Calendar size={10} /> {l.date}
                          </span>
                        </td>

                        {/* TOKO & PIC */}
                        <td className="py-3 px-3.5 whitespace-nowrap">
                          <span className="font-bold text-black flex items-center gap-1">
                            <Store size={12} className="text-indigo-600" /> {l.storeName}
                          </span>
                          <span className="text-[10px] text-gray-500 block mt-0.5">
                            Req by: <b className="text-gray-700">{l.reqBy || '-'}</b>
                          </span>
                        </td>

                        {/* CUSTOMER */}
                        <td className="py-3 px-3.5 whitespace-nowrap">
                          <span className="font-bold text-gray-900 block flex items-center gap-1">
                            <User size={12} className="text-gray-400" /> {l.customerName}
                          </span>
                          {l.customerPhone && (
                            <span className="font-mono text-[10px] text-gray-500 flex items-center gap-1 mt-0.5">
                              <Phone size={10} /> {l.customerPhone}
                            </span>
                          )}
                        </td>

                        {/* PART & KETERANGAN */}
                        <td className="py-3 px-3.5 min-w-[200px]">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="font-bold text-black">{l.sparepartName}</span>
                            {l.qty > 1 && (
                              <span className="bg-black text-white text-[9px] font-black px-1.5 py-0.2 rounded">
                                x{l.qty}
                              </span>
                            )}
                          </div>
                          {l.partNumber && (
                            <span className="font-mono text-[10px] font-bold text-indigo-700 bg-indigo-50 border border-indigo-200 px-1.5 py-0.2 rounded inline-block mt-0.5">
                              PN: {l.partNumber}
                            </span>
                          )}
                          {l.note && (
                            <p className="text-[10px] font-mono text-gray-600 bg-gray-50 px-1.5 py-0.5 rounded border border-gray-100 mt-1 max-w-xs truncate" title={l.note}>
                              {l.note}
                            </p>
                          )}
                        </td>

                        {/* HARGA */}
                        <td className="py-3 px-3.5 text-right whitespace-nowrap font-mono font-bold text-gray-800">
                          {l.price ? `Rp ${l.price.toLocaleString('id-ID')}` : '—'}
                        </td>

                        {/* STATUS / REF AKHIR */}
                        <td className="py-3 px-3.5 text-center whitespace-nowrap">
                          {isBorrowed && (
                            <span className="inline-flex items-center gap-1 bg-amber-50 text-amber-800 border border-amber-200 px-2.5 py-1 rounded-lg font-black text-[10px] uppercase tracking-wider">
                              <span className="w-1.5 h-1.5 rounded-full bg-amber-500 animate-pulse" />
                              Dipinjam
                            </span>
                          )}

                          {isInvoiced && (
                            <div className="inline-block text-left">
                              <span className="inline-flex items-center gap-1 bg-emerald-50 text-emerald-800 border border-emerald-200 px-2 py-0.5 rounded text-[10px] font-black uppercase tracking-wider">
                                <CheckCircle2 size={11} /> Laku
                              </span>
                              {l.invoiceNumber && (
                                <span className="block font-mono text-[10px] font-black text-emerald-700 mt-0.5">
                                  {l.invoiceNumber}
                                </span>
                              )}
                            </div>
                          )}

                          {isReturned && (
                            <div className="inline-block text-left">
                              <span className="inline-flex items-center gap-1 bg-blue-50 text-blue-800 border border-blue-200 px-2 py-0.5 rounded text-[10px] font-black uppercase tracking-wider">
                                <RotateCcw size={11} /> Retur Gudang
                              </span>
                              {l.returnCode && (
                                <span className="block font-mono text-[10px] font-black text-blue-700 mt-0.5">
                                  {l.returnCode}
                                </span>
                              )}
                            </div>
                          )}
                        </td>

                        {/* AKSI */}
                        <td className="py-3 px-3.5 text-right whitespace-nowrap">
                          <div className="flex items-center justify-end gap-1">
                            {isBorrowed && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => handleInvoice(l)}
                                  className="px-2.5 py-1 bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-[10px] rounded-lg transition shadow-2xs flex items-center gap-1"
                                  title="Customer beli: Masukkan No. Invoice Xero"
                                >
                                  <CheckCircle2 size={11} /> Invoice
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleReturn(l)}
                                  className="px-2.5 py-1 bg-white hover:bg-blue-50 text-blue-700 border border-blue-200 font-bold text-[10px] rounded-lg transition flex items-center gap-1"
                                  title="Customer batal: Barang fisik kembali ke gudang & stok bertambah"
                                >
                                  <RotateCcw size={11} /> Retur
                                </button>
                              </>
                            )}

                            <button
                              type="button"
                              onClick={() => handleEditNote(l)}
                              className="p-1.5 hover:bg-gray-100 text-gray-500 hover:text-black rounded-lg transition"
                              title="Edit Catatan / Serial Number"
                            >
                              <Edit3 size={13} />
                            </button>

                            {isBorrowed && (
                              <button
                                type="button"
                                onClick={() => handleDelete(l)}
                                className="p-1.5 hover:bg-rose-50 text-gray-400 hover:text-rose-600 rounded-lg transition"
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
        </div>

      </div>

      {/* MODAL: PINJAMKAN SPAREPART KE TOKO */}
      {isCreateModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl max-w-lg w-full p-6 shadow-2xl border border-gray-100 animate-in fade-in zoom-in-95 duration-150 max-h-[90vh] overflow-y-auto custom-scrollbar">
            
            {/* MODAL HEADER */}
            <div className="flex items-start justify-between pb-3 border-b border-gray-100 mb-4">
              <div className="flex items-center gap-2.5">
                <span className="p-2 bg-black text-white rounded-xl">
                  <ArrowLeftRight size={18} />
                </span>
                <div>
                  <h3 className="text-base font-black uppercase tracking-tight text-black">
                    Pinjamkan Sparepart ke Toko
                  </h3>
                  <p className="text-[11px] text-gray-500 font-medium">
                    Stok gudang akan otomatis dipotong saat disimpan.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsCreateModalOpen(false)}
                className="p-1.5 rounded-xl hover:bg-gray-100 text-gray-400 hover:text-black transition"
              >
                <X size={18} />
              </button>
            </div>

            {/* FORM */}
            <form onSubmit={handleCreateLoan} className="space-y-4">
              
              {/* BARIS 1: TANGGAL & NO PJ */}
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-[10px] font-black uppercase tracking-wider text-gray-500 block mb-1">
                    Tanggal
                  </label>
                  <input
                    type="date"
                    value={formDate}
                    onChange={e => setFormDate(e.target.value)}
                    className="w-full bg-gray-50 border border-gray-200 rounded-xl px-3 py-2 text-xs font-bold text-black focus:outline-none focus:ring-2 focus:ring-black"
                    required
                  />
                </div>
                <div>
                  <label className="text-[10px] font-black uppercase tracking-wider text-gray-500 block mb-1">
                    No. PJ / No. Surat
                  </label>
                  <input
                    type="text"
                    value={formNoPJ}
                    onChange={e => setFormNoPJ(e.target.value)}
                    placeholder="001/PJ/XI/26"
                    className="w-full bg-gray-50 border border-gray-200 rounded-xl px-3 py-2 text-xs font-bold font-mono text-black focus:outline-none focus:ring-2 focus:ring-black"
                  />
                </div>
              </div>

              {/* BARIS 2: TOKO TUJUAN & PIC */}
              <div>
                <label className="text-[10px] font-black uppercase tracking-wider text-gray-500 block mb-1">
                  Toko Tujuan (Cabang)
                </label>
                <div className="flex gap-1.5 flex-wrap mb-2">
                  {COMMON_STORES.map(st => (
                    <button
                      key={st}
                      type="button"
                      onClick={() => setFormStoreName(st)}
                      className={`px-2.5 py-1 rounded-lg text-[10px] font-bold border transition ${formStoreName === st ? 'bg-black text-white border-black' : 'bg-gray-50 hover:bg-gray-100 text-gray-600 border-gray-200'}`}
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
                  className="w-full bg-gray-50 border border-gray-200 rounded-xl px-3 py-2 text-xs font-bold text-black focus:outline-none focus:ring-2 focus:ring-black"
                  required
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-[10px] font-black uppercase tracking-wider text-gray-500 block mb-1">
                    PIC Toko / Req By
                  </label>
                  <input
                    type="text"
                    value={formReqBy}
                    onChange={e => setFormReqBy(e.target.value)}
                    placeholder="Nama staf (misal: Dhani, Adila)"
                    className="w-full bg-gray-50 border border-gray-200 rounded-xl px-3 py-2 text-xs font-bold text-black focus:outline-none focus:ring-2 focus:ring-black"
                  />
                </div>
                <div>
                  <label className="text-[10px] font-black uppercase tracking-wider text-gray-500 block mb-1">
                    Nama Customer
                  </label>
                  <input
                    type="text"
                    value={formCustomerName}
                    onChange={e => setFormCustomerName(e.target.value)}
                    placeholder="Nama pembeli (misal: Ka Bella)"
                    className="w-full bg-gray-50 border border-gray-200 rounded-xl px-3 py-2 text-xs font-bold text-black focus:outline-none focus:ring-2 focus:ring-black"
                    required
                  />
                </div>
              </div>

              {/* BARIS 3: PILIH SPAREPART */}
              <div>
                <label className="text-[10px] font-black uppercase tracking-wider text-gray-500 block mb-1">
                  Pilih Sparepart / Aksesoris
                </label>
                <div className="relative mb-1.5">
                  <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
                  <input
                    type="text"
                    value={formPartSearch}
                    onChange={e => {
                      setFormPartSearch(e.target.value);
                      if (formSparepartId) setFormSparepartId('');
                    }}
                    placeholder="Ketik nama sparepart atau Part Number..."
                    className="w-full bg-gray-50 border border-gray-200 pl-9 pr-3 py-2 rounded-xl text-xs font-bold text-black focus:outline-none focus:ring-2 focus:ring-black"
                  />
                </div>

                {/* Dropdown Hasil Pencarian Part */}
                {!formSparepartId && (
                  <div className="max-h-40 overflow-y-auto border border-gray-200 rounded-xl divide-y divide-gray-100 bg-white shadow-xs custom-scrollbar">
                    {selectableParts.map(p => (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => handleSelectPart(p)}
                        className="w-full text-left px-3 py-2 hover:bg-gray-50 transition flex items-center justify-between text-xs"
                      >
                        <div className="min-w-0 flex-1">
                          <p className="font-bold text-black truncate">{p.name}</p>
                          <p className="text-[10px] font-mono text-gray-400">
                            {p.partNumber ? `PN: ${p.partNumber}` : 'Tanpa PN'} · Stok: <b className={p.unlimitedStock ? 'text-blue-600' : (p.stock > 0 ? 'text-green-600' : 'text-red-600')}>{p.unlimitedStock ? 'Unlimited' : (p.stock ?? 0)} pcs</b>
                          </p>
                        </div>
                        <span className="font-mono text-[10px] font-bold text-gray-700 ml-2">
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
                      className="text-[10px] font-bold text-indigo-600 hover:text-black underline"
                    >
                      Ganti
                    </button>
                  </div>
                )}
              </div>

              {/* BARIS 4: QTY & HARGA */}
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-[10px] font-black uppercase tracking-wider text-gray-500 block mb-1">
                    Jumlah (Qty)
                  </label>
                  <input
                    type="number"
                    min="1"
                    value={formQty}
                    onChange={e => setFormQty(Math.max(1, Number(e.target.value) || 1))}
                    className="w-full bg-gray-50 border border-gray-200 rounded-xl px-3 py-2 text-xs font-bold text-center text-black focus:outline-none focus:ring-2 focus:ring-black"
                    required
                  />
                </div>
                <div>
                  <label className="text-[10px] font-black uppercase tracking-wider text-gray-500 block mb-1">
                    Harga Jual (Rp)
                  </label>
                  <input
                    type="number"
                    min="0"
                    value={formPrice}
                    onChange={e => setFormPrice(Number(e.target.value) || 0)}
                    placeholder="1000000"
                    className="w-full bg-gray-50 border border-gray-200 rounded-xl px-3 py-2 text-xs font-bold font-mono text-black focus:outline-none focus:ring-2 focus:ring-black"
                  />
                </div>
              </div>

              {/* BARIS 5: KETERANGAN / SERIAL NUMBER */}
              <div>
                <label className="text-[10px] font-black uppercase tracking-wider text-gray-500 block mb-1">
                  Keterangan (Serial Number / PPI)
                </label>
                <input
                  type="text"
                  value={formNote}
                  onChange={e => setFormNote(e.target.value)}
                  placeholder="Contoh: PPI - sn. 081367Z51130476AE"
                  className="w-full bg-gray-50 border border-gray-200 rounded-xl px-3 py-2 text-xs font-bold font-mono text-black focus:outline-none focus:ring-2 focus:ring-black"
                />
              </div>

              {/* ACTION BUTTONS */}
              <div className="flex gap-2 pt-3 border-t border-gray-100">
                <button
                  type="button"
                  onClick={() => setIsCreateModalOpen(false)}
                  className="flex-1 py-2.5 rounded-xl text-xs font-bold text-gray-600 hover:bg-gray-100 transition"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="flex-1 py-2.5 rounded-xl text-xs font-bold uppercase tracking-wider bg-black hover:bg-gray-800 text-white transition disabled:opacity-50 cursor-pointer"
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

