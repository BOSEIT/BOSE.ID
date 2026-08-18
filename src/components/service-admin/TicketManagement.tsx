"use client";

import { useState, useEffect, useRef } from 'react';
import { db, auth, storage } from "@/lib/firebase";
import { collection, query, onSnapshot, doc, updateDoc, serverTimestamp, addDoc, getDocs, where, getDoc, writeBatch } from 'firebase/firestore';
import { ref as storageRef, uploadBytes, getDownloadURL } from 'firebase/storage';
import { MessageSquare, Wrench, Package, ChevronRight, ChevronLeft, X, Clock, CheckCircle2, DollarSign, LayoutList, Kanban, RotateCcw, GripHorizontal, Activity, ShieldCheck, Flame, Ban, Plus, Search, UserCheck, Upload, Calendar, Download, AlertTriangle, Eye, Send } from 'lucide-react';
import toast from 'react-hot-toast';
import { PremiumAlert } from '@/lib/premiumAlert';
import { createClient } from 'next-sanity';
import ServiceProductAutocomplete from '@/components/ServiceProductAutocomplete';
import * as XLSX from 'xlsx';

const sanityClient = createClient({
  projectId: process.env.NEXT_PUBLIC_SANITY_PROJECT_ID || '',
  dataset: process.env.NEXT_PUBLIC_SANITY_DATASET || 'production',
  apiVersion: '2024-01-01',
  useCdn: true,
});

interface TicketManagementProps {
  agent: any;
  activeBrandFilter: string;
  setActiveTab: (tab: string) => void;
  setSelectedChatTicketId: (id: string) => void;
  // Mode Frontliner — bisa lihat status & bikin Walk-In, tapi nggak bisa chat
  // atau ubah status tiket (drag, tagih fee, dsb).
  readOnly?: boolean;
}

export default function TicketManagement({ agent, activeBrandFilter, setActiveTab, setSelectedChatTicketId, readOnly = false }: TicketManagementProps) {
  const [tickets, setTickets] = useState<any[]>([]);
  const [stores, setStores] = useState<any[]>([]); // [+] Buat resolve kode cabang jadi nama toko
  const [viewMode, setViewMode] = useState('kanban');
  const [currentPage, setCurrentPage] = useState(1);
  const itemsPerPage = 15; 

  const [searchQuery, setSearchQuery] = useState('');
  const [ticketTypeFilter, setTicketTypeFilter] = useState<'ALL' | 'CUSTOMER' | 'INTERNAL'>('ALL');
  const [listStatusFilter, setListStatusFilter] = useState('All'); // [+] Filter kategori khusus tampilan List
  const [slaBreachOnly, setSlaBreachOnly] = useState(false); // [+] Toggle: tampilkan cuma tiket yang breach SLA
  const [confirmModal, setConfirmModal] = useState({ isOpen: false, ticketId: '', action: '', message: '', autoMessage: '' });
  const [cancelModal, setCancelModal] = useState({ isOpen: false, ticketId: '', fee: '150000' });
  // Aksi flow "Ready to Pickup" -> kirim (toko/kurir) — sebelumnya cuma bisa dipicu dari
  // Admin Chat Room, sekarang dibuka langsung dari kartu biar nggak perlu masuk chat dulu.
  const [shippingModal, setShippingModal] = useState({ isOpen: false, ticketId: '', type: 'store', storeName: '', courier: '', trackingNumber: '' });
  
  // STATE WALK-IN TICKET
  const [walkInModal, setWalkInModal] = useState(false);
  const [isSubmittingWalkIn, setIsSubmittingWalkIn] = useState(false);
  // Belum semua toko punya printer sticker terpasang — toggle ini biarin auto-print
  // di-skip sementara (tetap manual dulu) tanpa perlu ubah kode apa pun. Kesimpen di
  // localStorage per-browser, jadi begitu printer udah keinstall di komputer itu,
  // tinggal centang sekali dan auto-print langsung jalan lagi seterusnya.
  const [autoPrintLabel, setAutoPrintLabel] = useState(false);
  useEffect(() => {
    const saved = localStorage.getItem('walkin_auto_print_label');
    if (saved !== null) setAutoPrintLabel(saved === 'true');
  }, []);
  const toggleAutoPrintLabel = () => {
    setAutoPrintLabel(prev => {
      const next = !prev;
      localStorage.setItem('walkin_auto_print_label', String(next));
      return next;
    });
  };
  const [isSearchingEmail, setIsSearchingEmail] = useState(false);

  const [masterProducts, setMasterProducts] = useState<any[]>([]);
  const [walkInBrand, setWalkInBrand] = useState<string>('Bose');
  const [foundUser, setFoundUser] = useState<any>(null);
  const [foundUnits, setFoundUnits] = useState<any[]>([]);
  // Unit yang mau diservis belum tentu beli dari kita / masih terdaftar di akun
  // customer — biarin staff pindah ke pencarian produk manual walau member ketemu.
  const [useManualProduct, setUseManualProduct] = useState(false);

  // Warranty states
  type WarrantySource = 'OUR_ORDER' | 'EXTERNAL' | 'UNKNOWN';
  interface WarrantyInfo {
    found: boolean;
    inWarranty: boolean;
    pendingActivation: boolean; // order ditemukan tapi warrantyExpiry belum di-set (belum COMPLETED)
    expiryDate: string | null;
    orderId: string | null;
    productName: string | null;
  }
  const [warrantySource, setWarrantySource] = useState<WarrantySource>('UNKNOWN');
  const [warrantyInfo, setWarrantyInfo] = useState<WarrantyInfo | null>(null);
  const [orderIdInput, setOrderIdInput] = useState('');
  const [checkingWarranty, setCheckingWarranty] = useState(false);
  const [purchaseDate, setPurchaseDate] = useState('');
  const [warrantyProofUrl, setWarrantyProofUrl] = useState('');
  const [isUploadingProof, setIsUploadingProof] = useState(false);
  const proofFileRef = useRef<HTMLInputElement>(null);

  // Unit yang udah "di-antre" lewat "+ Tambah Unit Lain" — walkInForm.product/sn/issue/
  // kelengkapan + state garansi di atas selalu representasiin unit yang LAGI diisi
  // sekarang (belum masuk antrean). Data customer (name/email/phone/foundUser) dipakai
  // bareng buat semua unit dalam satu pengajuan.
  const [walkInUnits, setWalkInUnits] = useState<Array<{
    productName: string; sn: string; issue: string; kelengkapan: string;
    warrantySource: WarrantySource; warrantyInfo: WarrantyInfo | null; purchaseDate: string; warrantyProofUrl: string;
  }>>([]);

  const [walkInForm, setWalkInForm] = useState({
    name: '', email: '', phone: '', product: '', sn: '', issue: '', kelengkapan: '', originStore: ''
  });

  const isFirstSnapshot = useRef(true);

  // Klik-tahan-geser buat scroll papan ke samping — kolomnya banyak, scrollbar
  // horizontal tipis/gampang kelewatan, mouse biasa nggak bisa scroll ke samping
  // tanpa Shift, jadi orang kepaksa zoom out browser. Ini alternatifnya.
  const boardScrollRef = useRef<HTMLDivElement>(null);
  const isPanning = useRef(false);
  const panStartX = useRef(0);
  const panScrollLeft = useRef(0);
  const handleBoardMouseDown = (e: React.MouseEvent) => {
    if ((e.target as HTMLElement).closest('[draggable="true"]')) return;
    if (!boardScrollRef.current) return;
    isPanning.current = true;
    panStartX.current = e.pageX;
    panScrollLeft.current = boardScrollRef.current.scrollLeft;
    boardScrollRef.current.style.cursor = 'grabbing';
  };
  const handleBoardMouseMove = (e: React.MouseEvent) => {
    if (!isPanning.current || !boardScrollRef.current) return;
    e.preventDefault();
    boardScrollRef.current.scrollLeft = panScrollLeft.current - (e.pageX - panStartX.current);
  };
  const stopBoardPan = () => {
    isPanning.current = false;
    if (boardScrollRef.current) boardScrollRef.current.style.cursor = 'grab';
  };
  // Tombol panah buat geser papan — pelengkap drag-to-pan, biar nggak harus
  // ngejar scrollbar tipis di pojok bawah layar.
  const scrollBoard = (dir: 1 | -1) => {
    boardScrollRef.current?.scrollBy({ left: dir * 380, behavior: 'smooth' });
  };

  useEffect(() => {
    if (!agent) return;
    isFirstSnapshot.current = true;

    // [+] EFISIENSI: dispatcher cuma butuh pipeline aktif, bukan histori Cancelled/Closed selamanya.
    const q = query(collection(db, "tickets"), where("status", "not-in", ["Cancelled", "Closed"]));
    const unsubscribe = onSnapshot(q, (snapshot) => {
      setTickets(snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() })));

      // [+] NOTIFIKASI TIKET BARU: bunyi + toast, dilewatin di load pertama biar ga heboh pas buka halaman
      if (!isFirstSnapshot.current) {
        snapshot.docChanges().forEach(change => {
          if (change.type === 'added') {
            const t: any = { id: change.doc.id, ...change.doc.data() };
            playNewTicketSound();
            toast(`Tiket baru: ${t.userName || 'Pelanggan'} — ${t.productName || ''}`, { icon: '🔔', duration: 5000 });
          }
        });
      }
      isFirstSnapshot.current = false;
    }, (err) => console.warn("Tickets sync error:", err.message));

    return () => unsubscribe();
  }, [agent]);

  // [+] Bunyi notifikasi ringan pakai Web Audio API, ga perlu file audio eksternal
  const playNewTicketSound = () => {
    try {
      const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
      const ctx = new AudioCtx();
      [880, 1175].forEach((freq, i) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.value = freq;
        gain.gain.setValueAtTime(0.15, ctx.currentTime + i * 0.14);
        gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + i * 0.14 + 0.25);
        osc.connect(gain).connect(ctx.destination);
        osc.start(ctx.currentTime + i * 0.14);
        osc.stop(ctx.currentTime + i * 0.14 + 0.25);
      });
    } catch {
      // Non-fatal — beberapa browser butuh interaksi user dulu sebelum AudioContext aktif
    }
  };

  // Default brand toggle mengikuti filter brand admin yang sedang aktif
  useEffect(() => {
    if (activeBrandFilter && activeBrandFilter !== 'All') setWalkInBrand(activeBrandFilter);
  }, [activeBrandFilter]);

  useEffect(() => {
    const unsubStores = onSnapshot(collection(db, 'stores'), snap => setStores(snap.docs.map(d => ({ id: d.id, ...d.data() }))), (err) => console.warn("Stores sync error:", err.message));
    return () => unsubStores();
  }, []);

  // [+] Resolve kode cabang (mis. "gi") jadi nama toko yang bisa dibaca (mis. "Grand Indonesia")
  const getStoreName = (code: string) => stores.find(s => s.id === code)?.name || code;

  // [+] HYBRID FETCH: Produk warehouse (service_products per brand) + katalog Sanity khusus Bose
  useEffect(() => {
    const fetchMasterProducts = async () => {
      try {
        const qWarehouse = query(collection(db, "service_products"), where("brand", "==", walkInBrand));
        const warehouseSnap = await getDocs(qWarehouse);
        const warehouseProducts = warehouseSnap.docs.map(d => d.data().name);

        let sanityProducts: string[] = [];
        if (walkInBrand === 'Bose') {
          const sanityData = await sanityClient.fetch(`*[_type == "product"] { name }`);
          sanityProducts = sanityData.map((p: any) => p.name);
        }

        const merged = Array.from(new Set([...sanityProducts, ...warehouseProducts])).map(name => ({ name }));
        merged.sort((a, b) => a.name.localeCompare(b.name));
        setMasterProducts(merged);
      } catch (err) {
        console.warn("Gagal menarik master produk walk-in:", err);
      }
    };
    fetchMasterProducts();
  }, [walkInBrand]);

  // [+] FUNGSI: CARI KUSTOMER & PERANGKAT DARI DATABASE
  const handleSearchEmail = async () => {
    if (!walkInForm.email) return toast.error("Masukkan email terlebih dahulu.");
    setIsSearchingEmail(true);
    try {
      const qUser = query(collection(db, "users"), where("email", "==", walkInForm.email.toLowerCase()));
      const snapUser = await getDocs(qUser);
      
      if (!snapUser.empty) {
        const userData: any = { id: snapUser.docs[0].id, ...snapUser.docs[0].data() };
        setFoundUser(userData);
        setUseManualProduct(false);

// Cari perangkat milik kustomer ini
        const qUnits = query(collection(db, "customer_units"), where("userId", "==", userData.id));
        const snapUnits = await getDocs(qUnits);
        // [+] FIX TS ERROR: Tambahkan deklarasi tipe any[] dan (d.data() as any)
        const units: any[] = snapUnits.docs.map(d => ({ id: d.id, ...(d.data() as any) }));
        setFoundUnits(units); 
        
        // Auto-fill nama, nomor HP, dan jika punya device, set default ke device pertama
        setWalkInForm(prev => ({
           ...prev,
           name: userData.fullName || userData.firstName || '',
           phone: userData.mobile || '',
           product: units.length > 0 ? units[0].productName : '',
        }));

        toast.success("Akun kustomer ditemukan!");
      } else {
        setFoundUser(null);
        setFoundUnits([]);
        setUseManualProduct(false);
        setWalkInForm(prev => ({ ...prev, product: '', sn: '' }));
        toast.success("Email belum terdaftar. Melanjutkan sebagai Guest.");
      }
    } catch (e) {
      toast.error("Gagal mencari data kustomer.");
    } finally {
      setIsSearchingEmail(false);
    }
  };

  // FUNGSI: CEK GARANSI BERDASARKAN ORDER ID
  const handleOrderLookup = async () => {
    if (!orderIdInput.trim()) return toast.error("Masukkan Order ID terlebih dahulu.");
    setCheckingWarranty(true);
    try {
      const res = await fetch(`/api/orders/lookup?orderId=${encodeURIComponent(orderIdInput.trim())}`);
      if (!res.ok) {
        setWarrantyInfo({ found: false, inWarranty: false, pendingActivation: false, expiryDate: null, orderId: null, productName: null });
        toast.error("Order ID tidak ditemukan.");
        return;
      }
      const order = await res.json();
      const expiryDate = order.warrantyExpiry || null;
      const pendingActivation = !expiryDate; // order ditemukan tapi belum COMPLETED
      const inWarranty = expiryDate ? new Date(expiryDate) > new Date() : false;
      setWarrantyInfo({ found: true, inWarranty, pendingActivation, expiryDate, orderId: order.orderId, productName: order.items?.[0]?.name || null });
      // Auto-fill nama & email dari data order
      if (order.customerName && !walkInForm.name) setWalkInForm(prev => ({ ...prev, name: order.customerName }));
      if (order.customerEmail && !walkInForm.email) setWalkInForm(prev => ({ ...prev, email: order.customerEmail }));
    } catch {
      toast.error("Gagal menghubungi server.");
    } finally {
      setCheckingWarranty(false);
    }
  };

  // FUNGSI: UPLOAD FOTO STRUK KE FIREBASE STORAGE
  const handleProofUpload = async (file: File) => {
    setIsUploadingProof(true);
    try {
      const fileRef = storageRef(storage, `warranty-proofs/${Date.now()}-${file.name}`);
      await uploadBytes(fileRef, file);
      const url = await getDownloadURL(fileRef);
      setWarrantyProofUrl(url);
      toast.success("Foto struk berhasil diupload.");
    } catch {
      toast.error("Gagal upload foto struk.");
    } finally {
      setIsUploadingProof(false);
    }
  };

  const generateTicketId = (brand: string) => {
    const today = new Date();
    const dateString = `${String(today.getDate()).padStart(2, '0')}${String(today.getMonth() + 1).padStart(2, '0')}${today.getFullYear()}`;
    const suffix = String(Math.floor(1000 + Math.random() * 9000));
    const prefix = brand === 'Breville' ? 'BREVILLE' : 'BOSE';
    return `${prefix}${dateString}-${suffix}`;
  };

  // Satu PIN dipakai bareng buat SEMUA unit dalam satu pengajuan Walk-In (batch).
  const generatePin = () => Math.floor(100000 + Math.random() * 900000).toString();

  const handleAddAnotherWalkInUnit = () => {
    if (!walkInForm.product) return toast.error("Pilih produk dulu!");
    if (!walkInForm.issue) return toast.error("Isi kendala dulu!");
    setWalkInUnits(prev => [...prev, {
      productName: walkInForm.product, sn: walkInForm.sn, issue: walkInForm.issue, kelengkapan: walkInForm.kelengkapan,
      warrantySource, warrantyInfo, purchaseDate, warrantyProofUrl,
    }]);
    setWalkInForm(prev => ({ ...prev, product: '', sn: '', issue: '', kelengkapan: '' }));
    setUseManualProduct(false);
    setWarrantyInfo(null);
    setWarrantySource('UNKNOWN');
    setOrderIdInput('');
    setPurchaseDate('');
    setWarrantyProofUrl('');
    toast.success("Unit ditambahkan ke antrean.");
  };

  const handleRemoveQueuedWalkInUnit = (index: number) => {
    setWalkInUnits(prev => prev.filter((_, i) => i !== index));
  };

  const handleWalkInSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!walkInForm.name || !walkInForm.product || !walkInForm.issue) {
      return toast.error("Nama kustomer, produk, dan kendala wajib diisi!");
    }

    setIsSubmittingWalkIn(true);
    const toastId = toast.loading("Membuat tiket Walk-In...");

    // Buka window kosong DI SINI (bukan setelah await) — begitu ada async gap, browser
    // udah nggak nganggep ini "user gesture" lagi dan window.open bakal ke-block popup.
    // Diarahkan ke halaman label begitu ticket ID-nya udah ada. Skip total kalau toggle
    // auto-print lagi dimatiin (misal belum ada printer sticker terpasang) — begitu
    // dinyalain lagi nanti, ini otomatis balik jalan tanpa perlu ubah kode.
    const printWin = (autoPrintLabel && typeof window !== 'undefined') ? window.open('', '_blank', 'width=400,height=350') : null;

    // Nandain lagi nulis ke collection mana pas error, soalnya alur ini nulis
    // ke 4 tempat berbeda dan "permission-denied" doang nggak bilang yang mana.
    let step = 'inisialisasi';

    try {
      const finalUserId = foundUser ? foundUser.id : `GUEST-${Date.now()}`;
      const conciergeName = walkInBrand === 'Breville' ? 'Breville Care' : 'Bose Concierge';

      // Toko yang jadi Service Center (misal Pantai Indah Kapuk) bengkel teknisinya
      // fisik ada di situ juga — walk-in di toko ini langsung masuk antrean teknisi,
      // skip alur "kirim ke pusat -> terima di pusat" yang cuma perlu buat cabang lain.
      // Pakai toko asal yang dipilih staff (bisa beda dari toko login staff, misal
      // staff pusat input-in unit yang fisiknya masih ketinggalan di cabang).
      const selectedStoreId = walkInForm.originStore || agent.storeId;
      const originStore = stores.find(s => s.id === selectedStoreId);
      const isAtServiceCenter = !!originStore?.isServiceCenter;
      const initialStatus = isAtServiceCenter ? 'In Queue' : 'Awaiting Device';

      // Semua unit yang di-antre + unit yang lagi diisi sekarang — jadi tiket TERPISAH
      // per unit, tapi berbagi 1 PIN & batchId biar cukup lacak/print sekali buat semuanya.
      const allUnits = [...walkInUnits, {
        productName: walkInForm.product, sn: walkInForm.sn, issue: walkInForm.issue, kelengkapan: walkInForm.kelengkapan,
        warrantySource, warrantyInfo, purchaseDate, warrantyProofUrl,
      }];
      const pin = generatePin();
      const batchId = `BATCH-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
      const createdTickets: { id: string; productName: string }[] = [];

      // Semua unit ditulis lewat 1 writeBatch — commit-nya all-or-nothing. Sebelumnya
      // tiap unit di-await satu-satu di luar batch: kalau unit ke-3 dari 5 gagal, unit
      // 1-2 udah kepalang jadi tiket asli di database padahal staff cuma lihat 1 pesan
      // error umum, dan submit ulang bisa nge-dobelin unit yang sebenernya udah kebuat.
      // Dengan batch, gagal = nggak ada satu pun yang nyangkut, aman buat diulang.
      const batch = writeBatch(db);

      for (const unit of allUnits) {
        const customId = generateTicketId(walkInBrand);

        // Daftarkan unit ke customer_units jika belum ada
        const isExistingUnit = foundUnits.some(u => u.productName === unit.productName);
        if (!isExistingUnit) {
          step = 'customer_units';
          batch.set(doc(collection(db, "customer_units")), {
            userId: finalUserId,
            pin: pin,
            productName: unit.productName,
            sn: unit.sn.trim() || '',
            createdAt: serverTimestamp()
          });
        }

        // Hitung status warranty berdasarkan sumber
        let finalWarrantyStatus = 'PENDING_VERIFICATION';
        let finalWarrantyExpiry: string | null = null;
        let finalLinkedOrderId: string | null = null;

        if (unit.warrantySource === 'OUR_ORDER' && unit.warrantyInfo?.found) {
          finalWarrantyStatus = unit.warrantyInfo.inWarranty
            ? 'IN_WARRANTY'
            : unit.warrantyInfo.expiryDate
            ? 'OUT_OF_WARRANTY'
            : 'PENDING_ACTIVATION'; // Order ditemukan tapi belum COMPLETED
          finalWarrantyExpiry = unit.warrantyInfo.expiryDate;
          finalLinkedOrderId = unit.warrantyInfo.orderId;
        } else if (unit.warrantySource === 'EXTERNAL' && unit.purchaseDate) {
          const expiry = new Date(unit.purchaseDate);
          expiry.setFullYear(expiry.getFullYear() + 1);
          finalWarrantyExpiry = expiry.toISOString();
          finalWarrantyStatus = expiry > new Date() ? 'IN_WARRANTY' : 'OUT_OF_WARRANTY';
        }

        step = 'tickets (buat tiket utama)';
        batch.set(doc(db, "tickets", customId), {
          userId: finalUserId,
          userName: walkInForm.name,
          userEmail: walkInForm.email.toLowerCase() || 'walkin@store.local',
          phone: walkInForm.phone,
          productName: unit.productName,
          serialNumber: unit.sn.trim() || '-',
          issueSummary: unit.issue,
          kelengkapan: unit.kelengkapan,
          brand: walkInBrand,
          trackingPin: pin,
          batchId,
          status: initialStatus,
          origin: 'walk_in',
          location: selectedStoreId || 'Pusat',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
          ...(initialStatus === 'In Queue' && { techQueuedAt: serverTimestamp() }),
          totalCost: 0,
          unreadAdmin: false,
          unreadCustomer: true,
          lastMessage: "Perangkat diterima di Front Desk.",
          warrantySource: unit.warrantySource,
          warrantyStatus: finalWarrantyStatus,
          warrantyExpiry: finalWarrantyExpiry,
          linkedOrderId: finalLinkedOrderId,
          ...(unit.warrantyProofUrl && { warrantyProofUrl: unit.warrantyProofUrl }),
          ...(unit.purchaseDate && { warrantyPurchaseDate: unit.purchaseDate }),
        });

        step = 'tickets/messages (pesan pembuka)';
        batch.set(doc(collection(db, `tickets/${customId}/messages`)), {
          text: isAtServiceCenter
            ? `📦 Halo ${walkInForm.name}! Perangkat ${unit.productName} Anda telah kami terima di Service Center dan langsung masuk ke antrean teknisi kami.`
            : `📦 Halo ${walkInForm.name}! Perangkat ${unit.productName} Anda telah kami terima di Front Desk. Saat ini sedang menunggu proses pengiriman internal menuju Service Center Pusat kami.`,
          senderId: 'system',
          senderName: conciergeName,
          isSystem: true,
          createdAt: serverTimestamp()
        });

        step = 'tickets/logs (log internal)';
        batch.set(doc(collection(db, `tickets/${customId}/logs`)), {
          text: `Admin/Front Desk (${agent.name}) membuat tiket Walk-In. Perangkat berstatus ${initialStatus}${isAtServiceCenter ? ' (dibuat langsung di Service Center).' : ' (menunggu kirim ke Service Center Pusat).'}`,
          createdAt: serverTimestamp()
        });

        createdTickets.push({ id: customId, productName: unit.productName });
      }

      step = 'commit batch';
      await batch.commit();

      toast.success(`${createdTickets.length} tiket berhasil dibuat!`, { id: toastId });

      if (printWin) printWin.location.href = `/label/service-batch/${batchId}`;
      else if (autoPrintLabel) toast('Popup diblokir browser — buka manual: ' + `/label/service-batch/${batchId}`, { icon: '🖨️', duration: 6000 });

      setWalkInModal(false);
      setWalkInUnits([]);
      setWalkInForm({ name: '', email: '', phone: '', product: '', sn: '', issue: '', kelengkapan: '', originStore: agent.storeId || '' });
      setFoundUser(null);
      setFoundUnits([]);
      setUseManualProduct(false);
      setWarrantyInfo(null);
      setWarrantySource('UNKNOWN');
      setOrderIdInput('');
      setPurchaseDate('');
      setWarrantyProofUrl('');

      const listHtml = createdTickets.map(t => `<div style="font-size:11px; font-weight:700; margin-top:4px;">${t.id} — ${t.productName}</div>`).join('');
      // Auto-print mungkin lagi dimatiin (belum ada printer) — tetep kasih link manual
      // biar staff bisa cetak/lihat labelnya sendiri kapan aja tanpa nunggu toggle nyala.
      const printLinkHtml = `<div style="margin-top:14px;"><a href="/label/service-batch/${batchId}" target="_blank" style="font-size:10px; font-weight:800; text-transform:uppercase; letter-spacing:1px; color:#2563eb; text-decoration:underline;">🖨️ Buka / Cetak Label Manual</a></div>`;
      PremiumAlert.fire({
        title: 'Walk-In Sukses!',
        html: (isAtServiceCenter
          ? `Tiket langsung berstatus Antrean Teknisi (In Queue), karena toko ini adalah Service Center.`
          : `Tiket berstatus Menunggu Unit (Awaiting Device).<br>Klik tombol 'Kirim ke Service Center' saat unit sudah dikirim internal ke pusat.`
        ) + `<br><br>${listHtml}<br><br>Berikan data ini ke kustomer untuk Tracking:<br>PIN Tracking (berlaku buat semua unit): <b style="font-size:24px; letter-spacing:4px; color:#2563eb;">${pin}</b>${printLinkHtml}`,
        icon: 'success'
      });

    } catch (error: any) {
      console.error(`Walk-In Ticket Error (step: ${step}):`, error);
      const detail = error?.code || error?.message || 'Unknown error';
      toast.error(`Gagal di tahap "${step}": ${detail}`, { id: toastId, duration: 8000 });
      printWin?.close(); // Tiket gagal dibuat — tutup window kosong yang kadung kebuka
    } finally {
      setIsSubmittingWalkIn(false);
    }
  };

  const executeStatusUpdate = async () => {
    if (!confirmModal.ticketId || !confirmModal.action) return;
    const { ticketId, action, autoMessage } = confirmModal;
    const toastId = toast.loading("Memperbarui status...");
    
    try {
      const updatePayload: Record<string, any> = {
        status: action,
        updatedAt: serverTimestamp(),
        unreadCustomer: !!autoMessage,
        lastMessage: autoMessage || "Status diperbarui"
      };
      // Catat waktu masuk area teknis — dipakai untuk SLA timer di workspace teknisi
      if (action === 'In Queue') {
        updatePayload.techQueuedAt = serverTimestamp();
      }
      await updateDoc(doc(db, "tickets", ticketId), updatePayload);

      if (autoMessage) {
        await addDoc(collection(db, `tickets/${ticketId}/messages`), {
          text: autoMessage,
          senderId: 'system',
          senderName: 'System Update',
          isSystem: true,
          createdAt: serverTimestamp()
        });
      }

      await addDoc(collection(db, `tickets/${ticketId}/logs`), {
        text: `Admin/Front Desk (${agent.name}) memindahkan status ke: ${action}`,
        createdAt: serverTimestamp()
      });

      // [+] POIN 14: TEMBAK API EMAIL NOTIFIKASI OTOMATIS — nggak di-await, SMTP bisa
      // makan beberapa detik dan itu jangan sampai bikin staff nunggu cuma buat
      // pindah status 1 tiket. Jalan di background.
      (async () => {
        try {
           const tSnap = await getDoc(doc(db, "tickets", ticketId));
           if (tSnap.exists() && tSnap.data().userEmail) {
              const ticketData = tSnap.data();
              await fetch('/api/send-service-email', {
                 method: 'POST',
                 headers: { 'Content-Type': 'application/json' },
                 body: JSON.stringify({
                    email: ticketData.userEmail,
                    ticketId: ticketId,
                    status: action,
                    customerName: ticketData.userName,
                    productName: ticketData.productName,
                    message: autoMessage || "Status perbaikan perangkat Anda telah diperbarui."
                 })
              });
              // Kirim review request saat tiket Selesai/Completed (sekali saja)
              if (['Completed', 'Selesai', 'Ready to Pickup', 'Closed'].includes(action) && !ticketData.reviewEmailSent) {
                 await fetch('/api/send-service-email', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                       email: ticketData.userEmail,
                       ticketId: ticketId,
                       action: 'REVIEW_REQUEST',
                       customerName: ticketData.userName,
                       productName: ticketData.productName,
                    })
                 });
                 await updateDoc(doc(db, 'tickets', ticketId), { reviewEmailSent: true });
              }
           }
        } catch (emailErr) {
           console.warn("Gagal menembak API email notifikasi:", emailErr);
        }
      })();

      if (action === 'Closed') toast.success("Tiket masuk ke Arsip.", { id: toastId });
      else toast.success("Status diperbarui!", { id: toastId });
    } catch (error) {
      toast.error("Gagal memperbarui status", { id: toastId });
    } finally {
      setConfirmModal({ isOpen: false, ticketId: '', action: '', message: '', autoMessage: '' });
    }
  };

  const handleProcessShipping = async () => {
    const toastId = toast.loading("Memproses pengiriman...");
    try {
      let newStatus = '';
      let logText = '';
      let msgText = '';

      if (shippingModal.type === 'store') {
        if (!shippingModal.storeName) throw new Error("Pilih cabang tujuan pengiriman!");
        newStatus = 'Shipped to Store';
        logText = `Perangkat dikirim ke cabang: ${shippingModal.storeName}`;
        msgText = `🚚 [STATUS PENGIRIMAN]\nPerangkat Anda sedang dalam perjalanan pengiriman internal ke cabang **${shippingModal.storeName}**. \n\nKami akan menginformasikan kembali jika perangkat sudah tiba di toko dan siap diambil.`;
      } else {
        if (!shippingModal.courier || !shippingModal.trackingNumber) throw new Error("Lengkapi data kurir & nomor resi!");
        newStatus = 'Shipped to Customer';
        logText = `Perangkat dikirim ke alamat kustomer via ${shippingModal.courier.toUpperCase()} (Resi: ${shippingModal.trackingNumber})`;
        msgText = `🚚 [STATUS PENGIRIMAN]\nPerangkat Anda telah dikirim ke alamat Anda melalui kurir **${shippingModal.courier.toUpperCase()}**.\n\nNomor Resi: **${shippingModal.trackingNumber}**\n\nTerima kasih telah menggunakan layanan Bose Concierge.`;
      }

      await updateDoc(doc(db, "tickets", shippingModal.ticketId), {
        status: newStatus,
        shippingType: shippingModal.type,
        shippingStore: shippingModal.storeName || null,
        shippingCourier: shippingModal.courier || null,
        shippingResi: shippingModal.trackingNumber || null,
        updatedAt: serverTimestamp(),
        unreadCustomer: true,
        lastMessage: "Informasi Pengiriman Unit"
      });

      await addDoc(collection(db, `tickets/${shippingModal.ticketId}/messages`), { text: msgText, senderId: 'system', senderName: 'Bagian Pengiriman', isSystem: true, createdAt: serverTimestamp() });
      await addDoc(collection(db, `tickets/${shippingModal.ticketId}/logs`), { text: logText, createdAt: serverTimestamp() });

      const tSnap = await getDoc(doc(db, "tickets", shippingModal.ticketId));
      if (tSnap.exists() && tSnap.data().userEmail) {
        fetch('/api/send-service-email', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: tSnap.data().userEmail, ticketId: shippingModal.ticketId, status: newStatus, message: msgText })
        }).catch(err => console.warn("Email error:", err));
      }

      toast.success("Pengiriman berhasil diproses!", { id: toastId });
      setShippingModal({ isOpen: false, ticketId: '', type: 'store', storeName: '', courier: '', trackingNumber: '' });
    } catch (e: any) {
      toast.error(e.message || "Gagal memproses pengiriman.", { id: toastId });
    }
  };

  const handleProcessCancel = async () => {
    const feeAmount = Number(cancelModal.fee);
    const ticketId = cancelModal.ticketId;
    const toastId = toast.loading("Memproses pembatalan...");
    
    try {
      if (feeAmount > 0) {
         await updateDoc(doc(db, "tickets", ticketId), {
            status: 'Cancelled - Pending Payment', 
            cancelFee: feeAmount,
            updatedAt: serverTimestamp()
         });
         await addDoc(collection(db, `tickets/${ticketId}/messages`), {
            text: `[TAGIHAN BIAYA PENGECEKAN]\nPermintaan Anda dibatalkan. Sesuai ketentuan, terdapat Biaya Pengecekan sebesar Rp ${feeAmount.toLocaleString('id-ID')}.\nMohon selesaikan pembayaran ke rekening perusahaan dan unggah bukti transfer.`,
            senderId: 'system', senderName: 'Sistem Billing', isSystem: true, createdAt: serverTimestamp()
         });
         await addDoc(collection(db, `tickets/${ticketId}/logs`), { text: `Admin menagih Cancel Fee Rp ${feeAmount.toLocaleString('id-ID')}.`, createdAt: serverTimestamp() });
         toast.success("Tagihan dikirim!", { id: toastId });
      } else {
         await updateDoc(doc(db, "tickets", ticketId), { status: 'Cancelled', updatedAt: serverTimestamp() });
         await addDoc(collection(db, `tickets/${ticketId}/messages`), { text: `Tiket dibatalkan dan ditutup tanpa biaya.`, senderId: 'system', senderName: 'Sistem', isSystem: true, createdAt: serverTimestamp() });
         await addDoc(collection(db, `tickets/${ticketId}/logs`), { text: `Admin membatalkan tiket secara gratis.`, createdAt: serverTimestamp() });
         toast.success("Tiket Dibatalkan Gratis!", { id: toastId });
      }
    } catch (e) {
      toast.error("Gagal.", { id: toastId });
    } finally {
      setCancelModal({ isOpen: false, ticketId: '', fee: '150000' });
    }
  };

  // [+] TAMBAHAN: Handler Tukar Baru & Selesai Tukar (Admin)
  const handleTukarBaru = async (ticketId: string) => {
    const toastId = toast.loading("Memproses Tukar Baru...");
    try {
      const autoMsg = "🎉 Kabar baik! Unit Anda memenuhi syarat dan akan ditukar dengan UNIT BARU. Silakan berkoordinasi dengan admin/frontdesk melalui chat ini untuk proses serah terima.";
      await updateDoc(doc(db, 'tickets', ticketId), {
        isExchange: true,
        updatedAt: serverTimestamp(),
        unreadCustomer: true,
        lastMessage: autoMsg
      });
      await addDoc(collection(db, `tickets/${ticketId}/messages`), {
        text: autoMsg, senderId: 'system', senderName: 'System', isSystem: true, createdAt: serverTimestamp()
      });
      await addDoc(collection(db, `tickets/${ticketId}/logs`), {
        text: `Admin memproses TUKAR BARU (Exchange) untuk tiket ini.`, createdAt: serverTimestamp()
      });
      toast.success("Berhasil ditandai Tukar Baru!", { id: toastId });
    } catch (e) {
      toast.error("Gagal memproses.", { id: toastId });
    }
  };

  const handleSelesaiTukar = async (ticketId: string) => {
    const toastId = toast.loading("Mengarsipkan tiket...");
    try {
      await updateDoc(doc(db, 'tickets', ticketId), {
        status: 'Closed',
        completedAt: serverTimestamp(),
        updatedAt: serverTimestamp()
      });
      await addDoc(collection(db, `tickets/${ticketId}/logs`), {
        text: `Unit TUKAR BARU telah diambil pelanggan. Tiket selesai dan diarsipkan.`, createdAt: serverTimestamp()
      });
      toast.success("Tiket selesai dan diarsipkan!", { id: toastId });
    } catch (e) {
      toast.error("Gagal mengarsipkan.", { id: toastId });
    }
  };

  const handleDragStart = (e: any, ticketId: string) => {
    e.dataTransfer.setData("ticketId", ticketId);
  };

  const handleDrop = (e: any, targetColId: string) => {
    e.preventDefault();
    if (readOnly) return;
    const ticketId = e.dataTransfer.getData("ticketId");
    if (!ticketId) return;

    const ticket = tickets.find(t => t.id === ticketId);
    if (!ticket) return;

    let action = '';
    let message = '';
    let autoMessage = '';

    if (ticket.status === 'Consultation' && targetColId === 'Awaiting Device') {
       action = 'Awaiting Device';
       message = 'Terbitkan tiket untuk menunggu kedatangan perangkat?';
       autoMessage = `🛎️ Tiket perbaikan diterbitkan. Silakan kirimkan perangkat Anda.`;
    } else if (ticket.status === 'Awaiting Device' && ticket.origin === 'walk_in' && targetColId === 'Area Service') {
       // Walk-in dari cabang wajib lewat tombol "Kirim ke Service Center" dulu — nggak
       // bisa langsung digeser ke Area Teknisi, biar tetap ketrack unit ada di transit.
       toast.error("Unit Walk-In ini harus dikirim dulu ke Service Center. Pakai tombol 'Kirim ke Service Center' di kartu.");
       return;
    } else if (ticket.status === 'Awaiting Device' && targetColId === 'Area Service') {
       action = 'In Queue';
       message = 'Terima unit & teruskan ke antrean teknisi?';
       autoMessage = '📦 Perangkat Anda telah diterima dan masuk ke antrean teknisi.';
    } else if (ticket.status === 'In Transit to Center' && targetColId === 'Area Service') {
       action = 'In Queue';
       message = 'Konfirmasi unit sudah diterima di Service Center Pusat dan masuk ke antrean teknisi?';
       autoMessage = '✅ Perangkat Anda telah diterima di Service Center Pusat dan masuk ke antrean teknisi.';
    }

    if (action) setConfirmModal({ isOpen: true, ticketId, action, message, autoMessage });
    else toast.error("Geser kartu hanya untuk alur Consultation -> Awaiting Device -> Area Service.");
  };

  const getTimeElapsed = (timestamp: any) => {
    if (!timestamp) return '';
    const ms = typeof timestamp === 'string' ? new Date(timestamp).getTime() : (timestamp.toDate ? timestamp.toDate().getTime() : new Date(timestamp).getTime());
    const diffMins = Math.floor((Date.now() - ms) / 60000);
    if (diffMins < 1) return 'Baru saja';
    if (diffMins < 60) return `${diffMins}m lalu`;
    const diffHrs = Math.floor(diffMins / 60);
    if (diffHrs < 24) return `${diffHrs}j lalu`;
    return `${Math.floor(diffHrs / 24)}h lalu`;
  };

  // [+] Tanggal & jam lengkap tiket dibuat — dipakai sebagai tooltip di kartu kanban
  const getFullDate = (timestamp: any) => {
    if (!timestamp) return '-';
    const d = timestamp.toDate ? timestamp.toDate() : new Date(timestamp);
    return d.toLocaleString('id-ID', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' }) + ' WIB';
  };

  // [+] Versi ringkas (tanggal + jam) — dipakai di kolom "Dibuat" tampilan List
  const getShortDateTime = (timestamp: any) => {
    if (!timestamp) return { date: '-', time: '' };
    const d = timestamp.toDate ? timestamp.toDate() : new Date(timestamp);
    return {
      date: d.toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric' }),
      time: d.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' }),
    };
  };

  // Prioritas/garansi tetap didahulukan; aktivitas terbaru (updatedAt) cuma jadi
  // tie-breaker DI ANTARA tiket dengan level prioritas yang sama — biar kartu yang
  // baru ada chat/catatan teknisi naik ke atas tanpa nyerobot tiket prioritas lain.
  const sortByPriority = (arr: any[]) =>
    [...arr].sort((a, b) => {
      const score = (t: any) => (t.isWarranty ? 2 : 0) + (t.isPriority ? 1 : 0);
      const scoreDiff = score(b) - score(a);
      if (scoreDiff !== 0) return scoreDiff;
      return (b.updatedAt?.toMillis() || 0) - (a.updatedAt?.toMillis() || 0);
    });

  const getSLAInfo = (ticket: any) => {
    const toMs = (ts: any): number | null => {
      if (!ts) return null;
      if (ts.toDate) return ts.toDate().getTime();
      const d = new Date(ts);
      return isNaN(d.getTime()) ? null : d.getTime();
    };
    const fmt = (ms: number) => {
      const h = (Date.now() - ms) / 3600000;
      if (h < 1) return `${Math.floor(h * 60)}m`;
      if (h < 24) return `${Math.floor(h)}j`;
      const days = Math.floor(h / 24);
      const rem = Math.floor(h % 24);
      return rem > 0 ? `${days}h ${rem}j` : `${days}h`;
    };
    const colorTotal = (h: number | null) =>
      h === null ? '' : h < 24 ? 'bg-emerald-50 text-emerald-600 border-emerald-100' : h < 48 ? 'bg-amber-50 text-amber-600 border-amber-100' : 'bg-red-50 text-red-600 border-red-100';
    const colorTech = (h: number | null) =>
      h === null ? '' : h < 8 ? 'bg-emerald-50 text-emerald-600 border-emerald-100' : h < 24 ? 'bg-amber-50 text-amber-600 border-amber-100' : 'bg-red-50 text-red-600 border-red-100';
    const createdMs = toMs(ticket.createdAt);
    const techMs = toMs(ticket.techQueuedAt) || toMs(ticket.assignedAt);
    const totalHrs = createdMs ? (Date.now() - createdMs) / 3600000 : null;
    const techHrs = techMs ? (Date.now() - techMs) / 3600000 : null;
    return {
      total: createdMs ? fmt(createdMs) : null,
      tech: techMs ? fmt(techMs) : null,
      totalClass: colorTotal(totalHrs),
      techClass: colorTech(techHrs)
    };
  };

  const columns = [
    { id: 'Consultation', title: 'Konsultasi', statuses: ['Consultation'], icon: MessageSquare, badge: 'bg-blue-100 text-blue-700', border: 'border-blue-200' },
    { id: 'Awaiting Device', title: 'Menunggu Unit', statuses: ['Awaiting Device', 'In Transit to Center'], icon: Package, badge: 'bg-orange-100 text-orange-700', border: 'border-orange-200' },
    { id: 'Area Service', title: 'Area Teknisi', statuses: ['In Queue', 'On Check', 'Waiting Sparepart', 'Waiting Approval', 'In Repair', 'Waiting Cancel'], icon: Wrench, badge: 'bg-purple-100 text-purple-700', border: 'border-purple-200' },
    { id: 'Completed', title: 'Selesai & Pickup', statuses: ['Completed', 'Ready to Pickup', 'Ready to Ship', 'Shipped to Store', 'Shipped to Customer', 'Cancelled - Pending Payment'], icon: CheckCircle2, badge: 'bg-green-100 text-green-700', border: 'border-green-200' }
  ];

  // [+] SLA Breach — tiket aktif yang total waktunya udah masuk zona merah (>= 48j) atau fase teknisi >= 24j.
  // Dikecualikan: Closed/Cancelled (arsip) + semua status di kolom "Selesai & Pickup" —
  // itu udah beres dikerjakan staff, tinggal nunggu customer ambil/terima unitnya, jadi
  // nggak relevan ditandai "butuh perhatian segera" (dulu cuma 'Completed' yang dikecualikan,
  // Ready to Pickup/Shipped to Store dkk ikut nyalain banner padahal bola udah di customer).
  const isSLABreached = (ticket: any) => {
    const doneStatuses = ['Closed', 'Cancelled', ...columns.find(c => c.id === 'Completed')!.statuses];
    if (doneStatuses.includes(ticket.status)) return false;
    const sla = getSLAInfo(ticket);
    return sla.totalClass.includes('red') || sla.techClass.includes('red');
  };

  const filteredTickets = tickets.filter(t => {
    if (activeBrandFilter !== 'All' && t.brand !== activeBrandFilter) return false;

    if (ticketTypeFilter === 'CUSTOMER') {
      if (t.ticketType && t.ticketType !== 'CUSTOMER') return false;
    } else if (ticketTypeFilter === 'INTERNAL') {
      if (t.ticketType !== 'INTERNAL_STOCK_REPAIR') return false;
    }

    // [+] Filter kategori status — hanya berlaku di tampilan List (Papan sudah tersegmentasi lewat kolom)
    if (viewMode === 'list' && listStatusFilter !== 'All') {
      const col = columns.find(c => c.id === listStatusFilter);
      if (col && !col.statuses.includes(t.status)) return false;
    }

    if (slaBreachOnly && !isSLABreached(t)) return false;

    if (searchQuery) {
      const q = searchQuery.toLowerCase();
      return (
        t.id.toLowerCase().includes(q) ||
        (t.userName && t.userName.toLowerCase().includes(q)) ||
        (t.userEmail && t.userEmail.toLowerCase().includes(q)) ||
        (t.trackingPin && t.trackingPin.toLowerCase().includes(q)) ||
        (t.serialNumber && t.serialNumber.toLowerCase().includes(q))
      );
    }
    return true;
  });

  // [+] Dihitung dari brand-scoped tickets (bukan filteredTickets) biar banner tetap kelihatan walau lagi difilter status/pencarian lain
  const breachedTickets = tickets.filter(t => (activeBrandFilter === 'All' || t.brand === activeBrandFilter) && isSLABreached(t));

  const handleExportExcel = () => {
    if (filteredTickets.length === 0) {
      toast.error("Tidak ada data untuk diexport.");
      return;
    }
    const dataForExcel = filteredTickets.map((t, index) => ({
      "No": index + 1,
      "Ticket ID": t.id,
      "Dibuat": getFullDate(t.createdAt),
      "Pelanggan": t.userName || t.userEmail || 'Tamu',
      "No. Telepon": t.phone || '-',
      "Merk": t.brand || '-',
      "Perangkat": t.productName || '-',
      "Cabang Asal": t.location || '-',
      "Keluhan": t.issueSummary || '-',
      "Kelengkapan": t.kelengkapan || '-',
      "Status": t.status,
      "Teknisi": t.agentName || (t.agentEmail ? t.agentEmail.split('@')[0] : 'Belum Diambil'),
      "Garansi": t.isWarranty ? 'Ya' : 'Tidak',
    }));
    const worksheet = XLSX.utils.json_to_sheet(dataForExcel);
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, "Dispatcher Center");
    const wscols = [{wch: 5}, {wch: 18}, {wch: 26}, {wch: 20}, {wch: 15}, {wch: 10}, {wch: 25}, {wch: 14}, {wch: 35}, {wch: 25}, {wch: 16}, {wch: 20}, {wch: 8}];
    worksheet['!cols'] = wscols;
    XLSX.writeFile(workbook, `Dispatcher_Center_${activeBrandFilter}_${new Date().toISOString().slice(0,10)}.xlsx`);
    toast.success("Data berhasil diexport!");
  };

  return (
    <div className="p-6 md:p-8 h-full flex flex-col">
      {/* MODALS */}
      {confirmModal.isOpen && (
        <div className="fixed inset-0 z-[100] bg-black/60 flex items-center justify-center p-4 backdrop-blur-sm">
          <div className="bg-white p-8 rounded-3xl max-w-sm w-full shadow-2xl text-center">
            <ShieldCheck size={40} className="mx-auto text-black mb-4" />
            <h3 className="text-xl font-black uppercase tracking-widest mb-2">Konfirmasi</h3>
            <p className="text-gray-500 text-sm mb-6">{confirmModal.message}</p>
            <div className="flex gap-3">
               <button onClick={() => setConfirmModal({isOpen: false, ticketId: '', action: '', message: '', autoMessage: ''})} className="flex-1 py-3 bg-gray-100 font-bold rounded-xl text-xs uppercase hover:bg-gray-200">Batal</button>
               <button onClick={executeStatusUpdate} className="flex-1 py-3 bg-black text-white font-bold rounded-xl text-xs uppercase hover:bg-gray-800">Lanjutkan</button>
            </div>
          </div>
        </div>
      )}

      {cancelModal.isOpen && (
        <div className="fixed inset-0 z-[100] bg-black/60 flex items-center justify-center p-4 backdrop-blur-sm">
          <div className="bg-white p-8 rounded-3xl max-w-sm w-full shadow-2xl text-center">
            <Ban size={40} className="mx-auto text-red-500 mb-4" />
            <h3 className="text-xl font-black uppercase tracking-widest mb-2 text-red-600">Tagih Biaya Batal</h3>
            <input type="number" value={cancelModal.fee} onChange={e => setCancelModal({...cancelModal, fee: e.target.value})} className="w-full bg-gray-50 border border-gray-200 rounded-xl py-3 px-4 text-center font-black mt-4 mb-6 outline-none focus:border-red-500" />
            <div className="flex gap-3">
               <button onClick={() => setCancelModal({isOpen: false, ticketId: '', fee: '150000'})} className="flex-1 py-3 bg-gray-100 font-bold rounded-xl text-xs uppercase hover:bg-gray-200">Batal</button>
               <button onClick={handleProcessCancel} className="flex-1 py-3 bg-red-600 text-white font-bold rounded-xl text-xs uppercase hover:bg-red-700">Kirim Tagihan</button>
            </div>
          </div>
        </div>
      )}

      {shippingModal.isOpen && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
          <div className="bg-white rounded-3xl w-full max-w-md overflow-hidden shadow-2xl">
            <div className="p-6 border-b border-gray-100 flex justify-between items-center bg-blue-50">
              <h3 className="font-black text-blue-600 uppercase tracking-widest text-sm flex items-center gap-2"><Package size={18}/> Proses Pengiriman</h3>
              <button onClick={() => setShippingModal({ isOpen: false, ticketId: '', type: 'store', storeName: '', courier: '', trackingNumber: '' })} className="text-blue-400 hover:text-blue-600"><X size={20}/></button>
            </div>
            <div className="p-6">
              <div className="flex bg-gray-100 p-1 rounded-xl mb-6">
                <button onClick={() => setShippingModal({ ...shippingModal, type: 'store' })} className={`flex-1 py-2 rounded-lg text-[10px] font-black uppercase tracking-widest transition-all ${shippingModal.type === 'store' ? 'bg-white shadow-sm text-black' : 'text-gray-400 hover:text-gray-600'}`}>Ke Cabang Toko</button>
                <button onClick={() => setShippingModal({ ...shippingModal, type: 'customer' })} className={`flex-1 py-2 rounded-lg text-[10px] font-black uppercase tracking-widest transition-all ${shippingModal.type === 'customer' ? 'bg-white shadow-sm text-black' : 'text-gray-400 hover:text-gray-600'}`}>Ke Alamat Customer</button>
              </div>

              {shippingModal.type === 'store' ? (
                <div className="mb-6 animate-in fade-in zoom-in-95 duration-200">
                  <label className="text-[10px] font-bold text-gray-400 uppercase tracking-widest mb-2 block">Pilih Cabang Tujuan</label>
                  <select value={shippingModal.storeName} onChange={(e) => setShippingModal({ ...shippingModal, storeName: e.target.value })} className="w-full px-4 py-3 bg-gray-50 border border-gray-200 rounded-xl font-bold text-sm text-gray-800 focus:outline-none focus:border-blue-300">
                    <option value="">-- Pilih Toko --</option>
                    {stores.map(store => (<option key={store.id} value={store.name}>{store.name}</option>))}
                  </select>
                </div>
              ) : (
                <div className="mb-6 space-y-4 animate-in fade-in zoom-in-95 duration-200">
                  <div>
                    <label className="text-[10px] font-bold text-gray-400 uppercase tracking-widest mb-2 block">Pilih Kurir</label>
                    <select value={shippingModal.courier} onChange={(e) => setShippingModal({ ...shippingModal, courier: e.target.value })} className="w-full px-4 py-3 bg-gray-50 border border-gray-200 rounded-xl font-bold text-sm text-gray-800 focus:outline-none focus:border-blue-300">
                      <option value="">-- Pilih Kurir --</option>
                      <option value="JNE">JNE Express</option>
                      <option value="JNT">J&T Express</option>
                      <option value="Sicepat">SiCepat Ekspres</option>
                      <option value="Paxel">Paxel</option>
                      <option value="Lalamove">Lalamove / Grab / Gojek</option>
                    </select>
                  </div>
                  <div>
                    <label className="text-[10px] font-bold text-gray-400 uppercase tracking-widest mb-2 block">Nomor Resi</label>
                    <input type="text" value={shippingModal.trackingNumber} onChange={e => setShippingModal({ ...shippingModal, trackingNumber: e.target.value.toUpperCase() })} placeholder="Masukkan Resi / Link Tracking" className="w-full px-4 py-3 bg-gray-50 border border-gray-200 rounded-xl font-bold text-sm text-gray-800 focus:outline-none focus:border-blue-300" />
                  </div>
                </div>
              )}

              <div className="flex gap-2 border-t border-gray-100 pt-6">
                <button onClick={() => setShippingModal({ isOpen: false, ticketId: '', type: 'store', storeName: '', courier: '', trackingNumber: '' })} className="flex-1 py-3.5 text-xs font-bold text-gray-500 bg-gray-100 hover:bg-gray-200 rounded-xl transition">Kembali</button>
                <button onClick={handleProcessShipping} className="flex-[2] py-3.5 text-xs font-bold text-white bg-blue-600 hover:bg-blue-700 rounded-xl transition flex items-center justify-center gap-2"><Send size={14}/> Kirim &amp; Informasikan</button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* [+] MODAL WALK-IN TICKET */}
      {walkInModal && (
        <div className="fixed inset-0 z-[100] bg-black/60 flex items-center justify-center p-3 sm:p-4 backdrop-blur-sm animate-in fade-in duration-200">
          <div className="bg-white rounded-2xl sm:rounded-3xl w-full max-w-3xl max-h-[94vh] sm:max-h-[90vh] shadow-2xl relative flex flex-col overflow-hidden">

            {/* Header (sticky) */}
            <div className="flex items-center justify-between gap-3 px-5 sm:px-7 py-4 border-b border-gray-100 shrink-0">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-10 h-10 sm:w-11 sm:h-11 bg-blue-50 text-blue-600 rounded-xl flex items-center justify-center border border-blue-100 shrink-0"><Wrench size={20}/></div>
                <div className="min-w-0">
                  <h3 className="text-base sm:text-lg font-black uppercase tracking-tighter text-black leading-none truncate">Walk-In Ticket</h3>
                  <p className="text-[9px] sm:text-[10px] font-bold text-gray-400 uppercase tracking-widest mt-1 truncate">Buat Tiket Perbaikan Mandiri</p>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <div className="bg-gray-100 p-1 rounded-xl flex gap-1 border border-gray-200">
                  <button type="button" onClick={() => { setWalkInBrand('Bose'); setWalkInForm(prev => ({ ...prev, product: '' })); }} className={`px-2.5 sm:px-3 py-1.5 rounded-lg text-[9px] sm:text-[10px] font-bold uppercase tracking-widest transition-all ${walkInBrand === 'Bose' ? 'bg-black text-white shadow-sm' : 'text-gray-500 hover:text-black'}`}>Bose</button>
                  <button type="button" onClick={() => { setWalkInBrand('Breville'); setWalkInForm(prev => ({ ...prev, product: '' })); }} className={`px-2.5 sm:px-3 py-1.5 rounded-lg text-[9px] sm:text-[10px] font-bold uppercase tracking-widest transition-all ${walkInBrand === 'Breville' ? 'bg-black text-white shadow-sm' : 'text-gray-500 hover:text-black'}`}>Breville</button>
                </div>
                <button onClick={() => { setWalkInModal(false); setWalkInUnits([]); setWalkInForm({ name: '', email: '', phone: '', product: '', sn: '', issue: '', kelengkapan: '', originStore: agent.storeId || '' }); setFoundUser(null); setFoundUnits([]); setUseManualProduct(false); setWarrantyInfo(null); setWarrantySource('UNKNOWN'); setOrderIdInput(''); setPurchaseDate(''); setWarrantyProofUrl(''); }} className="text-gray-400 hover:text-black transition-colors shrink-0"><X size={18} /></button>
              </div>
            </div>

            {/* Body (scrollable, 2 kolom di layar lebar biar ga terlalu tinggi) */}
            <form id="walkInForm" onSubmit={handleWalkInSubmit} className="flex-1 overflow-y-auto custom-scrollbar px-5 sm:px-7 py-5">
              {walkInUnits.length > 0 && (
                <div className="bg-blue-50 border border-blue-100 rounded-xl p-3.5 mb-4 space-y-2">
                  <p className="text-[10px] font-black text-blue-600 uppercase tracking-widest">{walkInUnits.length} Unit Siap Diajukan</p>
                  {walkInUnits.map((u, i) => (
                    <div key={i} className="flex items-center justify-between bg-white rounded-lg px-3 py-2 border border-blue-100">
                      <span className="text-xs font-bold text-black line-clamp-1">{u.productName}</span>
                      <button type="button" onClick={() => handleRemoveQueuedWalkInUnit(i)} className="text-[10px] font-bold text-red-400 hover:text-red-600 uppercase tracking-widest shrink-0 ml-2">Hapus</button>
                    </div>
                  ))}
                </div>
              )}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-5">

                {/* KOLOM KIRI: Data Kustomer & Produk */}
                <div className="space-y-4">
                  <div className="bg-gray-50 p-3.5 rounded-xl border border-gray-100">
                    <label className="text-[10px] font-bold text-gray-500 uppercase tracking-widest mb-1 block">Email Kustomer (Cari Data)</label>
                    <div className="flex gap-2">
                      <input type="email" value={walkInForm.email} onChange={e => setWalkInForm({...walkInForm, email: e.target.value})} className="flex-1 min-w-0 border border-gray-200 rounded-lg p-2.5 text-sm font-medium outline-none focus:border-blue-500" placeholder="email@domain.com" />
                      <button type="button" onClick={handleSearchEmail} disabled={isSearchingEmail} className="bg-black text-white px-4 rounded-lg text-[10px] font-bold uppercase tracking-widest hover:bg-gray-800 disabled:opacity-50 flex items-center gap-1 shrink-0">
                        <Search size={14}/> Cek
                      </button>
                    </div>
                    {foundUser && <span className="inline-flex items-center gap-1 mt-2 text-[9px] font-black uppercase tracking-widest bg-green-100 text-green-700 px-2 py-0.5 rounded"><UserCheck size={12}/> Member Found</span>}
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="text-[10px] font-bold text-gray-500 uppercase tracking-widest mb-1 block">Nama Kustomer</label>
                      <input type="text" required value={walkInForm.name} onChange={e => setWalkInForm({...walkInForm, name: e.target.value})} className="w-full border border-gray-200 rounded-lg p-2.5 text-sm font-bold outline-none focus:border-blue-500" placeholder="John Doe" />
                    </div>
                    <div>
                      <label className="text-[10px] font-bold text-gray-500 uppercase tracking-widest mb-1 block">No. WhatsApp</label>
                      <input type="text" value={walkInForm.phone} onChange={e => setWalkInForm({...walkInForm, phone: e.target.value.replace(/[^0-9]/g, '')})} className="w-full border border-gray-200 rounded-lg p-2.5 text-sm font-bold outline-none focus:border-blue-500" placeholder="0812..." />
                    </div>
                  </div>

                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label className="text-[10px] font-bold text-gray-500 uppercase tracking-widest block">Produk / Model</label>
                      {foundUser && foundUnits.length > 0 && (
                        <button
                          type="button"
                          onClick={() => { setUseManualProduct(v => !v); setWalkInForm(prev => ({ ...prev, product: '' })); }}
                          className="text-[9px] font-bold uppercase tracking-widest text-blue-600 hover:text-blue-800 transition"
                        >
                          {useManualProduct ? '← Pilih dari unit terdaftar' : 'Produk lain? Cari manual'}
                        </button>
                      )}
                    </div>
                    {foundUser && foundUnits.length > 0 && !useManualProduct ? (
                      <select
                        required
                        value={walkInForm.product}
                        onChange={e => {
                          const unit = foundUnits.find((u: any) => u.productName === e.target.value);
                          setWalkInForm({ ...walkInForm, product: e.target.value, sn: unit?.sn || walkInForm.sn });
                        }}
                        className="w-full border border-gray-200 rounded-lg p-2.5 text-sm font-bold outline-none focus:border-blue-500 bg-white"
                      >
                        <option value="">-- Pilih Produk --</option>
                        {foundUnits.map((u: any) => <option key={u.id} value={u.productName}>{u.productName}</option>)}
                      </select>
                    ) : (
                      <ServiceProductAutocomplete
                        required
                        products={masterProducts}
                        value={walkInForm.product}
                        onChange={name => setWalkInForm({ ...walkInForm, product: name })}
                        placeholder="Ketik nama produk... (belum tentu beli di kita)"
                        inputClassName="w-full border border-gray-200 rounded-lg p-2.5 text-sm font-bold outline-none focus:border-blue-500 bg-white"
                      />
                    )}
                  </div>

                  <div>
                    <label className="text-[10px] font-bold text-gray-500 uppercase tracking-widest mb-1 block">Serial Number (SN) — Opsional</label>
                    <input type="text" value={walkInForm.sn} onChange={e => setWalkInForm({...walkInForm, sn: e.target.value.toUpperCase()})} className="w-full border border-gray-200 rounded-lg p-2.5 text-sm font-mono font-bold uppercase tracking-widest outline-none focus:border-blue-500" placeholder="Kosongkan jika pudar/hilang" />
                  </div>

                  <div>
                    <label className="text-[10px] font-bold text-gray-500 uppercase tracking-widest mb-1 block">Keluhan / Kerusakan</label>
                    <textarea required rows={3} value={walkInForm.issue} onChange={e => setWalkInForm({...walkInForm, issue: e.target.value})} className="w-full border border-gray-200 rounded-lg p-2.5 text-sm font-medium outline-none focus:border-blue-500 resize-none" placeholder="Deskripsikan kondisi unit saat diserahkan..."></textarea>
                  </div>

                  <div>
                    <label className="text-[10px] font-bold text-gray-500 uppercase tracking-widest mb-1 block">Kelengkapan yang Disertakan</label>
                    <input type="text" value={walkInForm.kelengkapan} onChange={e => setWalkInForm({...walkInForm, kelengkapan: e.target.value})} className="w-full border border-gray-200 rounded-lg p-2.5 text-sm font-medium outline-none focus:border-blue-500" placeholder="Cth: Charger, kabel USB-C, tanpa box" />
                  </div>
                </div>

                {/* KOLOM KANAN: Toko Asal + Verifikasi Garansi */}
                <div className="space-y-4 self-start">
                  <div className="bg-gray-50 p-3.5 rounded-xl border border-gray-100">
                    <label className="text-[10px] font-bold text-gray-500 uppercase tracking-widest mb-1 block">Toko Asal Barang</label>
                    <select
                      value={walkInForm.originStore}
                      onChange={e => setWalkInForm({ ...walkInForm, originStore: e.target.value })}
                      className="w-full border border-gray-200 rounded-lg p-2.5 text-sm font-bold outline-none focus:border-blue-500 bg-white"
                    >
                      {stores.map(store => (
                        <option key={store.id} value={store.id}>{store.name}{store.isServiceCenter ? ' (Service Center)' : ''}</option>
                      ))}
                    </select>
                    <p className="text-[9px] text-gray-400 mt-1">Pilih toko tempat barang secara fisik berada — kalau titip input-kan dari toko lain, pilih toko asalnya biar alur kirim ke Service Center tetap benar.</p>
                  </div>

                <div className="bg-gray-50 rounded-xl border border-gray-100 p-3.5 space-y-2.5">
                  <p className="text-[10px] font-black text-gray-500 uppercase tracking-widest">Verifikasi Garansi</p>

                  {/* Option: Beli di website/kasir */}
                  <label className={`flex items-start gap-3 p-3 rounded-lg border cursor-pointer transition-all ${warrantySource === 'OUR_ORDER' ? 'border-blue-400 bg-blue-50' : 'border-gray-200 bg-white hover:border-gray-300'}`}>
                    <input type="radio" name="warrantySource" value="OUR_ORDER" checked={warrantySource === 'OUR_ORDER'} onChange={() => { setWarrantySource('OUR_ORDER'); setWarrantyInfo(null); }} className="mt-0.5 shrink-0" />
                    <div className="flex-1 min-w-0">
                      <p className="text-xs font-bold text-gray-800">Beli di website / kasir kami</p>
                      <p className="text-[10px] text-gray-500 mt-0.5">Cari via Order ID dari struk / email konfirmasi</p>
                      {warrantySource === 'OUR_ORDER' && (
                        <div className="mt-2 flex gap-2">
                          <input type="text" value={orderIdInput} onChange={e => { setOrderIdInput(e.target.value.toUpperCase()); setWarrantyInfo(null); }} placeholder="Contoh: BOS-20240724-XXXX" className="flex-1 min-w-0 border border-gray-200 rounded-lg px-3 py-2 text-xs font-mono outline-none focus:border-blue-500" />
                          <button type="button" onClick={handleOrderLookup} disabled={checkingWarranty || !orderIdInput.trim()} className="bg-blue-600 text-white px-3 rounded-lg text-[9px] font-bold uppercase tracking-widest hover:bg-blue-700 disabled:opacity-40 shrink-0">
                            {checkingWarranty ? '...' : 'Cari'}
                          </button>
                        </div>
                      )}
                      {warrantySource === 'OUR_ORDER' && warrantyInfo && (
                        <div className={`mt-2 px-2.5 py-1.5 rounded-lg text-[10px] font-bold ${warrantyInfo.inWarranty ? 'bg-green-50 text-green-700 border border-green-200' : warrantyInfo.pendingActivation ? 'bg-blue-50 text-blue-700 border border-blue-200' : warrantyInfo.found ? 'bg-orange-50 text-orange-700 border border-orange-200' : 'bg-red-50 text-red-600 border border-red-200'}`}>
                          {warrantyInfo.inWarranty
                            ? `✓ Dalam Garansi — s.d. ${new Date(warrantyInfo.expiryDate!).toLocaleDateString('id-ID')}`
                            : warrantyInfo.pendingActivation
                            ? `ℹ Order ditemukan — garansi belum aktif (pesanan belum selesai)`
                            : warrantyInfo.found
                            ? `⚠ Garansi Habis — Expired ${warrantyInfo.expiryDate ? new Date(warrantyInfo.expiryDate).toLocaleDateString('id-ID') : '-'}`
                            : '✗ Order tidak ditemukan'}
                        </div>
                      )}
                    </div>
                  </label>

                  {/* Option: Beli di tempat lain */}
                  <label className={`flex items-start gap-3 p-3 rounded-lg border cursor-pointer transition-all ${warrantySource === 'EXTERNAL' ? 'border-amber-400 bg-amber-50' : 'border-gray-200 bg-white hover:border-gray-300'}`}>
                    <input type="radio" name="warrantySource" value="EXTERNAL" checked={warrantySource === 'EXTERNAL'} onChange={() => { setWarrantySource('EXTERNAL'); setWarrantyInfo(null); }} className="mt-0.5 shrink-0" />
                    <div className="flex-1 min-w-0">
                      <p className="text-xs font-bold text-gray-800">Beli di tempat lain</p>
                      <p className="text-[10px] text-gray-500 mt-0.5">Upload bukti pembelian (struk/invoice) — tanggal beli & masa garansi 1 tahun dihitung otomatis</p>
                      {warrantySource === 'EXTERNAL' && (
                        <div className="mt-2 space-y-2">
                          <div className="flex gap-2 items-center">
                            <Calendar size={13} className="text-gray-400 shrink-0" />
                            <input type="date" value={purchaseDate} onChange={e => setPurchaseDate(e.target.value)} max={new Date().toISOString().split('T')[0]} className="flex-1 min-w-0 border border-gray-200 rounded-lg px-3 py-2 text-xs outline-none focus:border-amber-500" />
                          </div>
                          {purchaseDate && (
                            <div className={`px-2.5 py-1.5 rounded-lg text-[10px] font-bold ${new Date(purchaseDate) > new Date(Date.now() - 365*24*60*60*1000) ? 'bg-green-50 text-green-700 border border-green-200' : 'bg-orange-50 text-orange-700 border border-orange-200'}`}>
                              {new Date(purchaseDate) > new Date(Date.now() - 365*24*60*60*1000)
                                ? `✓ Dalam Garansi — s.d. ${new Date(new Date(purchaseDate).setFullYear(new Date(purchaseDate).getFullYear()+1)).toLocaleDateString('id-ID')}`
                                : `⚠ Garansi Habis — Dibeli ${new Date(purchaseDate).toLocaleDateString('id-ID')}`}
                            </div>
                          )}
                          <div>
                            <input type="file" ref={proofFileRef} accept="image/*,.pdf" className="hidden" onChange={e => { if (e.target.files?.[0]) handleProofUpload(e.target.files[0]); }} />
                            <button type="button" onClick={() => proofFileRef.current?.click()} disabled={isUploadingProof} className="flex items-center gap-1.5 text-[10px] font-bold text-amber-700 bg-amber-100 border border-amber-200 px-3 py-1.5 rounded-lg hover:bg-amber-200 transition disabled:opacity-50">
                              <Upload size={12} /> {isUploadingProof ? 'Mengupload...' : warrantyProofUrl ? '✓ Bukti Pembelian Terupload' : 'Upload Bukti Pembelian'}
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  </label>

                  {/* Option: Tidak ada bukti */}
                  <label className={`flex items-start gap-3 p-3 rounded-lg border cursor-pointer transition-all ${warrantySource === 'UNKNOWN' ? 'border-gray-400 bg-gray-100' : 'border-gray-200 bg-white hover:border-gray-300'}`}>
                    <input type="radio" name="warrantySource" value="UNKNOWN" checked={warrantySource === 'UNKNOWN'} onChange={() => { setWarrantySource('UNKNOWN'); setWarrantyInfo(null); }} className="mt-0.5 shrink-0" />
                    <div>
                      <p className="text-xs font-bold text-gray-800">Tidak ada bukti pembelian</p>
                      <p className="text-[10px] text-gray-500 mt-0.5">Status: Perlu Verifikasi — after-sales akan follow up</p>
                    </div>
                  </label>
                </div>
                </div>

              </div>

              <button type="button" onClick={handleAddAnotherWalkInUnit} className="w-full mt-5 border-2 border-dashed border-gray-300 text-gray-500 rounded-xl py-3 text-[11px] font-bold uppercase tracking-widest hover:border-black hover:text-black transition">
                + Tambah Unit Servis Lain
              </button>
            </form>

            {/* Footer (sticky) */}
            <div className="px-5 sm:px-7 py-4 border-t border-gray-100 flex flex-col gap-3 shrink-0 bg-white">
              <label className="flex items-center gap-2 text-[10px] font-bold text-gray-500 uppercase tracking-widest cursor-pointer select-none w-max">
                <input type="checkbox" checked={autoPrintLabel} onChange={toggleAutoPrintLabel} className="accent-blue-600" />
                🖨️ Auto-print Label {autoPrintLabel ? '(Aktif)' : '(Nonaktif — belum ada printer? matiin dulu)'}
              </label>
              <div className="flex gap-3">
                <button type="button" onClick={() => { setWalkInModal(false); setWalkInUnits([]); setWalkInForm({ name: '', email: '', phone: '', product: '', sn: '', issue: '', kelengkapan: '', originStore: agent.storeId || '' }); setFoundUser(null); setFoundUnits([]); setUseManualProduct(false); setWarrantyInfo(null); setWarrantySource('UNKNOWN'); setOrderIdInput(''); setPurchaseDate(''); setWarrantyProofUrl(''); }} className="w-full py-3 sm:py-3.5 bg-gray-100 font-bold rounded-xl text-[11px] uppercase tracking-widest hover:bg-gray-200 transition text-gray-600">Batal</button>
                <button type="button" onClick={() => handleWalkInSubmit({ preventDefault: () => {} } as React.FormEvent)} disabled={isSubmittingWalkIn} className="w-full py-3 sm:py-3.5 bg-blue-600 text-white font-bold rounded-xl text-[11px] uppercase tracking-widest hover:bg-blue-700 transition disabled:opacity-50 flex justify-center items-center gap-2 shadow-md">
                  {isSubmittingWalkIn ? 'Menyimpan...' : walkInUnits.length > 0 ? `Generate ${walkInUnits.length + 1} Ticket` : 'Generate Ticket'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* HEADER */}
      <div className="flex flex-col 2xl:flex-row justify-between items-start 2xl:items-center mb-6 gap-4">
        <div className="flex items-center gap-4">
          <div>
            <h1 className="text-2xl font-black uppercase tracking-widest text-black flex items-center gap-2">
              <Activity size={24}/> Dispatcher Center
              {readOnly && (
                <span className="flex items-center gap-1 bg-gray-100 text-gray-500 border border-gray-200 px-2.5 py-1 rounded-lg text-[9px] font-black uppercase tracking-widest">
                  <Eye size={11}/> Mode Lihat Saja
                </span>
              )}
            </h1>
            <p className="text-xs text-gray-500 font-bold mt-1 uppercase tracking-widest">{readOnly ? 'Cek status tiket & bikin Walk-In. Chat & ubah status dikunci.' : 'Pantau dan kelola rute tiket.'}</p>
          </div>
          {viewMode === 'kanban' && (
            <div className="relative z-10 flex items-center gap-2 shrink-0">
              <button type="button" onClick={(e) => { e.stopPropagation(); scrollBoard(-1); }} title="Geser kiri" className="w-9 h-9 rounded-full bg-white shadow border border-gray-200 flex items-center justify-center text-gray-500 hover:text-black hover:shadow-md active:scale-90 transition cursor-pointer">
                <ChevronLeft size={16}/>
              </button>
              <button type="button" onClick={(e) => { e.stopPropagation(); scrollBoard(1); }} title="Geser kanan" className="w-9 h-9 rounded-full bg-white shadow border border-gray-200 flex items-center justify-center text-gray-500 hover:text-black hover:shadow-md active:scale-90 transition cursor-pointer">
                <ChevronRight size={16}/>
              </button>
            </div>
          )}
        </div>

        <div className="flex flex-wrap 2xl:flex-nowrap items-center gap-3 w-full 2xl:w-auto">
          {/* [+] Fitur Pencarian Customer Front Desk */}
          <div className="relative w-full sm:w-56 2xl:w-64 shrink-0">
            <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
            <input
              type="text"
              placeholder="Cari Nama, Email, ID Order..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full pl-10 pr-4 py-2.5 bg-white border border-gray-200 rounded-xl text-xs font-bold focus:outline-none focus:border-black focus:ring-2 focus:ring-black/5 transition"
            />
          </div>

          <div className="bg-gray-100 p-1 rounded-xl flex gap-1 border border-gray-200 w-full sm:w-auto justify-center shrink-0">
            <button onClick={() => setTicketTypeFilter('ALL')} className={`px-3 py-2 rounded-lg text-[10px] font-bold uppercase tracking-widest transition-all ${ticketTypeFilter === 'ALL' ? 'bg-white shadow-sm' : 'text-gray-500 hover:text-black'}`}>Semua</button>
            <button onClick={() => setTicketTypeFilter('CUSTOMER')} className={`px-3 py-2 rounded-lg text-[10px] font-bold uppercase tracking-widest transition-all ${ticketTypeFilter === 'CUSTOMER' ? 'bg-white shadow-sm' : 'text-gray-500 hover:text-black'}`}>Kustomer</button>
            <button onClick={() => setTicketTypeFilter('INTERNAL')} className={`px-3 py-2 rounded-lg text-[10px] font-bold uppercase tracking-widest transition-all ${ticketTypeFilter === 'INTERNAL' ? 'bg-white text-red-600 shadow-sm' : 'text-gray-500 hover:text-black'}`}>Stok Internal</button>
          </div>

          <button onClick={() => setWalkInModal(true)} className="w-full sm:w-auto bg-blue-600 text-white px-4 py-2.5 rounded-xl text-[10px] font-bold uppercase tracking-widest hover:bg-blue-700 transition shadow-sm flex justify-center items-center gap-2 shrink-0">
            <Plus size={14} /> Walk-In
          </button>

          <div className="bg-gray-100 p-1 rounded-xl flex gap-1 border border-gray-200 w-full sm:w-auto justify-center shrink-0">
            <button onClick={() => setViewMode('kanban')} className={`px-4 py-2 rounded-lg text-xs font-bold uppercase tracking-widest transition-all ${viewMode === 'kanban' ? 'bg-white shadow-sm' : 'text-gray-500 hover:text-black'}`}><Kanban size={14} className="inline mr-1"/> Papan</button>
            <button onClick={() => setViewMode('list')} className={`px-4 py-2 rounded-lg text-xs font-bold uppercase tracking-widest transition-all ${viewMode === 'list' ? 'bg-white shadow-sm' : 'text-gray-500 hover:text-black'}`}><LayoutList size={14} className="inline mr-1"/> List</button>
          </div>

          <button onClick={handleExportExcel} title="Export data yang lagi ditampilkan ke Excel" className="bg-emerald-600 text-white p-2.5 rounded-xl hover:bg-emerald-700 transition shadow-sm shrink-0">
            <Download size={16} />
          </button>
        </div>
      </div>

      {/* [+] SLA BREACH ALERT */}
      {breachedTickets.length > 0 && (
        <button
          onClick={() => { setSlaBreachOnly(v => !v); setViewMode('list'); }}
          className={`mb-4 w-full flex items-center justify-between gap-3 px-5 py-3 rounded-2xl border text-left transition shrink-0 ${slaBreachOnly ? 'bg-red-600 border-red-600 text-white' : 'bg-red-50 border-red-200 text-red-700 hover:bg-red-100'}`}
        >
          <span className="flex items-center gap-2 text-xs font-black uppercase tracking-widest">
            <AlertTriangle size={16} /> {breachedTickets.length} tiket melewati batas SLA — butuh perhatian segera
          </span>
          <span className="text-[10px] font-bold uppercase tracking-widest underline underline-offset-2 shrink-0">
            {slaBreachOnly ? 'Tampilkan Semua' : 'Lihat Tiket Ini'}
          </span>
        </button>
      )}

      {/* [+] Filter kategori status — cuma muncul di tampilan List, di Papan sudah kepisah lewat kolom */}
      {viewMode === 'list' && (
        <div className="flex gap-2 overflow-x-auto pb-3 custom-scrollbar shrink-0">
          <button onClick={() => setListStatusFilter('All')} className={`px-4 py-2 rounded-full text-[10px] font-extrabold uppercase tracking-widest flex-shrink-0 transition-colors border ${listStatusFilter === 'All' ? 'bg-black text-white border-black' : 'bg-white text-gray-500 border-gray-200 hover:border-gray-400'}`}>
            Semua Kategori
          </button>
          {columns.map(col => (
            <button key={col.id} onClick={() => setListStatusFilter(col.id)} className={`px-4 py-2 rounded-full text-[10px] font-extrabold uppercase tracking-widest flex-shrink-0 flex items-center gap-2 transition-colors border ${listStatusFilter === col.id ? `${col.badge} border-transparent` : 'bg-white text-gray-500 border-gray-200 hover:border-gray-400'}`}>
              <col.icon size={12}/> {col.title}
            </button>
          ))}
        </div>
      )}

      {viewMode === 'kanban' && (
        <div
          ref={boardScrollRef}
          onMouseDown={handleBoardMouseDown}
          onMouseMove={handleBoardMouseMove}
          onMouseUp={stopBoardPan}
          onMouseLeave={stopBoardPan}
          className="flex gap-4 overflow-x-auto pb-4 custom-scrollbar flex-1 min-h-0 cursor-grab select-none scroll-smooth"
        >
          {columns.map(col => {
            const colTickets = sortByPriority(filteredTickets.filter(t => col.statuses.includes(t.status)));
            return (
              <div key={col.id} className="min-w-[300px] w-1/4 flex flex-col rounded-2xl border border-gray-100 overflow-hidden bg-gray-50/40" onDragOver={(e) => e.preventDefault()} onDrop={(e) => handleDrop(e, col.id)}>
                {/* Column header */}
                <div className="px-4 py-3 flex justify-between items-center border-b border-gray-100 bg-white shrink-0">
                  <h2 className="text-[11px] font-black uppercase tracking-widest text-gray-700 flex items-center gap-2">
                    <col.icon size={13}/> {col.title}
                  </h2>
                  <span className={`text-[10px] font-black px-2.5 py-1 rounded-lg border ${col.badge} ${col.border}`}>{colTickets.length}</span>
                </div>

                {/* Cards */}
                <div className="flex-1 overflow-y-auto p-3 space-y-2.5 custom-scrollbar">
                  {colTickets.length === 0 && (
                    <div className="text-center py-8">
                      <p className="text-[10px] font-bold text-gray-300 uppercase tracking-widest">Kosong</p>
                    </div>
                  )}
                  {colTickets.map(ticket => {
                    const isInternal = ticket.ticketType === 'INTERNAL_STOCK_REPAIR';

                    // Palet warna kartu Admin berdasarkan status biaya
                    const costCardTheme = 
                      ticket.costStatus === 'Approved' ? 'bg-emerald-50/40 border-emerald-300 shadow-[0_0_15px_rgba(16,185,129,0.12)]' :
                      (ticket.costStatus === 'Awaiting Approval' || ticket.status === 'Waiting Approval') ? 'bg-amber-50/50 border-amber-300 shadow-[0_0_15px_rgba(251,191,36,0.15)]' :
                      (ticket.costStatus === 'Rejected' || ticket.status === 'Waiting Cancel') ? 'bg-red-50/40 border-red-300 shadow-[0_0_15px_rgba(239,68,68,0.12)]' :
                      ticket.costStatus === 'Needs Pricing' ? 'bg-purple-50/30 border-purple-200' :
                      ticket.isExchange ? 'bg-amber-50 border-amber-400 shadow-[0_0_15px_rgba(251,191,36,0.2)]' :
                      isInternal ? 'border-red-100 hover:border-red-300 hover:shadow-sm bg-white' :
                      'border-gray-200 hover:border-gray-400 hover:shadow-sm bg-white';

                    // Warna garis aksen atas
                    const topStripeColor =
                      ticket.costStatus === 'Approved' ? 'bg-emerald-500' :
                      (ticket.costStatus === 'Awaiting Approval' || ticket.status === 'Waiting Approval') ? 'bg-amber-500' :
                      (ticket.costStatus === 'Rejected' || ticket.status === 'Waiting Cancel') ? 'bg-red-500' :
                      ticket.costStatus === 'Needs Pricing' ? 'bg-purple-500' :
                      isInternal ? 'bg-red-400' :
                      ticket.isExchange ? 'bg-amber-500' :
                      ticket.isWarranty ? 'bg-amber-400' :
                      ticket.isPriority ? 'bg-rose-500' : 'bg-gray-200';

                    return (
                      <div
                        key={ticket.id}
                        draggable={!readOnly && ['Consultation', 'Awaiting Device', 'In Transit to Center'].includes(ticket.status)}
                        onDragStart={(e) => handleDragStart(e, ticket.id)}
                        className={`relative rounded-2xl border-2 transition-all group overflow-hidden ${
                          !readOnly && ['Consultation', 'Awaiting Device', 'In Transit to Center'].includes(ticket.status) ? 'cursor-grab active:cursor-grabbing' : 'cursor-default'
                        } ${costCardTheme}`}
                      >
                        {/* Badge Tukar Baru */}
                        {ticket.isExchange && (
                          <div className="absolute top-2.5 right-2.5 bg-amber-500 text-white text-[9px] font-bold px-2 py-0.5 rounded-full uppercase tracking-wider shadow-sm z-10">
                            Proses Tukar Baru
                          </div>
                        )}
                        {/* Top accent stripe */}
                        <div className={`h-1 ${topStripeColor}`} />

                        <div className="p-4">
                          {/* Header: ID + elapsed */}
                          <div className="flex justify-between items-start mb-2.5">
                            <div className="flex flex-col gap-1">
                              <span className="text-[10px] font-black uppercase tracking-widest text-gray-400 font-mono">{ticket.id}</span>
                              <div className="flex items-center gap-1 flex-wrap">
                                {isInternal && <span className="text-[8px] font-black uppercase bg-red-100 text-red-700 border border-red-200 px-1.5 py-0.5 rounded">INTERNAL</span>}
                                {ticket.isWarranty && <span className="text-[8px] font-black uppercase bg-amber-50 text-amber-600 border border-amber-200 px-1.5 py-0.5 rounded flex items-center gap-0.5">⚑ PRIORITAS GARANSI</span>}
                                {!ticket.isWarranty && ticket.isPriority && <span className="text-[8px] font-black uppercase bg-rose-50 text-rose-600 border border-rose-200 px-1.5 py-0.5 rounded flex items-center gap-0.5">🔥 PRIORITAS</span>}
                                
                                {/* Palet Badge Status Biaya */}
                                {ticket.costStatus === 'Approved' && (
                                  <span className="text-[8px] font-black uppercase bg-emerald-100 text-emerald-800 border border-emerald-300 px-1.5 py-0.5 rounded flex items-center gap-0.5">
                                    ✅ BIAYA DI-ACC {ticket.totalCost > 0 && `(Rp ${Number(ticket.totalCost).toLocaleString('id-ID')})`}
                                  </span>
                                )}
                                {(ticket.costStatus === 'Awaiting Approval' || ticket.status === 'Waiting Approval') && (
                                  <span className="text-[8px] font-black uppercase bg-amber-100 text-amber-800 border border-amber-300 px-1.5 py-0.5 rounded flex items-center gap-0.5">
                                    ⏳ MENUNGGU ACC {ticket.totalCost > 0 && `(Rp ${Number(ticket.totalCost).toLocaleString('id-ID')})`}
                                  </span>
                                )}
                                {(ticket.costStatus === 'Rejected' || ticket.status === 'Waiting Cancel') && (
                                  <span className="text-[8px] font-black uppercase bg-red-100 text-red-800 border border-red-300 px-1.5 py-0.5 rounded flex items-center gap-0.5">
                                    ❌ BIAYA DITOLAK
                                  </span>
                                )}
                                {ticket.costStatus === 'Needs Pricing' && (
                                  <span className="text-[8px] font-black uppercase bg-purple-100 text-purple-800 border border-purple-300 px-1.5 py-0.5 rounded flex items-center gap-0.5">
                                    ⚡ BUTUH HARGA
                                  </span>
                                )}
                              </div>
                            </div>
                            <div className="flex items-center gap-1.5 shrink-0">
                              <span className="text-[9px] font-bold text-gray-300" title={`Dibuat: ${getFullDate(ticket.createdAt)}`}>{getTimeElapsed(ticket.createdAt)}</span>
                              {ticket.unreadAdmin && <span className="w-2 h-2 rounded-full bg-red-500 animate-pulse shrink-0" />}
                            </div>
                          </div>

                          {/* Product name */}
                          <h3 className="font-black text-sm text-black line-clamp-1 mb-1">{ticket.productName}</h3>

                          {/* Customer / SN reference */}
                          {isInternal ? (
                            <div className="flex items-center gap-1.5 mb-2">
                              <span className="text-[9px] font-black text-gray-300 uppercase tracking-widest">SN</span>
                              <span className="text-[10px] font-black text-gray-600 font-mono truncate">{ticket.snReference?.sn || ticket.serialNumber || '-'}</span>
                            </div>
                          ) : (
                            <div className="flex items-center gap-1.5 mb-2 flex-wrap">
                              <p className="text-[10px] text-gray-500 font-bold uppercase line-clamp-1">{ticket.userName || 'Walk-In'}</p>
                              {ticket.phone && <span className="text-[9px] font-semibold text-gray-400">📞 {ticket.phone}</span>}
                              {ticket.location && <span className="text-[8px] font-black uppercase bg-blue-50 text-blue-600 border border-blue-100 px-1.5 py-0.5 rounded shrink-0">📍 {getStoreName(ticket.location)}</span>}
                            </div>
                          )}

                          {/* Issue summary */}
                          {ticket.issueSummary && (
                            <p className="text-[10px] text-gray-400 line-clamp-2 mb-2 leading-relaxed">{ticket.issueSummary}</p>
                          )}

                          {/* SLA Timers */}
                          {(() => { const sla = getSLAInfo(ticket); return (sla.total || sla.tech) ? (
                            <div className="flex flex-wrap gap-1 mb-3">
                              {sla.total && <span className={`text-[7px] font-black uppercase tracking-widest px-1.5 py-0.5 rounded border ${sla.totalClass}`}>⏱ {sla.total}</span>}
                              {sla.tech && <span className={`text-[7px] font-black uppercase tracking-widest px-1.5 py-0.5 rounded border ${sla.techClass}`}>🔧 {sla.tech}</span>}
                            </div>
                          ) : null; })()}

{/* KUMPULAN TOMBOL AKSI COMPACT (AUTO MENYESUAIKAN KOLOM) */}
                          <div className="mb-3 flex flex-wrap gap-1.5">

                            {/* Walk-In dari cabang — belum dikirim ke Service Center Pusat */}
                            {!readOnly && ticket.status === 'Awaiting Device' && ticket.origin === 'walk_in' && (
                              <button
                                onClick={() => setConfirmModal({
                                  isOpen: true, ticketId: ticket.id, action: 'In Transit to Center',
                                  message: `Kirim unit ini secara internal ke Service Center Pusat${(() => { const c = stores.find(s => s.isServiceCenter); return c ? ` (${c.name})` : ''; })()}?`,
                                  autoMessage: '🚚 Perangkat Anda sedang dalam proses pengiriman internal menuju Service Center Pusat kami.'
                                })}
                                className="flex-1 bg-blue-50 border border-blue-200 text-blue-600 py-1.5 rounded-xl text-[9px] font-bold uppercase tracking-widest hover:bg-blue-100 transition flex items-center justify-center gap-1"
                              >
                                <Send size={10}/> Kirim ke Service Center
                              </button>
                            )}

                            {/* Walk-In dalam perjalanan ke Service Center Pusat */}
                            {!readOnly && ticket.status === 'In Transit to Center' && (
                              <button
                                onClick={() => setConfirmModal({
                                  isOpen: true, ticketId: ticket.id, action: 'In Queue',
                                  message: 'Konfirmasi unit sudah diterima di Service Center Pusat dan masuk ke antrean teknisi?',
                                  autoMessage: '✅ Perangkat Anda telah diterima di Service Center Pusat dan masuk ke antrean teknisi.'
                                })}
                                className="flex-1 bg-indigo-600 text-white py-1.5 rounded-xl text-[9px] font-bold uppercase tracking-widest hover:bg-indigo-700 transition flex items-center justify-center gap-1"
                              >
                                <Package size={10}/> Terima di Service Center
                              </button>
                            )}

                            {/* Waiting Cancel */}
                            {!readOnly && ticket.status === 'Waiting Cancel' && (
                              <>
                                <button onClick={() => setCancelModal({isOpen: true, ticketId: ticket.id, fee: '150000'})} className="flex-1 bg-red-50 border border-red-200 text-red-600 py-1.5 rounded-xl text-[9px] font-bold uppercase tracking-widest hover:bg-red-100 transition flex items-center justify-center gap-1"><DollarSign size={10}/> Tagih Fee</button>
                                <button onClick={() => setConfirmModal({isOpen: true, ticketId: ticket.id, action: 'Ready to Pickup', message: 'Batal tanpa biaya?', autoMessage: 'Dibatalkan tanpa biaya. Siap diambil.'})} className="flex-1 bg-gray-100 py-1.5 rounded-xl text-[9px] font-bold uppercase tracking-widest hover:bg-gray-200 transition flex items-center justify-center gap-1"><Ban size={10}/> Batal Gratis</button>
                              </>
                            )}

                            {/* Cancelled - Pending Payment */}
                            {!readOnly && ticket.status === 'Cancelled - Pending Payment' && (
                              <div className="w-full p-2 bg-orange-50 border border-orange-200 rounded-xl">
                                <p className="text-[9px] font-black text-orange-700 uppercase tracking-widest mb-1.5 text-center">
                                  Menunggu Bayar Rp {Number(ticket.cancelFee || 0).toLocaleString('id-ID')}
                                </p>
                                <button
                                  onClick={async () => {
                                    const toastId = toast.loading("Menutup tiket...");
                                    try {
                                      await updateDoc(doc(db, "tickets", ticket.id), { status: 'Cancelled', cancelFeePaid: true, updatedAt: serverTimestamp() });
                                      await addDoc(collection(db, `tickets/${ticket.id}/messages`), { text: `✅ Pembayaran Cancel Fee Rp ${Number(ticket.cancelFee || 0).toLocaleString('id-ID')} telah dikonfirmasi. Tiket resmi ditutup. Terima kasih.`, senderId: 'system', senderName: 'Sistem Billing', isSystem: true, createdAt: serverTimestamp() });
                                      await addDoc(collection(db, `tickets/${ticket.id}/logs`), { text: `Admin mengkonfirmasi pembayaran cancel fee Rp ${Number(ticket.cancelFee || 0).toLocaleString('id-ID')}. Tiket ditutup.`, createdAt: serverTimestamp() });
                                      toast.success("Tiket ditutup!", { id: toastId });
                                    } catch { toast.error("Gagal menutup tiket.", { id: toastId }); }
                                  }}
                                  className="w-full bg-orange-600 text-white hover:bg-orange-700 py-1.5 rounded-xl text-[9px] font-black uppercase tracking-widest transition flex items-center justify-center gap-1"
                                >
                                  <CheckCircle2 size={10}/> Konfirmasi Selesai
                                </button>
                              </div>
                            )}

                            {/* Area Service (Tarik & Batalkan) */}
                            {!readOnly && col.id === 'Area Service' && !isInternal && !['Waiting Cancel', 'Ready to Pickup', 'Cancelled - Pending Payment', 'Completed'].includes(ticket.status) && (
                              <button onClick={() => setCancelModal({isOpen: true, ticketId: ticket.id, fee: '0'})} className="flex-1 bg-white border border-red-200 text-red-600 hover:bg-red-50 py-1.5 rounded-xl text-[9px] font-bold uppercase tracking-widest flex items-center justify-center gap-1 transition">
                                <Ban size={10}/> Tarik & Batal
                              </button>
                            )}

                            {/* Ready to Ship */}
                            {!readOnly && ticket.status === 'Ready to Ship' && !ticket.isExchange && (
                              <button onClick={async () => { await updateDoc(doc(db, 'tickets', ticket.id), { status: 'Shipped to Store', updatedAt: serverTimestamp(), unreadCustomer: true, lastMessage: '🚚 Perangkat Anda sudah dikirimkan ke toko. Silakan ambil sesuai konfirmasi dari toko.' }); await addDoc(collection(db, `tickets/${ticket.id}/messages`), { text: '🚚 Perangkat Anda sudah dikirimkan ke toko. Silakan ambil sesuai konfirmasi dari toko.', senderId: 'system', senderName: 'System', isSystem: true, createdAt: serverTimestamp() }); }} className="flex-1 bg-blue-600 text-white hover:bg-blue-700 py-1.5 rounded-xl text-[9px] font-bold uppercase tracking-widest flex items-center justify-center gap-1 transition">
                                <Send size={10}/> Tiba di Toko
                              </button>
                            )}

                            {/* Completed (Set Ready Pickup/Ship) — teknisi cuma nyampe "Completed",
                                di sini Front Desk yang beneran ngirim notif "siap" ke pelanggan,
                                metode (ambil/kirim) ngikutin pilihan teknisi di ticket.pickupMethod */}
                            {!readOnly && ticket.status === 'Completed' && !ticket.isExchange && (() => {
                              const isShip = ticket.pickupMethod === 'SHIP_TO_STORE';
                              const action = isShip ? 'Ready to Ship' : 'Ready to Pickup';
                              const autoMessage = ticket.partDiscontinued
                                ? (isShip
                                    ? '⚠️ Sparepart yang dibutuhkan untuk perbaikan unit ini sudah tidak diproduksi/tidak tersedia. Unit sedang dikemas untuk dikirim ke toko asal Anda.'
                                    : '⚠️ Sparepart yang dibutuhkan untuk perbaikan unit ini sudah tidak diproduksi/tidak tersedia. Unit siap diambil di service center.')
                                : ticket.voidCheck
                                ? (isShip
                                    ? '✅ Unit sudah diperiksa — tidak ditemukan kerusakan yang perlu diperbaiki. Sedang dikemas untuk dikirim ke toko asal Anda.'
                                    : '✅ Unit sudah diperiksa — tidak ditemukan kerusakan yang perlu diperbaiki. Siap diambil di service center.')
                                : (isShip
                                    ? '✨ Perbaikan selesai! Perangkat Anda sedang dikemas dan akan dikirimkan ke toko asal Anda.'
                                    : '🎉 Perangkat Anda sudah siap untuk diambil.');
                              return (
                                <button onClick={() => setConfirmModal({isOpen: true, ticketId: ticket.id, action, message: isShip ? 'Tandai barang siap dikirim ke toko asal?' : 'Tandai barang siap diambil?', autoMessage})} className="flex-1 bg-emerald-500 text-white hover:bg-emerald-600 py-1.5 rounded-xl text-[9px] font-bold uppercase tracking-widest flex items-center justify-center gap-1 transition">
                                  <CheckCircle2 size={10}/> Set Ready
                                </button>
                              );
                            })()}

                            {/* Tukar Baru / Arsip (Gabung deret jika ada "Set Ready" juga) */}
                            {!readOnly && ['Completed', 'Ready to Pickup', 'Ready to Ship'].includes(ticket.status) && (
                              ticket.isExchange ? (
                                <button onClick={() => handleSelesaiTukar(ticket.id)} className="flex-1 bg-amber-500 text-white hover:bg-amber-600 py-1.5 rounded-xl text-[9px] font-bold uppercase tracking-widest flex items-center justify-center gap-1 transition shadow-md shadow-amber-500/20">
                                  <Package size={10}/> Selesai (Arsip)
                                </button>
                              ) : (ticket.isWarranty || ticket.isPriority) ? (
                                <button onClick={() => handleTukarBaru(ticket.id)} className="flex-1 bg-yellow-400 text-black hover:bg-yellow-500 py-1.5 rounded-xl text-[9px] font-bold uppercase tracking-widest flex items-center justify-center gap-1 transition shadow-sm">
                                  <RotateCcw size={10}/> Tukar Baru
                                </button>
                              ) : null
                            )}

                            {/* Ready to Pickup (Diambil / Kirim / Batal) --> BISA BERDERET 3! */}
                            {!readOnly && ticket.status === 'Ready to Pickup' && !ticket.isExchange && (
                              <>
                                <button onClick={() => setConfirmModal({isOpen: true, ticketId: ticket.id, action: 'Closed', message: 'Pelanggan sudah mengambil barang secara langsung (Walk-in)?', autoMessage: '✅ Perangkat telah diserahkan kembali kepada pelanggan di Front Desk. Sesi tiket ini telah ditutup permanen. Terima kasih!'})} className="flex-1 bg-black text-white hover:bg-gray-800 py-1.5 rounded-xl text-[9px] font-bold uppercase tracking-widest flex items-center justify-center gap-1 transition">
                                  <CheckCircle2 size={10}/> Diambil
                                </button>
                                <button onClick={() => setShippingModal({isOpen: true, ticketId: ticket.id, type: 'store', storeName: '', courier: '', trackingNumber: ''})} className="flex-1 bg-blue-600 text-white hover:bg-blue-700 py-1.5 rounded-xl text-[9px] font-bold uppercase tracking-widest flex items-center justify-center gap-1 transition">
                                  <Package size={10}/> Kirim
                                </button>
                                <button onClick={() => setConfirmModal({isOpen: true, ticketId: ticket.id, action: 'Completed', message: 'Batal Ready to Pickup?', autoMessage: ''})} className="flex-1 max-w-[30%] bg-white text-orange-600 border border-gray-200 hover:bg-orange-50 py-1.5 rounded-xl text-[9px] font-bold uppercase tracking-widest flex items-center justify-center gap-1 transition">
                                  <X size={10}/> Batal
                                </button>
                              </>
                            )}

                            {/* Shipped to Store */}
                            {!readOnly && ticket.status === 'Shipped to Store' && (
                              <button onClick={() => setConfirmModal({isOpen: true, ticketId: ticket.id, action: 'Closed', message: 'Perangkat sudah tiba di cabang tujuan dan tiket bisa ditutup?', autoMessage: '✅ Perangkat telah tiba di cabang tujuan dan siap diambil pelanggan. Tiket servis diselesaikan.'})} className="flex-1 bg-emerald-600 text-white hover:bg-emerald-700 py-1.5 rounded-xl text-[9px] font-bold uppercase tracking-widest flex items-center justify-center gap-1 transition">
                                <CheckCircle2 size={10}/> Terima & Arsip
                              </button>
                            )}

                            {/* Shipped to Customer */}
                            {!readOnly && ticket.status === 'Shipped to Customer' && (
                              <button onClick={() => setConfirmModal({isOpen: true, ticketId: ticket.id, action: 'Closed', message: 'Tutup tiket pengiriman ini?', autoMessage: '✅ Perbaikan selesai dan tiket pengiriman telah ditutup. Terima kasih!'})} className="flex-1 bg-black text-white hover:bg-gray-800 py-1.5 rounded-xl text-[9px] font-bold uppercase tracking-widest flex items-center justify-center gap-1 transition">
                                <CheckCircle2 size={10}/> Tutup Tiket
                              </button>
                            )}
                          </div>

                          {/* Bottom row */}
                          <div className="pt-3 border-t border-gray-50 flex justify-between items-center">
                            <div className="flex items-center gap-1.5">
                              <div className={`w-5 h-5 rounded-full flex items-center justify-center text-[9px] font-black shrink-0 ${ticket.agentEmail ? 'bg-indigo-100 text-indigo-600' : 'bg-gray-100 text-gray-400'}`}>
                                {ticket.agentEmail ? ticket.agentEmail[0].toUpperCase() : '—'}
                              </div>
                              <span className={`text-[9px] font-bold uppercase truncate max-w-[80px] ${ticket.agentEmail ? 'text-indigo-600' : 'text-gray-400'}`}>
                                {ticket.agentEmail ? ticket.agentEmail.split('@')[0] : 'Belum Diambil'}
                              </span>
                              {ticket.unreadAdminInternal && <span title="Ada pesan/diagnosa baru dari teknisi" className="w-2 h-2 rounded-full bg-blue-500 animate-pulse shrink-0" />}
                            </div>
                            {isInternal ? (
                              <span className="text-[9px] font-bold text-gray-400 flex items-center gap-1">
                                📍 {(ticket.location || ticket.snReference?.storeId || '').toUpperCase()}
                              </span>
                            ) : readOnly ? (
                              <span className="text-[9px] font-black uppercase text-gray-400">{ticket.status}</span>
                            ) : (
                              <button
                                onClick={() => { setSelectedChatTicketId(ticket.id); setActiveTab('admin_chat'); }}
                                className={`text-[9px] font-black uppercase flex items-center gap-1 transition ${ticket.unreadAdmin ? 'text-red-500 hover:text-red-600' : 'text-blue-600 hover:text-blue-800'}`}
                              >
                                {ticket.unreadAdmin ? '● Pesan Baru' : 'Chat →'}
                              </button>
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {viewMode === 'list' && (
        <div className="bg-white border border-gray-200 rounded-2xl flex-1 overflow-hidden shadow-sm flex flex-col">
          <div className="grid grid-cols-12 gap-4 p-4 bg-gray-50 border-b border-gray-100 text-[10px] font-black uppercase tracking-widest text-gray-500">
            <div className="col-span-2">Ticket ID & User</div>
            <div className="col-span-3">Perangkat & Keluhan</div>
            <div className="col-span-2">Dibuat</div>
            <div className="col-span-3">Status Saat Ini</div>
            <div className="col-span-2 text-right">Aksi</div>
          </div>
          <div className="flex-1 overflow-y-auto">
            {filteredTickets.map(ticket => (
              <div key={ticket.id} className="grid grid-cols-12 gap-4 p-4 border-b border-gray-50 items-center hover:bg-gray-50/50 transition">
                <div className="col-span-2">
                  <div className="flex items-center gap-1.5">
                    <p className="text-[10px] font-black">{ticket.id.slice(0,14)}</p>
                    {ticket.ticketType === 'INTERNAL_STOCK_REPAIR' && (
                      <span className="text-[8px] font-black uppercase bg-red-100 text-red-700 border border-red-200 px-1.5 py-0.5 rounded">INTERNAL</span>
                    )}
                  </div>
                  <p className="text-[11px] font-bold mt-1 text-gray-600">{ticket.ticketType === 'INTERNAL_STOCK_REPAIR' ? (ticket.snReference?.sn || ticket.serialNumber || 'SN Internal') : (ticket.userName || 'Pelanggan')}</p>
                  {ticket.ticketType !== 'INTERNAL_STOCK_REPAIR' && ticket.phone && <p className="text-[9px] font-semibold text-gray-400">📞 {ticket.phone}</p>}
                  <div className="flex items-center gap-1 mt-1 flex-wrap">
                    {ticket.isWarranty && <span className="text-[7px] font-black uppercase bg-amber-50 text-amber-600 border border-amber-200 px-1.5 py-0.5 rounded">⚑ GARANSI</span>}
                    {ticket.isPriority && <span className="text-[7px] font-black uppercase bg-red-50 text-red-600 border border-red-200 px-1.5 py-0.5 rounded">🔥 PRIORITAS</span>}
                    {ticket.ticketType !== 'INTERNAL_STOCK_REPAIR' && ticket.location && (
                      <span className="text-[7px] font-black uppercase bg-blue-50 text-blue-600 border border-blue-200 px-1.5 py-0.5 rounded">📍 {getStoreName(ticket.location)}</span>
                    )}
                    {ticket.costStatus === 'Approved' && <span className="text-[7px] font-black uppercase bg-emerald-100 text-emerald-800 border border-emerald-300 px-1.5 py-0.5 rounded">✅ BIAYA DI-ACC</span>}
                    {(ticket.costStatus === 'Awaiting Approval' || ticket.status === 'Waiting Approval') && <span className="text-[7px] font-black uppercase bg-amber-100 text-amber-800 border border-amber-300 px-1.5 py-0.5 rounded">⏳ MENUNGGU ACC</span>}
                    {(ticket.costStatus === 'Rejected' || ticket.status === 'Waiting Cancel') && <span className="text-[7px] font-black uppercase bg-red-100 text-red-800 border border-red-300 px-1.5 py-0.5 rounded">❌ BIAYA DITOLAK</span>}
                    {ticket.costStatus === 'Needs Pricing' && <span className="text-[7px] font-black uppercase bg-purple-100 text-purple-800 border border-purple-300 px-1.5 py-0.5 rounded">⚡ BUTUH HARGA</span>}
                  </div>
                </div>
                <div className="col-span-3">
                  <p className="text-xs font-bold line-clamp-1">{ticket.productName}</p>
                  <p className="text-[10px] text-gray-500 line-clamp-1 mt-0.5">{ticket.issueSummary}</p>
                </div>
                <div className="col-span-2">
                  <p className="text-[10px] font-bold text-gray-700">{getShortDateTime(ticket.createdAt).date}</p>
                  <p className="text-[10px] text-gray-400 mt-0.5">{getShortDateTime(ticket.createdAt).time} WIB</p>
                </div>
                <div className="col-span-3">
                  <span className="text-[9px] font-bold uppercase bg-gray-100 px-2 py-1 rounded border border-gray-200">{ticket.status}</span>
                </div>
                <div className="col-span-2 text-right">
                  {ticket.ticketType === 'INTERNAL_STOCK_REPAIR' ? (
                    <span className="text-[9px] font-bold text-gray-400 uppercase">📍 {(ticket.location || ticket.snReference?.storeId || '-').toUpperCase()}</span>
                  ) : readOnly ? (
                    <span className="text-[9px] font-bold text-gray-400 uppercase">Mode Lihat Saja</span>
                  ) : (
                    <button onClick={() => { setSelectedChatTicketId(ticket.id); setActiveTab('admin_chat'); }} className={`px-3 py-1.5 rounded-lg text-[9px] font-bold uppercase tracking-widest transition ${ticket.unreadAdmin ? 'bg-red-500 text-white hover:bg-red-600' : 'bg-black text-white hover:bg-gray-800'}`}>
                      {ticket.unreadAdmin ? '● Chat Baru' : 'Buka Chat'}
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}