"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Image from 'next/image';
import { QRCodeSVG } from 'qrcode.react';
import { createClient } from 'next-sanity';
import {
  addDoc, collection, doc, getDoc, getDocs, limit, query,
  serverTimestamp, updateDoc, where, writeBatch,
} from 'firebase/firestore';
import { getDownloadURL, ref as storageRef, uploadBytes } from 'firebase/storage';
import {
  AlertTriangle, ArrowLeft, ArrowRight, BellRing, CheckCircle2, ClipboardCheck, Copy,
  ExternalLink, FileText, Home, Loader2, Package, PackageCheck, Phone, Printer,
  QrCode, Search, ShieldCheck, Smartphone, Truck, Upload, UserCheck, X,
} from 'lucide-react';
import toast from 'react-hot-toast';
import { auth, db, storage } from '@/lib/firebase';
import { normalizePhone } from '@/lib/phone';
import { buildHandoffSignal } from '@/lib/ticketHandoff';
import { buildWaitingTimeFields } from '@/lib/ticketTiming';
import { handoverOutUrl, handoverUrl, labelUrl } from '@/lib/serviceHandover';
import { UNCLAIMED_DAYS, UNCLAIMED_POLICY_VERSION, unclaimedPolicyShort } from '@/lib/unclaimedPolicy';
import {
  DEFAULT_ACCESSORY_PRESETS,
  DEFAULT_CONDITION_CHIPS,
  DEFAULT_ISSUE_PRESETS_BOSE,
  DEFAULT_ISSUE_PRESETS_BREVILLE,
} from '@/lib/servicePresets';
import { resolveReadyTargetForTicket } from '@/lib/techOutcome';
import { triggerTicketWa } from '@/lib/ticketWaClient';
import ServiceProductAutocomplete from '@/components/ServiceProductAutocomplete';
import SmartPresetInput from './SmartPresetInput';
import BatchArrivalModal from './BatchArrivalModal';

const sanityClient = createClient({
  projectId: process.env.NEXT_PUBLIC_SANITY_PROJECT_ID || '',
  dataset: process.env.NEXT_PUBLIC_SANITY_DATASET || 'production',
  apiVersion: '2024-01-01',
  useCdn: true,
});

const BLOCKED_EXIT_STATUSES = new Set([
  'Consultation',
  'Awaiting Device',
  'In Transit to Center',
  'In Queue',
  'On Check',
  'Approved - Ready to Repair',
  'In Repair',
  'Waiting Pricing',
  'Waiting Approval',
  'Waiting Sparepart',
  'Waiting Cancel',
  'Cancel Perbaikan',
]);

const READY_EXIT_STATUSES = new Set([
  'Completed',
  'Void',
  'Ready to Pickup',
  'Ready to Ship',
  'Arrived at Store',
  'Shipped to Store',
  'Shipped to Customer',
]);

export interface ReceptionTicket {
  id: string;
  status: string;
  brand?: string;
  productName?: string;
  productCategory?: string;
  serialNumber?: string;
  userName?: string;
  guestName?: string;
  userEmail?: string;
  phone?: string;
  issueSummary?: string;
  kelengkapan?: string;
  physicalNotes?: string;
  trackingPin?: string;
  batchId?: string;
  origin?: string;
  location?: string;
  originStoreId?: string;
  createdByStoreId?: string;
  counterStoreId?: string;
  counterStoreName?: string;
  agentName?: string;
  agentEmail?: string;
  legacyInvoiceNumber?: string;
  linkedOrderId?: string;
  totalCost?: number;
  repairCost?: number;
  cancelFee?: number;
  isCancelled?: boolean;
  isWarranty?: boolean;
  paymentConfirmed?: boolean;
  paymentStatus?: string;
  exitVerifiedAt?: unknown;
  exitVerifiedName?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
  [key: string]: unknown;
}

interface ReceptionStore {
  id: string;
  name?: string;
  isServiceCenter?: boolean;
}

interface ReceptionAgent {
  uid?: string;
  email?: string;
  name?: string;
  role?: string;
  storeId?: string;
  [key: string]: unknown;
}

interface ReceptionDeskProps {
  agent: ReceptionAgent | null;
  tickets: ReceptionTicket[];
  onOpenScanner: () => void;
  onOpenTicketDetail?: (ticket: ReceptionTicket) => void;
  externalExitRequest?: { ticket: ReceptionTicket; seq: number } | null;
}

const toMs = (ts: unknown): number => {
  if (!ts) return 0;
  if (typeof ts === 'object' && ts !== null) {
    const rec = ts as { toMillis?: () => number; toDate?: () => Date; seconds?: number };
    if (typeof rec.toMillis === 'function') return rec.toMillis();
    if (typeof rec.toDate === 'function') return rec.toDate().getTime();
    if (typeof rec.seconds === 'number') return rec.seconds * 1000;
  }
  const parsed = Date.parse(String(ts));
  return Number.isNaN(parsed) ? 0 : parsed;
};

const getTimeGreeting = (): string => {
  const hour = new Date().getHours();
  if (hour < 11) return 'Selamat pagi';
  if (hour < 15) return 'Selamat siang';
  if (hour < 18) return 'Selamat sore';
  return 'Selamat malam';
};

type ReceptionMode = 'home' | 'intake' | 'dispatch' | 'lookup';
type ProductCategory = '' | 'CE' | 'PRO' | 'Breville';

export default function ReceptionDesk({
  agent,
  tickets,
  onOpenScanner,
  onOpenTicketDetail,
  externalExitRequest,
}: ReceptionDeskProps) {
  const [mode, setMode] = useState<ReceptionMode>('home');
  const [intakeStep, setIntakeStep] = useState<1 | 2 | 3>(1);
  const [stores, setStores] = useState<ReceptionStore[]>([]);
  const [masterProducts, setMasterProducts] = useState<Array<{ name: string; sku?: string; category?: string }>>([]);
  const [issuesBose, setIssuesBose] = useState<string[]>(DEFAULT_ISSUE_PRESETS_BOSE);
  const [issuesBreville, setIssuesBreville] = useState<string[]>(DEFAULT_ISSUE_PRESETS_BREVILLE);
  const [accessoryPresets, setAccessoryPresets] = useState<string[]>(DEFAULT_ACCESSORY_PRESETS);

  // Pencarian universal (ID, PIN, nama, HP, barang, SN, order/invoice)
  const [globalQuery, setGlobalQuery] = useState('');
  const [deepSearchResults, setDeepSearchResults] = useState<ReceptionTicket[] | null>(null);
  const [deepSearching, setDeepSearching] = useState(false);

  // Modals
  const [qrModalOpen, setQrModalOpen] = useState(false);
  const [qrBrand, setQrBrand] = useState<'Bose' | 'Breville'>('Bose');
  const [batchArrivalOpen, setBatchArrivalOpen] = useState(false);

  // Form Terima Barang 3 Langkah
  const [brand, setBrand] = useState<'Bose' | 'Breville'>('Bose');
  const [originStoreId, setOriginStoreId] = useState<string>(agent?.storeId || '');
  const [phone, setPhone] = useState('');
  const [customerName, setCustomerName] = useState('');
  const [customerEmail, setCustomerEmail] = useState('');
  const [productName, setProductName] = useState('');
  const [productCategory, setProductCategory] = useState<ProductCategory>('');
  const [serialNumber, setSerialNumber] = useState('');
  const [unitOrigin, setUnitOrigin] = useState<'DN' | 'LN'>('DN');
  const [issueText, setIssueText] = useState('');
  const [kelengkapanText, setKelengkapanText] = useState('Unit Only');
  const [physicalNotes, setPhysicalNotes] = useState('');
  const [warrantyMode, setWarrantyMode] = useState<'UNKNOWN' | 'OUR_ORDER' | 'RECEIPT'>('UNKNOWN');
  const [orderIdInput, setOrderIdInput] = useState('');
  const [warrantyInfo, setWarrantyInfo] = useState<{ found: boolean; inWarranty: boolean; expiryDate?: string; orderId?: string } | null>(null);
  const [purchaseDate, setPurchaseDate] = useState('');
  const [receiptUrl, setReceiptUrl] = useState('');
  const [uploadingReceipt, setUploadingReceipt] = useState(false);
  const [policyAck, setPolicyAck] = useState(true);
  const [submittingIntake, setSubmittingIntake] = useState(false);
  const [lookingUpCust, setLookingUpCust] = useState(false);
  const [matchedMemberId, setMatchedMemberId] = useState<string | null>(null);
  const [queuedUnits, setQueuedUnits] = useState<Array<{
    productName: string;
    productCategory: ProductCategory;
    serialNumber: string;
    unitOrigin: 'DN' | 'LN';
    issueText: string;
    kelengkapanText: string;
    physicalNotes: string;
    warrantyStatus: string;
    warrantyExpiry: string | null;
    linkedOrderId: string | null;
    warrantyProofUrl: string;
  }>>([]);
  const [createdResult, setCreatedResult] = useState<{
    tickets: Array<{ id: string; productName: string }>;
    pin: string;
    batchId: string;
    customerName: string;
    storeName: string;
  } | null>(null);

  // Verifikasi Keluar Barang
  const [dispatchQuery, setDispatchQuery] = useState('');
  const [selectedExitTicket, setSelectedExitTicket] = useState<ReceptionTicket | null>(null);
  const [exitResult, setExitResult] = useState<{
    ticket: ReceptionTicket;
    nextStatus: string;
    paymentNote: string;
  } | null>(null);
  const [sendingFollowUpId, setSendingFollowUpId] = useState<string | null>(null);
  const [physicalChecked, setPhysicalChecked] = useState(false);
  const [exitMethod, setExitMethod] = useState<'CUSTOMER' | 'SHIP_STORE' | 'SHIP_CUSTOMER' | 'ARRIVED_STORE'>('CUSTOMER');
  const [destinationStoreId, setDestinationStoreId] = useState('');
  const [handoverPaymentNote, setHandoverPaymentNote] = useState<'NONE' | 'CASH' | 'TRANSFER'>('NONE');
  const [courierInput, setCourierInput] = useState('');
  const [resiInput, setResiInput] = useState('');
  const [submittingExit, setSubmittingExit] = useState(false);
  const [receivingCheckInId, setReceivingCheckInId] = useState<string | null>(null);
  const [cancellingCheckInId, setCancellingCheckInId] = useState<string | null>(null);

  const proofInputRef = useRef<HTMLInputElement>(null);

  const actorName = String(agent?.name || agent?.email?.split('@')[0] || 'Resepsionis');
  const firstName = actorName.split(/\s+/)[0] || actorName;
  const actorEmail = String(agent?.email || agent?.uid || 'staff');

  useEffect(() => {
    let active = true;
    getDocs(collection(db, 'stores'))
      .then((snap) => {
        if (!active) return;
        const list = snap.docs.map((d) => ({ id: d.id, ...(d.data() as { name?: string; isServiceCenter?: boolean }) }));
        setStores(list);
        if (!originStoreId) {
          const preferred = list.find((s) => s.id === agent?.storeId) || list.find((s) => s.isServiceCenter) || list[0];
          if (preferred) setOriginStoreId(preferred.id);
        }
      })
      .catch(() => {});

    fetch('/api/service/presets')
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (!active || !d) return;
        if (Array.isArray(d.issuesBose)) setIssuesBose(d.issuesBose);
        if (Array.isArray(d.issuesBreville)) setIssuesBreville(d.issuesBreville);
        if (Array.isArray(d.accessories)) setAccessoryPresets(d.accessories);
      })
      .catch(() => {});

    return () => { active = false; };
  }, [agent?.storeId, originStoreId]);

  useEffect(() => {
    let active = true;
    const loadProducts = async () => {
      try {
        const fbSnap = await getDocs(query(collection(db, 'service_products'), where('brand', '==', brand)));
        const map = new Map<string, { name: string; sku?: string; category?: string }>();
        fbSnap.docs.forEach((d) => {
          const data = d.data();
          if (data.isPartBom) return;
          const n = String(data.name || '').trim();
          if (n) map.set(n.toLowerCase(), { name: n, sku: data.sku, category: data.category });
        });
        if (brand === 'Bose') {
          const sanityList = await sanityClient.fetch<Array<{ name?: string }>>(`*[_type == "product"]{ name }`).catch(() => []);
          sanityList.forEach((p) => {
            const n = String(p.name || '').trim();
            if (n && !map.has(n.toLowerCase())) map.set(n.toLowerCase(), { name: n });
          });
        }
        const sorted = Array.from(map.values()).sort((a, b) => a.name.localeCompare(b.name));
        if (active) setMasterProducts(sorted);
      } catch {
        // Input manual tetap tersedia jika offline
      }
    };
    void loadProducts();
    return () => { active = false; };
  }, [brand]);

  const currentStoreObj = useMemo(
    () => stores.find((s) => s.id === (originStoreId || agent?.storeId)),
    [stores, originStoreId, agent?.storeId]
  );

  const handleSelectProduct = (val: string) => {
    setProductName(val);
    if (brand === 'Breville') {
      setProductCategory('Breville');
      return;
    }
    const found = masterProducts.find((p) => p.name.toLowerCase() === val.trim().toLowerCase());
    if (found?.category === 'PRO' || found?.category === 'CE') {
      setProductCategory(found.category);
    }
  };

  const savePresetToServer = async (kind: 'issue' | 'accessory', label: string) => {
    const token = await auth.currentUser?.getIdToken();
    if (!token) {
      toast.error('Sesi login tidak ditemukan.');
      return;
    }
    const res = await fetch('/api/service/presets', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ kind, brand, label }),
    });
    const data = await res.json();
    if (!res.ok) {
      toast.error(data.error || 'Gagal menyimpan preset.');
      return;
    }
    if (Array.isArray(data.issuesBose)) setIssuesBose(data.issuesBose);
    if (Array.isArray(data.issuesBreville)) setIssuesBreville(data.issuesBreville);
    if (Array.isArray(data.accessories)) setAccessoryPresets(data.accessories);
    toast.success(`"${label}" disimpan ke daftar cepat server.`);
  };

  const handleCustomerLookup = async (triggerBy: 'phone' | 'email') => {
    const cleanPhone = normalizePhone(phone);
    const cleanEmail = customerEmail.trim().toLowerCase();
    if (triggerBy === 'phone' && cleanPhone.length < 8) return;
    if (triggerBy === 'email' && !cleanEmail.includes('@')) return;

    setLookingUpCust(true);
    try {
      const ticketMatch = tickets.find((t) =>
        triggerBy === 'phone'
          ? normalizePhone(String(t.phone || '')) === cleanPhone
          : String(t.userEmail || '').toLowerCase() === cleanEmail
      );
      if (ticketMatch) {
        if (!customerName && (ticketMatch.userName || ticketMatch.guestName)) {
          setCustomerName(String(ticketMatch.userName || ticketMatch.guestName));
        }
        if (!customerEmail && ticketMatch.userEmail && !String(ticketMatch.userEmail).endsWith('.local')) {
          setCustomerEmail(String(ticketMatch.userEmail));
        }
        if (!phone && ticketMatch.phone) setPhone(String(ticketMatch.phone));
        if (typeof ticketMatch.userId === 'string') setMatchedMemberId(ticketMatch.userId);
        toast.success('Data tamu ditemukan dari riwayat.');
        return;
      }

      if (triggerBy === 'email') {
        const uSnap = await getDocs(query(collection(db, 'users'), where('email', '==', cleanEmail), limit(1)));
        if (!uSnap.empty) {
          const u = uSnap.docs[0].data();
          setMatchedMemberId(uSnap.docs[0].id);
          if (!customerName && (u.fullName || u.firstName)) setCustomerName(String(u.fullName || u.firstName));
          if (!phone && u.mobile) setPhone(String(u.mobile));
          toast.success('Akun member ditemukan!');
          return;
        }
      }

      const qField = triggerBy === 'phone' ? where('phone', '==', cleanPhone) : where('userEmail', '==', cleanEmail);
      const tSnap = await getDocs(query(collection(db, 'tickets'), qField, limit(1)));
      if (!tSnap.empty) {
        const t = tSnap.docs[0].data();
        if (!customerName && t.userName) setCustomerName(String(t.userName));
        if (!customerEmail && t.userEmail && !String(t.userEmail).endsWith('.local')) setCustomerEmail(String(t.userEmail));
        if (!phone && t.phone) setPhone(String(t.phone));
        if (t.userId) setMatchedMemberId(String(t.userId));
        toast.success('Riwayat tamu ditemukan!');
      }
    } catch {
      // Abaikan error lookup non-kritis
    } finally {
      setLookingUpCust(false);
    }
  };

  const handleOrderCheck = async () => {
    const code = orderIdInput.trim().toUpperCase();
    if (!code) return;
    try {
      const res = await fetch(`/api/admin/warranty-check?orderId=${encodeURIComponent(code)}`, {
        headers: { Authorization: `Bearer ${await auth.currentUser?.getIdToken()}` },
      });
      const data = await res.json();
      if (!res.ok || !data.found) {
        setWarrantyInfo({ found: false, inWarranty: false });
        toast.error('Order tidak ditemukan.');
        return;
      }
      setWarrantyInfo({ found: true, inWarranty: !!data.inWarranty, expiryDate: data.expiryDate, orderId: code });
      if (data.customerName && !customerName) setCustomerName(String(data.customerName));
      if (data.customerEmail && !customerEmail) setCustomerEmail(String(data.customerEmail));
      toast.success(data.inWarranty ? 'Order masih dalam masa garansi!' : 'Order ditemukan (masa garansi selesai).');
    } catch {
      toast.error('Gagal memeriksa Order ID.');
    }
  };

  const handleUploadReceipt = async (file: File) => {
    setUploadingReceipt(true);
    try {
      const ref = storageRef(storage, `warranty_proofs/reception_${Date.now()}_${file.name}`);
      await uploadBytes(ref, file);
      const url = await getDownloadURL(ref);
      setReceiptUrl(url);
      toast.success('Bukti nota berhasil diupload.');
    } catch {
      toast.error('Gagal mengupload bukti nota.');
    } finally {
      setUploadingReceipt(false);
    }
  };

  const handleNextIntakeStep = () => {
    if (intakeStep === 1) {
      if (!customerName.trim()) {
        toast.error('Isi nama lengkap tamu terlebih dahulu.');
        return;
      }
      setIntakeStep(2);
      return;
    }
    if (intakeStep === 2) {
      if (!productName.trim()) {
        toast.error('Pilih atau ketik model produk.');
        return;
      }
      if (brand === 'Bose' && !productCategory) {
        toast.error('Pilih kategori CE atau PRO.');
        return;
      }
      if (!issueText.trim()) {
        toast.error('Pilih atau tulis keluhan perangkat.');
        return;
      }
      setIntakeStep(3);
    }
  };

  const resolveCurrentWarranty = () => {
    let warrantyStatus = 'PENDING_VERIFICATION';
    let warrantyExpiry: string | null = null;
    let linkedOrderId: string | null = null;
    if (warrantyMode === 'OUR_ORDER' && warrantyInfo?.found) {
      warrantyStatus = warrantyInfo.inWarranty ? 'IN_WARRANTY' : 'OUT_OF_WARRANTY';
      warrantyExpiry = warrantyInfo.expiryDate || null;
      linkedOrderId = warrantyInfo.orderId || null;
    } else if (warrantyMode === 'RECEIPT' && purchaseDate) {
      const exp = new Date(purchaseDate);
      exp.setFullYear(exp.getFullYear() + 1);
      warrantyExpiry = exp.toISOString();
      warrantyStatus = exp > new Date() ? 'IN_WARRANTY' : 'OUT_OF_WARRANTY';
    }
    return { warrantyStatus, warrantyExpiry, linkedOrderId };
  };

  const resetUnitFieldsOnly = () => {
    setProductName('');
    setProductCategory(brand === 'Breville' ? 'Breville' : '');
    setSerialNumber('');
    setIssueText('');
    setKelengkapanText('Unit Only');
    setPhysicalNotes('');
    setWarrantyMode('UNKNOWN');
    setOrderIdInput('');
    setWarrantyInfo(null);
    setPurchaseDate('');
    setReceiptUrl('');
  };

  const handleAddWalkInUnit = () => {
    if (!productName.trim()) return toast.error('Pilih atau ketik nama perangkat.');
    if (brand === 'Bose' && !productCategory) return toast.error('Pilih kategori CE atau PRO.');
    if (!issueText.trim()) return toast.error('Isi keluhan perangkat.');
    const w = resolveCurrentWarranty();
    setQueuedUnits((prev) => [
      ...prev,
      {
        productName: productName.trim(),
        productCategory: brand === 'Breville' ? 'Breville' : productCategory,
        serialNumber: serialNumber.trim(),
        unitOrigin,
        issueText: issueText.trim(),
        kelengkapanText: kelengkapanText.trim() || 'Unit Only',
        physicalNotes: physicalNotes.trim(),
        warrantyStatus: w.warrantyStatus,
        warrantyExpiry: w.warrantyExpiry,
        linkedOrderId: w.linkedOrderId,
        warrantyProofUrl: receiptUrl,
      },
    ]);
    resetUnitFieldsOnly();
    setIntakeStep(2);
    toast.success('Unit ditambahkan. Isi unit berikutnya untuk tamu ini.');
  };

  const handleCreateWalkIn = async (e: React.FormEvent) => {
    e.preventDefault();
    if (intakeStep < 3) {
      handleNextIntakeStep();
      return;
    }
    if (!customerName.trim()) return toast.error('Nama tamu wajib diisi.');
    if (!productName.trim()) return toast.error('Pilih atau ketik nama perangkat.');
    if (!issueText.trim()) return toast.error('Isi keluhan perangkat.');
    if (brand === 'Bose' && !productCategory) return toast.error('Pilih kategori CE atau PRO.');
    if (!policyAck) return toast.error(`Centang konfirmasi ketentuan ${UNCLAIMED_DAYS} hari.`);

    const currentW = resolveCurrentWarranty();
    const allUnits = [
      ...queuedUnits,
      {
        productName: productName.trim(),
        productCategory: brand === 'Breville' ? 'Breville' : productCategory,
        serialNumber: serialNumber.trim(),
        unitOrigin,
        issueText: issueText.trim(),
        kelengkapanText: kelengkapanText.trim() || 'Unit Only',
        physicalNotes: physicalNotes.trim(),
        warrantyStatus: currentW.warrantyStatus,
        warrantyExpiry: currentW.warrantyExpiry,
        linkedOrderId: currentW.linkedOrderId,
        warrantyProofUrl: receiptUrl,
      },
    ];

    setSubmittingIntake(true);
    const toastId = toast.loading(`Mendaftarkan ${allUnits.length} tiket...`);
    try {
      const reserveRes = await fetch('/api/service/reserve-ticket-id', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${await auth.currentUser?.getIdToken()}`,
        },
        body: JSON.stringify({ brand, count: allUnits.length }),
      });
      const reserveJson = await reserveRes.json();
      if (!reserveRes.ok || !Array.isArray(reserveJson.ids) || reserveJson.ids.length < allUnits.length) {
        throw new Error(reserveJson.error || 'Gagal membuat nomor tiket');
      }
      const ticketIds: string[] = reserveJson.ids;
      const pin = String(Math.floor(100000 + Math.random() * 900000));
      const batchId = `BATCH-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
      const selectedStoreId = originStoreId || agent?.storeId || 'Pusat';
      const storeObj = stores.find((s) => s.id === selectedStoreId);
      const isSC = Boolean(storeObj?.isServiceCenter);
      const initialStatus = isSC ? 'In Queue' : 'In Transit to Center';
      const cleanName = customerName.trim().toUpperCase();
      const cleanPhone = phone ? normalizePhone(phone) : '';
      const cleanEmail = customerEmail.trim().toLowerCase() || 'walkin@store.local';
      const finalUserId = matchedMemberId || `GUEST-${Date.now()}`;
      const concierge = brand === 'Breville' ? 'Breville Care' : 'Bose Concierge';

      const batch = writeBatch(db);
      const createdTickets: Array<{ id: string; productName: string }> = [];

      allUnits.forEach((u, idx) => {
        const ticketId = ticketIds[idx];
        const prodUpper = u.productName.toUpperCase();
        const combinedKelengkapan = [
          u.kelengkapanText.toUpperCase() || 'UNIT ONLY',
          u.physicalNotes ? `KONDISI: ${u.physicalNotes.toUpperCase()}` : '',
        ]
          .filter(Boolean)
          .join(' · ');

        batch.set(doc(db, 'tickets', ticketId), {
          userId: finalUserId,
          userName: cleanName,
          userEmail: cleanEmail,
          phone: cleanPhone,
          productName: prodUpper,
          productCategory: brand === 'Breville' ? 'Breville' : u.productCategory,
          serialNumber: u.serialNumber.toUpperCase() || '-',
          issueSummary: u.issueText.toUpperCase(),
          kelengkapan: combinedKelengkapan,
          physicalNotes: u.physicalNotes.toUpperCase(),
          brand,
          trackingPin: pin,
          batchId,
          status: initialStatus,
          origin: 'walk_in',
          location: selectedStoreId,
          createdByEmail: actorEmail,
          createdByName: actorName,
          createdByStoreId: selectedStoreId,
          originStoreId: selectedStoreId,
          checkInBy: actorEmail,
          checkInName: actorName,
          checkInAt: serverTimestamp(),
          unitOrigin: u.unitOrigin,
          unclaimedPolicyAccepted: true,
          unclaimedPolicyVersion: UNCLAIMED_POLICY_VERSION,
          unclaimedPolicyAcceptedVia: 'reception_desk',
          unclaimedPolicyAcceptedBy: actorName,
          warrantyStatus: u.warrantyStatus,
          warrantyExpiry: u.warrantyExpiry,
          linkedOrderId: u.linkedOrderId,
          ...(u.warrantyProofUrl ? { warrantyProofUrl: u.warrantyProofUrl } : {}),
          ...(initialStatus === 'In Queue'
            ? {
                techQueuedAt: serverTimestamp(),
                deviceArrivedAt: serverTimestamp(),
                deviceReceivedBy: actorName,
                ...buildHandoffSignal({
                  target: 'TECH',
                  byRole: 'ADMIN',
                  byName: actorName,
                  note: 'Diterima Resepsionis masuk antrean',
                  timestampValue: serverTimestamp(),
                }),
              }
            : {
                deviceShippedAt: serverTimestamp(),
                inTransitAt: serverTimestamp(),
                ...buildHandoffSignal({
                  target: 'ADMIN',
                  byRole: 'ADMIN',
                  byName: actorName,
                  note: `Drop cabang ${storeObj?.name || selectedStoreId}`,
                  timestampValue: serverTimestamp(),
                }),
              }),
          totalCost: 0,
          unreadAdmin: false,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });

        batch.set(doc(collection(db, `tickets/${ticketId}/messages`)), {
          text: `✨ Halo ${cleanName}!\nUnit ${prodUpper} telah diterima di ${storeObj?.name || selectedStoreId} oleh ${actorName}.\n\nID Tiket: ${ticketId}\nPIN Lacak: ${pin}\nKelengkapan: ${combinedKelengkapan}\n\nKetentuan: ${unclaimedPolicyShort()}`,
          senderId: 'system',
          senderName: concierge,
          isSystem: true,
          createdAt: serverTimestamp(),
        });

        batch.set(doc(collection(db, `tickets/${ticketId}/logs`)), {
          text: `Check-In Resepsionis oleh ${actorName} (${storeObj?.name || selectedStoreId}) → ${initialStatus}. Kelengkapan: ${combinedKelengkapan}.`,
          createdAt: serverTimestamp(),
        });

        createdTickets.push({ id: ticketId, productName: prodUpper });
      });

      await batch.commit();

      if (cleanPhone) {
        triggerTicketWa({
          event: 'TICKET_CREATED',
          ticketId: ticketIds[0],
          ticketIds,
        }).catch(() => {});
      }

      setQueuedUnits([]);
      setCreatedResult({
        tickets: createdTickets,
        pin,
        batchId,
        customerName: cleanName,
        storeName: storeObj?.name || selectedStoreId,
      });
      toast.success(`${createdTickets.length} tiket berhasil dibuat!`, { id: toastId });
    } catch (err: unknown) {
      console.error(err);
      toast.error(err instanceof Error ? err.message : 'Gagal membuat tiket.', { id: toastId });
    } finally {
      setSubmittingIntake(false);
    }
  };

  const resetIntakeForm = () => {
    setCreatedResult(null);
    setIntakeStep(1);
    setPhone('');
    setCustomerName('');
    setCustomerEmail('');
    setQueuedUnits([]);
    resetUnitFieldsOnly();
    setMatchedMemberId(null);
  };

  const handleConfirmSelfCheckIn = async (t: ReceptionTicket) => {
    setReceivingCheckInId(t.id);
    try {
      const targetStoreId = t.counterStoreId || originStoreId || agent?.storeId || 'Pusat';
      const storeObj = stores.find((s) => s.id === targetStoreId);
      const isSC = Boolean(storeObj?.isServiceCenter) || targetStoreId === 'Pusat';
      const nextStatus = isSC ? 'In Queue' : 'In Transit to Center';
      await updateDoc(doc(db, 'tickets', t.id), {
        status: nextStatus,
        location: targetStoreId,
        deviceReceivedBy: actorName,
        checkInBy: actorEmail,
        checkInName: actorName,
        checkInAt: serverTimestamp(),
        walkInCheckInAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
        unreadAdmin: false,
        ...(isSC
          ? {
              techQueuedAt: serverTimestamp(),
              deviceArrivedAt: serverTimestamp(),
              ...buildHandoffSignal({
                target: 'TECH',
                byRole: 'ADMIN',
                byName: actorName,
                note: 'Self Check-In diterima Resepsionis',
                timestampValue: serverTimestamp(),
              }),
            }
          : {
              inTransitAt: serverTimestamp(),
              deviceShippedAt: serverTimestamp(),
            }),
      });
      await addDoc(collection(db, `tickets/${t.id}/logs`), {
        text: `Unit Self Check-In diterima fisik di meja Resepsionis oleh ${actorName} → ${nextStatus}.`,
        createdAt: serverTimestamp(),
      });
      toast.success(`${t.productName || t.id} diterima → ${nextStatus}`);
      setCreatedResult({
        tickets: [{ id: t.id, productName: String(t.productName || t.id) }],
        pin: String(t.trackingPin || '-'),
        batchId: String(t.batchId || t.id),
        customerName: String(t.userName || t.guestName || 'Pelanggan'),
        storeName: storeObj?.name || targetStoreId,
      });
      setMode('intake');
    } catch {
      toast.error('Gagal mengonfirmasi unit Self Check-In.');
    } finally {
      setReceivingCheckInId(null);
    }
  };

  const handleCancelSelfCheckIn = async (t: ReceptionTicket) => {
    setCancellingCheckInId(t.id);
    try {
      await updateDoc(doc(db, 'tickets', t.id), {
        status: 'Cancelled',
        cancelledAt: serverTimestamp(),
        cancelledBy: actorName,
        updatedAt: serverTimestamp(),
        unreadAdmin: false,
      });
      await addDoc(collection(db, `tickets/${t.id}/logs`), {
        text: `Antrean Self Check-In dibatalkan di meja oleh ${actorName}.`,
        createdAt: serverTimestamp(),
      });
      toast.success(`Antrean ${t.id} dibatalkan.`);
    } catch {
      toast.error('Gagal membatalkan antrean.');
    } finally {
      setCancellingCheckInId(null);
    }
  };

  const matchTicketsLocal = useCallback(
    (rawQuery: string) => {
      const q = rawQuery.trim().toLowerCase();
      if (!q) return [];
      const qClean = q.replace(/[-\s]/g, '');
      const qPhone = normalizePhone(q);
      return tickets
        .filter((t) => {
          if (t.mergedIntoTicketId) return false;
          const idClean = t.id.toLowerCase().replace(/[-\s]/g, '');
          return (
            t.id.toLowerCase().includes(q) ||
            idClean.includes(qClean) ||
            String(t.trackingPin || '').toLowerCase().includes(q) ||
            String(t.userName || t.guestName || '').toLowerCase().includes(q) ||
            String(t.productName || '').toLowerCase().includes(q) ||
            String(t.serialNumber || '').toLowerCase().includes(q) ||
            String(t.legacyInvoiceNumber || '').toLowerCase().includes(q) ||
            String(t.linkedOrderId || '').toLowerCase().includes(q) ||
            (qPhone.length >= 4 && normalizePhone(String(t.phone || '')).includes(qPhone))
          );
        })
        .sort((a, b) => toMs(b.updatedAt || b.createdAt) - toMs(a.updatedAt || a.createdAt));
    },
    [tickets]
  );

  const localMatchedTickets = useMemo(
    () => matchTicketsLocal(globalQuery),
    [matchTicketsLocal, globalQuery]
  );

  const dispatchMatchedTickets = useMemo(
    () => matchTicketsLocal(dispatchQuery),
    [matchTicketsLocal, dispatchQuery]
  );

  const runDeepSearch = useCallback(async (queryOverride?: string, keepMode?: ReceptionMode) => {
    const raw = (queryOverride ?? globalQuery).trim();
    if (!raw) return;
    setDeepSearching(true);
    if (!keepMode) setMode('lookup');
    try {
      const upper = raw.toUpperCase();
      const phoneNorm = normalizePhone(raw);
      const hits = new Map<string, ReceptionTicket>();
      matchTicketsLocal(raw).forEach((t) => hits.set(t.id, t));

      const direct = await getDoc(doc(db, 'tickets', raw));
      if (direct.exists()) hits.set(direct.id, { id: direct.id, ...(direct.data() as Record<string, unknown>) } as ReceptionTicket);

      const queries = [
        getDocs(query(collection(db, 'tickets'), where('trackingPin', '==', raw), limit(8))),
        getDocs(query(collection(db, 'tickets'), where('serialNumber', '==', upper), limit(8))),
        getDocs(query(collection(db, 'tickets'), where('legacyInvoiceNumber', '==', raw), limit(8))),
      ];
      if (phoneNorm.length >= 8) {
        queries.push(getDocs(query(collection(db, 'tickets'), where('phone', '==', phoneNorm), limit(8))));
      }
      const snaps = await Promise.all(queries);
      snaps.forEach((snap) => {
        snap.docs.forEach((d) => {
          hits.set(d.id, { id: d.id, ...(d.data() as Record<string, unknown>) } as ReceptionTicket);
        });
      });
      setDeepSearchResults(Array.from(hits.values()));
    } catch {
      toast.error('Gagal mencari di arsip database.');
    } finally {
      setDeepSearching(false);
    }
  }, [globalQuery, matchTicketsLocal]);

  const selfCheckInQueue = useMemo(
    () =>
      tickets
        .filter((t) => t.status === 'Awaiting Device' && t.origin === 'self_checkin' && !t.mergedIntoTicketId)
        .sort((a, b) => toMs(a.createdAt) - toMs(b.createdAt)),
    [tickets]
  );

  const inTransitCount = useMemo(
    () => tickets.filter((t) => t.status === 'In Transit to Center' && !t.mergedIntoTicketId).length,
    [tickets]
  );

  const readyToExitList = useMemo(
    () =>
      tickets
        .filter((t) => READY_EXIT_STATUSES.has(t.status) && !t.mergedIntoTicketId)
        .sort((a, b) => toMs(b.updatedAt || b.createdAt) - toMs(a.updatedAt || a.createdAt)),
    [tickets]
  );

  const openExitVerification = useCallback(
    (ticket: ReceptionTicket) => {
      setExitResult(null);
      setSelectedExitTicket(ticket);
      setPhysicalChecked(false);
      const { fromBranch } = resolveReadyTargetForTicket(ticket, stores);
      const branchStores = stores.filter((s) => !s.isServiceCenter);
      const preferredStore =
        stores.find((s) => s.id === ticket.destinationStoreId && !s.isServiceCenter)?.id ||
        stores.find((s) => s.id === ticket.location && !s.isServiceCenter)?.id ||
        stores.find((s) => s.id === ticket.originStoreId && !s.isServiceCenter)?.id ||
        branchStores[0]?.id ||
        '';
      setDestinationStoreId(preferredStore);
      setExitMethod(
        ticket.status === 'Shipped to Store'
          ? 'ARRIVED_STORE'
          : fromBranch && ['Completed', 'Void', 'Ready to Ship'].includes(ticket.status)
          ? 'SHIP_STORE'
          : 'CUSTOMER'
      );
      setHandoverPaymentNote('NONE');
      setCourierInput('');
      setResiInput('');
      setMode('dispatch');
    },
    [stores]
  );

  const handleSendFollowUp = async (ticket: ReceptionTicket) => {
    setSendingFollowUpId(ticket.id);
    const toastId = toast.loading('Mengirim follow-up ke Teknisi & After Sales...');
    try {
      const token = await auth.currentUser?.getIdToken();
      if (!token) throw new Error('Sesi login tidak ditemukan.');
      const res = await fetch('/api/service/followup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ ticketId: ticket.id, actorName }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Gagal mengirim follow-up.');
      toast.success('Follow-up terkirim ke Teknisi & After Sales!', { id: toastId });
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : 'Gagal mengirim follow-up.', { id: toastId });
    } finally {
      setSendingFollowUpId(null);
    }
  };

  useEffect(() => {
    if (!externalExitRequest?.ticket) return;
    const t = setTimeout(() => {
      openExitVerification(externalExitRequest.ticket);
    }, 0);
    return () => clearTimeout(t);
  }, [externalExitRequest?.seq, externalExitRequest, openExitVerification]);

  const handleConfirmExit = async () => {
    if (!selectedExitTicket) return;
    if (BLOCKED_EXIT_STATUSES.has(selectedExitTicket.status)) {
      toast.error(`Ditahan! Status tiket masih "${selectedExitTicket.status}".`);
      return;
    }
    if (!physicalChecked) {
      toast.error('Centang verifikasi kelengkapan & kondisi fisik terlebih dahulu.');
      return;
    }

    setSubmittingExit(true);
    const toastId = toast.loading('Menyimpan verifikasi barang keluar...');
    try {
      const nextStatus =
        exitMethod === 'CUSTOMER'
          ? 'Closed'
          : exitMethod === 'SHIP_STORE'
          ? 'Shipped to Store'
          : exitMethod === 'ARRIVED_STORE'
          ? 'Arrived at Store'
          : 'Shipped to Customer';

      const destStoreObj = stores.find((s) => s.id === destinationStoreId);
      const patch: Record<string, unknown> = {
        status: nextStatus,
        exitVerifiedAt: serverTimestamp(),
        exitVerifiedBy: actorEmail,
        exitVerifiedName: actorName,
        exitDestination: exitMethod,
        updatedAt: serverTimestamp(),
        ...buildWaitingTimeFields(selectedExitTicket, nextStatus),
        unreadAdmin: false,
      };

      if (nextStatus === 'Closed') {
        patch.closedAt = serverTimestamp();
        patch.closedByEmail = actorEmail;
        patch.closedByName = actorName;
        if (handoverPaymentNote === 'CASH' || handoverPaymentNote === 'TRANSFER') {
          patch.paymentConfirmed = true;
          patch.paymentStatus = 'PAID';
          patch.paymentMethod = handoverPaymentNote;
          patch.paymentConfirmedBy = actorName;
          patch.paymentConfirmedAt = serverTimestamp();
        }
      }
      if (nextStatus === 'Shipped to Store') {
        patch.shippedToStoreAt = serverTimestamp();
        if (destinationStoreId) {
          patch.destinationStoreId = destinationStoreId;
          patch.destinationStoreName = destStoreObj?.name || destinationStoreId;
          patch.location = destinationStoreId;
        }
        if (courierInput) patch.shippingCourier = courierInput.trim();
        if (resiInput) patch.shippingResi = resiInput.trim();
      }
      if (nextStatus === 'Arrived at Store') {
        const arrivedStoreId = originStoreId || String(selectedExitTicket.location || '');
        const arrivedStoreName = stores.find((s) => s.id === arrivedStoreId)?.name || arrivedStoreId;
        patch.arrivedAtStoreAt = serverTimestamp();
        patch.arrivedAtStoreBy = actorName;
        if (arrivedStoreId) {
          patch.location = arrivedStoreId;
          patch.destinationStoreId = arrivedStoreId;
          patch.destinationStoreName = arrivedStoreName;
        }
      }
      if (nextStatus === 'Shipped to Customer') {
        if (courierInput) patch.shippingCourier = courierInput.trim();
        if (resiInput) patch.shippingResi = resiInput.trim();
      }

      await updateDoc(doc(db, 'tickets', selectedExitTicket.id), patch);
      const payText =
        nextStatus === 'Closed' && handoverPaymentNote !== 'NONE'
          ? ` (Pembayaran ${handoverPaymentNote} dicatat di meja)`
          : '';
      const destText =
        nextStatus === 'Shipped to Store' && destinationStoreId
          ? ` → Tujuan: ${destStoreObj?.name || destinationStoreId}`
          : '';
      await addDoc(collection(db, `tickets/${selectedExitTicket.id}/logs`), {
        text: `Verifikasi Keluar Barang disahkan oleh ${actorName} → ${nextStatus}${destText}${resiInput ? ` (Resi: ${resiInput.trim()})` : ''}${payText}.`,
        createdAt: serverTimestamp(),
      });

      toast.success(`Status unit diperbarui (${nextStatus})!`, { id: toastId });
      setExitResult({
        ticket: {
          ...selectedExitTicket,
          status: nextStatus,
          exitVerifiedName: actorName,
          ...(nextStatus === 'Shipped to Store' && destinationStoreId
            ? { destinationStoreId, destinationStoreName: destStoreObj?.name || destinationStoreId }
            : {}),
          ...(nextStatus === 'Closed' && (handoverPaymentNote === 'CASH' || handoverPaymentNote === 'TRANSFER')
            ? { paymentConfirmed: true, paymentStatus: 'PAID', paymentMethod: handoverPaymentNote }
            : {}),
          ...(courierInput ? { shippingCourier: courierInput.trim() } : {}),
          ...(resiInput ? { shippingResi: resiInput.trim() } : {}),
        },
        nextStatus,
        paymentNote: handoverPaymentNote,
      });
      setSelectedExitTicket(null);
      setPhysicalChecked(false);
    } catch {
      toast.error('Gagal menyimpan verifikasi keluar.', { id: toastId });
    } finally {
      setSubmittingExit(false);
    }
  };

  const selfCheckInUrl = useMemo(() => {
    const base = typeof window !== 'undefined' ? window.location.origin : 'https://bose.id';
    const stId = currentStoreObj?.id || originStoreId || agent?.storeId || '';
    const stName = currentStoreObj?.name || '';
    const qs = new URLSearchParams({ checkin: 'counter' });
    if (stId) qs.set('store', stId);
    if (stName) qs.set('storeName', stName);
    const path = qrBrand === 'Breville' ? '/breville/service' : '/service';
    return `${base}${path}?${qs.toString()}`;
  }, [currentStoreObj, originStoreId, agent?.storeId, qrBrand]);

  const activeIssuePresets = brand === 'Breville' ? issuesBreville : issuesBose;
  const displayLookupTickets =
    deepSearchResults !== null && globalQuery.trim()
      ? deepSearchResults
      : globalQuery.trim()
      ? localMatchedTickets
      : tickets.filter((t) => !t.mergedIntoTicketId).slice(0, 15);

  const storeDisplayName = currentStoreObj?.name || agent?.storeId || 'Service Center';

  return (
    <div className="flex-1 min-h-0 flex flex-col bg-[#F6F6F8]">
      {/* SUB-BAR KONTEKSTUAL (HANYA SAAT DI DALAM TUGAS AGAR HEADER ATAS TIDAK DOUBLE BOSE) */}
      {mode !== 'home' && (
        <div className="shrink-0 h-12 bg-white/95 backdrop-blur-md border-b border-black/6 px-4 sm:px-6 flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => {
              if (mode === 'dispatch' && (selectedExitTicket || exitResult)) {
                setSelectedExitTicket(null);
                setExitResult(null);
                return;
              }
              setMode('home');
            }}
            className="h-8 px-2.5 -ml-1.5 rounded-xl hover:bg-black/5 text-xs sm:text-sm font-bold text-[#111113] inline-flex items-center gap-1.5 transition"
          >
            <ArrowLeft size={16} />
            <span>
              {mode === 'dispatch' && (selectedExitTicket || exitResult)
                ? 'Daftar Unit Keluar'
                : 'Beranda Meja'}
            </span>
          </button>

          <button
            type="button"
            onClick={onOpenScanner}
            className="hidden md:inline-flex h-8 px-3 rounded-xl bg-[#111113] hover:bg-black text-white text-xs font-bold items-center gap-1.5 transition active:scale-95"
            title="Scan stiker QR tiket pada unit"
          >
            <Smartphone size={14} />
            <span>Scan Unit</span>
          </button>
        </div>
      )}

      {/* AREA KONTEN LEGA */}
      <div className="flex-1 md:overflow-y-auto px-4 sm:px-6 pt-4 pb-24 sm:py-10 custom-scrollbar">
        {/* ══ BERANDA CONCIERGE (LEGA, PERSONAL, 1 TUGAS JELAS) ══ */}
        {mode === 'home' && (
          <div className="max-w-3xl mx-auto space-y-4 sm:space-y-7">
            {/* Sapaan Personal + Aksi Scan Desktop */}
            <div className="flex items-start justify-between gap-4">
              <div className="space-y-1 min-w-0">
                <p className="text-[10px] sm:text-[11px] font-bold uppercase tracking-[0.2em] text-gray-400 truncate">
                  Meja Resepsionis · {storeDisplayName}
                </p>
                <h1 className="text-xl sm:text-3xl font-bold tracking-tight text-[#111113]">
                  {getTimeGreeting()}, {firstName}.
                </h1>
                <p className="text-xs sm:text-[15px] text-gray-500">
                  Apa yang ingin dibantu untuk tamu di meja saat ini?
                </p>
              </div>
              <button
                type="button"
                onClick={onOpenScanner}
                className="hidden md:inline-flex h-10 px-4 rounded-2xl bg-[#111113] hover:bg-black text-white text-xs font-bold items-center gap-2 shrink-0 transition active:scale-95"
                title="Scan stiker QR tiket pada unit"
              >
                <Smartphone size={15} />
                <span>Scan Unit</span>
              </button>
            </div>

            {/* 1 Kolom Pencarian Bersih */}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (globalQuery.trim()) void runDeepSearch();
              }}
              className="relative"
            >
              <Search size={18} className="absolute left-4 top-1/2 -translate-y-1/2 text-gray-400 pointer-events-none" />
              <input
                type="text"
                value={globalQuery}
                onChange={(e) => {
                  setGlobalQuery(e.target.value);
                  if (!e.target.value.trim()) setDeepSearchResults(null);
                }}
                placeholder="Cari tiket tamu (PIN 6-digit, ID tiket, nama, HP, atau nama barang)..."
                className="w-full h-12 sm:h-13 pl-11 pr-28 rounded-2xl bg-white border border-black/8 shadow-2xs text-sm sm:text-[15px] font-medium text-[#111113] placeholder:text-gray-400 focus:outline-none focus:border-black transition"
              />
              {globalQuery.trim() && (
                <div className="absolute right-2 top-1/2 -translate-y-1/2 flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => {
                      setGlobalQuery('');
                      setDeepSearchResults(null);
                    }}
                    aria-label="Hapus pencarian"
                    className="p-1.5 rounded-lg text-gray-400 hover:text-black"
                  >
                    <X size={16} />
                  </button>
                  <button
                    type="submit"
                    disabled={deepSearching}
                    className="h-8 px-3 rounded-xl bg-[#111113] text-white text-xs font-bold"
                  >
                    {deepSearching ? '...' : 'Cari Arsip'}
                  </button>
                </div>
              )}
            </form>

            {/* Preview Hasil Ketik Cepat langsung di Beranda (Hanya muncul saat mengetik) */}
            {globalQuery.trim() ? (
              <section className="space-y-3">
                <div className="flex items-center justify-between px-1">
                  <p className="text-xs font-bold text-gray-500">
                    {localMatchedTickets.length} tiket cocok
                  </p>
                  <button
                    type="button"
                    onClick={() => void runDeepSearch()}
                    className="text-xs font-bold text-[#111113] hover:underline"
                  >
                    Cari termasuk arsip lama →
                  </button>
                </div>

                {localMatchedTickets.length === 0 ? (
                  <div className="bg-white rounded-2xl border border-black/8 p-8 text-center space-y-3">
                    <p className="text-sm text-gray-500">Tidak ditemukan di daftar tiket aktif.</p>
                    <button
                      type="button"
                      onClick={() => void runDeepSearch()}
                      className="h-10 px-4 rounded-xl bg-[#111113] text-white text-xs font-bold"
                    >
                      Cari di Semua Arsip Database
                    </button>
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    {localMatchedTickets.slice(0, 6).map((t) => (
                      <div
                        key={t.id}
                        className="bg-white rounded-2xl border border-black/8 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                      >
                        <div className="min-w-0 space-y-1">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="font-mono text-xs font-bold text-gray-500">{t.id}</span>
                            {t.trackingPin && (
                              <span className="font-mono text-[11px] font-bold px-2 py-0.5 rounded-full bg-gray-100 text-gray-700">
                                PIN {t.trackingPin}
                              </span>
                            )}
                            <span
                              className={`text-[11px] font-bold px-2.5 py-0.5 rounded-full ${
                                BLOCKED_EXIT_STATUSES.has(t.status)
                                  ? 'bg-amber-50 text-amber-800'
                                  : 'bg-emerald-50 text-emerald-800'
                              }`}
                            >
                              {t.status}
                            </span>
                          </div>
                          <p className="text-[15px] font-bold text-[#111113] truncate">
                            {t.productName || '-'} · <span className="font-medium text-gray-600">{t.userName || t.guestName || 'Tamu'}</span>
                          </p>
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          {t.status !== 'Closed' && t.status !== 'Cancelled' && (
                            <button
                              type="button"
                              onClick={() => openExitVerification(t)}
                              className="h-9 px-3.5 rounded-xl bg-[#111113] text-white text-xs font-bold"
                            >
                              Serahkan / Cek
                            </button>
                          )}
                          {onOpenTicketDetail && (
                            <button
                              type="button"
                              onClick={() => onOpenTicketDetail(t)}
                              className="h-9 px-3 rounded-xl border border-black/12 text-xs font-bold text-gray-700 hover:border-black"
                            >
                              Detail
                            </button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            ) : (
              <>
                {/* ANTREAN TAMU SELF CHECK-IN (HANYA MUNCUL JIKA ADA) */}
                {selfCheckInQueue.length > 0 && (
                  <section className="bg-white rounded-3xl border border-black/10 p-5 sm:p-6 shadow-2xs space-y-4">
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <p className="text-xs font-bold text-emerald-700">
                          {selfCheckInQueue.length} Tamu Siap di Meja (Self Check-In)
                        </p>
                        <h2 className="text-base font-bold text-[#111113]">
                          Tamu sudah isi data dari HP mereka
                        </h2>
                      </div>
                    </div>

                    <div className="space-y-2.5">
                      {selfCheckInQueue.map((t) => (
                        <div
                          key={t.id}
                          className="rounded-2xl bg-[#F8F8FA] border border-black/6 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                        >
                          <div className="min-w-0 space-y-0.5">
                            <div className="flex items-center gap-2">
                              <span className="font-mono text-xs font-bold text-[#111113]">{t.id}</span>
                              <span className="font-mono text-[11px] font-bold px-2 py-0.5 rounded-full bg-black text-white">
                                PIN {t.trackingPin || '-'}
                              </span>
                            </div>
                            <p className="text-[15px] font-bold text-[#111113] truncate">
                              {t.userName || '-'} · {t.productName || '-'}
                            </p>
                            <p className="text-xs text-gray-500 truncate">
                              {t.issueSummary || '-'} · {t.kelengkapan || '-'}
                            </p>
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            <button
                              type="button"
                              disabled={cancellingCheckInId === t.id || receivingCheckInId === t.id}
                              onClick={() => void handleCancelSelfCheckIn(t)}
                              className="h-10 px-3 rounded-xl border border-black/12 bg-white hover:border-rose-400 hover:text-rose-600 text-xs font-bold text-gray-600 transition disabled:opacity-40"
                            >
                              {cancellingCheckInId === t.id ? '...' : 'Batalkan'}
                            </button>
                            <button
                              type="button"
                              disabled={receivingCheckInId === t.id || cancellingCheckInId === t.id}
                              onClick={() => void handleConfirmSelfCheckIn(t)}
                              className="h-10 px-4 rounded-xl bg-[#111113] hover:bg-black text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 transition disabled:opacity-50"
                            >
                              {receivingCheckInId === t.id ? (
                                <Loader2 size={14} className="animate-spin" />
                              ) : (
                                <CheckCircle2 size={14} />
                              )}
                              <span>Terima Unit</span>
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  </section>
                )}

                {/* TAMPILAN HP: RINGKASAN LIVE MEJA TANPA KARTU MENU BERULANG (NAVBAR SUDAH ADA DI BAWAH) */}
                <div className="md:hidden space-y-4">
                  <button
                    type="button"
                    onClick={() => setBatchArrivalOpen(true)}
                    className="w-full text-left bg-white hover:border-black/30 border border-black/8 rounded-2xl p-4 transition shadow-2xs flex items-center gap-3.5"
                  >
                    <div className="w-10 h-10 rounded-xl bg-[#F4F4F6] text-[#111113] flex items-center justify-center shrink-0">
                      <Truck size={19} />
                    </div>
                    <div className="flex-1 min-w-0">
                      <h2 className="text-[15px] font-bold tracking-tight text-[#111113]">Paket Cabang (Transit)</h2>
                      <p className="text-[11px] text-gray-500 mt-0.5 truncate">
                        {inTransitCount > 0 ? `${inTransitCount} kiriman menunggu dikonfirmasi` : 'Konfirmasi kiriman unit antar cabang'}
                      </p>
                    </div>
                    {inTransitCount > 0 ? (
                      <span className="px-2.5 py-0.5 rounded-full bg-amber-50 text-amber-800 text-[11px] font-bold shrink-0">
                        {inTransitCount}
                      </span>
                    ) : (
                      <ArrowRight size={16} className="text-gray-300 shrink-0" />
                    )}
                  </button>

                  {readyToExitList.length > 0 && (
                    <section className="space-y-2.5">
                      <div className="flex items-center justify-between px-1">
                        <p className="text-xs font-bold text-gray-500">
                          Siap Keluar ({readyToExitList.length})
                        </p>
                        <button
                          type="button"
                          onClick={() => {
                            setDispatchQuery('');
                            setExitResult(null);
                            setSelectedExitTicket(null);
                            setDeepSearchResults(null);
                            setMode('dispatch');
                          }}
                          className="text-xs font-bold text-[#111113]"
                        >
                          Semua / Cari →
                        </button>
                      </div>

                      <div className="space-y-2">
                        {readyToExitList.slice(0, 3).map((t) => (
                          <button
                            key={t.id}
                            type="button"
                            onClick={() => openExitVerification(t)}
                            className="w-full text-left bg-white rounded-2xl border border-black/8 hover:border-black p-4 transition flex items-center justify-between gap-3"
                          >
                            <div className="min-w-0 space-y-0.5">
                              <div className="flex items-center gap-2">
                                <span className="font-mono text-xs font-bold text-gray-500">{t.id}</span>
                                <span className="px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 text-[10px] font-bold">
                                  {t.status}
                                </span>
                              </div>
                              <p className="text-sm font-bold text-[#111113] truncate">{t.productName || '-'}</p>
                              <p className="text-xs text-gray-500 truncate">{t.userName || t.guestName || 'Tamu'}</p>
                            </div>
                            <ArrowRight size={16} className="text-gray-300 shrink-0" />
                          </button>
                        ))}
                      </div>
                    </section>
                  )}
                </div>

                {/* 4 KARTU AKSI DESKTOP (DI HP SUDAH DIWAKILI BOTTOM NAVBAR) */}
                <div className="hidden md:grid md:grid-cols-2 gap-4">
                  <button
                    type="button"
                    onClick={() => {
                      resetIntakeForm();
                      setMode('intake');
                    }}
                    className="group text-left bg-[#111113] hover:bg-black text-white rounded-3xl p-6 transition shadow-xs flex flex-col justify-between min-h-[144px]"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="w-10 h-10 rounded-2xl bg-white/12 flex items-center justify-center">
                        <ClipboardCheck size={20} />
                      </div>
                      <ArrowRight size={18} className="text-white/50 group-hover:translate-x-0.5 group-hover:text-white transition" />
                    </div>
                    <div className="mt-5">
                      <h2 className="text-lg font-bold tracking-tight">Terima Unit Tamu</h2>
                      <p className="text-xs text-white/70 mt-1">
                        Daftarkan unit customer di meja (bisa multi-unit)
                      </p>
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setDispatchQuery('');
                      setExitResult(null);
                      setSelectedExitTicket(null);
                      setDeepSearchResults(null);
                      setMode('dispatch');
                    }}
                    className="group text-left bg-white hover:border-black/30 border border-black/8 rounded-3xl p-6 transition shadow-2xs flex flex-col justify-between min-h-[144px]"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="w-10 h-10 rounded-2xl bg-[#F4F4F6] text-[#111113] flex items-center justify-center">
                        <ShieldCheck size={20} />
                      </div>
                      {readyToExitList.length > 0 ? (
                        <span className="px-2.5 py-1 rounded-full bg-emerald-50 text-emerald-700 text-[11px] font-bold">
                          {readyToExitList.length} siap keluar
                        </span>
                      ) : (
                        <ArrowRight size={18} className="text-gray-300 group-hover:translate-x-0.5 group-hover:text-black transition" />
                      )}
                    </div>
                    <div className="mt-5">
                      <h2 className="text-lg font-bold tracking-tight text-[#111113]">Serahkan Unit Keluar</h2>
                      <p className="text-xs text-gray-500 mt-1">
                        Cari tiket, follow-up, dan serah terima keluar
                      </p>
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={() => setQrModalOpen(true)}
                    className="group text-left bg-white hover:border-black/30 border border-black/8 rounded-3xl p-6 transition shadow-2xs flex flex-col justify-between min-h-[136px]"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="w-10 h-10 rounded-2xl bg-[#F4F4F6] text-[#111113] flex items-center justify-center">
                        <QrCode size={20} />
                      </div>
                      <ArrowRight size={18} className="text-gray-300 group-hover:translate-x-0.5 group-hover:text-black transition" />
                    </div>
                    <div className="mt-4">
                      <h2 className="text-base font-bold tracking-tight text-[#111113]">QR Self Check-In</h2>
                      <p className="text-xs text-gray-500 mt-1">
                        Di-scan HP tamu saat ingin isi data sendiri
                      </p>
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={() => setBatchArrivalOpen(true)}
                    className="group text-left bg-white hover:border-black/30 border border-black/8 rounded-3xl p-6 transition shadow-2xs flex flex-col justify-between min-h-[136px]"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="w-10 h-10 rounded-2xl bg-[#F4F4F6] text-[#111113] flex items-center justify-center">
                        <Truck size={20} />
                      </div>
                      {inTransitCount > 0 ? (
                        <span className="px-2.5 py-1 rounded-full bg-amber-50 text-amber-800 text-[11px] font-bold">
                          {inTransitCount} transit
                        </span>
                      ) : (
                        <ArrowRight size={18} className="text-gray-300 group-hover:translate-x-0.5 group-hover:text-black transition" />
                      )}
                    </div>
                    <div className="mt-4">
                      <h2 className="text-base font-bold tracking-tight text-[#111113]">Paket Cabang (Transit)</h2>
                      <p className="text-xs text-gray-500 mt-1">
                        Konfirmasi kiriman unit antar cabang
                      </p>
                    </div>
                  </button>
                </div>
              </>
            )}
          </div>
        )}

        {/* ══ MODE: TERIMA UNIT TAMU (3 LANGKAH RINGAN & LEGA) ══ */}
        {mode === 'intake' && (
          <div className="max-w-xl mx-auto">
            {createdResult ? (
              <section className="bg-white rounded-3xl border border-black/8 p-7 sm:p-10 shadow-xs text-center space-y-6">
                <div className="w-14 h-14 rounded-2xl bg-emerald-50 text-emerald-600 flex items-center justify-center mx-auto">
                  <CheckCircle2 size={28} />
                </div>
                <div>
                  <p className="text-[11px] font-bold uppercase tracking-[0.2em] text-emerald-600">Tiket Terbit</p>
                  <h2 className="text-2xl font-bold text-[#111113] mt-1">{createdResult.customerName}</h2>
                  <p className="text-xs text-gray-500 mt-1">{createdResult.storeName}</p>
                </div>

                <div className="rounded-2xl bg-[#111113] text-white p-6 space-y-3 text-left">
                  <div className="flex items-center justify-between text-xs text-white/60">
                    <span>{createdResult.tickets.length > 1 ? `${createdResult.tickets.length} Tiket Terbit` : 'Nomor Tiket'}</span>
                    <span>PIN Lacak</span>
                  </div>
                  <div className="flex items-baseline justify-between gap-3">
                    <span className="font-mono text-lg font-bold">{createdResult.tickets[0]?.id}</span>
                    <span className="font-mono text-3xl font-bold tracking-[0.18em]">{createdResult.pin}</span>
                  </div>
                  {createdResult.tickets.length > 1 && (
                    <div className="pt-2 border-t border-white/10 space-y-1 text-xs text-white/80">
                      {createdResult.tickets.map((tk) => (
                        <div key={tk.id} className="flex justify-between gap-2">
                          <span className="font-mono font-bold">{tk.id}</span>
                          <span className="truncate">{tk.productName}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <button
                    type="button"
                    onClick={() => window.open(labelUrl({ batchId: createdResult.batchId, id: createdResult.tickets[0]?.id }), '_blank')}
                    className="h-12 px-4 rounded-2xl bg-[#111113] hover:bg-black text-white text-xs font-bold flex items-center justify-center gap-2"
                  >
                    <Printer size={15} /> Cetak Stiker QR
                  </button>
                  <button
                    type="button"
                    onClick={() => window.open(handoverUrl({ batchId: createdResult.batchId, id: createdResult.tickets[0]?.id }), '_blank')}
                    className="h-12 px-4 rounded-2xl bg-white border border-black/15 hover:border-black text-[#111113] text-xs font-bold flex items-center justify-center gap-2"
                  >
                    <ExternalLink size={15} /> Cetak Surat Serah Terima
                  </button>
                </div>

                <div className="pt-2 flex flex-col sm:flex-row gap-2.5">
                  <button
                    type="button"
                    onClick={resetIntakeForm}
                    className="flex-1 h-11 rounded-2xl bg-[#F4F4F6] hover:bg-gray-200 text-xs font-bold text-[#111113]"
                  >
                    + Terima Tamu Berikutnya
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      resetIntakeForm();
                      setMode('home');
                    }}
                    className="h-11 px-5 rounded-2xl text-xs font-bold text-gray-500 hover:text-black"
                  >
                    Ke Beranda
                  </button>
                </div>
              </section>
            ) : (
              <form onSubmit={handleCreateWalkIn} className="bg-white rounded-3xl border border-black/8 shadow-xs overflow-hidden">
                {/* Stepper & Brand Clean Header */}
                <div className="px-6 sm:px-8 pt-6 pb-5 border-b border-black/6 space-y-4">
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <p className="text-[11px] font-bold uppercase tracking-[0.16em] text-gray-400">
                        Langkah {intakeStep} dari 3
                      </p>
                      <h2 className="text-xl font-bold text-[#111113] mt-0.5">
                        {intakeStep === 1 && 'Siapa tamu kita hari ini?'}
                        {intakeStep === 2 && 'Unit & keluhan yang dialami'}
                        {intakeStep === 3 && 'Kondisi fisik & konfirmasi'}
                      </h2>
                    </div>

                    <div className="inline-flex rounded-xl bg-[#F4F4F6] p-1 shrink-0">
                      {(['Bose', 'Breville'] as const).map((b) => (
                        <button
                          key={b}
                          type="button"
                          onClick={() => {
                            setBrand(b);
                            setProductName('');
                            setProductCategory(b === 'Breville' ? 'Breville' : '');
                          }}
                          className={`h-8 px-3 rounded-lg text-xs font-bold transition ${
                            brand === b ? 'bg-white text-[#111113] shadow-2xs' : 'text-gray-500 hover:text-black'
                          }`}
                        >
                          {b}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Visual progress bars */}
                  <div className="grid grid-cols-3 gap-2">
                    {[
                      { s: 1 as const, label: '1. Tamu' },
                      { s: 2 as const, label: '2. Unit' },
                      { s: 3 as const, label: '3. Fisik' },
                    ].map((st) => (
                      <button
                        key={st.s}
                        type="button"
                        onClick={() => {
                          if (st.s < intakeStep) setIntakeStep(st.s);
                        }}
                        className="text-left group"
                      >
                        <div className={`h-1 rounded-full transition ${intakeStep >= st.s ? 'bg-[#111113]' : 'bg-gray-200'}`} />
                        <span
                          className={`block text-[11px] mt-1.5 font-semibold ${
                            intakeStep === st.s ? 'text-[#111113]' : 'text-gray-400'
                          }`}
                        >
                          {st.label}
                        </span>
                      </button>
                    ))}
                  </div>
                </div>

                {/* Form Content — Super Spacious */}
                <div className="p-6 sm:p-8 space-y-5">
                  {intakeStep === 1 && (
                    <>
                      <div>
                        <label className="text-xs font-bold text-gray-700 mb-1.5 flex items-center justify-between">
                          <span>No. HP / WhatsApp Tamu</span>
                          {lookingUpCust && <span className="text-[11px] text-gray-400 font-normal">Mencari riwayat...</span>}
                        </label>
                        <div className="relative">
                          <Phone size={15} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-gray-400" />
                          <input
                            type="tel"
                            value={phone}
                            onChange={(e) => setPhone(e.target.value)}
                            onBlur={() => void handleCustomerLookup('phone')}
                            placeholder="0812xxxxxxxx"
                            className="w-full h-12 pl-10 pr-4 rounded-2xl bg-[#FAFAFB] border border-black/12 text-[15px] font-medium focus:bg-white focus:outline-none focus:border-black transition"
                          />
                        </div>
                      </div>

                      <div>
                        <label className="text-xs font-bold text-gray-700 mb-1.5 block">
                          Nama Lengkap Tamu <span className="text-rose-500">*</span>
                        </label>
                        <input
                          type="text"
                          value={customerName}
                          onChange={(e) => setCustomerName(e.target.value)}
                          placeholder="Ketik nama lengkap tamu"
                          className="w-full h-12 px-4 rounded-2xl bg-[#FAFAFB] border border-black/12 text-[15px] font-semibold uppercase focus:bg-white focus:outline-none focus:border-black transition"
                        />
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                        <div>
                          <label className="text-xs font-bold text-gray-700 mb-1.5 block">Email (Opsional)</label>
                          <input
                            type="email"
                            value={customerEmail}
                            onChange={(e) => setCustomerEmail(e.target.value)}
                            onBlur={() => void handleCustomerLookup('email')}
                            placeholder="email@tamu.com"
                            className="w-full h-12 px-4 rounded-2xl bg-[#FAFAFB] border border-black/12 text-sm font-medium focus:bg-white focus:outline-none focus:border-black transition"
                          />
                        </div>
                        <div>
                          <label className="text-xs font-bold text-gray-700 mb-1.5 block">Lokasi Meja</label>
                          <select
                            value={originStoreId}
                            onChange={(e) => setOriginStoreId(e.target.value)}
                            className="w-full h-12 px-3.5 rounded-2xl bg-[#FAFAFB] border border-black/12 text-sm font-semibold focus:bg-white focus:outline-none focus:border-black transition"
                          >
                            {stores.map((s) => (
                              <option key={s.id} value={s.id}>
                                {s.name || s.id}
                              </option>
                            ))}
                          </select>
                        </div>
                      </div>

                      <div className="pt-3">
                        <button
                          type="button"
                          onClick={handleNextIntakeStep}
                          className="w-full h-12 rounded-2xl bg-[#111113] hover:bg-black text-white text-sm font-bold inline-flex items-center justify-center gap-2 transition active:scale-[0.99]"
                        >
                          <span>Lanjut ke Data Unit</span>
                          <ArrowRight size={16} />
                        </button>
                      </div>
                    </>
                  )}

                  {intakeStep >= 2 && queuedUnits.length > 0 && (
                    <div className="rounded-2xl bg-[#F8F8FA] border border-black/8 p-4 space-y-2">
                      <p className="text-[11px] font-bold text-gray-500 uppercase tracking-wider">
                        {queuedUnits.length} Unit Sudah Ditambahkan
                      </p>
                      {queuedUnits.map((qItem, idx) => (
                        <div key={`${qItem.productName}-${idx}`} className="flex items-center justify-between gap-2 bg-white rounded-xl px-3 py-2 border border-black/6 text-xs">
                          <span className="font-bold text-[#111113] truncate">{idx + 1}. {qItem.productName}</span>
                          <button
                            type="button"
                            onClick={() => setQueuedUnits((prev) => prev.filter((_, i) => i !== idx))}
                            className="text-rose-500 hover:text-rose-700 font-bold shrink-0"
                          >
                            Hapus
                          </button>
                        </div>
                      ))}
                    </div>
                  )}

                  {intakeStep === 2 && (
                    <>
                      <div>
                        <label className="text-xs font-bold text-gray-700 mb-1.5 block">
                          Model Produk {brand} <span className="text-rose-500">*</span>
                        </label>
                        <ServiceProductAutocomplete
                          required
                          products={masterProducts}
                          value={productName}
                          onChange={handleSelectProduct}
                          placeholder={`Ketik produk ${brand} (cth: SoundLink Flex)...`}
                          inputClassName="w-full h-12 px-4 rounded-2xl bg-[#FAFAFB] border border-black/12 text-[15px] font-semibold focus:bg-white focus:outline-none focus:border-black transition"
                        />
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                        {brand === 'Bose' && (
                          <div>
                            <label className="text-xs font-bold text-gray-700 mb-1.5 block">
                              Kategori <span className="text-rose-500">*</span>
                            </label>
                            <div className="grid grid-cols-2 gap-2 h-12">
                              {(['CE', 'PRO'] as const).map((cat) => (
                                <button
                                  key={cat}
                                  type="button"
                                  onClick={() => setProductCategory(cat)}
                                  className={`rounded-2xl text-xs font-bold border transition ${
                                    productCategory === cat
                                      ? 'bg-[#111113] text-white border-[#111113]'
                                      : 'bg-white text-gray-700 border-black/12 hover:border-black'
                                  }`}
                                >
                                  {cat}
                                </button>
                              ))}
                            </div>
                          </div>
                        )}

                        <div>
                          <label className="text-xs font-bold text-gray-700 mb-1.5 block">Asal Pembelian</label>
                          <div className="grid grid-cols-2 gap-2 h-12">
                            {[
                              { id: 'DN' as const, label: 'Indonesia (DN)' },
                              { id: 'LN' as const, label: 'Luar Negeri' },
                            ].map((o) => (
                              <button
                                key={o.id}
                                type="button"
                                onClick={() => setUnitOrigin(o.id)}
                                className={`rounded-2xl text-xs font-bold border transition ${
                                  unitOrigin === o.id
                                    ? 'bg-[#111113] text-white border-[#111113]'
                                    : 'bg-white text-gray-700 border-black/12 hover:border-black'
                                }`}
                              >
                                {o.label}
                              </button>
                            ))}
                          </div>
                        </div>
                      </div>

                      <div>
                        <label className="text-xs font-bold text-gray-700 mb-1.5 block">Serial Number (Opsional)</label>
                        <input
                          type="text"
                          value={serialNumber}
                          onChange={(e) => setSerialNumber(e.target.value.toUpperCase())}
                          placeholder="Kosongkan jika pudar / tidak terbaca"
                          className="w-full h-12 px-4 rounded-2xl bg-[#FAFAFB] border border-black/12 text-sm font-mono font-bold uppercase focus:bg-white focus:outline-none focus:border-black transition"
                        />
                      </div>

                      <SmartPresetInput
                        label="Keluhan Perangkat"
                        required
                        value={issueText}
                        onChange={setIssueText}
                        presets={activeIssuePresets}
                        onSaveNewPreset={(label) => savePresetToServer('issue', label)}
                        placeholder="Ketik kata mirip (mati, merah, sember, kiri)..."
                        quickChipsCount={5}
                      />

                      <div className="pt-3 flex gap-2.5">
                        <button
                          type="button"
                          onClick={() => setIntakeStep(1)}
                          className="h-12 px-5 rounded-2xl border border-black/12 text-sm font-bold text-gray-700 hover:border-black"
                        >
                          Kembali
                        </button>
                        <button
                          type="button"
                          onClick={handleNextIntakeStep}
                          className="flex-1 h-12 rounded-2xl bg-[#111113] hover:bg-black text-white text-sm font-bold inline-flex items-center justify-center gap-2 transition"
                        >
                          <span>Lanjut ke Fisik &amp; Garansi</span>
                          <ArrowRight size={16} />
                        </button>
                      </div>
                    </>
                  )}

                  {intakeStep === 3 && (
                    <>
                      <SmartPresetInput
                        label="Kelengkapan yang Ditinggal"
                        value={kelengkapanText}
                        onChange={setKelengkapanText}
                        presets={accessoryPresets}
                        allowAppend
                        onSaveNewPreset={(label) => savePresetToServer('accessory', label)}
                        placeholder="Pilih atau ketik kelengkapan..."
                        quickChipsCount={5}
                      />

                      <div className="space-y-2">
                        <label className="text-xs font-bold text-gray-700 block">
                          Catatan Kondisi Fisik (Opsional)
                        </label>
                        <input
                          type="text"
                          value={physicalNotes}
                          onChange={(e) => setPhysicalNotes(e.target.value)}
                          placeholder="Cth: Mulus, warna hitam, lecet halus di sisi..."
                          className="w-full h-12 px-4 rounded-2xl bg-[#FAFAFB] border border-black/12 text-sm font-medium focus:bg-white focus:outline-none focus:border-black transition"
                        />
                        <div className="flex flex-wrap gap-2">
                          {DEFAULT_CONDITION_CHIPS.slice(0, 5).map((chip) => (
                            <button
                              key={chip}
                              type="button"
                              onClick={() =>
                                setPhysicalNotes((prev) =>
                                  prev.toLowerCase().includes(chip.toLowerCase())
                                    ? prev
                                    : prev.trim()
                                    ? `${prev.trim()}, ${chip}`
                                    : chip
                                )
                              }
                              className="px-3 py-1.5 rounded-full bg-white border border-black/10 hover:border-black text-xs font-semibold text-gray-700 transition"
                            >
                              + {chip}
                            </button>
                          ))}
                        </div>
                      </div>

                      <div className="space-y-2 pt-1">
                        <label className="text-xs font-bold text-gray-700 block">Status Garansi</label>
                        <div className="flex flex-wrap gap-2">
                          {[
                            { id: 'UNKNOWN' as const, label: 'Cek Nanti / Non-Garansi' },
                            { id: 'OUR_ORDER' as const, label: 'Cek Order Web / Kasir' },
                            { id: 'RECEIPT' as const, label: 'Ada Nota Pembelian' },
                          ].map((g) => (
                            <button
                              key={g.id}
                              type="button"
                              onClick={() => setWarrantyMode(g.id)}
                              className={`px-3.5 py-2 rounded-full text-xs font-bold border transition ${
                                warrantyMode === g.id
                                  ? 'bg-[#111113] text-white border-[#111113]'
                                  : 'bg-white text-gray-700 border-black/10 hover:border-black'
                              }`}
                            >
                              {g.label}
                            </button>
                          ))}
                        </div>
                      </div>

                      {warrantyMode === 'OUR_ORDER' && (
                        <div className="rounded-2xl bg-[#F8F8FA] border border-black/8 p-4 flex flex-col sm:flex-row gap-2.5 items-stretch sm:items-center">
                          <input
                            type="text"
                            value={orderIdInput}
                            onChange={(e) => setOrderIdInput(e.target.value.toUpperCase())}
                            placeholder="Order ID (cth: BOS-2026...)"
                            className="flex-1 h-11 px-3.5 rounded-xl bg-white border border-black/12 font-mono text-xs font-bold uppercase outline-none focus:border-black"
                          />
                          <button
                            type="button"
                            onClick={handleOrderCheck}
                            className="h-11 px-4 rounded-xl bg-[#111113] text-white text-xs font-bold shrink-0"
                          >
                            Cek Order
                          </button>
                          {warrantyInfo && (
                            <span className={`text-xs font-bold ${warrantyInfo.inWarranty ? 'text-emerald-700' : 'text-amber-700'}`}>
                              {warrantyInfo.found
                                ? warrantyInfo.inWarranty
                                  ? '✓ Masih Garansi'
                                  : 'Garansi Berakhir'
                                : 'Tidak ditemukan'}
                            </span>
                          )}
                        </div>
                      )}

                      {warrantyMode === 'RECEIPT' && (
                        <div className="rounded-2xl bg-[#F8F8FA] border border-black/8 p-4 flex flex-wrap gap-3 items-center">
                          <input
                            type="date"
                            value={purchaseDate}
                            onChange={(e) => setPurchaseDate(e.target.value)}
                            max={new Date().toISOString().split('T')[0]}
                            className="h-11 px-3 rounded-xl bg-white border border-black/12 text-xs font-bold outline-none focus:border-black"
                          />
                          <input
                            ref={proofInputRef}
                            type="file"
                            accept="image/*,.pdf"
                            className="hidden"
                            onChange={(e) => {
                              if (e.target.files?.[0]) void handleUploadReceipt(e.target.files[0]);
                            }}
                          />
                          <button
                            type="button"
                            disabled={uploadingReceipt}
                            onClick={() => proofInputRef.current?.click()}
                            className="h-11 px-4 rounded-xl bg-white border border-black/12 hover:border-black text-xs font-bold inline-flex items-center gap-1.5"
                          >
                            <Upload size={14} /> {uploadingReceipt ? 'Mengupload...' : receiptUrl ? '✓ Nota Terupload' : 'Upload Foto Nota'}
                          </button>
                        </div>
                      )}

                      <label className="flex items-start gap-3 rounded-2xl bg-[#F8F8FA] border border-black/6 p-4 cursor-pointer select-none">
                        <input
                          type="checkbox"
                          checked={policyAck}
                          onChange={(e) => setPolicyAck(e.target.checked)}
                          className="accent-black w-4 h-4 mt-0.5 shrink-0"
                        />
                        <span className="text-xs text-gray-600 leading-relaxed">
                          Tamu sudah diinformasikan ketentuan pengambilan unit ({UNCLAIMED_DAYS} hari).
                        </span>
                      </label>

                      <button
                        type="button"
                        onClick={handleAddWalkInUnit}
                        disabled={submittingIntake}
                        className="w-full h-11 rounded-2xl border-2 border-dashed border-black/15 hover:border-black text-xs font-bold text-gray-600 hover:text-black transition disabled:opacity-50"
                      >
                        + Tambah Unit Lainnya (1 Tamu)
                      </button>

                      <div className="pt-2 flex gap-2.5">
                        <button
                          type="button"
                          onClick={() => setIntakeStep(2)}
                          className="h-12 px-5 rounded-2xl border border-black/12 text-sm font-bold text-gray-700 hover:border-black"
                        >
                          Kembali
                        </button>
                        <button
                          type="submit"
                          disabled={submittingIntake}
                          className="flex-1 h-12 rounded-2xl bg-[#111113] hover:bg-black text-white text-sm font-bold inline-flex items-center justify-center gap-2 transition disabled:opacity-50"
                        >
                          {submittingIntake ? <Loader2 size={16} className="animate-spin" /> : <CheckCircle2 size={16} />}
                          <span>{queuedUnits.length > 0 ? `Buat ${queuedUnits.length + 1} Tiket & Cetak Label` : 'Buat Tiket & Cetak Label'}</span>
                        </button>
                      </div>
                    </>
                  )}
                </div>
              </form>
            )}
          </div>
        )}

        {/* ══ MODE: VERIFIKASI BARANG KELUAR ══ */}
        {mode === 'dispatch' && (
          <div className="max-w-3xl mx-auto space-y-5">
            {exitResult ? (
              <section className="bg-white rounded-3xl border border-black/8 p-7 sm:p-10 shadow-xs text-center space-y-6">
                <div className="w-14 h-14 rounded-2xl bg-emerald-50 text-emerald-600 flex items-center justify-center mx-auto">
                  <PackageCheck size={28} />
                </div>
                <div>
                  <p className="text-[11px] font-bold uppercase tracking-[0.2em] text-emerald-600">
                    Barang Keluar Disahkan · {exitResult.nextStatus}
                  </p>
                  <h2 className="text-2xl font-bold text-[#111113] mt-1">
                    {exitResult.ticket.productName || exitResult.ticket.id}
                  </h2>
                  <p className="text-xs text-gray-500 mt-1">
                    Tamu: {exitResult.ticket.userName || exitResult.ticket.guestName || 'Pelanggan'} · Diverifikasi oleh {actorName}
                  </p>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <button
                    type="button"
                    onClick={() => window.open(handoverOutUrl(exitResult.ticket), '_blank')}
                    className="h-12 px-4 rounded-2xl bg-[#111113] hover:bg-black text-white text-xs font-bold flex items-center justify-center gap-2"
                  >
                    <Printer size={15} /> Cetak Surat Serah Terima Keluar
                  </button>
                  <button
                    type="button"
                    onClick={() => window.open(`/service-invoice/${exitResult.ticket.id}`, '_blank')}
                    className="h-12 px-4 rounded-2xl bg-white border border-black/15 hover:border-black text-[#111113] text-xs font-bold flex items-center justify-center gap-2"
                  >
                    <FileText size={15} /> Cetak Nota / Invoice
                  </button>
                </div>

                <div className="pt-2 flex flex-col sm:flex-row gap-2.5">
                  <button
                    type="button"
                    onClick={() => setExitResult(null)}
                    className="flex-1 h-11 rounded-2xl bg-[#F4F4F6] hover:bg-gray-200 text-xs font-bold text-[#111113]"
                  >
                    Serahkan Unit Lainnya
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setExitResult(null);
                      setMode('home');
                    }}
                    className="h-11 px-5 rounded-2xl text-xs font-bold text-gray-500 hover:text-black"
                  >
                    Ke Beranda
                  </button>
                </div>
              </section>
            ) : selectedExitTicket ? (
              <section className="bg-white rounded-3xl border border-black/10 p-6 sm:p-8 shadow-xs space-y-6">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-mono text-xs font-bold text-gray-500">{selectedExitTicket.id}</span>
                      <span className="px-2.5 py-0.5 rounded-full bg-gray-100 text-gray-800 text-xs font-bold">
                        {selectedExitTicket.status}
                      </span>
                      {selectedExitTicket.trackingPin && (
                        <span className="px-2.5 py-0.5 rounded-full bg-black/5 font-mono text-xs font-bold">
                          PIN {selectedExitTicket.trackingPin}
                        </span>
                      )}
                    </div>
                    <h2 className="text-xl sm:text-2xl font-bold text-[#111113] mt-1.5">
                      {selectedExitTicket.productName || '-'}
                    </h2>
                    <p className="text-sm text-gray-500 mt-0.5">
                      Tamu: <strong className="text-[#111113]">{selectedExitTicket.userName || selectedExitTicket.guestName || '-'}</strong> · {selectedExitTicket.phone || '-'}
                    </p>
                  </div>

                  <div className="flex items-center gap-2 flex-wrap">
                    <button
                      type="button"
                      onClick={() =>
                        window.open(
                          ['Closed', 'Shipped to Store', 'Shipped to Customer'].includes(selectedExitTicket.status)
                            ? handoverOutUrl(selectedExitTicket)
                            : handoverUrl(selectedExitTicket),
                          '_blank'
                        )
                      }
                      className="h-9 px-3 rounded-xl border border-black/12 text-xs font-bold text-gray-700 hover:border-black inline-flex items-center gap-1.5"
                    >
                      <FileText size={13} /> Surat Serah Terima
                    </button>
                    {onOpenTicketDetail && (
                      <button
                        type="button"
                        onClick={() => onOpenTicketDetail(selectedExitTicket)}
                        className="h-9 px-3 rounded-xl bg-[#F4F4F6] text-xs font-bold text-[#111113]"
                      >
                        Detail Tiket
                      </button>
                    )}
                  </div>
                </div>

                {BLOCKED_EXIT_STATUSES.has(selectedExitTicket.status) ? (
                  <div className="rounded-2xl bg-rose-50 border border-rose-200 p-5 space-y-3">
                    <div className="flex items-start gap-3">
                      <AlertTriangle size={20} className="text-rose-600 shrink-0 mt-0.5" />
                      <div className="space-y-1 text-sm text-rose-900">
                        <p className="font-bold text-rose-700">Ditahan — Status di Aplikasi Belum Selesai</p>
                        <p className="text-xs leading-relaxed">
                          Status saat ini masih <strong>{selectedExitTicket.status}</strong>
                          {selectedExitTicket.agentName ? ` (Teknisi: ${selectedExitTicket.agentName})` : ''}. Kirim pengingat agar teknisi atau After Sales segera menyelesaikan alur tiketnya.
                        </p>
                      </div>
                    </div>
                    <div className="flex flex-wrap gap-2 pl-8">
                      <button
                        type="button"
                        disabled={sendingFollowUpId === selectedExitTicket.id}
                        onClick={() => void handleSendFollowUp(selectedExitTicket)}
                        className="h-10 px-4 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold inline-flex items-center gap-1.5 transition disabled:opacity-50"
                      >
                        {sendingFollowUpId === selectedExitTicket.id ? (
                          <Loader2 size={14} className="animate-spin" />
                        ) : (
                          <BellRing size={14} />
                        )}
                        <span>Follow-Up Teknisi &amp; After Sales Sekarang</span>
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="rounded-2xl bg-emerald-50 border border-emerald-200 p-5 flex items-start gap-3">
                    <CheckCircle2 size={20} className="text-emerald-600 shrink-0 mt-0.5" />
                    <div className="text-sm text-emerald-900">
                      <p className="font-bold text-emerald-800">Status Sistem Siap Keluar ({selectedExitTicket.status})</p>
                      <p className="text-xs mt-0.5">Periksa kelengkapan fisik di bawah sebelum menyerahkan unit.</p>
                    </div>
                  </div>
                )}

                <div className="rounded-2xl bg-[#F8F8FA] border border-black/8 p-5 space-y-3">
                  <div>
                    <p className="text-[11px] font-bold uppercase tracking-wider text-gray-400">Kelengkapan &amp; Catatan Masuk</p>
                    <p className="text-base font-bold text-[#111113] mt-1">{selectedExitTicket.kelengkapan || 'Tidak tercatat'}</p>
                    {selectedExitTicket.physicalNotes && (
                      <p className="text-xs text-gray-600 mt-1">Catatan fisik: {selectedExitTicket.physicalNotes}</p>
                    )}
                  </div>
                  <label className="flex items-center gap-3 pt-3 border-t border-black/8 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={physicalChecked}
                      onChange={(e) => setPhysicalChecked(e.target.checked)}
                      className="accent-black w-4 h-4 shrink-0"
                    />
                    <span className="text-xs sm:text-sm font-bold text-[#111113]">
                      Fisik unit, SN, dan seluruh kelengkapan sudah dicocokkan sebelum keluar
                    </span>
                  </label>
                </div>

                {!BLOCKED_EXIT_STATUSES.has(selectedExitTicket.status) && (
                  <div className="space-y-4">
                    <div>
                      <p className="text-xs font-bold text-gray-700 mb-2">Tujuan Barang Keluar</p>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        {[
                          { id: 'CUSTOMER' as const, label: 'Serahkan ke Tamu (Closed)' },
                          ...(selectedExitTicket.status === 'Shipped to Store'
                            ? [{ id: 'ARRIVED_STORE' as const, label: 'Tiba di Toko · Siap Diambil Tamu' }]
                            : []),
                          { id: 'SHIP_STORE' as const, label: 'Kirim / Drop ke Toko Cabang' },
                          { id: 'SHIP_CUSTOMER' as const, label: 'Kirim Kurir ke Tamu' },
                        ].map((opt) => (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={() => setExitMethod(opt.id)}
                            className={`p-3.5 rounded-2xl border text-xs font-bold text-left transition ${
                              exitMethod === opt.id
                                ? 'bg-[#111113] text-white border-[#111113]'
                                : 'bg-white text-gray-700 border-black/10 hover:border-black'
                            }`}
                          >
                            {opt.label}
                          </button>
                        ))}
                      </div>
                    </div>

                    {exitMethod === 'CUSTOMER' &&
                      (() => {
                        const bill = Number(
                          selectedExitTicket.totalCost || selectedExitTicket.repairCost || selectedExitTicket.cancelFee || 0
                        );
                        if (bill <= 0 && !selectedExitTicket.paymentConfirmed) return null;
                        return (
                          <div className="rounded-2xl bg-amber-50/70 border border-amber-200 p-4 space-y-2.5">
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-xs font-bold text-amber-900">Info Tagihan Serah Terima</span>
                              <span className="text-base font-bold text-[#111113]">
                                {bill > 0 ? `Rp ${Math.round(bill).toLocaleString('id-ID')}` : 'Gratis / Garansi'}
                              </span>
                            </div>
                            {selectedExitTicket.paymentConfirmed ? (
                              <p className="text-xs font-bold text-emerald-700">✓ Status pembayaran tercatat: LUNAS</p>
                            ) : (
                              <div className="flex flex-wrap gap-2">
                                {[
                                  { id: 'CASH' as const, label: 'Tamu Bayar Cash' },
                                  { id: 'TRANSFER' as const, label: 'Tamu Transfer' },
                                  { id: 'NONE' as const, label: 'Tanpa Catat Pembayaran' },
                                ].map((pOpt) => (
                                  <button
                                    key={pOpt.id}
                                    type="button"
                                    onClick={() => setHandoverPaymentNote(pOpt.id)}
                                    className={`px-3 py-1.5 rounded-full text-xs font-bold border transition ${
                                      handoverPaymentNote === pOpt.id
                                        ? 'bg-[#111113] text-white border-[#111113]'
                                        : 'bg-white text-gray-700 border-amber-200'
                                    }`}
                                  >
                                    {pOpt.label}
                                  </button>
                                ))}
                              </div>
                            )}
                          </div>
                        );
                      })()}

                    {(exitMethod === 'SHIP_STORE' || exitMethod === 'SHIP_CUSTOMER') && (
                      <div className="space-y-3">
                        {exitMethod === 'SHIP_STORE' && (
                          <div>
                            <label className="text-xs font-bold text-gray-700 mb-1.5 block">Toko Cabang Tujuan</label>
                            <select
                              value={destinationStoreId}
                              onChange={(e) => setDestinationStoreId(e.target.value)}
                              className="w-full h-11 px-3.5 rounded-2xl border border-black/12 bg-white text-sm font-semibold outline-none focus:border-black"
                            >
                              {stores
                                .filter((s) => !s.isServiceCenter)
                                .map((s) => (
                                  <option key={s.id} value={s.id}>
                                    {s.name || s.id}
                                  </option>
                                ))}
                            </select>
                          </div>
                        )}
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                          <input
                            type="text"
                            value={courierInput}
                            onChange={(e) => setCourierInput(e.target.value)}
                            placeholder="Nama Kurir / Ekspedisi (opsional)"
                            className="h-11 px-3.5 rounded-2xl border border-black/12 text-sm font-medium outline-none focus:border-black"
                          />
                          <input
                            type="text"
                            value={resiInput}
                            onChange={(e) => setResiInput(e.target.value)}
                            placeholder="Nomor Resi / Keterangan (opsional)"
                            className="h-11 px-3.5 rounded-2xl border border-black/12 text-sm font-mono font-bold outline-none focus:border-black"
                          />
                        </div>
                      </div>
                    )}

                    <button
                      type="button"
                      disabled={submittingExit || !physicalChecked}
                      onClick={handleConfirmExit}
                      className="w-full h-12 rounded-2xl bg-[#111113] hover:bg-black text-white text-sm font-bold inline-flex items-center justify-center gap-2 transition disabled:opacity-40"
                    >
                      {submittingExit ? <Loader2 size={16} className="animate-spin" /> : <UserCheck size={16} />}
                      <span>Sahkan Barang Keluar</span>
                    </button>
                  </div>
                )}
              </section>
            ) : (
              <section className="space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-1">
                  <div>
                    <h2 className="text-xl font-bold text-[#111113]">Serahkan Unit Keluar</h2>
                    <p className="text-xs sm:text-sm text-gray-500">
                      Cari tiket apa pun untuk cek posisi teknisi atau pilih unit yang sudah siap keluar.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={onOpenScanner}
                    className="h-10 px-4 rounded-xl bg-[#111113] text-white text-xs font-bold inline-flex items-center gap-1.5 shrink-0 w-max"
                  >
                    <QrCode size={14} /> Scan Stiker Unit
                  </button>
                </div>

                {/* SEARCH TIKET APA PUN (TERMASUK YANG MASIH DI TEKNISI / AFTER SALES) */}
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (dispatchQuery.trim()) void runDeepSearch(dispatchQuery, 'dispatch');
                  }}
                  className="relative"
                >
                  <Search size={17} className="absolute left-4 top-1/2 -translate-y-1/2 text-gray-400 pointer-events-none" />
                  <input
                    type="text"
                    value={dispatchQuery}
                    onChange={(e) => {
                      setDispatchQuery(e.target.value);
                      if (!e.target.value.trim()) setDeepSearchResults(null);
                    }}
                    placeholder="Cari tiket (ID, PIN, nama, HP, produk, SN — termasuk unit yang masih diproses)..."
                    className="w-full h-12 pl-11 pr-28 rounded-2xl bg-white border border-black/10 shadow-2xs text-sm font-medium focus:outline-none focus:border-black transition"
                  />
                  {dispatchQuery.trim() && (
                    <div className="absolute right-2 top-1/2 -translate-y-1/2 flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => {
                          setDispatchQuery('');
                          setDeepSearchResults(null);
                        }}
                        aria-label="Hapus pencarian"
                        className="p-1.5 rounded-lg text-gray-400 hover:text-black"
                      >
                        <X size={15} />
                      </button>
                      <button
                        type="submit"
                        disabled={deepSearching}
                        className="h-8 px-3 rounded-xl bg-[#111113] text-white text-xs font-bold"
                      >
                        {deepSearching ? '...' : 'Cari Arsip'}
                      </button>
                    </div>
                  )}
                </form>

                {(() => {
                  const list = dispatchQuery.trim()
                    ? deepSearchResults !== null
                      ? deepSearchResults
                      : dispatchMatchedTickets
                    : readyToExitList;

                  if (list.length === 0) {
                    return (
                      <div className="bg-white rounded-3xl border border-black/8 p-12 text-center space-y-2">
                        <Package size={26} className="mx-auto text-gray-300" />
                        <p className="text-sm font-medium text-gray-500">
                          {dispatchQuery.trim()
                            ? 'Tidak ditemukan di tiket aktif. Coba tekan "Cari Arsip".'
                            : 'Belum ada unit dengan status siap keluar. Ketik di kolom cari untuk mengecek tiket lain.'}
                        </p>
                      </div>
                    );
                  }

                  const shown = dispatchQuery.trim() ? list.slice(0, 20) : list.slice(0, 5);
                  return (
                    <div className="space-y-3">
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        {shown.map((t) => {
                        const isBlocked = BLOCKED_EXIT_STATUSES.has(t.status);
                        return (
                          <button
                            key={t.id}
                            type="button"
                            onClick={() => openExitVerification(t)}
                            className={`text-left rounded-2xl border p-5 transition flex items-center justify-between gap-3 ${
                              isBlocked
                                ? 'bg-rose-50/40 border-rose-200 hover:border-rose-400'
                                : 'bg-white border-black/8 hover:border-black'
                            }`}
                          >
                            <div className="min-w-0 space-y-1">
                              <div className="flex items-center gap-2 flex-wrap">
                                <span className="font-mono text-xs font-bold text-gray-500">{t.id}</span>
                                <span
                                  className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold ${
                                    isBlocked ? 'bg-rose-100 text-rose-700' : 'bg-emerald-50 text-emerald-700'
                                  }`}
                                >
                                  {t.status}
                                </span>
                                {isBlocked && t.agentName && (
                                  <span className="text-[11px] font-semibold text-rose-700 truncate">
                                    · Teknisi: {t.agentName}
                                  </span>
                                )}
                              </div>
                              <p className="text-[15px] font-bold text-[#111113] truncate">{t.productName || '-'}</p>
                              <p className="text-xs text-gray-500 truncate">
                                {t.userName || t.guestName || 'Tamu'} · {t.kelengkapan || '-'}
                              </p>
                            </div>
                            <ArrowRight size={17} className="text-gray-300 shrink-0" />
                          </button>
                        );
                      })}
                      </div>
                      {!dispatchQuery.trim() && list.length > 5 && (
                        <p className="text-center text-xs text-gray-400 pt-1">
                          Menampilkan 5 unit teratas dari {list.length} siap keluar · ketik di atas untuk mencari lainnya
                        </p>
                      )}
                    </div>
                  );
                })()}
              </section>
            )}
          </div>
        )}

        {/* ══ MODE: PENCARIAN / ARSIP TIKET ══ */}
        {mode === 'lookup' && (
          <div className="max-w-3xl mx-auto space-y-5">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void runDeepSearch();
              }}
              className="flex gap-2"
            >
              <div className="relative flex-1">
                <Search size={17} className="absolute left-4 top-1/2 -translate-y-1/2 text-gray-400" />
                <input
                  type="text"
                  value={globalQuery}
                  onChange={(e) => {
                    setGlobalQuery(e.target.value);
                    if (!e.target.value.trim()) setDeepSearchResults(null);
                  }}
                  placeholder="Cari ID, PIN, nama tamu, HP, produk, atau SN..."
                  className="w-full h-12 pl-11 pr-4 rounded-2xl bg-white border border-black/10 text-sm font-medium focus:outline-none focus:border-black"
                />
              </div>
              <button
                type="submit"
                disabled={deepSearching || !globalQuery.trim()}
                className="h-12 px-5 rounded-2xl bg-[#111113] text-white text-xs font-bold shrink-0 disabled:opacity-40"
              >
                {deepSearching ? 'Mencari...' : 'Cari Arsip'}
              </button>
            </form>

            <p className="text-xs font-bold text-gray-500 px-1">
              {globalQuery.trim()
                ? `${displayLookupTickets.length} hasil untuk "${globalQuery.trim()}"`
                : `${displayLookupTickets.length} tiket terbaru`}
            </p>

            {displayLookupTickets.length === 0 ? (
              <div className="bg-white rounded-3xl border border-black/8 p-12 text-center space-y-2">
                <Package size={26} className="mx-auto text-gray-300" />
                <p className="text-sm text-gray-500">Tidak ada tiket yang cocok.</p>
              </div>
            ) : (
              <div className="space-y-3">
                {displayLookupTickets.map((t) => {
                  const isBlocked = BLOCKED_EXIT_STATUSES.has(t.status);
                  return (
                    <div
                      key={t.id}
                      className="bg-white rounded-2xl border border-black/8 p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
                    >
                      <div className="min-w-0 space-y-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-mono text-xs font-bold text-gray-500">{t.id}</span>
                          {t.trackingPin && (
                            <span className="px-2 py-0.5 rounded-full bg-gray-100 font-mono text-[11px] font-bold text-gray-700">
                              PIN {t.trackingPin}
                            </span>
                          )}
                          <span
                            className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold ${
                              isBlocked ? 'bg-amber-50 text-amber-800' : 'bg-emerald-50 text-emerald-700'
                            }`}
                          >
                            {t.status}
                          </span>
                          {t.exitVerifiedName && (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-black text-white text-[10px] font-bold">
                              <PackageCheck size={10} /> Disahkan {t.exitVerifiedName}
                            </span>
                          )}
                        </div>
                        <p className="text-[15px] font-bold text-[#111113] truncate">
                          {t.productName || '-'} · <span className="font-medium text-gray-600">{t.userName || t.guestName || 'Tamu'}</span>
                        </p>
                        <p className="text-xs text-gray-500 truncate">
                          {t.phone || '-'} · {t.kelengkapan || '-'}
                        </p>
                      </div>

                      <div className="flex items-center gap-2 shrink-0 flex-wrap">
                        {t.status !== 'Closed' && t.status !== 'Cancelled' && (
                          <button
                            type="button"
                            onClick={() => openExitVerification(t)}
                            className="h-9 px-3.5 rounded-xl bg-[#111113] text-white text-xs font-bold"
                          >
                            Serahkan / Cek
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() =>
                            window.open(
                              ['Closed', 'Shipped to Store', 'Shipped to Customer'].includes(t.status)
                                ? handoverOutUrl(t)
                                : handoverUrl(t),
                              '_blank'
                            )
                          }
                          className="h-9 px-3 rounded-xl border border-black/12 text-xs font-bold text-gray-700 hover:border-black inline-flex items-center gap-1"
                        >
                          <FileText size={13} /> Serah Terima
                        </button>
                        <button
                          type="button"
                          onClick={() => window.open(labelUrl(t), '_blank')}
                          className="h-9 px-3 rounded-xl border border-black/12 text-xs font-bold text-gray-700 hover:border-black inline-flex items-center gap-1"
                        >
                          <Printer size={13} /> Label
                        </button>
                        {onOpenTicketDetail && (
                          <button
                            type="button"
                            onClick={() => onOpenTicketDetail(t)}
                            className="h-9 px-3 rounded-xl bg-[#F4F4F6] text-xs font-bold text-[#111113]"
                          >
                            Detail
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>

      {/* MODAL QR SELF CHECK-IN ON-DEMAND (MINIMALIS FLAGSHIP STAND) */}
      {qrModalOpen && (
        <div
          onClick={() => setQrModalOpen(false)}
          className="fixed inset-0 z-[150] bg-black/80 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-[#111113] text-white rounded-3xl max-w-sm w-full px-8 py-10 text-center space-y-7 border border-white/12 shadow-2xl relative"
          >
            <button
              type="button"
              aria-label="Tutup QR"
              onClick={() => setQrModalOpen(false)}
              className="absolute top-4 right-4 w-9 h-9 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center text-white/80 hover:text-white transition"
            >
              <X size={16} />
            </button>

            <div className="pt-1 flex justify-center">
              <Image
                src={qrBrand === 'Breville' ? '/favicon-breville.png' : '/bose-logo.png'}
                alt={qrBrand}
                width={qrBrand === 'Breville' ? 120 : 136}
                height={26}
                className="object-contain brightness-0 invert"
              />
            </div>

            <div className="bg-white p-5 rounded-2xl inline-block mx-auto shadow-lg">
              <QRCodeSVG value={selfCheckInUrl} size={220} level="M" />
            </div>

            <div className="space-y-2.5">
              <div className="space-y-1">
                <h3 className="text-lg font-bold tracking-tight text-white">Self Check-In</h3>
                <p className="text-xs text-white/55">{storeDisplayName}</p>
              </div>
              <div className="inline-flex rounded-full bg-white/10 p-1">
                {(['Bose', 'Breville'] as const).map((b) => (
                  <button
                    key={b}
                    type="button"
                    onClick={() => setQrBrand(b)}
                    className={`px-3.5 py-1 rounded-full text-[11px] font-bold transition ${
                      qrBrand === b ? 'bg-white text-black' : 'text-white/65 hover:text-white'
                    }`}
                  >
                    {b}
                  </button>
                ))}
              </div>
            </div>

            <button
              type="button"
              onClick={() => {
                navigator.clipboard?.writeText(selfCheckInUrl);
                toast.success('Link disalin.');
              }}
              aria-label="Salin Link"
              title="Salin link check-in"
              className="mx-auto inline-flex items-center gap-1.5 text-[11px] font-medium text-white/45 hover:text-white transition"
            >
              <Copy size={12} /> Salin link
            </button>
          </div>
        </div>
      )}

      <BatchArrivalModal
        isOpen={batchArrivalOpen}
        onClose={() => setBatchArrivalOpen(false)}
        tickets={tickets}
        stores={stores}
        agent={agent}
      />

      {/* BOTTOM NAVBAR KHUSUS RESEPSIONIS DI TAMPILAN HP */}
      <nav
        aria-label="Navigasi Meja Resepsionis"
        className="md:hidden fixed bottom-0 inset-x-0 z-40 bg-white/95 backdrop-blur-md border-t border-black/10 px-2 pb-[calc(6px+env(safe-area-inset-bottom))] pt-1.5 grid grid-cols-5 gap-1"
      >
        <button
          type="button"
          onClick={() => {
            setSelectedExitTicket(null);
            setExitResult(null);
            setMode('home');
          }}
          className={`flex flex-col items-center justify-center py-1 rounded-xl text-[10px] font-bold transition ${
            mode === 'home' ? 'text-[#111113]' : 'text-gray-400 hover:text-gray-700'
          }`}
        >
          <Home size={18} strokeWidth={mode === 'home' ? 2.4 : 1.8} />
          <span className="mt-0.5">Beranda</span>
        </button>

        <button
          type="button"
          onClick={() => {
            resetIntakeForm();
            setMode('intake');
          }}
          className={`flex flex-col items-center justify-center py-1 rounded-xl text-[10px] font-bold transition ${
            mode === 'intake' ? 'text-[#111113]' : 'text-gray-400 hover:text-gray-700'
          }`}
        >
          <ClipboardCheck size={18} strokeWidth={mode === 'intake' ? 2.4 : 1.8} />
          <span className="mt-0.5">Terima</span>
        </button>

        <button
          type="button"
          onClick={() => {
            setDispatchQuery('');
            setExitResult(null);
            setSelectedExitTicket(null);
            setDeepSearchResults(null);
            setMode('dispatch');
          }}
          className={`relative flex flex-col items-center justify-center py-1 rounded-xl text-[10px] font-bold transition ${
            mode === 'dispatch' ? 'text-[#111113]' : 'text-gray-400 hover:text-gray-700'
          }`}
        >
          <ShieldCheck size={18} strokeWidth={mode === 'dispatch' ? 2.4 : 1.8} />
          {readyToExitList.length > 0 && (
            <span className="absolute top-0.5 right-3 min-w-[16px] h-4 px-1 rounded-full bg-emerald-600 text-white text-[9px] font-black flex items-center justify-center">
              {readyToExitList.length > 99 ? '99+' : readyToExitList.length}
            </span>
          )}
          <span className="mt-0.5">Keluar</span>
        </button>

        <button
          type="button"
          onClick={() => setQrModalOpen(true)}
          className={`flex flex-col items-center justify-center py-1 rounded-xl text-[10px] font-bold transition ${
            qrModalOpen ? 'text-[#111113]' : 'text-gray-400 hover:text-gray-700'
          }`}
        >
          <QrCode size={18} strokeWidth={qrModalOpen ? 2.4 : 1.8} />
          <span className="mt-0.5">QR Tamu</span>
        </button>

        <button
          type="button"
          onClick={onOpenScanner}
          className="flex flex-col items-center justify-center py-1 rounded-xl text-[10px] font-bold text-gray-500 hover:text-[#111113] transition"
        >
          <Smartphone size={18} strokeWidth={2} />
          <span className="mt-0.5">Scan</span>
        </button>
      </nav>
    </div>
  );
}
