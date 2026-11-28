"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import { createClient } from 'next-sanity';
import {
  addDoc, collection, doc, getDoc, getDocs, limit, query,
  serverTimestamp, updateDoc, where, writeBatch,
} from 'firebase/firestore';
import { getDownloadURL, ref as storageRef, uploadBytes } from 'firebase/storage';
import {
  AlertTriangle, ArrowRight, CheckCircle2, ClipboardCheck, Copy,
  ExternalLink, Loader2, Package, PackageCheck, Phone, Printer,
  QrCode, Search, ShieldCheck, Smartphone, Store, Truck, Upload, UserCheck, X,
} from 'lucide-react';
import toast from 'react-hot-toast';
import { auth, db, storage } from '@/lib/firebase';
import { normalizePhone } from '@/lib/phone';
import { buildHandoffSignal } from '@/lib/ticketHandoff';
import { buildWaitingTimeFields } from '@/lib/ticketTiming';
import { handoverUrl, labelUrl } from '@/lib/serviceHandover';
import { UNCLAIMED_DAYS, UNCLAIMED_POLICY_VERSION, unclaimedPolicyShort } from '@/lib/unclaimedPolicy';
import { DEFAULT_ACCESSORY_PRESETS, DEFAULT_CONDITION_CHIPS, DEFAULT_ISSUE_PRESETS_BOSE, DEFAULT_ISSUE_PRESETS_BREVILLE } from '@/lib/servicePresets';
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

type ReceptionMode = 'intake' | 'dispatch' | 'branch' | 'lookup';
type ProductCategory = '' | 'CE' | 'PRO' | 'Breville';

export default function ReceptionDesk({
  agent,
  tickets,
  onOpenScanner,
  onOpenTicketDetail,
  externalExitRequest,
}: ReceptionDeskProps) {
  const [mode, setMode] = useState<ReceptionMode>('intake');
  const [stores, setStores] = useState<ReceptionStore[]>([]);
  const [masterProducts, setMasterProducts] = useState<Array<{ name: string; sku?: string; category?: string }>>([]);
  const [issuesBose, setIssuesBose] = useState<string[]>(DEFAULT_ISSUE_PRESETS_BOSE);
  const [issuesBreville, setIssuesBreville] = useState<string[]>(DEFAULT_ISSUE_PRESETS_BREVILLE);
  const [accessoryPresets, setAccessoryPresets] = useState<string[]>(DEFAULT_ACCESSORY_PRESETS);

  // Pencarian universal (ID, PIN, nama, HP, barang, SN, order/invoice)
  const [globalQuery, setGlobalQuery] = useState('');
  const [deepSearchResults, setDeepSearchResults] = useState<ReceptionTicket[] | null>(null);
  const [deepSearching, setDeepSearching] = useState(false);

  // QR Self Check-In Modal
  const [qrModalOpen, setQrModalOpen] = useState(false);
  const [batchArrivalOpen, setBatchArrivalOpen] = useState(false);

  // Form Terima Barang Cepat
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
  const [createdResult, setCreatedResult] = useState<{
    tickets: Array<{ id: string; productName: string }>;
    pin: string;
    batchId: string;
    customerName: string;
    storeName: string;
  } | null>(null);

  // State Verifikasi Keluar Barang
  const [selectedExitTicket, setSelectedExitTicket] = useState<ReceptionTicket | null>(null);
  const [physicalChecked, setPhysicalChecked] = useState(false);
  const [exitMethod, setExitMethod] = useState<'CUSTOMER' | 'SHIP_STORE' | 'SHIP_CUSTOMER' | 'READY'>('CUSTOMER');
  const [handoverPaymentNote, setHandoverPaymentNote] = useState<'NONE' | 'CASH' | 'TRANSFER'>('NONE');
  const [courierInput, setCourierInput] = useState('');
  const [resiInput, setResiInput] = useState('');
  const [submittingExit, setSubmittingExit] = useState(false);
  const [receivingCheckInId, setReceivingCheckInId] = useState<string | null>(null);

  const proofInputRef = useRef<HTMLInputElement>(null);

  const actorName = String(agent?.name || agent?.email?.split('@')[0] || 'Resepsionis');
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
        // Fallback kosong tidak memblokir input manual
      }
    };
    void loadProducts();
    return () => { active = false; };
  }, [brand]);

  const currentStoreObj = useMemo(
    () => stores.find((s) => s.id === (originStoreId || agent?.storeId)),
    [stores, originStoreId, agent?.storeId]
  );

  // Auto-category dari master produk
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

  // Simpan preset baru keluhan / kelengkapan ke database server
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

  // Auto-isi pelanggan dari riwayat HP/WA atau Email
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
        toast.success('Data pelanggan ditemukan dari riwayat tiket.');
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
        toast.success('Riwayat pelanggan ditemukan!');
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

  const handleCreateWalkIn = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!customerName.trim()) return toast.error('Nama pelanggan wajib diisi.');
    if (!productName.trim()) return toast.error('Pilih atau ketik nama perangkat.');
    if (!issueText.trim()) return toast.error('Isi keluhan perangkat.');
    if (brand === 'Bose' && !productCategory) {
      return toast.error('Pilih kategori CE atau PRO.');
    }
    if (!policyAck) return toast.error(`Centang konfirmasi ketentuan ${UNCLAIMED_DAYS} hari.`);

    setSubmittingIntake(true);
    const toastId = toast.loading('Mendaftarkan tiket...');
    try {
      const reserveRes = await fetch('/api/service/reserve-ticket-id', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${await auth.currentUser?.getIdToken()}`,
        },
        body: JSON.stringify({ brand, count: 1 }),
      });
      const reserveJson = await reserveRes.json();
      if (!reserveRes.ok || !Array.isArray(reserveJson.ids) || !reserveJson.ids[0]) {
        throw new Error(reserveJson.error || 'Gagal membuat nomor tiket');
      }
      const ticketId: string = reserveJson.ids[0];
      const pin = String(Math.floor(100000 + Math.random() * 900000));
      const batchId = `BATCH-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
      const selectedStoreId = originStoreId || agent?.storeId || 'Pusat';
      const storeObj = stores.find((s) => s.id === selectedStoreId);
      const isSC = Boolean(storeObj?.isServiceCenter);
      const initialStatus = isSC ? 'In Queue' : 'In Transit to Center';
      const cleanName = customerName.trim().toUpperCase();
      const cleanPhone = phone ? normalizePhone(phone) : '';
      const combinedKelengkapan = [
        kelengkapanText.trim().toUpperCase() || 'UNIT ONLY',
        physicalNotes.trim() ? `KONDISI: ${physicalNotes.trim().toUpperCase()}` : '',
      ]
        .filter(Boolean)
        .join(' · ');

      let finalWarrantyStatus = 'PENDING_VERIFICATION';
      let finalWarrantyExpiry: string | null = null;
      let finalLinkedOrderId: string | null = null;
      if (warrantyMode === 'OUR_ORDER' && warrantyInfo?.found) {
        finalWarrantyStatus = warrantyInfo.inWarranty ? 'IN_WARRANTY' : 'OUT_OF_WARRANTY';
        finalWarrantyExpiry = warrantyInfo.expiryDate || null;
        finalLinkedOrderId = warrantyInfo.orderId || null;
      } else if (warrantyMode === 'RECEIPT' && purchaseDate) {
        const exp = new Date(purchaseDate);
        exp.setFullYear(exp.getFullYear() + 1);
        finalWarrantyExpiry = exp.toISOString();
        finalWarrantyStatus = exp > new Date() ? 'IN_WARRANTY' : 'OUT_OF_WARRANTY';
      }

      const batch = writeBatch(db);
      const finalUserId = matchedMemberId || `GUEST-${Date.now()}`;
      batch.set(doc(db, 'tickets', ticketId), {
        userId: finalUserId,
        userName: cleanName,
        userEmail: customerEmail.trim().toLowerCase() || 'walkin@store.local',
        phone: cleanPhone,
        productName: productName.trim().toUpperCase(),
        productCategory: brand === 'Breville' ? 'Breville' : productCategory,
        serialNumber: serialNumber.trim().toUpperCase() || '-',
        issueSummary: issueText.trim().toUpperCase(),
        kelengkapan: combinedKelengkapan,
        physicalNotes: physicalNotes.trim().toUpperCase(),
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
        unitOrigin,
        unclaimedPolicyAccepted: true,
        unclaimedPolicyVersion: UNCLAIMED_POLICY_VERSION,
        unclaimedPolicyAcceptedVia: 'reception_desk',
        unclaimedPolicyAcceptedBy: actorName,
        warrantyStatus: finalWarrantyStatus,
        warrantyExpiry: finalWarrantyExpiry,
        linkedOrderId: finalLinkedOrderId,
        ...(receiptUrl ? { warrantyProofUrl: receiptUrl } : {}),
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

      const concierge = brand === 'Breville' ? 'Breville Care' : 'Bose Concierge';
      batch.set(doc(collection(db, `tickets/${ticketId}/messages`)), {
        text: `✨ Halo ${cleanName}!\nUnit ${productName.trim().toUpperCase()} telah diterima di ${storeObj?.name || selectedStoreId} oleh ${actorName}.\n\nID Tiket: ${ticketId}\nPIN Lacak: ${pin}\nKelengkapan: ${combinedKelengkapan}\n\nKetentuan: ${unclaimedPolicyShort()}`,
        senderId: 'system',
        senderName: concierge,
        isSystem: true,
        createdAt: serverTimestamp(),
      });

      batch.set(doc(collection(db, `tickets/${ticketId}/logs`)), {
        text: `Check-In Resepsionis oleh ${actorName} (${storeObj?.name || selectedStoreId}) → ${initialStatus}. Kelengkapan: ${combinedKelengkapan}.`,
        createdAt: serverTimestamp(),
      });

      await batch.commit();

      if (cleanPhone) {
        triggerTicketWa({
          event: 'TICKET_CREATED',
          ticketId,
          ticketIds: [ticketId],
        }).catch(() => {});
      }

      setCreatedResult({
        tickets: [{ id: ticketId, productName: productName.trim().toUpperCase() }],
        pin,
        batchId,
        customerName: cleanName,
        storeName: storeObj?.name || selectedStoreId,
      });
      toast.success(`Tiket ${ticketId} berhasil dibuat!`, { id: toastId });
    } catch (err: unknown) {
      console.error(err);
      toast.error(err instanceof Error ? err.message : 'Gagal membuat tiket.', { id: toastId });
    } finally {
      setSubmittingIntake(false);
    }
  };

  const resetIntakeForm = () => {
    setCreatedResult(null);
    setPhone('');
    setCustomerName('');
    setCustomerEmail('');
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
    setMatchedMemberId(null);
  };

  // Terima unit dari Self Check-In QR pelanggan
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
      window.open(labelUrl(t), '_blank');
    } catch {
      toast.error('Gagal mengonfirmasi unit Self Check-In.');
    } finally {
      setReceivingCheckInId(null);
    }
  };

  // Pencarian universal langsung di state + fallback query database
  const localMatchedTickets = useMemo(() => {
    const q = globalQuery.trim().toLowerCase();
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
  }, [tickets, globalQuery]);

  const runDeepSearch = useCallback(async () => {
    const raw = globalQuery.trim();
    if (!raw) return;
    setDeepSearching(true);
    setMode('lookup');
    try {
      const upper = raw.toUpperCase();
      const phoneNorm = normalizePhone(raw);
      const hits = new Map<string, ReceptionTicket>();
      localMatchedTickets.forEach((t) => hits.set(t.id, t));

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
  }, [globalQuery, localMatchedTickets]);

  // Pool antrean Self Check-In, Paket Cabang, & Keluar Barang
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

  const openExitVerification = useCallback((ticket: ReceptionTicket) => {
    setSelectedExitTicket(ticket);
    setPhysicalChecked(false);
    const { fromBranch } = resolveReadyTargetForTicket(ticket, stores);
    setExitMethod(
      fromBranch && ['Completed', 'Void', 'Ready to Ship'].includes(ticket.status)
        ? 'SHIP_STORE'
        : 'CUSTOMER'
    );
    setHandoverPaymentNote('NONE');
    setCourierInput('');
    setResiInput('');
    setMode('dispatch');
  }, [stores]);

  useEffect(() => {
    if (!externalExitRequest?.ticket) return;
    const t = setTimeout(() => {
      openExitVerification(externalExitRequest.ticket);
    }, 0);
    return () => clearTimeout(t);
  }, [externalExitRequest?.seq, externalExitRequest, openExitVerification]);

  // Sahnya Verifikasi Barang Keluar (Tanpa Gate Biaya; opsional bayar cash saat serah customer)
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
          : exitMethod === 'SHIP_CUSTOMER'
          ? 'Shipped to Customer'
          : 'Ready to Pickup';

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
        if (courierInput) patch.shippingCourier = courierInput.trim();
        if (resiInput) patch.shippingResi = resiInput.trim();
      }
      if (nextStatus === 'Shipped to Customer') {
        if (courierInput) patch.shippingCourier = courierInput.trim();
        if (resiInput) patch.shippingResi = resiInput.trim();
      }
      if (nextStatus === 'Ready to Pickup') {
        patch.readyAt = serverTimestamp();
        patch.readyStatus = nextStatus;
      }

      await updateDoc(doc(db, 'tickets', selectedExitTicket.id), patch);
      const payText =
        nextStatus === 'Closed' && handoverPaymentNote !== 'NONE'
          ? ` (Pembayaran ${handoverPaymentNote} dicatat di meja)`
          : '';
      await addDoc(collection(db, `tickets/${selectedExitTicket.id}/logs`), {
        text: `Verifikasi Keluar Barang disahkan oleh ${actorName} → ${nextStatus}${resiInput ? ` (Resi: ${resiInput.trim()})` : ''}${payText}.`,
        createdAt: serverTimestamp(),
      });

      toast.success(`Barang keluar disahkan (${nextStatus})!`, { id: toastId });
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
    return `${base}/service?${qs.toString()}`;
  }, [currentStoreObj, originStoreId, agent?.storeId]);

  const activeIssuePresets = brand === 'Breville' ? issuesBreville : issuesBose;
  const displayLookupTickets = deepSearchResults !== null && globalQuery.trim()
    ? deepSearchResults
    : globalQuery.trim()
    ? localMatchedTickets
    : tickets.filter((t) => !t.mergedIntoTicketId).slice(0, 20);

  return (
    <div className="flex-1 min-h-0 flex flex-col bg-[#F5F5F7] overflow-hidden">
      {/* HEADER MEWAH MINIMALIS + PENCARIAN UNIVERSAL */}
      <div className="shrink-0 bg-white border-b border-black/10 px-4 md:px-6 py-3 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-xl bg-[#111113] text-white flex items-center justify-center shrink-0">
              <Store size={15} />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h2 className="text-sm font-black tracking-tight text-[#111113] truncate">
                  Concierge &amp; Meja Resepsionis
                </h2>
                <span className="hidden sm:inline-flex items-center px-2 py-0.5 rounded-full bg-black/5 text-[11px] font-bold text-gray-700">
                  {currentStoreObj?.name || agent?.storeId || 'Service Center'}
                </span>
              </div>
              <p className="text-[11px] text-gray-500 truncate">
                Penerimaan unit, QR Self Check-In, dan verifikasi resmi barang keluar
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setQrModalOpen(true)}
              className="h-9 px-3 rounded-xl border border-black/15 bg-white hover:border-black text-xs font-bold text-[#111113] inline-flex items-center gap-1.5 transition active:scale-95"
              title="Tampilkan QR Self Check-In di layar untuk di-scan pelanggan"
            >
              <QrCode size={14} />
              <span>Tampilkan QR Self Check-In</span>
            </button>
            <button
              type="button"
              onClick={onOpenScanner}
              className="h-9 px-3 rounded-xl bg-[#111113] hover:bg-black text-white text-xs font-bold inline-flex items-center gap-1.5 transition active:scale-95"
              title="Scan stiker QR tiket di unit"
            >
              <Smartphone size={14} />
              <span className="max-sm:hidden">Scan Unit</span>
            </button>
          </div>
        </div>

        {/* BAR PENCARIAN APA SAJA (ID, PIN, NAMA, HP, BARANG, SN, ORDER/INVOICE) */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void runDeepSearch();
          }}
          className="flex flex-col sm:flex-row gap-2"
        >
          <div className="relative flex-1">
            <Search size={15} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-gray-400 pointer-events-none" />
            <input
              type="text"
              value={globalQuery}
              onChange={(e) => {
                setGlobalQuery(e.target.value);
                if (!e.target.value.trim()) setDeepSearchResults(null);
                else if (mode !== 'dispatch' && mode !== 'lookup') setMode('lookup');
              }}
              placeholder="Cari tiket: ID, PIN 6-digit, Nama, No. HP/WA, Nama Barang, SN, atau Invoice..."
              className="w-full h-10 pl-10 pr-9 rounded-xl bg-[#F5F5F7] border border-transparent focus:bg-white focus:border-black text-xs sm:text-sm font-medium outline-none transition"
            />
            {globalQuery && (
              <button
                type="button"
                onClick={() => {
                  setGlobalQuery('');
                  setDeepSearchResults(null);
                }}
                aria-label="Hapus pencarian"
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-gray-400 hover:text-black"
              >
                <X size={15} />
              </button>
            )}
          </div>
          <button
            type="submit"
            disabled={deepSearching || !globalQuery.trim()}
            className="h-10 px-4 rounded-xl bg-white border border-gray-200 hover:border-black text-xs font-bold text-[#111113] transition shrink-0 disabled:opacity-40"
          >
            {deepSearching ? 'Mencari...' : 'Cari Semua (Termasuk Arsip)'}
          </button>
        </form>

        {/* 4 TAB BERSIH */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
          {[
            { id: 'intake' as const, label: 'Terima Barang', icon: ClipboardCheck, badge: selfCheckInQueue.length },
            { id: 'dispatch' as const, label: 'Verifikasi Keluar', icon: ShieldCheck, badge: readyToExitList.length },
            { id: 'branch' as const, label: 'Paket Cabang', icon: Truck, badge: inTransitCount },
            { id: 'lookup' as const, label: 'Cek Tiket', icon: Search, badge: globalQuery.trim() ? localMatchedTickets.length : 0 },
          ].map((item) => {
            const active = mode === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  if (item.id === 'branch') {
                    setBatchArrivalOpen(true);
                    return;
                  }
                  setMode(item.id);
                }}
                className={`h-10 px-3 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 border transition ${
                  active
                    ? 'bg-[#111113] text-white border-[#111113] shadow-2xs'
                    : 'bg-white text-gray-700 border-gray-200 hover:border-black'
                }`}
              >
                <item.icon size={14} className="shrink-0" />
                <span className="truncate">{item.label}</span>
                {item.badge > 0 && (
                  <span
                    className={`px-1.5 min-w-[18px] h-[18px] rounded-full text-[10px] font-black inline-flex items-center justify-center ${
                      active ? 'bg-white text-black' : 'bg-black/10 text-black'
                    }`}
                  >
                    {item.badge}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* BODY */}
      <div className="flex-1 overflow-y-auto p-4 md:p-6 custom-scrollbar">
        <div className="max-w-5xl mx-auto space-y-5">
          {/* ── MODE 1: TERIMA BARANG ── */}
          {mode === 'intake' && (
            <>
              {/* ANTREAN SELF CHECK-IN (OPSI 2) */}
              {selfCheckInQueue.length > 0 && (
                <section className="bg-white rounded-2xl border border-black/15 p-4 md:p-5 shadow-2xs space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <h3 className="text-xs font-black uppercase tracking-wider text-[#111113] flex items-center gap-1.5">
                        <QrCode size={14} /> Antrean Self Check-In Pelanggan ({selfCheckInQueue.length})
                      </h3>
                      <p className="text-[11px] text-gray-500 mt-0.5">
                        Pelanggan sudah isi form dari HP. Cek unit fisiknya lalu klik Terima Unit.
                      </p>
                    </div>
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                    {selfCheckInQueue.map((t) => (
                      <div key={t.id} className="rounded-xl border border-gray-200 bg-[#FAFAFA] p-3.5 flex flex-col justify-between gap-3">
                        <div className="space-y-1">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-mono text-xs font-black text-black">{t.id}</span>
                            <span className="px-2 py-0.5 rounded-full bg-black text-white font-mono text-[10px] font-bold">
                              PIN {t.trackingPin || '-'}
                            </span>
                          </div>
                          <p className="text-sm font-bold text-black">{t.productName || '-'}</p>
                          <p className="text-xs text-gray-600">
                            {t.userName || '-'} · {t.phone || '-'}
                          </p>
                          <p className="text-[11px] text-gray-500 line-clamp-2">
                            Keluhan: <strong>{t.issueSummary || '-'}</strong> · Kelengkapan: {t.kelengkapan || '-'}
                          </p>
                        </div>
                        <button
                          type="button"
                          disabled={receivingCheckInId === t.id}
                          onClick={() => handleConfirmSelfCheckIn(t)}
                          className="w-full h-9 rounded-xl bg-[#111113] hover:bg-black text-white text-xs font-bold flex items-center justify-center gap-1.5 transition disabled:opacity-50"
                        >
                          {receivingCheckInId === t.id ? <Loader2 size={13} className="animate-spin" /> : <CheckCircle2 size={14} />}
                          <span>Terima Fisik &amp; Cetak Stiker QR</span>
                        </button>
                      </div>
                    ))}
                  </div>
                </section>
              )}

              {/* LAYAR SUKSES SETELAH INPUT TIKET */}
              {createdResult ? (
                <section className="bg-white rounded-3xl border border-gray-200 p-6 md:p-8 shadow-sm text-center max-w-xl mx-auto space-y-5">
                  <div className="w-14 h-14 rounded-2xl bg-emerald-50 text-emerald-600 flex items-center justify-center mx-auto">
                    <CheckCircle2 size={28} />
                  </div>
                  <div>
                    <p className="text-xs font-bold uppercase tracking-widest text-emerald-600">Tiket Berhasil Terbit</p>
                    <h3 className="text-xl font-black text-[#111113] mt-1">{createdResult.customerName}</h3>
                    <p className="text-xs text-gray-500 mt-0.5">{createdResult.storeName}</p>
                  </div>

                  <div className="rounded-2xl bg-[#111113] text-white p-5 space-y-2">
                    <div className="flex items-center justify-between text-xs text-white/60">
                      <span>Nomor Tiket</span>
                      <span>PIN Pelacakan</span>
                    </div>
                    <div className="flex items-baseline justify-between gap-3">
                      <span className="font-mono text-base font-black">{createdResult.tickets[0]?.id}</span>
                      <span className="font-mono text-2xl font-black tracking-[0.2em]">{createdResult.pin}</span>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <button
                      type="button"
                      onClick={() => window.open(labelUrl({ batchId: createdResult.batchId, id: createdResult.tickets[0]?.id }), '_blank')}
                      className="h-11 px-4 rounded-xl bg-[#111113] hover:bg-black text-white text-xs font-bold flex items-center justify-center gap-2"
                    >
                      <Printer size={15} /> Cetak Stiker QR (40×30mm)
                    </button>
                    <button
                      type="button"
                      onClick={() => window.open(handoverUrl({ batchId: createdResult.batchId, id: createdResult.tickets[0]?.id }), '_blank')}
                      className="h-11 px-4 rounded-xl bg-white border border-gray-300 hover:border-black text-black text-xs font-bold flex items-center justify-center gap-2"
                    >
                      <ExternalLink size={15} /> Cetak Surat Serah Terima
                    </button>
                  </div>

                  <button
                    type="button"
                    onClick={resetIntakeForm}
                    className="w-full h-10 rounded-xl bg-gray-100 hover:bg-gray-200 text-xs font-bold text-gray-800"
                  >
                    + Terima Unit Pelanggan Berikutnya
                  </button>
                </section>
              ) : (
                /* OPSI 1: INPUT PENUH RESEPSIONIS 1-HALAMAN (VIP FRIENDLY) */
                <form onSubmit={handleCreateWalkIn} className="bg-white rounded-3xl border border-black/10 shadow-xs overflow-hidden">
                  <div className="px-5 md:px-7 py-4 border-b border-gray-100 flex flex-wrap items-center justify-between gap-3 bg-[#FAFAFA]">
                    <div>
                      <h3 className="text-sm font-black text-[#111113]">Input Terima Barang di Meja (VIP / Full Service)</h3>
                      <p className="text-[11px] text-gray-500">Pilih keluhan &amp; kelengkapan cukup dengan 1 klik atau ketik kata mirip</p>
                    </div>
                    <div className="flex items-center gap-2">
                      {(['Bose', 'Breville'] as const).map((b) => (
                        <button
                          key={b}
                          type="button"
                          onClick={() => {
                            setBrand(b);
                            setProductName('');
                            setProductCategory(b === 'Breville' ? 'Breville' : '');
                          }}
                          className={`h-8 px-3.5 rounded-xl text-xs font-bold border transition ${
                            brand === b ? 'bg-[#111113] text-white border-[#111113]' : 'bg-white text-gray-700 border-gray-200 hover:border-black'
                          }`}
                        >
                          {b}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="p-5 md:p-7 space-y-6">
                    {/* Bagian 1: Data Pelanggan + Lokasi */}
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                      <div>
                        <label className="text-xs font-bold text-gray-700 mb-1.5 flex items-center justify-between">
                          <span>No. HP / WhatsApp</span>
                          {lookingUpCust && <span className="text-[10px] text-gray-400">Mencari...</span>}
                        </label>
                        <div className="relative">
                          <Phone size={14} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-gray-400" />
                          <input
                            type="tel"
                            value={phone}
                            onChange={(e) => setPhone(e.target.value)}
                            onBlur={() => void handleCustomerLookup('phone')}
                            placeholder="0812xxxxxxxx"
                            className="w-full h-11 pl-9 pr-3 rounded-xl border border-gray-200 text-sm font-semibold focus:outline-none focus:border-black"
                          />
                        </div>
                      </div>

                      <div>
                        <label className="text-xs font-bold text-gray-700 mb-1.5 block">
                          Nama Pelanggan <span className="text-rose-500">*</span>
                        </label>
                        <input
                          type="text"
                          required
                          value={customerName}
                          onChange={(e) => setCustomerName(e.target.value)}
                          placeholder="Nama lengkap pelanggan"
                          className="w-full h-11 px-3.5 rounded-xl border border-gray-200 text-sm font-semibold uppercase focus:outline-none focus:border-black"
                        />
                      </div>

                      <div>
                        <label className="text-xs font-bold text-gray-700 mb-1.5 block">Email (Opsional)</label>
                        <input
                          type="email"
                          value={customerEmail}
                          onChange={(e) => setCustomerEmail(e.target.value)}
                          onBlur={() => void handleCustomerLookup('email')}
                          placeholder="email@pelanggan.com"
                          className="w-full h-11 px-3.5 rounded-xl border border-gray-200 text-sm font-medium focus:outline-none focus:border-black"
                        />
                      </div>
                    </div>

                    {/* Bagian 2: Unit & Lokasi Drop */}
                    <div className="grid grid-cols-1 md:grid-cols-12 gap-4 pt-2 border-t border-gray-100">
                      <div className="md:col-span-5">
                        <label className="text-xs font-bold text-gray-700 mb-1.5 block">
                          Model Produk <span className="text-rose-500">*</span>
                        </label>
                        <ServiceProductAutocomplete
                          required
                          products={masterProducts}
                          value={productName}
                          onChange={handleSelectProduct}
                          placeholder={`Ketik produk ${brand} (cth: SoundLink Flex)...`}
                          inputClassName="w-full h-11 px-3.5 rounded-xl border border-gray-200 text-sm font-semibold bg-white focus:outline-none focus:border-black"
                        />
                      </div>

                      {brand === 'Bose' && (
                        <div className="md:col-span-2">
                          <label className="text-xs font-bold text-gray-700 mb-1.5 block">
                            Kategori <span className="text-rose-500">*</span>
                          </label>
                          <div className="grid grid-cols-2 gap-1.5 h-11">
                            {(['CE', 'PRO'] as const).map((cat) => (
                              <button
                                key={cat}
                                type="button"
                                onClick={() => setProductCategory(cat)}
                                className={`rounded-xl text-xs font-bold border transition ${
                                  productCategory === cat ? 'bg-[#111113] text-white border-[#111113]' : 'bg-white text-gray-700 border-gray-200'
                                }`}
                              >
                                {cat}
                              </button>
                            ))}
                          </div>
                        </div>
                      )}

                      <div className={brand === 'Bose' ? 'md:col-span-3' : 'md:col-span-4'}>
                        <label className="text-xs font-bold text-gray-700 mb-1.5 block">Serial Number (Opsional)</label>
                        <input
                          type="text"
                          value={serialNumber}
                          onChange={(e) => setSerialNumber(e.target.value.toUpperCase())}
                          placeholder="Kosongkan jika pudar"
                          className="w-full h-11 px-3.5 rounded-xl border border-gray-200 text-sm font-mono font-bold uppercase focus:outline-none focus:border-black"
                        />
                      </div>

                      <div className={brand === 'Bose' ? 'md:col-span-2' : 'md:col-span-3'}>
                        <label className="text-xs font-bold text-gray-700 mb-1.5 block">Lokasi Terima</label>
                        <select
                          value={originStoreId}
                          onChange={(e) => setOriginStoreId(e.target.value)}
                          className="w-full h-11 px-3 rounded-xl border border-gray-200 text-xs font-bold bg-white focus:outline-none focus:border-black"
                        >
                          {stores.map((s) => (
                            <option key={s.id} value={s.id}>
                              {s.name || s.id}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>

                    {/* Bagian 3: Keluhan & Kelengkapan Cerdas */}
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-5 pt-2 border-t border-gray-100">
                      <SmartPresetInput
                        label="Keluhan Perangkat"
                        required
                        value={issueText}
                        onChange={setIssueText}
                        presets={activeIssuePresets}
                        onSaveNewPreset={(label) => savePresetToServer('issue', label)}
                        placeholder="Ketik kata mirip (cth: mati, merah, kiri, sember)..."
                        quickChipsCount={8}
                      />

                      <SmartPresetInput
                        label="Kelengkapan yang Ditinggal"
                        value={kelengkapanText}
                        onChange={setKelengkapanText}
                        presets={accessoryPresets}
                        allowAppend
                        onSaveNewPreset={(label) => savePresetToServer('accessory', label)}
                        placeholder="Pilih atau ketik kelengkapan..."
                        quickChipsCount={7}
                      />
                    </div>

                    {/* Bagian 4: Catatan Kondisi Fisik (Wajib diperiksa saat masuk & keluar) */}
                    <div className="space-y-2 pt-2 border-t border-gray-100">
                      <label className="text-xs font-bold text-gray-700 block">
                        Catatan Kondisi Fisik &amp; Tambahan (Untuk bukti serah terima)
                      </label>
                      <input
                        type="text"
                        value={physicalNotes}
                        onChange={(e) => setPhysicalNotes(e.target.value)}
                        placeholder="Cth: Warna hitam, lecet halus pemakaian di sisi kiri, tanpa retak..."
                        className="w-full h-11 px-3.5 rounded-xl border border-gray-200 text-sm font-medium focus:outline-none focus:border-black"
                      />
                      <div className="flex flex-wrap gap-1.5">
                        {DEFAULT_CONDITION_CHIPS.map((chip) => (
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
                            className="px-2.5 py-1 rounded-lg bg-gray-50 hover:bg-white border border-gray-200 hover:border-black text-[11px] font-semibold text-gray-700 transition"
                          >
                            + {chip}
                          </button>
                        ))}
                      </div>
                    </div>

                    {/* Bagian 5: Garansi Ringkas + Asal Unit */}
                    <div className="pt-2 border-t border-gray-100 flex flex-col md:flex-row md:items-center justify-between gap-4">
                      <div className="space-y-2">
                        <span className="text-xs font-bold text-gray-700 block">Status Garansi</span>
                        <div className="flex flex-wrap gap-1.5">
                          {[
                            { id: 'UNKNOWN' as const, label: 'Non-Garansi / Cek Nanti' },
                            { id: 'OUR_ORDER' as const, label: 'Cek Order Web / Kasir' },
                            { id: 'RECEIPT' as const, label: 'Ada Struk / Nota' },
                          ].map((g) => (
                            <button
                              key={g.id}
                              type="button"
                              onClick={() => setWarrantyMode(g.id)}
                              className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition ${
                                warrantyMode === g.id ? 'bg-[#111113] text-white border-[#111113]' : 'bg-white text-gray-700 border-gray-200 hover:border-black'
                              }`}
                            >
                              {g.label}
                            </button>
                          ))}
                        </div>
                      </div>

                      <div className="space-y-2">
                        <span className="text-xs font-bold text-gray-700 block">Asal Pembelian</span>
                        <div className="flex gap-1.5">
                          {[
                            { id: 'DN' as const, label: 'Resmi Indonesia (DN)' },
                            { id: 'LN' as const, label: 'Luar Negeri (LN)' },
                          ].map((o) => (
                            <button
                              key={o.id}
                              type="button"
                              onClick={() => setUnitOrigin(o.id)}
                              className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition ${
                                unitOrigin === o.id ? 'bg-[#111113] text-white border-[#111113]' : 'bg-white text-gray-700 border-gray-200 hover:border-black'
                              }`}
                            >
                              {o.label}
                            </button>
                          ))}
                        </div>
                      </div>
                    </div>

                    {warrantyMode === 'OUR_ORDER' && (
                      <div className="rounded-2xl bg-gray-50 border border-gray-200 p-4 flex flex-col sm:flex-row gap-2.5 items-stretch sm:items-center">
                        <input
                          type="text"
                          value={orderIdInput}
                          onChange={(e) => setOrderIdInput(e.target.value.toUpperCase())}
                          placeholder="Masukkan Order ID (cth: BOS-2026...)"
                          className="flex-1 h-10 px-3.5 rounded-xl bg-white border border-gray-200 font-mono text-xs font-bold uppercase outline-none focus:border-black"
                        />
                        <button
                          type="button"
                          onClick={handleOrderCheck}
                          className="h-10 px-4 rounded-xl bg-black text-white text-xs font-bold shrink-0"
                        >
                          Cek Garansi Order
                        </button>
                        {warrantyInfo && (
                          <span className={`text-xs font-bold ${warrantyInfo.inWarranty ? 'text-emerald-700' : 'text-amber-700'}`}>
                            {warrantyInfo.found
                              ? warrantyInfo.inWarranty
                                ? '✓ Masih Garansi'
                                : 'Masa Garansi Berakhir'
                              : 'Order tidak ditemukan'}
                          </span>
                        )}
                      </div>
                    )}

                    {warrantyMode === 'RECEIPT' && (
                      <div className="rounded-2xl bg-gray-50 border border-gray-200 p-4 flex flex-wrap gap-3 items-center">
                        <input
                          type="date"
                          value={purchaseDate}
                          onChange={(e) => setPurchaseDate(e.target.value)}
                          max={new Date().toISOString().split('T')[0]}
                          className="h-10 px-3 rounded-xl bg-white border border-gray-200 text-xs font-bold outline-none focus:border-black"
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
                          className="h-10 px-4 rounded-xl bg-white border border-gray-200 hover:border-black text-xs font-bold inline-flex items-center gap-1.5"
                        >
                          <Upload size={14} /> {uploadingReceipt ? 'Mengupload...' : receiptUrl ? '✓ Foto Nota Terupload' : 'Upload Foto Nota (Opsional)'}
                        </button>
                      </div>
                    )}

                    {/* Persetujuan & Submit */}
                    <div className="pt-2 border-t border-gray-100 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                      <label className="flex items-start gap-2.5 cursor-pointer select-none max-w-xl">
                        <input
                          type="checkbox"
                          checked={policyAck}
                          onChange={(e) => setPolicyAck(e.target.checked)}
                          className="accent-black w-4 h-4 mt-0.5 shrink-0"
                        />
                        <span className="text-[11px] text-gray-600 leading-relaxed">
                          Pelanggan sudah diinformasikan ketentuan pengambilan unit ({UNCLAIMED_DAYS} hari).
                        </span>
                      </label>

                      <button
                        type="submit"
                        disabled={submittingIntake}
                        className="h-11 px-6 rounded-xl bg-[#111113] hover:bg-black text-white text-xs sm:text-sm font-bold inline-flex items-center justify-center gap-2 transition active:scale-95 disabled:opacity-50 shrink-0"
                      >
                        {submittingIntake ? <Loader2 size={16} className="animate-spin" /> : <CheckCircle2 size={16} />}
                        <span>Buat Tiket &amp; Cetak Label</span>
                      </button>
                    </div>
                  </div>
                </form>
              )}
            </>
          )}

          {/* ── MODE 2: VERIFIKASI BARANG KELUAR (TANPA GATE BIAYA) ── */}
          {mode === 'dispatch' && (
            <div className="space-y-4">
              {selectedExitTicket ? (
                <section className="bg-white rounded-3xl border border-black/15 p-5 md:p-7 shadow-sm space-y-5">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-mono text-xs font-black text-black">{selectedExitTicket.id}</span>
                        <span className="px-2.5 py-0.5 rounded-full bg-gray-100 text-gray-800 text-[11px] font-bold">
                          {selectedExitTicket.status}
                        </span>
                        {selectedExitTicket.trackingPin && (
                          <span className="px-2.5 py-0.5 rounded-full bg-black/5 font-mono text-[11px] font-bold">
                            PIN {selectedExitTicket.trackingPin}
                          </span>
                        )}
                      </div>
                      <h3 className="text-lg font-black text-[#111113] mt-1">{selectedExitTicket.productName || '-'}</h3>
                      <p className="text-xs text-gray-600">
                        Pelanggan: <strong>{selectedExitTicket.userName || selectedExitTicket.guestName || '-'}</strong> · {selectedExitTicket.phone || '-'}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setSelectedExitTicket(null)}
                      className="h-8 px-3 rounded-xl border border-gray-200 text-xs font-bold text-gray-600 hover:text-black"
                    >
                      Pilih Unit Lain
                    </button>
                  </div>

                  {/* LAMPU STATUS KESIAPAN TIKET */}
                  {BLOCKED_EXIT_STATUSES.has(selectedExitTicket.status) ? (
                    <div className="rounded-2xl bg-rose-50 border-2 border-rose-300 p-4 flex items-start gap-3">
                      <AlertTriangle size={20} className="text-rose-600 shrink-0 mt-0.5" />
                      <div className="space-y-1 text-xs text-rose-900">
                        <p className="font-black text-sm text-rose-700">
                          DITAHAN — Status di Aplikasi Belum Selesai!
                        </p>
                        <p>
                          Saat ini tiket masih berstatus <strong>{selectedExitTicket.status}</strong>
                          {selectedExitTicket.agentName ? ` (dipegang oleh Teknisi: ${selectedExitTicket.agentName})` : ''}.
                        </p>
                        <p className="text-rose-700 font-semibold">
                          Minta Teknisi klik &ldquo;Beres / Completed&rdquo; atau minta After Sales menyelesaikan status tiket terlebih dahulu sebelum barang diserahkan / dikirim.
                        </p>
                      </div>
                    </div>
                  ) : (
                    <div className="rounded-2xl bg-emerald-50 border border-emerald-200 p-4 flex items-start gap-3">
                      <CheckCircle2 size={20} className="text-emerald-600 shrink-0 mt-0.5" />
                      <div className="text-xs text-emerald-900">
                        <p className="font-black text-sm text-emerald-800">Status Sistem SIAP KELUAR ({selectedExitTicket.status})</p>
                        <p className="mt-0.5">Tiket sudah beres di aplikasi. Silakan periksa kelengkapan fisik di bawah sebelum serah terima.</p>
                      </div>
                    </div>
                  )}

                  {/* CHECKLIST KELENGKAPAN & FISIK */}
                  <div className="rounded-2xl bg-[#FAFAFA] border border-gray-200 p-4 space-y-3">
                    <div>
                      <p className="text-[11px] font-bold uppercase tracking-wider text-gray-400">Kelengkapan &amp; Catatan Masuk</p>
                      <p className="text-sm font-black text-black mt-0.5">{selectedExitTicket.kelengkapan || 'Tidak tercatat'}</p>
                      {selectedExitTicket.physicalNotes && (
                        <p className="text-xs text-gray-600 mt-1">Catatan fisik: {selectedExitTicket.physicalNotes}</p>
                      )}
                    </div>
                    <label className="flex items-center gap-2.5 pt-2 border-t border-gray-200 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={physicalChecked}
                        onChange={(e) => setPhysicalChecked(e.target.checked)}
                        className="accent-black w-4 h-4 shrink-0"
                      />
                      <span className="text-xs font-bold text-[#111113]">
                        Saya telah memeriksa fisik unit, SN, dan seluruh kelengkapan cocok sebelum barang keluar
                      </span>
                    </label>
                  </div>

                  {/* TUJUAN KELUAR (TANPA BLOKIR BIAYA) */}
                  {!BLOCKED_EXIT_STATUSES.has(selectedExitTicket.status) && (
                    <div className="space-y-4">
                      <div>
                        <p className="text-xs font-bold text-gray-700 mb-2">Tujuan Barang Keluar</p>
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                          {[
                            { id: 'CUSTOMER' as const, label: 'Serahkan ke Pelanggan (Selesai / Closed)' },
                            { id: 'SHIP_STORE' as const, label: 'Kirim ke Toko Cabang' },
                            { id: 'SHIP_CUSTOMER' as const, label: 'Kirim via Kurir ke Pelanggan' },
                          ].map((opt) => (
                            <button
                              key={opt.id}
                              type="button"
                              onClick={() => setExitMethod(opt.id)}
                              className={`p-3 rounded-xl border text-xs font-bold text-left transition ${
                                exitMethod === opt.id
                                  ? 'bg-[#111113] text-white border-[#111113]'
                                  : 'bg-white text-gray-700 border-gray-200 hover:border-black'
                              }`}
                            >
                              {opt.label}
                            </button>
                          ))}
                        </div>
                      </div>

                      {/* Info tagihan KHUSUS SAAT SERAH TERIMA KE CUSTOMER (Informatif, TIDAK memblokir) */}
                      {exitMethod === 'CUSTOMER' && (() => {
                        const bill = Number(selectedExitTicket.totalCost || selectedExitTicket.repairCost || selectedExitTicket.cancelFee || 0);
                        if (bill <= 0 && !selectedExitTicket.paymentConfirmed) return null;
                        return (
                          <div className="rounded-2xl bg-amber-50/70 border border-amber-200 p-4 space-y-2.5">
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-xs font-bold text-amber-900">Info Tagihan Serah Terima Customer</span>
                              <span className="text-sm font-black text-black">
                                {bill > 0 ? `Rp ${Math.round(bill).toLocaleString('id-ID')}` : 'Gratis / Garansi'}
                              </span>
                            </div>
                            {selectedExitTicket.paymentConfirmed ? (
                              <p className="text-xs font-bold text-emerald-700">✓ Status bayar tercatat: LUNAS</p>
                            ) : (
                              <div className="flex flex-wrap gap-1.5">
                                {[
                                  { id: 'CASH' as const, label: 'Pelanggan Bayar Cash di Meja' },
                                  { id: 'TRANSFER' as const, label: 'Pelanggan Transfer (Cek Mutasi)' },
                                  { id: 'NONE' as const, label: 'Serahkan Tanpa Catat Bayar di Sini' },
                                ].map((pOpt) => (
                                  <button
                                    key={pOpt.id}
                                    type="button"
                                    onClick={() => setHandoverPaymentNote(pOpt.id)}
                                    className={`px-2.5 py-1.5 rounded-lg text-[11px] font-bold border transition ${
                                      handoverPaymentNote === pOpt.id
                                        ? 'bg-black text-white border-black'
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
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                          <input
                            type="text"
                            value={courierInput}
                            onChange={(e) => setCourierInput(e.target.value)}
                            placeholder="Nama Kurir / Ekspedisi (opsional)"
                            className="h-10 px-3.5 rounded-xl border border-gray-200 text-xs font-semibold outline-none focus:border-black"
                          />
                          <input
                            type="text"
                            value={resiInput}
                            onChange={(e) => setResiInput(e.target.value)}
                            placeholder="Nomor Resi / Keterangan (opsional)"
                            className="h-10 px-3.5 rounded-xl border border-gray-200 text-xs font-mono font-bold outline-none focus:border-black"
                          />
                        </div>
                      )}

                      <div className="flex flex-col sm:flex-row justify-end gap-2.5 pt-2">
                        <button
                          type="button"
                          disabled={submittingExit || !physicalChecked}
                          onClick={handleConfirmExit}
                          className="h-11 px-6 rounded-xl bg-[#111113] hover:bg-black text-white text-xs font-bold inline-flex items-center justify-center gap-2 transition disabled:opacity-40"
                        >
                          {submittingExit ? <Loader2 size={15} className="animate-spin" /> : <UserCheck size={15} />}
                          <span>Sahkan Barang Keluar &amp; Catat Verifikator</span>
                        </button>
                      </div>
                    </div>
                  )}
                </section>
              ) : (
                <section className="space-y-3">
                  <div className="bg-white rounded-2xl border border-gray-200 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div>
                      <h3 className="text-sm font-black text-[#111113]">Pilih atau Scan Unit yang Akan Keluar</h3>
                      <p className="text-xs text-gray-500">
                        Menampilkan unit yang siap keluar. Gunakan kotak cari di atas untuk mengecek tiket apa pun termasuk yang masih di teknisi.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={onOpenScanner}
                      className="h-9 px-3.5 rounded-xl bg-[#111113] text-white text-xs font-bold inline-flex items-center gap-1.5 shrink-0"
                    >
                      <QrCode size={14} /> Scan Stiker Unit
                    </button>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                    {(globalQuery.trim() ? localMatchedTickets : readyToExitList).slice(0, 30).map((t) => {
                      const blocked = BLOCKED_EXIT_STATUSES.has(t.status);
                      return (
                        <button
                          key={t.id}
                          type="button"
                          onClick={() => openExitVerification(t)}
                          className={`text-left rounded-2xl border p-4 transition flex items-center justify-between gap-3 ${
                            blocked
                              ? 'bg-rose-50/70 border-rose-200 hover:border-rose-400'
                              : 'bg-white border-gray-200 hover:border-black'
                          }`}
                        >
                          <div className="min-w-0">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="font-mono text-[11px] font-black text-gray-500">{t.id}</span>
                              <span
                                className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                                  blocked ? 'bg-rose-100 text-rose-700' : 'bg-emerald-100 text-emerald-800'
                                }`}
                              >
                                {t.status}
                              </span>
                            </div>
                            <p className="text-sm font-bold text-[#111113] truncate mt-1">{t.productName || '-'}</p>
                            <p className="text-xs text-gray-500 truncate">
                              {t.userName || t.guestName || 'Pelanggan'} · {t.kelengkapan || '-'}
                            </p>
                          </div>
                          <ArrowRight size={16} className="text-gray-400 shrink-0" />
                        </button>
                      );
                    })}
                  </div>
                </section>
              )}
            </div>
          )}

          {/* ── MODE 4: PENCARIAN / CEK TIKET ── */}
          {mode === 'lookup' && (
            <section className="space-y-2.5">
              <div className="flex items-center justify-between px-1">
                <h3 className="text-xs font-black uppercase tracking-wider text-gray-500">
                  {globalQuery.trim()
                    ? `Hasil Pencarian "${globalQuery.trim()}" (${displayLookupTickets.length})`
                    : `Tiket Aktif Terbaru (${displayLookupTickets.length})`}
                </h3>
              </div>

              {displayLookupTickets.length === 0 ? (
                <div className="bg-white rounded-2xl border border-gray-200 p-10 text-center space-y-2">
                  <Package size={24} className="mx-auto text-gray-300" />
                  <p className="text-xs font-semibold text-gray-500">
                    Tidak ada tiket aktif cocok. Tekan &ldquo;Cari Semua (Termasuk Arsip)&rdquo; untuk mencari tiket yang sudah Closed.
                  </p>
                </div>
              ) : (
                <div className="space-y-2.5">
                  {displayLookupTickets.map((t) => {
                    const isBlocked = BLOCKED_EXIT_STATUSES.has(t.status);
                    return (
                      <div key={t.id} className="bg-white rounded-2xl border border-gray-200 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                        <div className="min-w-0 space-y-1">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="font-mono text-xs font-black text-black">{t.id}</span>
                            {t.trackingPin && (
                              <span className="px-2 py-0.5 rounded-full bg-gray-100 font-mono text-[10px] font-bold text-gray-700">
                                PIN {t.trackingPin}
                              </span>
                            )}
                            <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${isBlocked ? 'bg-amber-100 text-amber-800' : 'bg-emerald-100 text-emerald-800'}`}>
                              {t.status}
                            </span>
                            {t.exitVerifiedName && (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-black text-white text-[10px] font-bold">
                                <PackageCheck size={10} /> Keluar oleh {t.exitVerifiedName}
                              </span>
                            )}
                          </div>
                          <p className="text-sm font-black text-[#111113] truncate">
                            {t.productName || '-'} <span className="font-semibold text-gray-500">· {t.userName || t.guestName || 'Pelanggan'}</span>
                          </p>
                          <p className="text-xs text-gray-500 truncate">
                            {t.phone || '-'} · SN: {t.serialNumber || '-'} · Kelengkapan: {t.kelengkapan || '-'}
                          </p>
                        </div>

                        <div className="flex items-center gap-2 shrink-0 flex-wrap">
                          {t.status !== 'Closed' && t.status !== 'Cancelled' && (
                            <button
                              type="button"
                              onClick={() => openExitVerification(t)}
                              className="h-9 px-3 rounded-xl bg-[#111113] hover:bg-black text-white text-xs font-bold"
                            >
                              Cek / Serahkan
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => window.open(labelUrl(t), '_blank')}
                            className="h-9 px-3 rounded-xl bg-white border border-gray-200 hover:border-black text-xs font-bold text-gray-700 inline-flex items-center gap-1"
                          >
                            <Printer size={13} /> Label
                          </button>
                          {onOpenTicketDetail && (
                            <button
                              type="button"
                              onClick={() => onOpenTicketDetail(t)}
                              className="h-9 px-3 rounded-xl bg-gray-100 hover:bg-gray-200 text-xs font-bold text-gray-800"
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
            </section>
          )}
        </div>
      </div>

      {/* MODAL QR SELF CHECK-IN ON-DEMAND (TAMPILKAN DI LAYAR RESEPSIONIS) */}
      {qrModalOpen && (
        <div className="fixed inset-0 z-[150] bg-black/75 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-[#111113] text-white rounded-3xl max-w-md w-full p-6 md:p-8 text-center space-y-5 border border-white/15 shadow-2xl relative">
            <button
              type="button"
              aria-label="Tutup QR"
              onClick={() => setQrModalOpen(false)}
              className="absolute top-4 right-4 w-9 h-9 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center text-white"
            >
              <X size={17} />
            </button>

            <div>
              <p className="text-[10px] font-black uppercase tracking-[0.2em] text-white/60">
                Bose Service Concierge
              </p>
              <h3 className="text-xl font-black mt-1">Scan QR untuk Self Check-In</h3>
              <p className="text-xs text-white/70 mt-1">
                {currentStoreObj?.name || 'Service Center'} — Arahkan kamera HP pelanggan ke QR ini
              </p>
            </div>

            <div className="bg-white p-5 rounded-2xl inline-block mx-auto shadow-lg">
              <QRCodeSVG value={selfCheckInUrl} size={220} level="M" />
            </div>

            <div className="text-left bg-white/10 rounded-2xl p-4 text-xs space-y-1.5 text-white/85">
              <p><strong>1.</strong> Scan QR dengan kamera HP Anda</p>
              <p><strong>2.</strong> Isi nama, produk, dan keluhan Anda</p>
              <p><strong>3.</strong> Tunjukkan nomor PIN / ID Tiket ke Resepsionis kami</p>
            </div>

            <button
              type="button"
              onClick={() => {
                navigator.clipboard?.writeText(selfCheckInUrl);
                toast.success('Link Self Check-In disalin.');
              }}
              className="w-full h-10 rounded-xl bg-white text-black text-xs font-bold inline-flex items-center justify-center gap-1.5 hover:bg-gray-100"
            >
              <Copy size={13} /> Salin Link Check-In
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
    </div>
  );
}
