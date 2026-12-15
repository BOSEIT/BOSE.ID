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
  QrCode, RefreshCw, ScanLine, Search, Truck, Upload, UserCheck, X,
} from 'lucide-react';
import toast from 'react-hot-toast';
import { auth, db, storage } from '@/lib/firebase';
import { normalizePhone } from '@/lib/phone';
import { buildHandoffSignal, isUnpricedTicket } from '@/lib/ticketHandoff';
import { buildWaitingTimeFields } from '@/lib/ticketTiming';
import { transitionTicketStatus } from '@/lib/ticketOps';
import { policyConfirmationFields } from '@/lib/ticketTransitionFields';
import { findActiveTicketsForCustomer } from '@/lib/ticketMerge';
import { billedTotal, isCancelledTicket } from '@/lib/serviceBilling';
import { handoverOutUrl, handoverUrl, labelUrl, markHandoverPrinted } from '@/lib/serviceHandover';
import { getSavedPrinter, type PrintKind } from '@/lib/qzPrint';
import { UNCLAIMED_DAYS, UNCLAIMED_POLICY_VERSION, unclaimedPolicyShort } from '@/lib/unclaimedPolicy';
import {
  DEFAULT_ACCESSORY_PRESETS,
  DEFAULT_CONDITION_CHIPS,
  DEFAULT_ISSUE_PRESETS_BOSE,
  DEFAULT_ISSUE_PRESETS_BREVILLE,
} from '@/lib/servicePresets';
import { triggerTicketWa } from '@/lib/ticketWaClient';
import { isDokuClientEnabled } from '@/lib/dokuConfig';
import ServiceProductAutocomplete from '@/components/ServiceProductAutocomplete';
import SmartPresetInput from './SmartPresetInput';
import BatchArrivalModal from './BatchArrivalModal';
import StoreDeliveries from './StoreDeliveries';
import { arrivedAtStoreMessage } from '@/lib/ticketActions';
import { getServiceAccess } from '@/lib/adminNav';
import ServiceAutoPrint, { type AutoPrintStatus } from './ServiceAutoPrint';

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

export interface ReceptionTicket {
  id: string;
  shippedToStoreAt?: unknown;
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
  paymentConfirmedAmount?: number;
  paymentStatus?: string;
  paymentMethod?: string;
  paymentPreference?: string;
  cancelFeePaid?: boolean;
  dokuPayment?: {
    invoiceNumber?: string;
    status?: string;
    url?: string;
    channelLabel?: string;
  };
  costDetails?: unknown[];
  costDiscount?: number;
  exitVerifiedAt?: unknown;
  exitVerifiedName?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
  [key: string]: unknown;
}

const deskActionLabel = (status: string) =>
  ['Ready to Pickup', 'Arrived at Store'].includes(status)
    ? 'Serahkan ke Customer'
    : status === 'Shipped to Store'
    ? 'Cek Kiriman'
    : 'Serahkan / Cek';

const computeExitBilling = (t: ReceptionTicket | null) => {
  if (!t) {
    return { isCancelled: false, totalBill: 0, alreadyPaid: 0, outstanding: 0, isPaid: false, isPartial: false };
  }
  const isCancelled = isCancelledTicket(t);
  const totalBill = Math.max(0, billedTotal(t));
  const dokuObj = t.dokuPayment as { status?: string } | undefined;
  const dokuPaidFlag = dokuObj?.status === 'PAID';
  const paidFlag = !!t.paymentConfirmed || t.paymentStatus === 'PAID' || !!t.cancelFeePaid || dokuPaidFlag;
  const recordedPaid = Math.max(0, Number(t.paymentConfirmedAmount) || 0);
  const alreadyPaid =
    isCancelled && t.cancelFeePaid
      ? totalBill
      : paidFlag || t.paymentStatus === 'PARTIAL'
      ? recordedPaid > 0
        ? recordedPaid
        : paidFlag && totalBill > 0
        ? totalBill
        : 0
      : 0;
  const outstanding = Math.max(0, totalBill - alreadyPaid);
  const isPaid = totalBill > 0 && outstanding === 0 && paidFlag;
  const isPartial = totalBill > 0 && alreadyPaid > 0 && outstanding > 0;
  return { isCancelled, totalBill, alreadyPaid, outstanding, isPaid, isPartial };
};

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
  const canBranchTransit = getServiceAccess(agent).canAccessBranchTransit;
  const [deliveryTab, setDeliveryTab] = useState<'incoming' | 'ready'>('incoming');
  const deliveriesRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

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
  const [selectedExitTicket, setSelectedExitTicket] = useState<ReceptionTicket | null>(null);
  const [exitResult, setExitResult] = useState<{
    ticket: ReceptionTicket;
    nextStatus: string;
    paymentNote: string;
  } | null>(null);
  const [sendingFollowUpId, setSendingFollowUpId] = useState<string | null>(null);
  const [physicalChecked, setPhysicalChecked] = useState(false);
  const [exitMethod, setExitMethod] = useState<'CUSTOMER' | 'SHIP_CUSTOMER' | 'ARRIVED_STORE'>('CUSTOMER');
  const [handoverPaymentNote, setHandoverPaymentNote] = useState<'NONE' | 'CASH' | 'TRANSFER'>('NONE');
  const [paymentProofUrl, setPaymentProofUrl] = useState('');
  const [uploadingPaymentProof, setUploadingPaymentProof] = useState(false);
  const [dokuQrUrl, setDokuQrUrl] = useState('');
  const [dokuInvoiceNumber, setDokuInvoiceNumber] = useState('');
  const [creatingDoku, setCreatingDoku] = useState(false);
  const [checkingDoku, setCheckingDoku] = useState(false);
  const [courierInput, setCourierInput] = useState('');
  const [resiInput, setResiInput] = useState('');
  const [submittingExit, setSubmittingExit] = useState(false);
  const [editingSelfCheckInTicket, setEditingSelfCheckInTicket] = useState<ReceptionTicket | null>(null);
  const [cancellingCheckInId, setCancellingCheckInId] = useState<string | null>(null);
  const [incomingTicket, setIncomingTicket] = useState<ReceptionTicket | null>(null);
  const [incomingKelengkapan, setIncomingKelengkapan] = useState('Unit Only');
  const [incomingPhysicalNotes, setIncomingPhysicalNotes] = useState('');
  const [incomingSn, setIncomingSn] = useState('');
  const [incomingSubmitting, setIncomingSubmitting] = useState(false);
  const [autoPrint, setAutoPrint] = useState<Partial<Record<PrintKind, AutoPrintStatus>>>({});
  const [confirmingHandover, setConfirmingHandover] = useState(false);

  const handleAutoPrintStatus = useCallback((kind: PrintKind, status: AutoPrintStatus) => {
    setAutoPrint((prev) => ({ ...prev, [kind]: status }));
  }, []);

  const proofInputRef = useRef<HTMLInputElement>(null);
  const paymentProofInputRef = useRef<HTMLInputElement>(null);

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
  // Meja di Service Center (PIK) hanya menyerahkan langsung ke customer; terima kiriman = tugas meja toko.
  const atServiceCenter = !currentStoreObj || Boolean(currentStoreObj.isServiceCenter);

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
    const toastId = toast.loading(
      editingSelfCheckInTicket
        ? `Menyimpan & menerima ${allUnits.length} unit...`
        : `Mendaftarkan ${allUnits.length} tiket...`
    );
    try {
      const needReserveCount = editingSelfCheckInTicket
        ? Math.max(0, allUnits.length - 1)
        : allUnits.length;

      let reservedIds: string[] = [];
      if (needReserveCount > 0) {
        const reserveRes = await fetch('/api/service/reserve-ticket-id', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${await auth.currentUser?.getIdToken()}`,
          },
          body: JSON.stringify({ brand, count: needReserveCount }),
        });
        const reserveJson = await reserveRes.json();
        if (!reserveRes.ok || !Array.isArray(reserveJson.ids) || reserveJson.ids.length < needReserveCount) {
          throw new Error(reserveJson.error || 'Gagal membuat nomor tiket');
        }
        reservedIds = reserveJson.ids;
      }

      const ticketIds: string[] = editingSelfCheckInTicket
        ? [editingSelfCheckInTicket.id, ...reservedIds]
        : reservedIds;
      const pin = editingSelfCheckInTicket?.trackingPin
        ? String(editingSelfCheckInTicket.trackingPin)
        : String(Math.floor(100000 + Math.random() * 900000));
      const batchId = editingSelfCheckInTicket?.batchId
        ? String(editingSelfCheckInTicket.batchId)
        : `BATCH-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
      const selectedStoreId = originStoreId || agent?.storeId || 'Pusat';
      const storeObj = stores.find((s) => s.id === selectedStoreId);
      const isSC = Boolean(storeObj?.isServiceCenter) || selectedStoreId === 'Pusat';
      const initialStatus = isSC ? 'In Queue' : 'In Transit to Center';
      const cleanName = customerName.trim().toUpperCase();
      const cleanPhone = phone ? normalizePhone(phone) : '';
      const cleanEmail = customerEmail.trim().toLowerCase() || (editingSelfCheckInTicket ? 'selfcheckin@store.local' : 'walkin@store.local');
      const existingUid = typeof editingSelfCheckInTicket?.userId === 'string' && editingSelfCheckInTicket.userId
        ? editingSelfCheckInTicket.userId
        : null;
      const finalUserId = existingUid || matchedMemberId || `GUEST-${Date.now()}`;
      const concierge = brand === 'Breville' ? 'Breville Care' : 'Bose Concierge';

      const batch = writeBatch(db);
      const createdTickets: Array<{ id: string; productName: string }> = [];

      allUnits.forEach((u, idx) => {
        const ticketId = ticketIds[idx];
        const isExistingSelfCheckIn = Boolean(editingSelfCheckInTicket && idx === 0);
        const prodUpper = u.productName.toUpperCase();
        const combinedKelengkapan = [
          u.kelengkapanText.toUpperCase() || 'UNIT ONLY',
          u.physicalNotes ? `KONDISI: ${u.physicalNotes.toUpperCase()}` : '',
        ]
          .filter(Boolean)
          .join(' · ');

        const ticketPayload = {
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
          ...(editingSelfCheckInTicket ? { checkedInVia: 'self_checkin', selfCheckInPendingIntake: false, selfCheckInCompletedAt: serverTimestamp() } : {}),
          location: selectedStoreId,
          createdByEmail: actorEmail,
          createdByName: actorName,
          createdByStoreId: selectedStoreId,
          originStoreId: selectedStoreId,
          checkInBy: actorEmail,
          checkInName: actorName,
          checkInAt: serverTimestamp(),
          ...(isExistingSelfCheckIn ? { walkInCheckInAt: serverTimestamp() } : {}),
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
                firstQueuedAt: serverTimestamp(),
                techQueuedAt: serverTimestamp(),
                deviceArrivedAt: serverTimestamp(),
                deviceReceivedBy: actorName,
                ...buildHandoffSignal({
                  target: 'TECH',
                  byRole: 'ADMIN',
                  byName: actorName,
                  note: isExistingSelfCheckIn ? 'Self Check-In dilengkapi & diterima Resepsionis' : 'Diterima Resepsionis masuk antrean',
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
          unreadCustomer: isExistingSelfCheckIn,
          lastMessage: `Unit ${prodUpper} diterima Resepsionis (${initialStatus})`,
          updatedAt: serverTimestamp(),
        };

        if (isExistingSelfCheckIn) {
          batch.update(doc(db, 'tickets', ticketId), ticketPayload);
        } else {
          batch.set(doc(db, 'tickets', ticketId), {
            ...ticketPayload,
            createdAt: serverTimestamp(),
          });
        }

        batch.set(doc(collection(db, `tickets/${ticketId}/messages`)), {
          text: `✨ Halo ${cleanName}!\nUnit ${prodUpper} telah diterima di ${storeObj?.name || selectedStoreId} oleh ${actorName}.\n\nID Tiket: ${ticketId}\nPIN Lacak: ${pin}\nKelengkapan: ${combinedKelengkapan}\n\nKetentuan: ${unclaimedPolicyShort()}`,
          senderId: 'system',
          senderName: concierge,
          isSystem: true,
          createdAt: serverTimestamp(),
        });

        batch.set(doc(collection(db, `tickets/${ticketId}/logs`)), {
          text: `${isExistingSelfCheckIn ? 'Self Check-In dilengkapi & diterima' : 'Check-In Resepsionis'} oleh ${actorName} (${storeObj?.name || selectedStoreId}) → ${initialStatus}. Kelengkapan: ${combinedKelengkapan}.`,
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

      if (ticketIds.length > 0) {
        auth.currentUser
          ?.getIdToken()
          .then((token) => {
            if (!token) return;
            fetch('/api/service/auto-merge', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
              body: JSON.stringify({ ticketIds }),
            })
              .then((r) => (r.ok ? r.json() : null))
              .then((res) => {
                if (res?.mergedCount > 0) {
                  toast.success(`${res.mergedCount} tiket konsultasi lama otomatis digabung ke tiket ini!`);
                }
              })
              .catch(() => {});
          })
          .catch(() => {});
      }

      setEditingSelfCheckInTicket(null);
      setQueuedUnits([]);
      setAutoPrint({});
      setCreatedResult({
        tickets: createdTickets,
        pin,
        batchId,
        customerName: cleanName,
        storeName: storeObj?.name || selectedStoreId,
      });
      toast.success(
        editingSelfCheckInTicket
          ? `${createdTickets.length} unit check-in diterima → ${initialStatus}!`
          : `${createdTickets.length} tiket berhasil dibuat!`,
        { id: toastId }
      );
    } catch (err: unknown) {
      console.error(err);
      toast.error(err instanceof Error ? err.message : 'Gagal membuat tiket.', { id: toastId });
    } finally {
      setSubmittingIntake(false);
    }
  };

  const resetIntakeForm = () => {
    setCreatedResult(null);
    setAutoPrint({});
    setEditingSelfCheckInTicket(null);
    setIntakeStep(1);
    setPhone('');
    setCustomerName('');
    setCustomerEmail('');
    setQueuedUnits([]);
    resetUnitFieldsOnly();
    setMatchedMemberId(null);
  };

  const createdHandoverPrinted = Boolean(
    createdResult?.tickets?.[0]?.id &&
      tickets.find((t) => t.id === createdResult.tickets[0].id)?.handoverPrintedAt
  );

  const confirmCreatedHandover = async () => {
    if (!createdResult) return;
    setConfirmingHandover(true);
    try {
      await markHandoverPrinted(
        createdResult.tickets.map((t) => t.id),
        actorName
      );
      toast.success('Surat serah terima ditandai tercetak.');
    } catch {
      toast.error('Gagal menyimpan status cetak surat.');
    } finally {
      setConfirmingHandover(false);
    }
  };

  const openSelfCheckInIntake = (t: ReceptionTicket) => {
    resetIntakeForm();
    const ticketBrand: 'Bose' | 'Breville' = t.brand === 'Breville' ? 'Breville' : 'Bose';
    const rawEmail = String(t.userEmail || '');
    const rawSn = String(t.serialNumber || '');
    setEditingSelfCheckInTicket(t);
    setBrand(ticketBrand);
    setOriginStoreId(t.counterStoreId || agent?.storeId || originStoreId || '');
    setPhone(String(t.phone || ''));
    setCustomerName(String(t.userName || t.guestName || ''));
    setCustomerEmail(rawEmail && !rawEmail.endsWith('.local') ? rawEmail : '');
    setMatchedMemberId(typeof t.userId === 'string' ? t.userId : null);
    setProductName(String(t.productName || ''));
    setProductCategory(ticketBrand === 'Breville' ? 'Breville' : ((t.productCategory as ProductCategory) || ''));
    setSerialNumber(rawSn && rawSn !== '-' && rawSn !== 'NO-SN' ? rawSn : '');
    setUnitOrigin(t.unitOrigin === 'LN' ? 'LN' : 'DN');
    setIssueText(String(t.issueSummary || ''));
    setKelengkapanText(String(t.kelengkapan || 'Unit Only'));
    setPhysicalNotes(String(t.physicalNotes || ''));
    setPolicyAck(true);
    setIntakeStep(2);
    setMode('intake');
  };

  const isIncomingReceiveTicket = (t: ReceptionTicket) =>
    ['Consultation', 'Awaiting Device', 'In Transit to Center'].includes(t.status) &&
    !(t.status === 'Awaiting Device' && t.origin === 'self_checkin');

  const openIncomingReceive = (t: ReceptionTicket) => {
    setIncomingTicket(t);
    setIncomingKelengkapan(String(t.kelengkapan || '').trim() || 'Unit Only');
    setIncomingPhysicalNotes(String(t.physicalNotes || '').trim());
    const sn = String(t.serialNumber || '').trim();
    setIncomingSn(sn && sn !== '-' && sn !== 'NO-SN' ? sn : '');
  };

  const confirmIncomingReceive = async () => {
    if (!incomingTicket) return;
    setIncomingSubmitting(true);
    try {
      const targetStoreId = originStoreId || agent?.storeId || 'Pusat';
      const storeObj = stores.find((s) => s.id === targetStoreId);
      const isSC = Boolean(storeObj?.isServiceCenter) || targetStoreId === 'Pusat';
      const nextAction = isSC ? 'In Queue' : 'In Transit to Center';
      const combinedKelengkapan = [
        incomingKelengkapan.trim().toUpperCase() || 'UNIT ONLY',
        incomingPhysicalNotes.trim() ? `KONDISI: ${incomingPhysicalNotes.trim().toUpperCase()}` : '',
      ]
        .filter(Boolean)
        .join(' · ');
      const ensuredBatchId = incomingTicket.batchId || `BATCH-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
      const prodName = String(incomingTicket.productName || incomingTicket.id);
      const custName = String(incomingTicket.userName || incomingTicket.guestName || 'Pelanggan');
      const autoMsg = isSC
        ? `📦 Halo ${custName}! Perangkat Anda (${prodName}) telah tiba di ${storeObj?.name || targetStoreId} dan masuk antrean pengecekan teknisi (In Queue).`
        : `📦 Halo ${custName}! Perangkat Anda (${prodName}) telah dititipkan di ${storeObj?.name || targetStoreId} dan dijadwalkan dikirim ke Service Center Pusat.`;

      const ok = await transitionTicketStatus({
        ticket: incomingTicket,
        action: nextAction,
        agent,
        autoMessage: autoMsg,
        extraFields: {
          kelengkapan: combinedKelengkapan,
          physicalNotes: incomingPhysicalNotes.trim().toUpperCase(),
          ...(incomingSn.trim() ? { serialNumber: incomingSn.trim().toUpperCase() } : {}),
          // Kiriman cabang: lokasi tetap toko asal supaya Ticket Manager tahu unit harus dikirim balik ke mana.
          ...(isSC && incomingTicket.status === 'In Transit to Center' ? {} : { location: targetStoreId }),
          batchId: ensuredBatchId,
          unreadAdmin: false,
          ...(isSC ? { arrivedAtCenterAt: serverTimestamp() } : {}),
          ...(!incomingTicket.unclaimedPolicyAccepted ? policyConfirmationFields(agent) : {}),
        },
        stores,
      });

      if (ok) {
        const doneTicket = incomingTicket;
        setIncomingTicket(null);
        setSelectedExitTicket(null);
        setAutoPrint({});
        setCreatedResult({
          tickets: [{ id: doneTicket.id, productName: prodName }],
          pin: String(doneTicket.trackingPin || '-'),
          batchId: ensuredBatchId,
          customerName: custName,
          storeName: storeObj?.name || targetStoreId,
        });
        setMode('intake');
      }
    } finally {
      setIncomingSubmitting(false);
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
        .sort((a, b) => toMs(a.createdAt || a.selfCheckInAt) - toMs(b.createdAt || b.selfCheckInAt)),
    [tickets]
  );

  const inTransitCount = useMemo(
    () => tickets.filter((t) => t.status === 'In Transit to Center' && !t.mergedIntoTicketId).length,
    [tickets]
  );

  // Toko: kiriman dari Service Center untuk toko ini. Service Center: unit yang menunggu diambil customer.
  const storeDeliveries = useMemo(() => {
    const oldestFirst = tickets
      .filter((t) => !t.mergedIntoTicketId)
      .sort((a, b) => toMs(a.shippedToStoreAt || a.updatedAt) - toMs(b.shippedToStoreAt || b.updatedAt));
    if (atServiceCenter) {
      return { incoming: [], ready: oldestFirst.filter((t) => t.status === 'Ready to Pickup') };
    }
    const mine = oldestFirst.filter((t) => (t.destinationStoreId || t.location) === currentStoreObj?.id);
    return {
      incoming: mine.filter((t) => t.status === 'Shipped to Store'),
      ready: mine.filter((t) => t.status === 'Arrived at Store'),
    };
  }, [tickets, atServiceCenter, currentStoreObj?.id]);

  const showDeliveries = () => {
    setDeliveryTab(storeDeliveries.incoming.length === 0 && storeDeliveries.ready.length > 0 ? 'ready' : 'incoming');
    deliveriesRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  // Selalu sinkron dengan snapshot Firestore terbaru agar status DOKU/Lunas real-time
  // langsung mengunci layar kasir tanpa risiko double-charge.
  const activeExitTicket = useMemo(
    () =>
      selectedExitTicket
        ? tickets.find((t) => t.id === selectedExitTicket.id) || selectedExitTicket
        : null,
    [selectedExitTicket, tickets]
  );

  const openExitVerification = useCallback(
    (ticket: ReceptionTicket) => {
      setExitResult(null);
      setSelectedExitTicket(ticket);
      setPhysicalChecked(false);
      setPaymentProofUrl('');
      const pendingDoku =
        ticket.dokuPayment?.status === 'PENDING' && ticket.dokuPayment?.url
          ? String(ticket.dokuPayment.url)
          : '';
      setDokuQrUrl(pendingDoku);
      setDokuInvoiceNumber(
        pendingDoku && ticket.dokuPayment?.invoiceNumber ? String(ticket.dokuPayment.invoiceNumber) : ''
      );
      setExitMethod(ticket.status === 'Shipped to Store' ? 'ARRIVED_STORE' : 'CUSTOMER');
      setHandoverPaymentNote('NONE');
      setCourierInput('');
      setResiInput('');
      setMode('dispatch');
    },
    []
  );

  const handleUploadPaymentProof = async (file: File) => {
    if (!activeExitTicket) return;
    setUploadingPaymentProof(true);
    try {
      const ref = storageRef(storage, `payment_proofs/${activeExitTicket.id}_${Date.now()}_${file.name}`);
      await uploadBytes(ref, file);
      const url = await getDownloadURL(ref);
      setPaymentProofUrl(url);
      toast.success('Foto bukti bayar tersimpan.');
    } catch {
      toast.error('Gagal mengupload bukti bayar.');
    } finally {
      setUploadingPaymentProof(false);
    }
  };

  const handleCreateDokuQr = async () => {
    if (!activeExitTicket) return;
    const liveBilling = computeExitBilling(activeExitTicket);
    if (liveBilling.isPaid || liveBilling.outstanding === 0) {
      toast.success('Tiket ini sudah lunas!');
      return;
    }
    setCreatingDoku(true);
    try {
      const token = await auth.currentUser?.getIdToken();
      const res = await fetch('/api/service/doku/checkout', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({ ticketId: activeExitTicket.id, mode: 'store_pos' }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.status === 409 && data.alreadyPaid) {
        toast.success('Pembayaran di DOKU sudah lunas!');
        setDokuQrUrl('');
        return;
      }
      if (!res.ok) throw new Error(data.error || 'Gagal membuat link QR DOKU.');
      const payUrl = String(data.paymentUrl || data.url || '');
      if (payUrl) {
        setDokuQrUrl(payUrl);
        setDokuInvoiceNumber(String(data.invoiceNumber || activeExitTicket.dokuPayment?.invoiceNumber || ''));
        toast.success(data.reused ? 'QR pembayaran DOKU siap.' : 'QR pembayaran DOKU dibuat!');
      } else {
        throw new Error('Link pembayaran DOKU kosong.');
      }
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : 'Gagal membuat pembayaran DOKU.');
    } finally {
      setCreatingDoku(false);
    }
  };

  const handleCheckDokuStatus = useCallback(
    async (silent = false) => {
      if (!activeExitTicket || !isDokuClientEnabled()) return;
      const inv = dokuInvoiceNumber || String(activeExitTicket.dokuPayment?.invoiceNumber || '');
      if (!silent) setCheckingDoku(true);
      try {
        const token = await auth.currentUser?.getIdToken();
        const res = await fetch('/api/service/doku/status', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
          },
          body: JSON.stringify({ ticketId: activeExitTicket.id, invoiceNumber: inv || undefined }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          if (!silent) throw new Error(data.error || 'Gagal cek status DOKU.');
          return;
        }
        if (data.paid) {
          setDokuQrUrl('');
          toast.success(`Pembayaran DOKU lunas (${data.paymentMethod || 'DOKU'})!`);
        } else if (data.status === 'EXPIRED' || data.status === 'FAILED') {
          setDokuQrUrl('');
          if (!silent) toast.error('QR/link DOKU kedaluwarsa, buat ulang QR baru.');
        } else if (!silent) {
          toast('Pembayaran DOKU belum selesai.', { icon: '⏳' });
        }
      } catch (err: unknown) {
        if (!silent) toast.error(err instanceof Error ? err.message : 'Gagal cek status DOKU.');
      } finally {
        if (!silent) setCheckingDoku(false);
      }
    },
    [activeExitTicket, dokuInvoiceNumber]
  );

  // Auto-poll status DOKU tiap 5 detik saat QR sedang ditampilkan di kasir agar status
  // langsung terkunci "Sudah Lunas" begitu customer selesai scan.
  useEffect(() => {
    if (!isDokuClientEnabled() || !activeExitTicket || !dokuQrUrl) return;
    const liveBilling = computeExitBilling(activeExitTicket);
    if (liveBilling.isPaid || liveBilling.outstanding === 0) return;
    const timer = setInterval(() => {
      void handleCheckDokuStatus(true);
    }, 5000);
    return () => clearInterval(timer);
  }, [activeExitTicket, dokuQrUrl, handleCheckDokuStatus]);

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
    const targetTicket = activeExitTicket;
    if (!targetTicket) return;
    if (BLOCKED_EXIT_STATUSES.has(targetTicket.status)) {
      toast.error(`Ditahan! Status tiket masih "${targetTicket.status}".`);
      return;
    }
    if (!physicalChecked) {
      toast.error('Centang verifikasi kelengkapan & kondisi fisik terlebih dahulu.');
      return;
    }

    setSubmittingExit(true);
    const toastId = toast.loading('Menyimpan verifikasi barang keluar...');
    try {
      const liveBilling = computeExitBilling(targetTicket);
      const pendingDokuInv = String(
        dokuInvoiceNumber || targetTicket.dokuPayment?.invoiceNumber || ''
      ).trim();

      // Race-condition guard: jika kasir memilih Cash/Transfer padahal ada sesi DOKU PENDING,
      // cek dulu ke server DOKU agar pembayaran DOKU + Cash tidak tercatat dobel.
      const wantsManualSettlement =
        exitMethod === 'CUSTOMER' &&
        (handoverPaymentNote === 'CASH' || handoverPaymentNote === 'TRANSFER') &&
        !liveBilling.isPaid &&
        liveBilling.outstanding > 0;

      if (
        wantsManualSettlement &&
        isDokuClientEnabled() &&
        pendingDokuInv &&
        targetTicket.dokuPayment?.status === 'PENDING'
      ) {
        try {
          const token = await auth.currentUser?.getIdToken();
          const stRes = await fetch('/api/service/doku/status', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              ...(token ? { Authorization: `Bearer ${token}` } : {}),
            },
            body: JSON.stringify({ ticketId: targetTicket.id, invoiceNumber: pendingDokuInv }),
          });
          const stData = await stRes.json().catch(() => ({}));
          if (stRes.ok && stData.paid) {
            setHandoverPaymentNote('NONE');
            setDokuQrUrl('');
            toast.success(
              `Pembayaran DOKU (${stData.paymentMethod || 'DOKU'}) sudah masuk! Tidak perlu bayar tunai/transfer lagi.`,
              { id: toastId }
            );
            setSubmittingExit(false);
            return;
          }
        } catch {
          // Abaikan error jaringan cek status sesaat, lanjutkan transaksi kasir
        }
      }

      const closeStatus = liveBilling.isCancelled ? 'Cancelled' : 'Closed';
      const nextStatus =
        exitMethod === 'CUSTOMER'
          ? closeStatus
          : exitMethod === 'ARRIVED_STORE'
          ? 'Arrived at Store'
          : 'Shipped to Customer';

      const patch: Record<string, unknown> = {
        status: nextStatus,
        exitVerifiedAt: serverTimestamp(),
        exitVerifiedBy: actorEmail,
        exitVerifiedName: actorName,
        exitDestination: exitMethod,
        updatedAt: serverTimestamp(),
        ...buildWaitingTimeFields(targetTicket, nextStatus),
        unreadAdmin: false,
      };

      const recordManualPayment =
        (nextStatus === 'Closed' || nextStatus === 'Cancelled') &&
        wantsManualSettlement;

      if (nextStatus === 'Closed' || nextStatus === 'Cancelled') {
        patch.closedAt = serverTimestamp();
        patch.closedByEmail = actorEmail;
        patch.closedByName = actorName;
        if (recordManualPayment) {
          patch.paymentConfirmed = true;
          patch.paymentStatus = 'PAID';
          patch.paymentConfirmedAmount = liveBilling.totalBill;
          patch.paymentMethod = handoverPaymentNote;
          patch.paymentConfirmedBy = actorName;
          patch.paymentConfirmedAt = serverTimestamp();
          if (liveBilling.isCancelled && liveBilling.totalBill > 0) {
            patch.cancelFeePaid = true;
          }
          if (paymentProofUrl) patch.paymentProofUrl = paymentProofUrl;
        }
      }
      if (nextStatus === 'Arrived at Store') {
        const arrivedStoreId = String(originStoreId || targetTicket.destinationStoreId || targetTicket.location || '');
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

      await updateDoc(doc(db, 'tickets', targetTicket.id), patch);
      const payText = recordManualPayment
        ? ` (Pelunasan ${handoverPaymentNote} Rp ${liveBilling.outstanding.toLocaleString('id-ID')} dicatat)`
        : '';
      await addDoc(collection(db, `tickets/${targetTicket.id}/logs`), {
        text: `Verifikasi Keluar Barang oleh ${actorName} → ${nextStatus}${resiInput ? ` (Resi: ${resiInput.trim()})` : ''}${payText}.`,
        createdAt: serverTimestamp(),
      });

      const customerNote =
        nextStatus === 'Arrived at Store'
          ? arrivedAtStoreMessage(targetTicket)
          : nextStatus === 'Closed'
          ? '✅ Perangkat telah diserahkan kembali kepada pelanggan. Terima kasih!'
          : nextStatus === 'Cancelled'
          ? '✅ Perangkat telah diserahkan kembali kepada pelanggan. Pembatalan servis selesai.'
          : '';
      if (customerNote) {
        // Status sudah tersimpan; kegagalan pesan chat tidak boleh dianggap gagal verifikasi.
        await addDoc(collection(db, `tickets/${targetTicket.id}/messages`), {
          text: customerNote,
          senderId: 'system',
          senderName: 'System Update',
          isSystem: true,
          createdAt: serverTimestamp(),
        })
          .then(() => updateDoc(doc(db, 'tickets', targetTicket.id), { unreadCustomer: true, lastMessage: customerNote }))
          .catch(() => {});
      }

      if (nextStatus === 'Arrived at Store') {
        const arrivedStoreName =
          stores.find((s) => s.id === patch.location)?.name ||
          String(targetTicket.destinationStoreName || targetTicket.location || 'Toko Cabang');
        const custEmail = String(targetTicket.userEmail || '').trim();
        if (custEmail.includes('@') && !custEmail.endsWith('.local')) {
          const token = await auth.currentUser?.getIdToken().catch(() => '');
          fetch('/api/send-service-email', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              ...(token ? { Authorization: `Bearer ${token}` } : {}),
            },
            body: JSON.stringify({
              ticketId: targetTicket.id,
              email: custEmail,
              action: 'ARRIVED_AT_STORE',
              customerName: targetTicket.userName || targetTicket.guestName,
              productName: targetTicket.productName,
              brand: targetTicket.brand,
              storeName: arrivedStoreName,
              pin: targetTicket.trackingPin,
            }),
          }).catch(() => {});
        }
        if (targetTicket.phone) {
          triggerTicketWa({
            event: 'TICKET_FINISHED',
            ticketId: targetTicket.id,
            targetStatus: 'Arrived at Store',
          }).catch(() => {});
        }
      }

      toast.success(`Status unit diperbarui (${nextStatus})!`, { id: toastId });
      setExitResult({
        ticket: {
          ...targetTicket,
          status: nextStatus,
          exitVerifiedName: actorName,
          ...(recordManualPayment
            ? {
                paymentConfirmed: true,
                paymentStatus: 'PAID',
                paymentConfirmedAmount: liveBilling.totalBill,
                paymentMethod: handoverPaymentNote,
                ...(liveBilling.isCancelled && liveBilling.totalBill > 0 ? { cancelFeePaid: true } : {}),
              }
            : {}),
          ...(courierInput ? { shippingCourier: courierInput.trim() } : {}),
          ...(resiInput ? { shippingResi: resiInput.trim() } : {}),
        },
        nextStatus,
        paymentNote: recordManualPayment ? handoverPaymentNote : liveBilling.isPaid ? 'PAID_BEFORE' : 'NONE',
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

  const activeCustomerTickets = useMemo(() => {
    if (editingSelfCheckInTicket) return [];
    const cleanPhone = phone ? normalizePhone(phone) : '';
    const cleanEmail = customerEmail.trim().toLowerCase();
    return findActiveTicketsForCustomer(tickets, cleanPhone, cleanEmail);
  }, [tickets, phone, customerEmail, editingSelfCheckInTicket]);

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
              setSelectedExitTicket(null);
              setExitResult(null);
              setMode('home');
            }}
            className="h-8 px-2.5 -ml-1.5 rounded-xl hover:bg-black/5 text-xs sm:text-sm font-bold text-[#111113] inline-flex items-center gap-1.5 transition"
          >
            <ArrowLeft size={16} />
            <span>Beranda Meja</span>
          </button>

          <button
            type="button"
            onClick={onOpenScanner}
            className="hidden md:inline-flex h-8 px-3 rounded-xl bg-[#111113] hover:bg-black text-white text-xs font-bold items-center gap-1.5 transition active:scale-95"
            title="Scan QR / barcode stiker tiket & invoice"
          >
            <ScanLine size={14} />
            <span>Scan</span>
          </button>
        </div>
      )}

      {/* AREA KONTEN LEGA */}
      <div className="flex-1 md:overflow-y-auto px-4 sm:px-6 pt-4 pb-24 sm:py-10 custom-scrollbar">
        {/* ══ BERANDA CONCIERGE (LEGA, PERSONAL, 1 TUGAS JELAS) ══ */}
        {mode === 'home' && (
          <div className="max-w-3xl mx-auto space-y-4 sm:space-y-7">
            {/* Sapaan Personal */}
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

            {/* Kolom Pencarian + Tombol Scan QR / Barcode Sejajar */}
            <div className="flex items-center gap-2">
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (globalQuery.trim()) void runDeepSearch();
                }}
                className="relative flex-1 min-w-0"
              >
                <Search size={18} className="absolute left-4 top-1/2 -translate-y-1/2 text-gray-400 pointer-events-none" />
                <input
                  ref={searchInputRef}
                  type="text"
                  value={globalQuery}
                  onChange={(e) => {
                    setGlobalQuery(e.target.value);
                    if (!e.target.value.trim()) setDeepSearchResults(null);
                  }}
                  placeholder="Cari tiket (ID, PIN, nama, HP, barang)..."
                  className="w-full h-12 sm:h-13 pl-11 pr-24 rounded-2xl bg-white border border-black/8 shadow-2xs text-sm sm:text-[15px] font-medium text-[#111113] placeholder:text-gray-400 focus:outline-none focus:border-black transition"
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
                      {deepSearching ? '...' : 'Arsip'}
                    </button>
                  </div>
                )}
              </form>

              <button
                type="button"
                onClick={onOpenScanner}
                title="Scan QR / Barcode tiket & invoice"
                aria-label="Scan QR atau Barcode"
                className="h-12 sm:h-13 px-3.5 sm:px-4 rounded-2xl bg-[#111113] hover:bg-black text-white text-xs sm:text-sm font-bold inline-flex items-center justify-center gap-2 shrink-0 shadow-2xs transition active:scale-95"
              >
                <ScanLine size={18} />
                <span className="hidden sm:inline">Scan</span>
              </button>
            </div>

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
                          {t.status === 'Awaiting Device' && t.origin === 'self_checkin' ? (
                            <button
                              type="button"
                              onClick={() => openSelfCheckInIntake(t)}
                              className="h-9 px-3.5 rounded-xl bg-[#111113] text-white text-xs font-bold"
                            >
                              Lengkapi &amp; Terima
                            </button>
                          ) : isIncomingReceiveTicket(t) ? (
                            <button
                              type="button"
                              onClick={() => openIncomingReceive(t)}
                              className="h-9 px-3.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold"
                            >
                              Terima Unit → In Queue
                            </button>
                          ) : (
                            t.status !== 'Closed' &&
                            t.status !== 'Cancelled' && (
                              <button
                                type="button"
                                onClick={() => openExitVerification(t)}
                                className="h-9 px-3.5 rounded-xl bg-[#111113] text-white text-xs font-bold"
                              >
                                {deskActionLabel(t.status)}
                              </button>
                            )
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
                {/* 3 KARTU AKSI DESKTOP */}
                <div className={`hidden md:grid gap-4 ${atServiceCenter ? 'md:grid-cols-2' : 'md:grid-cols-3'}`}>
                  <button
                    type="button"
                    onClick={() => {
                      resetIntakeForm();
                      setMode('intake');
                    }}
                    className="group text-left bg-[#111113] hover:bg-black text-white rounded-3xl p-6 transition shadow-xs flex flex-col justify-between min-h-[136px]"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="w-10 h-10 rounded-2xl bg-white/12 flex items-center justify-center">
                        <ClipboardCheck size={20} />
                      </div>
                      <ArrowRight size={18} className="text-white/50 group-hover:translate-x-0.5 group-hover:text-white transition" />
                    </div>
                    <div className="mt-4">
                      <h2 className="text-base font-bold tracking-tight">Terima Unit Tamu</h2>
                      <p className="text-xs text-white/70 mt-1">
                        Daftarkan unit baru di meja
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
                        Di-scan HP tamu di meja
                      </p>
                    </div>
                  </button>

                  {!atServiceCenter && (
                  <button
                    type="button"
                    onClick={showDeliveries}
                    className="group text-left bg-white hover:border-black/30 border border-black/8 rounded-3xl p-6 transition shadow-2xs flex flex-col justify-between min-h-[136px]"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="w-10 h-10 rounded-2xl bg-[#F4F4F6] text-[#111113] flex items-center justify-center">
                        <PackageCheck size={20} />
                      </div>
                      {storeDeliveries.incoming.length > 0 ? (
                        <span className="px-2.5 py-1 rounded-full bg-amber-50 text-amber-800 text-[11px] font-bold">
                          {storeDeliveries.incoming.length} di jalan
                        </span>
                      ) : (
                        <ArrowRight size={18} className="text-gray-300 group-hover:translate-x-0.5 group-hover:text-black transition" />
                      )}
                    </div>
                    <div className="mt-4">
                      <h2 className="text-base font-bold tracking-tight text-[#111113]">Barang Datang di Toko</h2>
                      <p className="text-xs text-gray-500 mt-1">
                        Terima kiriman &amp; serahkan ke customer
                      </p>
                    </div>
                  </button>
                  )}
                </div>

                <div ref={deliveriesRef} className="scroll-mt-4">
                  <StoreDeliveries
                    pickupOnly={atServiceCenter}
                    incoming={storeDeliveries.incoming}
                    ready={storeDeliveries.ready}
                    stores={stores}
                    tab={deliveryTab}
                    onTabChange={setDeliveryTab}
                    onSelect={openExitVerification}
                    onSearch={() => {
                      searchInputRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
                      searchInputRef.current?.focus({ preventScroll: true });
                    }}
                  />
                </div>

                {canBranchTransit && (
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
                        {inTransitCount > 0 ? `${inTransitCount} kiriman menunggu konfirmasi` : 'Terima kiriman unit dari cabang'}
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
                )}

                {/* ANTREAN TIKET MASUK SELF CHECK-IN (SCAN QR TAMU) — URUT DARI TERLAMA DI ATAS */}
                {selfCheckInQueue.length > 0 && (
                <section className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2 px-1">
                    <div>
                      <h2 className="text-sm sm:text-base font-bold text-[#111113]">
                        Antrean Check-In Tamu (Scan QR)
                      </h2>
                      <p className="text-[11px] text-gray-500">
                        Urutan terlama di atas · klik Lengkapi &amp; Terima untuk isi produk, keluhan, SN, garansi &amp; kondisi fisik
                      </p>
                    </div>
                    <span className="px-2.5 py-1 rounded-full bg-white border border-black/8 text-[11px] font-bold text-[#111113]">
                      {selfCheckInQueue.length} menunggu
                    </span>
                  </div>

                    <div className="space-y-2.5">
                      {selfCheckInQueue.map((t, idx) => {
                        const createdMs = toMs(t.createdAt || t.selfCheckInAt);
                        const timeLabel = createdMs
                          ? new Date(createdMs).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })
                          : '';
                        const hasLegacyProduct = Boolean(String(t.productName || '').trim());
                        return (
                          <div
                            key={t.id}
                            className="bg-white rounded-2xl border border-black/8 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-2xs"
                          >
                            <div className="flex items-start gap-3 min-w-0">
                              <div
                                className={`w-9 h-9 rounded-xl flex items-center justify-center font-mono text-xs font-black shrink-0 ${
                                  idx === 0
                                    ? 'bg-[#111113] text-white'
                                    : 'bg-[#F4F4F6] text-gray-700 border border-black/8'
                                }`}
                                title={`Urutan antrean #${idx + 1}`}
                              >
                                #{idx + 1}
                              </div>
                              <div className="min-w-0 space-y-0.5">
                                <div className="flex items-center gap-1.5 flex-wrap">
                                  <span className="font-mono text-xs font-bold text-[#111113]">{t.id}</span>
                                  <span className="font-mono text-[10px] font-bold px-2 py-0.5 rounded-full bg-black text-white">
                                    PIN {t.trackingPin || '-'}
                                  </span>
                                  <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-gray-100 text-gray-700">
                                    {t.brand === 'Breville' ? 'Breville' : 'Bose'}
                                  </span>
                                  {timeLabel && (
                                    <span className="text-[11px] font-medium text-gray-400">
                                      · Masuk {timeLabel}
                                    </span>
                                  )}
                                </div>
                                <p className="text-[15px] font-bold text-[#111113] truncate">
                                  {t.userName || t.guestName || 'Tamu'}
                                  {t.phone ? <span className="font-medium text-gray-500"> · {t.phone}</span> : null}
                                </p>
                                <p className="text-xs text-gray-500 truncate">
                                  {hasLegacyProduct
                                    ? `${t.productName}${t.issueSummary ? ` · ${t.issueSummary}` : ''}`
                                    : 'Menunggu resepsionis melengkapi data produk, keluhan, SN, garansi & kondisi fisik'}
                                </p>
                              </div>
                            </div>
                            <div className="flex items-center gap-2 shrink-0 sm:pl-2">
                              <button
                                type="button"
                                disabled={cancellingCheckInId === t.id}
                                onClick={() => void handleCancelSelfCheckIn(t)}
                                className="h-10 px-3 rounded-xl border border-black/12 bg-white hover:border-rose-400 hover:text-rose-600 text-xs font-bold text-gray-600 transition disabled:opacity-40"
                              >
                                {cancellingCheckInId === t.id ? '...' : 'Batalkan'}
                              </button>
                              <button
                                type="button"
                                disabled={cancellingCheckInId === t.id}
                                onClick={() => openSelfCheckInIntake(t)}
                                className="h-10 px-4 rounded-xl bg-[#111113] hover:bg-black text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 transition disabled:opacity-50"
                              >
                                <ClipboardCheck size={14} />
                                <span>Lengkapi &amp; Terima</span>
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                </section>
                )}
              </>
            )}
          </div>
        )}

        {/* ══ MODE: TERIMA UNIT TAMU (3 LANGKAH RINGAN & LEGA) ══ */}
        {mode === 'intake' && (
          <div className="max-w-xl mx-auto">
            {createdResult ? (
              <section className="bg-white rounded-3xl border border-black/8 p-7 sm:p-10 shadow-xs text-center space-y-6">
                <ServiceAutoPrint
                  key={createdResult.batchId}
                  batchId={createdResult.batchId}
                  storeName={createdResult.storeName}
                  onStatus={handleAutoPrintStatus}
                />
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

                {(autoPrint.label || autoPrint.a4) ? (
                  <div className="rounded-2xl border border-black/8 bg-[#F8F8FA] p-4 text-left space-y-2">
                    {(['label', 'a4'] as PrintKind[])
                      .filter((kind) => autoPrint[kind])
                      .map((kind) => (
                        <p
                          key={kind}
                          className={`text-xs font-semibold ${
                            autoPrint[kind] === 'failed' ? 'text-rose-600' : 'text-gray-700'
                          }`}
                        >
                          {kind === 'label' ? 'Stiker QR' : 'Surat A4'}:{' '}
                          {autoPrint[kind] === 'sending'
                            ? 'mengirim ke printer...'
                            : autoPrint[kind] === 'sent'
                            ? `terkirim ke ${getSavedPrinter(kind)}`
                            : 'gagal terkirim, gunakan tombol cetak manual di bawah'}
                        </p>
                      ))}
                    {autoPrint.a4 === 'sent' && !createdHandoverPrinted && (
                      <button
                        type="button"
                        onClick={() => void confirmCreatedHandover()}
                        disabled={confirmingHandover}
                        className="mt-1 w-full h-10 rounded-xl bg-[#111113] hover:bg-black text-white text-xs font-bold transition disabled:opacity-50"
                      >
                        {confirmingHandover ? 'Menyimpan...' : 'Sudah Keluar, Tandai Surat Tercetak'}
                      </button>
                    )}
                    {createdHandoverPrinted && (
                      <p className="text-xs font-bold text-emerald-700">✓ Surat Serah Terima Tercetak</p>
                    )}
                  </div>
                ) : (
                  !getSavedPrinter('label') &&
                  !getSavedPrinter('a4') && (
                    <p className="text-[11px] text-gray-500">
                      Cetak otomatis belum aktif di komputer ini — atur printer QZ Tray di menu{' '}
                      <a href="/admin9726/printer" target="_blank" rel="noreferrer" className="font-bold text-[#111113] underline">
                        Pengaturan Printer
                      </a>
                      , atau cetak manual lewat tombol di bawah.
                    </p>
                  )
                )}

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
                {editingSelfCheckInTicket && (
                  <div className="px-6 sm:px-8 py-3 bg-[#111113] text-white flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 text-[10px] font-bold uppercase tracking-wider">
                        Antrean QR
                      </span>
                      <span className="font-mono font-bold">{editingSelfCheckInTicket.id}</span>
                      <span className="text-white/60">·</span>
                      <span className="font-semibold truncate">{customerName || editingSelfCheckInTicket.userName || 'Tamu'}</span>
                    </div>
                    <span className="font-mono text-white/70">PIN {editingSelfCheckInTicket.trackingPin || '-'}</span>
                  </div>
                )}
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
                          disabled={Boolean(editingSelfCheckInTicket && brand !== b)}
                          title={editingSelfCheckInTicket && brand !== b ? 'Brand mengikuti tiket antrean QR' : undefined}
                          onClick={() => {
                            if (editingSelfCheckInTicket) return;
                            setBrand(b);
                            setProductName('');
                            setProductCategory(b === 'Breville' ? 'Breville' : '');
                          }}
                          className={`h-8 px-3 rounded-lg text-xs font-bold transition disabled:opacity-35 disabled:cursor-not-allowed ${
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

                      {activeCustomerTickets.length > 0 && (
                        <div className="rounded-2xl bg-amber-50 border border-amber-200 p-4 space-y-2">
                          <p className="text-xs font-bold text-amber-900">
                            Tamu ini sudah punya {activeCustomerTickets.length} tiket aktif:
                          </p>
                          <div className="space-y-1.5">
                            {activeCustomerTickets.slice(0, 3).map((at) => (
                              <div key={at.id} className="flex items-center justify-between gap-2 bg-white rounded-xl px-3 py-2 border border-amber-200/70 text-xs">
                                <div className="min-w-0">
                                  <span className="font-mono font-bold text-[#111113]">{at.id}</span>
                                  <span className="text-gray-500 ml-1.5">({at.status})</span>
                                  <p className="text-[11px] font-semibold text-gray-700 truncate">{at.productName || '-'}</p>
                                </div>
                                {isIncomingReceiveTicket(at) && (
                                  <button
                                    type="button"
                                    onClick={() => openIncomingReceive(at)}
                                    className="px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold shrink-0"
                                  >
                                    Pakai Tiket Ini
                                  </button>
                                )}
                              </div>
                            ))}
                          </div>
                          <p className="text-[11px] text-amber-800/90 leading-snug">
                            Jika ini unit yang sama dari pengajuan online, klik &ldquo;Pakai Tiket Ini&rdquo;. Jika tetap dibuat tiket baru dan produknya persis sama, AI akan menggabungkannya otomatis.
                          </p>
                        </div>
                      )}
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
                          <span>
                            {editingSelfCheckInTicket
                              ? queuedUnits.length > 0
                                ? `Simpan ${queuedUnits.length + 1} Unit & Cetak Label`
                                : 'Simpan & Terima Unit'
                              : queuedUnits.length > 0
                              ? `Buat ${queuedUnits.length + 1} Tiket & Cetak Label`
                              : 'Buat Tiket & Cetak Label'}
                          </span>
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
                    {exitResult.nextStatus === 'Arrived at Store'
                      ? 'Barang Sudah Diterima di Toko · Tamu Dikabari'
                      : `Barang Keluar Disahkan · ${exitResult.nextStatus}`}
                  </p>
                  <h2 className="text-2xl font-bold text-[#111113] mt-1">
                    {exitResult.ticket.productName || exitResult.ticket.id}
                  </h2>
                  <p className="text-xs text-gray-500 mt-1">
                    Tamu: {exitResult.ticket.userName || exitResult.ticket.guestName || 'Pelanggan'} · Diverifikasi oleh {actorName}
                  </p>
                </div>

                {exitResult.nextStatus === 'Arrived at Store' && (
                  <button
                    type="button"
                    onClick={() => openExitVerification(exitResult.ticket)}
                    className="w-full h-12 px-4 rounded-2xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center justify-center gap-2"
                  >
                    <UserCheck size={15} /> Customer Sudah di Toko? Serahkan Sekarang
                  </button>
                )}

                <div className={`grid grid-cols-1 sm:grid-cols-2 gap-3 ${exitResult.nextStatus === 'Arrived at Store' ? 'hidden' : ''}`}>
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
                    onClick={() => {
                      setExitResult(null);
                      setMode('home');
                    }}
                    className="flex-1 h-12 rounded-2xl bg-[#F4F4F6] hover:bg-gray-200 text-xs font-bold text-[#111113]"
                  >
                    Selesai · Kembali ke Beranda
                  </button>
                </div>
              </section>
            ) : activeExitTicket ? (
              <section className="bg-white rounded-3xl border border-black/10 p-6 sm:p-8 shadow-xs space-y-6">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-mono text-xs font-bold text-gray-500">{activeExitTicket.id}</span>
                      <span className="px-2.5 py-0.5 rounded-full bg-gray-100 text-gray-800 text-xs font-bold">
                        {activeExitTicket.status}
                      </span>
                      {activeExitTicket.trackingPin && (
                        <span className="px-2.5 py-0.5 rounded-full bg-black/5 font-mono text-xs font-bold">
                          PIN {activeExitTicket.trackingPin}
                        </span>
                      )}
                    </div>
                    <h2 className="text-xl sm:text-2xl font-bold text-[#111113] mt-1.5">
                      {activeExitTicket.productName || '-'}
                    </h2>
                    <p className="text-sm text-gray-500 mt-0.5">
                      Tamu: <strong className="text-[#111113]">{activeExitTicket.userName || activeExitTicket.guestName || '-'}</strong> · {activeExitTicket.phone || '-'}
                    </p>
                  </div>

                  <div className="flex items-center gap-2 flex-wrap">
                    <button
                      type="button"
                      onClick={() =>
                        window.open(
                          ['Closed', 'Cancelled', 'Shipped to Store', 'Shipped to Customer'].includes(activeExitTicket.status)
                            ? handoverOutUrl(activeExitTicket)
                            : handoverUrl(activeExitTicket),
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
                        onClick={() => onOpenTicketDetail(activeExitTicket)}
                        className="h-9 px-3 rounded-xl bg-[#F4F4F6] text-xs font-bold text-[#111113]"
                      >
                        Detail Tiket
                      </button>
                    )}
                  </div>
                </div>

                {BLOCKED_EXIT_STATUSES.has(activeExitTicket.status) ? (
                  <div className="rounded-2xl bg-rose-50 border border-rose-200 p-4 space-y-3">
                    <div className="flex items-center gap-2.5 text-sm text-rose-800">
                      <AlertTriangle size={18} className="text-rose-600 shrink-0" />
                      <p className="font-bold">
                        Ditahan · Status {activeExitTicket.status}
                        {activeExitTicket.agentName ? ` (${activeExitTicket.agentName})` : ''}
                      </p>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {isIncomingReceiveTicket(activeExitTicket) && (
                        <button
                          type="button"
                          onClick={() => openIncomingReceive(activeExitTicket)}
                          className="h-10 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center gap-1.5 transition"
                        >
                          <CheckCircle2 size={14} />
                          <span>Terima Unit Fisik → Antrean Teknisi (In Queue)</span>
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={sendingFollowUpId === activeExitTicket.id}
                        onClick={() => void handleSendFollowUp(activeExitTicket)}
                        className="h-10 px-4 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold inline-flex items-center gap-1.5 transition disabled:opacity-50"
                      >
                        {sendingFollowUpId === activeExitTicket.id ? (
                          <Loader2 size={14} className="animate-spin" />
                        ) : (
                          <BellRing size={14} />
                        )}
                        <span>Follow-Up Teknisi &amp; After Sales</span>
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="rounded-2xl bg-emerald-50 border border-emerald-200 px-4 py-3 flex items-center gap-2.5">
                    <CheckCircle2 size={18} className="text-emerald-600 shrink-0" />
                    <p className="text-sm font-bold text-emerald-800">
                      Siap Keluar ({activeExitTicket.status})
                    </p>
                  </div>
                )}

                <div className="rounded-2xl bg-[#F8F8FA] border border-black/8 p-4 space-y-3">
                  <div>
                    <p className="text-[11px] font-bold uppercase tracking-wider text-gray-400">Kelengkapan</p>
                    <p className="text-base font-bold text-[#111113] mt-0.5">{activeExitTicket.kelengkapan || 'Unit Only'}</p>
                    {activeExitTicket.physicalNotes && (
                      <p className="text-xs text-gray-600 mt-1">{activeExitTicket.physicalNotes}</p>
                    )}
                  </div>
                  <label className="flex items-center gap-2.5 pt-2.5 border-t border-black/8 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={physicalChecked}
                      onChange={(e) => setPhysicalChecked(e.target.checked)}
                      className="accent-black w-4 h-4 shrink-0"
                    />
                    <span className="text-xs sm:text-sm font-bold text-[#111113]">
                      Fisik &amp; kelengkapan cocok
                    </span>
                  </label>
                </div>

                {atServiceCenter && activeExitTicket.status === 'Shipped to Store' && (
                  <p className="rounded-2xl bg-amber-50 border border-amber-200 p-4 text-sm font-semibold text-amber-900">
                    Unit sedang dikirim ke toko. Penerimaan dilakukan staf toko; perubahan pengiriman lewat After Sales.
                  </p>
                )}

                {!BLOCKED_EXIT_STATUSES.has(activeExitTicket.status) &&
                  !(atServiceCenter && activeExitTicket.status === 'Shipped to Store') && (
                  <div className="space-y-4">
                    <div>
                      <p className="text-xs font-bold text-gray-700 mb-2">Tujuan</p>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        {[
                          {
                            id: 'CUSTOMER' as const,
                            label: isCancelledTicket(activeExitTicket) ? 'Ke Tamu (Selesai Batal)' : 'Ke Tamu (Closed)',
                          },
                          ...(activeExitTicket.status === 'Shipped to Store'
                            ? [{ id: 'ARRIVED_STORE' as const, label: 'Tiba di Toko · Kabari Tamu' }]
                            : []),
                          { id: 'SHIP_CUSTOMER' as const, label: 'Kurir ke Tamu' },
                        ]
                          .map((opt) => (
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

                    {/* 2 JALUR PEMBAYARAN (DOKU QR VS MANUAL + BUKTI BAYAR, DENGAN GUARD ANTI DOUBLE-PAY) */}
                    {exitMethod === 'CUSTOMER' &&
                      (() => {
                        const billing = computeExitBilling(activeExitTicket);
                        if (billing.totalBill <= 0 && !billing.isPaid) return null;
                        const dokuOn = isDokuClientEnabled();
                        const paidMethodLabel = String(
                          activeExitTicket.paymentMethod ||
                            activeExitTicket.dokuPayment?.channelLabel ||
                            'Lunas'
                        ).trim();
                        return (
                          <div
                            className={`rounded-2xl border p-4 space-y-3 ${
                              billing.isPaid
                                ? 'bg-emerald-50/70 border-emerald-200'
                                : 'bg-amber-50/70 border-amber-200'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span
                                className={`text-xs font-bold ${
                                  billing.isPaid ? 'text-emerald-900' : 'text-amber-900'
                                }`}
                              >
                                {billing.isPartial
                                  ? 'Sisa Tagihan'
                                  : billing.isCancelled
                                  ? 'Biaya Pengecekan'
                                  : 'Pembayaran'}
                              </span>
                              <span className="text-base font-bold text-[#111113] tabular-nums">
                                {billing.isPaid
                                  ? `Rp ${Math.round(billing.totalBill).toLocaleString('id-ID')}`
                                  : billing.outstanding > 0
                                  ? `Rp ${Math.round(billing.outstanding).toLocaleString('id-ID')}`
                                  : 'Gratis'}
                              </span>
                            </div>

                            {billing.isPartial && (
                              <p className="text-[11px] font-semibold text-amber-800">
                                Sudah dibayar Rp {Math.round(billing.alreadyPaid).toLocaleString('id-ID')} · Sisa Rp{' '}
                                {Math.round(billing.outstanding).toLocaleString('id-ID')}
                              </p>
                            )}

                            {billing.isPaid ? (
                              <div className="space-y-0.5">
                                <p className="text-xs font-bold text-emerald-700">
                                  ✓ Sudah Lunas ({paidMethodLabel})
                                </p>
                                {activeExitTicket.dokuPayment?.invoiceNumber && (
                                  <p className="text-[11px] font-mono text-emerald-700/80">
                                    Ref: {activeExitTicket.dokuPayment.invoiceNumber}
                                  </p>
                                )}
                              </div>
                            ) : dokuOn ? (
                              <div className="space-y-3">
                                {dokuQrUrl ? (
                                  <div className="bg-white rounded-2xl p-4 text-center space-y-2.5 border border-black/10">
                                    <div className="inline-block p-2 bg-white">
                                      <QRCodeSVG value={dokuQrUrl} size={170} level="M" />
                                    </div>
                                    <p className="text-[11px] font-bold text-gray-600">
                                      Scan QR DOKU · Rp {Math.round(billing.outstanding).toLocaleString('id-ID')}
                                    </p>
                                    <div className="flex gap-2 justify-center pt-1">
                                      <button
                                        type="button"
                                        disabled={checkingDoku}
                                        onClick={() => void handleCheckDokuStatus(false)}
                                        className="h-9 px-3.5 rounded-xl bg-[#111113] text-white text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-50"
                                      >
                                        <RefreshCw size={12} className={checkingDoku ? 'animate-spin' : ''} />
                                        <span>Cek Status Bayar</span>
                                      </button>
                                      <a
                                        href={dokuQrUrl}
                                        target="_blank"
                                        rel="noreferrer"
                                        className="h-9 px-3 rounded-xl border border-black/15 text-xs font-bold text-[#111113] inline-flex items-center gap-1"
                                      >
                                        <ExternalLink size={12} /> Link
                                      </a>
                                    </div>
                                  </div>
                                ) : (
                                  <button
                                    type="button"
                                    disabled={creatingDoku}
                                    onClick={() => void handleCreateDokuQr()}
                                    className="w-full h-10 rounded-xl bg-[#111113] text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 disabled:opacity-50"
                                  >
                                    {creatingDoku ? <Loader2 size={14} className="animate-spin" /> : <QrCode size={14} />}
                                    <span>Tampilkan QR Bayar DOKU</span>
                                  </button>
                                )}
                              </div>
                            ) : (
                              <div className="space-y-2.5">
                                {activeExitTicket.paymentPreference === 'PAY_AT_PICKUP' && (
                                  <p className="text-[11px] font-semibold text-amber-800">
                                    Tamu memilih bayar saat pengambilan unit.
                                  </p>
                                )}
                                <div className="flex flex-wrap gap-2">
                                  {[
                                    { id: 'NONE' as const, label: 'Belum Bayar' },
                                    { id: 'CASH' as const, label: 'Sudah · Cash' },
                                    { id: 'TRANSFER' as const, label: 'Sudah · Transfer' },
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

                                {(handoverPaymentNote === 'CASH' || handoverPaymentNote === 'TRANSFER') && (
                                  <div>
                                    <input
                                      ref={paymentProofInputRef}
                                      type="file"
                                      accept="image/*,.pdf"
                                      className="hidden"
                                      onChange={(e) => {
                                        if (e.target.files?.[0]) void handleUploadPaymentProof(e.target.files[0]);
                                      }}
                                    />
                                    <button
                                      type="button"
                                      disabled={uploadingPaymentProof}
                                      onClick={() => paymentProofInputRef.current?.click()}
                                      className="w-full h-10 px-3 rounded-xl bg-white border border-dashed border-amber-400 hover:border-black text-xs font-bold text-[#111113] inline-flex items-center justify-center gap-1.5"
                                    >
                                      <Upload size={14} />
                                      <span>
                                        {uploadingPaymentProof
                                          ? 'Mengupload...'
                                          : paymentProofUrl
                                          ? '✓ Foto Bukti Bayar Tersimpan'
                                          : 'Upload Foto Bukti Bayar'}
                                      </span>
                                    </button>
                                  </div>
                                )}
                              </div>
                            )}
                          </div>
                        );
                      })()}

                    {exitMethod === 'SHIP_CUSTOMER' && (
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
                          placeholder="Nomor Resi (opsional)"
                          className="h-11 px-3.5 rounded-2xl border border-black/12 text-sm font-mono font-bold outline-none focus:border-black"
                        />
                      </div>
                    )}

                    {isUnpricedTicket(activeExitTicket) && (
                      <p className="p-3 rounded-2xl bg-amber-50 border border-amber-300 text-xs text-amber-900">
                        <b>Harga servis belum diisi / belum disetujui.</b> Cek dulu ke After Sales sebelum barang keluar.
                      </p>
                    )}

                    {(() => {
                      const dokuPendingBlock =
                        exitMethod === 'CUSTOMER' &&
                        isDokuClientEnabled() &&
                        computeExitBilling(activeExitTicket).outstanding > 0;
                      return (
                        <button
                          type="button"
                          disabled={submittingExit || !physicalChecked || dokuPendingBlock}
                          onClick={handleConfirmExit}
                          className="w-full h-12 rounded-2xl bg-[#111113] hover:bg-black text-white text-sm font-bold inline-flex items-center justify-center gap-2 transition disabled:opacity-40"
                        >
                          {submittingExit ? <Loader2 size={16} className="animate-spin" /> : <UserCheck size={16} />}
                          <span>
                            {dokuPendingBlock
                              ? 'Selesaikan Pembayaran DOKU Dahulu'
                              : exitMethod === 'ARRIVED_STORE'
                              ? 'Terima Barang di Toko'
                              : 'Sahkan Barang Keluar'}
                          </span>
                        </button>
                      );
                    })()}
                  </div>
                )}
              </section>
            ) : (
              <div className="bg-white rounded-3xl border border-black/8 p-10 text-center space-y-3">
                <p className="text-sm text-gray-500">Pilih atau cari tiket dari Beranda untuk memproses serah terima.</p>
                <button
                  type="button"
                  onClick={() => setMode('home')}
                  className="h-10 px-5 rounded-xl bg-[#111113] text-white text-xs font-bold"
                >
                  Ke Beranda Meja
                </button>
              </div>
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
                        {t.status === 'Awaiting Device' && t.origin === 'self_checkin' ? (
                          <button
                            type="button"
                            onClick={() => openSelfCheckInIntake(t)}
                            className="h-9 px-3.5 rounded-xl bg-[#111113] text-white text-xs font-bold"
                          >
                            Lengkapi &amp; Terima
                          </button>
                        ) : isIncomingReceiveTicket(t) ? (
                          <button
                            type="button"
                            onClick={() => openIncomingReceive(t)}
                            className="h-9 px-3.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold"
                          >
                            Terima Unit → In Queue
                          </button>
                        ) : (
                          t.status !== 'Closed' &&
                          t.status !== 'Cancelled' && (
                            <button
                              type="button"
                              onClick={() => openExitVerification(t)}
                              className="h-9 px-3.5 rounded-xl bg-[#111113] text-white text-xs font-bold"
                            >
                              {deskActionLabel(t.status)}
                            </button>
                          )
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

      {incomingTicket && (
        <div
          onClick={() => !incomingSubmitting && setIncomingTicket(null)}
          className="fixed inset-0 z-[155] bg-black/70 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-white rounded-3xl max-w-md w-full p-6 sm:p-7 space-y-5 shadow-2xl border border-black/10 relative"
          >
            <button
              type="button"
              aria-label="Tutup"
              disabled={incomingSubmitting}
              onClick={() => setIncomingTicket(null)}
              className="absolute top-4 right-4 w-8 h-8 rounded-full bg-gray-100 hover:bg-gray-200 flex items-center justify-center text-gray-500 hover:text-black"
            >
              <X size={15} />
            </button>

            <div className="space-y-1 pr-8">
              <p className="text-[11px] font-bold uppercase tracking-[0.16em] text-emerald-700">
                Terima Paket / Unit Masuk
              </p>
              <h3 className="text-lg font-bold text-[#111113] truncate">
                {incomingTicket.productName || incomingTicket.id}
              </h3>
              <p className="text-xs text-gray-500">
                <span className="font-mono font-bold text-[#111113]">{incomingTicket.id}</span> ·{' '}
                {incomingTicket.userName || incomingTicket.guestName || 'Pelanggan'} · Status saat ini:{' '}
                <b>{incomingTicket.status}</b>
              </p>
            </div>

            <div className="space-y-3.5">
              <div>
                <label className="text-xs font-bold text-gray-700 mb-1 block">Serial Number (Opsional)</label>
                <input
                  type="text"
                  value={incomingSn}
                  onChange={(e) => setIncomingSn(e.target.value.toUpperCase())}
                  placeholder="Isi / cek SN di unit"
                  className="w-full h-11 px-3.5 rounded-xl bg-[#FAFAFB] border border-black/12 text-xs font-mono font-bold uppercase focus:bg-white focus:outline-none focus:border-black"
                />
              </div>

              <SmartPresetInput
                label="Kelengkapan yang Diterima"
                value={incomingKelengkapan}
                onChange={setIncomingKelengkapan}
                presets={accessoryPresets}
                allowAppend
                onSaveNewPreset={(label) => savePresetToServer('accessory', label)}
                placeholder="Pilih atau ketik kelengkapan..."
                quickChipsCount={4}
              />

              <div>
                <label className="text-xs font-bold text-gray-700 mb-1 block">Catatan Kondisi Fisik (Opsional)</label>
                <input
                  type="text"
                  value={incomingPhysicalNotes}
                  onChange={(e) => setIncomingPhysicalNotes(e.target.value)}
                  placeholder="Cth: Mulus, lecet halus di bodi..."
                  className="w-full h-11 px-3.5 rounded-xl bg-[#FAFAFB] border border-black/12 text-sm font-medium focus:bg-white focus:outline-none focus:border-black"
                />
              </div>
            </div>

            <div className="flex gap-2.5 pt-1">
              <button
                type="button"
                disabled={incomingSubmitting}
                onClick={() => setIncomingTicket(null)}
                className="h-11 px-4 rounded-xl border border-black/12 text-xs font-bold text-gray-600 hover:border-black"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={incomingSubmitting}
                onClick={() => void confirmIncomingReceive()}
                className="flex-1 h-11 px-4 rounded-xl bg-[#111113] hover:bg-black text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 disabled:opacity-50"
              >
                {incomingSubmitting ? <Loader2 size={14} className="animate-spin" /> : <CheckCircle2 size={14} />}
                <span>
                  {Boolean(currentStoreObj?.isServiceCenter) || (originStoreId || agent?.storeId || 'Pusat') === 'Pusat'
                    ? 'Terima di Pusat → In Queue'
                    : 'Terima di Cabang → In Transit'}
                </span>
              </button>
            </div>
          </div>
        </div>
      )}

      <BatchArrivalModal
        isOpen={canBranchTransit && batchArrivalOpen}
        onClose={() => setBatchArrivalOpen(false)}
        tickets={tickets}
        stores={stores}
        agent={agent}
      />

      {/* BOTTOM NAVBAR KHUSUS RESEPSIONIS DI TAMPILAN HP (3 AKSI UTAMA — SCAN ADA DI SEBELAH SEARCH) */}
      <nav
        aria-label="Navigasi Meja Resepsionis"
        className="md:hidden fixed bottom-0 inset-x-0 z-40 bg-white/95 backdrop-blur-md border-t border-black/10 px-4 pb-[calc(6px+env(safe-area-inset-bottom))] pt-1.5 grid grid-cols-3 gap-2"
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
          onClick={() => setQrModalOpen(true)}
          className={`flex flex-col items-center justify-center py-1 rounded-xl text-[10px] font-bold transition ${
            qrModalOpen ? 'text-[#111113]' : 'text-gray-400 hover:text-gray-700'
          }`}
        >
          <QrCode size={18} strokeWidth={qrModalOpen ? 2.4 : 1.8} />
          <span className="mt-0.5">QR Tamu</span>
        </button>
      </nav>
    </div>
  );
}
