"use client";

import { useState, useEffect, useRef } from 'react';
import { db, auth } from "@/lib/firebase";
import { collection, doc, setDoc, deleteDoc, onSnapshot, serverTimestamp, addDoc, updateDoc, query, orderBy, increment } from 'firebase/firestore';
import { onAuthStateChanged } from 'firebase/auth';
import { Settings, PenTool, Type, Save, Trash2, Plus, MessageSquare, Clock, AlertCircle, Tags, Box, Upload, Edit2, Check as CheckIcon, X as XIcon, History, BarChart2, Package, ChevronUp, ChevronDown, Landmark, Infinity as InfinityIcon } from 'lucide-react';
import toast from 'react-hot-toast';
import Swal from 'sweetalert2';

export default function AdminSettings({ canAccessSpareparts = true }: { canAccessSpareparts?: boolean }) {
  const [activeTab, setActiveTab] = useState('general');
  const [sparepartTab, setSparepartTab] = useState<'overview' | 'list' | 'history' | 'po' | 'coa'>('list');

  // Master Data States
  const [brands, setBrands] = useState<any[]>([]);
  const [spareparts, setSpareparts] = useState<any[]>([]);
  const [quickCommands, setQuickCommands] = useState<any[]>([]);
  const [serviceProducts, setServiceProducts] = useState<any[]>([]);
  const [usageLog, setUsageLog] = useState<any[]>([]);
  const [coaList, setCoaList] = useState<any[]>([]);

  // Input States
  // unlimited: true = stok dianggap selalu tersedia, nggak kepotong tiap dipakai servis.
  // Begitu di-uncheck & diisi angka, stok baru mulai dipotong tiap proses perbaikan.
  const [newSparepart, setNewSparepart] = useState({ name: '', productId: '', brand: '', stock: '0', unlimited: true, defaultCoaId: '' });
  const [newCommand, setNewCommand] = useState({ shortcut: '/', text: '' });
  const [newBrand, setNewBrand] = useState('');
  const [newProduct, setNewProduct] = useState({ name: '', brand: '', warrantyMonths: 12 });
  const [newCoa, setNewCoa] = useState({ code: '', name: '' });

  // Inline edit state for spareparts
  const [editingSparepart, setEditingSparepart] = useState<string | null>(null);
  const [editValues, setEditValues] = useState({ name: '', productId: '', stock: '', unlimited: true, defaultCoaId: '' });

  // PO state
  const [sparepartPOs, setSparepartPOs] = useState<any[]>([]);
  const [showPOModal, setShowPOModal] = useState(false);
  const [poTarget, setPOTarget] = useState<{ id: string; name: string; brand: string } | null>(null);
  const [poForm, setPOForm] = useState({ qty: '1', supplier: '' });

  const [autoReplyMsg, setAutoReplyMsg] = useState('');
  // Sebelumnya field ini kesimpen di Firestore tapi nggak pernah beneran dibaca/dipicu
  // di mana pun — jadi murni teks nganggur. Sekarang dikontrol lewat toggle manual ini
  // (staff nyalain sendiri pas lagi libur/tutup), dibaca live di halaman chat customer.
  const [autoReplyEnabled, setAutoReplyEnabled] = useState(false);
  const [isSavingSetting, setIsSavingSetting] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const sparepartImportRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let unsubBrands: any, unsubParts: any, unsubCmds: any, unsubSettings: any, unsubProducts: any, unsubLog: any, unsubCoa: any;

    const unsubscribeAuth = onAuthStateChanged(auth, (user) => {
      if (user) {
        unsubBrands = onSnapshot(collection(db, 'brands'), snap => setBrands(snap.docs.map(d => ({ id: d.id, ...d.data() }))));
        unsubParts = onSnapshot(collection(db, 'spareparts'), snap => setSpareparts(snap.docs.map(d => ({ id: d.id, ...d.data() }))));
        unsubCmds = onSnapshot(collection(db, 'quick_commands'), snap => setQuickCommands(snap.docs.map(d => ({ id: d.id, ...d.data() }))));
        unsubProducts = onSnapshot(collection(db, 'service_products'), snap => setServiceProducts(snap.docs.map(d => ({ id: d.id, ...d.data() }))));
        unsubLog = onSnapshot(query(collection(db, 'sparepart_usage_log'), orderBy('usedAt', 'desc')), snap =>
          setUsageLog(snap.docs.map(d => ({ id: d.id, ...d.data() })))
        );
        onSnapshot(query(collection(db, 'sparepart_po'), orderBy('createdAt', 'desc')), snap =>
          setSparepartPOs(snap.docs.map(d => ({ id: d.id, ...d.data() })))
        );
        unsubCoa = onSnapshot(collection(db, 'chart_of_accounts'), snap => setCoaList(snap.docs.map(d => ({ id: d.id, ...d.data() }))));
        unsubSettings = onSnapshot(doc(db, 'settings', 'general'), snap => {
          if (snap.exists()) {
            setAutoReplyMsg(snap.data().holidayAutoReply || '');
            setAutoReplyEnabled(!!snap.data().autoReplyEnabled);
          }
        });
      }
    });

    return () => {
      if (unsubBrands) unsubBrands();
      if (unsubParts) unsubParts();
      if (unsubCmds) unsubCmds();
      if (unsubProducts) unsubProducts();
      if (unsubLog) unsubLog();
      if (unsubCoa) unsubCoa();
      if (unsubSettings) unsubSettings();
      unsubscribeAuth();
    };
  }, []);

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
      await addDoc(collection(db, 'spareparts'), {
        name: newSparepart.name,
        productId: newSparepart.productId || '',
        brand: newSparepart.brand || 'General',
        stock: newSparepart.unlimited ? 0 : (Number(newSparepart.stock) || 0),
        unlimitedStock: newSparepart.unlimited,
        defaultCoaId: newSparepart.defaultCoaId || '',
        createdAt: serverTimestamp()
      });
      toast.success("Sparepart ditambahkan!", { id: toastId });
      setNewSparepart({ name: '', productId: '', brand: '', stock: '0', unlimited: true, defaultCoaId: '' });
    } catch (e) { toast.error("Gagal menambahkan sparepart", { id: toastId }); }
  };

  const handleStartEdit = (p: any) => {
    setEditingSparepart(p.id);
    setEditValues({ name: p.name, productId: p.productId || '', stock: String(p.stock ?? 0), unlimited: p.unlimitedStock ?? false, defaultCoaId: p.defaultCoaId || '' });
  };

  const handleSaveEdit = async (id: string) => {
    const toastId = toast.loading("Menyimpan...");
    try {
      await updateDoc(doc(db, 'spareparts', id), {
        name: editValues.name,
        productId: editValues.productId,
        stock: editValues.unlimited ? 0 : (Number(editValues.stock) || 0),
        unlimitedStock: editValues.unlimited,
        defaultCoaId: editValues.defaultCoaId || '',
      });
      toast.success("Disimpan!", { id: toastId });
      setEditingSparepart(null);
    } catch (e) { toast.error("Gagal menyimpan", { id: toastId }); }
  };

  const handleAdjustStock = async (id: string, currentStock: number, delta: number) => {
    const newStock = Math.max(0, currentStock + delta);
    try {
      await updateDoc(doc(db, 'spareparts', id), { stock: newStock });
    } catch (e) { toast.error("Gagal update stok"); }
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
    if (!newCommand.shortcut.startsWith('/')) return toast.error("Ketik tanda miring (/) di awal format. Contoh: /halo");
    if (!newCommand.text.trim()) return toast.error("Teks format tidak boleh kosong!");
    const toastId = toast.loading("Menambahkan template...");
    try {
      await addDoc(collection(db, 'quick_commands'), {
        shortcut: newCommand.shortcut, text: newCommand.text, createdAt: serverTimestamp()
      });
      toast.success("Template ditambahkan!", { id: toastId });
      setNewCommand({ shortcut: '/', text: '' });
    } catch (e) { toast.error("Gagal menambahkan template", { id: toastId }); }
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

  const handleAddProduct = async (e: React.SyntheticEvent) => {
    e.preventDefault();
    if (!newProduct.name || !newProduct.brand) return toast.error("Isi nama dan pilih brand!");
    try {
      await addDoc(collection(db, 'service_products'), {
        name: newProduct.name.trim(),
        brand: newProduct.brand,
        warrantyMonths: Number(newProduct.warrantyMonths) || 0,
        createdAt: serverTimestamp()
      });
      setNewProduct({ name: '', brand: '', warrantyMonths: 12 });
      toast.success("Produk berhasil ditambahkan!");
    } catch (err) { toast.error("Gagal menambah Produk"); }
  };

  const handleOpenPOModal = (sp: { id: string; name: string; brand: string }) => {
    setPOTarget(sp);
    setPOForm({ qty: '1', supplier: '' });
    setShowPOModal(true);
  };

  const handleSubmitPO = async (e: React.SyntheticEvent) => {
    e.preventDefault();
    if (!poTarget) return;
    const qty = Number(poForm.qty);
    if (!qty || qty < 1) return toast.error('Jumlah harus minimal 1');
    if (!poForm.supplier.trim()) return toast.error('Nama supplier wajib diisi');
    const toastId = toast.loading('Membuat PO...');
    try {
      await addDoc(collection(db, 'sparepart_po'), {
        sparepartId: poTarget.id,
        sparepartName: poTarget.name,
        brand: poTarget.brand,
        requestQty: qty,
        supplier: poForm.supplier.trim(),
        status: 'DRAFT',
        createdAt: new Date().toISOString(),
        createdBy: auth.currentUser?.email || '',
      });
      toast.success('PO berhasil dibuat!', { id: toastId });
      setShowPOModal(false);
      setPOTarget(null);
    } catch (e) {
      toast.error('Gagal membuat PO', { id: toastId });
    }
  };

  const handleApprovePO = async (po: any) => {
    const toastId = toast.loading('Meng-approve PO...');
    try {
      await updateDoc(doc(db, 'sparepart_po', po.id), { status: 'APPROVED' });
      toast.success('PO disetujui!', { id: toastId });
    } catch (e) {
      toast.error('Gagal approve PO', { id: toastId });
    }
  };

  const handleReceivePO = async (po: any) => {
    const toastId = toast.loading('Menandai diterima...');
    try {
      await updateDoc(doc(db, 'sparepart_po', po.id), { status: 'RECEIVED' });
      await updateDoc(doc(db, 'spareparts', po.sparepartId), { stock: increment(po.requestQty) });
      toast.success(`PO diterima! Stok +${po.requestQty}`, { id: toastId });
    } catch (e) {
      toast.error('Gagal menandai diterima', { id: toastId });
    }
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
        const [brand, productName] = line.split(',');
        if (brand && productName) {
          try {
            await addDoc(collection(db, 'service_products'), { brand: brand.trim(), name: productName.trim(), createdAt: serverTimestamp() });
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

  // Dashboard stats — item Unlimited nggak pernah dianggap menipis/habis, jadi dikeluarkan
  // dari perhitungan stok kritis (tapi tetap dihitung di Total Item).
  const totalSpareparts = spareparts.length;
  const trackedStockItems = spareparts.filter(p => !p.unlimitedStock);
  const lowStockItems = trackedStockItems.filter(p => (p.stock ?? 0) <= 3);
  const outOfStock = trackedStockItems.filter(p => (p.stock ?? 0) === 0);
  const totalStock = trackedStockItems.reduce((sum, p) => sum + (p.stock ?? 0), 0);

  return (
    <div className="p-6 md:p-10 h-full flex flex-col bg-[#F8FAFC]">
      <header className="mb-8 shrink-0">
        <h1 className="text-3xl font-black uppercase tracking-widest text-black flex items-center gap-3">
          <Settings className="text-gray-800" /> System Settings
        </h1>
        <p className="text-sm text-gray-500 mt-2 font-medium">Kelola master data servis, sparepart, dan pengaturan sistem.</p>
      </header>

      <div className="flex gap-2 overflow-x-auto mb-6 shrink-0 custom-scrollbar pb-2">
        <button onClick={() => setActiveTab('general')} className={`px-5 py-3 rounded-xl text-xs font-extrabold uppercase tracking-widest transition-all flex items-center gap-2 shrink-0 ${activeTab === 'general' ? 'bg-black text-white' : 'bg-white text-gray-500 border border-gray-200 hover:bg-gray-50'}`}>
          <Clock size={16} /> Auto-Reply
        </button>
        <button onClick={() => setActiveTab('commands')} className={`px-5 py-3 rounded-xl text-xs font-extrabold uppercase tracking-widest transition-all flex items-center gap-2 shrink-0 ${activeTab === 'commands' ? 'bg-rose-600 text-white' : 'bg-white text-gray-500 border border-gray-200 hover:bg-gray-50'}`}>
          <Type size={16} /> Template Chat
        </button>
        <button onClick={() => setActiveTab('brands')} className={`px-5 py-3 rounded-xl text-xs font-extrabold uppercase tracking-widest transition-all flex items-center gap-2 shrink-0 ${activeTab === 'brands' ? 'bg-blue-600 text-white' : 'bg-white text-gray-500 border border-gray-200 hover:bg-gray-50'}`}>
          <Tags size={16} /> Master Brands
        </button>
        <button onClick={() => setActiveTab('products')} className={`px-5 py-3 rounded-xl text-xs font-extrabold uppercase tracking-widest transition-all flex items-center gap-2 shrink-0 ${activeTab === 'products' ? 'bg-indigo-600 text-white' : 'bg-white text-gray-500 border border-gray-200 hover:bg-gray-50'}`}>
          <Box size={16} /> Master Produk
        </button>
        {canAccessSpareparts && (
          <button onClick={() => setActiveTab('spareparts')} className={`px-5 py-3 rounded-xl text-xs font-extrabold uppercase tracking-widest transition-all flex items-center gap-2 shrink-0 ${activeTab === 'spareparts' ? 'bg-green-600 text-white' : 'bg-white text-gray-500 border border-gray-200 hover:bg-gray-50'}`}>
            <PenTool size={16} /> Master Sparepart
          </button>
        )}
      </div>

      <div className="flex-1 overflow-y-auto custom-scrollbar pr-2">
        {activeTab === 'general' && (
          <div className="bg-white p-8 rounded-[2rem] border border-gray-100 max-w-3xl">
            <h2 className="text-xl font-black uppercase tracking-widest text-black flex items-center gap-2 mb-6">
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
            <button onClick={handleSaveSettings} disabled={isSavingSetting} className="bg-black text-white px-8 py-3.5 rounded-xl text-[11px] font-bold uppercase tracking-widest hover:bg-gray-800 transition flex justify-center gap-2 disabled:opacity-50">
              {isSavingSetting ? 'Menyimpan...' : <><Save size={16} /> Simpan Pengaturan</>}
            </button>
          </div>
        )}

        {activeTab === 'commands' && (
          <div className="bg-white p-6 md:p-8 rounded-[2rem] border border-gray-100">
            <h2 className="text-lg font-black uppercase tracking-widest text-black flex items-center gap-2 mb-6">
              <Type size={18} className="text-rose-600" /> Database Template Chat (Command)
            </h2>
            <form onSubmit={handleAddCommand} className="flex flex-col gap-3 mb-8 bg-gray-50 p-4 rounded-2xl border border-gray-100">
              <div className="flex flex-col md:flex-row gap-3 w-full">
                <input required type="text" placeholder="Format Awal (misal: /rusak)" value={newCommand.shortcut} onChange={e => setNewCommand({ ...newCommand, shortcut: e.target.value })} className="md:w-1/3 px-4 py-3 bg-white border border-gray-200 rounded-xl text-xs font-bold focus:outline-none focus:border-rose-500" />
                <textarea required rows={2} placeholder="Teks panjang yang akan muncul saat format diketik..." value={newCommand.text} onChange={e => setNewCommand({ ...newCommand, text: e.target.value })} className="flex-1 px-4 py-3 bg-white border border-gray-200 rounded-xl text-xs font-medium focus:outline-none focus:border-rose-500 resize-none" />
              </div>
              <button type="submit" className="w-full md:w-max bg-rose-600 text-white px-8 py-3 rounded-xl font-bold uppercase tracking-widest text-[10px] hover:bg-rose-700 transition self-end flex items-center gap-1.5">
                <Plus size={14} /> Tambah Template
              </button>
            </form>
            <div className="border border-gray-100 rounded-2xl overflow-hidden max-h-[500px] overflow-y-auto custom-scrollbar">
              <table className="w-full text-left border-collapse">
                <thead className="bg-gray-50 border-b border-gray-100 sticky top-0">
                  <tr>
                    <th className="p-4 text-[10px] font-black uppercase tracking-widest text-gray-400 w-1/4">Format / Kode</th>
                    <th className="p-4 text-[10px] font-black uppercase tracking-widest text-gray-400">Teks Panjang</th>
                    <th className="p-4 text-center text-[10px] font-black uppercase tracking-widest text-gray-400 w-24">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-50">
                  {quickCommands.map(c => (
                    <tr key={c.id} className="hover:bg-gray-50/50 transition">
                      <td className="p-4 font-black text-rose-600 text-sm bg-rose-50/30">{c.shortcut}</td>
                      <td className="p-4 text-xs text-gray-700 font-medium whitespace-pre-wrap leading-relaxed">{c.text}</td>
                      <td className="p-4 text-center">
                        <button onClick={() => handleDeleteMaster('quick_commands', c.id, c.shortcut)} className="text-red-400 hover:text-red-600 p-2 bg-white rounded-lg border border-gray-100 transition"><Trash2 size={14} /></button>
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
              <h3 className="text-sm font-black uppercase tracking-widest mb-4">Tambah Brand Baru</h3>
              <form onSubmit={handleAddBrand} className="flex gap-2">
                <input type="text" value={newBrand} onChange={e => setNewBrand(e.target.value)} placeholder="Contoh: Bose / Breville" className="flex-1 bg-gray-50 border border-gray-200 px-4 py-3 rounded-xl text-sm font-bold focus:border-black outline-none" />
                <button type="submit" className="bg-black text-white px-5 rounded-xl font-bold hover:bg-gray-800 transition"><Plus size={20} /></button>
              </form>
            </div>
            <div className="bg-white p-6 border border-gray-200 rounded-2xl shadow-sm">
              <h3 className="text-sm font-black uppercase tracking-widest mb-4">Daftar Brand Aktif ({brands.length})</h3>
              <div className="flex flex-wrap gap-2">
                {brands.map(b => (
                  <div key={b.id} className="bg-gray-100 border border-gray-200 px-3 py-1.5 rounded-lg text-xs font-bold flex items-center gap-2">
                    {b.name} <button onClick={() => handleDeleteMaster('brands', b.id, b.name)} className="text-red-400 hover:text-red-600"><Trash2 size={12} /></button>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {activeTab === 'products' && (
          <div className="grid grid-cols-1 md:grid-cols-12 gap-8">
            <div className="md:col-span-4 space-y-6">
              <div className="bg-white p-6 border border-gray-200 rounded-2xl shadow-sm">
                <h3 className="text-sm font-black uppercase tracking-widest mb-4">Tambah Produk</h3>
                <form onSubmit={handleAddProduct} className="space-y-4">
                  <select value={newProduct.brand} onChange={e => setNewProduct({ ...newProduct, brand: e.target.value })} className="w-full bg-gray-50 border border-gray-200 px-4 py-3 rounded-xl text-sm font-bold outline-none cursor-pointer">
                    <option value="">-- Pilih Brand --</option>
                    {brands.map(b => <option key={b.id} value={b.name}>{b.name}</option>)}
                  </select>
                  <input type="text" value={newProduct.name} onChange={e => setNewProduct({ ...newProduct, name: e.target.value })} placeholder="Contoh: QuietComfort 45" className="w-full bg-gray-50 border border-gray-200 px-4 py-3 rounded-xl text-sm font-bold focus:border-black outline-none" />
                  <div className="flex items-center gap-2 bg-gray-50 border border-gray-200 px-4 py-3 rounded-xl">
                    <span className="text-[10px] font-bold text-gray-500 uppercase tracking-widest whitespace-nowrap">Masa Garansi:</span>
                    <input type="number" min="0" value={newProduct.warrantyMonths} onChange={e => setNewProduct({ ...newProduct, warrantyMonths: parseInt(e.target.value) || 0 })} className="w-full bg-transparent text-sm font-black focus:outline-none text-right" />
                    <span className="text-[10px] font-bold text-gray-500 uppercase tracking-widest">Bulan</span>
                  </div>
                  <button type="submit" className="w-full bg-indigo-600 text-white py-3 rounded-xl text-xs font-bold uppercase tracking-widest hover:bg-indigo-700 transition">Simpan Produk</button>
                </form>
              </div>
              <div className="bg-blue-50 border border-blue-200 p-6 rounded-2xl text-center">
                <h3 className="text-xs font-black uppercase tracking-widest text-blue-800 mb-2">Bulk Import (CSV)</h3>
                <p className="text-[10px] text-blue-600 font-medium mb-4">Format file .csv harus 2 kolom: <b>Brand, ProductName</b><br />(Baris pertama / header akan diabaikan)</p>
                <input type="file" accept=".csv" ref={fileInputRef} onChange={handleBulkImport} className="hidden" />
                <button onClick={() => fileInputRef.current?.click()} className="w-full bg-white border border-blue-300 text-blue-600 py-3 rounded-xl text-xs font-bold uppercase tracking-widest hover:bg-blue-100 transition flex items-center justify-center gap-2">
                  <Upload size={16} /> Upload File CSV
                </button>
              </div>
            </div>
            <div className="md:col-span-8 bg-white border border-gray-200 rounded-2xl shadow-sm overflow-hidden flex flex-col h-[500px]">
              <div className="p-5 border-b border-gray-100 bg-gray-50">
                <h3 className="text-sm font-black uppercase tracking-widest">Daftar Master Produk ({serviceProducts.length})</h3>
              </div>
              <div className="flex-1 overflow-y-auto p-5 custom-scrollbar">
                <table className="w-full text-left">
                  <thead>
                    <tr className="text-[10px] font-bold text-gray-400 uppercase tracking-widest border-b border-gray-100">
                      <th className="pb-3 px-2">Brand</th>
                      <th className="pb-3 px-2">Nama Produk</th>
                      <th className="pb-3 px-2 text-right">Aksi</th>
                    </tr>
                  </thead>
                  <tbody>
                    {serviceProducts.map(p => (
                      <tr key={p.id} className="border-b border-gray-50 hover:bg-gray-50">
                        <td className="py-3 px-2 text-xs font-bold text-gray-500">{p.brand}</td>
                        <td className="py-3 px-2 text-sm font-black text-black">{p.name}</td>
                        <td className="py-3 px-2 text-right"><button onClick={() => handleDeleteMaster('service_products', p.id, p.name)} className="text-red-400 hover:text-red-600 p-2"><Trash2 size={16} /></button></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        {activeTab === 'spareparts' && canAccessSpareparts && (
          <div className="space-y-6">
            {/* Sub-tabs */}
            <div className="flex gap-2">
              {([['overview', 'Overview', BarChart2], ['list', 'Daftar Sparepart', Package], ['history', 'Riwayat Pemakaian', History], ['po', 'Riwayat PO', Package], ['coa', 'Chart of Accounts', Landmark]] as const).map(([key, label, Icon]) => (
                <button key={key} onClick={() => setSparepartTab(key as any)} className={`px-4 py-2.5 rounded-xl text-[11px] font-extrabold uppercase tracking-widest flex items-center gap-2 transition-all ${sparepartTab === key ? 'bg-green-600 text-white shadow-sm' : 'bg-white text-gray-500 border border-gray-200 hover:bg-gray-50'}`}>
                  <Icon size={14} /> {label}
                </button>
              ))}
            </div>

            {/* OVERVIEW */}
            {sparepartTab === 'overview' && (
              <div className="space-y-6">
                <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                  {[
                    { label: 'Total Item', value: totalSpareparts, color: 'text-black', bg: 'bg-white' },
                    { label: 'Total Stok', value: totalStock, color: 'text-green-600', bg: 'bg-green-50' },
                    { label: 'Stok Menipis (≤3)', value: lowStockItems.length, color: 'text-amber-600', bg: 'bg-amber-50' },
                    { label: 'Habis', value: outOfStock.length, color: 'text-red-600', bg: 'bg-red-50' },
                  ].map((card, i) => (
                    <div key={i} className={`${card.bg} border border-gray-200 rounded-2xl p-5 shadow-sm`}>
                      <p className="text-[10px] font-bold text-gray-400 uppercase tracking-widest mb-1">{card.label}</p>
                      <p className={`text-3xl font-black ${card.color}`}>{card.value}</p>
                    </div>
                  ))}
                </div>

                {lowStockItems.length > 0 && (
                  <div className="bg-amber-50 border border-amber-200 rounded-2xl p-6">
                    <h3 className="text-sm font-black uppercase tracking-widest text-amber-800 mb-4 flex items-center gap-2">
                      <AlertCircle size={16} /> Stok Menipis — Perlu Restock
                    </h3>
                    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                      {lowStockItems.map(p => (
                        <div key={p.id} className="bg-white rounded-xl p-4 border border-amber-200 flex justify-between items-center">
                          <div>
                            <p className="font-black text-sm text-black">{p.name}</p>
                            <p className="text-[10px] text-gray-400 font-medium">{p.brand || 'General'}{p.productId ? ` · ${p.productId}` : ''}</p>
                          </div>
                          <span className={`text-xl font-black ${p.stock === 0 ? 'text-red-600' : 'text-amber-600'}`}>{p.stock ?? 0}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                <div className="bg-white border border-gray-100 rounded-2xl overflow-hidden">
                  <div className="p-5 border-b border-gray-100 bg-gray-50">
                    <h3 className="text-sm font-black uppercase tracking-widest">Semua Sparepart — Ringkasan Stok</h3>
                  </div>
                  <div className="divide-y divide-gray-50">
                    {[...spareparts].sort((a, b) => (a.unlimitedStock ? 1 : 0) - (b.unlimitedStock ? 1 : 0) || (a.stock ?? 0) - (b.stock ?? 0)).map(p => (
                      <div key={p.id} className="flex items-center justify-between px-6 py-3">
                        <div>
                          <span className="font-bold text-sm text-black">{p.name}</span>
                          <span className="text-[10px] text-gray-400 font-medium ml-3">{p.brand || 'General'}</span>
                          {p.productId && <span className="text-[10px] text-blue-500 font-bold ml-2">#{p.productId}</span>}
                        </div>
                        {p.unlimitedStock ? (
                          <span className="flex items-center gap-1 text-[10px] font-black uppercase tracking-widest text-blue-600 bg-blue-50 border border-blue-200 px-2.5 py-1 rounded-full">
                            <InfinityIcon size={12} /> Unlimited
                          </span>
                        ) : (
                          <div className="flex items-center gap-3">
                            <div className="w-32 bg-gray-100 rounded-full h-2 overflow-hidden">
                              <div className={`h-2 rounded-full transition-all ${(p.stock ?? 0) === 0 ? 'bg-red-500' : (p.stock ?? 0) <= 3 ? 'bg-amber-500' : 'bg-green-500'}`} style={{ width: `${Math.min(100, ((p.stock ?? 0) / Math.max(1, totalStock / Math.max(1, trackedStockItems.length) * 2)) * 100)}%` }} />
                            </div>
                            <span className={`font-black text-sm w-8 text-right ${(p.stock ?? 0) === 0 ? 'text-red-600' : (p.stock ?? 0) <= 3 ? 'text-amber-600' : 'text-green-600'}`}>{p.stock ?? 0}</span>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            )}

            {/* LIST */}
            {sparepartTab === 'list' && (
              <div className="space-y-6">
                {/* Add form */}
                <div className="bg-white p-6 rounded-2xl border border-gray-100">
                  <h3 className="text-sm font-black uppercase tracking-widest mb-4 flex items-center gap-2"><Plus size={16} className="text-green-600" /> Tambah Sparepart Baru</h3>
                  <form onSubmit={handleAddSparepart} className="grid grid-cols-2 md:grid-cols-5 gap-3">
                    <select value={newSparepart.brand} onChange={e => setNewSparepart({ ...newSparepart, brand: e.target.value })} className="px-4 py-3 bg-gray-50 border border-gray-200 rounded-xl text-xs font-bold focus:outline-none focus:border-green-500 col-span-1">
                      <option value="">-- Brand --</option>
                      {brands.map(b => <option key={b.id} value={b.name}>{b.name}</option>)}
                    </select>
                    <input required type="text" placeholder="Nama Komponen (Cth: LCD Panel)" value={newSparepart.name} onChange={e => setNewSparepart({ ...newSparepart, name: e.target.value })} className="col-span-2 px-4 py-3 bg-gray-50 border border-gray-200 rounded-xl text-xs font-bold focus:outline-none focus:border-green-500" />
                    <input type="text" placeholder="Product ID (Opsional)" value={newSparepart.productId} onChange={e => setNewSparepart({ ...newSparepart, productId: e.target.value })} className="px-4 py-3 bg-gray-50 border border-gray-200 rounded-xl text-xs font-bold focus:outline-none focus:border-green-500" />
                    <select value={newSparepart.defaultCoaId} onChange={e => setNewSparepart({ ...newSparepart, defaultCoaId: e.target.value })} className="px-4 py-3 bg-gray-50 border border-gray-200 rounded-xl text-xs font-bold focus:outline-none focus:border-green-500">
                      <option value="">-- COA (Opsional) --</option>
                      {coaList.map(c => <option key={c.id} value={c.id}>{c.code} — {c.name}</option>)}
                    </select>
                    <div className="col-span-2 md:col-span-5 flex flex-wrap items-center gap-3">
                      <label className="flex items-center gap-2 px-4 py-2.5 bg-blue-50 border border-blue-200 rounded-xl text-[11px] font-bold text-blue-700 cursor-pointer select-none">
                        <input type="checkbox" checked={newSparepart.unlimited} onChange={e => setNewSparepart({ ...newSparepart, unlimited: e.target.checked })} className="accent-blue-600" />
                        <InfinityIcon size={14} /> Stok Unlimited
                      </label>
                      {!newSparepart.unlimited && (
                        <input type="number" min="0" placeholder="Stok" value={newSparepart.stock} onChange={e => setNewSparepart({ ...newSparepart, stock: e.target.value })} className="w-28 px-4 py-2.5 bg-gray-50 border border-gray-200 rounded-xl text-xs font-bold focus:outline-none focus:border-green-500" />
                      )}
                      <button type="submit" className="bg-green-600 text-white px-5 py-2.5 rounded-xl font-bold uppercase tracking-widest text-[10px] hover:bg-green-700 transition flex items-center gap-1.5 whitespace-nowrap ml-auto">
                        <Plus size={14} /> Tambah
                      </button>
                    </div>
                  </form>
                </div>

                {/* Bulk import */}
                <div className="bg-green-50 border border-green-200 p-4 rounded-2xl flex flex-col md:flex-row items-start md:items-center gap-4">
                  <div className="flex-1">
                    <h3 className="text-xs font-black uppercase tracking-widest text-green-800 mb-1">Bulk Import Excel/CSV</h3>
                    <p className="text-[10px] text-green-700 font-medium">Format 4 kolom: <b>Nama Item, Brand, Product ID, Stock</b> · kosongkan Stock = Unlimited · Baris pertama (header) diabaikan</p>
                  </div>
                  <input type="file" accept=".csv,.xlsx" ref={sparepartImportRef} onChange={handleBulkImportSpareparts} className="hidden" />
                  <button onClick={() => sparepartImportRef.current?.click()} className="bg-white border border-green-300 text-green-700 py-2.5 px-5 rounded-xl text-xs font-bold uppercase tracking-widest hover:bg-green-100 transition flex items-center gap-2 shrink-0">
                    <Upload size={14} /> Upload CSV
                  </button>
                </div>

                {/* Table */}
                <div className="bg-white border border-gray-100 rounded-2xl overflow-hidden">
                  <div className="p-5 border-b border-gray-100 bg-gray-50 flex justify-between items-center">
                    <h3 className="text-sm font-black uppercase tracking-widest">Daftar Sparepart ({spareparts.length})</h3>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse">
                      <thead className="bg-gray-50 border-b border-gray-100 sticky top-0">
                        <tr>
                          <th className="p-4 text-[10px] font-black uppercase tracking-widest text-gray-400">Nama Item</th>
                          <th className="p-4 text-[10px] font-black uppercase tracking-widest text-gray-400">Brand</th>
                          <th className="p-4 text-[10px] font-black uppercase tracking-widest text-gray-400">Product ID</th>
                          <th className="p-4 text-[10px] font-black uppercase tracking-widest text-gray-400">COA</th>
                          <th className="p-4 text-center text-[10px] font-black uppercase tracking-widest text-gray-400">Stok</th>
                          <th className="p-4 text-center text-[10px] font-black uppercase tracking-widest text-gray-400">Aksi</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-gray-50">
                        {spareparts.map(p => (
                          <tr key={p.id} className="hover:bg-gray-50/50 transition">
                            {editingSparepart === p.id ? (
                              <>
                                <td className="p-3">
                                  <input value={editValues.name} onChange={e => setEditValues({ ...editValues, name: e.target.value })} className="w-full px-3 py-2 border border-green-400 rounded-lg text-xs font-bold focus:outline-none" />
                                </td>
                                <td className="p-3 text-xs text-gray-500 font-bold">{p.brand}</td>
                                <td className="p-3">
                                  <input value={editValues.productId} onChange={e => setEditValues({ ...editValues, productId: e.target.value })} placeholder="Product ID" className="w-full px-3 py-2 border border-green-400 rounded-lg text-xs font-bold focus:outline-none" />
                                </td>
                                <td className="p-3">
                                  <select value={editValues.defaultCoaId} onChange={e => setEditValues({ ...editValues, defaultCoaId: e.target.value })} className="w-full px-3 py-2 border border-green-400 rounded-lg text-xs font-bold focus:outline-none">
                                    <option value="">-- Tanpa COA --</option>
                                    {coaList.map(c => <option key={c.id} value={c.id}>{c.code}</option>)}
                                  </select>
                                </td>
                                <td className="p-3">
                                  <div className="flex flex-col items-center gap-1.5">
                                    <label className="flex items-center gap-1.5 text-[9px] font-bold text-blue-700 cursor-pointer select-none whitespace-nowrap">
                                      <input type="checkbox" checked={editValues.unlimited} onChange={e => setEditValues({ ...editValues, unlimited: e.target.checked })} className="accent-blue-600" /> Unlimited
                                    </label>
                                    {!editValues.unlimited && (
                                      <input type="number" min="0" value={editValues.stock} onChange={e => setEditValues({ ...editValues, stock: e.target.value })} className="w-20 px-3 py-2 border border-green-400 rounded-lg text-xs font-black text-center focus:outline-none mx-auto block" />
                                    )}
                                  </div>
                                </td>
                                <td className="p-3 text-center">
                                  <div className="flex items-center justify-center gap-1.5">
                                    <button onClick={() => handleSaveEdit(p.id)} className="p-2 bg-green-600 text-white rounded-lg hover:bg-green-700 transition"><CheckIcon size={14} /></button>
                                    <button onClick={() => setEditingSparepart(null)} className="p-2 bg-gray-100 text-gray-500 rounded-lg hover:bg-gray-200 transition"><XIcon size={14} /></button>
                                  </div>
                                </td>
                              </>
                            ) : (
                              <>
                                <td className="p-4 font-bold text-sm text-black">{p.name}</td>
                                <td className="p-4">{p.brand && p.brand !== 'General' ? <span className="bg-gray-100 text-gray-600 px-2 py-1 rounded border text-[9px] font-bold uppercase tracking-widest">{p.brand}</span> : <span className="text-[9px] text-gray-400 font-medium">General</span>}</td>
                                <td className="p-4 text-xs font-bold text-blue-500">{p.productId || <span className="text-gray-300">—</span>}</td>
                                <td className="p-4 text-[10px] font-bold text-gray-500">
                                  {p.defaultCoaId ? (coaList.find(c => c.id === p.defaultCoaId)?.code || <span className="text-gray-300">—</span>) : <span className="text-gray-300">—</span>}
                                </td>
                                <td className="p-4">
                                  {p.unlimitedStock ? (
                                    <div className="flex justify-center">
                                      <span className="flex items-center gap-1 text-[9px] font-black uppercase tracking-widest text-blue-600 bg-blue-50 border border-blue-200 px-2 py-1 rounded-full whitespace-nowrap">
                                        <InfinityIcon size={11} /> Unlimited
                                      </span>
                                    </div>
                                  ) : (
                                    <div className="flex flex-col items-center gap-1.5">
                                      <div className="flex items-center justify-center gap-2">
                                        <button onClick={() => handleAdjustStock(p.id, p.stock ?? 0, -1)} className="w-7 h-7 bg-gray-100 rounded-lg flex items-center justify-center hover:bg-gray-200 transition text-gray-600"><ChevronDown size={14} /></button>
                                        <span className={`font-black text-lg w-8 text-center ${(p.stock ?? 0) === 0 ? 'text-red-600' : (p.stock ?? 0) <= 3 ? 'text-amber-600' : 'text-green-600'}`}>{p.stock ?? 0}</span>
                                        <button onClick={() => handleAdjustStock(p.id, p.stock ?? 0, 1)} className="w-7 h-7 bg-gray-100 rounded-lg flex items-center justify-center hover:bg-gray-200 transition text-gray-600"><ChevronUp size={14} /></button>
                                      </div>
                                      {(p.stock ?? 0) <= 3 && (
                                        <span className="bg-amber-50 border border-amber-200 text-amber-600 text-[9px] font-black px-1.5 py-0.5 rounded-md">Low Stock</span>
                                      )}
                                    </div>
                                  )}
                                </td>
                                <td className="p-4 text-center">
                                  <div className="flex items-center justify-center gap-1.5">
                                    <button
                                      onClick={() => handleOpenPOModal({ id: p.id, name: p.name, brand: p.brand || 'General' })}
                                      className="p-2 bg-amber-50 rounded-lg border border-amber-200 text-amber-600 hover:bg-amber-100 transition text-[9px] font-black uppercase tracking-widest whitespace-nowrap px-2.5"
                                      title="Buat PO Restock"
                                    >
                                      Order
                                    </button>
                                    <button onClick={() => handleStartEdit(p)} className="p-2 bg-white rounded-lg border border-gray-200 text-gray-500 hover:text-black hover:border-black transition"><Edit2 size={14} /></button>
                                    <button onClick={() => handleDeleteMaster('spareparts', p.id, p.name)} className="text-red-400 hover:text-red-600 p-2 bg-white rounded-lg border border-gray-100 transition"><Trash2 size={14} /></button>
                                  </div>
                                </td>
                              </>
                            )}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            )}

            {/* PO HISTORY */}
            {sparepartTab === 'po' && (
              <div className="bg-white border border-gray-100 rounded-2xl overflow-hidden">
                <div className="p-5 border-b border-gray-100 bg-gray-50 flex justify-between items-center">
                  <h3 className="text-sm font-black uppercase tracking-widest flex items-center gap-2">
                    <Package size={16} className="text-amber-600" /> Riwayat PO Sparepart ({sparepartPOs.length})
                  </h3>
                </div>
                {sparepartPOs.length === 0 ? (
                  <div className="p-12 text-center">
                    <Package size={32} className="text-gray-200 mx-auto mb-3" />
                    <p className="text-sm font-bold text-gray-400 uppercase tracking-widest">Belum ada PO</p>
                    <p className="text-xs text-gray-400 mt-1">PO akan muncul saat tombol &quot;Order&quot; pada sparepart diklik</p>
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse">
                      <thead className="bg-gray-50 border-b border-gray-100">
                        <tr>
                          <th className="p-4 text-[10px] font-black uppercase tracking-widest text-gray-400">Sparepart</th>
                          <th className="p-4 text-[10px] font-black uppercase tracking-widest text-gray-400">Supplier</th>
                          <th className="p-4 text-center text-[10px] font-black uppercase tracking-widest text-gray-400">Qty</th>
                          <th className="p-4 text-[10px] font-black uppercase tracking-widest text-gray-400">Tanggal</th>
                          <th className="p-4 text-center text-[10px] font-black uppercase tracking-widest text-gray-400">Status</th>
                          <th className="p-4 text-center text-[10px] font-black uppercase tracking-widest text-gray-400">Aksi</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-gray-50">
                        {sparepartPOs.map(po => (
                          <tr key={po.id} className="hover:bg-gray-50/50 transition">
                            <td className="p-4">
                              <p className="font-black text-sm text-black">{po.sparepartName}</p>
                              {po.brand && <p className="text-[10px] text-gray-400 font-medium">{po.brand}</p>}
                            </td>
                            <td className="p-4 text-xs font-bold text-gray-700">{po.supplier}</td>
                            <td className="p-4 text-center font-black text-sm">{po.requestQty}</td>
                            <td className="p-4 text-xs text-gray-500 font-medium whitespace-nowrap">
                              {po.createdAt ? new Date(po.createdAt).toLocaleDateString('id-ID', { day: '2-digit', month: 'short', year: 'numeric' }) : '—'}
                            </td>
                            <td className="p-4 text-center">
                              {po.status === 'DRAFT' && <span className="bg-gray-100 text-gray-600 px-2 py-1 rounded text-[9px] font-black uppercase tracking-widest">Draft</span>}
                              {po.status === 'APPROVED' && <span className="bg-blue-50 text-blue-600 border border-blue-200 px-2 py-1 rounded text-[9px] font-black uppercase tracking-widest">Approved</span>}
                              {po.status === 'RECEIVED' && <span className="bg-green-50 text-green-600 border border-green-200 px-2 py-1 rounded text-[9px] font-black uppercase tracking-widest">Received</span>}
                            </td>
                            <td className="p-4 text-center">
                              <div className="flex items-center justify-center gap-1.5">
                                {po.status === 'DRAFT' && (
                                  <button
                                    onClick={() => handleApprovePO(po)}
                                    className="px-3 py-1.5 bg-blue-600 text-white rounded-lg text-[9px] font-black uppercase tracking-widest hover:bg-blue-700 transition whitespace-nowrap"
                                  >
                                    Approve
                                  </button>
                                )}
                                {po.status === 'APPROVED' && (
                                  <button
                                    onClick={() => handleReceivePO(po)}
                                    className="px-3 py-1.5 bg-green-600 text-white rounded-lg text-[9px] font-black uppercase tracking-widest hover:bg-green-700 transition whitespace-nowrap"
                                  >
                                    Tandai Diterima
                                  </button>
                                )}
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}

            {/* HISTORY */}
            {sparepartTab === 'history' && (
              <div className="bg-white border border-gray-100 rounded-2xl overflow-hidden">
                <div className="p-5 border-b border-gray-100 bg-gray-50 flex justify-between items-center">
                  <h3 className="text-sm font-black uppercase tracking-widest flex items-center gap-2"><History size={16} className="text-green-600" /> Riwayat Pemakaian Sparepart ({usageLog.length})</h3>
                </div>
                {usageLog.length === 0 ? (
                  <div className="p-12 text-center">
                    <History size={32} className="text-gray-200 mx-auto mb-3" />
                    <p className="text-sm font-bold text-gray-400 uppercase tracking-widest">Belum ada riwayat pemakaian</p>
                    <p className="text-xs text-gray-400 mt-1">Log akan muncul saat teknisi mencatat pemakaian sparepart pada tiket servis</p>
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse">
                      <thead className="bg-gray-50 border-b border-gray-100">
                        <tr>
                          <th className="p-4 text-[10px] font-black uppercase tracking-widest text-gray-400">Tanggal</th>
                          <th className="p-4 text-[10px] font-black uppercase tracking-widest text-gray-400">Sparepart</th>
                          <th className="p-4 text-[10px] font-black uppercase tracking-widest text-gray-400">Produk Diservis</th>
                          <th className="p-4 text-[10px] font-black uppercase tracking-widest text-gray-400">Customer</th>
                          <th className="p-4 text-[10px] font-black uppercase tracking-widest text-gray-400">Tiket</th>
                          <th className="p-4 text-center text-[10px] font-black uppercase tracking-widest text-gray-400">Qty</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-gray-50">
                        {usageLog.map(log => (
                          <tr key={log.id} className="hover:bg-gray-50/50 transition">
                            <td className="p-4 text-xs text-gray-500 font-medium whitespace-nowrap">
                              {log.usedAt?.toDate ? log.usedAt.toDate().toLocaleDateString('id-ID', { day: '2-digit', month: 'short', year: 'numeric' }) : '—'}
                            </td>
                            <td className="p-4">
                              <p className="font-black text-sm text-black">{log.sparepartName}</p>
                              {log.brand && <p className="text-[10px] text-gray-400">{log.brand}</p>}
                            </td>
                            <td className="p-4 text-xs font-bold text-gray-700">{log.productName || '—'}</td>
                            <td className="p-4 text-xs font-bold text-gray-700">{log.customerName || '—'}</td>
                            <td className="p-4">
                              {log.ticketId ? <span className="bg-gray-100 text-gray-600 px-2 py-1 rounded text-[9px] font-black uppercase">{log.ticketId}</span> : <span className="text-gray-300 text-xs">—</span>}
                            </td>
                            <td className="p-4 text-center font-black text-green-600">{log.quantity ?? 1}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}

            {/* CHART OF ACCOUNTS */}
            {sparepartTab === 'coa' && (
              <div className="space-y-6">
                <div className="bg-white p-6 rounded-2xl border border-gray-100">
                  <h3 className="text-sm font-black uppercase tracking-widest mb-4 flex items-center gap-2"><Plus size={16} className="text-green-600" /> Tambah Akun COA</h3>
                  <form onSubmit={handleAddCoa} className="grid grid-cols-1 md:grid-cols-4 gap-3">
                    <input required type="text" placeholder="Kode Akun (Cth: 5100)" value={newCoa.code} onChange={e => setNewCoa({ ...newCoa, code: e.target.value })} className="px-4 py-3 bg-gray-50 border border-gray-200 rounded-xl text-xs font-bold focus:outline-none focus:border-green-500" />
                    <input required type="text" placeholder="Nama Akun (Cth: Beban Sparepart Servis)" value={newCoa.name} onChange={e => setNewCoa({ ...newCoa, name: e.target.value })} className="md:col-span-2 px-4 py-3 bg-gray-50 border border-gray-200 rounded-xl text-xs font-bold focus:outline-none focus:border-green-500" />
                    <button type="submit" className="bg-green-600 text-white px-5 py-3 rounded-xl font-bold uppercase tracking-widest text-[10px] hover:bg-green-700 transition flex items-center justify-center gap-1.5">
                      <Plus size={14} /> Tambah Akun
                    </button>
                  </form>
                </div>

                <div className="bg-white border border-gray-100 rounded-2xl overflow-hidden">
                  <div className="p-5 border-b border-gray-100 bg-gray-50">
                    <h3 className="text-sm font-black uppercase tracking-widest flex items-center gap-2"><Landmark size={16} className="text-green-600" /> Daftar Chart of Accounts ({coaList.length})</h3>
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
                          <th className="p-4 text-[10px] font-black uppercase tracking-widest text-gray-400 w-32">Kode</th>
                          <th className="p-4 text-[10px] font-black uppercase tracking-widest text-gray-400">Nama Akun</th>
                          <th className="p-4 text-center text-[10px] font-black uppercase tracking-widest text-gray-400 w-24">Aksi</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-gray-50">
                        {[...coaList].sort((a, b) => (a.code || '').localeCompare(b.code || '')).map(c => (
                          <tr key={c.id} className="hover:bg-gray-50/50 transition">
                            <td className="p-4 font-black text-sm text-black">{c.code}</td>
                            <td className="p-4 text-xs font-bold text-gray-700">{c.name}</td>
                            <td className="p-4 text-center">
                              <button onClick={() => handleDeleteMaster('chart_of_accounts', c.id, `${c.code} — ${c.name}`)} className="text-red-400 hover:text-red-600 p-2 bg-white rounded-lg border border-gray-100 transition"><Trash2 size={14} /></button>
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

      {/* PO Modal */}
      {showPOModal && poTarget && (
        <div className="fixed inset-0 z-50 bg-black/40 backdrop-blur-sm flex items-center justify-center p-4" onClick={() => setShowPOModal(false)}>
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-sm p-6" onClick={e => e.stopPropagation()}>
            <div className="flex justify-between items-start mb-5">
              <div>
                <h3 className="text-sm font-black uppercase tracking-widest text-black">Buat PO Restock</h3>
                <p className="text-[11px] text-gray-400 font-medium mt-0.5">{poTarget.name}</p>
              </div>
              <button onClick={() => setShowPOModal(false)} className="text-gray-400 hover:text-black p-1 rounded-lg transition">
                <XIcon size={18} />
              </button>
            </div>
            <form onSubmit={handleSubmitPO} className="space-y-4">
              <div>
                <label className="text-[10px] font-black uppercase tracking-widest text-gray-500 block mb-1.5">Jumlah Order</label>
                <input
                  type="number"
                  min="1"
                  required
                  value={poForm.qty}
                  onChange={e => setPOForm({ ...poForm, qty: e.target.value })}
                  className="w-full px-4 py-3 bg-gray-50 border border-gray-200 rounded-xl text-sm font-black focus:outline-none focus:border-green-500"
                />
              </div>
              <div>
                <label className="text-[10px] font-black uppercase tracking-widest text-gray-500 block mb-1.5">Nama Supplier</label>
                <input
                  type="text"
                  required
                  placeholder="Cth: PT. Bose Indonesia"
                  value={poForm.supplier}
                  onChange={e => setPOForm({ ...poForm, supplier: e.target.value })}
                  className="w-full px-4 py-3 bg-gray-50 border border-gray-200 rounded-xl text-sm font-bold focus:outline-none focus:border-green-500"
                />
              </div>
              <div className="flex gap-2 pt-1">
                <button type="button" onClick={() => setShowPOModal(false)} className="flex-1 py-3 rounded-xl text-[11px] font-bold uppercase tracking-widest border border-gray-200 text-gray-500 hover:bg-gray-50 transition">
                  Batal
                </button>
                <button type="submit" className="flex-1 py-3 rounded-xl text-[11px] font-bold uppercase tracking-widest bg-green-600 text-white hover:bg-green-700 transition">
                  Buat PO
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
