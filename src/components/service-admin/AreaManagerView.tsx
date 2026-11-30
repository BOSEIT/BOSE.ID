"use client";

import { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle, ArrowRight, Bot, CheckCircle2, ChevronRight, Clock,
  Headset, Loader2, MoreHorizontal, PauseCircle, RotateCcw, Search,
  Send, Sparkles, UserCheck, Wrench, X
} from 'lucide-react';
import toast from 'react-hot-toast';
import { collection, doc, onSnapshot, query, where } from 'firebase/firestore';
import { auth, db } from '@/lib/firebase';
import {
  auditConcernsForAreaManager,
  WORKSHOP_LOAD_MODES,
  type AreaManagerIssue,
  type ManagerDivision,
  type WorkshopLoadMode,
} from '@/lib/areaManagerAudit';
import type {
  BoardAuditAiResult,
  TicketInvestigationResult,
} from '@/app/api/service/area-manager/route';
import ProcessTicketModal from './ProcessTicketModal';
import TicketDrawer from './TicketDrawer';
import type { TicketWorkspaceTab } from './TicketWorkspace';
import { canManageAllTechArea, canOpenChatRoom, isFrontlinerAgent } from '@/lib/serviceRoles';

interface AreaManagerViewProps {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  agent: any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  tickets: Array<Record<string, any> & { id: string }>;
  stores?: Array<{ id: string; name?: string }>;
  activeBrandFilter: string;
  setActiveTab?: (tab: string) => void;
  setSelectedChatTicketId?: (id: string | null) => void;
  defaultDivision?: ManagerDivision;
}

interface StaffTechOption {
  email: string;
  name: string;
}

const QUICK_TICKET_QUESTIONS = [
  'Kenapa macet & langkah tercepatnya apa?',
  'Susun teguran singkat untuk PIC',
];

const QUICK_EXECUTIVE_QUESTIONS: Record<ManagerDivision, string[]> = {
  AFTER_SALES: [
    'Mana 5 prioritas utama hari ini?',
    'Chat customer mana yang paling rawan?',
  ],
  TECH: [
    'Mana unit antrean yang wajib ditarik duluan?',
    'Bagaimana pembagian beban ke 5 teknisi?',
  ],
};

function formatShortDate(ms: number): string {
  if (!ms) return '';
  return new Intl.DateTimeFormat('id-ID', {
    timeZone: 'Asia/Jakarta',
    day: 'numeric',
    month: 'short',
  }).format(new Date(ms));
}

export default function AreaManagerView({
  agent,
  tickets,
  stores: storesProp,
  activeBrandFilter,
  setActiveTab,
  setSelectedChatTicketId,
  defaultDivision = 'AFTER_SALES',
}: AreaManagerViewProps) {
  const canSeeAllTech = canManageAllTechArea(agent);
  const canSeeAfterSales = agent?.role === 'SUPERADMIN' || (agent?.role === 'AFTER_SALES' && !isFrontlinerAgent(agent));
  const readOnly = isFrontlinerAgent(agent);

  const initialDiv: ManagerDivision = canSeeAfterSales ? defaultDivision : 'TECH';
  const [division, setDivision] = useState<ManagerDivision>(initialDiv);
  const [loadMode, setLoadMode] = useState<WorkshopLoadMode>('busy');
  const [savingLoadMode, setSavingLoadMode] = useState(false);

  const [fetchedStores, setFetchedStores] = useState<Array<{ id: string; name?: string }>>([]);
  const [techRoster, setTechRoster] = useState<StaffTechOption[]>([]);

  useEffect(() => {
    if (storesProp && storesProp.length > 0) return;
    const unsub = onSnapshot(
      collection(db, 'stores'),
      snap => setFetchedStores(snap.docs.map(d => ({ id: d.id, name: String(d.data()?.name || d.id) }))),
      () => {}
    );
    return () => unsub();
  }, [storesProp]);

  useEffect(() => {
    const unsub = onSnapshot(
      doc(db, 'settings', 'area_manager'),
      snap => {
        const raw = String(snap.data()?.loadMode || '');
        if (raw === 'normal' || raw === 'busy' || raw === 'peak') setLoadMode(raw);
      },
      () => {}
    );
    return () => unsub();
  }, []);

  useEffect(() => {
    if (!canSeeAllTech) return;
    const unsub = onSnapshot(
      query(collection(db, 'users'), where('role', 'in', ['TECH', 'SUPERADMIN', 'AFTER_SALES'])),
      snap => {
        const list: StaffTechOption[] = [];
        snap.docs.forEach(d => {
          const u = d.data();
          const email = String(u.email || '').trim();
          const isTech = u.role === 'TECH' || u.permissions?.techwork;
          if (email && isTech && u.isApproved !== false) {
            list.push({ email, name: String(u.fullName || u.firstName || email.split('@')[0]) });
          }
        });
        setTechRoster(list.sort((a, b) => a.name.localeCompare(b.name)));
      },
      () => {}
    );
    return () => unsub();
  }, [canSeeAllTech]);

  const stores = storesProp && storesProp.length > 0 ? storesProp : fetchedStores;

  const [categoryFilter, setCategoryFilter] = useState<string>('ALL');
  const [techFilterEmail, setTechFilterEmail] = useState<string>('ALL');
  const [showSnoozed, setShowSnoozed] = useState(false);
  const [showAllRows, setShowAllRows] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');

  // Menu aksi per baris (menghindari deretan 5 tombol bertumpuk di setiap baris)
  const [openMenuKey, setOpenMenuKey] = useState<string | null>(null);
  const [assignPickerKey, setAssignPickerKey] = useState<string | null>(null);
  const [busyTicketId, setBusyTicketId] = useState<string | null>(null);

  // Slide-over AI Manager (hanya terbuka saat manager meminta — tidak memakan layar utama)
  const [aiDrawerOpen, setAiDrawerOpen] = useState(false);
  const [selectedIssue, setSelectedIssue] = useState<AreaManagerIssue | null>(null);
  const [customQuestion, setCustomQuestion] = useState('');
  const [investigating, setInvestigating] = useState(false);
  const [investigationCache, setInvestigationCache] = useState<
    Record<string, { source: 'ai' | 'rules'; data: TicketInvestigationResult; asked: string }>
  >({});
  const [pushDraft, setPushDraft] = useState('');
  const [pushTarget, setPushTarget] = useState<'TECH' | 'ADMIN'>(initialDiv === 'TECH' ? 'TECH' : 'ADMIN');
  const [pushing, setPushing] = useState(false);

  const [autoScanning, setAutoScanning] = useState(false);
  const [lastScanReport, setLastScanReport] = useState<{
    scanned: number;
    skippedUnchanged: number;
    escalatedCount: number;
    pushedCount: number;
  } | null>(null);

  const [boardQuestion, setBoardQuestion] = useState('');
  const [auditingBoard, setAuditingBoard] = useState(false);
  const [boardAuditCache, setBoardAuditCache] = useState<
    Partial<Record<ManagerDivision, { source: 'ai' | 'rules'; data: BoardAuditAiResult }>>
  >({});

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const [processModalTicket, setProcessModalTicket] = useState<any | null>(null);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const [panelTicket, setPanelTicket] = useState<{ ticket: any; tab: TicketWorkspaceTab } | null>(null);

  const scopedTickets = useMemo(() => {
    if (activeBrandFilter === 'All') return tickets;
    return tickets.filter(t => t.brand === activeBrandFilter);
  }, [tickets, activeBrandFilter]);

  const audit = useMemo(
    () =>
      auditConcernsForAreaManager({
        tickets: scopedTickets,
        stores,
        loadMode,
        canViewAllTech: canSeeAllTech,
        viewerEmail: agent?.email,
      }),
    [scopedTickets, stores, loadMode, canSeeAllTech, agent?.email]
  );

  const activeList = division === 'TECH'
    ? (showSnoozed ? audit.snoozedTechIssues : audit.techIssues)
    : (showSnoozed ? audit.snoozedAfterSalesIssues : audit.afterSalesIssues);
  const activeSummary = division === 'TECH' ? audit.techSummary : audit.afterSalesSummary;

  const filteredIssues = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return activeList.filter(item => {
      if (categoryFilter !== 'ALL' && item.category !== categoryFilter) return false;
      if (division === 'TECH' && techFilterEmail !== 'ALL') {
        if (techFilterEmail === 'UNCLAIMED') {
          if (item.category !== 'TECH_QUEUE_UNCLAIMED') return false;
        } else if ((item.picEmail || '') !== techFilterEmail) {
          return false;
        }
      }
      if (!q) return true;
      return (
        item.ticketId.toLowerCase().includes(q) ||
        String(item.ticket.productName || '').toLowerCase().includes(q) ||
        String(item.ticket.userName || '').toLowerCase().includes(q) ||
        item.picName.toLowerCase().includes(q) ||
        item.headline.toLowerCase().includes(q)
      );
    });
  }, [activeList, categoryFilter, division, techFilterEmail, searchQuery]);

  const visibleRows = showAllRows || categoryFilter !== 'ALL' || techFilterEmail !== 'ALL' || searchQuery.trim()
    ? filteredIssues
    : filteredIssues.slice(0, 8);

  const switchDivision = (next: ManagerDivision) => {
    if (next === 'AFTER_SALES' && !canSeeAfterSales) return;
    setDivision(next);
    setCategoryFilter('ALL');
    setTechFilterEmail('ALL');
    setShowSnoozed(false);
    setShowAllRows(false);
    setSelectedIssue(null);
    setPushTarget(next === 'TECH' ? 'TECH' : 'ADMIN');
  };

  const getToken = async () => {
    const token = await auth.currentUser?.getIdToken();
    if (!token) throw new Error('Sesi login tidak ditemukan.');
    return token;
  };

  const handleChangeLoadMode = async (next: WorkshopLoadMode) => {
    if (!canSeeAllTech || savingLoadMode || next === loadMode) return;
    const prev = loadMode;
    setLoadMode(next);
    setSavingLoadMode(true);
    try {
      const token = await getToken();
      const res = await fetch('/api/service/area-manager', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ action: 'set_load_mode', mode: next }),
      });
      if (!res.ok) throw new Error('Gagal menyimpan mode beban.');
      toast.success(`Mode beban: ${WORKSHOP_LOAD_MODES[next].shortLabel}`);
    } catch (err) {
      setLoadMode(prev);
      toast.error(err instanceof Error ? err.message : 'Gagal mengubah mode beban.');
    } finally {
      setSavingLoadMode(false);
    }
  };

  const handleSnooze = async (ticketId: string, days: number, reason?: string) => {
    if (readOnly || busyTicketId) return;
    setBusyTicketId(ticketId);
    setOpenMenuKey(null);
    try {
      const token = await getToken();
      const res = await fetch('/api/service/area-manager', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ action: 'snooze_concern', ticketId, days, reason }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error || 'Gagal menunda.');
      toast.success(days > 0 ? `#${ticketId} ditunda ${days} hari.` : `#${ticketId} diaktifkan kembali.`);
      if (selectedIssue?.ticketId === ticketId && days > 0) setSelectedIssue(null);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Gagal memperbarui tunda.');
    } finally {
      setBusyTicketId(null);
    }
  };

  const handleAssignTech = async (ticketId: string, tech: StaffTechOption) => {
    if (!canSeeAllTech || busyTicketId) return;
    setBusyTicketId(ticketId);
    setAssignPickerKey(null);
    setOpenMenuKey(null);
    try {
      const token = await getToken();
      const res = await fetch('/api/service/area-manager', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          action: 'assign_tech',
          ticketId,
          agentEmail: tech.email,
          agentName: tech.name,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error || 'Gagal mengoper tiket.');
      toast.success(`#${ticketId} dioper ke ${tech.name}.`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Gagal mengoper tiket.');
    } finally {
      setBusyTicketId(null);
    }
  };

  const handleResolveEscalation = async (ticketId: string) => {
    if (readOnly || busyTicketId) return;
    setBusyTicketId(ticketId);
    setOpenMenuKey(null);
    try {
      const token = await getToken();
      const res = await fetch('/api/service/area-manager', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ action: 'resolve_escalation', ticketId }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error || 'Gagal menandai selesai.');
      toast.success(`Konsen #${ticketId} selesai.`);
      if (selectedIssue?.ticketId === ticketId) setSelectedIssue(null);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Gagal menyelesaikan konsen.');
    } finally {
      setBusyTicketId(null);
    }
  };

  const openAiForTicket = async (issue: AreaManagerIssue, questionOverride?: string) => {
    setSelectedIssue(issue);
    setAiDrawerOpen(true);
    setOpenMenuKey(null);
    setPushDraft(issue.suggestedPushNote);
    setPushTarget(issue.division === 'TECH' ? 'TECH' : 'ADMIN');

    const questionToAsk = (questionOverride ?? customQuestion).trim();
    const cacheKey = `${issue.division}:${issue.ticketId}:${questionToAsk || 'DEFAULT'}`;
    const cached = investigationCache[cacheKey];
    if (cached) {
      setPushDraft(cached.data.pushNoteDraft);
      setPushTarget(cached.data.targetTeam);
      return;
    }

    setInvestigating(true);
    try {
      const token = await getToken();
      const res = await fetch('/api/service/area-manager', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          action: 'investigate',
          ticketId: issue.ticketId,
          division: issue.division,
          question: questionToAsk || undefined,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error || 'Gagal menganalisa tiket.');
      const result = json.investigation as TicketInvestigationResult;
      setInvestigationCache(prev => ({
        ...prev,
        [cacheKey]: { source: json.source === 'ai' ? 'ai' : 'rules', data: result, asked: questionToAsk },
      }));
      setPushDraft(result.pushNoteDraft || issue.suggestedPushNote);
      setPushTarget(result.targetTeam || (issue.division === 'TECH' ? 'TECH' : 'ADMIN'));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Gagal menghubungi AI Manager.');
    } finally {
      setInvestigating(false);
    }
  };

  const runExecutiveAi = async (questionOverride?: string) => {
    setSelectedIssue(null);
    setAiDrawerOpen(true);
    const sourceList = audit[division === 'TECH' ? 'techIssues' : 'afterSalesIssues'].slice(0, 12);
    setAuditingBoard(true);
    try {
      const token = await getToken();
      const res = await fetch('/api/service/area-manager', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          action: 'audit_summary',
          division,
          focusQuestion: (questionOverride ?? boardQuestion).trim() || undefined,
          summaryCounts: activeSummary,
          capacityContext: {
            loadMode: audit.loadSpec.label,
            brandStats: audit.brandStats,
            techWorkloads: audit.techWorkloads,
          },
          topItems: sourceList.map(i => ({
            ticketId: i.ticketId,
            unit: i.ticket.productName || '-',
            status: i.ticket.status || '-',
            categoryLabel: i.categoryLabel,
            stageBusinessDays: i.stageBusinessDays,
            idleDays: i.idleDays,
            picName: i.picName,
            question: `${i.headline} (${i.contextNote})`,
          })),
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error || 'Gagal menjalankan analisa AI.');
      setBoardAuditCache(prev => ({
        ...prev,
        [division]: { source: json.source === 'ai' ? 'ai' : 'rules', data: json.audit as BoardAuditAiResult },
      }));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Gagal menjalankan analisa AI.');
    } finally {
      setAuditingBoard(false);
    }
  };

  const handleAutoScanChats = async () => {
    if (autoScanning || readOnly) return;
    setAutoScanning(true);
    try {
      const token = await getToken();
      const res = await fetch('/api/service/area-manager', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          action: 'auto_scan_chats',
          maxTickets: 12,
          autoPush: true,
          brandFilter: activeBrandFilter,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error || 'Gagal memindai chat AI.');
      setLastScanReport({
        scanned: Number(json.scanned || 0),
        skippedUnchanged: Number(json.skippedUnchanged || 0),
        escalatedCount: Number(json.escalatedCount || 0),
        pushedCount: Number(json.pushedCount || 0),
      });
      if (Number(json.scanned || 0) === 0) {
        toast('Semua chat terbaru sudah ter-audit.', { icon: '✓' });
      } else {
        toast.success(`Scan selesai: ${json.escalatedCount} eskalasi (${json.pushedCount} di-push).`);
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Gagal memindai chat.');
    } finally {
      setAutoScanning(false);
    }
  };

  const handlePushToPic = async () => {
    if (!selectedIssue || !pushDraft.trim() || readOnly) return;
    setPushing(true);
    try {
      const token = await getToken();
      const res = await fetch('/api/service/area-manager', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          action: 'push_pic',
          ticketId: selectedIssue.ticketId,
          target: pushTarget,
          note: pushDraft.trim(),
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error || 'Gagal mengirim push.');
      toast.success(`Push terkirim untuk #${selectedIssue.ticketId}.`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Gagal mengirim push.');
    } finally {
      setPushing(false);
    }
  };

  const activeInvestigation = useMemo(() => {
    if (!selectedIssue) return null;
    const key = `${selectedIssue.division}:${selectedIssue.ticketId}:${customQuestion.trim() || 'DEFAULT'}`;
    return (
      investigationCache[key] ||
      investigationCache[`${selectedIssue.division}:${selectedIssue.ticketId}:DEFAULT`] ||
      null
    );
  }, [selectedIssue, customQuestion, investigationCache]);

  const currentBoardAudit = boardAuditCache[division];
  const maxTechActive = Math.max(1, ...audit.techWorkloads.map(t => t.totalActive));

  // Overview KPI cards per divisi — clean, roomy, dan seluruh kartu bisa diklik untuk filter tabel
  const kpiCards = division === 'AFTER_SALES'
    ? [
        {
          id: 'AS_CHAT_ACTION',
          label: 'Chat & Minta Staf',
          count: audit.afterSalesSummary.byCategory.AS_CHAT_ACTION || 0,
          sub: 'Butuh balasan / koordinasi cabang',
          tone: 'rose' as const,
        },
        {
          id: 'AS_WORKSHOP_READY',
          label: 'Hasil Teknisi Mengendap',
          count: audit.afterSalesSummary.byCategory.AS_WORKSHOP_READY || 0,
          sub: 'Butuh harga atau belum kirim cabang',
          tone: 'amber' as const,
        },
        {
          id: 'AS_STALE_HANDOVER',
          label: 'ACC & Ambil Lama',
          count: audit.afterSalesSummary.byCategory.AS_STALE_HANDOVER || 0,
          sub: 'Lewat 4 hr ACC atau 14 hr mengendap',
          tone: 'neutral' as const,
        },
      ]
    : [
        {
          id: 'TECH_QUEUE_UNCLAIMED',
          label: 'Antrean Belum Diambil',
          count: audit.techSummary.byCategory.TECH_QUEUE_UNCLAIMED || 0,
          sub: `Lewat ${audit.loadSpec.inQueueMaxDays} hr kerja atau Prioritas`,
          tone: 'rose' as const,
        },
        {
          id: 'TECH_BENCH_STALLED',
          label: 'Mandek di Meja Teknisi',
          count: audit.techSummary.byCategory.TECH_BENCH_STALLED || 0,
          sub: `On Check >${audit.loadSpec.onCheckMaxDays}h atau Repair >${audit.loadSpec.repairMaxDays}h`,
          tone: 'amber' as const,
        },
        {
          id: 'TECH_PART_ANOMALY',
          label: 'Anomali Sparepart',
          count: audit.techSummary.byCategory.TECH_PART_ANOMALY || 0,
          sub: 'ACC tapi diam atau inden >10 hr',
          tone: 'neutral' as const,
        },
      ];

  return (
    <div
      className="flex-1 min-h-0 overflow-y-auto bg-[#FAFAFA]"
      onClick={() => {
        if (openMenuKey) setOpenMenuKey(null);
        if (assignPickerKey) setAssignPickerKey(null);
      }}
    >
      <div className="max-w-7xl mx-auto px-4 md:px-8 py-6 space-y-6">
        {/* 1. CLEAN EXECUTIVE HEADER */}
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2.5 flex-wrap">
              <h2 className="text-xl md:text-2xl font-bold tracking-tight text-black">
                {canSeeAfterSales || canSeeAllTech ? 'Area Manager' : 'Area Manager Saya'}
              </h2>
              <span className="text-[11px] font-semibold px-2.5 py-0.5 rounded-full border border-black/15 bg-white text-black/65">
                {canSeeAllTech ? 'Overview Tim' : 'Tiket Saya + Antrean'}
              </span>
              {activeBrandFilter !== 'All' && (
                <span className="text-[11px] font-bold px-2.5 py-0.5 rounded-full bg-black text-white">
                  {activeBrandFilter}
                </span>
              )}
            </div>
            <p className="text-xs text-black/50 mt-1">
              Klik kartu di bawah untuk fokus ke konsen tertentu · {activeSummary.healthySkippedCount} tiket normal tidak perlu tindakan
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Switcher After Sales vs Teknisi */}
            {canSeeAfterSales && (
              <div className="inline-flex items-center bg-white border border-black/10 rounded-xl p-1">
                <button
                  type="button"
                  onClick={() => switchDivision('AFTER_SALES')}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition cursor-pointer ${
                    division === 'AFTER_SALES' ? 'bg-black text-white' : 'text-black/60 hover:text-black'
                  }`}
                >
                  <Headset size={13} />
                  <span>After Sales</span>
                  <span className={`text-[11px] tabular-nums ${division === 'AFTER_SALES' ? 'text-white/80' : 'text-black/45'}`}>
                    {audit.afterSalesSummary.totalConcerns}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => switchDivision('TECH')}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition cursor-pointer ${
                    division === 'TECH' ? 'bg-black text-white' : 'text-black/60 hover:text-black'
                  }`}
                >
                  <Wrench size={13} />
                  <span>Teknisi</span>
                  <span className={`text-[11px] tabular-nums ${division === 'TECH' ? 'text-white/80' : 'text-black/45'}`}>
                    {audit.techSummary.totalConcerns}
                  </span>
                </button>
              </div>
            )}

            {/* Mode Beban */}
            <div className="inline-flex items-center bg-white border border-black/10 rounded-xl p-1" title="Atur batas hari kerja sesuai kondisi antrean bengkel">
              {(['normal', 'busy', 'peak'] as WorkshopLoadMode[]).map(m => (
                <button
                  key={m}
                  type="button"
                  disabled={!canSeeAllTech || savingLoadMode}
                  onClick={() => handleChangeLoadMode(m)}
                  className={`px-2.5 py-1.5 rounded-lg text-[11px] font-bold transition ${
                    loadMode === m ? 'bg-black text-white' : 'text-black/55 hover:text-black'
                  } ${canSeeAllTech ? 'cursor-pointer' : 'cursor-default opacity-75'}`}
                >
                  {WORKSHOP_LOAD_MODES[m].shortLabel}
                </button>
              ))}
            </div>

            {/* Tombol AI Ringkas */}
            <button
              type="button"
              onClick={() => { setSelectedIssue(null); setAiDrawerOpen(true); }}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-black text-white text-xs font-bold hover:bg-neutral-800 transition cursor-pointer"
            >
              <Sparkles size={13} />
              <span>Tanya AI</span>
            </button>
          </div>
        </div>

        {/* 2. CLICKABLE 4-CARD OVERVIEW GRID (Lega, Rapi, Tidak Sumpek) */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 md:gap-4">
          {kpiCards.map(card => {
            const active = !showSnoozed && categoryFilter === card.id;
            const accentCount =
              card.count === 0 ? 'text-black/30'
              : card.tone === 'rose' ? 'text-rose-600'
              : card.tone === 'amber' ? 'text-amber-600'
              : 'text-black';
            return (
              <button
                key={card.id}
                type="button"
                onClick={() => {
                  setShowSnoozed(false);
                  setCategoryFilter(c => (c === card.id ? 'ALL' : card.id));
                }}
                className={`text-left bg-white p-5 rounded-2xl border transition cursor-pointer flex flex-col justify-between gap-3 ${
                  active
                    ? 'border-black ring-2 ring-black/10'
                    : 'border-black/10 hover:border-black/35'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-bold uppercase tracking-[0.12em] text-black/50">
                    {card.label}
                  </span>
                  <ChevronRight size={14} className={`transition ${active ? 'text-black rotate-90' : 'text-black/25'}`} />
                </div>
                <div>
                  <p className={`text-3xl md:text-4xl font-bold tracking-tight tabular-nums ${accentCount}`}>
                    {card.count}
                  </p>
                  <p className="text-xs text-black/50 mt-1 line-clamp-1">{card.sub}</p>
                </div>
              </button>
            );
          })}

          {/* Card ke-4: Tiket Normal + Snooze Overview */}
          <button
            type="button"
            onClick={() => {
              if (activeSummary.snoozedCount > 0) setShowSnoozed(v => !v);
              else { setShowSnoozed(false); setCategoryFilter('ALL'); setTechFilterEmail('ALL'); }
            }}
            className={`text-left bg-white p-5 rounded-2xl border transition cursor-pointer flex flex-col justify-between gap-3 ${
              showSnoozed ? 'border-black ring-2 ring-black/10' : 'border-black/10 hover:border-black/35'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-bold uppercase tracking-[0.12em] text-black/50">
                {showSnoozed ? 'Sedang Ditunda' : 'Berjalan Normal'}
              </span>
              {activeSummary.snoozedCount > 0 && (
                <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-black/5 text-black/70">
                  {activeSummary.snoozedCount} ditunda
                </span>
              )}
            </div>
            <div>
              <p className="text-3xl md:text-4xl font-bold tracking-tight tabular-nums text-emerald-700">
                {showSnoozed ? activeSummary.snoozedCount : activeSummary.healthySkippedCount}
              </p>
              <p className="text-xs text-black/50 mt-1 line-clamp-1">
                {showSnoozed ? 'Klik untuk kembali ke daftar aktif' : 'Dalam kapasitas · tidak jadi konsen'}
              </p>
            </div>
          </button>
        </div>

        {/* 3. KAPASITAS & BEBAN TIM (Clickable Visual Overview untuk Teknisi & Antrean) */}
        {division === 'TECH' && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            {/* Ringkasan Antrean Brand */}
            <div className="lg:col-span-5 bg-white rounded-2xl border border-black/10 p-5 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-bold uppercase tracking-[0.12em] text-black/50">
                  Antrean Workshop Saat Ini
                </h3>
                <button
                  type="button"
                  onClick={() => setTechFilterEmail(f => (f === 'UNCLAIMED' ? 'ALL' : 'UNCLAIMED'))}
                  className={`text-[11px] font-bold px-2.5 py-1 rounded-full border transition cursor-pointer ${
                    techFilterEmail === 'UNCLAIMED' ? 'bg-black text-white border-black' : 'border-black/15 text-black/70 hover:border-black'
                  }`}
                >
                  Filter Belum Diambil
                </button>
              </div>
              <div className="grid grid-cols-2 gap-3">
                {audit.brandStats.map(b => (
                  <div key={b.brand} className="p-3.5 rounded-xl bg-[#FAFAFA] border border-black/8">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold text-black">{b.brand}</span>
                      {b.inQueuePriority > 0 && (
                        <span className="text-[10px] font-bold text-rose-600">{b.inQueuePriority} prioritas</span>
                      )}
                    </div>
                    <p className="text-xl font-bold tabular-nums text-black mt-1">
                      {b.inQueueTotal} <span className="text-xs font-normal text-black/50">antre</span>
                    </p>
                    <p className="text-[11px] text-black/50 mt-0.5 tabular-nums">
                      {b.onBenchTotal} dikerjakan · {b.inQueueOverdue} lewat {audit.loadSpec.inQueueMaxDays}h
                    </p>
                  </div>
                ))}
              </div>
            </div>

            {/* Beban Kerja Per Teknisi (Clickable Bars) */}
            <div className="lg:col-span-7 bg-white rounded-2xl border border-black/10 p-5 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-bold uppercase tracking-[0.12em] text-black/50">
                  {canSeeAllTech ? 'Beban Per Teknisi (Klik untuk Filter)' : 'Beban Kerja Saya'}
                </h3>
                {techFilterEmail !== 'ALL' && (
                  <button
                    type="button"
                    onClick={() => setTechFilterEmail('ALL')}
                    className="text-[11px] font-semibold text-black/60 hover:text-black underline cursor-pointer"
                  >
                    Reset filter
                  </button>
                )}
              </div>

              {audit.techWorkloads.length === 0 ? (
                <p className="text-xs text-black/45 py-4">Belum ada unit yang sedang dipegang teknisi di scope ini.</p>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {audit.techWorkloads.map(tw => {
                    const active = techFilterEmail === tw.email;
                    const pct = Math.round((tw.totalActive / maxTechActive) * 100);
                    return (
                      <button
                        key={tw.email}
                        type="button"
                        onClick={() => setTechFilterEmail(f => (f === tw.email ? 'ALL' : tw.email))}
                        className={`text-left p-3 rounded-xl border transition cursor-pointer ${
                          active ? 'border-black bg-[#F5F5F7]' : 'border-black/10 bg-white hover:border-black/35'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2 text-xs">
                          <span className="font-bold text-black truncate">{tw.name}</span>
                          <span className="tabular-nums font-bold text-black shrink-0">
                            {tw.totalActive} unit
                            {tw.concernCount > 0 && (
                              <span className="ml-1.5 text-rose-600">· {tw.concernCount} konsen</span>
                            )}
                          </span>
                        </div>
                        <div className="w-full h-1.5 bg-black/8 rounded-full mt-2 overflow-hidden">
                          <div className="h-full bg-black rounded-full" style={{ width: `${pct}%` }} />
                        </div>
                        <p className="text-[10px] text-black/45 mt-1.5 tabular-nums">
                          {tw.onCheckCount} On Check · {tw.inRepairCount} Repair{tw.cancelCount > 0 ? ` · ${tw.cancelCount} Cancel` : ''}
                        </p>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        )}

        {/* 4. CLEAN SCANNABLE TABLE — HANYA DAFTAR KONSEN RINGKAS (1 Baris = 1 Tiket) */}
        <div className="bg-white rounded-2xl border border-black/10 overflow-visible">
          <div className="px-5 py-3.5 border-b border-black/10 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2 flex-wrap">
              <h3 className="text-sm font-bold text-black">
                {showSnoozed
                  ? 'Konsen yang Ditunda'
                  : categoryFilter !== 'ALL'
                  ? kpiCards.find(c => c.id === categoryFilter)?.label || 'Daftar Konsen'
                  : 'Prioritas Teratas'}
              </h3>
              <span className="text-xs font-semibold text-black/45 tabular-nums">
                ({filteredIssues.length})
              </span>
              {(categoryFilter !== 'ALL' || techFilterEmail !== 'ALL' || showSnoozed) && (
                <button
                  type="button"
                  onClick={() => { setCategoryFilter('ALL'); setTechFilterEmail('ALL'); setShowSnoozed(false); }}
                  className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-black/5 text-black/70 hover:bg-black hover:text-white transition cursor-pointer"
                >
                  Tampilkan Semua
                </button>
              )}
            </div>

            <div className="flex items-center gap-2">
              {canSeeAfterSales && !readOnly && (
                <button
                  type="button"
                  disabled={autoScanning}
                  onClick={handleAutoScanChats}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-black/15 text-xs font-semibold text-black hover:border-black transition cursor-pointer disabled:opacity-50"
                >
                  {autoScanning ? <Loader2 size={12} className="animate-spin" /> : <Sparkles size={12} />}
                  <span>{autoScanning ? 'Memindai...' : 'Scan Chat Baru'}</span>
                </button>
              )}
              <div className="relative">
                <Search size={13} className="absolute left-3 top-1/2 -translate-y-1/2 text-black/35" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Cari #tiket, unit, PIC..."
                  className="pl-8 pr-3 py-1.5 text-xs rounded-xl border border-black/15 bg-[#FAFAFA] focus:bg-white text-black outline-none focus:border-black w-44 md:w-56"
                />
              </div>
            </div>
          </div>

          {lastScanReport && (
            <div className="px-5 py-2 bg-[#FAFAFA] border-b border-black/8 flex items-center justify-between text-xs text-black/70">
              <span>
                Scan Chat: <strong>{lastScanReport.scanned}</strong> diperiksa ·{' '}
                <strong>{lastScanReport.skippedUnchanged}</strong> sama (0 token) ·{' '}
                <strong>{lastScanReport.escalatedCount}</strong> eskalasi ({lastScanReport.pushedCount} di-push).
              </span>
              <button type="button" onClick={() => setLastScanReport(null)} className="text-black/45 hover:text-black cursor-pointer">
                <X size={14} />
              </button>
            </div>
          )}

          {visibleRows.length === 0 ? (
            <div className="p-12 text-center">
              <CheckCircle2 size={28} className="mx-auto text-emerald-600 mb-2" />
              <p className="text-sm font-bold text-black">Semua terkendali</p>
              <p className="text-xs text-black/50 mt-1">
                Tidak ada konsen di kategori ini. {activeSummary.healthySkippedCount} tiket berjalan normal.
              </p>
            </div>
          ) : (
            <div className="divide-y divide-black/8">
              {visibleRows.map(issue => {
                const isBusy = busyTicketId === issue.ticketId;
                const canAssignHere = canSeeAllTech && division === 'TECH' && ['In Queue', 'On Check', 'Approved - Ready to Repair'].includes(String(issue.ticket.status || ''));
                const canResolveEsc = Boolean(issue.ticket.aiManagerEscalated || issue.ticket.humanRequested);
                const menuOpen = openMenuKey === issue.key;

                return (
                  <div
                    key={issue.key}
                    onClick={() => setProcessModalTicket(issue.ticket)}
                    className="px-5 py-3.5 hover:bg-[#FAFAFA] transition cursor-pointer flex items-center justify-between gap-4"
                  >
                    {/* Kiri: Titik Urgensi + Unit/Tiket + Alasan Ringkas */}
                    <div className="min-w-0 flex-1 flex items-start gap-3">
                      <span
                        className={`mt-1.5 w-2 h-2 rounded-full shrink-0 ${
                          issue.severity === 'critical' ? 'bg-rose-600' : 'bg-amber-500'
                        }`}
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-sm font-bold text-black truncate">
                            {issue.ticket.productName || 'Unit'}
                          </span>
                          <span className="text-[11px] font-mono text-black/45">#{issue.ticketId}</span>
                          <span className="text-[11px] text-black/45">
                            · {issue.ticket.userName || 'Pelanggan'} · {issue.storeLabel}
                          </span>
                        </div>
                        <p className="text-xs text-black/75 mt-0.5 line-clamp-1">
                          {issue.headline}
                        </p>
                        <p className="text-[11px] text-black/45 mt-0.5 line-clamp-1">
                          {issue.contextNote}
                          {issue.isSnoozed && ` · Ditunda s/d ${formatShortDate(issue.snoozedUntilMs)}`}
                        </p>
                      </div>
                    </div>

                    {/* Kanan: PIC + Umur + 1 Tombol AI + 1 Menu Aksi Ringkas */}
                    <div
                      className="flex items-center gap-3 shrink-0"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <div className="hidden md:block text-right">
                        <p className="text-xs font-semibold text-black">{issue.picName}</p>
                        <p className="text-[11px] text-black/45 tabular-nums flex items-center justify-end gap-1">
                          <Clock size={10} />
                          {issue.stageBusinessDays} hr kerja
                        </p>
                      </div>

                      <button
                        type="button"
                        onClick={() => openAiForTicket(issue)}
                        title="Tanya AI soal tiket ini"
                        className="h-8 px-2.5 rounded-lg border border-black/15 bg-white hover:border-black text-[11px] font-bold text-black inline-flex items-center gap-1 transition cursor-pointer"
                      >
                        <Sparkles size={11} />
                        <span className="hidden sm:inline">AI</span>
                      </button>

                      {!readOnly && (
                        <div className="relative">
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => {
                              setAssignPickerKey(null);
                              setOpenMenuKey(k => (k === issue.key ? null : issue.key));
                            }}
                            aria-label="Kontrol tiket"
                            className="w-8 h-8 rounded-lg border border-black/15 bg-white hover:border-black flex items-center justify-center text-black/70 hover:text-black transition cursor-pointer disabled:opacity-50"
                          >
                            {isBusy ? <Loader2 size={13} className="animate-spin" /> : <MoreHorizontal size={14} />}
                          </button>

                          {menuOpen && (
                            <div className="absolute right-0 top-full mt-1 w-52 bg-white rounded-xl border border-black/15 shadow-xl z-40 py-1.5 text-xs">
                              {canResolveEsc && (
                                <button
                                  type="button"
                                  onClick={() => handleResolveEscalation(issue.ticketId)}
                                  className="w-full text-left px-3.5 py-2 hover:bg-[#FAFAFA] font-semibold text-emerald-700 flex items-center gap-2 cursor-pointer"
                                >
                                  <CheckCircle2 size={13} />
                                  <span>Tandai Eskalasi Selesai</span>
                                </button>
                              )}

                              {canAssignHere && techRoster.length > 0 && (
                                <button
                                  type="button"
                                  onClick={() => setAssignPickerKey(p => (p === issue.key ? null : issue.key))}
                                  className="w-full text-left px-3.5 py-2 hover:bg-[#FAFAFA] font-semibold text-black flex items-center justify-between gap-2 cursor-pointer"
                                >
                                  <span className="inline-flex items-center gap-2"><UserCheck size={13} /> Oper ke Teknisi</span>
                                  <ChevronRight size={12} />
                                </button>
                              )}

                              {assignPickerKey === issue.key && (
                                <div className="border-y border-black/8 bg-[#FAFAFA] py-1 max-h-40 overflow-y-auto">
                                  {techRoster.map(tr => (
                                    <button
                                      key={tr.email}
                                      type="button"
                                      onClick={() => handleAssignTech(issue.ticketId, tr)}
                                      className="w-full text-left px-6 py-1.5 text-xs hover:bg-black hover:text-white transition cursor-pointer"
                                    >
                                      {tr.name}
                                    </button>
                                  ))}
                                </div>
                              )}

                              {issue.isSnoozed ? (
                                <button
                                  type="button"
                                  onClick={() => handleSnooze(issue.ticketId, 0)}
                                  className="w-full text-left px-3.5 py-2 hover:bg-[#FAFAFA] font-semibold text-black flex items-center gap-2 cursor-pointer"
                                >
                                  <RotateCcw size={13} />
                                  <span>Aktifkan Lagi</span>
                                </button>
                              ) : (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => handleSnooze(issue.ticketId, 3, 'Antrean/proses wajar')}
                                    className="w-full text-left px-3.5 py-2 hover:bg-[#FAFAFA] text-black/80 flex items-center gap-2 cursor-pointer"
                                  >
                                    <PauseCircle size={13} />
                                    <span>Tunda 3 Hari (Wajar)</span>
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => handleSnooze(issue.ticketId, 7, 'Ditunda 7 hari — kapasitas penuh')}
                                    className="w-full text-left px-3.5 py-2 hover:bg-[#FAFAFA] text-black/80 flex items-center gap-2 cursor-pointer"
                                  >
                                    <PauseCircle size={13} />
                                    <span>Tunda 7 Hari</span>
                                  </button>
                                </>
                              )}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {!showAllRows && filteredIssues.length > visibleRows.length && (
            <div className="px-5 py-3 border-t border-black/8 text-center">
              <button
                type="button"
                onClick={() => setShowAllRows(true)}
                className="text-xs font-bold text-black hover:underline cursor-pointer"
              >
                Lihat semua {filteredIssues.length} konsen →
              </button>
            </div>
          )}
        </div>
      </div>

      {/* SLIDE-OVER AI ASSISTANT DRAWER (Hanya muncul saat diklik — tidak menuhin layar) */}
      {aiDrawerOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/35 backdrop-blur-2xs flex justify-end"
          onClick={() => setAiDrawerOpen(false)}
        >
          <div
            className="w-full max-w-md bg-white h-full shadow-2xl border-l border-black/10 flex flex-col overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-4 border-b border-black/10 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Bot size={16} className="text-black" />
                <div>
                  <h3 className="text-sm font-bold text-black">
                    {selectedIssue ? `Bedah #${selectedIssue.ticketId}` : `Asisten Eksekutif · ${division === 'TECH' ? 'Teknisi' : 'After Sales'}`}
                  </h3>
                  <p className="text-[11px] text-black/50">
                    {selectedIssue ? selectedIssue.ticket.productName || 'Unit' : 'Tanya prioritas realistis berbasis kapasitas'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setAiDrawerOpen(false)}
                className="p-1.5 rounded-lg text-black/50 hover:text-black hover:bg-black/5 cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-5 space-y-4 bg-[#FAFAFA]">
              {selectedIssue ? (
                <>
                  <div className="flex flex-wrap gap-1.5">
                    {QUICK_TICKET_QUESTIONS.map(q => (
                      <button
                        key={q}
                        type="button"
                        onClick={() => {
                          setCustomQuestion(q);
                          openAiForTicket(selectedIssue, q);
                        }}
                        className="text-[11px] font-medium px-2.5 py-1 rounded-full bg-white border border-black/15 hover:border-black text-black/75 transition cursor-pointer"
                      >
                        {q}
                      </button>
                    ))}
                  </div>

                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      openAiForTicket(selectedIssue);
                    }}
                    className="flex gap-1.5"
                  >
                    <input
                      type="text"
                      value={customQuestion}
                      onChange={(e) => setCustomQuestion(e.target.value)}
                      placeholder="Tanyakan apa saja soal tiket ini..."
                      className="flex-1 min-w-0 px-3 py-2 text-xs rounded-xl bg-white border border-black/15 outline-none focus:border-black"
                    />
                    <button
                      type="submit"
                      disabled={investigating}
                      className="px-3.5 py-2 rounded-xl bg-black text-white text-xs font-bold hover:bg-neutral-800 disabled:opacity-50 inline-flex items-center gap-1 cursor-pointer shrink-0"
                    >
                      {investigating ? <Loader2 size={13} className="animate-spin" /> : <ArrowRight size={13} />}
                    </button>
                  </form>

                  {investigating ? (
                    <div className="bg-white rounded-2xl border border-black/10 p-6 text-center space-y-2">
                      <Loader2 size={18} className="animate-spin mx-auto text-black" />
                      <p className="text-xs text-black/65">Membaca log &amp; chat tiket...</p>
                    </div>
                  ) : activeInvestigation ? (
                    <div className="space-y-3">
                      <div className="bg-white rounded-2xl border border-black/10 p-4 space-y-2">
                        <p className="text-[13px] font-medium text-black leading-relaxed">
                          {activeInvestigation.data.directAnswer}
                        </p>
                        <p className="text-xs text-black/65 pt-2 border-t border-black/8">
                          <strong>Penahan:</strong> {activeInvestigation.data.suspectedBottleneck}
                        </p>
                      </div>

                      <div className="bg-white rounded-2xl border border-black/10 p-4 space-y-2">
                        <p className="text-[10px] font-bold uppercase tracking-[0.12em] text-black/45">
                          Pertanyaan ke PIC
                        </p>
                        {activeInvestigation.data.hardQuestions.map((hq, idx) => (
                          <p key={idx} className="text-xs text-black/85 flex items-start gap-2">
                            <AlertCircle size={12} className="text-amber-600 shrink-0 mt-0.5" />
                            <span>{hq}</span>
                          </p>
                        ))}
                        <p className="text-xs font-semibold text-black pt-2 border-t border-black/8">
                          Saran: {activeInvestigation.data.recommendedAction}
                        </p>
                      </div>

                      {!readOnly && (
                        <div className="bg-white rounded-2xl border border-black/15 p-4 space-y-2.5">
                          <div className="flex items-center justify-between">
                            <span className="text-xs font-bold text-black">Push ke Kanban</span>
                            <div className="inline-flex border border-black/15 rounded-lg overflow-hidden">
                              <button
                                type="button"
                                onClick={() => setPushTarget('TECH')}
                                className={`px-2 py-0.5 text-[10px] font-bold cursor-pointer ${pushTarget === 'TECH' ? 'bg-black text-white' : 'bg-white text-black/60'}`}
                              >
                                Teknisi
                              </button>
                              <button
                                type="button"
                                onClick={() => setPushTarget('ADMIN')}
                                className={`px-2 py-0.5 text-[10px] font-bold cursor-pointer ${pushTarget === 'ADMIN' ? 'bg-black text-white' : 'bg-white text-black/60'}`}
                              >
                                After Sales
                              </button>
                            </div>
                          </div>
                          <textarea
                            rows={2}
                            value={pushDraft}
                            onChange={(e) => setPushDraft(e.target.value)}
                            maxLength={160}
                            className="w-full px-3 py-2 text-xs rounded-xl border border-black/15 bg-[#FAFAFA] focus:bg-white outline-none focus:border-black resize-none"
                          />
                          <button
                            type="button"
                            disabled={pushing || !pushDraft.trim()}
                            onClick={handlePushToPic}
                            className="w-full py-2 rounded-xl bg-black text-white text-xs font-bold hover:bg-neutral-800 disabled:opacity-50 inline-flex items-center justify-center gap-1.5 cursor-pointer"
                          >
                            {pushing ? <Loader2 size={13} className="animate-spin" /> : <Send size={13} />}
                            <span>Kirim Push ke {pushTarget === 'TECH' ? 'Teknisi' : 'After Sales'}</span>
                          </button>
                        </div>
                      )}
                    </div>
                  ) : null}
                </>
              ) : (
                <>
                  <div className="flex flex-wrap gap-1.5">
                    {QUICK_EXECUTIVE_QUESTIONS[division].map(q => (
                      <button
                        key={q}
                        type="button"
                        onClick={() => {
                          setBoardQuestion(q);
                          runExecutiveAi(q);
                        }}
                        className="text-[11px] font-medium px-2.5 py-1 rounded-full bg-white border border-black/15 hover:border-black text-black/75 transition cursor-pointer"
                      >
                        {q}
                      </button>
                    ))}
                  </div>

                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      runExecutiveAi();
                    }}
                    className="flex gap-1.5"
                  >
                    <input
                      type="text"
                      value={boardQuestion}
                      onChange={(e) => setBoardQuestion(e.target.value)}
                      placeholder="Tanya prioritas hari ini..."
                      className="flex-1 min-w-0 px-3 py-2 text-xs rounded-xl bg-white border border-black/15 outline-none focus:border-black"
                    />
                    <button
                      type="submit"
                      disabled={auditingBoard}
                      className="px-3.5 py-2 rounded-xl bg-black text-white text-xs font-bold hover:bg-neutral-800 disabled:opacity-50 inline-flex items-center gap-1 cursor-pointer shrink-0"
                    >
                      {auditingBoard ? <Loader2 size={13} className="animate-spin" /> : <Sparkles size={13} />}
                    </button>
                  </form>

                  {auditingBoard ? (
                    <div className="bg-white rounded-2xl border border-black/10 p-6 text-center space-y-2">
                      <Loader2 size={18} className="animate-spin mx-auto text-black" />
                      <p className="text-xs text-black/65">Menyaring prioritas utama...</p>
                    </div>
                  ) : currentBoardAudit ? (
                    <div className="space-y-3">
                      <div className="bg-white rounded-2xl border border-black/10 p-4 space-y-2">
                        <p className="text-[13px] font-bold text-black leading-snug">{currentBoardAudit.data.headline}</p>
                        <ul className="space-y-1 pt-1">
                          {currentBoardAudit.data.topBottlenecks.map((b, i) => (
                            <li key={i} className="text-xs text-black/75">• {b}</li>
                          ))}
                        </ul>
                      </div>
                      {currentBoardAudit.data.questionsForTeam.map((qItem, idx) => (
                        <button
                          key={`${qItem.ticketId}-${idx}`}
                          type="button"
                          onClick={() => {
                            const found = activeList.find(i => i.ticketId === qItem.ticketId);
                            if (found) openAiForTicket(found, qItem.question);
                          }}
                          className="w-full text-left p-3.5 rounded-2xl border border-black/10 hover:border-black bg-white transition cursor-pointer"
                        >
                          <div className="flex items-center justify-between text-[11px] font-bold text-black">
                            <span className="font-mono">#{qItem.ticketId}</span>
                            <span className="text-black/50">{qItem.target}</span>
                          </div>
                          <p className="text-xs text-black/80 mt-1">{qItem.question}</p>
                        </button>
                      ))}
                    </div>
                  ) : (
                    <div className="bg-white rounded-2xl border border-black/10 p-5 text-center text-xs text-black/50">
                      Pilih pertanyaan cepat di atas atau ketik pertanyaan untuk mendapatkan ringkasan prioritas.
                    </div>
                  )}
                </>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Modal & Drawer Buka Tiket */}
      <ProcessTicketModal
        ticket={processModalTicket}
        agent={agent}
        readOnly={readOnly}
        onClose={() => setProcessModalTicket(null)}
        onOpenInfo={(tk) => setPanelTicket({ ticket: tk, tab: 'info' })}
        onOpenChat={(tk) => setPanelTicket({ ticket: tk, tab: 'customer' })}
      />

      {panelTicket && (
        <TicketDrawer
          ticket={panelTicket.ticket}
          agent={agent}
          initialTab={panelTicket.tab}
          readOnly={readOnly}
          onClose={() => setPanelTicket(null)}
          onOpenProcess={() => {
            const tk = panelTicket.ticket;
            setPanelTicket(null);
            setProcessModalTicket(tk);
          }}
          onOpenFullChat={
            canOpenChatRoom(agent) && setActiveTab && setSelectedChatTicketId
              ? () => {
                  setSelectedChatTicketId(panelTicket.ticket.id);
                  setActiveTab('admin_chat');
                  setPanelTicket(null);
                }
              : undefined
          }
        />
      )}
    </div>
  );
}
