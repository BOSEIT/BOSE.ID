"use client";

import { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle, ArrowRight, Bot, CheckCircle2, Clock, ExternalLink,
  Headset, Loader2, Search, Send, ShieldAlert, Sparkles, Wrench, X
} from 'lucide-react';
import toast from 'react-hot-toast';
import { collection, onSnapshot } from 'firebase/firestore';
import { auth, db } from '@/lib/firebase';
import {
  auditTicketsForAreaManager,
  MANAGER_CATEGORIES,
  type AreaManagerIssue,
  type ManagerDivision,
} from '@/lib/areaManagerAudit';
import type {
  BoardAuditAiResult,
  TicketInvestigationResult,
} from '@/app/api/service/area-manager/route';
import ProcessTicketModal from './ProcessTicketModal';
import TicketDrawer from './TicketDrawer';
import type { TicketWorkspaceTab } from './TicketWorkspace';
import { canOpenChatRoom, isFrontlinerAgent } from '@/lib/serviceRoles';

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

const SEVERITY_BADGE: Record<AreaManagerIssue['severity'], { label: string; dot: string; text: string }> = {
  critical: { label: 'Kritis', dot: 'bg-rose-600', text: 'text-rose-700' },
  attention: { label: 'Perlu Ditanya', dot: 'bg-amber-500', text: 'text-amber-700' },
  watch: { label: 'Terpantau', dot: 'bg-black/35', text: 'text-black/55' },
};

const QUICK_TICKET_QUESTIONS = [
  'Kenapa tiket ini belum diproses?',
  'Kendala utamanya di mana dan siapa yang nahan?',
  'Apakah wajar atau sudah telat? Susun teguran ke PIC.',
];

const QUICK_BOARD_QUESTIONS: Record<ManagerDivision, string[]> = {
  TECH: [
    'Kenapa antrean In Queue & diagnosa menumpuk?',
    'Teknisi atau tahap mana yang paling banyak tertahan?',
  ],
  AFTER_SALES: [
    'Tiket mana yang paling rawan customer komplain hari ini?',
    'Kenapa pengajuan harga dan unit selesai mengendap?',
  ],
};

export default function AreaManagerView({
  agent,
  tickets,
  stores: storesProp,
  activeBrandFilter,
  setActiveTab,
  setSelectedChatTicketId,
  defaultDivision = 'AFTER_SALES',
}: AreaManagerViewProps) {
  const [fetchedStores, setFetchedStores] = useState<Array<{ id: string; name?: string }>>([]);
  useEffect(() => {
    if (storesProp && storesProp.length > 0) return;
    const unsub = onSnapshot(
      collection(db, 'stores'),
      snap => setFetchedStores(snap.docs.map(d => ({ id: d.id, name: String(d.data()?.name || d.id) }))),
      () => {}
    );
    return () => unsub();
  }, [storesProp]);
  const stores = storesProp && storesProp.length > 0 ? storesProp : fetchedStores;

  const [division, setDivision] = useState<ManagerDivision>(defaultDivision);
  const [categoryFilter, setCategoryFilter] = useState<string>('ALL');
  const [showWatchItems, setShowWatchItems] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');

  // Panel investigasi tiket terpilih (on-demand AI, 0 token saat hanya browse list)
  const [selectedIssue, setSelectedIssue] = useState<AreaManagerIssue | null>(null);
  const [customQuestion, setCustomQuestion] = useState('');
  const [investigating, setInvestigating] = useState(false);
  const [investigationCache, setInvestigationCache] = useState<
    Record<string, { source: 'ai' | 'rules'; data: TicketInvestigationResult; asked: string }>
  >({});
  const [pushDraft, setPushDraft] = useState('');
  const [pushTarget, setPushTarget] = useState<'TECH' | 'ADMIN'>(
    defaultDivision === 'AFTER_SALES' ? 'ADMIN' : 'TECH'
  );
  const [pushing, setPushing] = useState(false);
  const [autoScanning, setAutoScanning] = useState(false);
  const [lastScanReport, setLastScanReport] = useState<{ scanned: number; skippedUnchanged: number; escalatedCount: number; pushedCount: number } | null>(null);
  const [resolvingId, setResolvingId] = useState<string | null>(null);

  // Opsional AI Audit Lintas Antrean per divisi (di-cache agar tidak boros token)
  const [boardQuestion, setBoardQuestion] = useState('');
  const [auditingBoard, setAuditingBoard] = useState(false);
  const [boardAuditCache, setBoardAuditCache] = useState<
    Partial<Record<ManagerDivision, { source: 'ai' | 'rules'; data: BoardAuditAiResult }>>
  >({});

  // Modal & drawer agar bisa langsung buka & proses tiket dari Area Manager
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const [processModalTicket, setProcessModalTicket] = useState<any | null>(null);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const [panelTicket, setPanelTicket] = useState<{ ticket: any; tab: TicketWorkspaceTab } | null>(null);
  const readOnly = isFrontlinerAgent(agent);

  const scopedTickets = useMemo(() => {
    if (activeBrandFilter === 'All') return tickets;
    return tickets.filter(t => t.brand === activeBrandFilter);
  }, [tickets, activeBrandFilter]);

  const auditResult = useMemo(
    () => auditTicketsForAreaManager(scopedTickets, stores),
    [scopedTickets, stores]
  );

  const activeDivisionIssues = division === 'TECH' ? auditResult.techIssues : auditResult.afterSalesIssues;
  const activeSummary = division === 'TECH' ? auditResult.techSummary : auditResult.afterSalesSummary;
  const divisionCategories = useMemo(
    () => MANAGER_CATEGORIES.filter(c => c.division === division),
    [division]
  );

  const filteredIssues = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return activeDivisionIssues.filter(item => {
      if (!showWatchItems && item.severity === 'watch') return false;
      if (categoryFilter !== 'ALL' && item.category !== categoryFilter) return false;
      if (!q) return true;
      return (
        item.ticketId.toLowerCase().includes(q) ||
        String(item.ticket.productName || '').toLowerCase().includes(q) ||
        String(item.ticket.userName || '').toLowerCase().includes(q) ||
        item.picName.toLowerCase().includes(q) ||
        item.question.toLowerCase().includes(q)
      );
    });
  }, [activeDivisionIssues, showWatchItems, categoryFilter, searchQuery]);

  const topBottleneckCategory = useMemo(() => {
    let topId = '';
    let topCount = 0;
    for (const [catId, count] of Object.entries(activeSummary.byCategory)) {
      if (count > topCount) {
        topId = catId;
        topCount = count;
      }
    }
    const meta = MANAGER_CATEGORIES.find(c => c.id === topId);
    return meta ? `${meta.shortLabel} (${topCount})` : '—';
  }, [activeSummary]);

  const switchDivision = (next: ManagerDivision) => {
    setDivision(next);
    setCategoryFilter('ALL');
    setSelectedIssue(null);
    setPushTarget(next === 'TECH' ? 'TECH' : 'ADMIN');
  };

  const getToken = async () => {
    const token = await auth.currentUser?.getIdToken();
    if (!token) throw new Error('Sesi login tidak ditemukan.');
    return token;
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

  const runBoardAuditAi = async (questionOverride?: string) => {
    const flagged = activeDivisionIssues.filter(i => i.severity !== 'watch');
    const sourceList = (flagged.length > 0 ? flagged : activeDivisionIssues).slice(0, 12);
    if (sourceList.length === 0) {
      toast('Tidak ada tiket tertahan di divisi ini.', { icon: '✓' });
      return;
    }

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
          topItems: sourceList.map(i => ({
            ticketId: i.ticketId,
            unit: i.ticket.productName || '-',
            status: i.ticket.status || '-',
            categoryLabel: i.categoryLabel,
            stageBusinessDays: i.stageBusinessDays,
            idleDays: i.idleDays,
            picName: i.picName,
            question: i.question,
          })),
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error || 'Gagal menjalankan audit AI.');
      setBoardAuditCache(prev => ({
        ...prev,
        [division]: { source: json.source === 'ai' ? 'ai' : 'rules', data: json.audit as BoardAuditAiResult },
      }));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Gagal menjalankan audit AI.');
    } finally {
      setAuditingBoard(false);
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
      toast.success(
        `Teguran dikirim ke ${pushTarget === 'TECH' ? 'Teknisi' : 'After Sales'} untuk #${selectedIssue.ticketId}.`
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Gagal mengirim teguran.');
    } finally {
      setPushing(false);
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
      if (!res.ok) throw new Error(json?.error || 'Gagal menjalankan scan chat AI.');
      setLastScanReport({
        scanned: Number(json.scanned || 0),
        skippedUnchanged: Number(json.skippedUnchanged || 0),
        escalatedCount: Number(json.escalatedCount || 0),
        pushedCount: Number(json.pushedCount || 0),
      });
      if (Number(json.scanned || 0) === 0) {
        toast('Semua chat terbaru sudah ter-audit (0 token terpakai).', { icon: '✓' });
      } else {
        toast.success(
          `AI memeriksa ${json.scanned} tiket: ${json.escalatedCount} perlu eskalasi, ${json.pushedCount} di-push ke PIC.`
        );
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Gagal memindai chat.');
    } finally {
      setAutoScanning(false);
    }
  };

  const handleResolveEscalation = async (ticketId: string) => {
    if (readOnly || resolvingId) return;
    setResolvingId(ticketId);
    try {
      const token = await getToken();
      const res = await fetch('/api/service/area-manager', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ action: 'resolve_escalation', ticketId }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error || 'Gagal menyelesaikan eskalasi.');
      toast.success(`Eskalasi #${ticketId} ditandai selesai.`);
      if (selectedIssue?.ticketId === ticketId) setSelectedIssue(null);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Gagal menyelesaikan eskalasi.');
    } finally {
      setResolvingId(null);
    }
  };

  const activeInvestigation = useMemo(() => {
    if (!selectedIssue) return null;
    const key = `${selectedIssue.division}:${selectedIssue.ticketId}:${customQuestion.trim() || 'DEFAULT'}`;
    if (investigationCache[key]) return investigationCache[key];
    // fallback cari yang DEFAULT jika custom belum dikirim
    return investigationCache[`${selectedIssue.division}:${selectedIssue.ticketId}:DEFAULT`] || null;
  }, [selectedIssue, customQuestion, investigationCache]);

  const currentBoardAudit = boardAuditCache[division];

  return (
    <div className="flex-1 min-h-0 flex flex-col bg-[#FAFAFA] overflow-hidden">
      {/* Header Control Bar — Bose Professional */}
      <div className="shrink-0 bg-white border-b border-black/10 px-4 md:px-6 py-3.5 flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <span className="inline-flex items-center justify-center w-6 h-6 rounded-md bg-black text-white">
              <Bot size={14} />
            </span>
            <h2 className="text-base md:text-lg font-bold tracking-tight text-black">
              Area Manager · Kontrol Bottleneck
            </h2>
            {activeBrandFilter !== 'All' && (
              <span className="text-[11px] font-semibold uppercase tracking-wider px-2 py-0.5 border border-black/15 text-black/70">
                {activeBrandFilter}
              </span>
            )}
          </div>
          <p className="text-xs text-black/50 mt-0.5">
            {division === 'TECH'
              ? 'Mengawasi & mempertanyakan antrean bengkel, diagnosa, perbaikan, dan sparepart (eksekusi tetap oleh Teknisi).'
              : 'Mengawasi & mempertanyakan chat tertunda, pengajuan harga, ACC customer, dan pengiriman (eksekusi tetap oleh After Sales).'}
          </p>
        </div>

        {/* Switcher Manager Teknisi vs Manager After Sales + Autopilot Scan */}
        <div className="flex flex-wrap items-center gap-2">
          {!readOnly && (
            <button
              type="button"
              disabled={autoScanning}
              onClick={handleAutoScanChats}
              title="AI membaca percakapan terakhir (Customer, Bot, & Staf) yang berubah & otomatis eskalasi + push ke PIC"
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-bold border border-black bg-white text-black hover:bg-black hover:text-white transition cursor-pointer disabled:opacity-50"
            >
              {autoScanning ? <Loader2 size={13} className="animate-spin" /> : <Sparkles size={13} />}
              <span>{autoScanning ? 'Memindai Chat...' : 'Auto-Scan Chat & Eskalasi (AI)'}</span>
            </button>
          )}

          <div className="inline-flex items-center bg-[#FAFAFA] border border-black/10 p-1">
            <button
              type="button"
              onClick={() => switchDivision('AFTER_SALES')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold transition cursor-pointer ${
                division === 'AFTER_SALES' ? 'bg-black text-white' : 'text-black/60 hover:text-black'
              }`}
            >
              <Headset size={13} />
              <span>Manager After Sales</span>
              {auditResult.afterSalesSummary.criticalCount + auditResult.afterSalesSummary.attentionCount > 0 && (
                <span
                  className={`px-1.5 py-0.2 text-[10px] tabular-nums ${
                    division === 'AFTER_SALES' ? 'bg-white/20 text-white' : 'bg-black/10 text-black'
                  }`}
                >
                  {auditResult.afterSalesSummary.criticalCount + auditResult.afterSalesSummary.attentionCount}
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
              <span>Manager Teknisi</span>
              {auditResult.techSummary.criticalCount + auditResult.techSummary.attentionCount > 0 && (
                <span
                  className={`px-1.5 py-0.2 text-[10px] tabular-nums ${
                    division === 'TECH' ? 'bg-white/20 text-white' : 'bg-black/10 text-black'
                  }`}
                >
                  {auditResult.techSummary.criticalCount + auditResult.techSummary.attentionCount}
                </span>
              )}
            </button>
          </div>
        </div>
      </div>

      {lastScanReport && (
        <div className="shrink-0 bg-white border-b border-black/10 px-4 md:px-6 py-2 flex items-center justify-between gap-2 text-xs text-black/75">
          <span>
            AI Autopilot: <strong>{lastScanReport.scanned}</strong> tiket diaudit ·{' '}
            <strong>{lastScanReport.skippedUnchanged}</strong> dilewati (chat belum berubah, 0 token) ·{' '}
            <strong>{lastScanReport.escalatedCount}</strong> eskalasi ditemukan ·{' '}
            <strong>{lastScanReport.pushedCount}</strong> otomatis di-push ke PIC.
          </span>
          <button type="button" onClick={() => setLastScanReport(null)} className="text-black/45 hover:text-black cursor-pointer">
            <X size={14} />
          </button>
        </div>
      )}

      {/* KPI Strip (0 token realtime) */}
      <div className="shrink-0 grid grid-cols-2 md:grid-cols-4 border-b border-black/10 bg-black/10 gap-px">
        <div className="bg-white px-4 py-3">
          <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-black/45">Kritis / Lewat SLA</p>
          <p className={`text-xl font-bold tabular-nums mt-0.5 ${activeSummary.criticalCount > 0 ? 'text-rose-600' : 'text-black'}`}>
            {activeSummary.criticalCount}
          </p>
        </div>
        <div className="bg-white px-4 py-3">
          <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-black/45">Perlu Ditanya PIC</p>
          <p className={`text-xl font-bold tabular-nums mt-0.5 ${activeSummary.attentionCount > 0 ? 'text-amber-600' : 'text-black'}`}>
            {activeSummary.attentionCount}
          </p>
        </div>
        <div className="bg-white px-4 py-3">
          <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-black/45">Total Dipantau</p>
          <p className="text-xl font-bold tabular-nums mt-0.5 text-black">{activeSummary.totalIssues}</p>
        </div>
        <div className="bg-white px-4 py-3">
          <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-black/45">Titik Macet Terbanyak</p>
          <p className="text-sm font-bold text-black mt-1 truncate">{topBottleneckCategory}</p>
        </div>
      </div>

      {/* Filter & Search Bar */}
      <div className="shrink-0 bg-white border-b border-black/10 px-4 md:px-6 py-2.5 flex flex-wrap items-center gap-2 justify-between">
        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar max-w-full">
          <button
            type="button"
            onClick={() => setCategoryFilter('ALL')}
            className={`shrink-0 px-2.5 py-1 text-xs font-semibold border transition cursor-pointer ${
              categoryFilter === 'ALL'
                ? 'bg-black text-white border-black'
                : 'bg-white text-black/70 border-black/15 hover:border-black'
            }`}
          >
            Semua
          </button>
          {divisionCategories.map(cat => {
            const count = activeSummary.byCategory[cat.id] || 0;
            return (
              <button
                key={cat.id}
                type="button"
                onClick={() => setCategoryFilter(cat.id)}
                className={`shrink-0 px-2.5 py-1 text-xs font-semibold border transition inline-flex items-center gap-1.5 cursor-pointer ${
                  categoryFilter === cat.id
                    ? 'bg-black text-white border-black'
                    : 'bg-white text-black/70 border-black/15 hover:border-black'
                }`}
              >
                <span>{cat.shortLabel}</span>
                {count > 0 && <span className="text-[10px] opacity-75 tabular-nums">{count}</span>}
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-2 ml-auto">
          <button
            type="button"
            onClick={() => setShowWatchItems(v => !v)}
            className={`px-2.5 py-1.5 text-[11px] font-semibold border transition cursor-pointer ${
              showWatchItems ? 'bg-black text-white border-black' : 'bg-white text-black/60 border-black/15 hover:text-black'
            }`}
          >
            {showWatchItems ? 'Tampilkan Semua Aktif' : 'Hanya Bermasalah'}
          </button>
          <div className="relative">
            <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-black/35" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Cari ID / unit / PIC..."
              className="pl-8 pr-3 py-1.5 text-xs border border-black/15 bg-white text-black outline-none focus:border-black w-44 md:w-56"
            />
          </div>
        </div>
      </div>

      {/* Main Split Workspace */}
      <div className="flex-1 min-h-0 flex flex-col lg:flex-row overflow-hidden">
        {/* Left List: Flagged Tickets + Questions */}
        <div className="flex-1 min-h-0 overflow-y-auto divide-y divide-black/10 bg-white lg:border-r border-black/10">
          {filteredIssues.length === 0 ? (
            <div className="p-12 text-center">
              <CheckCircle2 size={28} className="mx-auto text-emerald-600 mb-2" />
              <p className="text-sm font-bold text-black">
                Tidak ada tiket tertahan di filter {division === 'TECH' ? 'Teknisi' : 'After Sales'} ini
              </p>
              <p className="text-xs text-black/50 mt-1">
                Semua proses berjalan normal dalam batas SLA hari kerja, atau coba aktifkan &quot;Tampilkan Semua Aktif&quot;.
              </p>
            </div>
          ) : (
            filteredIssues.map(issue => {
              const sev = SEVERITY_BADGE[issue.severity];
              const isSelected = selectedIssue?.key === issue.key;
              return (
                <div
                  key={issue.key}
                  onClick={() => runTicketInvestigation(issue)}
                  className={`px-4 md:px-6 py-4 transition cursor-pointer ${
                    isSelected ? 'bg-[#F5F5F7]' : 'hover:bg-[#FAFAFA]'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className={`inline-flex items-center gap-1.5 text-[11px] font-bold ${sev.text}`}>
                        <span className={`w-1.5 h-1.5 rounded-full ${sev.dot}`} />
                        {sev.label}
                      </span>
                      <span className="text-black/20">·</span>
                      <span className="text-[11px] font-bold uppercase tracking-wider text-black/65">
                        {issue.categoryLabel}
                      </span>
                      <span className="text-[11px] font-mono text-black/45">#{issue.ticketId}</span>
                    </div>

                    <div className="flex items-center gap-2 text-[11px] text-black/55 tabular-nums">
                      <Clock size={12} />
                      <span>
                        {issue.stageBusinessDays} hr kerja
                        {issue.maxExpectedBusinessDays ? ` / batas ${issue.maxExpectedBusinessDays} hr` : ''}
                      </span>
                      <span className="text-black/25">·</span>
                      <span>PIC: <strong className="text-black/80">{issue.picName}</strong></span>
                    </div>
                  </div>

                  <div className="mt-1.5 flex flex-wrap items-baseline gap-x-3 gap-y-1">
                    <span className="text-sm font-bold text-black">
                      {issue.ticket.productName || 'Unit Service'}
                    </span>
                    <span className="text-xs text-black/55">
                      {issue.ticket.userName || 'Pelanggan'} · {issue.storeLabel} · Status: <strong>{issue.ticket.status}</strong>
                    </span>
                  </div>

                  <p className="mt-2 text-[13px] text-black/85 leading-relaxed bg-[#FAFAFA] border-l-2 border-black px-3 py-2">
                    {issue.question}
                  </p>

                  <div className="mt-2.5 flex items-center justify-between gap-2">
                    <span className="text-[11px] text-black/50 truncate">
                      Saran: {issue.nextStep}
                    </span>
                    <div className="flex items-center gap-2 shrink-0">
                      {!readOnly && issue.ticket.aiManagerEscalated && (
                        <button
                          type="button"
                          disabled={resolvingId === issue.ticketId}
                          onClick={(e) => {
                            e.stopPropagation();
                            handleResolveEscalation(issue.ticketId);
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold border border-emerald-300 bg-emerald-50 text-emerald-800 hover:bg-emerald-100 transition cursor-pointer disabled:opacity-50"
                        >
                          <CheckCircle2 size={11} />
                          <span>Eskalasi Selesai</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setProcessModalTicket(issue.ticket);
                        }}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold border border-black/15 bg-white text-black hover:border-black transition cursor-pointer"
                      >
                        <ExternalLink size={11} />
                        <span>Buka Tiket</span>
                      </button>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          runTicketInvestigation(issue);
                        }}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-bold bg-black text-white hover:bg-black/85 transition cursor-pointer"
                      >
                        <Sparkles size={11} />
                        <span>Tanya AI Manager</span>
                      </button>
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Right Console: On-Demand AI Interrogation & PIC Push */}
        <div className="w-full lg:w-[440px] xl:w-[480px] shrink-0 bg-[#FAFAFA] border-t lg:border-t-0 border-black/10 flex flex-col min-h-[320px] lg:min-h-0 overflow-y-auto">
          {selectedIssue ? (
            <div className="p-4 md:p-5 space-y-4">
              <div className="flex items-start justify-between gap-2 pb-3 border-b border-black/10">
                <div>
                  <span className="text-[10px] font-bold uppercase tracking-[0.14em] text-black/45">
                    Investigasi {selectedIssue.division === 'TECH' ? 'Manager Teknisi' : 'Manager After Sales'}
                  </span>
                  <h3 className="text-sm font-bold text-black mt-0.5">
                    #{selectedIssue.ticketId} · {selectedIssue.ticket.productName || 'Unit'}
                  </h3>
                  <p className="text-xs text-black/55 mt-0.5">
                    {selectedIssue.ticket.userName || 'Pelanggan'} · Status {selectedIssue.ticket.status}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedIssue(null)}
                  className="p-1 text-black/45 hover:text-black cursor-pointer"
                  title="Kembali ke Audit Lintas Antrean"
                >
                  <X size={16} />
                </button>
              </div>

              {/* Tanya AI tentang tiket ini */}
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
                    placeholder="Tanyakan apa saja soal tiket ini..."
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
                  <p className="text-xs font-semibold text-black/70">
                    AI Manager sedang memeriksa log, chat, & SLA tiket...
                  </p>
                </div>
              ) : activeInvestigation ? (
                <div className="space-y-3">
                  <div className="bg-white border border-black/10 p-4 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[10px] font-bold uppercase tracking-[0.14em] text-black/45">
                        Kesimpulan Manager
                      </span>
                      <span className="text-[10px] font-semibold px-2 py-0.5 bg-black/5 text-black/60">
                        {activeInvestigation.source === 'ai' ? 'AI Audit' : 'Rule Audit'}
                      </span>
                    </div>
                    <p className="text-[13px] font-medium text-black leading-relaxed">
                      {activeInvestigation.data.directAnswer}
                    </p>
                    <div className="pt-2 border-t border-black/10">
                      <p className="text-[10px] font-bold uppercase tracking-[0.12em] text-black/45">Akar Penahan</p>
                      <p className="text-xs font-bold text-black mt-0.5">
                        {activeInvestigation.data.suspectedBottleneck}
                      </p>
                    </div>
                  </div>

                  <div className="bg-white border border-black/10 p-4">
                    <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-black/45 mb-2">
                      Pertanyaan Tajam untuk PIC
                    </p>
                    <ul className="space-y-2">
                      {activeInvestigation.data.hardQuestions.map((hq, idx) => (
                        <li key={idx} className="flex items-start gap-2 text-xs text-black/85 leading-relaxed">
                          <AlertCircle size={13} className="text-amber-600 shrink-0 mt-0.5" />
                          <span>{hq}</span>
                        </li>
                      ))}
                    </ul>
                    <div className="mt-3 pt-2.5 border-t border-black/10">
                      <p className="text-[10px] font-bold uppercase tracking-[0.12em] text-black/45">Langkah Berikutnya</p>
                      <p className="text-xs text-black/80 mt-0.5">{activeInvestigation.data.recommendedAction}</p>
                    </div>
                  </div>

                  {/* Push / Tegur PIC langsung ke Kanban + Log */}
                  {!readOnly && (
                    <div className="bg-white border border-black/15 p-4 space-y-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] font-bold text-black">
                          Push & Pertanyakan ke Kanban PIC
                        </span>
                        <div className="inline-flex border border-black/15">
                          <button
                            type="button"
                            onClick={() => setPushTarget('TECH')}
                            className={`px-2 py-0.5 text-[10px] font-bold cursor-pointer ${
                              pushTarget === 'TECH' ? 'bg-black text-white' : 'bg-white text-black/60'
                            }`}
                          >
                            Teknisi
                          </button>
                          <button
                            type="button"
                            onClick={() => setPushTarget('ADMIN')}
                            className={`px-2 py-0.5 text-[10px] font-bold cursor-pointer ${
                              pushTarget === 'ADMIN' ? 'bg-black text-white' : 'bg-white text-black/60'
                            }`}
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
                        <span>Kirim Teguran & Munculkan Notif ke {pushTarget === 'TECH' ? 'Teknisi' : 'After Sales'}</span>
                      </button>
                    </div>
                  )}
                </div>
              ) : null}
            </div>
          ) : (
            /* Mode Default: Audit Lintas Antrean On-Demand (0 Token sampai diklik) */
            <div className="p-4 md:p-5 space-y-4">
              <div className="pb-3 border-b border-black/10">
                <span className="text-[10px] font-bold uppercase tracking-[0.14em] text-black/45">
                  AI Manager · On-Demand (Hemat Token)
                </span>
                <h3 className="text-sm font-bold text-black mt-0.5">
                  Pertanyakan Antrean {division === 'TECH' ? 'Teknisi' : 'After Sales'}
                </h3>
                <p className="text-xs text-black/55 mt-1 leading-relaxed">
                  Klik salah satu tiket di kiri untuk membedah log & chat secara spesifik, atau tanyakan analisa lintas antrean di bawah ini.
                </p>
              </div>

              <div className="space-y-2">
                <div className="flex flex-wrap gap-1.5">
                  {QUICK_BOARD_QUESTIONS[division].map(q => (
                    <button
                      key={q}
                      type="button"
                      onClick={() => {
                        setBoardQuestion(q);
                        runBoardAuditAi(q);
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
                    runBoardAuditAi();
                  }}
                  className="flex gap-1.5"
                >
                  <input
                    type="text"
                    value={boardQuestion}
                    onChange={(e) => setBoardQuestion(e.target.value)}
                    placeholder={`Tanya AI Manager ${division === 'TECH' ? 'Teknisi' : 'After Sales'}...`}
                    className="flex-1 min-w-0 px-3 py-2 text-xs bg-white border border-black/15 outline-none focus:border-black"
                  />
                  <button
                    type="submit"
                    disabled={auditingBoard}
                    className="px-3 py-2 bg-black text-white text-xs font-bold hover:bg-black/85 disabled:opacity-50 inline-flex items-center gap-1 cursor-pointer shrink-0"
                  >
                    {auditingBoard ? <Loader2 size={13} className="animate-spin" /> : <Sparkles size={13} />}
                    <span>Audit AI</span>
                  </button>
                </form>
              </div>

              {auditingBoard ? (
                <div className="bg-white border border-black/10 p-6 text-center space-y-2">
                  <Loader2 size={18} className="animate-spin mx-auto text-black" />
                  <p className="text-xs font-semibold text-black/70">
                    Menyusun pertanyaan audit dari antrean teratas...
                  </p>
                </div>
              ) : currentBoardAudit ? (
                <div className="space-y-3">
                  <div className="bg-white border border-black/10 p-4 space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-[10px] font-bold uppercase tracking-[0.14em] text-black/45">
                        Diagnosa Antrean
                      </span>
                      <span className="text-[10px] font-semibold px-2 py-0.5 bg-black/5 text-black/60">
                        {currentBoardAudit.source === 'ai' ? 'AI Audit' : 'Rule Audit'}
                      </span>
                    </div>
                    <p className="text-[13px] font-bold text-black leading-snug">
                      {currentBoardAudit.data.headline}
                    </p>
                    <ul className="space-y-1 pt-1">
                      {currentBoardAudit.data.topBottlenecks.map((b, i) => (
                        <li key={i} className="text-xs text-black/75 flex items-start gap-1.5">
                          <ShieldAlert size={12} className="text-rose-600 shrink-0 mt-0.5" />
                          <span>{b}</span>
                        </li>
                      ))}
                    </ul>
                  </div>

                  {currentBoardAudit.data.questionsForTeam.length > 0 && (
                    <div className="bg-white border border-black/10 p-4 space-y-2.5">
                      <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-black/45">
                        Wajib Ditanyakan ke Tim (Klik untuk bedah)
                      </p>
                      <div className="space-y-2">
                        {currentBoardAudit.data.questionsForTeam.map((qItem, idx) => (
                          <button
                            key={`${qItem.ticketId}-${idx}`}
                            type="button"
                            onClick={() => {
                              const found = activeDivisionIssues.find(i => i.ticketId === qItem.ticketId);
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
                    </div>
                  )}

                  {currentBoardAudit.data.immediatePlan.length > 0 && (
                    <div className="bg-white border border-black/10 p-4">
                      <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-black/45 mb-1.5">
                        Tindakan Prioritas
                      </p>
                      <ul className="space-y-1">
                        {currentBoardAudit.data.immediatePlan.map((step, i) => (
                          <li key={i} className="text-xs text-black/80">• {step}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              ) : null}
            </div>
          )}
        </div>
      </div>

      {/* Modal Proses & Drawer Tiket Langsung dari Area Manager */}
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
