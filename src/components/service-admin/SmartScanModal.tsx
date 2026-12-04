"use client";

import { useCallback, useEffect, useRef, useState } from 'react';
import jsQR from 'jsqr';
import { addDoc, collection, doc, getDoc, getDocs, limit, query, serverTimestamp, updateDoc, where } from 'firebase/firestore';
import { auth, db } from '@/lib/firebase';
import {
  Camera, CheckCircle2, ExternalLink, Flashlight, FlashlightOff,
  Loader2, MessageSquare, PackageCheck, Printer, QrCode, RefreshCw,
  Search, ShoppingBag, Truck, Wrench, X,
} from 'lucide-react';
import toast from 'react-hot-toast';
import { buildWaitingTimeFields } from '@/lib/ticketTiming';
import { getServiceAccess } from '@/lib/adminNav';
import { canOverrideTechOwnership } from '@/lib/serviceRoles';
import { isPartApprovalPending, type PartTag } from '@/lib/partApproval';
import { executeTechQuickFinish } from '@/lib/techQuickFinish';
import { buildHandoffSignal } from '@/lib/ticketHandoff';
import { resolveReadyTargetForTicket } from '@/lib/techOutcome';
import { labelUrl } from '@/lib/serviceHandover';
import { transitionTicketStatus } from '@/lib/ticketOps';
import { policyConfirmationFields } from '@/lib/ticketTransitionFields';

interface ScanTicketRecord {
  id: string;
  status: string;
  productName?: string;
  userName?: string;
  guestName?: string;
  trackingPin?: string;
  serialNumber?: string;
  legacyInvoiceNumber?: string;
  issueSummary?: string;
  agentEmail?: string;
  agentName?: string;
  techNotes?: string;
  assignedTechName?: string;
  location?: string;
  originStoreId?: string;
  createdByStoreId?: string;
  partApprovalPending?: boolean;
  partApproval?: { status?: string; items?: PartTag[] };
  neededSpareparts?: PartTag[];
  [key: string]: unknown;
}

interface ScanOrderRecord {
  id: string;
  orderNumber?: string;
  customerName?: string;
  shippingAddress?: { name?: string };
  userEmail?: string;
  status?: string;
  paymentStatus?: string;
  total?: number;
  totalAmount?: number;
  items?: unknown[];
  [key: string]: unknown;
}

interface ScanAgentRecord {
  email?: string;
  uid?: string;
  name?: string;
  role?: string;
  [key: string]: unknown;
}

interface SmartScanModalProps {
  isOpen: boolean;
  onClose: () => void;
  agent: ScanAgentRecord | null | undefined;
  tickets: ScanTicketRecord[];
  onOpenTicketProcess: (ticket: ScanTicketRecord) => void;
  onOpenChat?: (ticket: ScanTicketRecord) => void;
  onNavigateTab?: (tab: string) => void;
  onVerifyExitInReception?: (ticket: ScanTicketRecord) => void;
}

type ScanMatch =
  | { kind: 'ticket'; data: ScanTicketRecord }
  | { kind: 'order'; data: ScanOrderRecord };

type ParsedScan = {
  raw: string;
  code: string;
  pin?: string;
  ticketParam?: string;
  isOrderHint: boolean;
};

function parseScannedCode(rawInput: string): ParsedScan {
  const raw = rawInput.trim();
  let code = raw;
  let pin: string | undefined;
  let ticketParam: string | undefined;

  if (/^https?:\/\//i.test(raw) || raw.includes('?') || raw.startsWith('/')) {
    try {
      const normalizedUrl = raw.startsWith('http') ? raw : `https://bose.id/${raw.replace(/^\/+/, '')}`;
      const url = new URL(normalizedUrl);
      const qPin = url.searchParams.get('pin');
      const qTicket = url.searchParams.get('ticketId') || url.searchParams.get('ticket') || url.searchParams.get('id');
      const pathMatch = url.pathname.match(/\/(?:serah-terima|service-batch)\/([^/]+)/i);
      const pathToken = pathMatch?.[1] ? decodeURIComponent(pathMatch[1]).trim() : undefined;
      if (qPin) pin = qPin.trim();
      if (qTicket || pathToken) ticketParam = (qTicket || pathToken)?.trim();
      code = qTicket || qPin || pathToken || raw;
    } catch {
      // Fallback ke raw string jika URL tidak valid
    }
  }

  return {
    raw,
    code: code.trim(),
    pin,
    ticketParam,
    isOrderHint: /^ORD[-_]?/i.test(code.trim()),
  };
}

export default function SmartScanModal({
  isOpen,
  onClose,
  agent,
  tickets,
  onOpenTicketProcess,
  onOpenChat,
  onNavigateTab,
  onVerifyExitInReception,
}: SmartScanModalProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef<number | null>(null);
  const lastScanTickRef = useRef<number>(0);

  const [manualInput, setManualInput] = useState('');
  const [camError, setCamError] = useState<string | null>(null);
  const [camReady, setCamReady] = useState(false);
  const [torchOn, setTorchOn] = useState(false);
  const [torchSupported, setTorchSupported] = useState(false);
  const [searching, setSearching] = useState(false);
  const [actionBusy, setActionBusy] = useState(false);
  const [lastScannedRaw, setLastScannedRaw] = useState('');
  const [scanResult, setScanResult] = useState<ScanMatch | null>(null);
  const [notFoundText, setNotFoundText] = useState<string | null>(null);
  const [scanPause, setScanPause] = useState(false);
  const [stores, setStores] = useState<Array<{ id: string; name?: string; isServiceCenter?: boolean }>>([]);

  const access = getServiceAccess(agent);
  const isTechSupervisor = canOverrideTechOwnership(agent);
  const actorName = String(agent?.name || agent?.email || 'Staf');

  const releaseMediaStreams = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        track.stop();
      }
      streamRef.current = null;
    }
  }, []);

  const stopCamera = useCallback(() => {
    releaseMediaStreams();
    setCamReady(false);
    setTorchOn(false);
  }, [releaseMediaStreams]);

  useEffect(() => {
    if (!isOpen) return;
    let active = true;
    getDocs(collection(db, 'stores'))
      .then((snap) => {
        if (active) setStores(snap.docs.map((d) => ({ id: d.id, ...(d.data() as { name?: string; isServiceCenter?: boolean }) })));
      })
      .catch(() => {});
    return () => { active = false; };
  }, [isOpen]);

  const lookupCode = useCallback(async (raw: string) => {
    const parsed = parseScannedCode(raw);
    if (!parsed.code && !parsed.pin) return;

    setSearching(true);
    setNotFoundText(null);
    setLastScannedRaw(raw.trim());

    try {
      const upper = parsed.code.toUpperCase();
      const targetId = parsed.ticketParam || parsed.code;

      // 1. Cek daftar order web jika diawali ORD-
      if (parsed.isOrderHint) {
        const directOrder = await getDoc(doc(db, 'orders', parsed.code));
        if (directOrder.exists()) {
          setScanResult({ kind: 'order', data: { id: directOrder.id, ...directOrder.data() } });
          setScanPause(true);
          return;
        }
        const byOrderNo = await getDocs(query(collection(db, 'orders'), where('orderNumber', '==', upper), limit(1)));
        if (!byOrderNo.empty) {
          const d = byOrderNo.docs[0];
          setScanResult({ kind: 'order', data: { id: d.id, ...d.data() } });
          setScanPause(true);
          return;
        }
      }

      // 2. Cek tiket aktif di memori (instan)
      const localMatch = tickets.find((t) =>
        t.id.toUpperCase() === targetId.toUpperCase() ||
        t.id.toUpperCase() === upper ||
        (parsed.pin && String(t.trackingPin || '').toUpperCase() === parsed.pin.toUpperCase()) ||
        String(t.trackingPin || '').toUpperCase() === upper ||
        String(t.serialNumber || '').toUpperCase() === upper ||
        String(t.legacyInvoiceNumber || '').toUpperCase() === upper
      );
      if (localMatch) {
        setScanResult({ kind: 'ticket', data: localMatch });
        setScanPause(true);
        return;
      }

      // 3. Cek Firestore tickets (ID -> PIN -> SN -> Invoice)
      const directTicket = await getDoc(doc(db, 'tickets', targetId));
      if (directTicket.exists()) {
        setScanResult({ kind: 'ticket', data: { id: directTicket.id, ...(directTicket.data() as Record<string, unknown>) } as ScanTicketRecord });
        setScanPause(true);
        return;
      }

      const pinQueryValue = parsed.pin || parsed.code;
      const byPin = await getDocs(query(collection(db, 'tickets'), where('trackingPin', '==', pinQueryValue), limit(1)));
      if (!byPin.empty) {
        const d = byPin.docs[0];
        setScanResult({ kind: 'ticket', data: { id: d.id, ...(d.data() as Record<string, unknown>) } as ScanTicketRecord });
        setScanPause(true);
        return;
      }

      const bySn = await getDocs(query(collection(db, 'tickets'), where('serialNumber', '==', upper), limit(1)));
      if (!bySn.empty) {
        const d = bySn.docs[0];
        setScanResult({ kind: 'ticket', data: { id: d.id, ...(d.data() as Record<string, unknown>) } as ScanTicketRecord });
        setScanPause(true);
        return;
      }

      const byInv = await getDocs(query(collection(db, 'tickets'), where('legacyInvoiceNumber', '==', parsed.code), limit(1)));
      if (!byInv.empty) {
        const d = byInv.docs[0];
        setScanResult({ kind: 'ticket', data: { id: d.id, ...(d.data() as Record<string, unknown>) } as ScanTicketRecord });
        setScanPause(true);
        return;
      }

      const byBatch = await getDocs(query(collection(db, 'tickets'), where('batchId', '==', targetId), limit(1)));
      if (!byBatch.empty) {
        const d = byBatch.docs[0];
        setScanResult({ kind: 'ticket', data: { id: d.id, ...(d.data() as Record<string, unknown>) } as ScanTicketRecord });
        setScanPause(true);
        return;
      }

      // 4. Fallback cek orders kalau tanpa prefix ORD-
      const directOrderFallback = await getDoc(doc(db, 'orders', parsed.code));
      if (directOrderFallback.exists()) {
        setScanResult({ kind: 'order', data: { id: directOrderFallback.id, ...directOrderFallback.data() } });
        setScanPause(true);
        return;
      }

      setScanResult(null);
      setNotFoundText(`Kode "${parsed.code}" tidak cocok dengan Tiket Service maupun Order Web.`);
    } catch (err) {
      console.error('Scan lookup error:', err);
      toast.error('Gagal mencari data di database.');
    } finally {
      setSearching(false);
    }
  }, [tickets]);

  useEffect(() => {
    if (!isOpen || scanPause) {
      releaseMediaStreams();
      return;
    }

    let cancelled = false;
    let barcodeDetector: { detect: (source: HTMLCanvasElement) => Promise<Array<{ rawValue?: string }>> } | null = null;
    if (typeof window !== 'undefined' && 'BarcodeDetector' in window) {
      try {
        const BD = (window as unknown as { BarcodeDetector: new (opts: { formats: string[] }) => typeof barcodeDetector }).BarcodeDetector;
        barcodeDetector = new BD({ formats: ['qr_code', 'code_128', 'code_39', 'ean_13', 'ean_8'] });
      } catch {
        barcodeDetector = null;
      }
    }

    async function startCamera() {
      if (!navigator?.mediaDevices?.getUserMedia) {
        setCamError('Browser ini tidak mendukung akses kamera langsung. Gunakan kolom ketik / scan fisik di bawah.');
        return;
      }
      try {
        setCamError(null);
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } },
          audio: false,
        });
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;
        const track = stream.getVideoTracks()[0];
        const caps = track?.getCapabilities?.() as { torch?: boolean } | undefined;
        setTorchSupported(Boolean(caps?.torch));

        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play();
          if (!cancelled) setCamReady(true);
        }

        const tick = async (ts: number) => {
          if (cancelled) return;
          if (ts - lastScanTickRef.current >= 160 && videoRef.current && canvasRef.current) {
            lastScanTickRef.current = ts;
            const video = videoRef.current;
            const canvas = canvasRef.current;
            if (video.readyState >= 2 && video.videoWidth > 0 && video.videoHeight > 0) {
              canvas.width = video.videoWidth;
              canvas.height = video.videoHeight;
              const ctx = canvas.getContext('2d', { willReadFrequently: true });
              if (ctx) {
                ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
                const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
                const qr = jsQR(imgData.data, imgData.width, imgData.height, { inversionAttempts: 'dontInvert' });
                if (qr?.data) {
                  void lookupCode(qr.data);
                  return;
                }
                if (barcodeDetector) {
                  try {
                    const detected = await barcodeDetector.detect(canvas);
                    const hit = detected.find((d) => d.rawValue)?.rawValue;
                    if (hit) {
                      void lookupCode(hit);
                      return;
                    }
                  } catch {
                    // Abaikan error frame BarcodeDetector
                  }
                }
              }
            }
          }
          rafRef.current = requestAnimationFrame(tick);
        };
        rafRef.current = requestAnimationFrame(tick);
      } catch {
        if (!cancelled) {
          setCamError('Izin kamera ditolak atau kamera tidak ditemukan. Gunakan input manual / scanner fisik di bawah.');
        }
      }
    }

    void startCamera();
    return () => {
      cancelled = true;
      releaseMediaStreams();
    };
  }, [isOpen, scanPause, lookupCode, releaseMediaStreams]);

  const toggleTorch = async () => {
    const track = streamRef.current?.getVideoTracks()?.[0];
    if (!track) return;
    try {
      const next = !torchOn;
      await track.applyConstraints({ advanced: [{ torch: next }] as unknown as MediaTrackConstraintSet[] });
      setTorchOn(next);
    } catch {
      toast.error('Flashlight tidak didukung perangkat ini.');
    }
  };

  const resetScanner = () => {
    setCamReady(false);
    setTorchOn(false);
    setScanResult(null);
    setNotFoundText(null);
    setLastScannedRaw('');
    setScanPause(false);
  };

  const refreshTicketDoc = async (ticketId: string) => {
    const snap = await getDoc(doc(db, 'tickets', ticketId));
    if (snap.exists()) {
      setScanResult({ kind: 'ticket', data: { id: snap.id, ...(snap.data() as Record<string, unknown>) } as ScanTicketRecord });
    }
  };

  // ── AKSI CEPAT ROLE-AWARE ──
  const handleTechTakeAndCheck = async (ticket: ScanTicketRecord) => {
    setActionBusy(true);
    try {
      const techEmail = agent?.email || agent?.uid || 'tech';
      await updateDoc(doc(db, 'tickets', ticket.id), {
        status: 'On Check',
        agentEmail: techEmail,
        agentName: actorName,
        assignedTechName: actorName,
        updatedAt: serverTimestamp(),
        ...buildHandoffSignal({ target: 'TECH', byRole: 'TECH', byName: actorName, note: 'Diambil via Smart Scan', timestampValue: serverTimestamp() }),
      });
      await addDoc(collection(db, `tickets/${ticket.id}/logs`), {
        text: `Unit di-scan & mulai dicek oleh ${actorName} (On Check).`,
        createdAt: serverTimestamp(),
      });
      toast.success('Unit masuk ke meja kerja Anda (On Check)');
      await refreshTicketDoc(ticket.id);
    } catch {
      toast.error('Gagal mengambil unit.');
    } finally {
      setActionBusy(false);
    }
  };

  const handleTechStartRepair = async (ticket: ScanTicketRecord) => {
    setActionBusy(true);
    try {
      await updateDoc(doc(db, 'tickets', ticket.id), {
        status: 'In Repair',
        updatedAt: serverTimestamp(),
        ...buildWaitingTimeFields(ticket, 'In Repair'),
        ...buildHandoffSignal({ target: 'TECH', byRole: 'TECH', byName: actorName, note: 'Mulai perbaikan via Smart Scan', timestampValue: serverTimestamp() }),
      });
      await addDoc(collection(db, `tickets/${ticket.id}/logs`), {
        text: `Perbaikan dimulai via Smart Scan oleh ${actorName} (In Repair).`,
        createdAt: serverTimestamp(),
      });
      toast.success('Status diubah ke In Repair');
      await refreshTicketDoc(ticket.id);
    } catch {
      toast.error('Gagal mengubah status.');
    } finally {
      setActionBusy(false);
    }
  };

  const handleQuickFinishFromScan = async (ticket: ScanTicketRecord, preset: 'NORMAL' | 'WARRANTY' | 'NFF') => {
    setActionBusy(true);
    try {
      const res = await executeTechQuickFinish({ ticket, agent, preset });
      if (res.ok) await refreshTicketDoc(ticket.id);
    } finally {
      setActionBusy(false);
    }
  };

  const handleReceiveAtCenter = async (ticket: ScanTicketRecord) => {
    setActionBusy(true);
    try {
      const ok = await transitionTicketStatus({
        ticket,
        action: 'In Queue',
        agent,
        autoMessage: `📦 Halo ${ticket.userName || ticket.guestName || 'Pelanggan'}! Perangkat Anda (${ticket.productName || ticket.id}) telah tiba di Service Center dan masuk antrean pengecekan teknisi.`,
        extraFields: {
          arrivedAtCenterAt: serverTimestamp(),
          unreadAdmin: false,
          ...(!ticket.unclaimedPolicyAccepted ? policyConfirmationFields(agent) : {}),
        },
        stores,
      });
      if (ok) {
        await refreshTicketDoc(ticket.id);
      }
    } finally {
      setActionBusy(false);
    }
  };

  const handleMoveToReady = async (ticket: ScanTicketRecord) => {
    setActionBusy(true);
    try {
      const { readyStatus, fromBranch, storeName } = resolveReadyTargetForTicket(ticket, stores);
      await updateDoc(doc(db, 'tickets', ticket.id), {
        status: readyStatus,
        updatedAt: serverTimestamp(),
        ...(readyStatus === 'Ready to Pickup' ? { readyAt: serverTimestamp(), readyStatus } : {}),
        unreadAdmin: false,
        ...buildHandoffSignal({
          target: 'ADMIN',
          byRole: 'ADMIN',
          byName: actorName,
          note: fromBranch ? `Siap kirim ke ${storeName}` : 'Siap diambil pelanggan',
          timestampValue: serverTimestamp(),
        }),
      });
      await addDoc(collection(db, `tickets/${ticket.id}/logs`), {
        text: `Pindah dari ${ticket.status} → ${readyStatus} via Smart Scan oleh ${actorName}.`,
        createdAt: serverTimestamp(),
      });
      toast.success(`Status diubah menjadi ${readyStatus}`);
      await refreshTicketDoc(ticket.id);
    } catch {
      toast.error('Gagal memindahkan status.');
    } finally {
      setActionBusy(false);
    }
  };

  const handleWarehouseApprovePart = async (ticket: ScanTicketRecord) => {
    setActionBusy(true);
    try {
      const token = await auth.currentUser?.getIdToken();
      if (!token) throw new Error('Token tidak valid');
      const res = await fetch('/api/sparepart/approve', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ kind: 'ticket', id: ticket.id, action: 'approve' }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error || 'Gagal ACC sparepart');
      }
      toast.success('Sparepart di-ACC Warehouse & stok terpotong!');
      await refreshTicketDoc(ticket.id);
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : 'Gagal ACC sparepart.');
    } finally {
      setActionBusy(false);
    }
  };

  if (!isOpen) return null;

  const ticket = scanResult?.kind === 'ticket' ? scanResult.data : null;
  const order = scanResult?.kind === 'order' ? scanResult.data : null;
  const myIdentity = agent?.email || agent?.uid;
  const canActAsTech = Boolean(access.techAccess || isTechSupervisor);
  const canManageTechTicket = Boolean(
    ticket && (isTechSupervisor || !ticket.agentEmail || ticket.agentEmail === myIdentity)
  );
  const showWarehouseAction = Boolean(ticket && access.canAccessSparepartApproval && isPartApprovalPending(ticket));

  return (
    <div className="fixed inset-0 z-[150] bg-black/75 backdrop-blur-xs flex items-end md:items-center justify-center md:p-4">
      <div className="bg-white w-full max-w-xl rounded-3xl max-md:rounded-b-none max-h-[92dvh] flex flex-col shadow-2xl overflow-hidden border border-gray-200">
        {/* Header */}
        <div className="px-5 py-4 border-b border-gray-100 flex items-center justify-between gap-3 shrink-0 bg-white">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-black text-white flex items-center justify-center shrink-0">
              <QrCode size={18} />
            </div>
            <div>
              <h2 className="text-sm font-black text-black">Smart Scan QR / Barcode</h2>
              <p className="text-[11px] text-gray-500">
                Aksi otomatis menyesuaikan akun: <strong>{agent?.role || 'STAFF'}</strong> ({actorName})
              </p>
            </div>
          </div>
          <button
            type="button"
            aria-label="Tutup Scanner"
            onClick={() => { stopCamera(); onClose(); }}
            className="w-9 h-9 rounded-xl text-gray-400 hover:text-black hover:bg-gray-100 flex items-center justify-center"
          >
            <X size={18} />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-4 custom-scrollbar bg-[#F8FAFC]">
          {/* Viewport Kamera / State Pause */}
          {!scanPause ? (
            <div className="relative rounded-2xl overflow-hidden bg-black aspect-[4/3] flex items-center justify-center border border-gray-200">
              <video ref={videoRef} playsInline muted className="w-full h-full object-cover" />
              <canvas ref={canvasRef} className="hidden" />
              {camReady && (
                <div className="absolute inset-0 pointer-events-none flex items-center justify-center">
                  <div className="w-52 h-52 rounded-2xl border-2 border-white/80 shadow-[0_0_0_9999px_rgba(0,0,0,0.35)]" />
                </div>
              )}
              {!camReady && !camError && (
                <div className="absolute inset-0 flex flex-col items-center justify-center text-white/80 gap-2">
                  <Loader2 size={24} className="animate-spin" />
                  <p className="text-xs font-semibold">Menyalakan kamera...</p>
                </div>
              )}
              {camError && (
                <div className="absolute inset-0 flex flex-col items-center justify-center p-6 text-center bg-zinc-900 text-zinc-200 gap-2">
                  <Camera size={28} className="text-zinc-400" />
                  <p className="text-xs leading-relaxed">{camError}</p>
                </div>
              )}
              {torchSupported && camReady && (
                <button
                  type="button"
                  onClick={toggleTorch}
                  className="absolute bottom-3 right-3 px-3 py-2 rounded-xl bg-black/70 text-white text-xs font-bold flex items-center gap-1.5 backdrop-blur-xs"
                >
                  {torchOn ? <FlashlightOff size={14} /> : <Flashlight size={14} />}
                  <span>{torchOn ? 'Matikan Lampu' : 'Lampu'}</span>
                </button>
              )}
            </div>
          ) : (
            <div className="flex items-center justify-between gap-2 bg-white border border-gray-200 rounded-2xl px-4 py-2.5">
              <div className="text-xs text-gray-600 truncate">
                Hasil scan: <strong className="font-mono text-black">{lastScannedRaw}</strong>
              </div>
              <button
                type="button"
                onClick={resetScanner}
                className="px-3 py-1.5 rounded-xl bg-black text-white text-xs font-bold flex items-center gap-1.5 shrink-0"
              >
                <RefreshCw size={12} /> Scan Ulang
              </button>
            </div>
          )}

          {/* Input Manual / Scanner USB */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void lookupCode(manualInput);
            }}
            className="flex items-center gap-2"
          >
            <div className="relative flex-1">
              <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
              <input
                type="text"
                value={manualInput}
                onChange={(e) => setManualInput(e.target.value)}
                placeholder="Ketik Ticket ID, PIN, SN, atau ORD-..."
                className="w-full h-10 pl-9 pr-3 rounded-xl bg-white border border-gray-200 text-xs font-bold outline-none focus:border-black"
              />
            </div>
            <button
              type="submit"
              disabled={searching || !manualInput.trim()}
              className="h-10 px-4 rounded-xl bg-black text-white text-xs font-bold disabled:opacity-40"
            >
              {searching ? 'Mencari...' : 'Cari'}
            </button>
          </form>

          {notFoundText && (
            <div className="rounded-2xl bg-rose-50 border border-rose-200 p-4 text-xs text-rose-800 font-semibold">
              {notFoundText}
            </div>
          )}

          {/* HASIL TIKET SERVICE */}
          {ticket && (
            <div className="bg-white rounded-2xl border border-gray-200 p-4 space-y-4 shadow-xs">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-mono text-xs font-black text-black">#{ticket.id}</span>
                    <span className="px-2.5 py-0.5 rounded-full bg-black text-white text-[10px] font-bold">
                      {ticket.status}
                    </span>
                    {ticket.trackingPin && (
                      <span className="px-2 py-0.5 rounded-full bg-gray-100 text-gray-700 font-mono text-[10px] font-bold">
                        PIN {ticket.trackingPin}
                      </span>
                    )}
                  </div>
                  <h3 className="text-sm font-black text-black mt-1.5">{ticket.productName || 'Perangkat'}</h3>
                  <p className="text-xs text-gray-500">
                    Pelanggan: <strong className="text-gray-800">{ticket.userName || ticket.guestName || '-'}</strong>
                    {ticket.serialNumber ? ` · SN: ${ticket.serialNumber}` : ''}
                  </p>
                  {ticket.issueSummary && (
                    <p className="text-xs text-gray-600 mt-1 line-clamp-2 bg-gray-50 p-2 rounded-xl border border-gray-100">
                      {ticket.issueSummary}
                    </p>
                  )}
                  {ticket.agentName && (
                    <p className="text-[11px] text-indigo-700 font-bold mt-1.5">
                      Teknisi ditugaskan: {ticket.agentName}
                    </p>
                  )}
                </div>
              </div>

              {/* AKSI SESUAI ROLE YANG LOGIN */}
              <div className="pt-3 border-t border-gray-100 space-y-2.5">
                <p className="text-[10px] font-black uppercase tracking-wider text-gray-400">
                  Yang Perlu Anda Lakukan ({agent?.role || 'STAF'})
                </p>

                {/* 1. AKSI TEKNISI */}
                {canActAsTech && (
                  <div className="space-y-2">
                    {ticket.status === 'In Queue' && !ticket.agentEmail && (
                      <button
                        type="button"
                        disabled={actionBusy}
                        onClick={() => handleTechTakeAndCheck(ticket)}
                        className="w-full py-2.5 px-4 rounded-xl bg-black hover:bg-gray-800 text-white text-xs font-bold flex items-center justify-center gap-2 transition disabled:opacity-50"
                      >
                        <Wrench size={14} /> Ambil Unit &amp; Mulai Cek (On Check)
                      </button>
                    )}

                    {canManageTechTicket && ['Approved - Ready to Repair', 'Waiting Sparepart'].includes(ticket.status) && !isPartApprovalPending(ticket) && (
                      <button
                        type="button"
                        disabled={actionBusy}
                        onClick={() => handleTechStartRepair(ticket)}
                        className="w-full py-2.5 px-4 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold flex items-center justify-center gap-2 transition disabled:opacity-50"
                      >
                        <Wrench size={14} /> Mulai Perbaikan Sekarang (In Repair)
                      </button>
                    )}

                    {canManageTechTicket && ['On Check', 'Approved - Ready to Repair', 'In Repair'].includes(ticket.status) && (
                      <div className="grid grid-cols-3 gap-1.5">
                        <button
                          type="button"
                          disabled={actionBusy}
                          onClick={() => handleQuickFinishFromScan(ticket, 'NORMAL')}
                          className="py-2.5 px-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold text-center transition disabled:opacity-50"
                        >
                          Beres · Normal
                        </button>
                        <button
                          type="button"
                          disabled={actionBusy}
                          onClick={() => handleQuickFinishFromScan(ticket, 'WARRANTY')}
                          className="py-2.5 px-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-[11px] font-bold text-center transition disabled:opacity-50"
                        >
                          Beres · Garansi
                        </button>
                        <button
                          type="button"
                          disabled={actionBusy}
                          onClick={() => handleQuickFinishFromScan(ticket, 'NFF')}
                          className="py-2.5 px-2 rounded-xl bg-teal-600 hover:bg-teal-700 text-white text-[11px] font-bold text-center transition disabled:opacity-50"
                        >
                          Aman (NFF)
                        </button>
                      </div>
                    )}
                  </div>
                )}

                {/* 2. AKSI WAREHOUSE */}
                {showWarehouseAction && (
                  <div className="rounded-xl bg-amber-50 border border-amber-200 p-3 space-y-2">
                    <p className="text-xs font-bold text-amber-900 flex items-center gap-1.5">
                      <PackageCheck size={14} /> Permintaan Sparepart Menunggu ACC:
                    </p>
                    <p className="text-[11px] text-amber-800">
                      {(ticket.partApproval?.items || ticket.neededSpareparts || [])
                        .map((i) => `${i.name} x${i.qty || 1}`)
                        .join(', ') || 'Lihat rincian sparepart'}
                    </p>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        disabled={actionBusy}
                        onClick={() => handleWarehouseApprovePart(ticket)}
                        className="flex-1 py-2 px-3 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold transition disabled:opacity-50"
                      >
                        ACC &amp; Potong Stok Sekarang
                      </button>
                      {onNavigateTab && (
                        <button
                          type="button"
                          onClick={() => { stopCamera(); onClose(); onNavigateTab('sparepart_approvals'); }}
                          className="py-2 px-3 rounded-xl bg-white border border-amber-300 text-amber-900 text-xs font-bold"
                        >
                          Buka Gudang
                        </button>
                      )}
                    </div>
                  </div>
                )}

                {/* 3. AKSI AFTER SALES / FRONT DESK */}
                {access.frontDesk && (
                  <div className="space-y-2">
                    {['Consultation', 'In Transit to Center', 'Awaiting Device'].includes(ticket.status) && (
                      <button
                        type="button"
                        disabled={actionBusy}
                        onClick={() => handleReceiveAtCenter(ticket)}
                        className="w-full py-2.5 px-4 rounded-xl bg-black hover:bg-gray-800 text-white text-xs font-bold flex items-center justify-center gap-2 transition disabled:opacity-50"
                      >
                        <CheckCircle2 size={14} /> Terima Unit Fisik → In Queue
                      </button>
                    )}

                    {onVerifyExitInReception && access.canAccessReception && (
                      <button
                        type="button"
                        onClick={() => {
                          stopCamera();
                          onClose();
                          onVerifyExitInReception(ticket);
                        }}
                        className="w-full py-2.5 px-4 rounded-xl bg-[#111113] hover:bg-black text-white text-xs font-bold flex items-center justify-center gap-2 transition"
                      >
                        <CheckCircle2 size={14} /> Cek &amp; Verifikasi Keluar (Meja Resepsionis)
                      </button>
                    )}

                    {['Completed', 'Void'].includes(ticket.status) && (
                      <button
                        type="button"
                        disabled={actionBusy}
                        onClick={() => handleMoveToReady(ticket)}
                        className="w-full py-2.5 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center justify-center gap-2 transition disabled:opacity-50"
                      >
                        <Truck size={14} /> Pindahkan ke Siap Ambil / Kirim Cabang
                      </button>
                    )}
                  </div>
                )}

                {/* TOMBOL UNIVERSAL SESUAI IZIN */}
                <div className="grid grid-cols-2 gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      stopCamera();
                      onClose();
                      onOpenTicketProcess(ticket);
                    }}
                    className="py-2.5 px-3 rounded-xl bg-black hover:bg-gray-800 text-white text-xs font-bold flex items-center justify-center gap-1.5"
                  >
                    <ExternalLink size={13} /> Buka Proses Lengkap
                  </button>

                  {onOpenChat && access.isAfterSales && (
                    <button
                      type="button"
                      onClick={() => {
                        stopCamera();
                        onClose();
                        onOpenChat(ticket);
                      }}
                      className="py-2.5 px-3 rounded-xl bg-white border border-gray-200 hover:border-black text-gray-800 text-xs font-bold flex items-center justify-center gap-1.5"
                    >
                      <MessageSquare size={13} /> Buka Chat
                    </button>
                  )}

                  {access.frontDesk && (
                    <button
                      type="button"
                      onClick={() => window.open(labelUrl(ticket), '_blank')}
                      className="col-span-2 py-2 px-3 rounded-xl bg-gray-100 hover:bg-gray-200 text-gray-700 text-xs font-bold flex items-center justify-center gap-1.5"
                    >
                      <Printer size={13} /> Cetak Ulang Stiker QR (40×30mm)
                    </button>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* HASIL WEB ORDER (ORD-...) */}
          {order && (
            <div className="bg-white rounded-2xl border border-gray-200 p-4 space-y-3 shadow-xs">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700 text-[10px] font-black">
                    <ShoppingBag size={11} /> ORDER WEB
                  </span>
                  <h3 className="font-mono text-sm font-black text-black mt-1">{order.orderNumber || order.id}</h3>
                  <p className="text-xs text-gray-600">
                    Pembeli: <strong>{order.customerName || order.shippingAddress?.name || order.userEmail || '-'}</strong>
                  </p>
                </div>
                <span className="px-2.5 py-1 rounded-full bg-black text-white text-[11px] font-bold">
                  {order.status || order.paymentStatus || 'UNKNOWN'}
                </span>
              </div>

              <div className="grid grid-cols-2 gap-2 text-xs bg-gray-50 p-3 rounded-xl border border-gray-100">
                <div>
                  <span className="text-gray-400 block text-[10px] font-bold uppercase">Total</span>
                  <span className="font-black text-black">
                    Rp {Math.round(Number(order.total || order.totalAmount || 0)).toLocaleString('id-ID')}
                  </span>
                </div>
                <div>
                  <span className="text-gray-400 block text-[10px] font-bold uppercase">Jumlah Item</span>
                  <span className="font-bold text-black">
                    {Array.isArray(order.items) ? `${order.items.length} item` : '-'}
                  </span>
                </div>
              </div>

              <a
                href={`/admin9726/orders?search=${encodeURIComponent(order.orderNumber || order.id)}`}
                className="w-full py-2.5 px-4 rounded-xl bg-black hover:bg-gray-800 text-white text-xs font-bold flex items-center justify-center gap-2"
              >
                <ExternalLink size={14} /> Buka Order di Admin Orders
              </a>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
