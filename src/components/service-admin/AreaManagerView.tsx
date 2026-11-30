"use client";

import { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle, ArrowRight, Bot, CheckCircle2, ChevronLeft, ChevronRight,
  Clock, Headset, Loader2, MapPin, MoreHorizontal, PauseCircle, RotateCcw,
  Search, Send, Sparkles, UserCheck, Wrench, X,
} from 'lucide-react';
import {
  Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from 'recharts';
import toast from 'react-hot-toast';
import { collection, doc, onSnapshot, query, where } from 'firebase/firestore';
import { auth, db } from '@/lib/firebase';
import {
  auditConcernsForAreaManager,
  MANAGER_CATEGORIES,
  WORKSHOP_LOAD_MODES,
  type ActiveManagerTicketRow,
  type AgingBucket,
  type AreaManagerIssue,
  type ManagerDivision,
  type StageKey,
  type WorkshopLoadMode,
} from '@/lib/areaManagerAudit';
import type {
  BoardAuditAiResult,
  TicketInvestigationResult,
} from '@/app/api/service/area-manager/route';
import AreaManagerInsights from './AreaManagerInsights';
import { pickupCountdown, pickupLabel, pushOutcome } from '@/lib/areaManagerInsights';
import ProcessTicketModal from './ProcessTicketModal';
import TicketDrawer from './TicketDrawer';
import type { TicketWorkspaceTab } from './TicketWorkspace';
import { canManageAllTechArea, canOpenChatRoom, isFrontlinerAgent } from '@/lib/serviceRoles';

interface AreaManagerViewProps {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  agent: any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  tickets: Array<Record<string, any> & { id: string }>;
  stores?: Array<{ id: string; name?: string; isServiceCenter?: boolean }>;
  activeBrandFilter: string;
  setActiveTab?: (tab: string) => void;
  setSelectedChatTicketId?: (id: string | null) => void;
  defaultDivision?: ManagerDivision;
}

interface StaffTechOption {
  email: string;
  name: string;
}

type WorkTableTab = 'CONCERNS' | 'ALL' | 'PUSHED' | 'SNOOZED';
type WorkSortKey = 'priority' | 'stage_desc' | 'age_desc' | 'newest';

/** Siapa yang harus ditagih untuk baris ini. Di tab After Sales tidak pernah nama teknisi. */
const ownerOf = (row: ActiveManagerTicketRow, division: ManagerDivision) =>
  division === 'TECH' ? row.picName : row.asConcern?.picName || 'After Sales';

const AGING_LABELS: Record<AgingBucket, { short: string; full: string; color: string }> = {
  d0_3: { short: '0–3 hari', full: '0–3 hari kerja', color: '#171717' },
  d4_7: { short: '4–7 hari', full: '4–7 hari kerja', color: '#737373' },
  d8_14: { short: '8–14 hari', full: '8–14 hari kerja', color: '#D97706' },
  d15plus: { short: '>14 hari', full: '>14 hari kerja', color: '#E11D48' },
};

const QUICK_TICKET_QUESTIONS = [
  'Kenapa macet & langkah tercepatnya apa?',
  'Susun teguran singkat untuk PIC',
];

const QUICK_EXECUTIVE_QUESTIONS: Record<ManagerDivision, string[]> = {
  AFTER_SALES: [
    'Mana 5 prioritas utama hari ini?',
    'Cabang & chat customer mana yang paling rawan?',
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

function buildPageNumbers(current: number, total: number): Array<number | 'ellipsis'> {
  if (total <= 7) return Array.from({ length: total }, (_, i) => i + 1);
  const pages: Array<number | 'ellipsis'> = [1];
  const left = Math.max(2, current - 1);
  const right = Math.min(total - 1, current + 1);
  if (left > 2) pages.push('ellipsis');
  for (let p = left; p <= right; p++) pages.push(p);
  if (right < total - 1) pages.push('ellipsis');
  pages.push(total);
  return pages;
}

function rowToIssue(row: ActiveManagerTicketRow, division: ManagerDivision): AreaManagerIssue {
  const existing = division === 'TECH' ? row.techConcern : row.asConcern;
  if (existing) return existing;
  return {
    key: `${division}:LIVE:${row.ticketId}`,
    ticketId: row.ticketId,
    division,
    category: division === 'TECH' ? 'TECH_BENCH_STALLED' : 'AS_CHAT_ACTION',
    categoryLabel: row.stageLabel,
    severity: 'attention',
    severityScore: row.stageBusinessDays * 8 + row.idleDays * 2,
    stageBusinessDays: row.stageBusinessDays,
    maxExpectedBusinessDays: null,
    idleDays: row.idleDays,
    ageDays: row.ageDays,
    picName: ownerOf(row, division),
    picEmail: row.picEmail,
    storeLabel: row.storeLabel,
    headline: `Status ${row.ticket.status || '-'} (${row.stageBusinessDays} hari kerja di tahap ini)`,
    contextNote: `Penanggung jawab ${ownerOf(row, division)} · ${row.storeLabel} · Umur total ${row.ageDays} hr`,
    question: `Cek status ${row.ticket.status || '-'} (${row.stageBusinessDays} hari kerja) di ${row.storeLabel}`,
    nextStep: 'Tinjau progres atau kirim arahan ke PIC.',
    suggestedPushNote: `[Manager] Mohon update progres #${row.ticketId} (${row.ticket.productName || 'unit'}).`,
    isSnoozed: row.isSnoozed,
    snoozedUntilMs: row.snoozedUntilMs,
    ticket: row.ticket,
  };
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
  const canSeeAfterSales =
    agent?.role === 'SUPERADMIN' || (agent?.role === 'AFTER_SALES' && !isFrontlinerAgent(agent));
  const readOnly = isFrontlinerAgent(agent);

  const initialDiv: ManagerDivision = canSeeAfterSales ? defaultDivision : 'TECH';
  const [division, setDivision] = useState<ManagerDivision>(initialDiv);
  const [loadMode, setLoadMode] = useState<WorkshopLoadMode>('busy');
  const [loadModeLog, setLoadModeLog] = useState('');
  const [savingLoadMode, setSavingLoadMode] = useState(false);

  const [fetchedStores, setFetchedStores] = useState<Array<{ id: string; name?: string }>>([]);
  const [techRoster, setTechRoster] = useState<StaffTechOption[]>([]);

  useEffect(() => {
    if (storesProp && storesProp.length > 0) return;
    const unsub = onSnapshot(
      collection(db, 'stores'),
      snap => setFetchedStores(snap.docs.map(d => ({ id: d.id, name: String(d.data()?.name || d.id), isServiceCenter: Boolean(d.data()?.isServiceCenter) }))),
      () => {}
    );
    return () => unsub();
  }, [storesProp]);

  useEffect(() => {
    const unsub = onSnapshot(
      doc(db, 'settings', 'area_manager'),
      snap => {
        const raw = String(snap.data()?.loadMode || '');
        const by = String(snap.data()?.updatedBy || '');
        const at = snap.data()?.updatedAt?.toMillis?.() || 0;
        setLoadModeLog(by && at ? `Toleransi diubah ${by} · ${formatShortDate(at)}` : '');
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
          const email = String(u.email || '').trim().toLowerCase();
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

  // Filter, tab, sort, & pagination state
  const [tableTab, setTableTab] = useState<WorkTableTab>('CONCERNS');
  const [sortBy, setSortBy] = useState<WorkSortKey>('priority');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState<10 | 25 | 50>(10);
  const [searchQuery, setSearchQuery] = useState('');

  const [categoryFilter, setCategoryFilter] = useState<string>('ALL');
  const [stageFilter, setStageFilter] = useState<StageKey | 'ALL'>('ALL');
  const [agingFilter, setAgingFilter] = useState<AgingBucket | 'ALL'>('ALL');
  const [storeFilter, setStoreFilter] = useState<string>('ALL');
  const [techFilterEmail, setTechFilterEmail] = useState<string>('ALL');
  const [showAllStores, setShowAllStores] = useState(false);

  // Row menus
  const [openMenuKey, setOpenMenuKey] = useState<string | null>(null);
  const [assignPickerKey, setAssignPickerKey] = useState<string | null>(null);
  const [busyTicketId, setBusyTicketId] = useState<string | null>(null);

  // Slide-over AI Manager Drawer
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

  const activeSummary = division === 'TECH' ? audit.techSummary : audit.afterSalesSummary;
  const divisionActiveIssues = division === 'TECH' ? audit.techIssues : audit.afterSalesIssues;

  // Map ticketId -> concern in selected division
  const concernByTicketId = useMemo(() => {
    const map = new Map<string, AreaManagerIssue>();
    for (const row of audit.activeRows) {
      const c = division === 'TECH' ? row.techConcern : row.asConcern;
      if (c) map.set(row.ticketId, c);
    }
    return map;
  }, [audit.activeRows, division]);

  // Technician roster sorted by LOWEST active workload first (helps manager rebalance evenly!)
  const sortedAssignRoster = useMemo(() => {
    const loadByEmail = new Map(audit.techWorkloads.map(w => [w.email, w.totalActive]));
    return [...techRoster]
      .map(t => ({ ...t, activeCount: loadByEmail.get(t.email) || 0 }))
      .sort((a, b) => a.activeCount - b.activeCount || a.name.localeCompare(b.name));
  }, [techRoster, audit.techWorkloads]);

  // Counts for the 4 table tabs (scoped to current division where applicable)
  const tabCounts = useMemo(() => {
    let concerns = 0;
    let pushed = 0;
    let snoozed = 0;
    for (const row of audit.activeRows) {
      const c = concernByTicketId.get(row.ticketId);
      if (c && !c.isSnoozed) concerns += 1;
      if (c && c.isSnoozed) snoozed += 1;
      if (row.isPushed) pushed += 1;
    }
    return {
      CONCERNS: concerns,
      ALL: audit.activeRows.length,
      PUSHED: pushed,
      SNOOZED: snoozed,
    };
  }, [audit.activeRows, concernByTicketId]);

  const applyFilterResetPage = () => setPage(1);

  const clearAllFilters = () => {
    setCategoryFilter('ALL');
    setStageFilter('ALL');
    setAgingFilter('ALL');
    setStoreFilter('ALL');
    setTechFilterEmail('ALL');
    setSearchQuery('');
    setPage(1);
  };

  const hasAnyFilter =
    categoryFilter !== 'ALL' ||
    stageFilter !== 'ALL' ||
    agingFilter !== 'ALL' ||
    storeFilter !== 'ALL' ||
    techFilterEmail !== 'ALL' ||
    Boolean(searchQuery.trim());

  // Filter & sort table rows cleanly
  const filteredSortedRows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();

    const matches = audit.activeRows.filter(row => {
      const c = concernByTicketId.get(row.ticketId);

      if (tableTab === 'CONCERNS') {
        if (!c || c.isSnoozed) return false;
      } else if (tableTab === 'PUSHED') {
        if (!row.isPushed) return false;
      } else if (tableTab === 'SNOOZED') {
        if (!c || !c.isSnoozed) return false;
      }

      if (categoryFilter !== 'ALL') {
        if (!c || c.category !== categoryFilter) return false;
      }
      if (stageFilter !== 'ALL' && row.stageKey !== stageFilter) return false;
      if (agingFilter !== 'ALL' && row.agingBucket !== agingFilter) return false;
      if (storeFilter !== 'ALL' && row.storeLabel !== storeFilter) return false;
      if (techFilterEmail !== 'ALL') {
        if (techFilterEmail === 'UNCLAIMED') {
          if (row.stageKey !== 'queue') return false;
        } else if ((row.picEmail || '') !== techFilterEmail) {
          return false;
        }
      }

      if (!q) return true;
      return (
        row.ticketId.toLowerCase().includes(q) ||
        String(row.ticket.productName || '').toLowerCase().includes(q) ||
        String(row.ticket.userName || '').toLowerCase().includes(q) ||
        row.storeLabel.toLowerCase().includes(q) ||
        ownerOf(row, division).toLowerCase().includes(q) ||
        String(row.ticket.status || '').toLowerCase().includes(q) ||
        (c?.headline || '').toLowerCase().includes(q)
      );
    });

    const sorted = [...matches].sort((a, b) => {
      const ca = concernByTicketId.get(a.ticketId);
      const cb = concernByTicketId.get(b.ticketId);
      if (sortBy === 'stage_desc') {
        return b.stageBusinessDays - a.stageBusinessDays || b.ageDays - a.ageDays;
      }
      if (sortBy === 'age_desc') {
        return b.ageDays - a.ageDays || b.stageBusinessDays - a.stageBusinessDays;
      }
      if (sortBy === 'newest') {
        const ta = a.ticket.createdAt?.toMillis?.() || Date.parse(String(a.ticket.createdAt || '')) || 0;
        const tb = b.ticket.createdAt?.toMillis?.() || Date.parse(String(b.ticket.createdAt || '')) || 0;
        return tb - ta;
      }
      // priority default
      const sa = ca && !ca.isSnoozed ? ca.severityScore : a.stageBusinessDays * 5;
      const sb = cb && !cb.isSnoozed ? cb.severityScore : b.stageBusinessDays * 5;
      return sb - sa || b.stageBusinessDays - a.stageBusinessDays;
    });

    return sorted;
  }, [
    audit.activeRows,
    concernByTicketId,
    tableTab,
    categoryFilter,
    stageFilter,
    agingFilter,
    storeFilter,
    techFilterEmail,
    searchQuery,
    sortBy,
    division,
  ]);

  const totalPages = Math.max(1, Math.ceil(filteredSortedRows.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const paginatedRows = useMemo(
    () => filteredSortedRows.slice((safePage - 1) * pageSize, safePage * pageSize),
    [filteredSortedRows, safePage, pageSize]
  );
  const pageNumbers = useMemo(() => buildPageNumbers(safePage, totalPages), [safePage, totalPages]);

  const switchDivision = (next: ManagerDivision) => {
    if (next === 'AFTER_SALES' && !canSeeAfterSales) return;
    setDivision(next);
    setCategoryFilter('ALL');
    setSelectedIssue(null);
    setPushTarget(next === 'TECH' ? 'TECH' : 'ADMIN');
    setPage(1);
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

  const handleQuickPushRow = async (row: ActiveManagerTicketRow, target: 'TECH' | 'ADMIN') => {
    if (readOnly || busyTicketId) return;
    const c = concernByTicketId.get(row.ticketId);
    const note = c?.suggestedPushNote || `[Manager] Mohon tindak lanjut #${row.ticketId} (${row.stageLabel}, ${row.stageBusinessDays} hari kerja).`;
    setBusyTicketId(row.ticketId);
    setOpenMenuKey(null);
    try {
      const token = await getToken();
      const res = await fetch('/api/service/area-manager', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ action: 'push_pic', ticketId: row.ticketId, target, note }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error || 'Gagal mengirim push.');
      toast.success(`Push terkirim ke ${target === 'TECH' ? 'Teknisi' : 'After Sales'} untuk #${row.ticketId}.`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Gagal mengirim push.');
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
    const sourceList = divisionActiveIssues.slice(0, 12);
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
  const visibleStores = showAllStores ? audit.storeSummaries : audit.storeSummaries.slice(0, 6);

  return (
    <div
      className="flex-1 min-h-0 overflow-y-auto custom-scrollbar bg-[#FAFAFA]"
      onClick={() => {
        if (openMenuKey) setOpenMenuKey(null);
        if (assignPickerKey) setAssignPickerKey(null);
      }}
    >
      <div className="max-w-[1360px] mx-auto px-4 md:px-8 py-6 space-y-6">
        {/* 1. EXECUTIVE HEADER */}
        <div className="border-b border-black/10 pb-5 flex flex-col lg:flex-row lg:items-end justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2 flex-wrap">
              <p className="text-[10px] font-semibold uppercase tracking-[0.22em] text-black/45">
                Service Center · {canSeeAllTech ? 'Area Manager Overview' : 'Area Saya'}
              </p>
              <span className="text-[10px] font-mono font-semibold text-black/70 bg-white border border-black/15 px-2 py-0.5 rounded-sm">
                {activeBrandFilter === 'All' ? 'Semua Brand' : activeBrandFilter} · {WORKSHOP_LOAD_MODES[loadMode].shortLabel}
              </span>
            </div>
            <h2 className="text-[26px] md:text-[32px] font-bold tracking-[-0.03em] text-black leading-tight">
              {canSeeAfterSales || canSeeAllTech ? 'Kontrol Area & Eskalasi' : 'Area Kerja Saya'}
            </h2>
            <p className="text-xs text-black/55">
              Klik grafik tahap, kartu cabang, atau beban teknisi untuk memfilter daftar kerja di bawah.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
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

            <div className="inline-flex items-center bg-white border border-black/10 rounded-xl p-1" title="Atur toleransi hari kerja sesuai beban antrean">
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
            {loadModeLog && <p className="text-[11px] text-black/45">{loadModeLog}</p>}

            {canSeeAfterSales && !readOnly && (
              <button
                type="button"
                disabled={autoScanning}
                onClick={handleAutoScanChats}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-black/15 bg-white text-xs font-semibold text-black hover:border-black transition cursor-pointer disabled:opacity-50"
              >
                {autoScanning ? <Loader2 size={13} className="animate-spin" /> : <Sparkles size={13} />}
                <span>{autoScanning ? 'Memindai...' : 'Scan Chat'}</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => { setSelectedIssue(null); setAiDrawerOpen(true); }}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-black text-white text-xs font-bold hover:bg-neutral-800 transition cursor-pointer"
            >
              <Bot size={13} />
              <span>Tanya AI</span>
            </button>
          </div>
        </div>

        {/* 2. HAIRLINE 4 KPI STRIP (CLICKABLE) */}
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 bg-white border border-black/10 rounded-xl overflow-hidden divide-y sm:divide-y-0 sm:divide-x divide-black/10">
          <button
            type="button"
            onClick={() => { clearAllFilters(); setTableTab('ALL'); }}
            className={`p-5 text-left flex flex-col justify-between gap-2.5 transition cursor-pointer ${
              tableTab === 'ALL' && !hasAnyFilter ? 'bg-neutral-50' : 'hover:bg-neutral-50/70'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-[10px] font-semibold text-black/45 uppercase tracking-[0.14em]">Beban Aktif Live</span>
              <Wrench size={14} className="text-black/35" />
            </div>
            <div className="flex items-baseline justify-between gap-2">
              <p className="text-2xl sm:text-3xl font-bold tracking-tight text-black tabular-nums">{audit.overviewTotals.totalActive}</p>
              <span className="text-[11px] font-mono font-medium px-2 py-0.5 rounded-sm bg-neutral-100 text-black/70">
                {audit.overviewTotals.unclaimedQueueCount} antre
              </span>
            </div>
            <p className="text-xs text-black/50 truncate tabular-nums">
              <strong className="text-black">{audit.overviewTotals.readyMengendapCount}</strong> siap ambil mengendap ≥2 hari
            </p>
          </button>

          <button
            type="button"
            onClick={() => { clearAllFilters(); setTableTab('CONCERNS'); }}
            className={`p-5 text-left flex flex-col justify-between gap-2.5 transition cursor-pointer ${
              tableTab === 'CONCERNS' && !hasAnyFilter ? 'bg-neutral-50' : 'hover:bg-neutral-50/70'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-[10px] font-semibold text-black/45 uppercase tracking-[0.14em]">Perlu Keputusan ({division === 'TECH' ? 'Teknisi' : 'AS'})</span>
              <AlertCircle size={14} className={activeSummary.criticalCount > 0 ? 'text-rose-600' : 'text-black/35'} />
            </div>
            <div className="flex items-baseline justify-between gap-2">
              <p className={`text-2xl sm:text-3xl font-bold tracking-tight tabular-nums ${activeSummary.totalConcerns > 0 ? 'text-rose-600' : 'text-emerald-700'}`}>
                {activeSummary.totalConcerns}
              </p>
              <span className="text-[11px] font-mono font-semibold px-2 py-0.5 rounded-sm border border-rose-200 bg-rose-50 text-rose-700">
                {activeSummary.criticalCount} kritis
              </span>
            </div>
            <p className="text-xs text-black/50 truncate tabular-nums">
              {activeSummary.attentionCount} perhatian · {activeSummary.healthySkippedCount} berjalan normal
            </p>
          </button>

          <button
            type="button"
            onClick={() => {
              const targetCat = division === 'TECH' ? 'TECH_QUEUE_UNCLAIMED' : 'AS_CHAT_ACTION';
              setTableTab('CONCERNS');
              setCategoryFilter(c => (c === targetCat ? 'ALL' : targetCat));
              applyFilterResetPage();
            }}
            className={`p-5 text-left flex flex-col justify-between gap-2.5 transition cursor-pointer ${
              (categoryFilter === 'TECH_QUEUE_UNCLAIMED' || categoryFilter === 'AS_CHAT_ACTION') ? 'bg-neutral-50' : 'hover:bg-neutral-50/70'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-[10px] font-semibold text-black/45 uppercase tracking-[0.14em]">
                {division === 'TECH' ? `Antrean Lewat ${audit.loadSpec.inQueueMaxDays} hari` : 'Chat & Minta Staf'}
              </span>
              <Headset size={14} className="text-black/35" />
            </div>
            <div className="flex items-baseline justify-between gap-2">
              <p className="text-2xl sm:text-3xl font-bold tracking-tight text-black tabular-nums">
                {division === 'TECH'
                  ? (audit.techSummary.byCategory.TECH_QUEUE_UNCLAIMED || 0)
                  : (audit.afterSalesSummary.byCategory.AS_CHAT_ACTION || 0)}
              </p>
              <span className="text-[11px] font-mono text-black/60 bg-neutral-100 px-2 py-0.5 rounded-sm">
                Klik filter
              </span>
            </div>
            <p className="text-xs text-black/50 truncate">
              {division === 'TECH'
                ? 'Antrean belum diambil / prioritas kesalip'
                : 'Butuh balasan staf & koordinasi cabang'}
            </p>
          </button>

          <button
            type="button"
            onClick={() => { clearAllFilters(); setTableTab(t => (t === 'PUSHED' ? 'SNOOZED' : 'PUSHED')); }}
            className={`p-5 text-left flex flex-col justify-between gap-2.5 transition cursor-pointer ${
              tableTab === 'PUSHED' || tableTab === 'SNOOZED' ? 'bg-neutral-50' : 'hover:bg-neutral-50/70'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-[10px] font-semibold text-black/45 uppercase tracking-[0.14em]">Sudah Di-Push Manager</span>
              <Send size={14} className="text-black/35" />
            </div>
            <div className="flex items-baseline justify-between gap-2">
              <p className="text-2xl sm:text-3xl font-bold tracking-tight text-black tabular-nums">{audit.overviewTotals.pushedCount}</p>
              <span className="text-[11px] font-mono font-medium px-2 py-0.5 rounded-sm bg-neutral-100 text-black/70">
                {activeSummary.snoozedCount} ditunda
              </span>
            </div>
            <p className="text-xs text-black/50 truncate">
              Klik untuk pantau follow-up tim &amp; tiket ditunda
            </p>
          </button>
        </div>

        <AreaManagerInsights tickets={scopedTickets} brand={activeBrandFilter} />

        {/* 3. GRAFIK EKSEKUTIF: BOTTLENECK PIPELINE × UMUR + ARUS 14 HARI */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          {/* Grafik 1: Bottleneck Tahap × Umur (Clickable!) */}
          <div className="lg:col-span-7 bg-white border border-black/10 rounded-xl p-5 flex flex-col justify-between gap-4">
            <div className="flex items-start justify-between gap-3 flex-wrap">
              <div>
                <h3 className="text-sm font-semibold text-black">Bottleneck Tahap &amp; Umur Tiket Aktif</h3>
                <p className="text-xs text-black/50 mt-0.5">Klik batang tahap atau pill umur untuk menyaring tabel kerja</p>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {(['d0_3', 'd4_7', 'd8_14', 'd15plus'] as AgingBucket[]).map(bKey => {
                  const meta = AGING_LABELS[bKey];
                  const active = agingFilter === bKey;
                  return (
                    <button
                      key={bKey}
                      type="button"
                      onClick={() => {
                        setAgingFilter(prev => (prev === bKey ? 'ALL' : bKey));
                        if (tableTab === 'CONCERNS' && (bKey === 'd0_3' || bKey === 'd4_7')) setTableTab('ALL');
                        applyFilterResetPage();
                      }}
                      className={`inline-flex items-center gap-1.5 px-2 py-1 rounded-md border text-[11px] font-semibold transition cursor-pointer ${
                        active ? 'border-black bg-black text-white' : 'border-black/10 bg-white text-black/75 hover:border-black'
                      }`}
                    >
                      <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: active ? '#fff' : meta.color }} />
                      <span>{meta.short}</span>
                      <span className={`font-mono ${active ? 'text-white/80' : 'text-black/45'}`}>
                        {audit.overviewTotals.aging[bKey]}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="h-[235px] w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={audit.stageBottleneck} margin={{ top: 8, right: 8, left: -18, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#EFEFF1" />
                  <XAxis dataKey="label" tick={{ fontSize: 10, fill: '#525252' }} axisLine={false} tickLine={false} interval={0} />
                  <YAxis allowDecimals={false} tick={{ fontSize: 10, fill: '#737373' }} axisLine={false} tickLine={false} />
                  <Tooltip
                    contentStyle={{ borderRadius: 8, borderColor: '#E5E5E7', fontSize: 12, boxShadow: 'none' }}
                    cursor={{ fill: '#FAFAFA' }}
                  />
                  {(['d0_3', 'd4_7', 'd8_14', 'd15plus'] as AgingBucket[]).map((bucket, idx) => (
                    <Bar
                      key={bucket}
                      dataKey={bucket}
                      name={AGING_LABELS[bucket].full}
                      stackId="aging"
                      fill={AGING_LABELS[bucket].color}
                      radius={idx === 3 ? [3, 3, 0, 0] : [0, 0, 0, 0]}
                      maxBarSize={34}
                      className="cursor-pointer"
                      onClick={(entry) => {
                        const key = (entry as { stageKey?: StageKey })?.stageKey;
                        if (!key) return;
                        setStageFilter(prev => (prev === key ? 'ALL' : key));
                        setTableTab('ALL');
                        applyFilterResetPage();
                      }}
                    />
                  ))}
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>

          {/* Grafik 2: Arus Masuk vs Selesai 14 Hari */}
          <div className="lg:col-span-5 bg-white border border-black/10 rounded-xl p-5 flex flex-col justify-between gap-4">
            <div className="flex items-start justify-between gap-2 flex-wrap">
              <div>
                <h3 className="text-sm font-semibold text-black">Aktivitas Tiket Terbuka (14 Hari)</h3>
                <p className="text-xs text-black/50 mt-0.5">
                  Tiket yang sudah ditutup tidak ikut. Angka lengkap ada di Rekap Mingguan.
                </p>
              </div>
            </div>

            <div className="h-[235px] w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={audit.flowTrend14d} margin={{ top: 8, right: 4, left: -18, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#EFEFF1" />
                  <XAxis dataKey="label" tick={{ fontSize: 10, fill: '#737373' }} axisLine={false} tickLine={false} minTickGap={16} />
                  <YAxis allowDecimals={false} tick={{ fontSize: 10, fill: '#737373' }} axisLine={false} tickLine={false} />
                  <Tooltip
                    contentStyle={{ borderRadius: 8, borderColor: '#E5E5E7', fontSize: 12, boxShadow: 'none' }}
                    cursor={{ fill: '#FAFAFA' }}
                  />
                  <Bar dataKey="masuk" name="Tiket Masuk" fill="#171717" radius={[2, 2, 0, 0]} maxBarSize={12} />
                  <Bar dataKey="selesai" name="Selesai" fill="#A3A3A3" radius={[2, 2, 0, 0]} maxBarSize={12} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>
        </div>

        {/* 4. PETA AREA CABANG & KAPASITAS TEKNISI (CLICKABLE) */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
          {/* Peta Cabang / Area (Untuk Admin / Koordinator) */}
          {canSeeAllTech && (
            <div className="lg:col-span-6 bg-white border border-black/10 rounded-xl overflow-hidden flex flex-col">
              <div className="px-5 py-4 border-b border-black/10 flex items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-semibold text-black">Kontrol Area Cabang (Klik untuk Filter)</h3>
                  <p className="text-xs text-black/50 mt-0.5">Titip/transit belum ke PIK vs selesai siap ambil di toko</p>
                </div>
                {audit.storeSummaries.length > 6 && (
                  <button
                    type="button"
                    onClick={() => setShowAllStores(v => !v)}
                    className="text-[11px] font-semibold text-black/75 hover:text-black border border-black/15 px-2.5 py-1 rounded-md cursor-pointer"
                  >
                    {showAllStores ? 'Ringkas (6)' : `Semua (${audit.storeSummaries.length})`}
                  </button>
                )}
              </div>

              <div className={`overflow-x-auto flex-1 ${showAllStores ? 'max-h-[300px] overflow-y-auto custom-scrollbar' : ''}`}>
                <table className="w-full text-xs">
                  <thead className="sticky top-0 bg-neutral-50 z-10">
                    <tr className="border-b border-black/10 text-[10px] uppercase tracking-[0.12em] text-black/45">
                      <th className="text-left px-4 py-2.5 font-semibold">Cabang / Area</th>
                      <th className="text-right px-3 py-2.5 font-semibold">Aktif</th>
                      <th className="text-right px-3 py-2.5 font-semibold">Transit</th>
                      <th className="text-right px-3 py-2.5 font-semibold">Workshop</th>
                      <th className="text-right px-3 py-2.5 font-semibold">Siap / Toko</th>
                      <th className="text-right px-4 py-2.5 font-semibold">Konsen</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-black/6">
                    {visibleStores.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="text-center py-8 text-black/45">Belum ada tiket aktif.</td>
                      </tr>
                    ) : (
                      visibleStores.map(st => {
                        const active = storeFilter === st.storeLabel;
                        return (
                          <tr
                            key={st.storeLabel}
                            onClick={() => {
                              setStoreFilter(prev => (prev === st.storeLabel ? 'ALL' : st.storeLabel));
                              setTableTab('ALL');
                              applyFilterResetPage();
                            }}
                            className={`cursor-pointer transition ${
                              active ? 'bg-neutral-100 font-semibold' : 'hover:bg-neutral-50/80'
                            }`}
                          >
                            <td className="px-4 py-2.5 font-medium text-black flex items-center gap-1.5 whitespace-nowrap">
                              <MapPin size={12} className={active ? 'text-black' : 'text-black/35'} />
                              <span>{st.storeLabel}</span>
                            </td>
                            <td className="px-3 py-2.5 text-right font-semibold tabular-nums">{st.totalActive}</td>
                            <td className="px-3 py-2.5 text-right text-black/65 tabular-nums">{st.waitingInbound}</td>
                            <td className="px-3 py-2.5 text-right text-black/65 tabular-nums">{st.inWorkshop}</td>
                            <td className="px-3 py-2.5 text-right text-black/65 tabular-nums">{st.readyAtStoreOrReturn}</td>
                            <td className="px-4 py-2.5 text-right tabular-nums">
                              <span
                                className={`px-1.5 py-0.5 rounded-sm font-mono font-semibold ${
                                  st.concernCount > 0 ? 'bg-rose-50 text-rose-700' : 'text-black/30'
                                }`}
                              >
                                {st.concernCount}
                              </span>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Kapasitas Antrean Brand & Beban Per Teknisi */}
          <div className={`${canSeeAllTech ? 'lg:col-span-6' : 'lg:col-span-12'} bg-white border border-black/10 rounded-xl p-5 space-y-4`}>
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div>
                <h3 className="text-sm font-semibold text-black">
                  {canSeeAllTech ? 'Antrean Brand & Beban Teknisi' : 'Antrean Brand & Beban Saya'}
                </h3>
                <p className="text-xs text-black/50 mt-0.5">Klik teknisi atau tombol Antrean Belum Diambil untuk filter tabel</p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setTechFilterEmail(f => (f === 'UNCLAIMED' ? 'ALL' : 'UNCLAIMED'));
                  setTableTab('ALL');
                  applyFilterResetPage();
                }}
                className={`text-[11px] font-bold px-2.5 py-1 rounded-full border transition cursor-pointer ${
                  techFilterEmail === 'UNCLAIMED' ? 'bg-black text-white border-black' : 'border-black/15 text-black/75 hover:border-black'
                }`}
              >
                Antrean Belum Diambil
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              {audit.brandStats.map(b => (
                <div key={b.brand} className="p-3 rounded-xl bg-[#FAFAFA] border border-black/8">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-black">{b.brand}</span>
                    {b.inQueuePriority > 0 && (
                      <span className="text-[10px] font-bold text-rose-600">{b.inQueuePriority} prioritas</span>
                    )}
                  </div>
                  <p className="text-lg font-bold tabular-nums text-black mt-0.5">
                    {b.inQueueTotal} <span className="text-[11px] font-normal text-black/50">antre</span> ·{' '}
                    <span className="text-sm font-semibold">{b.onBenchTotal}</span>{' '}
                    <span className="text-[11px] font-normal text-black/50">dipegang</span>
                  </p>
                  <p className="text-[11px] text-black/50 tabular-nums">
                    {b.inQueueOverdue} lewat {audit.loadSpec.inQueueMaxDays} hari kerja
                  </p>
                </div>
              ))}
            </div>

            {audit.techWorkloads.length > 0 && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
                {audit.techWorkloads.map(tw => {
                  const active = techFilterEmail === tw.email;
                  const pct = Math.round((tw.totalActive / maxTechActive) * 100);
                  return (
                    <button
                      key={tw.email}
                      type="button"
                      onClick={() => {
                        setTechFilterEmail(f => (f === tw.email ? 'ALL' : tw.email));
                        setTableTab('ALL');
                        applyFilterResetPage();
                      }}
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
                        {tw.onCheckCount} On Check · {tw.inRepairCount} Repair
                        {tw.cancelCount > 0 ? ` · ${tw.cancelCount} Cancel` : ''}
                      </p>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        {/* 5. TABEL KERJA OPERASIONAL + TABS + FILTER CHIPS + PAGINATION ANGKA */}
        <div className="bg-white rounded-xl border border-black/10 overflow-visible">
          {/* Header tabs + controls */}
          <div className="px-5 pt-3 border-b border-black/10 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-5 -mb-px overflow-x-auto no-scrollbar">
              {[
                { id: 'CONCERNS' as const, label: 'Perlu Keputusan', count: tabCounts.CONCERNS },
                { id: 'ALL' as const, label: 'Semua Aktif', count: tabCounts.ALL },
                { id: 'PUSHED' as const, label: 'Sudah Di-Push', count: tabCounts.PUSHED },
                { id: 'SNOOZED' as const, label: 'Ditunda', count: tabCounts.SNOOZED },
              ].map(t => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => { setTableTab(t.id); setPage(1); }}
                  className={`shrink-0 pb-3 text-xs font-bold border-b-2 inline-flex items-center gap-1.5 transition cursor-pointer ${
                    tableTab === t.id ? 'border-black text-black' : 'border-transparent text-black/45 hover:text-black'
                  }`}
                >
                  <span>{t.label}</span>
                  <span className={`font-mono text-[11px] px-1.5 py-0.2 rounded-sm ${tableTab === t.id ? 'bg-black text-white' : 'bg-black/6 text-black/60'}`}>
                    {t.count}
                  </span>
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-2 pb-3">
              <select
                value={sortBy}
                onChange={(e) => { setSortBy(e.target.value as WorkSortKey); setPage(1); }}
                aria-label="Urutkan tiket"
                className="h-8 px-2.5 rounded-lg border border-black/15 bg-white text-xs font-semibold text-black outline-none focus:border-black cursor-pointer"
              >
                <option value="priority">Urut: Prioritas</option>
                <option value="stage_desc">Urut: Tahap Terlama</option>
                <option value="age_desc">Urut: Umur Terlama</option>
                <option value="newest">Urut: Terbaru Masuk</option>
              </select>

              <select
                value={pageSize}
                onChange={(e) => { setPageSize(Number(e.target.value) as 10 | 25 | 50); setPage(1); }}
                aria-label="Jumlah baris per halaman"
                className="h-8 px-2 rounded-lg border border-black/15 bg-white text-xs font-semibold text-black outline-none focus:border-black cursor-pointer"
              >
                <option value={10}>10 / hal</option>
                <option value={25}>25 / hal</option>
                <option value={50}>50 / hal</option>
              </select>

              <div className="relative">
                <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-black/35" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => { setSearchQuery(e.target.value); setPage(1); }}
                  placeholder="Cari #tiket, unit, cabang, PIC..."
                  className="h-8 pl-8 pr-3 text-xs rounded-lg border border-black/15 bg-[#FAFAFA] focus:bg-white text-black outline-none focus:border-black w-48 md:w-60"
                />
              </div>
            </div>
          </div>

          {/* Active filter chips bar */}
          {hasAnyFilter && (
            <div className="px-5 py-2.5 bg-[#FAFAFA] border-b border-black/8 flex flex-wrap items-center gap-2 text-xs">
              <span className="text-[11px] font-semibold text-black/50">Filter aktif:</span>
              {categoryFilter !== 'ALL' && (
                <button
                  type="button"
                  onClick={() => { setCategoryFilter('ALL'); setPage(1); }}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-black text-white text-[11px] font-semibold cursor-pointer"
                >
                  {MANAGER_CATEGORIES.find(c => c.id === categoryFilter)?.shortLabel || categoryFilter}
                  <X size={11} />
                </button>
              )}
              {stageFilter !== 'ALL' && (
                <button
                  type="button"
                  onClick={() => { setStageFilter('ALL'); setPage(1); }}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-black text-white text-[11px] font-semibold cursor-pointer"
                >
                  Tahap: {audit.stageBottleneck.find(s => s.stageKey === stageFilter)?.label || stageFilter}
                  <X size={11} />
                </button>
              )}
              {agingFilter !== 'ALL' && (
                <button
                  type="button"
                  onClick={() => { setAgingFilter('ALL'); setPage(1); }}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-black text-white text-[11px] font-semibold cursor-pointer"
                >
                  Umur: {AGING_LABELS[agingFilter].full}
                  <X size={11} />
                </button>
              )}
              {storeFilter !== 'ALL' && (
                <button
                  type="button"
                  onClick={() => { setStoreFilter('ALL'); setPage(1); }}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-black text-white text-[11px] font-semibold cursor-pointer"
                >
                  Cabang: {storeFilter}
                  <X size={11} />
                </button>
              )}
              {techFilterEmail !== 'ALL' && (
                <button
                  type="button"
                  onClick={() => { setTechFilterEmail('ALL'); setPage(1); }}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-black text-white text-[11px] font-semibold cursor-pointer"
                >
                  {techFilterEmail === 'UNCLAIMED'
                    ? 'Antrean Belum Diambil'
                    : `PIC: ${audit.techWorkloads.find(t => t.email === techFilterEmail)?.name || techFilterEmail}`}
                  <X size={11} />
                </button>
              )}
              <button
                type="button"
                onClick={clearAllFilters}
                className="text-[11px] font-bold text-black/65 hover:text-black underline ml-auto cursor-pointer"
              >
                Reset Semua
              </button>
            </div>
          )}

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

          {/* Rows list */}
          {paginatedRows.length === 0 ? (
            <div className="p-12 text-center">
              <CheckCircle2 size={28} className="mx-auto text-emerald-600 mb-2" />
              <p className="text-sm font-bold text-black">Tidak ada tiket di filter ini</p>
              <p className="text-xs text-black/50 mt-1">
                {hasAnyFilter
                  ? 'Coba reset filter atau pindah ke tab Semua Aktif.'
                  : `${activeSummary.healthySkippedCount} tiket berjalan normal dalam kapasitas bengkel.`}
              </p>
            </div>
          ) : (
            <div className="divide-y divide-black/8">
              {paginatedRows.map(row => {
                const concern = concernByTicketId.get(row.ticketId);
                const isBusy = busyTicketId === row.ticketId;
                const statusStr = String(row.ticket.status || '-');
                const canAssignHere =
                  canSeeAllTech &&
                  ['In Queue', 'On Check', 'Approved - Ready to Repair'].includes(statusStr);
                const canResolveEsc = Boolean(row.ticket.aiManagerEscalated || row.ticket.humanRequested);
                const menuKey = `${division}:${row.ticketId}`;
                const menuOpen = openMenuKey === menuKey;
                const issueForAi = rowToIssue(row, division);

                const dotColor = concern
                  ? concern.severity === 'critical'
                    ? 'bg-rose-600'
                    : 'bg-amber-500'
                  : 'bg-emerald-500';

                return (
                  <div
                    key={row.ticketId}
                    onClick={() => setProcessModalTicket(row.ticket)}
                    className="px-5 py-3.5 hover:bg-[#FAFAFA] transition cursor-pointer flex items-center justify-between gap-4"
                  >
                    <div className="min-w-0 flex-1 flex items-start gap-3">
                      <span className={`mt-1.5 w-2 h-2 rounded-full shrink-0 ${dotColor}`} />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-sm font-bold text-black truncate">
                            {row.ticket.productName || 'Unit'}
                          </span>
                          <span className="text-[11px] font-mono text-black/45">#{row.ticketId}</span>
                          <span className="text-[10px] font-semibold px-2 py-0.5 rounded-sm bg-neutral-100 text-black/70">
                            {statusStr}
                          </span>
                          <span className="text-[11px] text-black/45">
                            · {row.ticket.userName || 'Pelanggan'} · {row.storeLabel}
                          </span>
                          {row.isPushed && (
                            <span className="text-[10px] font-bold px-2 py-0.5 rounded-sm bg-blue-50 text-blue-700 border border-blue-200">
                              Di-Push {row.pushedAtMs ? formatShortDate(row.pushedAtMs) : ''}
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-black/80 mt-0.5 line-clamp-1">
                          {concern ? concern.headline : `Berjalan normal di tahap ${row.stageLabel} (${row.stageBusinessDays} hari kerja)`}
                        </p>
                        <p className="text-[11px] text-black/45 mt-0.5 line-clamp-1">
                          {concern
                            ? concern.contextNote
                            : `Umur total ${row.ageDays} hari · Diam ${row.idleDays} hari`}
                          {row.pushedByName?.startsWith('Manager') && row.pushedNote ? ` · Push: "${row.pushedNote}"` : ''}
                          {row.isSnoozed && row.snoozedUntilMs ? ` · Ditunda s/d ${formatShortDate(row.snoozedUntilMs)}` : ''}
                        </p>
                        {(() => {
                          const pickup = pickupCountdown(row.ticket);
                          const push = pushOutcome(row.ticket);
                          if (!pickup && !push) return null;
                          return (
                            <p className="text-[11px] font-semibold mt-0.5 flex flex-wrap gap-x-3">
                              {pickup && <span className={pickup.daysLeft <= 14 ? 'text-rose-700' : 'text-black/60'}>{pickupLabel(pickup)}</span>}
                              {push && <span className={push.acted ? 'text-emerald-700' : 'text-amber-700'}>{push.label}</span>}
                            </p>
                          );
                        })()}
                      </div>
                    </div>

                    <div
                      className="flex items-center gap-2.5 shrink-0"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <div className="hidden md:block text-right">
                        <p className="text-xs font-semibold text-black">{ownerOf(row, division)}</p>
                        <p className="text-[11px] text-black/45 tabular-nums flex items-center justify-end gap-1">
                          <Clock size={10} />
                          {row.stageBusinessDays} hari kerja · total {row.ageDays} hari
                        </p>
                      </div>

                      <button
                        type="button"
                        onClick={() => openAiForTicket(issueForAi)}
                        title="Bedah AI & kirim Push"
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
                              setOpenMenuKey(k => (k === menuKey ? null : menuKey));
                            }}
                            aria-label="Aksi manager"
                            className="w-8 h-8 rounded-lg border border-black/15 bg-white hover:border-black flex items-center justify-center text-black/70 hover:text-black transition cursor-pointer disabled:opacity-50"
                          >
                            {isBusy ? <Loader2 size={13} className="animate-spin" /> : <MoreHorizontal size={14} />}
                          </button>

                          {menuOpen && (
                            <div className="absolute right-0 top-full mt-1 w-56 bg-white rounded-xl border border-black/15 shadow-xl z-40 py-1.5 text-xs">
                              {canResolveEsc && (
                                <button
                                  type="button"
                                  onClick={() => handleResolveEscalation(row.ticketId)}
                                  className="w-full text-left px-3.5 py-2 hover:bg-[#FAFAFA] font-semibold text-emerald-700 flex items-center gap-2 cursor-pointer"
                                >
                                  <CheckCircle2 size={13} />
                                  <span>Tandai Eskalasi Selesai</span>
                                </button>
                              )}

                              <button
                                type="button"
                                onClick={() => handleQuickPushRow(row, division === 'TECH' ? 'TECH' : 'ADMIN')}
                                className="w-full text-left px-3.5 py-2 hover:bg-[#FAFAFA] font-semibold text-blue-700 flex items-center gap-2 cursor-pointer"
                              >
                                <Send size={13} />
                                <span>Push ke {division === 'TECH' ? 'Teknisi' : 'After Sales'}</span>
                              </button>

                              {canAssignHere && sortedAssignRoster.length > 0 && (
                                <button
                                  type="button"
                                  onClick={() => setAssignPickerKey(p => (p === menuKey ? null : menuKey))}
                                  className="w-full text-left px-3.5 py-2 hover:bg-[#FAFAFA] font-semibold text-black flex items-center justify-between gap-2 cursor-pointer"
                                >
                                  <span className="inline-flex items-center gap-2"><UserCheck size={13} /> Oper ke Teknisi</span>
                                  <ChevronRight size={12} />
                                </button>
                              )}

                              {assignPickerKey === menuKey && (
                                <div className="border-y border-black/8 bg-[#FAFAFA] py-1 max-h-44 overflow-y-auto">
                                  {sortedAssignRoster.map(tr => (
                                    <button
                                      key={tr.email}
                                      type="button"
                                      onClick={() => handleAssignTech(row.ticketId, tr)}
                                      className="w-full text-left px-5 py-1.5 text-xs hover:bg-black hover:text-white flex items-center justify-between transition cursor-pointer"
                                    >
                                      <span>{tr.name}</span>
                                      <span className="text-[10px] opacity-65 tabular-nums">{tr.activeCount} unit</span>
                                    </button>
                                  ))}
                                </div>
                              )}

                              {row.isSnoozed ? (
                                <button
                                  type="button"
                                  onClick={() => handleSnooze(row.ticketId, 0)}
                                  className="w-full text-left px-3.5 py-2 hover:bg-[#FAFAFA] font-semibold text-black flex items-center gap-2 cursor-pointer"
                                >
                                  <RotateCcw size={13} />
                                  <span>Aktifkan Lagi</span>
                                </button>
                              ) : (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => handleSnooze(row.ticketId, 3, 'Antrean/proses wajar')}
                                    className="w-full text-left px-3.5 py-2 hover:bg-[#FAFAFA] text-black/80 flex items-center gap-2 cursor-pointer"
                                  >
                                    <PauseCircle size={13} />
                                    <span>Tunda 3 Hari (Wajar)</span>
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => handleSnooze(row.ticketId, 7, 'Ditunda 7 hari — kapasitas penuh')}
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

          {/* PROPER NUMERIC PAGINATION FOOTER */}
          {filteredSortedRows.length > 0 && (
            <div className="px-5 py-3.5 border-t border-black/10 bg-[#FAFAFA]/70 flex flex-wrap items-center justify-between gap-3 text-xs text-black/60">
              <span className="tabular-nums">
                Menampilkan <strong className="text-black">{(safePage - 1) * pageSize + 1}</strong>–
                <strong className="text-black">{Math.min(safePage * pageSize, filteredSortedRows.length)}</strong> dari{' '}
                <strong className="text-black">{filteredSortedRows.length}</strong> tiket
              </span>

              <div className="flex items-center gap-1">
                <button
                  type="button"
                  disabled={safePage <= 1}
                  onClick={() => setPage(p => Math.max(1, p - 1))}
                  aria-label="Halaman sebelumnya"
                  className="h-8 w-8 rounded-lg border border-black/15 bg-white hover:border-black disabled:opacity-40 flex items-center justify-center text-black cursor-pointer disabled:cursor-default"
                >
                  <ChevronLeft size={14} />
                </button>

                {pageNumbers.map((item, i) =>
                  item === 'ellipsis' ? (
                    <span key={`e-${i}`} className="px-1.5 text-black/40">…</span>
                  ) : (
                    <button
                      key={item}
                      type="button"
                      onClick={() => setPage(item)}
                      className={`h-8 min-w-[32px] px-2 rounded-lg text-xs font-bold tabular-nums transition cursor-pointer ${
                        item === safePage
                          ? 'bg-black text-white'
                          : 'border border-black/15 bg-white text-black hover:border-black'
                      }`}
                    >
                      {item}
                    </button>
                  )
                )}

                <button
                  type="button"
                  disabled={safePage >= totalPages}
                  onClick={() => setPage(p => Math.min(totalPages, p + 1))}
                  aria-label="Halaman berikutnya"
                  className="h-8 w-8 rounded-lg border border-black/15 bg-white hover:border-black disabled:opacity-40 flex items-center justify-center text-black cursor-pointer disabled:cursor-default"
                >
                  <ChevronRight size={14} />
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* SLIDE-OVER AI ASSISTANT DRAWER */}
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
                    {selectedIssue ? selectedIssue.ticket.productName || 'Unit' : 'Analisa bottleneck & prioritas tim'}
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
                            <span className="text-xs font-bold text-black">Push ke Kanban Tim</span>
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
                            const found = divisionActiveIssues.find(i => i.ticketId === qItem.ticketId);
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
