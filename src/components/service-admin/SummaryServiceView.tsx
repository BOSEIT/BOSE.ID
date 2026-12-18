"use client";

import EnterSearchInput from '@/components/admin/EnterSearchInput';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { auth } from '@/lib/firebase';
import {
  buildSummaryFromTickets,
  getPendingPartReasons,
  inferServiceCategory,
  isSummaryIncludedTicket,
  isTicketWaitingPricing,
  isTicketDone,
  isTicketPendingPart,
  isTicketPendingQueue,
  isTicketWaitingApproval,
  toDateObj,
  type ServiceCategory,
  type ServiceTicketRecord,
} from '@/lib/serviceSummaryMetrics';
import { getTicketSlaMetrics } from '@/lib/slaCheck';
import { isCancelledTicket } from '@/lib/serviceBilling';
import { getWAReminderMessage } from '@/lib/waMessage';
import { normalizePhone } from '@/lib/phone';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Database,
  Info,
  Link2,
  MessageCircle,
  Package,
  RefreshCw,
  Search,
  Users,
  Wrench,
  X,
} from 'lucide-react';

interface SummaryServiceViewProps {
  tickets: ServiceTicketRecord[];
  activeBrandFilter: string;
  onOpenTicket?: (ticket: ServiceTicketRecord) => void;
}

interface PendingDetailItem {
  id: string;
  monthLabel: string;
  category: ServiceCategory;
  dateIn: string;
  ticketOrInvoice: string;
  customerName: string;
  phone: string;
  productName: string;
  store: string;
  technician: string;
  techStatus: string;
  adminStatus: string;
  pendingPart: string;
  isPendingQueue: boolean;
  isWaitingApproval: boolean;
  isInProgress: boolean;
  isWaitingPricing: boolean;
  reason: string;
  ageDays: number | null;
  liveTicket: ServiceTicketRecord;
}

interface FirebaseMonthLogItem {
  id: string;
  invoiceNumber: string;
  productName: string;
  customerName: string;
  category: ServiceCategory;
  createdDate: string;
  createdMonthKey: string;
  technician: string;
  currentStatus: string;
  statusInMonth: string;
  hadSparepartInMonth: boolean;
  hadSparepartEver: boolean;
  isPendingNow: boolean;
  manualPendingPart: boolean;
  manualPendingPartNote: string;
  sparepartLogSnippet: string;
  sparepartLogDate: string;
  latestLogInMonth: string;
  latestLogDate: string;
  monthLogCount: number;
}

interface ModalTicketRow {
  key: string;
  ticketId: string;
  liveTicket: ServiceTicketRecord | null;
  logItem: FirebaseMonthLogItem;
  productName: string;
  refLabel: string;
  customerName: string;
  category: string;
  dateIn: string;
  technician: string;
  statusLabel: string;
  currentStatusNote?: string;
  hadSparepartLog: boolean;
  logSnippet?: string;
  logDate?: string;
  isPendingInView: boolean;
  pendingDetailLabel?: string;
}

function buildLivePendingItems(
  scopedTickets: ServiceTicketRecord[],
  selectedYear: number,
  monthIdx: number,
  category: ServiceCategory | 'ALL',
  monthLabel: string
): PendingDetailItem[] {
  const nowMs = Date.now();
  return scopedTickets
    .filter(isSummaryIncludedTicket)
    .filter(t => {
      const d = toDateObj(t.createdAt || t.updatedAt);
      return d && d.getFullYear() === selectedYear && d.getMonth() === monthIdx;
    })
    .filter(t => (category === 'ALL' ? true : inferServiceCategory(t) === category))
    .filter(t => !isTicketDone(t))
    .map((t): PendingDetailItem => {
      const d = toDateObj(t.createdAt || t.updatedAt);
      const dateStr = d
        ? `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`
        : '-';
      const partText = Array.isArray(t.costDetails)
        ? t.costDetails
            .map(c => (c && typeof c === 'object' && 'name' in c ? String((c as { name?: string }).name || '') : ''))
            .filter(Boolean)
            .join(', ')
        : '';
      const statusStr = String(t.status || '-');
      const partReasons = getPendingPartReasons(t);
      const pendingPartLabel = isTicketPendingPart(t)
        ? (partReasons.map(r => r.label).join(' · ') || partText || 'Menunggu Sparepart')
        : '';
      const isPendingPartRow = isTicketPendingPart(t);
      const isPendingQueueRow = isTicketPendingQueue(t);
      const isWaitingApprovalRow =
        !isTicketDone(t) && !isCancelledTicket(t) && !isPendingPartRow && isTicketWaitingApproval(t);
      return {
        id: t.id,
        monthLabel,
        category: inferServiceCategory(t),
        dateIn: dateStr,
        ticketOrInvoice: String(t.invoiceNumber || t.id || '-'),
        customerName: String(t.userName || t.guestName || t.userEmail || 'Pelanggan'),
        phone: String(t.phone || ''),
        productName: String(t.productName || '-'),
        store: String(t.location || t.originStore || 'Pusat'),
        technician: String(t.agentName || (t.agentEmail ? String(t.agentEmail).split('@')[0] : '') || 'Belum ditugaskan'),
        techStatus: statusStr,
        adminStatus: String(t.costStatus || '-'),
        pendingPart: pendingPartLabel,
        isPendingQueue: isPendingQueueRow,
        isWaitingApproval: isWaitingApprovalRow,
        isWaitingPricing: isTicketWaitingPricing(t),
        isInProgress: !isPendingQueueRow && !isPendingPartRow && !isWaitingApprovalRow && !isTicketWaitingPricing(t),
        reason: String(t.manualPendingPartNote || t.technicianNote || t.techNotes || t.diagnosis || ''),
        ageDays: d ? Math.max(0, Math.floor((nowMs - d.getTime()) / 86_400_000)) : null,
        liveTicket: t,
      };
    })
    .sort((a, b) => (b.ageDays ?? -1) - (a.ageDays ?? -1));
}

type CategoryFilter = 'ALL' | ServiceCategory;
type PendingFilterMode = 'all' | 'pending_part' | 'unassigned' | 'waiting_approval' | 'waiting_pricing' | 'in_progress';

export default function SummaryServiceView({
  tickets,
  activeBrandFilter,
  onOpenTicket,
}: SummaryServiceViewProps) {
  const currentYear = new Date().getFullYear();
  const currentMonthIdx = new Date().getMonth();

  const [selectedYear, setSelectedYear] = useState<number>(currentYear);
  const [categoryFilter, setCategoryFilter] = useState<CategoryFilter>('ALL');
  const [showTechnicians, setShowTechnicians] = useState<boolean>(true);

  const [closedTickets, setClosedTickets] = useState<ServiceTicketRecord[]>([]);
  const [historyLoading, setHistoryLoading] = useState<boolean>(true);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [syncNotice, setSyncNotice] = useState<string | null>(null);

  const [pendingModal, setPendingModal] = useState<{
    monthIdx: number;
    monthLabel: string;
    category: ServiceCategory | 'ALL';
    filterMode: PendingFilterMode;
    search: string;
  } | null>(null);

  const [localTicketPatches, setLocalTicketPatches] = useState<Record<string, Partial<ServiceTicketRecord>>>({});
  const [sparepartModal, setSparepartModal] = useState<{
    monthIdx: number;
    monthLabel: string;
    category: ServiceCategory | 'ALL';
    year: number;
    logsLoading: boolean;
    logItems: FirebaseMonthLogItem[];
    onlySparepartLogs: boolean;
    modalTab: 'link' | 'active';
    scopeAllMonths: boolean;
    search: string;
    selectedKeys: string[];
    note: string;
    setStatusWaitingSparepart: boolean;
    showGuide: boolean;
    submitting: boolean;
    error: string | null;
    resultMsg: string | null;
  } | null>(null);

  const loadClosedHistory = useCallback(async (year: number, signal?: { cancelled: boolean }) => {
    setHistoryLoading(true);
    try {
      const token = await auth.currentUser?.getIdToken();
      if (!token) throw new Error('Sesi login tidak ditemukan.');
      const res = await fetch(`/api/service/summary-live?year=${year}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const json = await res.json();
      if (signal?.cancelled) return;
      if (!res.ok || !json.ok) {
        throw new Error(json.error || 'Gagal memuat riwayat tiket selesai.');
      }
      setClosedTickets(Array.isArray(json.tickets) ? json.tickets : []);
      setHistoryError(null);
    } catch (err: unknown) {
      if (signal?.cancelled) return;
      setHistoryError(err instanceof Error ? err.message : 'Gagal memuat riwayat tiket selesai.');
    } finally {
      if (!signal?.cancelled) setHistoryLoading(false);
    }
  }, []);

  useEffect(() => {
    const signal = { cancelled: false };
    void loadClosedHistory(selectedYear, signal);
    return () => {
      signal.cancelled = true;
    };
  }, [selectedYear, loadClosedHistory]);

  // Jika jumlah tiket aktif berkurang (ada tiket pindah ke Closed/Cancelled), muat ulang tiket Closed agar angka tetap sinkron realtime
  const prevActiveCountRef = useRef<number | null>(null);
  useEffect(() => {
    const prev = prevActiveCountRef.current;
    prevActiveCountRef.current = tickets.length;
    if (prev !== null && tickets.length < prev) {
      void loadClosedHistory(selectedYear);
    }
  }, [tickets.length, selectedYear, loadClosedHistory]);

  // Gabungkan tiket Closed historis + tiket aktif realtime (tiket aktif menang jika ID sama)
  const mergedTickets = useMemo(() => {
    const byId = new Map<string, ServiceTicketRecord>();
    for (const t of closedTickets) {
      byId.set(t.id, t);
    }
    for (const t of tickets) {
      byId.set(t.id, t);
    }
    const list = Array.from(byId.values());
    const patchKeys = Object.keys(localTicketPatches);
    if (patchKeys.length === 0) return list;
    return list.map(t => (localTicketPatches[t.id] ? { ...t, ...localTicketPatches[t.id] } : t));
  }, [closedTickets, tickets, localTicketPatches]);

  const brandScopedTickets = useMemo(() => {
    if (activeBrandFilter === 'All') return mergedTickets;
    return mergedTickets.filter(t => t.brand === activeBrandFilter);
  }, [mergedTickets, activeBrandFilter]);

  const livePendingPartCount = useMemo(
    () =>
      brandScopedTickets.filter(
        t => isSummaryIncludedTicket(t) && !isTicketDone(t) && isTicketPendingPart(t)
      ).length,
    [brandScopedTickets]
  );

  const fetchFirebaseMonthLogs = useCallback(
    async (year: number, monthIdx: number, category: ServiceCategory | 'ALL', brandFilter: string) => {
      const token = await auth.currentUser?.getIdToken();
      if (!token) throw new Error('Sesi login tidak ditemukan.');
      const res = await fetch(
        `/api/service/pending-sparepart-logs?year=${year}&monthIdx=${monthIdx}&category=${category}&brandFilter=${encodeURIComponent(brandFilter)}`,
        { headers: { Authorization: `Bearer ${token}` } }
      );
      const json = await res.json();
      if (!res.ok || !json.ok) {
        throw new Error(json.error || 'Gagal membaca log Firebase untuk bulan tersebut.');
      }
      return (json.items || []) as FirebaseMonthLogItem[];
    },
    []
  );

  const openPendingSparepartManager = (
    monthIdx: number,
    monthLabel: string,
    category: ServiceCategory | 'ALL',
    initialTab: 'link' | 'active' = 'link'
  ) => {
    setSparepartModal({
      monthIdx,
      monthLabel,
      category,
      year: selectedYear,
      logsLoading: true,
      logItems: [],
      onlySparepartLogs: false,
      modalTab: initialTab,
      scopeAllMonths: false,
      search: '',
      selectedKeys: [],
      note: '',
      setStatusWaitingSparepart: false,
      showGuide: false,
      submitting: false,
      error: null,
      resultMsg: null,
    });

    fetchFirebaseMonthLogs(selectedYear, monthIdx, category, activeBrandFilter)
      .then(items => {
        setSparepartModal(prev =>
          prev && prev.monthIdx === monthIdx && prev.category === category
            ? { ...prev, logsLoading: false, logItems: items }
            : prev
        );
      })
      .catch((err: unknown) => {
        setSparepartModal(prev =>
          prev && prev.monthIdx === monthIdx && prev.category === category
            ? {
                ...prev,
                logsLoading: false,
                error: err instanceof Error ? err.message : 'Gagal membaca log Firebase.',
              }
            : prev
        );
      });
  };

  const handleLinkPendingSparepart = async (rowsToLink: ModalTicketRow[]) => {
    if (!sparepartModal || rowsToLink.length === 0 || sparepartModal.submitting) return;
    setSparepartModal(prev => (prev ? { ...prev, submitting: true, error: null, resultMsg: null } : null));
    try {
      const token = await auth.currentUser?.getIdToken();
      if (!token) throw new Error('Sesi login tidak ditemukan.');

      const ticketIds = Array.from(new Set(rowsToLink.map(r => r.ticketId).filter(Boolean)));
      const res = await fetch('/api/service/pending-sparepart', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          action: 'link',
          ticketIds,
          note: sparepartModal.note,
          allowHistorical: true,
          setStatusWaitingSparepart: sparepartModal.setStatusWaitingSparepart,
          syncSheet: false,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        throw new Error(json.error || 'Gagal menautkan tiket ke Pending Sparepart.');
      }

      const processed: string[] = Array.isArray(json.processedIds) ? json.processedIds : [];
      const SAFE_WAIT = new Set(['In Queue', 'On Check', 'Approved - Ready to Repair', 'In Repair']);
      if (processed.length > 0) {
        setLocalTicketPatches(prev => {
          const next = { ...prev };
          for (const id of processed) {
            const orig = mergedTickets.find(t => t.id === id);
            const curStatus = String(orig?.status || '');
            const switched = sparepartModal.setStatusWaitingSparepart && SAFE_WAIT.has(curStatus);
            next[id] = {
              ...(next[id] || {}),
              manualPendingPart: true,
              manualPendingPartNote: sparepartModal.note.trim() || String(orig?.manualPendingPartNote || 'Menunggu sparepart'),
              ...(switched ? { status: 'Waiting Sparepart' } : {}),
            };
          }
          return next;
        });
      }

      const skippedMsg =
        Array.isArray(json.skipped) && json.skipped.length > 0
          ? ` ${json.skipped.length} tiket dilewati (${json.skipped[0]?.reason || ''}).`
          : '';

      setSyncNotice(`${processed.length} tiket berhasil ditautkan ke Pending Sparepart.${skippedMsg}`);

      void fetchFirebaseMonthLogs(sparepartModal.year, sparepartModal.monthIdx, sparepartModal.category, activeBrandFilter)
        .then(logItems => {
          setSparepartModal(prev => (prev ? { ...prev, logItems } : null));
        })
        .catch(() => {});

      setSparepartModal(prev =>
        prev
          ? {
              ...prev,
              submitting: false,
              selectedKeys: [],
              note: '',
              resultMsg: `${processed.length} tiket ditautkan.${skippedMsg}`,
            }
          : null
      );
    } catch (err: unknown) {
      setSparepartModal(prev =>
        prev
          ? {
              ...prev,
              submitting: false,
              error: err instanceof Error ? err.message : 'Gagal menautkan tiket.',
            }
          : null
      );
    }
  };

  const handleUnlinkPendingSparepart = async (row: ModalTicketRow, clearWaitingStatus = false) => {
    if (!sparepartModal || sparepartModal.submitting) return;
    setSparepartModal(prev => (prev ? { ...prev, submitting: true, error: null, resultMsg: null } : null));
    try {
      const token = await auth.currentUser?.getIdToken();
      if (!token) throw new Error('Sesi login tidak ditemukan.');

      const res = await fetch('/api/service/pending-sparepart', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          action: 'unlink',
          ticketIds: [row.ticketId],
          clearWaitingStatus,
          syncSheet: false,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        throw new Error(json.error || 'Gagal melepas penanda Pending Sparepart.');
      }

      if (row.liveTicket) {
        const ticket = row.liveTicket;
        const restoredStatus =
          ticket.costStatus === 'Approved' && !ticket.partApprovalPending ? 'Approved - Ready to Repair' : 'On Check';
        setLocalTicketPatches(prev => ({
          ...prev,
          [ticket.id]: {
            ...(prev[ticket.id] || {}),
            manualPendingPart: false,
            manualPendingPartNote: null,
            ...(clearWaitingStatus && ticket.status === 'Waiting Sparepart' ? { status: restoredStatus } : {}),
          },
        }));
      }

      void fetchFirebaseMonthLogs(sparepartModal.year, sparepartModal.monthIdx, sparepartModal.category, activeBrandFilter)
        .then(logItems => {
          setSparepartModal(prev => (prev ? { ...prev, logItems } : null));
        })
        .catch(() => {});

      setSparepartModal(prev =>
        prev
          ? {
              ...prev,
              submitting: false,
              resultMsg: `Penanda untuk ${row.refLabel} dilepas.`,
            }
          : null
      );
    } catch (err: unknown) {
      setSparepartModal(prev =>
        prev
          ? {
              ...prev,
              submitting: false,
              error: err instanceof Error ? err.message : 'Gagal melepas penanda.',
            }
          : null
      );
    }
  };

  const activeData = useMemo(
    () => buildSummaryFromTickets(brandScopedTickets, selectedYear),
    [brandScopedTickets, selectedYear]
  );

  const visibleSections = useMemo(() => {
    if (categoryFilter === 'ALL') return activeData.sections;
    return activeData.sections.filter(s => s.category === categoryFilter);
  }, [activeData, categoryFilter]);

  // Rekap SLA teknisi: batas 24 jam sejak masuk antrean, di luar tunggu ACC, part, dan harga.
  const [slaMonth, setSlaMonth] = useState(-1); // -1 = setahun penuh
  const techSlaRows = useMemo(() => {
    const map = new Map<string, { name: string; total: number; activeLate: number; doneOnTime: number; doneLate: number }>();
    brandScopedTickets
      .filter(isSummaryIncludedTicket)
      .filter(t => toDateObj(t.createdAt || t.updatedAt)?.getFullYear() === selectedYear)
      .filter(t => categoryFilter === 'ALL' || inferServiceCategory(t) === categoryFilter)
      .filter(t => slaMonth < 0 || toDateObj(t.createdAt || t.updatedAt)?.getMonth() === slaMonth)
      .forEach(t => {
        const name = String(t.agentName || (t.agentEmail ? String(t.agentEmail).split('@')[0] : '')).trim().toUpperCase();
        if (!name) return;
        const row = map.get(name) || { name, total: 0, activeLate: 0, doneOnTime: 0, doneLate: 0 };
        row.total++;
        const sla = getTicketSlaMetrics(t);
        if (sla.techLate !== null) {
          if (!sla.isDone) { if (sla.techLate) row.activeLate++; }
          else if (sla.techLate) row.doneLate++;
          else row.doneOnTime++;
        }
        map.set(name, row);
      });
    return Array.from(map.values()).sort((a, b) => b.total - a.total);
  }, [brandScopedTickets, selectedYear, categoryFilter, slaMonth]);

  const visibleTechTables = useMemo(() => {
    if (categoryFilter === 'ALL') return activeData.technicianTables;
    return activeData.technicianTables.filter(t => {
      const upper = t.title.toUpperCase();
      if (categoryFilter === 'BRV') return upper.includes('BRV') || upper.includes('BREVILLE');
      return !upper.includes('BRV') && !upper.includes('BREVILLE');
    });
  }, [activeData, categoryFilter]);

  const scopedStats = useMemo(() => {
    const monthlyInbounds = new Array<number>(12).fill(0);
    const monthlyCompleted = new Array<number>(12).fill(0);
    let totalInbound = 0;
    let totalCompleted = 0;
    let totalPending = 0;

    visibleSections.forEach(sec => {
      const inRow = sec.rows.find(r => r.label.trim() === 'Total Inbound');
      const compRow = sec.rows.find(r => r.label.trim() === 'Completed');
      const pendRow = sec.rows.find(r => r.label.trim() === 'Pending Queue');

      if (inRow) {
        totalInbound += Number(inRow.ytd || 0);
        inRow.months.forEach((v, idx) => {
          if (idx < 12) monthlyInbounds[idx] += Number(v || 0);
        });
      }
      if (compRow) {
        totalCompleted += Number(compRow.ytd || 0);
        compRow.months.forEach((v, idx) => {
          if (idx < 12) monthlyCompleted[idx] += Number(v || 0);
        });
      }
      if (pendRow) {
        totalPending += Number(pendRow.ytd || 0);
      }
    });

    const activeMonths = monthlyInbounds.filter(v => v > 0).length;
    const totalUnfinished = Math.max(
      0,
      Number(categoryFilter === 'ALL' && activeData.overallStats.totalInbound != null ? activeData.overallStats.totalInbound : totalInbound) - totalCompleted
    );
    if (categoryFilter === 'ALL' && activeData.overallStats.totalInbound != null) {
      return {
        totalInbound: activeData.overallStats.totalInbound,
        totalCompleted,
        totalPending,
        totalUnfinished,
        finishPct: totalInbound > 0 ? (totalCompleted / totalInbound) * 100 : null,
        avgPerMonth: activeData.overallStats.avgPerMonth,
        avgPer20Days: activeData.overallStats.avgPer20Days,
        targetPerTech: activeData.overallStats.targetPerTech,
        activeMonths,
      };
    }

    const avgPerMonth = activeMonths > 0 ? totalInbound / activeMonths : null;
    const avgPer20Days = avgPerMonth != null ? avgPerMonth / 20 : null;
    const targetPerTech = avgPer20Days != null ? avgPer20Days / 5 : null;
    const finishPct = totalInbound > 0 ? (totalCompleted / totalInbound) * 100 : null;

    return {
      totalInbound,
      totalCompleted,
      totalPending,
      totalUnfinished,
      finishPct,
      avgPerMonth,
      avgPer20Days,
      targetPerTech,
      activeMonths,
    };
  }, [activeData, visibleSections, categoryFilter]);

  // Daftar tiket pop-up selalu dihitung realtime dari brandScopedTickets
  const pendingModalItems = useMemo(() => {
    if (!pendingModal) return [];
    return buildLivePendingItems(
      brandScopedTickets,
      selectedYear,
      pendingModal.monthIdx,
      pendingModal.category,
      pendingModal.monthLabel
    );
  }, [pendingModal, brandScopedTickets, selectedYear]);

  const openPendingDrilldown = (
    monthIdx: number,
    monthLabel: string,
    category: ServiceCategory | 'ALL',
    initialFilter: PendingFilterMode = 'all'
  ) => {
    setPendingModal({
      monthIdx,
      monthLabel,
      category,
      filterMode: initialFilter,
      search: '',
    });
  };

  const openWaChat = (t: ServiceTicketRecord) => {
    const rawPhone = String(t.phone || '').trim();
    const waPhone = normalizePhone(rawPhone);
    if (!waPhone) return;
    const msg = getWAReminderMessage(t);
    window.open(`https://wa.me/${waPhone}?text=${encodeURIComponent(msg)}`, '_blank', 'noopener,noreferrer');
  };

  const formatCell = (val: number | string | null) => {
    if (val === null || val === undefined || val === '') return '-';
    if (typeof val === 'number') return val.toLocaleString('id-ID');
    return val;
  };

  return (
    <div className="space-y-5">
      {/* TOOLBAR KONTROL */}
      <div className="bg-white border border-gray-200/80 rounded-2xl px-4 py-3 shadow-2xs flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-black text-white text-xs font-bold shadow-2xs">
            <Database size={13} />
            Live App (Realtime)
          </div>

          <div className="inline-flex p-0.5 bg-gray-100 rounded-xl border border-gray-200/60">
            {(['ALL', 'CE', 'PRO', 'BRV'] as CategoryFilter[]).map(cat => (
              <button
                key={cat}
                type="button"
                onClick={() => setCategoryFilter(cat)}
                className={`px-3 py-1.5 rounded-[10px] text-xs font-bold transition ${
                  categoryFilter === cat
                    ? 'bg-white text-black shadow-2xs'
                    : 'text-gray-500 hover:text-black'
                }`}
              >
                {cat === 'ALL' ? 'Semua' : cat}
              </button>
            ))}
          </div>

          <select
            value={selectedYear}
            onChange={e => setSelectedYear(Number(e.target.value))}
            className="h-8 px-2.5 rounded-xl border border-gray-200 bg-white text-xs font-bold text-gray-800 outline-none focus:border-black"
          >
            {[currentYear - 1, currentYear, currentYear + 1].map(y => (
              <option key={y} value={y}>Tahun {y}</option>
            ))}
          </select>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() =>
              openPendingSparepartManager(
                currentMonthIdx,
                activeData.monthLabels[currentMonthIdx] || `Bulan ${currentMonthIdx + 1}`,
                categoryFilter
              )
            }
            className="h-8 px-3 rounded-xl border border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-900 text-xs font-bold inline-flex items-center gap-1.5 transition cursor-pointer"
            title="Kelola & tautkan tiket Pending Sparepart"
          >
            <Package size={12} className="text-amber-700" />
            <span>Pending Sparepart</span>
            <span className="px-1.5 py-0.2 rounded-full bg-amber-600 text-white text-[10px] font-black tabular-nums">
              {livePendingPartCount}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setShowTechnicians(v => !v)}
            className={`h-8 px-3 rounded-xl border text-xs font-semibold inline-flex items-center gap-1.5 transition ${
              showTechnicians
                ? 'bg-gray-900 text-white border-gray-900'
                : 'bg-white text-gray-700 border-gray-200 hover:border-gray-300'
            }`}
          >
            <Wrench size={12} />
            Teknisi
          </button>

          <button
            type="button"
            onClick={() => void loadClosedHistory(selectedYear)}
            disabled={historyLoading}
            className="h-8 px-3 rounded-xl border border-gray-200 bg-white hover:bg-gray-50 text-xs font-semibold text-gray-700 inline-flex items-center gap-1.5 transition disabled:opacity-50"
          >
            <RefreshCw size={12} className={historyLoading ? 'animate-spin' : ''} />
            {historyLoading ? 'Memuat...' : 'Refresh'}
          </button>
        </div>
      </div>

      {syncNotice && (
        <div className="px-4 py-2.5 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-900 font-semibold flex items-center justify-between gap-2">
          <span>{syncNotice}</span>
          <button type="button" onClick={() => setSyncNotice(null)} className="text-emerald-700 hover:text-black">
            <X size={14} />
          </button>
        </div>
      )}

      {historyError && (
        <div className="p-3.5 rounded-2xl bg-rose-50 border border-rose-200 text-rose-900 text-xs flex items-center gap-2">
          <AlertCircle size={15} className="text-rose-600 shrink-0" />
          <span>{historyError}</span>
        </div>
      )}

      {activeBrandFilter !== 'All' && (
        <div className="px-4 py-2.5 rounded-xl bg-blue-50 border border-blue-200 text-xs text-blue-800 font-medium">
          Menampilkan data Live App khusus brand <b>{activeBrandFilter}</b> untuk tahun <b>{selectedYear}</b> (status <i>Consultation</i> &amp; <i>Cancelled</i> dikecualikan).
        </div>
      )}

      {/* RINGKASAN YTD */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-white border border-gray-200/80 rounded-2xl p-4 shadow-2xs">
          <div className="flex items-center justify-between gap-2">
            <p className="text-[11px] font-bold text-gray-500 uppercase tracking-wider">
              {categoryFilter === 'ALL' ? 'Total Inbound Gabungan' : `Total Inbound ${categoryFilter}`}
            </p>
            {scopedStats.finishPct != null && (
              <span
                className={`px-2 py-0.5 rounded-full text-[10px] font-black tabular-nums ${
                  scopedStats.finishPct >= 99.99
                    ? 'bg-emerald-50 text-emerald-700'
                    : 'bg-rose-50 text-rose-700'
                }`}
              >
                {scopedStats.finishPct.toFixed(1)}% Finish
              </span>
            )}
          </div>
          <p className="text-2xl font-black text-black mt-1.5 tabular-nums">
            {scopedStats.totalInbound != null ? scopedStats.totalInbound.toLocaleString('id-ID') : '-'}
          </p>
          <p className="text-[11px] text-gray-500 mt-1">
            {categoryFilter === 'ALL' ? 'CE + PRO + BRV' : `Khusus kategori ${categoryFilter}`} · {scopedStats.totalCompleted.toLocaleString('id-ID')} selesai{scopedStats.totalUnfinished > 0 ? ` · ${scopedStats.totalUnfinished} belum selesai` : ''}{scopedStats.totalPending > 0 ? ` · ${scopedStats.totalPending} antrean masuk` : ''}
          </p>
        </div>

        <div className="bg-white border border-gray-200/80 rounded-2xl p-4 shadow-2xs">
          <p className="text-[11px] font-bold text-gray-500 uppercase tracking-wider">Rata-rata / Bulan</p>
          <p className="text-2xl font-black text-gray-900 mt-1.5 tabular-nums">
            {scopedStats.avgPerMonth != null
              ? scopedStats.avgPerMonth.toLocaleString('id-ID', { maximumFractionDigits: 1 })
              : '-'}
          </p>
          <p className="text-[11px] text-gray-500 mt-1">
            Dari {scopedStats.activeMonths || 0} bulan aktif {categoryFilter === 'ALL' ? '' : `(${categoryFilter})`}
          </p>
        </div>

        <div className="bg-white border border-gray-200/80 rounded-2xl p-4 shadow-2xs">
          <p className="text-[11px] font-bold text-gray-500 uppercase tracking-wider">Rata-rata / Hari Kerja</p>
          <p className="text-2xl font-black text-gray-900 mt-1.5 tabular-nums">
            {scopedStats.avgPer20Days != null
              ? scopedStats.avgPer20Days.toLocaleString('id-ID', { maximumFractionDigits: 2 })
              : '-'}
          </p>
          <p className="text-[11px] text-gray-500 mt-1">Asumsi 20 hari kerja / bulan</p>
        </div>

        <div className="bg-white border border-gray-200/80 rounded-2xl p-4 shadow-2xs">
          <p className="text-[11px] font-bold text-gray-500 uppercase tracking-wider">Beban / Teknisi / Hari</p>
          <p className="text-2xl font-black text-gray-900 mt-1.5 tabular-nums">
            {scopedStats.targetPerTech != null
              ? scopedStats.targetPerTech.toLocaleString('id-ID', { maximumFractionDigits: 2 })
              : '-'}
          </p>
          <p className="text-[11px] text-gray-500 mt-1">Benchmark kapasitas 5 teknisi (≤ 4 case/hr)</p>
        </div>
      </div>

      {/* TABEL MATRIX SUMMARY SERVICE (CE, PRO, BRV) */}
      <div className="space-y-5">
        {visibleSections.map(section => (
          <div
            key={section.category}
            className="bg-white border border-gray-300 rounded-2xl overflow-hidden shadow-2xs"
          >
            <div className="overflow-x-auto custom-scrollbar">
              <table className="w-full border-collapse text-xs min-w-[1040px]">
                <thead>
                  <tr className="bg-[#4ade80] text-black border-b border-emerald-600/40">
                    <th className="sticky left-0 z-20 bg-[#4ade80] text-left px-3.5 py-2.5 font-black text-sm tracking-wide w-[250px] min-w-[230px] border-r border-emerald-600/30">
                      {section.category}
                    </th>
                    {section.monthLabels.map((mLabel, idx) => {
                      const isCurrentMonth = idx === currentMonthIdx && selectedYear === currentYear;
                      return (
                        <th
                          key={`${section.category}-${mLabel}-${idx}`}
                          className={`px-2.5 py-2.5 text-right font-extrabold whitespace-nowrap border-r border-emerald-600/20 ${
                            isCurrentMonth ? 'bg-emerald-300/90 underline decoration-2 underline-offset-4' : ''
                          }`}
                        >
                          {mLabel}
                        </th>
                      );
                    })}
                    <th className="px-3 py-2.5 text-right font-black whitespace-nowrap bg-emerald-500/40 border-l border-emerald-700/30">
                      Total / YTD
                    </th>
                  </tr>
                </thead>

                <tbody>
                  {(() => {
                    const inboundRow = section.rows.find(r => r.label.trim() === 'Total Inbound');
                    return section.rows.map((row, rIdx) => {
                      const isDark = row.level === 'primary' || row.level === 'footer';
                      const isSub = row.level === 'sub';
                      const labelLower = row.label.toLowerCase();
                      const isPending = labelLower.includes('pending');
                      const isPendingQueue = row.label.trim() === 'Pending Queue';
                      const isWaitingApprovalRow = row.label.trim() === 'Waiting Approval';
                      const isPendingSparepart = row.label.trim() === 'Pending Sparepart';
                      const isOnProcessRow = row.label.trim() === 'On Process' || row.label.trim() === 'On Process / Pricing';
                      const isFinishPct = labelLower.includes('% finish');
                      const rowBg = isDark
                        ? 'bg-neutral-950 text-white font-bold'
                        : 'bg-white text-gray-800 hover:bg-gray-50';
                      const stickyBg = isDark
                        ? 'bg-neutral-950 text-white'
                        : 'bg-white text-gray-800';

                      return (
                        <tr
                          key={`${section.category}-${row.label}-${rIdx}`}
                          className={`${rowBg} border-b ${isDark ? 'border-neutral-800' : 'border-gray-200'}`}
                        >
                          <td
                            className={`sticky left-0 z-10 px-3.5 py-2 whitespace-nowrap border-r ${
                              isDark ? 'border-neutral-800' : 'border-gray-200'
                            } ${stickyBg} ${isSub && row.label.startsWith('  ') ? 'pl-6 text-gray-600' : ''}`}
                          >
                            {isPendingSparepart ? (
                              <button
                                type="button"
                                onClick={() =>
                                  openPendingSparepartManager(
                                    currentMonthIdx,
                                    section.monthLabels[currentMonthIdx] || `Bulan ${currentMonthIdx + 1}`,
                                    section.category
                                  )
                                }
                                className="inline-flex items-center gap-1.5 font-bold text-amber-800 hover:text-black underline decoration-amber-400/70 underline-offset-2 cursor-pointer"
                                title={`Klik untuk kelola & tautkan tiket Pending Sparepart (${section.category})`}
                              >
                                <span>{row.label.trim()}</span>
                                <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-100 text-amber-900 font-extrabold">
                                  + Tautkan
                                </span>
                              </button>
                            ) : (
                              row.label.trim()
                            )}
                          </td>

                          {row.months.map((val, mIdx) => {
                            const isCurrentMonth = mIdx === currentMonthIdx && selectedYear === currentYear;
                            const numVal = typeof val === 'number' ? val : 0;
                            const inboundVal = Number(inboundRow?.months[mIdx] || 0);
                            const parsedPct = isFinishPct
                              ? parseFloat(String(val ?? '').replace('%', '').replace(',', '.'))
                              : NaN;
                            const isBelow100 =
                              isFinishPct &&
                              inboundVal > 0 &&
                              !Number.isNaN(parsedPct) &&
                              parsedPct < 99.99;

                            const highlightPending =
                              !isDark && isPending && numVal > 0 ? 'text-amber-700 font-bold' : '';

                            return (
                              <td
                                key={mIdx}
                                className={`px-2.5 py-2 text-right tabular-nums whitespace-nowrap border-r ${
                                  isDark ? 'border-neutral-800/80' : 'border-gray-100'
                                } ${
                                  isCurrentMonth && !isDark ? 'bg-emerald-50/40' : ''
                                } ${isBelow100 ? 'bg-rose-600 text-white' : highlightPending}`}
                              >
                                {isBelow100 ? (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      openPendingDrilldown(
                                        mIdx,
                                        section.monthLabels[mIdx] || `Bulan ${mIdx + 1}`,
                                        section.category
                                      )
                                    }
                                    className="w-full text-right font-black text-white underline decoration-white/60 underline-offset-2 hover:text-rose-100 cursor-pointer"
                                    title={`Klik untuk lihat tiket ${section.category} yang belum selesai di ${section.monthLabels[mIdx]}`}
                                  >
                                    {formatCell(val)}
                                  </button>
                                ) : isPendingSparepart ? (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      openPendingSparepartManager(
                                        mIdx,
                                        section.monthLabels[mIdx] || `Bulan ${mIdx + 1}`,
                                        section.category,
                                        numVal > 0 ? 'active' : 'link'
                                      )
                                    }
                                    className={`w-full text-right inline-flex items-center justify-end gap-1 font-bold underline underline-offset-2 cursor-pointer transition ${
                                      numVal > 0
                                        ? 'text-amber-700 hover:text-amber-950 decoration-amber-400'
                                        : 'text-gray-400 hover:text-amber-700 decoration-transparent hover:decoration-amber-300'
                                    }`}
                                    title={`Klik untuk kelola & tautkan tiket Pending Sparepart ${section.category} (${section.monthLabels[mIdx] || ''})`}
                                  >
                                    {formatCell(val)}
                                  </button>
                                ) : isPendingQueue && numVal > 0 ? (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      openPendingDrilldown(
                                        mIdx,
                                        section.monthLabels[mIdx] || `Bulan ${mIdx + 1}`,
                                        section.category,
                                        'unassigned'
                                      )
                                    }
                                    className="inline-flex items-center justify-end gap-1 font-bold text-rose-700 hover:text-rose-900 underline decoration-rose-300 underline-offset-2 cursor-pointer"
                                    title="Klik untuk lihat tiket antrean masuk (belum dipegang teknisi)"
                                  >
                                    {formatCell(val)}
                                  </button>
                                ) : isWaitingApprovalRow && numVal > 0 ? (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      openPendingDrilldown(
                                        mIdx,
                                        section.monthLabels[mIdx] || `Bulan ${mIdx + 1}`,
                                        section.category,
                                        'waiting_approval'
                                      )
                                    }
                                    className="inline-flex items-center justify-end gap-1 font-bold text-violet-700 hover:text-violet-950 underline decoration-violet-300 underline-offset-2 cursor-pointer"
                                    title="Klik untuk lihat tiket menunggu persetujuan biaya pelanggan"
                                  >
                                    {formatCell(val)}
                                  </button>
                                ) : row.label.trim() === 'Waiting Pricing (Admin)' && numVal > 0 ? (
                                  <button
                                    type="button"
                                    onClick={() => openPendingDrilldown(mIdx, section.monthLabels[mIdx] || `Bulan ${mIdx + 1}`, section.category, 'waiting_pricing')}
                                    className="inline-flex items-center justify-end gap-1 font-bold text-orange-700 underline decoration-orange-300 underline-offset-2 cursor-pointer"
                                    title="Klik untuk lihat tiket yang menunggu Admin mengajukan harga"
                                  >
                                    {formatCell(val)}
                                  </button>
                                ) : isOnProcessRow && numVal > 0 ? (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      openPendingDrilldown(
                                        mIdx,
                                        section.monthLabels[mIdx] || `Bulan ${mIdx + 1}`,
                                        section.category,
                                        'in_progress'
                                      )
                                    }
                                    className="inline-flex items-center justify-end gap-1 font-bold text-sky-700 hover:text-sky-950 underline decoration-sky-300 underline-offset-2 cursor-pointer"
                                    title="Klik untuk lihat tiket yang sedang diproses (On Check, In Repair, Siap Repair, atau Transit)"
                                  >
                                    {formatCell(val)}
                                  </button>
                                ) : (
                                  formatCell(val)
                                )}
                              </td>
                            );
                          })}

                          <td
                            className={`px-3 py-2 text-right tabular-nums whitespace-nowrap font-black border-l ${
                              isDark
                                ? 'bg-neutral-900 border-neutral-700 text-emerald-300'
                                : 'bg-gray-50/80 border-gray-200 text-black'
                            }`}
                          >
                            {formatCell(row.ytd)}
                          </td>
                        </tr>
                      );
                    });
                  })()}
                </tbody>
              </table>
            </div>
          </div>
        ))}

        {/* BARIS % FINISH GABUNGAN */}
        {categoryFilter === 'ALL' && activeData.overallStats.monthlyFinishPct.some(Boolean) && (
          <div className="bg-white border border-gray-200/80 rounded-2xl overflow-hidden shadow-2xs">
            <div className="overflow-x-auto custom-scrollbar">
              <table className="w-full border-collapse text-xs min-w-[1040px]">
                <tbody>
                  <tr className="bg-emerald-950 text-white font-bold">
                    <td className="sticky left-0 z-10 bg-emerald-950 px-3.5 py-2.5 w-[250px] min-w-[230px] border-r border-emerald-900 flex items-center gap-2">
                      <CheckCircle2 size={14} className="text-emerald-400 shrink-0" />
                      <span>% Finish Gabungan (All)</span>
                    </td>
                    {activeData.overallStats.monthlyFinishPct.map((pct, idx) => {
                      const totalMonthInbound = activeData.sections.reduce((acc, sec) => {
                        const inb = sec.rows.find(r => r.label.trim() === 'Total Inbound');
                        return acc + Number(inb?.months[idx] || 0);
                      }, 0);
                      const numPct = parseFloat(String(pct || '').replace('%', '').replace(',', '.'));
                      const isRed = totalMonthInbound > 0 && !Number.isNaN(numPct) && numPct < 99.99;

                      return (
                        <td
                          key={idx}
                          className={`px-2.5 py-2.5 text-right tabular-nums border-r border-emerald-900/70 ${
                            isRed ? 'bg-rose-600 text-white' : ''
                          }`}
                        >
                          {isRed ? (
                            <button
                              type="button"
                              onClick={() =>
                                openPendingDrilldown(
                                  idx,
                                  activeData.monthLabels[idx] || `Bulan ${idx + 1}`,
                                  'ALL'
                                )
                              }
                              className="w-full text-right font-black underline decoration-white/60 underline-offset-2 hover:text-rose-100 cursor-pointer"
                              title="Klik untuk melihat seluruh tiket yang belum 100% selesai pada bulan ini"
                            >
                              {pct}
                            </button>
                          ) : (
                            pct || '-'
                          )}
                        </td>
                      );
                    })}
                    <td className="px-3 py-2.5 text-right tabular-nums font-black text-emerald-300 bg-emerald-900/60">
                      -
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>

      {/* REKAP TEKNISI */}
      {showTechnicians && visibleTechTables.length > 0 && (
        <div className="space-y-4 pt-2">
          <div className="flex items-center gap-2">
            <Users size={16} className="text-gray-700" />
            <h3 className="text-sm font-black text-black">Rekap Penanganan per Teknisi</h3>
          </div>

          {visibleTechTables.map((tTable, tIdx) => (
            <div
              key={`${tTable.title}-${tIdx}`}
              className="bg-white border border-gray-200/80 rounded-2xl overflow-hidden shadow-2xs"
            >
              <div className="px-4 py-2.5 bg-gray-50 border-b border-gray-200 flex items-center justify-between">
                <span className="text-xs font-black text-black">{tTable.title}</span>
              </div>
              <div className="overflow-x-auto custom-scrollbar">
                <table className="w-full border-collapse text-xs min-w-[1040px]">
                  <thead>
                    <tr className="bg-gray-100 text-gray-700 border-b border-gray-200">
                      <th className="sticky left-0 z-20 bg-gray-100 text-left px-3.5 py-2 font-black w-[200px] min-w-[180px] border-r border-gray-200">
                        TEKNISI
                      </th>
                      {tTable.monthLabels.map((m, mIdx) => (
                        <th key={mIdx} className="px-2.5 py-2 text-right font-bold whitespace-nowrap border-r border-gray-200/70">
                          {m}
                        </th>
                      ))}
                      <th className="px-3 py-2 text-right font-black bg-gray-200/70 border-l border-gray-300">
                        TOTAL
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {tTable.rows.map((r, rIdx) => {
                      const isSummary = r.isTotal || r.isBalance;
                      return (
                        <tr
                          key={`${r.name}-${rIdx}`}
                          className={`border-b border-gray-100 ${
                            r.isTotal
                              ? 'bg-neutral-950 text-white font-bold'
                              : r.isBalance
                              ? 'bg-amber-50/70 text-amber-900 font-semibold'
                              : 'bg-white text-gray-800 hover:bg-gray-50'
                          }`}
                        >
                          <td
                            className={`sticky left-0 z-10 px-3.5 py-2 font-bold whitespace-nowrap border-r border-gray-200 ${
                              r.isTotal
                                ? 'bg-neutral-950 text-white border-neutral-800'
                                : r.isBalance
                                ? 'bg-amber-50 text-amber-900'
                                : 'bg-white text-gray-900'
                            }`}
                          >
                            {r.name}
                          </td>
                          {r.months.map((val, mIdx) => (
                            <td
                              key={mIdx}
                              className={`px-2.5 py-2 text-right tabular-nums border-r ${
                                r.isTotal ? 'border-neutral-800' : 'border-gray-100'
                              } ${!isSummary && val === 0 ? 'text-gray-300' : ''}`}
                            >
                              {val.toLocaleString('id-ID')}
                            </td>
                          ))}
                          <td
                            className={`px-3 py-2 text-right tabular-nums font-black border-l ${
                              r.isTotal
                                ? 'bg-neutral-900 border-neutral-700 text-emerald-300'
                                : 'bg-gray-50 border-gray-200'
                            }`}
                          >
                            {r.total.toLocaleString('id-ID')}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          ))}
        </div>
      )}

      {showTechnicians && (
        <div className="bg-white border border-gray-200/80 rounded-2xl overflow-hidden">
          <div className="px-4 py-3 border-b border-gray-200 flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0 flex-1">
              <h3 className="text-sm font-semibold text-black">SLA per Teknisi · {slaMonth < 0 ? selectedYear : `${new Date(selectedYear, slaMonth, 1).toLocaleDateString('id-ID', { month: 'long' })} ${selectedYear}`}</h3>
              <p className="text-xs text-gray-500">Batas 15 jam kerja (2 hari) sejak tiket dipegang teknisi. Senin–Jumat 08.30–12.00 & 13.00–17.00; libur nasional belum dikecualikan. Tunggu ACC, sparepart, dan harga tidak dihitung. Bulan mengikuti tanggal unit masuk.</p>
            </div>
            <select value={slaMonth} onChange={e => setSlaMonth(Number(e.target.value))} aria-label="Bulan SLA teknisi" className="h-9 px-3 rounded-xl border border-gray-200 bg-white text-xs font-semibold">
              <option value={-1}>Semua bulan</option>
              {Array.from({ length: 12 }, (_, i) => <option key={i} value={i}>{new Date(2026, i, 1).toLocaleDateString('id-ID', { month: 'long' })}</option>)}
            </select>
          </div>
          {techSlaRows.length === 0 && <p className="px-4 py-6 text-center text-xs text-gray-500">Belum ada tiket teknisi di periode ini.</p>}
          <div className="overflow-x-auto">
            <table className="w-full text-xs min-w-[640px] tabular-nums">
              <thead>
                <tr className="text-gray-500 border-b border-gray-200">
                  {['Teknisi', 'Tiket', 'Aktif lewat SLA', 'Selesai tepat waktu', 'Selesai lewat SLA', '% tepat waktu'].map((h, i) => (
                    <th key={h} className={`px-4 py-2 font-semibold ${i ? 'text-right' : 'text-left'}`}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {techSlaRows.map(r => {
                  const done = r.doneOnTime + r.doneLate;
                  return (
                    <tr key={r.name} className="border-b border-gray-100">
                      <td className="px-4 py-2 font-semibold text-black">{r.name}</td>
                      <td className="px-4 py-2 text-right">{r.total}</td>
                      <td className={`px-4 py-2 text-right ${r.activeLate ? 'text-rose-700 font-semibold' : 'text-gray-400'}`}>{r.activeLate}</td>
                      <td className="px-4 py-2 text-right">{r.doneOnTime}</td>
                      <td className={`px-4 py-2 text-right ${r.doneLate ? 'text-rose-700 font-semibold' : 'text-gray-400'}`}>{r.doneLate}</td>
                      <td className="px-4 py-2 text-right font-semibold">{done ? `${Math.round((r.doneOnTime / done) * 100)}%` : '-'}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* MODAL DRILL-DOWN TIKET BELUM 100% SELESAI */}
      {pendingModal && (() => {
        const counts = {
          all: pendingModalItems.length,
          pending_part: pendingModalItems.filter(it => !!it.pendingPart || it.techStatus.toLowerCase().includes('part')).length,
          waiting_approval: pendingModalItems.filter(it => it.isWaitingApproval).length,
          unassigned: pendingModalItems.filter(it => it.isPendingQueue).length,
          in_progress: pendingModalItems.filter(it => it.isInProgress).length,
          waiting_pricing: pendingModalItems.filter(it => it.isWaitingPricing).length,
        };
        const q = pendingModal.search.trim().toLowerCase();
        const filtered = pendingModalItems.filter(item => {
          if (
            pendingModal.filterMode === 'pending_part' &&
            !item.pendingPart &&
            !item.techStatus.toLowerCase().includes('part')
          ) {
            return false;
          }
          if (pendingModal.filterMode === 'waiting_approval' && !item.isWaitingApproval) {
            return false;
          }
          if (pendingModal.filterMode === 'unassigned' && !item.isPendingQueue) {
            return false;
          }
          if (pendingModal.filterMode === 'waiting_pricing' && !item.isWaitingPricing) {
            return false;
          }
          if (pendingModal.filterMode === 'in_progress' && !item.isInProgress) {
            return false;
          }
          if (!q) return true;
          return [
            item.id,
            item.ticketOrInvoice,
            item.customerName,
            item.productName,
            item.technician,
            item.store,
            item.pendingPart,
            item.techStatus,
            item.reason,
          ].some(v => v.toLowerCase().includes(q));
        });

        return (
          <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4">
            <div className="bg-white w-full max-w-6xl max-h-[88vh] rounded-xl border border-black/15 shadow-2xl flex flex-col overflow-hidden">
              {/* Header Editorial Monochrome */}
              <div className="px-5 py-4 bg-white border-b border-black/10 flex items-start justify-between gap-3 shrink-0">
                <div>
                  <p className="text-[10px] font-semibold uppercase tracking-[0.18em] text-black/45">
                    Summary Service
                  </p>
                  <h3 className="text-sm sm:text-base font-bold text-black mt-0.5">
                    Daftar Tiket Belum Selesai — {pendingModal.category === 'ALL' ? 'Semua Kategori (CE · PRO · BRV)' : pendingModal.category} ({pendingModal.monthLabel})
                  </h3>
                  <p className="text-xs text-black/55 mt-0.5">
                    {pendingModalItems.length} unit aktif di workshop / cabang (otomatis keluar saat selesai; Consultation, Awaiting Device &amp; Cancelled final dikecualikan).
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setPendingModal(null)}
                  className="w-8 h-8 rounded-lg border border-black/15 hover:border-black text-black/60 hover:text-black flex items-center justify-center transition"
                >
                  <X size={15} />
                </button>
              </div>

              {/* Filter & Search Bar */}
              <div className="px-5 py-3 bg-[#FAFAFA] border-b border-black/10 flex flex-wrap items-center justify-between gap-2.5 shrink-0">
                <div className="inline-flex flex-wrap gap-1">
                  {[
                    { id: 'all' as const, label: 'Semua', count: counts.all },
                    { id: 'unassigned' as const, label: 'Pending Queue', count: counts.unassigned },
                    { id: 'waiting_approval' as const, label: 'Waiting Approval', count: counts.waiting_approval },
                    { id: 'waiting_pricing' as const, label: 'Waiting Pricing (Admin)', count: counts.waiting_pricing },
                    { id: 'pending_part' as const, label: 'Pending Part', count: counts.pending_part },
                    { id: 'in_progress' as const, label: 'On Process', count: counts.in_progress },
                  ].map(f => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() =>
                        setPendingModal(prev => (prev ? { ...prev, filterMode: f.id } : null))
                      }
                      className={`px-3 py-1 rounded-md text-xs font-semibold border transition inline-flex items-center gap-1.5 ${
                        pendingModal.filterMode === f.id
                          ? 'bg-black text-white border-black'
                          : 'bg-white text-black/70 border-black/15 hover:border-black hover:text-black'
                      }`}
                    >
                      <span>{f.label}</span>
                      <span
                        className={`text-[10px] font-mono px-1 rounded-sm tabular-nums ${
                          pendingModal.filterMode === f.id
                            ? 'bg-white/20 text-white'
                            : 'bg-neutral-100 text-black/60'
                        }`}
                      >
                        {f.count}
                      </span>
                    </button>
                  ))}
                </div>

                <div className="relative w-full sm:w-64">
                  <Search size={13} className="absolute left-3 top-1/2 -translate-y-1/2 text-black/40" />
                  <EnterSearchInput
                    value={pendingModal.search}
                    onSearch={(term) => setPendingModal(prev => (prev ? { ...prev, search: term } : null))
                    }
                    placeholder="Cari nama, produk, teknisi ↵"
                    className="w-full h-8 pl-8 pr-3 rounded-lg border border-black/15 bg-white text-xs text-black outline-none focus:border-black"
                  />
                </div>
              </div>

              {/* Body */}
              <div className="flex-1 overflow-auto custom-scrollbar">
                {filtered.length === 0 ? (
                  <div className="p-10 text-center text-xs text-black/45">
                    Tidak ada tiket yang cocok dengan filter ini.
                  </div>
                ) : (
                  <table className="w-full border-collapse text-xs">
                    <thead className="sticky top-0 z-10 bg-neutral-50 text-[10px] uppercase tracking-[0.12em] text-black/50 border-b border-black/10">
                      <tr>
                        <th className="text-left px-3.5 py-2.5 font-semibold">Kat</th>
                        <th className="text-left px-3 py-2.5 font-semibold">Tgl Masuk</th>
                        <th className="text-left px-3 py-2.5 font-semibold">Tiket</th>
                        <th className="text-left px-3 py-2.5 font-semibold">Pelanggan</th>
                        <th className="text-left px-3 py-2.5 font-semibold">Produk &amp; Cabang</th>
                        <th className="text-left px-3 py-2.5 font-semibold">Teknisi</th>
                        <th className="text-left px-3 py-2.5 font-semibold">Status</th>
                        <th className="text-left px-3 py-2.5 font-semibold">Catatan Ringkas</th>
                        <th className="text-right px-3 py-2.5 font-semibold">Umur</th>
                        <th className="text-right px-3.5 py-2.5 font-semibold">Aksi</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-black/5">
                      {filtered.map(item => {
                        const hasWa = !!normalizePhone(item.phone);
                        return (
                          <tr
                            key={item.id}
                            className="hover:bg-neutral-50/80 transition"
                          >
                            <td className="px-3.5 py-2.5 font-mono font-semibold text-black whitespace-nowrap">
                              <span className="px-1.5 py-0.5 rounded-sm bg-neutral-100 text-[10px]">
                                {item.category}
                              </span>
                            </td>
                            <td className="px-3 py-2.5 whitespace-nowrap text-black/70 font-mono tabular-nums">
                              {item.dateIn}
                            </td>
                            <td className="px-3 py-2.5 whitespace-nowrap font-mono text-[11px] font-semibold text-black">
                              <div>{item.id}</div>
                              {!!item.liveTicket?.invoiceNumber && (
                                <div className="text-[10px] font-normal text-black/45">
                                  Inv: {String(item.liveTicket.invoiceNumber)}
                                </div>
                              )}
                            </td>
                            <td className="px-3 py-2.5 font-semibold text-black">
                              <div>{item.customerName}</div>
                              {item.phone && (
                                <div className="text-[10px] font-normal text-black/45 font-mono">{item.phone}</div>
                              )}
                            </td>
                            <td className="px-3 py-2.5 text-black/75">
                              <div className="font-semibold text-black">{item.productName}</div>
                              <div className="text-[11px] text-black/45">{item.store}</div>
                            </td>
                            <td className="px-3 py-2.5 whitespace-nowrap">
                              <span
                                className={`px-2 py-0.5 rounded-sm text-[11px] font-medium ${
                                  item.technician === 'Belum ditugaskan'
                                    ? 'bg-rose-50 text-rose-700 border border-rose-200'
                                    : 'bg-neutral-100 text-black'
                                }`}
                              >
                                {item.technician}
                              </span>
                            </td>
                            <td className="px-3 py-2.5 whitespace-nowrap">
                              <span
                                className={`px-2 py-0.5 rounded-sm text-[11px] font-medium border ${
                                  item.isWaitingApproval
                                    ? 'bg-neutral-100 text-black border-black/15'
                                    : 'bg-white text-black/80 border-black/15'
                                }`}
                              >
                                {item.techStatus}
                              </span>
                              {item.isWaitingPricing && (
                                <span className="block mt-1 w-fit px-2 py-0.5 rounded-full text-[11px] font-semibold bg-orange-50 text-orange-700 border border-orange-200">Harga belum diajukan</span>
                              )}
                            </td>
                            <td className="px-3 py-2.5 text-black/70 max-w-[240px]" title={item.reason || undefined}>
                              {item.pendingPart && (
                                <span className="inline-block px-1.5 py-0.5 rounded-sm bg-neutral-100 border border-black/10 text-black font-semibold text-[10px] mb-1">
                                  {item.pendingPart}
                                </span>
                              )}
                              {item.reason && (
                                <p className="text-[11px] text-black/60 line-clamp-2 leading-snug">{item.reason}</p>
                              )}
                              {!item.pendingPart && !item.reason && <span className="text-black/25">-</span>}
                            </td>
                            <td className="px-3 py-2.5 text-right whitespace-nowrap font-mono font-bold tabular-nums text-rose-600">
                              {item.ageDays != null ? `${item.ageDays} hr` : '-'}
                            </td>
                            <td className="px-3.5 py-2.5 text-right whitespace-nowrap">
                              <div className="inline-flex items-center justify-end gap-1.5">
                                {hasWa && (
                                  <button
                                    type="button"
                                    onClick={() => openWaChat(item.liveTicket)}
                                    className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold transition cursor-pointer ${
                                      item.isWaitingApproval
                                        ? 'bg-emerald-600 hover:bg-emerald-700 text-white shadow-2xs'
                                        : 'bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200'
                                    }`}
                                    title="Kirim pesan WhatsApp pakai template otomatis sesuai status tiket"
                                  >
                                    <MessageCircle size={11} />
                                    WA
                                  </button>
                                )}
                                {onOpenTicket && (
                                  <button
                                    type="button"
                                    onClick={() => onOpenTicket(item.liveTicket)}
                                    className="px-2.5 py-1 rounded-lg bg-black hover:bg-gray-800 text-white text-[11px] font-bold transition cursor-pointer"
                                  >
                                    Buka →
                                  </button>
                                )}
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                )}
              </div>
            </div>
          </div>
        );
      })()}

      {/* MODAL KELOLA & TAUTKAN PENDING SPAREPART (LIVE APP) */}
      {sparepartModal && (() => {
        const q = sparepartModal.search.trim().toLowerCase();

        const allRows: ModalTicketRow[] = (() => {
          if (!sparepartModal.scopeAllMonths) {
            return sparepartModal.logItems.map(logItem => {
              const liveTicket = mergedTickets.find(t => t.id === logItem.id) || null;
              const patchedManual = localTicketPatches[logItem.id]?.manualPendingPart;
              const patchedNote = localTicketPatches[logItem.id]?.manualPendingPartNote;
              const isPendingInApp =
                patchedManual !== undefined
                  ? !!patchedManual || (liveTicket ? isTicketPendingPart(liveTicket) : false)
                  : logItem.isPendingNow;

              const showLiveDiff =
                logItem.currentStatus &&
                logItem.statusInMonth &&
                logItem.currentStatus.toLowerCase() !== logItem.statusInMonth.toLowerCase();

              return {
                key: `fb:${logItem.id}`,
                ticketId: logItem.id,
                liveTicket,
                logItem,
                productName: logItem.productName,
                refLabel: `#${logItem.id}`,
                customerName: logItem.customerName,
                category: logItem.category,
                dateIn: logItem.createdDate,
                technician: logItem.technician,
                statusLabel: logItem.statusInMonth,
                currentStatusNote: showLiveDiff ? logItem.currentStatus : undefined,
                hadSparepartLog: logItem.hadSparepartInMonth || logItem.hadSparepartEver,
                logSnippet:
                  logItem.sparepartLogSnippet ||
                  logItem.latestLogInMonth ||
                  (patchedNote ? String(patchedNote) : undefined),
                logDate: logItem.sparepartLogDate || logItem.latestLogDate || undefined,
                isPendingInView: isPendingInApp,
                pendingDetailLabel: logItem.hadSparepartInMonth
                  ? `Log ${sparepartModal.monthLabel}: Waiting Sparepart`
                  : logItem.manualPendingPartNote || undefined,
              };
            });
          }

          return brandScopedTickets
            .filter(isSummaryIncludedTicket)
            .filter(t => sparepartModal.category === 'ALL' || inferServiceCategory(t) === sparepartModal.category)
            .filter(t => !isTicketDone(t))
            .map(t => {
              const d = toDateObj(t.createdAt || t.updatedAt);
              const dateText = d
                ? `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}`
                : '-';
              const reasons = getPendingPartReasons(t);
              return {
                key: `live:${t.id}`,
                ticketId: t.id,
                liveTicket: t,
                logItem: {
                  id: t.id,
                  invoiceNumber: String(t.invoiceNumber || ''),
                  productName: String(t.productName || '-'),
                  customerName: String(t.userName || t.guestName || 'Pelanggan'),
                  category: inferServiceCategory(t),
                  createdDate: dateText,
                  createdMonthKey: '',
                  technician: String(t.agentName || 'Belum ada teknisi'),
                  currentStatus: String(t.status || '-'),
                  statusInMonth: String(t.status || '-'),
                  hadSparepartInMonth: isTicketPendingPart(t),
                  hadSparepartEver: isTicketPendingPart(t),
                  isPendingNow: isTicketPendingPart(t),
                  manualPendingPart: !!t.manualPendingPart,
                  manualPendingPartNote: String(t.manualPendingPartNote || ''),
                  sparepartLogSnippet: '',
                  sparepartLogDate: '',
                  latestLogInMonth: '',
                  latestLogDate: '',
                  monthLogCount: 0,
                },
                productName: String(t.productName || '-'),
                refLabel: `#${t.id}`,
                customerName: String(t.userName || t.guestName || 'Pelanggan'),
                category: inferServiceCategory(t),
                dateIn: dateText,
                technician: String(t.agentName || (t.agentEmail ? String(t.agentEmail).split('@')[0] : 'Belum ada teknisi')),
                statusLabel: String(t.status || '-'),
                hadSparepartLog: isTicketPendingPart(t) || Number(t.waitingSparepartMs || 0) > 0,
                logSnippet: reasons[0] ? `${reasons[0].label}${reasons[0].detail ? ` (${reasons[0].detail})` : ''}` : undefined,
                isPendingInView: isTicketPendingPart(t),
                pendingDetailLabel: reasons[0] ? `${reasons[0].label}${reasons[0].detail ? ` (${reasons[0].detail})` : ''}` : undefined,
              };
            });
        })();

        const matchRowQuery = (r: ModalTicketRow) => {
          if (!q) return true;
          return [r.refLabel, r.customerName, r.productName, r.technician, r.statusLabel, r.logSnippet, r.pendingDetailLabel]
            .map(v => String(v || '').toLowerCase())
            .some(s => s.includes(q));
        };

        const currentPendingList = allRows.filter(r => r.isPendingInView).filter(matchRowQuery);
        const rawCandidates = allRows.filter(r => !r.isPendingInView).filter(matchRowQuery);
        const logMatchedCandidateCount = rawCandidates.filter(r => r.hadSparepartLog).length;
        const candidateList = sparepartModal.onlySparepartLogs
          ? rawCandidates.filter(r => r.hadSparepartLog)
          : rawCandidates;

        const toggleSelect = (key: string) => {
          setSparepartModal(prev => {
            if (!prev) return null;
            const exists = prev.selectedKeys.includes(key);
            return {
              ...prev,
              selectedKeys: exists ? prev.selectedKeys.filter(x => x !== key) : [...prev.selectedKeys, key],
            };
          });
        };

        const selectedRows = candidateList.filter(r => sparepartModal.selectedKeys.includes(r.key));
        const scopeLabel = sparepartModal.scopeAllMonths ? 'Semua Bulan Aktif' : sparepartModal.monthLabel;
        const catLabel = sparepartModal.category === 'ALL' ? 'CE · PRO · BRV' : sparepartModal.category;
        const isLoadingList = !sparepartModal.scopeAllMonths && sparepartModal.logsLoading;

        return (
          <div
            className="fixed inset-0 z-50 bg-black/45 backdrop-blur-xs flex items-center justify-center p-4"
            onClick={() => setSparepartModal(null)}
          >
            <div
              className="bg-white w-full max-w-3xl max-h-[86vh] rounded-3xl shadow-2xl border border-gray-200 flex flex-col overflow-hidden"
              onClick={e => e.stopPropagation()}
            >
              <div className="px-6 pt-5 pb-0 border-b border-gray-200 shrink-0">
                <div className="flex items-start justify-between gap-4">
                  <div>
                    <h3 className="text-lg font-black text-black tracking-tight">Pending Sparepart</h3>
                    <p className="text-xs text-gray-500 mt-0.5">
                      {catLabel} · {scopeLabel} ·{' '}
                      {!sparepartModal.scopeAllMonths
                        ? `Riwayat status & log Firebase bulan ${sparepartModal.monthLabel}`
                        : 'Data tiket aktif di App (Live)'}
                    </p>
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setSparepartModal(prev => (prev ? { ...prev, showGuide: !prev.showGuide } : null))}
                      className={`h-8 px-3 rounded-full text-xs font-semibold inline-flex items-center gap-1.5 border transition cursor-pointer ${
                        sparepartModal.showGuide
                          ? 'bg-gray-900 text-white border-gray-900'
                          : 'bg-white text-gray-600 border-gray-200 hover:border-gray-400 hover:text-black'
                      }`}
                    >
                      <Info size={13} />
                      <span>Syarat &amp; Alur</span>
                    </button>
                    <button
                      type="button"
                      aria-label="Tutup"
                      onClick={() => setSparepartModal(null)}
                      className="w-8 h-8 rounded-full flex items-center justify-center text-gray-400 hover:text-black hover:bg-gray-100 transition cursor-pointer"
                    >
                      <X size={16} />
                    </button>
                  </div>
                </div>

                <div className="flex items-center justify-between gap-4 mt-4">
                  <div className="flex items-center gap-6">
                    <button
                      type="button"
                      onClick={() => setSparepartModal(prev => (prev ? { ...prev, modalTab: 'link' } : null))}
                      className={`pb-2.5 text-xs font-bold border-b-2 -mb-px transition cursor-pointer ${
                        sparepartModal.modalTab === 'link'
                          ? 'border-black text-black'
                          : 'border-transparent text-gray-400 hover:text-gray-700'
                      }`}
                    >
                      Tautkan Tiket ({rawCandidates.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => setSparepartModal(prev => (prev ? { ...prev, modalTab: 'active' } : null))}
                      className={`pb-2.5 text-xs font-bold border-b-2 -mb-px transition cursor-pointer ${
                        sparepartModal.modalTab === 'active'
                          ? 'border-black text-black'
                          : 'border-transparent text-gray-400 hover:text-gray-700'
                      }`}
                    >
                      Sudah Terhitung ({currentPendingList.length})
                    </button>
                  </div>

                  <div className="pb-2 flex items-center gap-1 text-[11px] font-semibold">
                    <button
                      type="button"
                      onClick={() => setSparepartModal(prev => (prev ? { ...prev, scopeAllMonths: false, selectedKeys: [] } : null))}
                      className={`px-2.5 py-1 rounded-lg transition cursor-pointer ${
                        !sparepartModal.scopeAllMonths ? 'bg-gray-100 text-black font-bold' : 'text-gray-400 hover:text-black'
                      }`}
                    >
                      {sparepartModal.monthLabel}
                    </button>
                    <button
                      type="button"
                      onClick={() => setSparepartModal(prev => (prev ? { ...prev, scopeAllMonths: true, selectedKeys: [] } : null))}
                      className={`px-2.5 py-1 rounded-lg transition cursor-pointer ${
                        sparepartModal.scopeAllMonths ? 'bg-gray-100 text-black font-bold' : 'text-gray-400 hover:text-black'
                      }`}
                    >
                      Semua Bulan (Live)
                    </button>
                  </div>
                </div>
              </div>

              {sparepartModal.showGuide && (
                <div className="px-6 py-3.5 bg-gray-50 border-b border-gray-200 text-xs text-gray-600 space-y-1.5 leading-relaxed shrink-0">
                  <p>
                    <b className="text-black">Sumber dari Log Firebase:</b> sistem membaca subkoleksi <code className="text-black font-semibold">tickets/{'{id}'}/logs</code> untuk melacak kejadian <i>Waiting Sparepart / Butuh Sparepart / Stok Kosong</i> pada bulan {sparepartModal.monthLabel}.
                  </p>
                  <p>
                    <b className="text-black">Syarat status:</b> hanya tiket yang unitnya sudah masuk bengkel (<code className="text-black font-semibold">Consultation</code>, <code className="text-black font-semibold">Awaiting Device</code>, dan <code className="text-black font-semibold">Cancelled</code> dikecualikan).
                  </p>
                </div>
              )}

              <div className="px-6 pt-4 pb-2 space-y-2.5 shrink-0">
                <div className="flex flex-col sm:flex-row sm:items-center gap-2">
                  <div className="relative flex-1">
                    <Search size={14} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-gray-400" />
                    <EnterSearchInput
                      value={sparepartModal.search}
                      onSearch={(term) => setSparepartModal(prev => (prev ? { ...prev, search: term } : null))}
                      placeholder="Cari ID tiket, pelanggan, produk, atau isi log ↵"
                      className="w-full h-9 pl-9 pr-3 rounded-xl bg-gray-50 border border-gray-200 text-xs text-gray-900 placeholder:text-gray-400 outline-none focus:bg-white focus:border-black transition"
                    />
                  </div>

                  {sparepartModal.modalTab === 'link' && !sparepartModal.scopeAllMonths && (
                    <button
                      type="button"
                      onClick={() =>
                        setSparepartModal(prev => (prev ? { ...prev, onlySparepartLogs: !prev.onlySparepartLogs } : null))
                      }
                      className={`h-9 px-3.5 rounded-xl border text-xs font-bold whitespace-nowrap inline-flex items-center gap-1.5 transition cursor-pointer ${
                        sparepartModal.onlySparepartLogs
                          ? 'bg-amber-600 text-white border-amber-600'
                          : 'bg-white text-gray-700 border-gray-200 hover:border-gray-400'
                      }`}
                    >
                      <span className={`w-1.5 h-1.5 rounded-full ${sparepartModal.onlySparepartLogs ? 'bg-white' : 'bg-amber-500'}`} />
                      Ada Log Sparepart ({logMatchedCandidateCount})
                    </button>
                  )}
                </div>

                {sparepartModal.error && (
                  <div className="px-3.5 py-2.5 rounded-xl bg-rose-50 border border-rose-200 text-xs font-semibold text-rose-700">
                    {sparepartModal.error}
                  </div>
                )}
                {sparepartModal.resultMsg && (
                  <div className="px-3.5 py-2.5 rounded-xl bg-emerald-50 border border-emerald-200 text-xs font-semibold text-emerald-800">
                    {sparepartModal.resultMsg}
                  </div>
                )}
              </div>

              <div className="flex-1 overflow-auto custom-scrollbar px-6 pb-4">
                {isLoadingList ? (
                  <div className="py-16 text-center space-y-2">
                    <RefreshCw size={20} className="animate-spin text-gray-400 mx-auto" />
                    <p className="text-xs text-gray-500 font-medium">Memuat data...</p>
                  </div>
                ) : sparepartModal.modalTab === 'link' ? (
                  candidateList.length === 0 ? (
                    <div className="py-16 text-center space-y-2">
                      <p className="text-xs font-semibold text-gray-500">
                        {sparepartModal.onlySparepartLogs
                          ? `Tidak ada tiket lain dengan log sparepart di ${scopeLabel}.`
                          : `Tidak ada tiket tersedia di ${scopeLabel}.`}
                      </p>
                      {sparepartModal.onlySparepartLogs ? (
                        <button
                          type="button"
                          onClick={() => setSparepartModal(prev => (prev ? { ...prev, onlySparepartLogs: false } : null))}
                          className="text-xs font-bold text-black underline underline-offset-2 cursor-pointer"
                        >
                          Tampilkan semua tiket {scopeLabel} →
                        </button>
                      ) : (
                        !sparepartModal.scopeAllMonths && (
                          <button
                            type="button"
                            onClick={() => setSparepartModal(prev => (prev ? { ...prev, scopeAllMonths: true } : null))}
                            className="text-xs font-bold text-black underline underline-offset-2 cursor-pointer"
                          >
                            Lihat semua bulan aktif (Live) →
                          </button>
                        )
                      )}
                    </div>
                  ) : (
                    <div className="divide-y divide-gray-100">
                      {candidateList.map(r => {
                        const checked = sparepartModal.selectedKeys.includes(r.key);
                        return (
                          <label
                            key={r.key}
                            className={`py-3.5 px-2 -mx-2 rounded-xl flex items-start justify-between gap-4 cursor-pointer transition ${
                              checked ? 'bg-gray-50' : 'hover:bg-gray-50/70'
                            }`}
                          >
                            <div className="flex items-start gap-3.5 min-w-0">
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() => toggleSelect(r.key)}
                                className="w-4 h-4 rounded accent-black shrink-0 mt-1"
                              />
                              <div className="min-w-0">
                                <div className="flex items-center gap-2">
                                  {r.hadSparepartLog && <span className="w-2 h-2 rounded-full bg-amber-500 shrink-0" />}
                                  <span className="text-sm font-bold text-gray-900 truncate">{r.productName}</span>
                                  <span className="font-mono text-[11px] font-semibold text-gray-400 shrink-0">{r.refLabel}</span>
                                </div>
                                <p className="text-xs text-gray-500 truncate mt-0.5">
                                  {r.customerName} · {r.category} · Masuk {r.dateIn} · {r.technician}
                                  {r.currentStatusNote ? ` · Kini: ${r.currentStatusNote}` : ''}
                                </p>
                                {r.logSnippet && (
                                  <p className={`text-[11px] truncate mt-1 ${r.hadSparepartLog ? 'text-amber-700 font-medium' : 'text-gray-400'}`}>
                                    {r.logDate ? `${r.logDate} · ` : ''}{r.logSnippet}
                                  </p>
                                )}
                              </div>
                            </div>

                            <span
                              className={`text-xs font-semibold whitespace-nowrap shrink-0 mt-0.5 ${
                                r.statusLabel.toLowerCase().includes('sparepart') ? 'text-amber-700 font-bold' : 'text-gray-600'
                              }`}
                            >
                              {r.statusLabel}
                            </span>
                          </label>
                        );
                      })}
                    </div>
                  )
                ) : currentPendingList.length === 0 ? (
                  <div className="py-16 text-center space-y-2">
                    <p className="text-xs font-semibold text-gray-500">
                      Belum ada tiket Pending Sparepart untuk {scopeLabel}.
                    </p>
                    <button
                      type="button"
                      onClick={() => setSparepartModal(prev => (prev ? { ...prev, modalTab: 'link' } : null))}
                      className="text-xs font-bold text-black underline underline-offset-2 cursor-pointer"
                    >
                      + Tautkan tiket sekarang →
                    </button>
                  </div>
                ) : (
                  <div className="divide-y divide-gray-100">
                    {currentPendingList.map(r => {
                      const isWaitingStatus = r.liveTicket?.status === 'Waiting Sparepart';
                      const canUnlink = !!r.liveTicket?.manualPendingPart || isWaitingStatus;
                      return (
                        <div key={r.key} className="py-3.5 flex items-center justify-between gap-4">
                          <div className="min-w-0">
                            <div className="flex items-center gap-2">
                              <span className="w-2 h-2 rounded-full shrink-0 bg-amber-500" />
                              <span className="text-sm font-bold text-gray-900 truncate">{r.productName}</span>
                              <span className="font-mono text-[11px] font-semibold text-gray-400 shrink-0">{r.refLabel}</span>
                            </div>
                            <p className="text-xs text-gray-500 truncate mt-0.5 pl-4">
                              {r.customerName} · {r.statusLabel}
                              {r.currentStatusNote ? ` · Kini: ${r.currentStatusNote}` : ''}
                              {r.pendingDetailLabel ? ` · ${r.pendingDetailLabel}` : ''}
                            </p>
                          </div>

                          <div className="flex items-center gap-3 shrink-0">
                            {r.liveTicket && onOpenTicket && (
                              <button
                                type="button"
                                onClick={() => onOpenTicket(r.liveTicket!)}
                                className="text-xs font-bold text-gray-700 hover:text-black cursor-pointer"
                              >
                                Buka →
                              </button>
                            )}
                            {canUnlink && (
                              <button
                                type="button"
                                disabled={sparepartModal.submitting}
                                onClick={() => void handleUnlinkPendingSparepart(r, isWaitingStatus)}
                                className="text-xs font-bold text-rose-600 hover:text-rose-800 disabled:opacity-40 cursor-pointer"
                              >
                                Lepas
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {sparepartModal.modalTab === 'link' && (
                <div className="px-6 py-4 border-t border-gray-200 bg-gray-50/70 space-y-3 shrink-0">
                  <div className="flex flex-col sm:flex-row sm:items-center gap-3">
                    <input
                      type="text"
                      value={sparepartModal.note}
                      onChange={e => setSparepartModal(prev => (prev ? { ...prev, note: e.target.value } : null))}
                      placeholder="Catatan part kosong (opsional, cth: Driver kiri inden)"
                      className="flex-1 h-9 px-3.5 rounded-xl bg-white border border-gray-200 text-xs text-gray-900 placeholder:text-gray-400 outline-none focus:border-black"
                    />
                    {selectedRows.some(r => !!r.ticketId) && (
                      <label className="flex items-center gap-2 text-xs text-gray-600 cursor-pointer select-none shrink-0">
                        <input
                          type="checkbox"
                          checked={sparepartModal.setStatusWaitingSparepart}
                          onChange={e =>
                            setSparepartModal(prev => (prev ? { ...prev, setStatusWaitingSparepart: e.target.checked } : null))
                          }
                          className="w-4 h-4 rounded accent-black shrink-0"
                        />
                        <span>Set status App ke <b>Waiting Sparepart</b></span>
                      </label>
                    )}
                  </div>

                  <div className="flex items-center justify-between gap-3">
                    <span className="text-xs text-gray-500">
                      {selectedRows.length > 0
                        ? `${selectedRows.length} tiket dipilih`
                        : 'Pilih tiket di atas untuk ditandai Pending Sparepart'}
                    </span>
                    <button
                      type="button"
                      disabled={selectedRows.length === 0 || sparepartModal.submitting}
                      onClick={() => void handleLinkPendingSparepart(selectedRows)}
                      className="h-9 px-5 rounded-full bg-black hover:bg-gray-800 text-white text-xs font-bold inline-flex items-center gap-2 transition disabled:opacity-35 cursor-pointer"
                    >
                      {sparepartModal.submitting ? (
                        <>
                          <RefreshCw size={13} className="animate-spin" /> Menyimpan...
                        </>
                      ) : (
                        <>
                          <Link2 size={13} /> Tandai {selectedRows.length || ''} Pending Part
                        </>
                      )}
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        );
      })()}
    </div>
  );
}
