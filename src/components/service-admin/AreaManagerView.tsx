"use client";

import { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle, ArrowRight, Bot, CheckCircle2, Clock, ExternalLink,
  Headset, Loader2, PauseCircle, RotateCcw, Search, Send, Sparkles, UserCheck, Wrench, X
} from 'lucide-react';
import toast from 'react-hot-toast';
import { collection, doc, onSnapshot, query, where } from 'firebase/firestore';
import { auth, db } from '@/lib/firebase';
import {
  auditConcernsForAreaManager,
  MANAGER_CATEGORIES,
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
  'Kenapa tiket ini macet & harus ngapain?',
  'Apa akar masalahnya di log/chat?',
  'Susun teguran singkat untuk PIC',
];

const QUICK_EXECUTIVE_QUESTIONS: Record<ManagerDivision, string[]> = {
  AFTER_SALES: [
    'Saya cuma punya 10 menit — mana 5 konsen paling mendesak sekarang?',
    'Chat customer mana yang paling berisiko komplain?',
  ],
  TECH: [
    'Dengan 3 teknisi Bose & 2 Breville, mana yang paling urgent diambil duluan?',
    'Siapa teknisi yang overload dan tiket mana yang bisa dibagi?',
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

  // Sinkronkan Mode Beban Bengkel bersama (Normal / Padat ~400/bln / Peak)
  useEffect(() => {
    const unsub = onSnapshot(
      doc(db, 'settings', 'area_manager'),
      snap => {
        const raw = String(snap.data()?.loadMode || '');
        if (raw === 'normal' || raw === 'busy' || raw === 'peak') {
          setLoadMode(raw);
        }
      },
      () => {}
    );
    return () => unsub();
  }, []);

  // Ambil daftar teknisi untuk fitur "Oper ke Teknisi" (khusus Admin/Supervisor)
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
  const [techFilterEmail, setTechFilterEmail] = useState<string>('ALL'); // 'ALL' | 'UNCLAIMED' | email
  const [showSnoozed, setShowSnoozed] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');

  // Panel investigasi / Asisten Eksekutif AI (on-demand — 0 token saat browse)
  const [selectedIssue, setSelectedIssue] = useState<AreaManagerIssue | null>(null);
  const [customQuestion, setCustomQuestion] = useState('');
  const [investigating, setInvestigating] = useState(false);
  const [investigationCache, setInvestigationCache] = useState<
    Record<string, { source: 'ai' | 'rules'; data: TicketInvestigationResult; asked: string }>
  >({});
  const [pushDraft, setPushDraft] = useState('');
  const [pushTarget, setPushTarget] = useState<'TECH' | 'ADMIN'>(initialDiv === 'TECH' ? 'TECH' : 'ADMIN');
  const [pushing, setPushing] = useState(false);

  // Scan AI Autopilot & Tanya Eksekutif
  const [autoScanning, setAutoScanning] = useState(false);
  const [lastScanReport, setLastScanReport] = useState<{
    scanned: number;
    skippedUnchanged: number;
    escalatedCount: number;
    pushedCount: number;
  } | null>(null);
  const [busyTicketId, setBusyTicketId] = useState<string | null>(null);
  const [assignPickerId, setAssignPickerId] = useState<string | null>(null);

  const [boardQuestion, setBoardQuestion] = useState('');
  const [auditingBoard, setAuditingBoard] = useState(false);
  const [boardAuditCache, setBoardAuditCache] = useState<
    Partial<Record<ManagerDivision, { source: 'ai' | 'rules'; data: BoardAuditAiResult }>>
  >({});

  // Modal & drawer buka tiket di tempat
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
  const divisionCategories = useMemo(
    () => MANAGER_CATEGORIES.filter(c => c.division === division),
    [division]
  );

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

  const switchDivision = (next: ManagerDivision) => {
    if (next === 'AFTER_SALES' && !canSeeAfterSales) return;
    setDivision(next);
    setCategoryFilter('ALL');
    setTechFilterEmail('ALL');
    setShowSnoozed(false);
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
      toast.success(`Mode beban diubah ke ${WORKSHOP_LOAD_MODES[next].shortLabel}.`);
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
    try {
      const token = await getToken();
      const res = await fetch('/api/service/area-manager', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ action: 'snooze_concern', ticketId, days, reason }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error || 'Gagal memperbarui status tunda.');
      toast.success(days > 0 ? `#${ticketId} ditunda ${days} hari (dianggap wajar).` : `#${ticketId} dikembalikan ke pantauan.`);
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
      toast.success(`#${ticketId} ditugaskan ke ${tech.name}.`);
      setAssignPickerId(null);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Gagal mengoper tiket.');
    } finally {
      setBusyTicketId(null);
    }
  };

  const handleResolveEscalation = async (ticketId: string) => {
    if (readOnly || busyTicketId) return;
    setBusyTicketId(ticketId);
    try {
      const token = await getToken();
      const res = await fetch('/api/service/area-manager', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ action: 'resolve_escalation', ticketId }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error || 'Gagal menandai selesai.');
      toast.success(`Konsen #${ticketId} ditandai selesai.`);
      if (selectedIssue?.ticketId === ticketId) setSelectedIssue(null);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Gagal menyelesaikan konsen.');
    } finally {
      setBusyTicketId(null);
    }
  };

  const runTicketInvestigation = async (issue: AreaManagerIssue, questionOverride?: string) => {
    setSelectedIssue(issue);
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
        toast('Semua chat aktif terbaru sudah ter-audit (0 token terpakai).', { icon: '✓' });
      } else {
        toast.success(
          `AI cek ${json.scanned} tiket: ${json.escalatedCount} konsen eskalasi, ${json.pushedCount} di-push ke PIC.`
        );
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
      if (!res.ok) throw new Error(json?.error || 'Gagal mengirim teguran.');
      toast.success(`Push dikirim ke ${pushTarget === 'TECH' ? 'Teknisi' : 'After Sales'} untuk #${selectedIssue.ticketId}.`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Gagal mengirim teguran.');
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

  return (
    <div className="flex-1 min-h-0 flex flex-col bg-[#FAFAFA] overflow-hidden">
      {/* Top Executive Header */}
      <div className="shrink-0 bg-white border-b border-black/10 px-4 md:px-6 py-3.5 flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="inline-flex items-center justify-center w-6 h-6 bg-black text-white shrink-0">
              <Bot size={14} />
            </span>
            <h2 className="text-base md:text-lg font-bold tracking-tight text-black">
              {canSeeAfterSales || canSeeAllTech ? 'Area Manager · Konsen Prioritas' : 'Area Manager Saya'}
            </h2>
            <span className="text-[11px] font-semibold px-2 py-0.5 border border-black/15 text-black/65">
              {canSeeAllTech ? 'Semua Teknisi & Tim' : 'Tiket Saya + Antrean'}
            </span>
            {activeBrandFilter !== 'All' && (
              <span className="text-[11px] font-bold px-2 py-0.5 bg-black text-white">
                {activeBrandFilter}
              </span>
            )}
          </div>
          <p className="text-xs text-black/55 mt-1">
            Menampilkan <strong>{activeSummary.totalConcerns} konsen nyata</strong> ·{' '}
            <span className="text-black/45">
              {activeSummary.healthySkippedCount} tiket berjalan normal tidak ditampilkan agar fokus
            </span>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Kontrol Mode Beban Bengkel (Realistis ~400 tiket/bln, 3 Bose + 2 Breville) */}
          <div className="inline-flex items-center border border-black/15 bg-[#FAFAFA] p-0.5" title="Sesuaikan batas hari kerja sesuai kepadatan antrean bengkel">
            {(['normal', 'busy', 'peak'] as WorkshopLoadMode[]).map(m => {
              const active = loadMode === m;
              return (
                <button
                  key={m}
                  type="button"
                  disabled={!canSeeAllTech || savingLoadMode}
                  onClick={() => handleChangeLoadMode(m)}
                  className={`px-2.5 py-1 text-[11px] font-bold transition ${
                    active ? 'bg-black text-white' : 'text-black/55 hover:text-black'
                  } ${canSeeAllTech ? 'cursor-pointer' : 'cursor-default opacity-80'}`}
                >
                  {WORKSHOP_LOAD_MODES[m].shortLabel}
                </button>
              );
            })}
          </div>

          {canSeeAfterSales && !readOnly && (
            <button
              type="button"
              disabled={autoScanning}
              onClick={handleAutoScanChats}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold border border-black bg-white text-black hover:bg-black hover:text-white transition cursor-pointer disabled:opacity-50"
            >
              {autoScanning ? <Loader2 size={13} className="animate-spin" /> : <Sparkles size={13} />}
              <span>{autoScanning ? 'Memindai...' : 'Scan Chat (AI)'}</span>
            </button>
          )}

          {canSeeAfterSales && (
            <div className="inline-flex items-center bg-[#FAFAFA] border border-black/10 p-0.5">
              <button
                type="button"
                onClick={() => switchDivision('AFTER_SALES')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold transition cursor-pointer ${
                  division === 'AFTER_SALES' ? 'bg-black text-white' : 'text-black/60 hover:text-black'
                }`}
              >
                <Headset size={13} />
                <span>After Sales</span>
                {audit.afterSalesSummary.totalConcerns > 0 && (
                  <span className={`px-1.5 text-[10px] tabular-nums ${division === 'AFTER_SALES' ? 'bg-white/20 text-white' : 'bg-black/10 text-black'}`}>
                    {audit.afterSalesSummary.totalConcerns}
                  </span>
                )}
              </button>
              <button
                type="button"
                onClick={() => switchDivision('TECH')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold transition cursor-pointer ${
                  division === 'TECH' ? 'bg-black text-white' : 'text-black/60 hover:text-black'
                }`}
              >
                <Wrench size={13} />
                <span>Teknisi</span>
                {audit.techSummary.totalConcerns > 0 && (
                  <span className={`px-1.5 text-[10px] tabular-nums ${division === 'TECH' ? 'bg-white/20 text-white' : 'bg-black/10 text-black'}`}>
                    {audit.techSummary.totalConcerns}
                  </span>
                )}
              </button>
            </div>
          )}
        </div>
      </div>

      {lastScanReport && (
        <div className="shrink-0 bg-white border-b border-black/10 px-4 md:px-6 py-2 flex items-center justify-between gap-2 text-xs text-black/75">
          <span>
            AI Autopilot: <strong>{lastScanReport.scanned}</strong> chat baru dicek ·{' '}
            <strong>{lastScanReport.skippedUnchanged}</strong> sama (0 token) ·{' '}
            <strong>{lastScanReport.escalatedCount}</strong> eskalasi ditemukan ({lastScanReport.pushedCount} di-push).
          </span>
          <button type="button" onClick={() => setLastScanReport(null)} className="text-black/45 hover:text-black cursor-pointer">
            <X size={14} />
          </button>
        </div>
      )}

      {/* Workshop Capacity Strip (Khusus mode Teknisi: lihat kapasitas Bose 3 / Breville 2 & beban tiap teknisi) */}
      {division === 'TECH' && (
        <div className="shrink-0 bg-white border-b border-black/10 px-4 md:px-6 py-2.5 flex flex-wrap items-center gap-3 text-xs">
          <div className="flex items-center gap-2 flex-wrap">
            {audit.brandStats.map(b => (
              <span key={b.brand} className="inline-flex items-center gap-1.5 px-2.5 py-1 bg-[#FAFAFA] border border-black/10 tabular-nums">
                <strong className="text-black">{b.brand}</strong>
                <span className="text-black/60">{b.inQueueTotal} antre · {b.onBenchTotal} di meja</span>
                {b.inQueueOverdue > 0 && (
                  <span className="text-rose-600 font-bold">({b.inQueueOverdue} &gt;{audit.loadSpec.inQueueMaxDays}h)</span>
                )}
              </span>
            ))}
          </div>

          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar ml-auto">
            <button
              type="button"
              onClick={() => setTechFilterEmail('ALL')}
              className={`shrink-0 px-2.5 py-1 text-[11px] font-semibold border transition cursor-pointer ${
                techFilterEmail === 'ALL' ? 'bg-black text-white border-black' : 'bg-white text-black/65 border-black/15 hover:border-black'
              }`}
            >
              Semua
            </button>
            <button
              type="button"
              onClick={() => setTechFilterEmail(f => (f === 'UNCLAIMED' ? 'ALL' : 'UNCLAIMED'))}
              className={`shrink-0 px-2.5 py-1 text-[11px] font-semibold border transition cursor-pointer ${
                techFilterEmail === 'UNCLAIMED' ? 'bg-black text-white border-black' : 'bg-white text-black/65 border-black/15 hover:border-black'
              }`}
            >
              Antrean Belum Diambil
            </button>
            {audit.techWorkloads.map(tw => (
              <button
                key={tw.email}
                type="button"
                onClick={() => setTechFilterEmail(f => (f === tw.email ? 'ALL' : tw.email))}
                className={`shrink-0 px-2.5 py-1 text-[11px] font-semibold border transition tabular-nums cursor-pointer ${
                  techFilterEmail === tw.email ? 'bg-black text-white border-black' : 'bg-white text-black/65 border-black/15 hover:border-black'
                }`}
              >
                {tw.name.split(' ')[0]} · {tw.totalActive} unit
                {tw.concernCount > 0 && <span className="ml-1 text-rose-500 font-bold">({tw.concernCount})</span>}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Category Pills, Search & Snooze Toggle */}
      <div className="shrink-0 bg-white border-b border-black/10 px-4 md:px-6 py-2 flex flex-wrap items-center gap-2 justify-between">
        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar max-w-full">
          <button
            type="button"
            onClick={() => setCategoryFilter('ALL')}
            className={`shrink-0 px-2.5 py-1 text-xs font-semibold border transition cursor-pointer ${
              categoryFilter === 'ALL' ? 'bg-black text-white border-black' : 'bg-white text-black/70 border-black/15 hover:border-black'
            }`}
          >
            Semua Konsen ({activeSummary.totalConcerns})
          </button>
          {divisionCategories.map(cat => {
            const count = activeSummary.byCategory[cat.id] || 0;
            return (
              <button
                key={cat.id}
                type="button"
                onClick={() => setCategoryFilter(c => (c === cat.id ? 'ALL' : cat.id))}
                className={`shrink-0 px-2.5 py-1 text-xs font-semibold border transition inline-flex items-center gap-1.5 cursor-pointer ${
                  categoryFilter === cat.id ? 'bg-black text-white border-black' : 'bg-white text-black/70 border-black/15 hover:border-black'
                }`}
              >
                <span>{cat.shortLabel}</span>
                {count > 0 && <span className="text-[10px] opacity-75 tabular-nums">{count}</span>}
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-2 ml-auto">
          {activeSummary.snoozedCount > 0 && (
            <button
              type="button"
              onClick={() => setShowSnoozed(v => !v)}
              className={`px-2.5 py-1 text-[11px] font-semibold border transition inline-flex items-center gap-1 cursor-pointer ${
                showSnoozed ? 'bg-black text-white border-black' : 'bg-white text-black/60 border-black/15 hover:border-black'
              }`}
            >
              <PauseCircle size={12} />
              <span>Ditunda ({activeSummary.snoozedCount})</span>
            </button>
          )}
          <div className="relative">
            <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-black/35" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Cari #tiket / unit / PIC..."
              className="pl-8 pr-3 py-1 text-xs border border-black/15 bg-white text-black outline-none focus:border-black w-44 md:w-52"
            />
          </div>
        </div>
      </div>

      {/* Main Split Workspace */}
      <div className="flex-1 min-h-0 flex flex-col lg:flex-row overflow-hidden">
        {/* Left List: Clean Scannable Concerns */}
        <div className="flex-1 min-h-0 overflow-y-auto divide-y divide-black/10 bg-white lg:border-r border-black/10">
          {filteredIssues.length === 0 ? (
            <div className="p-12 text-center">
              <CheckCircle2 size={28} className="mx-auto text-emerald-600 mb-2" />
              <p className="text-sm font-bold text-black">
                {showSnoozed ? 'Tidak ada konsen yang sedang ditunda.' : 'Tidak ada konsen mendesak di filter ini.'}
              </p>
              <p className="text-xs text-black/50 mt-1">
                {activeSummary.healthySkippedCount} tiket antrean/proses normal disembunyikan sesuai mode beban{' '}
                <strong>{audit.loadSpec.shortLabel}</strong>.
              </p>
            </div>
          ) : (
            filteredIssues.map(issue => {
              const isSelected = selectedIssue?.key === issue.key;
              const isBusy = busyTicketId === issue.ticketId;
              const canAssignHere = canSeeAllTech && division === 'TECH' && ['In Queue', 'On Check', 'Approved - Ready to Repair'].includes(String(issue.ticket.status || ''));
              const canResolveEsc = Boolean(issue.ticket.aiManagerEscalated || issue.ticket.humanRequested);

              return (
                <div
                  key={issue.key}
                  onClick={() => runTicketInvestigation(issue)}
                  className={`px-4 md:px-6 py-3.5 transition cursor-pointer border-l-[3px] ${
                    issue.severity === 'critical' ? 'border-l-rose-600' : 'border-l-amber-500'
                  } ${isSelected ? 'bg-[#F4F4F6]' : 'hover:bg-[#FAFAFA]'}`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className={`font-bold uppercase tracking-wider ${issue.severity === 'critical' ? 'text-rose-700' : 'text-amber-700'}`}>
                        {issue.categoryLabel}
                      </span>
                      <span className="font-mono text-black/45">#{issue.ticketId}</span>
                      <span className="text-black/40">·</span>
                      <span className="text-black/65 font-medium truncate">
                        {issue.ticket.productName || 'Unit'}
                      </span>
                    </div>

                    <div className="flex items-center gap-2 text-black/55 tabular-nums shrink-0">
                      <Clock size={11} />
                      <span>{issue.stageBusinessDays} hr kerja</span>
                      <span className="text-black/25">·</span>
                      <strong className="text-black/80">{issue.picName}</strong>
                    </div>
                  </div>

                  <p className="mt-1 text-[13px] font-bold text-black leading-snug">
                    {issue.headline}
                  </p>
                  <p className="mt-0.5 text-xs text-black/55">
                    {issue.contextNote}
                    {issue.isSnoozed && (
                      <span className="ml-2 text-amber-700 font-semibold">
                        · Ditunda s/d {formatShortDate(issue.snoozedUntilMs)}
                      </span>
                    )}
                  </p>

                  {/* Human Controls ("Bisa Diganggu Gugat") */}
                  <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2" onClick={(e) => e.stopPropagation()}>
                    <span className="text-[11px] text-black/45">
                      {issue.ticket.userName || 'Pelanggan'} · {issue.storeLabel}
                    </span>

                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setProcessModalTicket(issue.ticket)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold border border-black/15 bg-white text-black hover:border-black transition cursor-pointer"
                      >
                        <ExternalLink size={11} />
                        <span>Buka</span>
                      </button>

                      {!readOnly && canAssignHere && techRoster.length > 0 && (
                        <div className="relative">
                          <button
                            type="button"
                            onClick={() => setAssignPickerId(p => (p === issue.key ? null : issue.key))}
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold border border-black/15 bg-white text-black hover:border-black transition cursor-pointer"
                          >
                            <UserCheck size={11} />
                            <span>Oper</span>
                          </button>
                          {assignPickerId === issue.key && (
                            <div className="absolute right-0 bottom-full mb-1 w-48 bg-white border border-black/15 shadow-lg z-30 py-1 max-h-48 overflow-y-auto">
                              {techRoster.map(tr => (
                                <button
                                  key={tr.email}
                                  type="button"
                                  onClick={() => handleAssignTech(issue.ticketId, tr)}
                                  className="w-full text-left px-3 py-1.5 text-xs hover:bg-black hover:text-white transition cursor-pointer"
                                >
                                  {tr.name}
                                </button>
                              ))}
                            </div>
                          )}
                        </div>
                      )}

                      {!readOnly && canResolveEsc && (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => handleResolveEscalation(issue.ticketId)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold border border-emerald-600/30 bg-emerald-50 text-emerald-800 hover:bg-emerald-600 hover:text-white transition cursor-pointer disabled:opacity-50"
                        >
                          <CheckCircle2 size={11} />
                          <span>Selesai</span>
                        </button>
                      )}

                      {!readOnly && (
                        issue.isSnoozed ? (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => handleSnooze(issue.ticketId, 0)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold border border-black/15 bg-white text-black hover:border-black transition cursor-pointer disabled:opacity-50"
                          >
                            <RotateCcw size={11} />
                            <span>Aktifkan</span>
                          </button>
                        ) : (
                          <>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => handleSnooze(issue.ticketId, 3, 'Antrean / proses masih wajar')}
                              title="Tandai wajar & sembunyikan 3 hari"
                              className="px-2 py-1 text-[11px] font-semibold border border-black/15 bg-white text-black/65 hover:border-black hover:text-black transition cursor-pointer disabled:opacity-50"
                            >
                              Tunda 3h
                            </button>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => handleSnooze(issue.ticketId, 7, 'Ditunda 7 hari — kapasitas penuh')}
                              title="Tandai wajar & sembunyikan 7 hari"
                              className="px-2 py-1 text-[11px] font-semibold border border-black/15 bg-white text-black/65 hover:border-black hover:text-black transition cursor-pointer disabled:opacity-50"
                            >
                              7h
                            </button>
                          </>
                        )
                      )}

                      <button
                        type="button"
                        onClick={() => runTicketInvestigation(issue)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-bold bg-black text-white hover:bg-black/85 transition cursor-pointer"
                      >
                        <Sparkles size={11} />
                        <span>AI</span>
                      </button>
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Right Executive Panel */}
        <div className="w-full lg:w-[420px] xl:w-[460px] shrink-0 bg-[#FAFAFA] border-t lg:border-t-0 border-black/10 flex flex-col min-h-[300px] lg:min-h-0 overflow-y-auto">
          {selectedIssue ? (
            <div className="p-4 md:p-5 space-y-4">
              <div className="flex items-start justify-between gap-2 pb-3 border-b border-black/10">
                <div className="min-w-0">
                  <span className="text-[10px] font-bold uppercase tracking-[0.14em] text-black/45">
                    Bedah Tiket #{selectedIssue.ticketId}
                  </span>
                  <h3 className="text-sm font-bold text-black mt-0.5 truncate">
                    {selectedIssue.ticket.productName || 'Unit'}
                  </h3>
                  <p className="text-xs text-black/55 mt-0.5">
                    {selectedIssue.ticket.userName || 'Pelanggan'} · {selectedIssue.ticket.status}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedIssue(null)}
                  className="p-1 text-black/45 hover:text-black cursor-pointer"
                  title="Tutup panel tiket"
                >
                  <X size={16} />
                </button>
              </div>

              <div className="space-y-2">
                <div className="flex flex-wrap gap-1.5">
                  {QUICK_TICKET_QUESTIONS.map(q => (
                    <button
                      key={q}
                      type="button"
                      onClick={() => {
                        setCustomQuestion(q);
                        runTicketInvestigation(selectedIssue, q);
                      }}
                      className="text-[11px] font-medium px-2.5 py-1 bg-white border border-black/15 hover:border-black text-black/75 transition cursor-pointer text-left"
                    >
                      {q}
                    </button>
                  ))}
                </div>
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    runTicketInvestigation(selectedIssue);
                  }}
                  className="flex gap-1.5"
                >
                  <input
                    type="text"
                    value={customQuestion}
                    onChange={(e) => setCustomQuestion(e.target.value)}
                    placeholder="Tanya AI Manager soal tiket ini..."
                    className="flex-1 min-w-0 px-3 py-2 text-xs bg-white border border-black/15 outline-none focus:border-black"
                  />
                  <button
                    type="submit"
                    disabled={investigating}
                    className="px-3 py-2 bg-black text-white text-xs font-bold hover:bg-black/85 disabled:opacity-50 inline-flex items-center gap-1 cursor-pointer shrink-0"
                  >
                    {investigating ? <Loader2 size={13} className="animate-spin" /> : <ArrowRight size={13} />}
                    <span>Tanya</span>
                  </button>
                </form>
              </div>

              {investigating ? (
                <div className="bg-white border border-black/10 p-6 text-center space-y-2">
                  <Loader2 size={18} className="animate-spin mx-auto text-black" />
                  <p className="text-xs font-semibold text-black/70">Membaca log, chat, & SLA tiket...</p>
                </div>
              ) : activeInvestigation ? (
                <div className="space-y-3">
                  <div className="bg-white border border-black/10 p-4 space-y-2.5">
                    <div className="flex items-center justify-between">
                      <span className="text-[10px] font-bold uppercase tracking-[0.14em] text-black/45">Diagnosa AI Manager</span>
                      <span className="text-[10px] font-semibold px-2 py-0.5 bg-black/5 text-black/60">
                        {activeInvestigation.source === 'ai' ? 'AI' : 'Rules'}
                      </span>
                    </div>
                    <p className="text-[13px] font-medium text-black leading-relaxed">
                      {activeInvestigation.data.directAnswer}
                    </p>
                    <p className="text-xs text-black/65 border-t border-black/10 pt-2">
                      <strong>Penahan utama:</strong> {activeInvestigation.data.suspectedBottleneck}
                    </p>
                  </div>

                  <div className="bg-white border border-black/10 p-4 space-y-2">
                    <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-black/45">Tindak Lanjut &amp; Pertanyaan ke PIC</p>
                    <ul className="space-y-1.5">
                      {activeInvestigation.data.hardQuestions.map((hq, idx) => (
                        <li key={idx} className="flex items-start gap-2 text-xs text-black/85">
                          <AlertCircle size={12} className="text-amber-600 shrink-0 mt-0.5" />
                          <span>{hq}</span>
                        </li>
                      ))}
                    </ul>
                    <p className="text-xs font-semibold text-black pt-2 border-t border-black/10">
                      Saran: {activeInvestigation.data.recommendedAction}
                    </p>
                  </div>

                  {!readOnly && (
                    <div className="bg-white border border-black/15 p-4 space-y-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] font-bold text-black">Push ke Kanban PIC</span>
                        <div className="inline-flex border border-black/15">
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
                        className="w-full px-2.5 py-1.5 text-xs border border-black/15 bg-[#FAFAFA] outline-none focus:border-black focus:bg-white resize-none"
                      />
                      <button
                        type="button"
                        disabled={pushing || !pushDraft.trim()}
                        onClick={handlePushToPic}
                        className="w-full py-2 bg-black text-white text-xs font-bold hover:bg-black/85 disabled:opacity-50 inline-flex items-center justify-center gap-1.5 cursor-pointer"
                      >
                        {pushing ? <Loader2 size={13} className="animate-spin" /> : <Send size={13} />}
                        <span>Kirim Push ke {pushTarget === 'TECH' ? 'Teknisi' : 'After Sales'}</span>
                      </button>
                    </div>
                  )}
                </div>
              ) : null}
            </div>
          ) : (
            <div className="p-4 md:p-5 space-y-4">
              <div className="pb-3 border-b border-black/10">
                <span className="text-[10px] font-bold uppercase tracking-[0.14em] text-black/45">
                  Asisten Eksekutif AI · Realistis Kapasitas
                </span>
                <h3 className="text-sm font-bold text-black mt-0.5">
                  Tanya Prioritas Kerja {division === 'TECH' ? 'Teknisi' : 'After Sales'}
                </h3>
                <p className="text-xs text-black/55 mt-1 leading-relaxed">
                  Hanya membedah konsen nyata (memperhitungkan beban bengkel 3 teknisi Bose + 2 Breville). Pilih konsen di kiri atau tanyakan fokus cepat di sini.
                </p>
              </div>

              <div className="space-y-2">
                <div className="flex flex-wrap gap-1.5">
                  {QUICK_EXECUTIVE_QUESTIONS[division].map(q => (
                    <button
                      key={q}
                      type="button"
                      onClick={() => {
                        setBoardQuestion(q);
                        runExecutiveAi(q);
                      }}
                      className="text-[11px] font-medium px-2.5 py-1 bg-white border border-black/15 hover:border-black text-black/75 transition cursor-pointer text-left"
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
                    className="flex-1 min-w-0 px-3 py-2 text-xs bg-white border border-black/15 outline-none focus:border-black"
                  />
                  <button
                    type="submit"
                    disabled={auditingBoard}
                    className="px-3 py-2 bg-black text-white text-xs font-bold hover:bg-black/85 disabled:opacity-50 inline-flex items-center gap-1 cursor-pointer shrink-0"
                  >
                    {auditingBoard ? <Loader2 size={13} className="animate-spin" /> : <Sparkles size={13} />}
                    <span>Tanya</span>
                  </button>
                </form>
              </div>

              {auditingBoard ? (
                <div className="bg-white border border-black/10 p-6 text-center space-y-2">
                  <Loader2 size={18} className="animate-spin mx-auto text-black" />
                  <p className="text-xs font-semibold text-black/70">Menyaring prioritas utama...</p>
                </div>
              ) : currentBoardAudit ? (
                <div className="space-y-3">
                  <div className="bg-white border border-black/10 p-4 space-y-2">
                    <p className="text-[13px] font-bold text-black leading-snug">{currentBoardAudit.data.headline}</p>
                    <ul className="space-y-1 pt-1">
                      {currentBoardAudit.data.topBottlenecks.map((b, i) => (
                        <li key={i} className="text-xs text-black/75">• {b}</li>
                      ))}
                    </ul>
                  </div>
                  {currentBoardAudit.data.questionsForTeam.length > 0 && (
                    <div className="bg-white border border-black/10 p-4 space-y-2">
                      <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-black/45">Klik untuk Bedah</p>
                      {currentBoardAudit.data.questionsForTeam.map((qItem, idx) => (
                        <button
                          key={`${qItem.ticketId}-${idx}`}
                          type="button"
                          onClick={() => {
                            const found = activeList.find(i => i.ticketId === qItem.ticketId);
                            if (found) runTicketInvestigation(found, qItem.question);
                          }}
                          className="w-full text-left p-2.5 border border-black/10 hover:border-black bg-[#FAFAFA] transition cursor-pointer"
                        >
                          <div className="flex items-center justify-between text-[11px] font-bold text-black">
                            <span className="font-mono">#{qItem.ticketId}</span>
                            <span className="text-black/55">{qItem.target}</span>
                          </div>
                          <p className="text-xs text-black/80 mt-1">{qItem.question}</p>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              ) : null}
            </div>
          )}
        </div>
      </div>

      {/* Modal & Drawer */}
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
