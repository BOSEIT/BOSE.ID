"use client";

import { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import { PageHeader } from './ui';
import { db, auth } from "@/lib/firebase";
import { collection, doc, setDoc, deleteDoc, onSnapshot, serverTimestamp, addDoc, updateDoc, query, orderBy, writeBatch } from 'firebase/firestore';
import { listenWarm, spareparts as sparepartsRef } from '@/lib/firestoreSaver';
import { onAuthStateChanged } from 'firebase/auth';
import * as XLSX from 'xlsx';
import { Settings, PenTool, Type, Save, Trash2, Plus, MessageSquare, Clock, AlertCircle, Tags, Box, Upload, Edit2, Check as CheckIcon, X as XIcon, History, BarChart2, Package, ChevronUp, ChevronDown, Landmark, Infinity as InfinityIcon, Bookmark, Search, FileSpreadsheet, Eye, PackageCheck, X, Users, User, FileText } from 'lucide-react';
import { MARK_COLORS } from '@/lib/ticketMarks';
import { authHeaders } from '@/lib/ticketAccess';
import {
  formatDateShortID,
  isActivePOStatus,
  normalizePOStatus,
  parsePartNumberTokens,
  resolveCategoryFromContext,
  type SparepartMasterItem,
  type SparepartPORecord,
} from '@/lib/sparepartPo';
import SparepartPOPanel from './SparepartPOPanel';
import SparepartDetailModal from './SparepartDetailModal';
import TablePagination from './TablePagination';
import toast from 'react-hot-toast';
import Swal from 'sweetalert2';

interface AdminSettingsProps {
  canAccessSpareparts?: boolean;
  defaultTab?: string;
  initialSparepartTab?: 'overview' | 'list' | 'history' | 'po' | 'coa';
  prefillPOSparepart?: SparepartMasterItem | null;
  onClearPrefillPO?: () => void;
  standaloneWarehouseMode?: boolean;
  onNavigate?: (tab: string) => void;
}

export default function AdminSettings({
  canAccessSpareparts = true,
  defaultTab = 'general',
  initialSparepartTab = 'list',
  prefillPOSparepart = null,
  onClearPrefillPO,
  standaloneWarehouseMode = false,
  onNavigate,
}: AdminSettingsProps) {
  const [activeTab, setActiveTab] = useState(prefillPOSparepart ? 'spareparts' : defaultTab);
  const [sparepartTab, setSparepartTab] = useState<'overview' | 'list' | 'history' | 'po' | 'coa'>(
    prefillPOSparepart ? 'po' : initialSparepartTab
  );
  const [showAddForm, setShowAddForm] = useState(false);
  const [showImportBox, setShowImportBox] = useState(false);

  // Master Data States
  const [brands, setBrands] = useState<any[]>([]);
  const [spareparts, setSpareparts] = useState<any[]>([]);
  const [quickCommands, setQuickCommands] = useState<any[]>([]);
  const [ticketMarks, setTicketMarks] = useState<any[]>([]);
  const [serviceProducts, setServiceProducts] = useState<any[]>([]);
  const [usageLog, setUsageLog] = useState<any[]>([]);
  const [coaList, setCoaList] = useState<any[]>([]);

  // Input States
  // unlimited: true = stok dianggap selalu tersedia, nggak kepotong tiap dipakai servis.
  // Begitu di-uncheck & diisi angka, stok baru mulai dipotong tiap proses perbaikan.
  const [newSparepart, setNewSparepart] = useState({ name: '', partNumber: '', productId: '', brand: '', category: '', stock: '0', unlimited: true, defaultCoaId: '', costPrice: '', price: '', hsCode: '' });
  const [newCommand, setNewCommand] = useState({ shortcut: '/', text: '' });
  const [newMark, setNewMark] = useState({ name: '', color: 'blue' });
  const [newBrand, setNewBrand] = useState('');
  const [newProduct, setNewProduct] = useState({ name: '', sku: '', brand: '', warrantyMonths: 12, category: '' });
  const [editingProduct, setEditingProduct] = useState<{
    id: string;
    name: string;
    sku: string;
    brand: string;
    warrantyMonths: number;
    category: string;
  } | null>(null);
  const [isSavingProductEdit, setIsSavingProductEdit] = useState(false);
  const [productSearch, setProductSearch] = useState('');
  const [productBrandFilter, setProductBrandFilter] = useState('All');
  const [showBomProducts, setShowBomProducts] = useState(false);
  const [newCoa, setNewCoa] = useState({ code: '', name: '' });

  // Inline edit state for spareparts
  const [editingSparepart, setEditingSparepart] = useState<string | null>(null);
  const [editValues, setEditValues] = useState({ name: '', partNumber: '', productId: '', category: '', stock: '', unlimited: true, defaultCoaId: '', costPrice: '', price: '', hsCode: '' });

  // Search, filter & pagination buat Daftar Sparepart, Overview, dan Riwayat Pemakaian
  const [sparepartSearch, setSparepartSearch] = useState('');
  const [sparepartBrandFilter, setSparepartBrandFilter] = useState('All');
  const [sparepartCategoryFilter, setSparepartCategoryFilter] = useState('All');
  const [sparepartStockFilter, setSparepartStockFilter] = useState<'ALL' | 'LOW' | 'EMPTY' | 'ON_ORDER'>('ALL');
  const [sparepartPage, setSparepartPage] = useState(1);
  const [sparepartPageSize, setSparepartPageSize] = useState(20);

  const [overviewPage, setOverviewPage] = useState(1);
  const OVERVIEW_PAGE_SIZE = 20;

  // Search, filter & pagination buat Riwayat Pemakaian
  const [usageLogSearch, setUsageLogSearch] = useState('');
  const [usageSourceFilter, setUsageSourceFilter] = useState('ALL');
  const [usageLogPage, setUsageLogPage] = useState(1);
  const [usageLogPageSize, setUsageLogPageSize] = useState(25);

  // Modal Riwayat Customer per Sparepart (Customer A, B, C, D...)
  const [partCustomerModal, setPartCustomerModal] = useState<{ id: string; name: string; partNumber?: string; brand?: string } | null>(null);
  const [partCustomerSearch, setPartCustomerSearch] = useState('');

  // Modal Detail & Riwayat PO per Sparepart (klik item di Daftar Sparepart)
  const [detailPartModal, setDetailPartModal] = useState<SparepartMasterItem | null>(null);

  // PO state
  const [sparepartPOs, setSparepartPOs] = useState<SparepartPORecord[]>([]);
  const [poPrefill, setPoPrefill] = useState<SparepartMasterItem | null>(prefillPOSparepart);
  const [poInitialSearch, setPoInitialSearch] = useState('');
  const [poPanelKey, setPoPanelKey] = useState(0);

  const [autoReplyMsg, setAutoReplyMsg] = useState('');
  // Sebelumnya field ini kesimpen di Firestore tapi nggak pernah beneran dibaca/dipicu
  // di mana pun — jadi murni teks nganggur. Sekarang dikontrol lewat toggle manual ini
  // (staff nyalain sendiri pas lagi libur/tutup), dibaca live di halaman chat customer.
  const [autoReplyEnabled, setAutoReplyEnabled] = useState(false);
  const [isSavingSetting, setIsSavingSetting] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const sparepartImportRef = useRef<HTMLInputElement>(null);
  const stockXlsxImportRef = useRef<HTMLInputElement>(null);
  const [isImportingStock, setIsImportingStock] = useState(false);
  const [viewSparepartsFor, setViewSparepartsFor] = useState<{ id: string; name: string } | null>(null);

  const fetchPOsFallback = useCallback(async () => {
    try {
      const res = await fetch('/api/sparepart/po', { headers: await authHeaders() });
      if (!res.ok) return;
      const data = await res.json();
      if (Array.isArray(data.items)) setSparepartPOs(data.items);
    } catch {
      // ignore fallback network errors
    }
  }, []);

  useEffect(() => {
    let unsubBrands: any, unsubParts: any, unsubCmds: any, unsubSettings: any, unsubProducts: any, unsubLog: any, unsubCoa: any, unsubMarks: any, unsubPO: any;
    const noop = () => {};

    const unsubscribeAuth = onAuthStateChanged(auth, (user) => {
      if (user) {
        unsubBrands = onSnapshot(collection(db, 'brands'), snap => setBrands(snap.docs.map(d => ({ id: d.id, ...d.data() }))), noop);
        unsubParts = listenWarm('spareparts', sparepartsRef(), snap => setSpareparts(snap.docs.map(d => ({ id: d.id, ...d.data() }))), noop);
        unsubCmds = onSnapshot(collection(db, 'quick_commands'), snap => setQuickCommands(snap.docs.map(d => ({ id: d.id, ...d.data() }))), noop);
        unsubMarks = onSnapshot(collection(db, 'ticket_marks'), snap => setTicketMarks(snap.docs.map(d => ({ id: d.id, ...d.data() }))), noop);
        unsubProducts = onSnapshot(collection(db, 'service_products'), snap => setServiceProducts(snap.docs.map(d => ({ id: d.id, ...d.data() }))), noop);
        unsubLog = onSnapshot(query(collection(db, 'sparepart_usage_log'), orderBy('usedAt', 'desc')), snap =>
          setUsageLog(snap.docs.map(d => ({ id: d.id, ...d.data() }))), noop
        );
        unsubPO = onSnapshot(
          query(collection(db, 'sparepart_po'), orderBy('createdAt', 'desc')),
          snap => setSparepartPOs(snap.docs.map(d => ({ id: d.id, ...(d.data() as Omit<SparepartPORecord, 'id'>) }))),
          () => { fetchPOsFallback(); }
        );
        unsubCoa = onSnapshot(collection(db, 'chart_of_accounts'), snap => setCoaList(snap.docs.map(d => ({ id: d.id, ...d.data() }))), noop);
        unsubSettings = onSnapshot(doc(db, 'settings', 'general'), snap => {
          if (snap.exists()) {
            setAutoReplyMsg(snap.data().holidayAutoReply || '');
            setAutoReplyEnabled(!!snap.data().autoReplyEnabled);
          }
        }, noop);
      }
    });

    return () => {
      if (unsubBrands) unsubBrands();
      if (unsubParts) unsubParts();
      if (unsubCmds) unsubCmds();
      if (unsubProducts) unsubProducts();
      if (unsubLog) unsubLog();
      if (unsubPO) unsubPO();
      if (unsubCoa) unsubCoa();
      if (unsubMarks) unsubMarks();
      if (unsubSettings) unsubSettings();
      unsubscribeAuth();
    };
  }, [fetchPOsFallback]);

  const handleSaveSettings = async () => {
    setIsSavingSetting(true);
    const toastId = toast.loading("Menyimpan pengaturan...");
    try {
      await setDoc(doc(db, 'settings', 'general'), { holidayAutoReply: autoReplyMsg, autoReplyEnabled }, { merge: true });
      toast.success("Pengaturan berhasil disimpan!", { id: toastId });
    } catch (e) { toast.error("Gagal menyimpan pengaturan.", { id: toastId }); } finally { setIsSavingSetting(false); }
  };

  const handleAddSparepart = async (e: React.SyntheticEvent) => {
    e.preventDefault();
    if (!newSparepart.name) return toast.error("Nama sparepart wajib diisi!");
    const toastId = toast.loading("Menambahkan sparepart...");
    try {
      const prod = serviceProducts.find(sp => sp.id === newSparepart.productId);
      await addDoc(collection(db, 'spareparts'), {
        name: newSparepart.name,
        partNumber: newSparepart.partNumber || '',
        productId: newSparepart.productId || '',
        relatedProduct: prod?.name || '',
        brand: newSparepart.brand || 'General',
        category: newSparepart.category || prod?.category || '',
        stock: newSparepart.unlimited ? 0 : (Number(newSparepart.stock) || 0),
        unlimitedStock: newSparepart.unlimited,
        defaultCoaId: newSparepart.defaultCoaId || '',
        costPrice: Number(newSparepart.costPrice) || 0,
        price: Number(newSparepart.price) || 0,
        hsCode: newSparepart.hsCode.trim(),
        createdAt: serverTimestamp()
      });
      toast.success("Sparepart ditambahkan!", { id: toastId });
      setNewSparepart({ name: '', partNumber: '', productId: '', brand: '', category: '', stock: '0', unlimited: true, defaultCoaId: '', costPrice: '', price: '', hsCode: '' });
      setShowAddForm(false);
    } catch (e) { toast.error("Gagal menambahkan sparepart", { id: toastId }); }
  };

  const handleStartEdit = (p: any) => {
    setEditingSparepart(p.id);
    const prod = serviceProducts.find(sp => sp.id === p.productId);
    setEditValues({
      name: p.name,
      partNumber: p.partNumber || '',
      productId: p.productId || '',
      category: p.category || prod?.category || '',
      stock: String(p.stock ?? 0),
      unlimited: p.unlimitedStock ?? false,
      defaultCoaId: p.defaultCoaId || '',
      costPrice: p.costPrice !== undefined && p.costPrice !== 0 ? String(p.costPrice) : '',
      price: p.price !== undefined && p.price !== 0 ? String(p.price) : '',
      hsCode: p.hsCode || '',
    });
  };

  const handleSaveEdit = async (id: string) => {
    const toastId = toast.loading("Menyimpan...");
    try {
      const prod = serviceProducts.find(sp => sp.id === editValues.productId);
      await updateDoc(doc(db, 'spareparts', id), {
        name: editValues.name,
        partNumber: editValues.partNumber || '',
        productId: editValues.productId,
        relatedProduct: prod?.name || '',
        category: editValues.category || '',
        stock: editValues.unlimited ? 0 : (Number(editValues.stock) || 0),
        unlimitedStock: editValues.unlimited,
        defaultCoaId: editValues.defaultCoaId || '',
        costPrice: Number(editValues.costPrice) || 0,
        price: Number(editValues.price) || 0,
        hsCode: editValues.hsCode.trim(),
      });
      toast.success("Disimpan!", { id: toastId });
      setEditingSparepart(null);
    } catch (e) { toast.error("Gagal menyimpan", { id: toastId }); }
  };

  const handleAdjustStock = async (id: string, currentStock: number, delta: number) => {
    const newStock = Math.max(0, currentStock + delta);
    try {
      await updateDoc(doc(db, 'spareparts', id), { stock: newStock });
    } catch {
      try {
        const res = await fetch('/api/sparepart/restock', {
          method: 'POST',
          headers: await authHeaders(),
          body: JSON.stringify({ sparepartId: id, newStock }),
        });
        if (!res.ok) throw new Error();
      } catch {
        toast.error("Gagal update stok");
      }
    }
  };

  const handleAddCoa = async (e: React.SyntheticEvent) => {
    e.preventDefault();
    if (!newCoa.code.trim() || !newCoa.name.trim()) return toast.error("Kode dan nama akun wajib diisi!");
    const toastId = toast.loading("Menambahkan akun COA...");
    try {
      await addDoc(collection(db, 'chart_of_accounts'), {
        code: newCoa.code.trim(),
        name: newCoa.name.trim(),
        createdAt: serverTimestamp()
      });
      toast.success("Akun COA ditambahkan!", { id: toastId });
      setNewCoa({ code: '', name: '' });
    } catch (e) { toast.error("Gagal menambahkan akun COA", { id: toastId }); }
  };

  const handleAddCommand = async (e: React.SyntheticEvent) => {
    e.preventDefault();
    // [+] FIX: shortcut/text sebelumnya kesimpen APA ADANYA (nggak di-trim) — spasi
    // nyempil di ujung (gampang kejadian pas ngetik/paste) bikin exact-match di chat
    // room GAGAL SELAMANYA, kelihatan kayak "templatenya nggak jalan" padahal udah
    // diisi di database.
    const shortcut = newCommand.shortcut.trim();
    const text = newCommand.text.trim();
    if (!shortcut.startsWith('/')) return toast.error("Ketik tanda miring (/) di awal format. Contoh: /halo");
    if (!text) return toast.error("Teks format tidak boleh kosong!");
    const toastId = toast.loading("Menambahkan template...");
    try {
      await addDoc(collection(db, 'quick_commands'), {
        shortcut, text, createdAt: serverTimestamp()
      });
      toast.success("Template ditambahkan!", { id: toastId });
      setNewCommand({ shortcut: '/', text: '' });
    } catch (e) { toast.error("Gagal menambahkan template", { id: toastId }); }
  };

  const handleAddMark = async (e: React.SyntheticEvent) => {
    e.preventDefault();
    const name = newMark.name.trim();
    if (!name) return toast.error("Nama mark tidak boleh kosong!");
    const toastId = toast.loading("Menambahkan mark...");
    try {
      await addDoc(collection(db, 'ticket_marks'), {
        name, color: newMark.color, createdAt: serverTimestamp()
      });
      toast.success("Mark ditambahkan!", { id: toastId });
      setNewMark({ name: '', color: 'blue' });
    } catch (e) { toast.error("Gagal menambahkan mark", { id: toastId }); }
  };

  const handleAddBrand = async (e: React.SyntheticEvent) => {
    e.preventDefault();
    if (!newBrand.trim()) return;
    try {
      await addDoc(collection(db, 'brands'), { name: newBrand.trim(), createdAt: serverTimestamp() });
      setNewBrand('');
      toast.success("Brand berhasil ditambahkan!");
    } catch (err) { toast.error("Gagal menambah Brand"); }
  };

  const handleUpdateProductCategory = async (productId: string, category: string) => {
    try {
      await updateDoc(doc(db, 'service_products', productId), { category: category || null });
      toast.success(category ? `Kategori diubah ke ${category}` : 'Kategori dikosongkan');
    } catch (err) { toast.error("Gagal mengubah kategori"); }
  };

  const handleAddProduct = async (e: React.SyntheticEvent) => {
    e.preventDefault();
    const cleanName = newProduct.name.replace(/\s+/g, ' ').trim();
    const cleanSku = newProduct.sku.replace(/\s+/g, ' ').trim();
    if (!cleanName || !newProduct.brand) return toast.error("Isi nama dan pilih brand!");
    const exists = serviceProducts.some(
      p => p.brand === newProduct.brand && String(p.name || '').trim().toLowerCase() === cleanName.toLowerCase() && !p.isPartBom
    );
    if (exists) return toast.error(`Produk "${cleanName}" sudah ada di Master Produk ${newProduct.brand}.`);
    const resolvedCategory = newProduct.brand === 'Breville' ? 'Breville' : newProduct.category;
    try {
      await addDoc(collection(db, 'service_products'), {
        name: cleanName,
        ...(cleanSku ? { sku: cleanSku } : {}),
        brand: newProduct.brand,
        warrantyMonths: Number(newProduct.warrantyMonths) || 0,
        ...(resolvedCategory ? { category: resolvedCategory } : {}),
        createdAt: serverTimestamp()
      });
      setNewProduct({ name: '', sku: '', brand: '', warrantyMonths: 12, category: '' });
      toast.success("Produk berhasil ditambahkan!");
    } catch (err) { toast.error("Gagal menambah Produk"); }
  };

  const handleSaveProductEdit = async (e: React.SyntheticEvent) => {
    e.preventDefault();
    if (!editingProduct) return;
    const cleanName = editingProduct.name.replace(/\s+/g, ' ').trim();
    const cleanSku = editingProduct.sku.replace(/\s+/g, ' ').trim();
    if (!cleanName || !editingProduct.brand) {
      return toast.error("Isi nama produk dan pilih brand!");
    }
    const exists = serviceProducts.some(
      p =>
        p.id !== editingProduct.id &&
        p.brand === editingProduct.brand &&
        String(p.name || '').trim().toLowerCase() === cleanName.toLowerCase() &&
        !p.isPartBom
    );
    if (exists) {
      return toast.error(`Produk "${cleanName}" sudah ada di Master Produk ${editingProduct.brand}.`);
    }
    const resolvedCategory = editingProduct.brand === 'Breville' ? 'Breville' : editingProduct.category;
    setIsSavingProductEdit(true);
    try {
      await updateDoc(doc(db, 'service_products', editingProduct.id), {
        name: cleanName,
        brand: editingProduct.brand,
        sku: cleanSku || null,
        warrantyMonths: Number(editingProduct.warrantyMonths) || 0,
        category: resolvedCategory || null,
        updatedAt: serverTimestamp(),
      });
      setEditingProduct(null);
      toast.success("Produk berhasil diperbarui!");
    } catch (err) {
      console.error(err);
      toast.error("Gagal memperbarui produk");
    } finally {
      setIsSavingProductEdit(false);
    }
  };

  const handleOpenPOModal = (sp: SparepartMasterItem) => {
    setPoPrefill(sp);
    setPoPanelKey(k => k + 1);
    setSparepartTab('po');
  };

  const handleDeleteMaster = (collectionName: string, id: string, name: string) => {
    Swal.fire({
      title: 'Hapus Data?', text: `Yakin ingin menghapus ${name}?`, icon: 'warning',
      showCancelButton: true, confirmButtonColor: '#ef4444', confirmButtonText: 'Ya, Hapus'
    }).then(async (result) => {
      if (result.isConfirmed) {
        try { await deleteDoc(doc(db, collectionName, id)); toast.success("Data dihapus!"); }
        catch (e) { toast.error("Gagal menghapus data!"); }
      }
    });
  };

  const handleBulkImport = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async (event) => {
      const text = event.target?.result as string;
      const lines = text.split('\n');
      const toastId = toast.loading(`Mengimpor data...`);
      let count = 0;
      for (let i = 1; i < lines.length; i++) {
        const line = lines[i].trim();
        if (!line) continue;
        const [brand, productName, sku, category] = line.split(',').map(s => s.trim().replace(/^"|"$/g, ''));
        if (brand && productName) {
          try {
            await addDoc(collection(db, 'service_products'), {
              brand,
              name: productName,
              ...(sku ? { sku } : {}),
              ...(category ? { category } : {}),
              createdAt: serverTimestamp(),
            });
            count++;
          } catch (error) { console.error("Gagal import baris:", line); }
        }
      }
      toast.success(`Berhasil mengimpor ${count} produk!`, { id: toastId });
      if (fileInputRef.current) fileInputRef.current.value = '';
    };
    reader.readAsText(file);
  };

  const handleBulkImportSpareparts = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async (event) => {
      const text = event.target?.result as string;
      const lines = text.split('\n');
      const toastId = toast.loading('Mengimpor sparepart...');
      let count = 0;
      for (let i = 1; i < lines.length; i++) {
        const line = lines[i].trim();
        if (!line) continue;
        // Columns: Nama Item, Brand, Product ID, Stock (kosongkan Stock = Unlimited)
        const parts = line.split(',').map((s: string) => s.trim().replace(/^"|"$/g, ''));
        const [name, brand, productId, stock] = parts;
        const isUnlimited = !stock || !stock.trim();
        if (name) {
          try {
            await addDoc(collection(db, 'spareparts'), {
              name,
              brand: brand || 'General',
              productId: productId || '',
              stock: isUnlimited ? 0 : (Number(stock) || 0),
              unlimitedStock: isUnlimited,
              createdAt: serverTimestamp()
            });
            count++;
          } catch (err) { console.error("Gagal import sparepart baris:", line); }
        }
      }
      toast.success(`Berhasil mengimpor ${count} sparepart!`, { id: toastId });
      if (sparepartImportRef.current) sparepartImportRef.current.value = '';
    };
    reader.readAsText(file);
  };

  // [+] Import stok sparepart dari file Excel per-brand (mis. "STOCK BREVILLE BOSE.xlsx") —
  // beda dari CSV di atas: 1 file bisa punya banyak sheet (nama sheet = Brand), header-nya
  // nggak selalu di baris pertama, dan tiap baris punya kolom "RELATED PRODUCT" yang perlu
  // di-link (atau di-buatin baru) ke Master Produk (service_products). Ditulis pakai
  // writeBatch & di-chunk tiap 400 operasi (limit Firestore 500/batch) biar ratusan baris
  // nggak nge-hang browser atau kena limit. Re-upload file yang sama aman (upsert by
  // partNumber+brand), jadi bisa dipakai buat update saldo stok berkala juga.
  const handleImportStockXlsx = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async (event) => {
      setIsImportingStock(true);
      const toastId = toast.loading('Membaca file Excel...');
      try {
        const data = new Uint8Array(event.target?.result as ArrayBuffer);
        const workbook = XLSX.read(data, { type: 'array' });

        // Cache produk (key: "brand::nama produk" lowercase) — dipakai biar RELATED PRODUCT
        // yang sama nggak bikin duplikat entri Master Produk dalam 1x proses import ini.
        const productCache = new Map<string, string>();
        serviceProducts.forEach(sp => productCache.set(`${(sp.brand || '').toLowerCase()}::${(sp.name || '').toLowerCase()}`, sp.id));

        // Sparepart existing (key: "brand::partNumber" lowercase) — biar re-upload file yang
        // sama nge-update stok/link produk, bukan bikin dobel data.
        const sparepartByKey = new Map<string, string>();
        spareparts.forEach(p => { if (p.partNumber) sparepartByKey.set(`${(p.brand || '').toLowerCase()}::${p.partNumber.toLowerCase()}`, p.id); });

        let batch = writeBatch(db);
        let opsInBatch = 0;
        let productsCreated = 0, sparepartsCreated = 0, sparepartsUpdated = 0;

        const commitIfFull = async () => {
          if (opsInBatch >= 400) {
            await batch.commit();
            batch = writeBatch(db);
            opsInBatch = 0;
          }
        };

        for (const sheetName of workbook.SheetNames) {
          const sheet = workbook.Sheets[sheetName];
          const rows: any[][] = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '' });

          // Header row-nya nggak selalu di baris pertama (di file Bose/Breville ada di baris
          // ke-5) — cari baris yang punya kolom SALDO/STOCK & DESCRIPTION, itung dari situ.
          const headerIdx = rows.findIndex(r =>
            r.some(c => /saldo|stock|stok/i.test(String(c))) && r.some(c => /description|deskripsi|nama/i.test(String(c)))
          );
          if (headerIdx === -1) continue;

          const header = rows[headerIdx].map(c => String(c).trim().toLowerCase());
          const colIdx = (patterns: RegExp) => header.findIndex(h => patterns.test(h));
          const partNumberCol = colIdx(/part number|product code|kode/i);
          const descCol = colIdx(/description|deskripsi/i);
          const relatedCol = colIdx(/related product/i);
          const saldoCol = colIdx(/saldo|stock|stok/i);
          if (descCol === -1 || saldoCol === -1) continue;

          const brand = sheetName.trim().charAt(0).toUpperCase() + sheetName.trim().slice(1).toLowerCase();

          for (let i = headerIdx + 1; i < rows.length; i++) {
            const row = rows[i];
            const description = String(row[descCol] ?? '').replace(/\s+/g, ' ').trim();
            const partNumber = partNumberCol !== -1 ? String(row[partNumberCol] ?? '').replace(/\s+/g, ' ').trim() : '';
            if (!description) { continue; } // baris kosong/total di ekor sheet

            const relatedNameRaw = relatedCol !== -1 ? String(row[relatedCol] ?? '').replace(/\s+/g, ' ').trim() : '';
            const relatedName = relatedNameRaw === '-' ? '' : relatedNameRaw;
            const saldoRaw = row[saldoCol];
            const stock = Number(saldoRaw) || 0;

            let productId = '';
            if (relatedName) {
              const key = `${brand.toLowerCase()}::${relatedName.toLowerCase()}`;
              const cached = productCache.get(key);
              if (cached) {
                productId = cached;
              } else {
                const newProductRef = doc(collection(db, 'service_products'));
                const isPartBom = brand.toLowerCase() === 'breville' && (/^B[A-Z]{1,3}\d{3,4}/.test(relatedName) || /^L[A-Z]{2}\d/.test(relatedName));
                batch.set(newProductRef, { name: relatedName, brand, warrantyMonths: 12, ...(isPartBom ? { isPartBom: true } : {}), createdAt: serverTimestamp() });
                opsInBatch++;
                productCache.set(key, newProductRef.id);
                productId = newProductRef.id;
                productsCreated++;
                await commitIfFull();
              }
            }

            const sparepartKey = partNumber ? `${brand.toLowerCase()}::${partNumber.toLowerCase()}` : '';
            const existingId = sparepartKey ? sparepartByKey.get(sparepartKey) : undefined;

            if (existingId) {
              batch.update(doc(db, 'spareparts', existingId), {
                name: description, partNumber, brand, productId, relatedProduct: relatedName, stock, unlimitedStock: false,
              });
              sparepartsUpdated++;
            } else {
              const newSparepartRef = doc(collection(db, 'spareparts'));
              batch.set(newSparepartRef, {
                name: description, partNumber, brand, productId, relatedProduct: relatedName, stock, unlimitedStock: false, defaultCoaId: '', createdAt: serverTimestamp(),
              });
              if (sparepartKey) sparepartByKey.set(sparepartKey, newSparepartRef.id);
              sparepartsCreated++;
            }
            opsInBatch++;
            await commitIfFull();
            if ((sparepartsCreated + sparepartsUpdated) % 50 === 0) {
              toast.loading(`Memproses... ${sparepartsCreated + sparepartsUpdated} sparepart, ${productsCreated} produk baru`, { id: toastId });
            }
          }
        }

        if (opsInBatch > 0) await batch.commit();

        toast.success(
          `Selesai! ${sparepartsCreated} sparepart baru, ${sparepartsUpdated} diperbarui, ${productsCreated} produk baru dibuat.`,
          { id: toastId, duration: 6000 }
        );
      } catch (err) {
        console.error('Gagal import stok Excel:', err);
        toast.error('Gagal mengimpor file. Cek format kolomnya.', { id: toastId });
      } finally {
        setIsImportingStock(false);
        if (stockXlsxImportRef.current) stockXlsxImportRef.current.value = '';
      }
    };
    reader.readAsArrayBuffer(file);
  };

  // Dashboard stats — item Unlimited nggak pernah dianggap menipis/habis, jadi dikeluarkan
  // dari perhitungan stok kritis (tapi tetap dihitung di Total Item).
  const totalSpareparts = spareparts.length;
  const trackedStockItems = spareparts.filter(p => !p.unlimitedStock);
  const lowStockItems = trackedStockItems.filter(p => (p.stock ?? 0) <= 3);
  const outOfStock = trackedStockItems.filter(p => (p.stock ?? 0) === 0);
  const totalStock = trackedStockItems.reduce((sum, p) => sum + (p.stock ?? 0), 0);

  const productById = useMemo(
    () => new Map(serviceProducts.map(sp => [sp.id, sp])),
    [serviceProducts]
  );

  const getProductName = (productId: string) => productById.get(productId)?.name || productId;
  const getPartCategory = (p: any): string => {
    const linked = p.productId ? productById.get(p.productId) : null;
    return resolveCategoryFromContext({
      sparepart: p,
      product: linked,
      relatedProductName: linked?.name || p.relatedProduct || '',
      brand: p.brand || linked?.brand,
    });
  };

  // Peta ringkasan PO per sparepart (untuk badge di Daftar Sparepart & modal klik item)
  const poSummaryByPart = useMemo(() => {
    const map = new Map<
      string,
      {
        poCount: number;
        onOrderQty: number;
        activePoNumbers: string[];
        latestArrivalDate: string;
        latestArrivalPo: string;
      }
    >();

    const spByToken = new Map<string, string[]>();
    spareparts.forEach(sp => {
      const tokens = parsePartNumberTokens(sp.partNumber);
      tokens.forEach(t => {
        const list = spByToken.get(t) || [];
        list.push(sp.id);
        spByToken.set(t, list);
      });
    });

    for (const po of sparepartPOs) {
      const targetIds = new Set<string>();
      if (po.sparepartId) targetIds.add(po.sparepartId);
      const skuUpper = String(po.sku || '').trim().toUpperCase();
      if (skuUpper && spByToken.has(skuUpper)) {
        spByToken.get(skuUpper)!.forEach(id => targetIds.add(id));
      }

      const st = normalizePOStatus(po.status);
      const isAct = isActivePOStatus(st);
      const pendingQty = isAct ? Math.max(0, (Number(po.requestQty) || 0) - (Number(po.arrivalQty) || 0)) : 0;
      const arrQty = Number(po.arrivalQty) || 0;

      for (const spId of targetIds) {
        const entry = map.get(spId) || {
          poCount: 0,
          onOrderQty: 0,
          activePoNumbers: [],
          latestArrivalDate: '',
          latestArrivalPo: '',
        };
        entry.poCount++;
        if (isAct && pendingQty > 0) {
          entry.onOrderQty += pendingQty;
          if (po.poNumber && !entry.activePoNumbers.includes(po.poNumber)) {
            entry.activePoNumbers.push(po.poNumber);
          }
        }
        if (arrQty > 0 && po.arrivalDate && (!entry.latestArrivalDate || po.arrivalDate > entry.latestArrivalDate)) {
          entry.latestArrivalDate = po.arrivalDate;
          entry.latestArrivalPo = po.poNumber || '';
        }
        map.set(spId, entry);
      }
    }

    return map;
  }, [sparepartPOs, spareparts]);

  const activePOCount = useMemo(
    () => sparepartPOs.filter(po => isActivePOStatus(po.status)).length,
    [sparepartPOs]
  );

  // Brand dibandingin tanpa peduli huruf besar/kecil — import Excel nulis brand dari
  // nama sheet ("BOSE"), sedangkan input manual pakai nama di master brand ("Bose").
  const sameBrand = (a?: string, b?: string) => (a || '').trim().toLowerCase() === (b || '').trim().toLowerCase();
  // Pilihan "Untuk Produk" cuma produk dari brand sparepart itu (produk yang udah
  // kepilih tetap ditampilin walau brand-nya beda, biar nggak ilang diam-diam).
  const productsForBrand = (brand?: string, keepId?: string) =>
    serviceProducts.filter(sp => !brand || sameBrand(sp.brand, brand) || sp.id === keepId);
  const brandCounts = new Map<string, { label: string; count: number }>();
  spareparts.forEach(p => {
    const key = (p.brand || 'General').trim().toLowerCase();
    if (!brandCounts.has(key)) brandCounts.set(key, { label: (p.brand || 'General').trim(), count: 0 });
    brandCounts.get(key)!.count++;
  });
  const sparepartBrandOptions = Array.from(brandCounts.entries()).sort((a, b) => a[1].label.localeCompare(b[1].label));

  const filteredSpareparts = spareparts.filter(p => {
    if (sparepartBrandFilter !== 'All' && (p.brand || 'General').trim().toLowerCase() !== sparepartBrandFilter) return false;
    if (sparepartCategoryFilter !== 'All') {
      const cat = getPartCategory(p).toUpperCase();
      if (sparepartCategoryFilter === 'EMPTY' ? !!cat : cat !== sparepartCategoryFilter.toUpperCase()) return false;
    }
    if (sparepartStockFilter === 'LOW' && (p.unlimitedStock || (p.stock ?? 0) > 3)) return false;
    if (sparepartStockFilter === 'EMPTY' && (p.unlimitedStock || (p.stock ?? 0) !== 0)) return false;
    if (sparepartStockFilter === 'ON_ORDER' && (poSummaryByPart.get(p.id)?.onOrderQty ?? 0) <= 0) return false;
    if (!sparepartSearch.trim()) return true;
    const q = sparepartSearch.trim().toLowerCase();
    return (
      p.name?.toLowerCase().includes(q) ||
      p.partNumber?.toLowerCase().includes(q) ||
      p.brand?.toLowerCase().includes(q) ||
      p.hsCode?.toLowerCase().includes(q) ||
      p.relatedProduct?.toLowerCase().includes(q) ||
      (p.productId && getProductName(p.productId).toLowerCase().includes(q))
    );
  });
  const totalSparepartPages = Math.max(1, Math.ceil(filteredSpareparts.length / sparepartPageSize));
  const safeSparepartPage = Math.min(sparepartPage, totalSparepartPages);
  const paginatedSpareparts = filteredSpareparts.slice(
    (safeSparepartPage - 1) * sparepartPageSize,
    safeSparepartPage * sparepartPageSize
  );

  const filteredServiceProducts = serviceProducts.filter(p => {
    if (!showBomProducts && p.isPartBom) return false;
    if (productBrandFilter !== 'All' && p.brand !== productBrandFilter) return false;
    const q = productSearch.trim().toLowerCase();
    if (q && !p.name?.toLowerCase().includes(q) && !p.sku?.toLowerCase().includes(q) && !p.brand?.toLowerCase().includes(q)) return false;
    return true;
  });

  return (
    <div className="p-4 md:p-8 h-full flex flex-col bg-[#F8FAFC]">
      {standaloneWarehouseMode ? (
        <PageHeader
          icon={Package}
          title="Katalog & Stok Sparepart"
          description="Manajemen inventaris, restock fisik gudang, dan riwayat pemakaian suku cadang."
          actions={onNavigate && (
            <button
              onClick={() => onNavigate('sparepart_approvals')}
              className="w-fit flex items-center gap-2 bg-white border border-gray-200 hover:border-black text-gray-700 hover:text-black px-4 py-2.5 rounded-xl text-xs font-bold transition shadow-xs"
            >
              <PackageCheck size={14} className="text-amber-600" /> Ke Antrean ACC Sparepart
            </button>
          )}
        />
      ) : (
        <>
          <PageHeader icon={Settings} title="System Settings" description="Kelola master data servis, sparepart, dan pengaturan sistem." />

          <div className="flex gap-2 overflow-x-auto mb-6 shrink-0 custom-scrollbar pb-2">
            <button onClick={() => setActiveTab('general')} className={`px-5 py-3 rounded-xl text-xs font-bold transition-all flex items-center gap-2 shrink-0 ${activeTab === 'general' ? 'bg-black text-white' : 'bg-white text-gray-500 border border-gray-200 hover:bg-gray-50'}`}>
              <Clock size={16} /> Auto-Reply
            </button>
            <button onClick={() => setActiveTab('commands')} className={`px-5 py-3 rounded-xl text-xs font-bold transition-all flex items-center gap-2 shrink-0 ${activeTab === 'commands' ? 'bg-rose-600 text-white' : 'bg-white text-gray-500 border border-gray-200 hover:bg-gray-50'}`}>
              <Type size={16} /> Template Chat
            </button>
            <button onClick={() => setActiveTab('brands')} className={`px-5 py-3 rounded-xl text-xs font-bold transition-all flex items-center gap-2 shrink-0 ${activeTab === 'brands' ? 'bg-blue-600 text-white' : 'bg-white text-gray-500 border border-gray-200 hover:bg-gray-50'}`}>
              <Tags size={16} /> Master Brands
            </button>
            <button onClick={() => setActiveTab('marks')} className={`px-5 py-3 rounded-xl text-xs font-bold transition-all flex items-center gap-2 shrink-0 ${activeTab === 'marks' ? 'bg-amber-600 text-white' : 'bg-white text-gray-500 border border-gray-200 hover:bg-gray-50'}`}>
              <Bookmark size={16} /> Mark Tiket
            </button>
            <button onClick={() => setActiveTab('products')} className={`px-5 py-3 rounded-xl text-xs font-bold transition-all flex items-center gap-2 shrink-0 ${activeTab === 'products' ? 'bg-indigo-600 text-white' : 'bg-white text-gray-500 border border-gray-200 hover:bg-gray-50'}`}>
              <Box size={16} /> Master Produk
            </button>
            {canAccessSpareparts && (
              <button onClick={() => setActiveTab('spareparts')} className={`px-5 py-3 rounded-xl text-xs font-bold transition-all flex items-center gap-2 shrink-0 ${activeTab === 'spareparts' ? 'bg-green-600 text-white' : 'bg-white text-gray-500 border border-gray-200 hover:bg-gray-50'}`}>
                <PenTool size={16} /> Master Sparepart
              </button>
            )}
          </div>
        </>
      )}

      <div className="flex-1 overflow-y-auto custom-scrollbar pr-2">
        {activeTab === 'general' && (
          <div className="bg-white p-8 rounded-[2rem] border border-gray-100 max-w-3xl">
            <h2 className="text-xl font-bold uppercase tracking-widest text-black flex items-center gap-2 mb-6">
              <MessageSquare size={20} className="text-blue-500" /> Pesan Otomatis (Luar Jam Kerja)
            </h2>
            <div className="bg-blue-50 border border-blue-100 p-4 rounded-xl flex items-start gap-3 mb-6">
              <AlertCircle size={18} className="text-blue-600 mt-0.5 shrink-0" />
              <p className="text-xs font-medium text-blue-800 leading-relaxed">
                Sistem nggak bisa nebak sendiri jam operasional/hari libur toko — jadi ini toggle manual. Nyalain pas toko lagi tutup/libur, dan pesan di bawah bakal otomatis kekirim ke tiap pelanggan yang chat baru selama toggle-nya aktif. Jangan lupa matiin lagi begitu buka.
              </p>
            </div>
            <label className="flex items-center gap-3 mb-6 p-4 bg-gray-50 border border-gray-200 rounded-2xl cursor-pointer select-none w-max">
              <input type="checkbox" checked={autoReplyEnabled} onChange={(e) => setAutoReplyEnabled(e.target.checked)} className="w-5 h-5 accent-black" />
              <span className="text-sm font-bold text-black">Auto-Reply {autoReplyEnabled ? <span className="text-green-600">Aktif</span> : <span className="text-gray-400">Nonaktif</span>}</span>
            </label>
            <div className="mb-6">
              <textarea rows={4} placeholder="Contoh: Halo! Saat ini kami sedang tutup..." value={autoReplyMsg} onChange={(e) => setAutoReplyMsg(e.target.value)} className="w-full px-5 py-4 bg-gray-50 border border-gray-200 rounded-2xl text-sm font-medium focus:outline-none focus:border-black focus:bg-white resize-none transition" />
            </div>
            <button onClick={handleSaveSettings} disabled={isSavingSetting} className="bg-black text-white px-8 py-3.5 rounded-xl text-xs font-bold hover:bg-gray-800 transition flex justify-center gap-2 disabled:opacity-50">
              {isSavingSetting ? 'Menyimpan...' : <><Save size={16} /> Simpan Pengaturan</>}
            </button>
          </div>
        )}

        {activeTab === 'commands' && (
          <div className="bg-white p-6 md:p-8 rounded-[2rem] border border-gray-100">
            <h2 className="text-lg font-bold uppercase tracking-widest text-black flex items-center gap-2 mb-6">
              <Type size={18} className="text-rose-600" /> Database Template Chat (Command)
            </h2>
            <form onSubmit={handleAddCommand} className="flex flex-col gap-3 mb-8 bg-gray-50 p-4 rounded-2xl border border-gray-100">
              <div className="flex flex-col md:flex-row gap-3 w-full">
                <input required type="text" placeholder="Format Awal (misal: /rusak)" value={newCommand.shortcut} onChange={e => setNewCommand({ ...newCommand, shortcut: e.target.value })} className="md:w-1/3 px-4 py-3 bg-white border border-gray-200 rounded-xl text-xs font-bold focus:outline-none focus:border-rose-500" />
                <textarea required rows={2} placeholder="Teks panjang yang akan muncul saat format diketik..." value={newCommand.text} onChange={e => setNewCommand({ ...newCommand, text: e.target.value })} className="flex-1 px-4 py-3 bg-white border border-gray-200 rounded-xl text-xs font-medium focus:outline-none focus:border-rose-500 resize-none" />
              </div>
              <button type="submit" className="w-full md:w-max bg-rose-600 text-white px-8 py-3 rounded-xl font-bold text-xs hover:bg-rose-700 transition self-end flex items-center gap-1.5">
                <Plus size={14} /> Tambah Template
              </button>
            </form>
            <div className="border border-gray-100 rounded-2xl max-h-[500px] overflow-auto custom-scrollbar">
              <table className="w-full min-w-[520px] text-left border-collapse">
                <thead className="bg-gray-50 border-b border-gray-100 sticky top-0">
                  <tr>
                    <th className="p-4 text-xs font-bold text-gray-400 w-1/4">Format / Kode</th>
                    <th className="p-4 text-xs font-bold text-gray-400">Teks Panjang</th>
                    <th className="p-4 text-center text-xs font-bold text-gray-400 w-24">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-50">
                  {quickCommands.map(c => (
                    <tr key={c.id} className="hover:bg-gray-50/50 transition">
                      <td className="p-4 font-bold text-rose-600 text-sm bg-rose-50/30">{c.shortcut}</td>
                      <td className="p-4 text-xs text-gray-700 font-medium whitespace-pre-wrap leading-relaxed">{c.text}</td>
                      <td className="p-4 text-center">
                        <button aria-label="Hapus" onClick={() => handleDeleteMaster('quick_commands', c.id, c.shortcut)} className="text-red-400 hover:text-red-600 p-2 bg-white rounded-lg border border-gray-100 transition"><Trash2 size={14} /></button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {activeTab === 'brands' && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
            <div className="bg-white p-6 border border-gray-200 rounded-2xl shadow-sm">
              <h3 className="text-sm font-bold uppercase tracking-widest mb-4">Tambah Brand Baru</h3>
              <form onSubmit={handleAddBrand} className="flex gap-2">
                <input type="text" value={newBrand} onChange={e => setNewBrand(e.target.value)} placeholder="Contoh: Bose / Breville" className="flex-1 bg-gray-50 border border-gray-200 px-4 py-3 rounded-xl text-sm font-bold focus:border-black outline-none" />
                <button aria-label="Tambah" type="submit" className="bg-black text-white px-5 rounded-xl font-bold hover:bg-gray-800 transition"><Plus size={20} /></button>
              </form>
            </div>
            <div className="bg-white p-6 border border-gray-200 rounded-2xl shadow-sm">
              <h3 className="text-sm font-bold uppercase tracking-widest mb-4">Daftar Brand Aktif ({brands.length})</h3>
              <div className="flex flex-wrap gap-2">
                {brands.map(b => (
                  <div key={b.id} className="bg-gray-100 border border-gray-200 px-3 py-1.5 rounded-lg text-xs font-bold flex items-center gap-2">
                    {b.name} <button aria-label="Hapus" onClick={() => handleDeleteMaster('brands', b.id, b.name)} className="text-red-400 hover:text-red-600"><Trash2 size={12} /></button>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {activeTab === 'marks' && (
          <div className="bg-white p-6 md:p-8 rounded-[2rem] border border-gray-100">
            <h2 className="text-lg font-bold uppercase tracking-widest text-black flex items-center gap-2 mb-2">
              <Bookmark size={18} className="text-amber-600" /> Mark Tiket
            </h2>
            <p className="text-xs text-gray-500 font-medium mb-6">
              Penanda kustom buat tiket Walk-In — muncul di sebelah badge toko asal, di kartu Kanban & Chat Room. Berguna buat nandain hal-hal khusus (mis. "Titipan", "VIP", "Urgent") yang di luar status/prioritas standar.
            </p>
            <form onSubmit={handleAddMark} className="flex flex-col md:flex-row gap-3 mb-8 bg-gray-50 p-4 rounded-2xl border border-gray-100">
              <input required type="text" placeholder="Nama Mark (misal: Titipan)" value={newMark.name} onChange={e => setNewMark({ ...newMark, name: e.target.value })} className="flex-1 px-4 py-3 bg-white border border-gray-200 rounded-xl text-xs font-bold focus:outline-none focus:border-amber-500" />
              <select value={newMark.color} onChange={e => setNewMark({ ...newMark, color: e.target.value })} className="px-4 py-3 bg-white border border-gray-200 rounded-xl text-xs font-bold focus:outline-none focus:border-amber-500">
                {Object.keys(MARK_COLORS).map(color => (
                  <option key={color} value={color}>{color.charAt(0).toUpperCase() + color.slice(1)}</option>
                ))}
              </select>
              <button type="submit" className="bg-amber-600 text-white px-8 py-3 rounded-xl font-bold text-xs hover:bg-amber-700 transition flex items-center justify-center gap-1.5 shrink-0">
                <Plus size={14} /> Tambah Mark
              </button>
            </form>
            <div className="flex flex-wrap gap-2">
              {ticketMarks.length === 0 && <p className="text-xs text-gray-400 font-medium">Belum ada mark. Tambahkan lewat form di atas.</p>}
              {ticketMarks.map(m => (
                <div key={m.id} className={`px-3 py-1.5 rounded-lg text-xs font-bold flex items-center gap-2 border ${MARK_COLORS[m.color] || MARK_COLORS.gray}`}>
                  {m.name} <button aria-label="Hapus" onClick={() => handleDeleteMaster('ticket_marks', m.id, m.name)} className="hover:opacity-60"><Trash2 size={12} /></button>
                </div>
              ))}
            </div>
          </div>
        )}

        {activeTab === 'products' && (
          <div className="grid grid-cols-1 md:grid-cols-12 gap-8">
            <div className="md:col-span-4 space-y-6">
              <div className="bg-white p-6 border border-gray-200 rounded-2xl shadow-sm">
                <h3 className="text-sm font-bold uppercase tracking-widest mb-4">Tambah Produk</h3>
                <form onSubmit={handleAddProduct} className="space-y-4">
                  <select value={newProduct.brand} onChange={e => setNewProduct({ ...newProduct, brand: e.target.value })} className="w-full bg-gray-50 border border-gray-200 px-4 py-3 rounded-xl text-sm font-bold outline-none cursor-pointer">
                    <option value="">-- Pilih Brand --</option>
                    {brands.map(b => <option key={b.id} value={b.name}>{b.name}</option>)}
                  </select>
                  <input type="text" value={newProduct.name} onChange={e => setNewProduct({ ...newProduct, name: e.target.value })} placeholder="Nama Produk (Contoh: QuietComfort 45)" className="w-full bg-gray-50 border border-gray-200 px-4 py-3 rounded-xl text-sm font-bold focus:border-black outline-none" />
                  <input type="text" value={newProduct.sku} onChange={e => setNewProduct({ ...newProduct, sku: e.target.value })} placeholder="Kode SKU (Opsional, contoh: 884367-0100)" className="w-full bg-gray-50 border border-gray-200 px-4 py-3 rounded-xl text-sm font-mono font-bold focus:border-black outline-none" />
                  <select value={newProduct.category} onChange={e => setNewProduct({ ...newProduct, category: e.target.value })} className="w-full bg-gray-50 border border-gray-200 px-4 py-3 rounded-xl text-sm font-bold outline-none cursor-pointer">
                    <option value="">-- Kategori (CE / PRO) --</option>
                    <option value="CE">CE (Consumer Electronics)</option>
                    <option value="PRO">PRO (Professional)</option>
                  </select>
                  <div className="flex items-center gap-2 bg-gray-50 border border-gray-200 px-4 py-3 rounded-xl">
                    <span className="text-xs font-bold text-gray-500 whitespace-nowrap">Masa Garansi:</span>
                    <input type="number" min="0" value={newProduct.warrantyMonths} onChange={e => setNewProduct({ ...newProduct, warrantyMonths: parseInt(e.target.value) || 0 })} className="w-full bg-transparent text-sm font-bold focus:outline-none text-right" />
                    <span className="text-xs font-bold text-gray-500">Bulan</span>
                  </div>
                  <button type="submit" className="w-full bg-indigo-600 text-white py-3 rounded-xl text-xs font-bold hover:bg-indigo-700 transition">Simpan Produk</button>
                </form>
              </div>
              <div className="bg-blue-50 border border-blue-200 p-6 rounded-2xl text-center">
                <h3 className="text-xs font-bold text-blue-800 mb-2">Bulk Import (CSV)</h3>
                <p className="text-[10px] text-blue-600 font-medium mb-4">Format .csv: <b>Brand, ProductName</b> atau <b>Brand, ProductName, SKU</b><br />(Baris pertama / header akan diabaikan)</p>
                <input type="file" accept=".csv" ref={fileInputRef} onChange={handleBulkImport} className="hidden" />
                <button onClick={() => fileInputRef.current?.click()} className="w-full bg-white border border-blue-300 text-blue-600 py-3 rounded-xl text-xs font-bold hover:bg-blue-100 transition flex items-center justify-center gap-2">
                  <Upload size={16} /> Upload File CSV
                </button>
              </div>
            </div>
            <div className="md:col-span-8 bg-white border border-gray-200 rounded-2xl shadow-sm overflow-hidden flex flex-col h-[500px]">
              <div className="p-5 border-b border-gray-100 bg-gray-50 space-y-3 shrink-0">
                <h3 className="text-sm font-bold uppercase tracking-widest">Daftar Master Produk ({filteredServiceProducts.length})</h3>
                <div className="flex flex-col sm:flex-row gap-2">
                  <div className="relative flex-1">
                    <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
                    <input
                      type="text"
                      placeholder="Cari nama produk atau SKU..."
                      value={productSearch}
                      onChange={(e) => setProductSearch(e.target.value)}
                      className="w-full pl-8 pr-3 py-2 bg-white border border-gray-200 rounded-lg text-xs font-bold focus:outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/10 transition"
                    />
                  </div>
                  <select value={productBrandFilter} onChange={(e) => setProductBrandFilter(e.target.value)} className="px-3 py-2 bg-white border border-gray-200 rounded-lg text-xs font-bold text-gray-600 focus:outline-none focus:border-indigo-500 cursor-pointer shrink-0">
                    <option value="All">Semua Brand</option>
                    {brands.map(b => <option key={b.id} value={b.name}>{b.name}</option>)}
                  </select>
                </div>
                <label className="inline-flex items-center gap-2 text-[11px] font-semibold text-gray-500 cursor-pointer select-none">
                  <input type="checkbox" checked={showBomProducts} onChange={e => setShowBomProducts(e.target.checked)} className="rounded accent-indigo-600" />
                  Tampilkan kode BOM/SKU sparepart (stok pabrik)
                </label>
              </div>
              <div className="flex-1 overflow-auto p-5 custom-scrollbar">
                <table className="w-full min-w-[560px] text-left">
                  <thead>
                    <tr className="text-xs font-bold text-gray-400 border-b border-gray-100">
                      <th className="pb-3 px-2">Brand</th>
                      <th className="pb-3 px-2">Nama Produk</th>
                      <th className="pb-3 px-2">SKU</th>
                      <th className="pb-3 px-2">Kategori</th>
                      <th className="pb-3 px-2 text-right">Aksi</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredServiceProducts.length === 0 && (
                      <tr><td colSpan={5} className="py-10 text-center text-xs font-bold text-gray-400">Tidak ada produk yang cocok</td></tr>
                    )}
                    {filteredServiceProducts.map(p => {
                      const linkedCount = spareparts.filter(sp => sp.productId === p.id).length;
                      return (
                        <tr key={p.id} className="border-b border-gray-50 hover:bg-gray-50">
                          <td className="py-3 px-2 text-xs font-bold text-gray-500">{p.brand}</td>
                          <td className="py-3 px-2 text-sm font-bold text-black">{p.name}</td>
                          <td className="py-3 px-2 text-xs font-mono font-bold text-gray-600 whitespace-nowrap">
                            {p.sku || <span className="text-gray-300 font-sans font-normal">—</span>}
                          </td>
                          <td className="py-3 px-2">
                            {/* CE / PRO — keisi otomatis dari Walk-In, bisa dikoreksi di sini. */}
                            <select
                              value={p.category || ''}
                              onChange={e => handleUpdateProductCategory(p.id, e.target.value)}
                              className={`px-2 py-1 border rounded-lg text-[11px] font-bold outline-none focus:border-indigo-500 cursor-pointer ${p.category === 'PRO' ? 'bg-purple-50 border-purple-200 text-purple-700' : p.category === 'CE' ? 'bg-blue-50 border-blue-200 text-blue-700' : 'bg-white border-gray-200 text-gray-400'}`}
                            >
                              <option value="">—</option>
                              <option value="CE">CE</option>
                              <option value="PRO">PRO</option>
                            </select>
                          </td>
                          <td className="py-3 px-2 text-right">
                            <div className="flex items-center justify-end gap-1">
                              {linkedCount > 0 && (
                                <button onClick={() => setViewSparepartsFor({ id: p.id, name: p.name })} title="Lihat sparepart untuk produk ini" className="flex items-center gap-1 text-green-600 hover:text-green-700 bg-green-50 hover:bg-green-100 border border-green-200 rounded-lg px-2.5 py-1.5 text-xs font-bold transition">
                                  <Eye size={12} /> {linkedCount}
                                </button>
                              )}
                              <button
                                type="button"
                                aria-label="Edit"
                                title="Edit produk"
                                onClick={() => setEditingProduct({
                                  id: p.id,
                                  name: p.name || '',
                                  sku: p.sku || '',
                                  brand: p.brand || '',
                                  warrantyMonths: Number(p.warrantyMonths ?? 12),
                                  category: p.category || '',
                                })}
                                className="text-indigo-500 hover:text-indigo-700 hover:bg-indigo-50 rounded-lg p-2 transition"
                              >
                                <Edit2 size={15} />
                              </button>
                              <button aria-label="Hapus" onClick={() => handleDeleteMaster('service_products', p.id, p.name)} className="text-red-400 hover:text-red-600 p-2"><Trash2 size={16} /></button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        {activeTab === 'spareparts' && canAccessSpareparts && (
          <div className="space-y-6">
            {/* Sub-tabs */}
            <div className="flex gap-2 overflow-x-auto pb-1 custom-scrollbar">
              {([['overview', 'Overview', BarChart2, 0], ['list', 'Daftar Sparepart', Package, 0], ['po', 'PO Sparepart', FileText, activePOCount], ['history', 'Riwayat Pemakaian', History, 0], ['coa', 'Chart of Accounts', Landmark, 0]] as const).map(([key, label, Icon, badge]) => (
                <button
                  key={key}
                  onClick={() => {
                    if (key !== 'po') {
                      setPoPrefill(null);
                      setPoInitialSearch('');
                    }
                    setSparepartTab(key);
                  }}
                  className={`px-4 py-2.5 rounded-xl text-xs font-bold flex items-center gap-2 transition-all shrink-0 cursor-pointer ${sparepartTab === key ? 'bg-green-600 text-white shadow-sm' : 'bg-white text-gray-600 border border-gray-200 hover:bg-gray-50'}`}
                >
                  <Icon size={14} /> {label}
                  {badge > 0 && (
                    <span className={`px-1.5 py-0.5 rounded-full text-[10px] font-bold ${sparepartTab === key ? 'bg-white text-green-700' : 'bg-amber-100 text-amber-800'}`}>
                      {badge}
                    </span>
                  )}
                </button>
              ))}
            </div>

            {/* OVERVIEW */}
            {sparepartTab === 'overview' && (() => {
              const sortedOverview = [...spareparts].sort(
                (a, b) => (a.unlimitedStock ? 1 : 0) - (b.unlimitedStock ? 1 : 0) || (a.stock ?? 0) - (b.stock ?? 0)
              );
              const totalOverviewPages = Math.max(1, Math.ceil(sortedOverview.length / OVERVIEW_PAGE_SIZE));
              const safeOvPage = Math.min(overviewPage, totalOverviewPages);
              const pagedOverview = sortedOverview.slice(
                (safeOvPage - 1) * OVERVIEW_PAGE_SIZE,
                safeOvPage * OVERVIEW_PAGE_SIZE
              );

              return (
                <div className="space-y-6">
                  <div className="grid grid-cols-2 md:grid-cols-5 gap-4">
                    {[
                      { label: 'Total Item', value: totalSpareparts, color: 'text-black', bg: 'bg-white' },
                      { label: 'Total Stok', value: totalStock, color: 'text-green-600', bg: 'bg-green-50' },
                      { label: 'Stok Menipis (≤3)', value: lowStockItems.length, color: 'text-amber-600', bg: 'bg-amber-50' },
                      { label: 'Habis', value: outOfStock.length, color: 'text-red-600', bg: 'bg-red-50' },
                      { label: 'PO Aktif', value: activePOCount, color: 'text-blue-600', bg: 'bg-blue-50' },
                    ].map((card, i) => (
                      <div key={i} className={`${card.bg} border border-gray-200 rounded-2xl p-5 shadow-sm`}>
                        <p className="text-xs font-bold text-gray-400 mb-1">{card.label}</p>
                        <p className={`text-3xl font-bold ${card.color}`}>{card.value}</p>
                      </div>
                    ))}
                  </div>

                  {lowStockItems.length > 0 && (
                    <div className="bg-amber-50 border border-amber-200 rounded-2xl p-6">
                      <div className="flex items-center justify-between gap-3 mb-4 flex-wrap">
                        <h3 className="text-sm font-bold uppercase tracking-widest text-amber-800 flex items-center gap-2">
                          <AlertCircle size={16} /> Stok Menipis — Perlu Restock ({lowStockItems.length})
                        </h3>
                        <button
                          type="button"
                          onClick={() => { setSparepartTab('list'); setSparepartStockFilter('LOW'); }}
                          className="text-xs font-bold text-amber-900 bg-white border border-amber-300 px-3 py-1.5 rounded-xl hover:bg-amber-100 transition cursor-pointer"
                        >
                          Lihat Semua di Daftar Sparepart →
                        </button>
                      </div>
                      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                        {lowStockItems.slice(0, 12).map(p => {
                          const poSum = poSummaryByPart.get(p.id);
                          return (
                            <button
                              key={p.id}
                              type="button"
                              onClick={() => setDetailPartModal(p)}
                              className="bg-white rounded-xl p-4 border border-amber-200 flex justify-between items-center text-left hover:border-amber-400 transition cursor-pointer"
                            >
                              <div className="min-w-0 pr-2">
                                <p className="font-bold text-sm text-black truncate">{p.name}</p>
                                <p className="text-[10px] text-gray-400 font-medium truncate">
                                  {p.brand || 'General'}
                                  {p.partNumber ? ` · ${p.partNumber}` : ''}
                                  {poSum && poSum.onOrderQty > 0 ? ` · On Order +${poSum.onOrderQty}` : ''}
                                </p>
                              </div>
                              <span className={`text-xl font-bold shrink-0 ${p.stock === 0 ? 'text-red-600' : 'text-amber-600'}`}>{p.stock ?? 0}</span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  <div className="bg-white border border-gray-200/80 rounded-2xl overflow-hidden shadow-xs">
                    <div className="p-5 border-b border-gray-100 bg-gray-50 flex items-center justify-between">
                      <h3 className="text-sm font-bold uppercase tracking-widest">Semua Sparepart — Ringkasan Stok ({sortedOverview.length})</h3>
                    </div>
                    <div className="divide-y divide-gray-50">
                      {pagedOverview.map(p => {
                        const poSum = poSummaryByPart.get(p.id);
                        return (
                          <div
                            key={p.id}
                            onClick={() => setDetailPartModal(p)}
                            className="flex items-center justify-between px-6 py-3 hover:bg-gray-50/70 transition cursor-pointer"
                          >
                            <div className="min-w-0 pr-4">
                              <span className="font-bold text-sm text-black">{p.name}</span>
                              {p.partNumber && <span className="font-mono text-[11px] text-gray-500 ml-2.5">({p.partNumber})</span>}
                              <span className="text-[10px] text-gray-400 font-medium ml-2">{p.brand || 'General'}</span>
                              {p.productId && <span className="text-[10px] text-blue-600 font-bold ml-2">{getProductName(p.productId)}</span>}
                              {poSum && poSum.onOrderQty > 0 && (
                                <span className="ml-2 text-[10px] font-bold bg-blue-50 text-blue-700 border border-blue-200 px-1.5 py-0.5 rounded">
                                  On Order +{poSum.onOrderQty} ({poSum.activePoNumbers.join(', ')})
                                </span>
                              )}
                            </div>
                            {p.unlimitedStock ? (
                              <span className="flex items-center gap-1 text-xs font-bold text-blue-600 bg-blue-50 border border-blue-200 px-2.5 py-1 rounded-full shrink-0">
                                <InfinityIcon size={12} /> Unlimited
                              </span>
                            ) : (
                              <div className="flex items-center gap-3 shrink-0">
                                <div className="w-32 bg-gray-100 rounded-full h-2 overflow-hidden">
                                  <div className={`h-2 rounded-full transition-all ${(p.stock ?? 0) === 0 ? 'bg-red-500' : (p.stock ?? 0) <= 3 ? 'bg-amber-500' : 'bg-green-500'}`} style={{ width: `${Math.min(100, ((p.stock ?? 0) / Math.max(1, totalStock / Math.max(1, trackedStockItems.length) * 2)) * 100)}%` }} />
                                </div>
                                <span className={`font-bold text-sm w-8 text-right ${(p.stock ?? 0) === 0 ? 'text-red-600' : (p.stock ?? 0) <= 3 ? 'text-amber-600' : 'text-green-600'}`}>{p.stock ?? 0}</span>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                    <TablePagination
                      currentPage={safeOvPage}
                      totalPages={totalOverviewPages}
                      totalItems={sortedOverview.length}
                      pageSize={OVERVIEW_PAGE_SIZE}
                      onPageChange={setOverviewPage}
                      itemLabel="sparepart"
                    />
                  </div>
                </div>
              );
            })()}

            {/* LIST */}
            {sparepartTab === 'list' && (
              <div className="space-y-4">
                {/* Action & Filter Toolbar */}
                <div className="bg-white p-4 rounded-2xl border border-slate-200/80 space-y-3 shadow-xs">
                  <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                    <div className="flex items-center gap-2 flex-wrap">
                      <button
                        type="button"
                        onClick={() => { setShowAddForm(prev => !prev); if (!showAddForm) setShowImportBox(false); }}
                        className={`px-4 py-2.5 rounded-xl text-xs font-bold flex items-center gap-1.5 transition cursor-pointer ${showAddForm ? 'bg-black text-white shadow-xs' : 'bg-green-600 hover:bg-green-700 text-white shadow-xs'}`}
                      >
                        <Plus size={15} /> {showAddForm ? 'Tutup Form' : 'Tambah Sparepart'}
                      </button>
                      <button
                        type="button"
                        onClick={() => { setShowImportBox(prev => !prev); if (!showImportBox) setShowAddForm(false); }}
                        className={`px-4 py-2.5 rounded-xl text-xs font-bold flex items-center gap-1.5 border transition cursor-pointer ${showImportBox ? 'bg-gray-900 text-white border-gray-900 shadow-xs' : 'bg-white hover:bg-gray-50 text-gray-700 border-gray-200'}`}
                      >
                        <Upload size={14} /> {showImportBox ? 'Tutup Import' : 'Import Excel / CSV'}
                      </button>
                    </div>

                    <div className="flex items-center gap-2 flex-wrap flex-1 lg:justify-end">
                      <select
                        value={sparepartBrandFilter}
                        onChange={(e) => { setSparepartBrandFilter(e.target.value); setSparepartPage(1); }}
                        className="px-3 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-gray-700 focus:outline-none focus:border-green-500 cursor-pointer"
                        title="Filter Brand"
                      >
                        <option value="All">Semua Brand ({spareparts.length})</option>
                        {sparepartBrandOptions.map(([key, o]) => (
                          <option key={key} value={key}>{o.label} ({o.count})</option>
                        ))}
                      </select>

                      <select
                        value={sparepartCategoryFilter}
                        onChange={(e) => { setSparepartCategoryFilter(e.target.value); setSparepartPage(1); }}
                        className="px-3 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-gray-700 focus:outline-none focus:border-green-500 cursor-pointer"
                        title="Filter Kategori"
                      >
                        <option value="All">Semua Kategori</option>
                        <option value="CE">CE</option>
                        <option value="PRO">PRO</option>
                        <option value="BREVILLE">Breville</option>
                        <option value="EMPTY">Tanpa Kategori</option>
                      </select>

                      <select
                        value={sparepartStockFilter}
                        onChange={(e) => { setSparepartStockFilter(e.target.value as 'ALL' | 'LOW' | 'EMPTY' | 'ON_ORDER'); setSparepartPage(1); }}
                        className="px-3 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-gray-700 focus:outline-none focus:border-green-500 cursor-pointer"
                        title="Filter Stok / PO"
                      >
                        <option value="ALL">Semua Stok</option>
                        <option value="LOW">Stok Menipis (≤3)</option>
                        <option value="EMPTY">Stok Habis (0)</option>
                        <option value="ON_ORDER">Sedang di-PO (On Order)</option>
                      </select>

                      <div className="relative w-full sm:w-72">
                        <Search size={15} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-gray-400" />
                        <input
                          type="text"
                          placeholder="Cari nama, SKU, produk, HS Code..."
                          value={sparepartSearch}
                          onChange={(e) => { setSparepartSearch(e.target.value); setSparepartPage(1); }}
                          className="w-full pl-9 pr-8 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold focus:outline-none focus:border-green-500 focus:bg-white transition"
                        />
                        {sparepartSearch && (
                          <button type="button" aria-label="Reset" onClick={() => { setSparepartSearch(''); setSparepartPage(1); }} className="absolute right-2.5 top-1/2 -translate-y-1/2 text-gray-400 hover:text-black cursor-pointer">
                            <X size={13} />
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                </div>

                {/* Collapsible Add form */}
                {showAddForm && (
                  <div className="bg-white p-6 rounded-2xl border-2 border-green-500/30 shadow-md animate-in fade-in slide-in-from-top-2 duration-150">
                    <div className="flex items-center justify-between mb-4">
                      <h3 className="text-sm font-bold uppercase tracking-widest flex items-center gap-2 text-black">
                        <Plus size={16} className="text-green-600" /> Tambah Sparepart Baru
                      </h3>
                      <button aria-label="Tutup" type="button" onClick={() => setShowAddForm(false)} className="text-gray-400 hover:text-black p-1 rounded-lg">
                        <X size={16} />
                      </button>
                    </div>
                    <form onSubmit={handleAddSparepart} className="grid grid-cols-2 md:grid-cols-4 gap-3">
                      <select value={newSparepart.brand} onChange={e => setNewSparepart({ ...newSparepart, brand: e.target.value, productId: '' })} className="px-4 py-3 bg-gray-50 border border-gray-200 rounded-xl text-xs font-bold focus:outline-none focus:border-green-500">
                        <option value="">-- Brand --</option>
                        {brands.map(b => <option key={b.id} value={b.name}>{b.name}</option>)}
                      </select>
                      <input required type="text" placeholder="Nama Komponen (Cth: LCD Panel)" value={newSparepart.name} onChange={e => setNewSparepart({ ...newSparepart, name: e.target.value })} className="px-4 py-3 bg-gray-50 border border-gray-200 rounded-xl text-xs font-bold focus:outline-none focus:border-green-500" />
                      <input type="text" placeholder="No. Part / SKU (Opsional)" value={newSparepart.partNumber} onChange={e => setNewSparepart({ ...newSparepart, partNumber: e.target.value })} className="px-4 py-3 bg-gray-50 border border-gray-200 rounded-xl text-xs font-mono font-bold focus:outline-none focus:border-green-500" />
                      <select value={newSparepart.productId} onChange={e => {
                        const prod = serviceProducts.find(sp => sp.id === e.target.value);
                        setNewSparepart({ ...newSparepart, productId: e.target.value, category: prod?.category || newSparepart.category });
                      }} className="px-4 py-3 bg-gray-50 border border-gray-200 rounded-xl text-xs font-bold focus:outline-none focus:border-green-500">
                        <option value="">-- Untuk Produk Apa? (Opsional) --</option>
                        {productsForBrand(newSparepart.brand, newSparepart.productId).map(sp => (
                          <option key={sp.id} value={sp.id}>{sp.name}</option>
                        ))}
                      </select>
                      <select value={newSparepart.category} onChange={e => setNewSparepart({ ...newSparepart, category: e.target.value })} className="px-4 py-3 bg-gray-50 border border-gray-200 rounded-xl text-xs font-bold focus:outline-none focus:border-green-500">
                        <option value="">-- Kategori (CE / PRO) --</option>
                        <option value="CE">CE</option>
                        <option value="PRO">PRO</option>
                        <option value="Breville">Breville</option>
                      </select>
                      <select value={newSparepart.defaultCoaId} onChange={e => setNewSparepart({ ...newSparepart, defaultCoaId: e.target.value })} className="px-4 py-3 bg-gray-50 border border-gray-200 rounded-xl text-xs font-bold focus:outline-none focus:border-green-500">
                        <option value="">-- COA (Opsional) --</option>
                        {coaList.map(c => <option key={c.id} value={c.id}>{c.code} — {c.name}</option>)}
                      </select>
                      <input type="number" min="0" placeholder="Modal Rp (Opsional)" value={newSparepart.costPrice} onChange={e => setNewSparepart({ ...newSparepart, costPrice: e.target.value })} className="px-4 py-3 bg-gray-50 border border-gray-200 rounded-xl text-xs font-mono font-bold focus:outline-none focus:border-green-500" />
                      <input type="number" min="0" placeholder="Harga Jual Rp (Opsional)" value={newSparepart.price} onChange={e => setNewSparepart({ ...newSparepart, price: e.target.value })} className="px-4 py-3 bg-gray-50 border border-gray-200 rounded-xl text-xs font-mono font-bold focus:outline-none focus:border-green-500" />
                      <input type="text" placeholder="HS Code (Manual, Opsional)" value={newSparepart.hsCode} onChange={e => setNewSparepart({ ...newSparepart, hsCode: e.target.value })} className="px-4 py-3 bg-gray-50 border border-gray-200 rounded-xl text-xs font-mono font-bold focus:outline-none focus:border-green-500" />
                      <div className="col-span-2 md:col-span-3 flex flex-wrap items-center gap-3">
                        <label className="flex items-center gap-2 px-4 py-2.5 bg-blue-50 border border-blue-200 rounded-xl text-[11px] font-bold text-blue-700 cursor-pointer select-none">
                          <input type="checkbox" checked={newSparepart.unlimited} onChange={e => setNewSparepart({ ...newSparepart, unlimited: e.target.checked })} className="accent-blue-600" />
                          <InfinityIcon size={14} /> Stok Unlimited
                        </label>
                        {!newSparepart.unlimited && (
                          <input type="number" min="0" placeholder="Stok" value={newSparepart.stock} onChange={e => setNewSparepart({ ...newSparepart, stock: e.target.value })} className="w-28 px-4 py-2.5 bg-gray-50 border border-gray-200 rounded-xl text-xs font-bold focus:outline-none focus:border-green-500" />
                        )}
                        <div className="ml-auto flex items-center gap-2">
                          <button type="button" onClick={() => setShowAddForm(false)} className="px-4 py-2.5 rounded-xl font-bold text-xs text-gray-500 hover:bg-gray-100 transition">
                            Batal
                          </button>
                          <button type="submit" className="bg-green-600 text-white px-5 py-2.5 rounded-xl font-bold text-xs hover:bg-green-700 transition flex items-center gap-1.5 whitespace-nowrap shadow-xs">
                            <Plus size={14} /> Simpan Sparepart
                          </button>
                        </div>
                      </div>
                    </form>
                  </div>
                )}

                {/* Collapsible Bulk import */}
                {showImportBox && (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4 animate-in fade-in slide-in-from-top-2 duration-150">
                    <div className="bg-green-50 border border-green-200 p-4 rounded-2xl flex flex-col justify-between gap-3">
                      <div>
                        <h3 className="text-xs font-bold text-green-800 mb-1">Bulk Import CSV / Excel Sederhana</h3>
                        <p className="text-[10px] text-green-700 font-medium">Format 4 kolom: <b>Nama Item, Brand, Product ID, Stock</b> · kosongkan Stock = Unlimited</p>
                      </div>
                      <input type="file" accept=".csv,.xlsx" ref={sparepartImportRef} onChange={handleBulkImportSpareparts} className="hidden" />
                      <button onClick={() => sparepartImportRef.current?.click()} className="bg-white border border-green-300 text-green-700 py-2 px-4 rounded-xl text-xs font-bold hover:bg-green-100 transition flex items-center justify-center gap-2 w-fit">
                        <Upload size={14} /> Upload CSV / Sederhana
                      </button>
                    </div>

                    <div className="bg-blue-50 border border-blue-200 p-4 rounded-2xl flex flex-col justify-between gap-3">
                      <div>
                        <h3 className="text-xs font-bold text-blue-800 mb-1 flex items-center gap-1.5"><FileSpreadsheet size={14} /> Import Stok Excel per-Brand (Master)</h3>
                        <p className="text-[10px] text-blue-700 font-medium">1 file Excel, nama tiap sheet = Brand. Kolom: <b>No. Part, Description, Related Product, Saldo</b>. Otomatis update stok real.</p>
                      </div>
                      <input type="file" accept=".xlsx,.xls" ref={stockXlsxImportRef} onChange={handleImportStockXlsx} className="hidden" />
                      <button disabled={isImportingStock} onClick={() => stockXlsxImportRef.current?.click()} className="bg-white border border-blue-300 text-blue-700 py-2 px-4 rounded-xl text-xs font-bold hover:bg-blue-100 transition flex items-center justify-center gap-2 w-fit disabled:opacity-50">
                        <Upload size={14} /> {isImportingStock ? 'Memproses...' : 'Upload Excel per-Brand'}
                      </button>
                    </div>
                  </div>
                )}

                {/* Table */}
                <div className="bg-white border border-slate-200/80 rounded-2xl overflow-hidden shadow-xs">
                  <div className="p-4 border-b border-gray-100 bg-gray-50 flex items-center justify-between flex-wrap gap-2">
                    <div className="flex items-center gap-2">
                      <h3 className="text-xs font-bold text-gray-700">Daftar Sparepart ({filteredSpareparts.length} item)</h3>
                      <span className="text-[11px] text-gray-400 font-medium hidden sm:inline">
                        · Klik nama sparepart untuk lihat riwayat PO &amp; tanggal kedatangan
                      </span>
                    </div>
                    {(sparepartBrandFilter !== 'All' || sparepartCategoryFilter !== 'All' || sparepartStockFilter !== 'ALL' || sparepartSearch) && (
                      <button
                        type="button"
                        onClick={() => {
                          setSparepartBrandFilter('All');
                          setSparepartCategoryFilter('All');
                          setSparepartStockFilter('ALL');
                          setSparepartSearch('');
                        }}
                        className="text-[11px] font-bold text-rose-600 hover:text-rose-800 underline cursor-pointer"
                      >
                        Reset Filter
                      </button>
                    )}
                  </div>
                  <div className="overflow-x-auto custom-scrollbar">
                    <table className="w-full min-w-[1120px] text-left border-collapse">
                      <thead className="bg-slate-50 border-b border-slate-200 sticky top-0 text-[11px] font-bold uppercase tracking-wider text-slate-500">
                        <tr>
                          <th className="p-4">Nama Item &amp; SKU</th>
                          <th className="p-4">Brand</th>
                          <th className="p-4">Related Produk</th>
                          <th className="p-4 text-center">Kategori</th>
                          <th className="p-4">COA / HS Code</th>
                          <th className="p-4 text-right">Modal / Jual</th>
                          <th className="p-4 text-center">Stok &amp; Info PO</th>
                          <th className="p-4 text-center">Aksi</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {paginatedSpareparts.map(p => {
                          const cat = getPartCategory(p);
                          const poSum = poSummaryByPart.get(p.id);
                          const relName = p.productId ? getProductName(p.productId) : (p.relatedProduct || '');

                          return (
                            <tr key={p.id} className="hover:bg-slate-50/70 transition">
                              {editingSparepart === p.id ? (
                                <>
                                  <td className="p-3 space-y-1.5">
                                    <input value={editValues.name} onChange={e => setEditValues({ ...editValues, name: e.target.value })} className="w-full px-3 py-2 border border-green-400 rounded-lg text-xs font-bold focus:outline-none" />
                                    <input value={editValues.partNumber} onChange={e => setEditValues({ ...editValues, partNumber: e.target.value })} placeholder="No. Part / SKU" className="w-full px-3 py-1.5 border border-green-400 rounded-lg text-[11px] font-bold font-mono focus:outline-none" />
                                  </td>
                                  <td className="p-3 text-xs text-gray-500 font-bold align-top">{p.brand}</td>
                                  <td className="p-3 align-top">
                                    <select value={editValues.productId} onChange={e => {
                                      const prod = serviceProducts.find(sp => sp.id === e.target.value);
                                      setEditValues({ ...editValues, productId: e.target.value, category: prod?.category || editValues.category });
                                    }} className="w-full px-3 py-2 border border-green-400 rounded-lg text-xs font-bold focus:outline-none">
                                      <option value="">-- Semua Produk (General) --</option>
                                      {productsForBrand(p.brand && p.brand !== 'General' ? p.brand : '', editValues.productId).map(sp => (
                                        <option key={sp.id} value={sp.id}>{sp.name}</option>
                                      ))}
                                    </select>
                                  </td>
                                  <td className="p-3 align-top">
                                    <select value={editValues.category} onChange={e => setEditValues({ ...editValues, category: e.target.value })} className="w-full px-2.5 py-2 border border-green-400 rounded-lg text-xs font-bold focus:outline-none">
                                      <option value="">—</option>
                                      <option value="CE">CE</option>
                                      <option value="PRO">PRO</option>
                                      <option value="Breville">Breville</option>
                                    </select>
                                  </td>
                                  <td className="p-3 space-y-1.5 align-top">
                                    <select value={editValues.defaultCoaId} onChange={e => setEditValues({ ...editValues, defaultCoaId: e.target.value })} className="w-full px-2.5 py-1.5 border border-green-400 rounded-lg text-xs font-bold focus:outline-none">
                                      <option value="">-- COA --</option>
                                      {coaList.map(c => <option key={c.id} value={c.id}>{c.code}</option>)}
                                    </select>
                                    <input value={editValues.hsCode} onChange={e => setEditValues({ ...editValues, hsCode: e.target.value })} placeholder="HS Code" className="w-full px-2.5 py-1.5 border border-green-400 rounded-lg text-[11px] font-mono font-bold focus:outline-none" />
                                  </td>
                                  <td className="p-3 space-y-1.5 align-top">
                                    <input type="number" min="0" placeholder="Modal" value={editValues.costPrice} onChange={e => setEditValues({ ...editValues, costPrice: e.target.value })} className="w-28 px-2.5 py-1.5 border border-green-400 rounded-lg text-[11px] font-mono font-bold text-right focus:outline-none block ml-auto" />
                                    <input type="number" min="0" placeholder="Harga Jual" value={editValues.price} onChange={e => setEditValues({ ...editValues, price: e.target.value })} className="w-28 px-2.5 py-1.5 border border-green-400 rounded-lg text-xs font-mono font-bold text-right focus:outline-none block ml-auto" />
                                  </td>
                                  <td className="p-3 align-top">
                                    <div className="flex flex-col items-center gap-1.5">
                                      <label className="flex items-center gap-1.5 text-[10px] font-bold text-blue-700 cursor-pointer select-none whitespace-nowrap">
                                        <input type="checkbox" checked={editValues.unlimited} onChange={e => setEditValues({ ...editValues, unlimited: e.target.checked })} className="accent-blue-600" /> Unlimited
                                      </label>
                                      {!editValues.unlimited && (
                                        <input type="number" min="0" value={editValues.stock} onChange={e => setEditValues({ ...editValues, stock: e.target.value })} className="w-20 px-3 py-2 border border-green-400 rounded-lg text-xs font-bold text-center focus:outline-none mx-auto block" />
                                      )}
                                    </div>
                                  </td>
                                  <td className="p-3 text-center align-top">
                                    <div className="flex items-center justify-center gap-1.5">
                                      <button onClick={() => handleSaveEdit(p.id)} className="p-2 bg-green-600 text-white rounded-lg hover:bg-green-700 transition cursor-pointer"><CheckIcon size={14} /></button>
                                      <button onClick={() => setEditingSparepart(null)} className="p-2 bg-gray-100 text-gray-500 rounded-lg hover:bg-gray-200 transition cursor-pointer"><XIcon size={14} /></button>
                                    </div>
                                  </td>
                                </>
                              ) : (
                                <>
                                  <td
                                    onClick={() => setDetailPartModal(p)}
                                    className="p-4 cursor-pointer group align-top"
                                    title="Klik untuk lihat riwayat PO & kedatangan sparepart ini"
                                  >
                                    <p className="font-bold text-sm text-black group-hover:text-blue-600 transition">
                                      {p.name}
                                    </p>
                                    <div className="flex items-center gap-1.5 mt-1 flex-wrap">
                                      {p.partNumber ? (
                                        <span className="text-[11px] font-mono font-bold text-slate-600 bg-slate-100 border border-slate-200 px-1.5 py-0.5 rounded">
                                          {p.partNumber}
                                        </span>
                                      ) : (
                                        <span className="text-[10px] text-gray-300">Tanpa SKU</span>
                                      )}
                                      {poSum && poSum.poCount > 0 && (
                                        <span className="text-[10px] font-bold text-amber-800 bg-amber-50 border border-amber-200 px-1.5 py-0.5 rounded">
                                          {poSum.poCount}x PO
                                        </span>
                                      )}
                                    </div>
                                  </td>
                                  <td className="p-4 align-top">
                                    {p.brand && p.brand !== 'General' ? (
                                      <span className="bg-gray-100 text-gray-700 px-2 py-1 rounded border border-gray-200 text-xs font-bold">{p.brand}</span>
                                    ) : (
                                      <span className="text-[10px] text-gray-400 font-medium">General</span>
                                    )}
                                  </td>
                                  <td className="p-4 text-xs font-bold text-indigo-700 align-top max-w-[200px]">
                                    {relName || <span className="text-gray-300 font-normal">—</span>}
                                  </td>
                                  <td className="p-4 text-center align-top whitespace-nowrap">
                                    {cat ? (
                                      <span className={`text-[11px] font-bold px-2.5 py-1 rounded-lg border ${cat === 'PRO' ? 'bg-purple-50 border-purple-200 text-purple-700' : cat === 'CE' ? 'bg-blue-50 border-blue-200 text-blue-700' : 'bg-amber-50 border-amber-200 text-amber-800'}`}>
                                        {cat}
                                      </span>
                                    ) : (
                                      <span className="text-gray-300 text-xs">—</span>
                                    )}
                                  </td>
                                  <td className="p-4 align-top whitespace-nowrap">
                                    <div className="space-y-1">
                                      <p className="text-[11px] font-bold text-gray-600">
                                        {p.defaultCoaId ? (coaList.find(c => c.id === p.defaultCoaId)?.code || '—') : <span className="text-gray-300">—</span>}
                                      </p>
                                      {p.hsCode && (
                                        <span className="inline-block font-mono text-[10px] font-bold text-slate-600 bg-slate-100 border border-slate-200 px-1.5 py-0.5 rounded">
                                          HS: {p.hsCode}
                                        </span>
                                      )}
                                    </div>
                                  </td>
                                  <td className="p-4 text-right align-top whitespace-nowrap">
                                    <div className="space-y-0.5">
                                      <p className="text-xs font-mono font-bold text-black">
                                        {p.price ? `Rp ${Number(p.price).toLocaleString('id-ID')}` : <span className="text-gray-300 font-sans font-normal">—</span>}
                                      </p>
                                      {p.costPrice > 0 && (
                                        <p className="text-[10px] font-mono text-slate-400">
                                          Modal: Rp {Number(p.costPrice).toLocaleString('id-ID')}
                                        </p>
                                      )}
                                    </div>
                                  </td>
                                  <td className="p-4 align-top">
                                    {p.unlimitedStock ? (
                                      <div className="flex flex-col items-center gap-1">
                                        <span className="flex items-center gap-1 text-xs font-bold text-blue-600 bg-blue-50 border border-blue-200 px-2 py-1 rounded-full whitespace-nowrap">
                                          <InfinityIcon size={11} /> Unlimited
                                        </span>
                                      </div>
                                    ) : (
                                      <div className="flex flex-col items-center gap-1.5">
                                        <div className="flex items-center justify-center gap-2">
                                          <button aria-label="Kurangi stok" onClick={() => handleAdjustStock(p.id, p.stock ?? 0, -1)} className="w-7 h-7 bg-gray-100 rounded-lg flex items-center justify-center hover:bg-gray-200 transition text-gray-600 cursor-pointer"><ChevronDown size={14} /></button>
                                          <span className={`font-bold text-lg w-8 text-center ${(p.stock ?? 0) === 0 ? 'text-red-600' : (p.stock ?? 0) <= 3 ? 'text-amber-600' : 'text-green-600'}`}>{p.stock ?? 0}</span>
                                          <button aria-label="Tambah stok" onClick={() => handleAdjustStock(p.id, p.stock ?? 0, 1)} className="w-7 h-7 bg-gray-100 rounded-lg flex items-center justify-center hover:bg-gray-200 transition text-gray-600 cursor-pointer"><ChevronUp size={14} /></button>
                                        </div>
                                        {(p.stock ?? 0) <= 3 && (
                                          <span className="bg-amber-50 border border-amber-200 text-amber-700 text-[10px] font-bold px-1.5 py-0.5 rounded-md">
                                            {(p.stock ?? 0) === 0 ? 'Habis' : 'Low Stock'}
                                          </span>
                                        )}
                                      </div>
                                    )}
                                    {poSum && poSum.onOrderQty > 0 && (
                                      <button
                                        type="button"
                                        onClick={() => setDetailPartModal(p)}
                                        className="mt-1.5 mx-auto block text-[10px] font-bold bg-blue-50 text-blue-700 border border-blue-200 px-2 py-0.5 rounded-md whitespace-nowrap hover:bg-blue-100 cursor-pointer"
                                      >
                                        On Order +{poSum.onOrderQty}
                                      </button>
                                    )}
                                    {poSum && poSum.latestArrivalDate && (
                                      <button
                                        type="button"
                                        onClick={() => setDetailPartModal(p)}
                                        className="mt-1 mx-auto block text-[10px] font-medium text-emerald-700 hover:underline whitespace-nowrap cursor-pointer"
                                        title="Klik untuk lihat detail kedatangan PO"
                                      >
                                        Tiba: {formatDateShortID(poSum.latestArrivalDate)} ({poSum.latestArrivalPo})
                                      </button>
                                    )}
                                  </td>
                                  <td className="p-4 text-center align-top">
                                    <div className="flex items-center justify-center gap-1.5">
                                      <button
                                        type="button"
                                        onClick={() => setDetailPartModal(p)}
                                        className="p-2 bg-slate-100 rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-200 transition text-xs font-bold whitespace-nowrap px-2.5 flex items-center gap-1 cursor-pointer"
                                        title="Lihat Riwayat PO & Tanggal Kedatangan"
                                      >
                                        <FileText size={12} /> PO
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => {
                                          setPartCustomerModal({ id: p.id, name: p.name, partNumber: p.partNumber, brand: p.brand });
                                          setPartCustomerSearch('');
                                        }}
                                        className="p-2 bg-indigo-50 rounded-lg border border-indigo-200 text-indigo-700 hover:bg-indigo-100 transition text-xs font-bold whitespace-nowrap px-2.5 flex items-center gap-1 cursor-pointer"
                                        title="Lihat Siapa Saja Customer yang Pernah Pakai Part Ini"
                                      >
                                        <Users size={12} /> Customer
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => handleOpenPOModal(p)}
                                        className="p-2 bg-amber-50 rounded-lg border border-amber-200 text-amber-700 hover:bg-amber-100 transition text-xs font-bold whitespace-nowrap px-2.5 cursor-pointer"
                                        title="Buat PO Restock Baru"
                                      >
                                        Order
                                      </button>
                                      <button onClick={() => handleStartEdit(p)} className="p-2 bg-white rounded-lg border border-gray-200 text-gray-500 hover:text-black hover:border-black transition cursor-pointer"><Edit2 size={14} /></button>
                                      <button aria-label="Hapus" onClick={() => handleDeleteMaster('spareparts', p.id, p.name)} className="text-red-400 hover:text-red-600 p-2 bg-white rounded-lg border border-gray-100 transition cursor-pointer"><Trash2 size={14} /></button>
                                    </div>
                                  </td>
                                </>
                              )}
                            </tr>
                          );
                        })}
                        {filteredSpareparts.length === 0 && (
                          <tr>
                            <td colSpan={8} className="p-12 text-center">
                              <p className="text-sm font-bold text-gray-400 uppercase tracking-widest">Tidak ada sparepart yang cocok</p>
                            </td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                  <TablePagination
                    currentPage={safeSparepartPage}
                    totalPages={totalSparepartPages}
                    totalItems={filteredSpareparts.length}
                    pageSize={sparepartPageSize}
                    pageSizeOptions={[15, 20, 50, 100]}
                    onPageChange={setSparepartPage}
                    onPageSizeChange={(size) => { setSparepartPageSize(size); setSparepartPage(1); }}
                    itemLabel="sparepart"
                  />
                </div>
              </div>
            )}

            {/* PO SPAREPART */}
            {sparepartTab === 'po' && (
              <SparepartPOPanel
                key={poPanelKey}
                pos={sparepartPOs}
                spareparts={spareparts}
                serviceProducts={serviceProducts}
                brands={brands}
                currentUserLabel={auth.currentUser?.displayName || auth.currentUser?.email || 'Gudang'}
                prefillSparepart={poPrefill}
                initialSearch={poInitialSearch}
                onClearPrefill={() => {
                  setPoPrefill(null);
                  onClearPrefillPO?.();
                }}
                onRefreshPOs={fetchPOsFallback}
              />
            )}

            {/* HISTORY */}
            {sparepartTab === 'history' && (() => {
              const q = usageLogSearch.toLowerCase().trim();
              const filteredLogs = usageLog.filter(log => {
                const src = log.source || (log.ticketId ? 'SERVICE_TICKET' : 'OTHER');
                if (usageSourceFilter !== 'ALL' && src !== usageSourceFilter) return false;
                if (!q) return true;
                const matchPart = log.sparepartName?.toLowerCase().includes(q);
                const matchPN = log.partNumber?.toLowerCase().includes(q);
                const matchPO = log.poNumber?.toLowerCase().includes(q);
                const matchTicket = log.ticketId?.toLowerCase().includes(q);
                const matchCust = log.customerName?.toLowerCase().includes(q);
                const matchProd = log.productName?.toLowerCase().includes(q);
                const matchStore = log.storeName?.toLowerCase().includes(q);
                const matchUsedBy = (log.technicianName || log.usedBy)?.toLowerCase().includes(q);
                const matchAppr = log.approvedBy?.toLowerCase().includes(q);
                const matchNote = log.note?.toLowerCase().includes(q);
                return matchPart || matchPN || matchPO || matchTicket || matchCust || matchProd || matchStore || matchUsedBy || matchAppr || matchNote;
              });
              const totalLogPages = Math.max(1, Math.ceil(filteredLogs.length / usageLogPageSize));
              const safeLogPage = Math.min(usageLogPage, totalLogPages);
              const pagedLogs = filteredLogs.slice(
                (safeLogPage - 1) * usageLogPageSize,
                safeLogPage * usageLogPageSize
              );

              return (
                <div className="bg-white border border-slate-200/80 rounded-2xl overflow-hidden shadow-xs space-y-0">
                  <div className="p-4 sm:p-5 border-b border-gray-100 bg-gray-50/70 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div>
                      <h3 className="text-sm font-bold uppercase tracking-widest flex items-center gap-2">
                        <History size={16} className="text-green-600" /> Riwayat Mutasi &amp; Pemakaian Sparepart ({filteredLogs.length})
                      </h3>
                      <p className="text-[11px] text-gray-500 mt-0.5">
                        Log lengkap pemakaian teknisi di tiket, request toko, pinjaman konsinyasi, dan restock / kedatangan PO gudang.
                      </p>
                    </div>

                    {/* Filter & Search Bar */}
                    <div className="flex items-center gap-2 flex-wrap">
                      <select
                        value={usageSourceFilter}
                        onChange={e => { setUsageSourceFilter(e.target.value); setUsageLogPage(1); }}
                        className="bg-white border border-gray-200 rounded-xl px-3 py-2 text-xs font-bold text-gray-700 focus:outline-none focus:ring-2 focus:ring-black cursor-pointer"
                      >
                        <option value="ALL">Semua Sumber</option>
                        <option value="SERVICE_TICKET">Tiket Servis</option>
                        <option value="STORE_REQUEST">Request Toko</option>
                        <option value="STORE_LOAN">Pinjaman Toko</option>
                        <option value="STORE_LOAN_RETURN">Retur Toko</option>
                        <option value="WAREHOUSE_RESTOCK">Restock / PO Masuk</option>
                      </select>

                      <div className="relative">
                        <Search size={13} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
                        <input
                          type="text"
                          placeholder="Cari part, SKU, No. PO, tiket, customer..."
                          value={usageLogSearch}
                          onChange={e => { setUsageLogSearch(e.target.value); setUsageLogPage(1); }}
                          className="bg-white border border-gray-200 pl-8 pr-7 py-2 rounded-xl text-xs font-bold text-black focus:outline-none focus:ring-2 focus:ring-black placeholder:text-gray-400 w-56 sm:w-72"
                        />
                        {usageLogSearch && (
                          <button aria-label="Tutup" onClick={() => { setUsageLogSearch(''); setUsageLogPage(1); }} className="absolute right-2 top-1/2 -translate-y-1/2 text-gray-400 hover:text-black cursor-pointer">
                            <X size={12} />
                          </button>
                        )}
                      </div>
                    </div>
                  </div>

                  {filteredLogs.length === 0 ? (
                    <div className="p-12 text-center">
                      <History size={32} className="text-gray-200 mx-auto mb-3" />
                      <p className="text-sm font-bold text-gray-400 uppercase tracking-widest">
                        {usageLogSearch || usageSourceFilter !== 'ALL' ? 'Tidak ada riwayat yang cocok dengan filter' : 'Belum ada riwayat pemakaian'}
                      </p>
                      <p className="text-xs text-gray-400 mt-1">Log tercatat otomatis setiap kali sparepart di-ACC, dipinjamkan, atau direstock.</p>
                    </div>
                  ) : (
                    <>
                      <div className="overflow-x-auto">
                        <table className="w-full text-left border-collapse text-xs">
                          <thead className="bg-gray-50 border-b border-gray-100 text-xs font-bold text-gray-400 select-none">
                            <tr>
                              <th className="p-3.5">Waktu</th>
                              <th className="p-3.5">Sumber Alur</th>
                              <th className="p-3.5">Sparepart</th>
                              <th className="p-3.5">Referensi / Keperluan</th>
                              <th className="p-3.5">Customer / Toko</th>
                              <th className="p-3.5">Teknisi / Pemohon</th>
                              <th className="p-3.5">Admin ACC</th>
                              <th className="p-3.5 text-center">Qty</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-gray-100">
                            {pagedLogs.map(log => {
                              const src = log.source || (log.ticketId ? 'SERVICE_TICKET' : 'OTHER');
                              const isRestock = src === 'WAREHOUSE_RESTOCK' || src === 'STORE_LOAN_RETURN';

                              return (
                                <tr key={log.id} className="hover:bg-gray-50/60 transition">
                                  <td className="p-3.5 text-gray-500 font-medium whitespace-nowrap text-[11px]">
                                    {log.usedAt?.toDate
                                      ? log.usedAt.toDate().toLocaleDateString('id-ID', { day: '2-digit', month: 'short', year: 'numeric' })
                                      : '—'}
                                    {log.usedAt?.toDate && (
                                      <span className="block text-[10px] text-gray-400">
                                        {log.usedAt.toDate().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })}
                                      </span>
                                    )}
                                  </td>

                                  {/* SUMBER / ALUR */}
                                  <td className="p-3.5 whitespace-nowrap">
                                    {src === 'SERVICE_TICKET' && (
                                      <span className="inline-block px-2 py-0.5 rounded text-xs font-bold bg-purple-100 text-purple-700">
                                        Tiket Servis
                                      </span>
                                    )}
                                    {src === 'STORE_REQUEST' && (
                                      <span className="inline-block px-2 py-0.5 rounded text-xs font-bold bg-blue-100 text-blue-700">
                                        Request Toko
                                      </span>
                                    )}
                                    {src === 'STORE_LOAN' && (
                                      <span className="inline-block px-2 py-0.5 rounded text-xs font-bold bg-amber-100 text-amber-800">
                                        Pinjaman Toko
                                      </span>
                                    )}
                                    {src === 'STORE_LOAN_RETURN' && (
                                      <span className="inline-block px-2 py-0.5 rounded text-xs font-bold bg-cyan-100 text-cyan-800">
                                        Retur Toko
                                      </span>
                                    )}
                                    {src === 'WAREHOUSE_RESTOCK' && (
                                      <span className="inline-block px-2 py-0.5 rounded text-xs font-bold bg-emerald-100 text-emerald-800">
                                        {log.poNumber ? 'PO Masuk' : 'Restock'}
                                      </span>
                                    )}
                                    {src === 'OTHER' && (
                                      <span className="inline-block px-2 py-0.5 rounded text-xs font-bold bg-gray-100 text-gray-700">
                                        Lainnya
                                      </span>
                                    )}
                                  </td>

                                  {/* SPAREPART */}
                                  <td className="p-3.5">
                                    <p className="font-bold text-black">{log.sparepartName}</p>
                                    <div className="flex items-center gap-1.5 flex-wrap">
                                      {log.partNumber && <span className="text-[10px] font-mono text-gray-500">{log.partNumber}</span>}
                                      {log.brand && <span className="text-[10px] text-gray-400">{log.brand}</span>}
                                    </div>
                                  </td>

                                  {/* REFERENSI / KEPERLUAN */}
                                  <td className="p-3.5 min-w-[150px]">
                                    <div className="flex items-center gap-1.5 flex-wrap mb-0.5">
                                      {log.ticketId && (
                                        <span className="bg-gray-100 font-mono border border-gray-200 text-gray-700 px-1.5 py-0.5 rounded text-xs font-bold inline-block">
                                          {log.ticketId}
                                        </span>
                                      )}
                                      {log.poNumber && (
                                        <span className="bg-amber-50 font-mono border border-amber-200 text-amber-800 px-1.5 py-0.5 rounded text-xs font-bold inline-block">
                                          PO {log.poNumber}
                                        </span>
                                      )}
                                    </div>
                                    {log.productName && <p className="text-xs text-gray-700 font-medium">{log.productName}</p>}
                                    {log.serialNumber && <p className="text-[10px] font-mono text-gray-400">SN: {log.serialNumber}</p>}
                                    {log.note && <p className="text-[10px] text-gray-500 italic mt-0.5">{log.note}</p>}
                                  </td>

                                  {/* CUSTOMER / TOKO */}
                                  <td className="p-3.5 whitespace-nowrap">
                                    <p className="font-bold text-gray-800">{log.customerName || log.storeName || log.supplier || '—'}</p>
                                  </td>

                                  {/* TEKNISI / PEMOHON */}
                                  <td className="p-3.5 whitespace-nowrap">
                                    <span className="font-bold text-gray-700">{log.technicianName || log.usedBy || '—'}</span>
                                  </td>

                                  {/* ADMIN ACC (WAREHOUSE) */}
                                  <td className="p-3.5 whitespace-nowrap">
                                    <span className="text-[11px] font-mono text-gray-600 bg-gray-50 border border-gray-100 px-1.5 py-0.5 rounded">
                                      {log.approvedBy || 'System'}
                                    </span>
                                  </td>

                                  {/* QTY */}
                                  <td className="p-3.5 text-center whitespace-nowrap">
                                    <span className={`font-mono font-bold ${isRestock ? 'text-blue-600' : 'text-emerald-700'}`}>
                                      {isRestock ? `+${log.quantity ?? 1}` : `-${log.quantity ?? 1}`}
                                    </span>
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                      <TablePagination
                        currentPage={safeLogPage}
                        totalPages={totalLogPages}
                        totalItems={filteredLogs.length}
                        pageSize={usageLogPageSize}
                        pageSizeOptions={[15, 25, 50, 100]}
                        onPageChange={setUsageLogPage}
                        onPageSizeChange={(size) => { setUsageLogPageSize(size); setUsageLogPage(1); }}
                        itemLabel="mutasi"
                      />
                    </>
                  )}
                </div>
              );
            })()}

            {/* CHART OF ACCOUNTS */}
            {sparepartTab === 'coa' && (
              <div className="space-y-6">
                <div className="bg-white p-6 rounded-2xl border border-gray-100">
                  <h3 className="text-sm font-bold uppercase tracking-widest mb-4 flex items-center gap-2"><Plus size={16} className="text-green-600" /> Tambah Akun COA</h3>
                  <form onSubmit={handleAddCoa} className="grid grid-cols-1 md:grid-cols-4 gap-3">
                    <input required type="text" placeholder="Kode Akun (Cth: 5100)" value={newCoa.code} onChange={e => setNewCoa({ ...newCoa, code: e.target.value })} className="px-4 py-3 bg-gray-50 border border-gray-200 rounded-xl text-xs font-bold focus:outline-none focus:border-green-500" />
                    <input required type="text" placeholder="Nama Akun (Cth: Beban Sparepart Servis)" value={newCoa.name} onChange={e => setNewCoa({ ...newCoa, name: e.target.value })} className="md:col-span-2 px-4 py-3 bg-gray-50 border border-gray-200 rounded-xl text-xs font-bold focus:outline-none focus:border-green-500" />
                    <button type="submit" className="bg-green-600 text-white px-5 py-3 rounded-xl font-bold text-xs hover:bg-green-700 transition flex items-center justify-center gap-1.5">
                      <Plus size={14} /> Tambah Akun
                    </button>
                  </form>
                </div>

                <div className="bg-white border border-gray-100 rounded-2xl overflow-hidden">
                  <div className="p-5 border-b border-gray-100 bg-gray-50">
                    <h3 className="text-sm font-bold uppercase tracking-widest flex items-center gap-2"><Landmark size={16} className="text-green-600" /> Daftar Chart of Accounts ({coaList.length})</h3>
                  </div>
                  {coaList.length === 0 ? (
                    <div className="p-12 text-center">
                      <Landmark size={32} className="text-gray-200 mx-auto mb-3" />
                      <p className="text-sm font-bold text-gray-400 uppercase tracking-widest">Belum ada akun COA</p>
                      <p className="text-xs text-gray-400 mt-1">Akun COA dipakai saat mengajukan harga perbaikan ke pelanggan</p>
                    </div>
                  ) : (
                    <table className="w-full text-left border-collapse">
                      <thead className="bg-gray-50 border-b border-gray-100">
                        <tr>
                          <th className="p-4 text-xs font-bold text-gray-400 w-32">Kode</th>
                          <th className="p-4 text-xs font-bold text-gray-400">Nama Akun</th>
                          <th className="p-4 text-center text-xs font-bold text-gray-400 w-24">Aksi</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-gray-50">
                        {[...coaList].sort((a, b) => (a.code || '').localeCompare(b.code || '')).map(c => (
                          <tr key={c.id} className="hover:bg-gray-50/50 transition">
                            <td className="p-4 font-bold text-sm text-black">{c.code}</td>
                            <td className="p-4 text-xs font-bold text-gray-700">{c.name}</td>
                            <td className="p-4 text-center">
                              <button aria-label="Hapus" onClick={() => handleDeleteMaster('chart_of_accounts', c.id, `${c.code} — ${c.name}`)} className="text-red-400 hover:text-red-600 p-2 bg-white rounded-lg border border-gray-100 transition"><Trash2 size={14} /></button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Modal: Detail & Riwayat PO + Kedatangan Sparepart (saat item di Daftar Sparepart diklik) */}
      {detailPartModal && (
        <SparepartDetailModal
          sparepart={detailPartModal}
          serviceProducts={serviceProducts}
          pos={sparepartPOs}
          onClose={() => setDetailPartModal(null)}
          onCreatePO={sp => handleOpenPOModal(sp)}
          onOpenCustomers={sp => {
            setPartCustomerModal({ id: sp.id, name: sp.name || '', partNumber: sp.partNumber, brand: sp.brand });
            setPartCustomerSearch('');
          }}
          onJumpToPO={poNum => {
            setPoPrefill(null);
            setPoInitialSearch(poNum);
            setPoPanelKey(k => k + 1);
            setSparepartTab('po');
          }}
        />
      )}

      {/* Modal: Riwayat Customer Pemakai Sparepart Ini (Customer A, B, C, D...) */}
      {partCustomerModal && (() => {
        const pn = partCustomerModal.partNumber?.toLowerCase().trim();
        const pId = partCustomerModal.id;
        const pName = partCustomerModal.name.toLowerCase().trim();

        // Cari semua log yang cocok dengan ID / PN / Nama part ini
        const matchedLogs = usageLog.filter(log => {
          if (log.sparepartId === pId) return true;
          if (pn && log.partNumber && String(log.partNumber).toLowerCase().trim() === pn) return true;
          if (log.sparepartName && log.sparepartName.toLowerCase().trim() === pName) return true;
          return false;
        });

        // Filter pencarian di dalam modal (by nama customer / SN / toko)
        const q = partCustomerSearch.toLowerCase().trim();
        const displayLogs = matchedLogs.filter(log => {
          if (!q) return true;
          const matchCust = log.customerName?.toLowerCase().includes(q);
          const matchStore = log.storeName?.toLowerCase().includes(q);
          const matchTicket = log.ticketId?.toLowerCase().includes(q);
          const matchSN = log.serialNumber?.toLowerCase().includes(q);
          const matchNote = log.note?.toLowerCase().includes(q);
          const matchTech = (log.technicianName || log.usedBy)?.toLowerCase().includes(q);
          return matchCust || matchStore || matchTicket || matchSN || matchNote || matchTech;
        });

        // Hitung total customer unik
        const uniqueCustomers = new Set(
          matchedLogs
            .map(l => l.customerName?.trim())
            .filter(Boolean)
        );

        const totalQtyUsed = matchedLogs
          .filter(l => l.actionType !== 'RESTOCK' && l.source !== 'WAREHOUSE_RESTOCK' && l.source !== 'STORE_LOAN_RETURN')
          .reduce((sum, l) => sum + (l.quantity ?? 1), 0);

        return (
          <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4" onClick={() => setPartCustomerModal(null)}>
            <div className="bg-white rounded-3xl shadow-2xl w-full max-w-2xl max-h-[85vh] flex flex-col border border-gray-100 animate-in fade-in zoom-in-95 duration-150" onClick={e => e.stopPropagation()}>
              
              {/* Header Modal */}
              <div className="p-5 border-b border-gray-100 flex items-start justify-between shrink-0 bg-gray-50/70 rounded-t-3xl">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="p-2 bg-indigo-50 text-indigo-700 rounded-xl">
                      <Users size={18} />
                    </span>
                    <div>
                      <h3 className="text-sm font-bold uppercase tracking-tight text-black">
                        Riwayat Customer Pemakai
                      </h3>
                      <p className="text-xs font-bold text-gray-800 mt-0.5">
                        {partCustomerModal.name}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 mt-2 flex-wrap">
                    {partCustomerModal.partNumber && (
                      <span className="font-mono text-[10px] font-bold text-indigo-700 bg-indigo-50 border border-indigo-200 px-2 py-0.5 rounded">
                        PN: {partCustomerModal.partNumber}
                      </span>
                    )}
                    <span className="text-[10px] font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded">
                      Total Keluar: {totalQtyUsed} unit
                    </span>
                    <span className="text-[10px] font-bold text-purple-700 bg-purple-50 border border-purple-200 px-2 py-0.5 rounded">
                      {uniqueCustomers.size} Customer Berbeda
                    </span>
                  </div>
                </div>
                <button aria-label="Tutup"
                  type="button"
                  onClick={() => setPartCustomerModal(null)}
                  className="p-1.5 rounded-xl hover:bg-gray-100 text-gray-400 hover:text-black transition"
                >
                  <X size={18} />
                </button>
              </div>

              {/* Toolbar Pencarian */}
              <div className="p-3 border-b border-gray-100 bg-white shrink-0">
                <div className="relative">
                  <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
                  <input
                    type="text"
                    placeholder="Cari nama customer, toko, tiket servis, SN..."
                    value={partCustomerSearch}
                    onChange={e => setPartCustomerSearch(e.target.value)}
                    className="w-full bg-gray-50 border border-gray-200 pl-9 pr-8 py-2 rounded-xl text-xs font-bold text-black focus:outline-none focus:ring-2 focus:ring-black placeholder:text-gray-400"
                  />
                  {partCustomerSearch && (
                    <button aria-label="Tutup" onClick={() => setPartCustomerSearch('')} className="absolute right-2.5 top-1/2 -translate-y-1/2 text-gray-400 hover:text-black">
                      <X size={13} />
                    </button>
                  )}
                </div>
              </div>

              {/* Daftar Customer */}
              <div className="flex-1 overflow-y-auto custom-scrollbar divide-y divide-gray-100">
                {displayLogs.length === 0 ? (
                  <div className="p-12 text-center">
                    <Users size={32} className="text-gray-200 mx-auto mb-2" />
                    <p className="text-xs font-bold text-gray-400">
                      {partCustomerSearch ? 'Tidak ada customer yang cocok dengan pencarian' : 'Belum ada riwayat pemakaian untuk part ini'}
                    </p>
                  </div>
                ) : (
                  displayLogs.map(log => {
                    const src = log.source || (log.ticketId ? 'SERVICE_TICKET' : 'STORE_LOAN');
                    const isTicket = src === 'SERVICE_TICKET';
                    const isLoan = src === 'STORE_LOAN' || src === 'STORE_LOAN_RETURN';

                    return (
                      <div key={log.id} className="p-3.5 hover:bg-gray-50/70 transition flex items-start justify-between gap-3 text-xs">
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="font-bold text-sm text-black flex items-center gap-1">
                              <User size={13} className="text-gray-400" />
                              {log.customerName || 'Customer Walk-In'}
                            </span>
                            {isTicket && (
                              <span className="px-2 py-0.5 rounded text-xs font-bold bg-purple-100 text-purple-700">
                                Tiket: {log.ticketId}
                              </span>
                            )}
                            {isLoan && log.storeName && (
                              <span className="px-2 py-0.5 rounded text-xs font-bold bg-amber-100 text-amber-800 flex items-center gap-1">
                                Toko {log.storeName}
                              </span>
                            )}
                          </div>

                          <div className="text-[11px] text-gray-600 mt-1 space-y-0.5">
                            {log.productName && <p className="font-medium text-gray-700">Unit: {log.productName}</p>}
                            {log.serialNumber && <p className="font-mono text-gray-500 text-[10px]">SN: {log.serialNumber}</p>}
                            {log.note && <p className="font-mono text-gray-500 text-[10px] bg-gray-50 px-1.5 py-0.5 rounded border border-gray-100 w-fit">{log.note}</p>}
                          </div>

                          <p className="text-[10px] text-gray-400 mt-1 flex items-center gap-2">
                            <span>Teknisi / PIC: <b className="text-gray-700">{log.technicianName || log.usedBy || 'Staff'}</b></span>
                            {log.approvedBy && <span>· ACC: <b className="text-gray-700">{log.approvedBy}</b></span>}
                          </p>
                        </div>

                        <div className="text-right shrink-0">
                          <span className="font-bold font-mono text-xs text-black block">
                            x{log.quantity ?? 1} pcs
                          </span>
                          <span className="text-[10px] text-gray-400 mt-0.5 block whitespace-nowrap">
                            {log.usedAt?.toDate ? log.usedAt.toDate().toLocaleDateString('id-ID', { day: '2-digit', month: 'short', year: 'numeric' }) : '—'}
                          </span>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>

              {/* Footer Modal */}
              <div className="p-3 bg-gray-50 border-t border-gray-100 rounded-b-3xl text-right">
                <button
                  type="button"
                  onClick={() => setPartCustomerModal(null)}
                  className="px-4 py-2 bg-black hover:bg-gray-800 text-white text-xs font-bold rounded-xl transition cursor-pointer"
                >
                  Tutup
                </button>
              </div>

            </div>
          </div>
        );
      })()}

      {/* Modal: Sparepart yang ter-link ke satu produk (dari tombol "Lihat Sparepart" di Master Produk) */}
      {viewSparepartsFor && (
        <div className="fixed inset-0 z-50 bg-black/40  flex items-center justify-center p-4" onClick={() => setViewSparepartsFor(null)}>
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-lg max-h-[80vh] flex flex-col" onClick={e => e.stopPropagation()}>
            <div className="flex justify-between items-start p-6 border-b border-gray-100 shrink-0">
              <div>
                <h3 className="text-sm font-bold uppercase tracking-widest text-black flex items-center gap-2"><Package size={16} className="text-green-600" /> Sparepart Terkait</h3>
                <p className="text-[11px] text-gray-400 font-medium mt-0.5">{viewSparepartsFor.name}</p>
              </div>
              <button onClick={() => setViewSparepartsFor(null)} className="text-gray-400 hover:text-black p-1 rounded-lg transition">
                <XIcon size={18} />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto custom-scrollbar divide-y divide-gray-50">
              {spareparts.filter(sp => sp.productId === viewSparepartsFor.id).map(sp => (
                <div key={sp.id} className="p-4 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-sm font-bold text-black truncate">{sp.name}</p>
                    {sp.partNumber && <p className="text-[10px] font-mono text-gray-400">{sp.partNumber}</p>}
                  </div>
                  {sp.unlimitedStock ? (
                    <span className="shrink-0 flex items-center gap-1 text-xs font-bold text-blue-600 bg-blue-50 border border-blue-200 px-2 py-1 rounded-full whitespace-nowrap">
                      <InfinityIcon size={11} /> Unlimited
                    </span>
                  ) : (
                    <span className={`shrink-0 font-bold text-sm px-2.5 py-1 rounded-lg ${(sp.stock ?? 0) === 0 ? 'text-red-600 bg-red-50' : (sp.stock ?? 0) <= 3 ? 'text-amber-600 bg-amber-50' : 'text-green-600 bg-green-50'}`}>
                      {sp.stock ?? 0} pcs
                    </span>
                  )}
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Modal: Edit Master Produk */}
      {editingProduct && (
        <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4" onClick={() => !isSavingProductEdit && setEditingProduct(null)}>
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-md overflow-hidden" onClick={e => e.stopPropagation()}>
            <div className="flex justify-between items-center p-5 border-b border-gray-100">
              <div>
                <h3 className="text-sm font-bold uppercase tracking-widest text-black flex items-center gap-2">
                  <Edit2 size={15} className="text-indigo-600" /> Edit Master Produk
                </h3>
                <p className="text-[11px] text-gray-400 font-medium mt-0.5">Ubah nama produk, kode SKU, brand, kategori, atau masa garansi</p>
              </div>
              <button
                type="button"
                disabled={isSavingProductEdit}
                onClick={() => setEditingProduct(null)}
                className="text-gray-400 hover:text-black p-1 rounded-lg transition disabled:opacity-50"
              >
                <XIcon size={18} />
              </button>
            </div>
            <form onSubmit={handleSaveProductEdit} className="p-5 space-y-4">
              <div>
                <label className="block text-[11px] font-bold text-gray-500 uppercase tracking-wider mb-1">Brand</label>
                <select
                  value={editingProduct.brand}
                  onChange={e => setEditingProduct({ ...editingProduct, brand: e.target.value })}
                  className="w-full bg-gray-50 border border-gray-200 px-4 py-2.5 rounded-xl text-sm font-bold outline-none focus:border-indigo-500 cursor-pointer"
                >
                  <option value="">-- Pilih Brand --</option>
                  {brands.map(b => <option key={b.id} value={b.name}>{b.name}</option>)}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-bold text-gray-500 uppercase tracking-wider mb-1">Nama Produk</label>
                <input
                  type="text"
                  value={editingProduct.name}
                  onChange={e => setEditingProduct({ ...editingProduct, name: e.target.value })}
                  placeholder="Contoh: QuietComfort 45"
                  className="w-full bg-gray-50 border border-gray-200 px-4 py-2.5 rounded-xl text-sm font-bold focus:border-indigo-500 outline-none"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-gray-500 uppercase tracking-wider mb-1">Kode SKU (Opsional)</label>
                <input
                  type="text"
                  value={editingProduct.sku}
                  onChange={e => setEditingProduct({ ...editingProduct, sku: e.target.value })}
                  placeholder="Contoh: 884367-0100"
                  className="w-full bg-gray-50 border border-gray-200 px-4 py-2.5 rounded-xl text-sm font-mono font-bold focus:border-indigo-500 outline-none"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-bold text-gray-500 uppercase tracking-wider mb-1">Kategori</label>
                  <select
                    value={editingProduct.brand === 'Breville' ? 'Breville' : editingProduct.category}
                    disabled={editingProduct.brand === 'Breville'}
                    onChange={e => setEditingProduct({ ...editingProduct, category: e.target.value })}
                    className="w-full bg-gray-50 border border-gray-200 px-3 py-2.5 rounded-xl text-sm font-bold outline-none focus:border-indigo-500 cursor-pointer disabled:opacity-60"
                  >
                    <option value="">-- Kosong --</option>
                    <option value="CE">CE</option>
                    <option value="PRO">PRO</option>
                    {editingProduct.brand === 'Breville' && <option value="Breville">Breville</option>}
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-gray-500 uppercase tracking-wider mb-1">Garansi (Bulan)</label>
                  <input
                    type="number"
                    min="0"
                    value={editingProduct.warrantyMonths}
                    onChange={e => setEditingProduct({ ...editingProduct, warrantyMonths: parseInt(e.target.value, 10) || 0 })}
                    className="w-full bg-gray-50 border border-gray-200 px-3 py-2.5 rounded-xl text-sm font-bold focus:border-indigo-500 outline-none"
                  />
                </div>
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  disabled={isSavingProductEdit}
                  onClick={() => setEditingProduct(null)}
                  className="px-4 py-2.5 rounded-xl text-xs font-bold text-gray-600 bg-gray-100 hover:bg-gray-200 transition disabled:opacity-50"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={isSavingProductEdit}
                  className="px-5 py-2.5 rounded-xl text-xs font-bold text-white bg-indigo-600 hover:bg-indigo-700 transition flex items-center gap-1.5 disabled:opacity-60"
                >
                  <Save size={14} /> {isSavingProductEdit ? 'Menyimpan...' : 'Simpan Perubahan'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
