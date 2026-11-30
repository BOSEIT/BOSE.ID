import { analyzeTicketSlaForAi } from '@/lib/serviceSlaAnalysis';
import { getStageIdleDays, getTicketAgeDays } from '@/lib/slaCheck';
import { isPartApprovalPending } from '@/lib/partApproval';
import {
  getHumanReplyBadge,
  hasAnyChatNotification,
  isBotRepliedUnread,
  isTicketWaitingHumanReply,
} from '@/lib/ticketReplyPriority';
import { SLA_RESPONSE_MINUTES, formatMinutes, workMinutesBetween } from '@/lib/staffResponseKpi';
import { isNoRepairOutcome } from '@/lib/ticketHandoff';

export type ManagerDivision = 'TECH' | 'AFTER_SALES';
export type IssueSeverity = 'critical' | 'attention';
export type WorkshopLoadMode = 'normal' | 'busy' | 'peak';

export interface LoadModeSpec {
  id: WorkshopLoadMode;
  label: string;
  shortLabel: string;
  inQueueMaxDays: number;
  onCheckMaxDays: number;
  repairMaxDays: number;
  desc: string;
}

export const WORKSHOP_LOAD_MODES: Record<WorkshopLoadMode, LoadModeSpec> = {
  normal: {
    id: 'normal',
    label: 'Normal (7 hari kerja)',
    shortLabel: 'Normal · 7 hari',
    inQueueMaxDays: 7,
    onCheckMaxDays: 5,
    repairMaxDays: 3,
    desc: 'Cocok saat antrean sepi/standar',
  },
  busy: {
    id: 'busy',
    label: 'Padat ~400/bln (10 hari kerja)',
    shortLabel: 'Padat · 10 hari',
    inQueueMaxDays: 10,
    onCheckMaxDays: 7,
    repairMaxDays: 4,
    desc: 'Realistis untuk 3 teknisi Bose + 2 Breville',
  },
  peak: {
    id: 'peak',
    label: 'Peak Overload (14 hari kerja)',
    shortLabel: 'Peak · 14 hari',
    inQueueMaxDays: 14,
    onCheckMaxDays: 9,
    repairMaxDays: 6,
    desc: 'Fokus hanya ke anomali terparah & prioritas',
  },
};

export type ManagerCategoryId =
  | 'TECH_QUEUE_UNCLAIMED'
  | 'TECH_BENCH_STALLED'
  | 'TECH_PART_ANOMALY'
  | 'AS_CHAT_ACTION'
  | 'AS_WORKSHOP_READY'
  | 'AS_STALE_HANDOVER'
  | 'AS_PART_UPDATE';

export interface ManagerCategoryMeta {
  id: ManagerCategoryId;
  division: ManagerDivision;
  label: string;
  shortLabel: string;
}

export const MANAGER_CATEGORIES: ManagerCategoryMeta[] = [
  { id: 'TECH_QUEUE_UNCLAIMED', division: 'TECH', label: 'Antrean Lama Belum Diambil', shortLabel: 'Antrean Lama' },
  { id: 'TECH_BENCH_STALLED', division: 'TECH', label: 'Sedang Dipegang Tapi Mandek', shortLabel: 'Mandek di Meja' },
  { id: 'TECH_PART_ANOMALY', division: 'TECH', label: 'Part Ready Diam / Inden >10 hari', shortLabel: 'Anomali Part' },
  { id: 'AS_CHAT_ACTION', division: 'AFTER_SALES', label: 'Chat, Minta Staf & Eskalasi', shortLabel: 'Chat & Staf' },
  { id: 'AS_WORKSHOP_READY', division: 'AFTER_SALES', label: 'Selesai / Butuh Harga Mengendap', shortLabel: 'Siap / Harga' },
  { id: 'AS_STALE_HANDOVER', division: 'AFTER_SALES', label: 'ACC / Ambil / Kirim Macet Lama', shortLabel: 'ACC / Ambil Lama' },
  { id: 'AS_PART_UPDATE', division: 'AFTER_SALES', label: 'Part Telat · Kabari Customer', shortLabel: 'Part Telat' },
];

export interface AreaManagerIssue {
  key: string;
  ticketId: string;
  division: ManagerDivision;
  category: ManagerCategoryId;
  categoryLabel: string;
  severity: IssueSeverity;
  severityScore: number;
  stageBusinessDays: number;
  maxExpectedBusinessDays: number | null;
  idleDays: number;
  ageDays: number;
  picName: string;
  picEmail?: string;
  storeLabel: string;
  /** Ringkas 1 baris inti masalah */
  headline: string;
  /** Konteks nyata kenapa ini jadi konsen (kapasitas antrean, alasan eskalasi, waktu tunggu) */
  contextNote: string;
  /** Alias yang dipakai investigasi API */
  question: string;
  nextStep: string;
  suggestedPushNote: string;
  isSnoozed: boolean;
  snoozedUntilMs: number;
  snoozeReason?: string;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  ticket: Record<string, any> & { id: string };
}

export interface TechWorkloadMetric {
  email: string;
  name: string;
  totalActive: number;
  onCheckCount: number;
  inRepairCount: number;
  cancelCount: number;
  concernCount: number;
}

export interface BrandQueueStats {
  brand: string;
  inQueueTotal: number;
  inQueueOverdue: number;
  inQueuePriority: number;
  onBenchTotal: number;
}

export interface DivisionAuditSummary {
  totalConcerns: number;
  criticalCount: number;
  attentionCount: number;
  snoozedCount: number;
  healthySkippedCount: number;
  byCategory: Record<string, number>;
}

export type StageKey = 'transit' | 'queue' | 'check' | 'approval' | 'part' | 'repair' | 'ready';
export type AgingBucket = 'd0_3' | 'd4_7' | 'd8_14' | 'd15plus';

export interface StageBottleneckMetric {
  stageKey: StageKey;
  label: string;
  total: number;
  d0_3: number;
  d4_7: number;
  d8_14: number;
  d15plus: number;
  concernCount: number;
}

export interface FlowTrendDay {
  dateKey: string;
  label: string;
  masuk: number;
  selesai: number;
}

export interface StoreAreaMetric {
  storeLabel: string;
  totalActive: number;
  waitingInbound: number;
  inWorkshop: number;
  readyAtStoreOrReturn: number;
  concernCount: number;
}

export interface ActiveManagerTicketRow {
  ticketId: string;
  stageKey: StageKey;
  stageLabel: string;
  agingBucket: AgingBucket;
  stageBusinessDays: number;
  idleDays: number;
  ageDays: number;
  storeLabel: string;
  picName: string;
  picEmail?: string;
  isSnoozed: boolean;
  snoozedUntilMs: number;
  isPushed: boolean;
  pushedNote?: string;
  pushedByName?: string;
  pushedAtMs: number;
  techConcern: AreaManagerIssue | null;
  asConcern: AreaManagerIssue | null;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  ticket: Record<string, any> & { id: string };
}

export interface OverviewTotals {
  totalActive: number;
  inbound14d: number;
  completed14d: number;
  pushedCount: number;
  unclaimedQueueCount: number;
  readyMengendapCount: number;
  aging: Record<AgingBucket, number>;
}

export interface AreaManagerAuditResult {
  loadSpec: LoadModeSpec;
  techIssues: AreaManagerIssue[];
  afterSalesIssues: AreaManagerIssue[];
  snoozedTechIssues: AreaManagerIssue[];
  snoozedAfterSalesIssues: AreaManagerIssue[];
  techSummary: DivisionAuditSummary;
  afterSalesSummary: DivisionAuditSummary;
  brandStats: BrandQueueStats[];
  techWorkloads: TechWorkloadMetric[];
  stageBottleneck: StageBottleneckMetric[];
  flowTrend14d: FlowTrendDay[];
  storeSummaries: StoreAreaMetric[];
  activeRows: ActiveManagerTicketRow[];
  overviewTotals: OverviewTotals;
}

const DONE_CLOSED = new Set(['Closed', 'Cancelled']);
const TECH_BENCH_STATUSES = new Set([
  'On Check',
  'Approved - Ready to Repair',
  'In Repair',
  'Cancel Perbaikan',
  'Waiting Sparepart',
]);

const UNFULFILLED_CHAT_SIGNAL_RE =
  /\b(berkoordinasi dengan admin|admin\/?frontdesk|meneruskan permintaan ini ke tim|tim after sales kami|tidak\s*(ingin|mau)\s*trade\s*in|ambil\s*.*\bdi\s*toko\b|kapan\s*(saya|bisa)?\s*serah terima|minta\s*(staf|staff|dijawab\s*staf))\b/i;

function toMs(raw: unknown): number {
  if (!raw) return 0;
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : 0;
  if (typeof raw === 'object' && raw !== null) {
    const o = raw as { toMillis?: () => number; toDate?: () => Date; _seconds?: number; seconds?: number };
    if (typeof o.toMillis === 'function') return o.toMillis();
    if (typeof o.toDate === 'function') return o.toDate().getTime();
    if (typeof o._seconds === 'number') return o._seconds * 1000;
    if (typeof o.seconds === 'number') return o.seconds * 1000;
  }
  const parsed = Date.parse(String(raw));
  return Number.isNaN(parsed) ? 0 : parsed;
}

function resolveStoreLabel(ticket: Record<string, unknown>, storesMap: Map<string, string>): string {
  const loc = String(ticket.location || '').trim();
  if (!loc || loc === 'PUSAT' || loc === 'SC_PIK') return 'Pusat PIK';
  return storesMap.get(loc) || loc;
}

function makeIssue(params: {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  ticket: Record<string, any> & { id: string };
  division: ManagerDivision;
  category: ManagerCategoryId;
  severity: IssueSeverity;
  stageBusinessDays: number;
  maxExpectedBusinessDays: number | null;
  idleDays: number;
  ageDays: number;
  picName: string;
  picEmail?: string;
  storeLabel: string;
  headline: string;
  contextNote: string;
  nextStep: string;
  suggestedPushNote: string;
  snoozedUntilMs: number;
  nowMs: number;
}): AreaManagerIssue {
  const catMeta = MANAGER_CATEGORIES.find(c => c.id === params.category)!;
  const isPriority = Boolean(params.ticket.isPriority || params.ticket.isWarranty);
  const unreadChat = isTicketWaitingHumanReply(params.ticket);
  const score =
    // Tingkat keparahan menentukan urutan dulu; lama hari hanya mengurutkan di dalam tingkat yang sama.
    (params.severity === 'critical' ? 100_000 : 10_000) +
    params.stageBusinessDays * 8 +
    params.idleDays * 3 +
    (isPriority ? 30 : 0) +
    (unreadChat ? 40 : 0);

  return {
    key: `${params.division}:${params.category}:${params.ticket.id}`,
    ticketId: params.ticket.id,
    division: params.division,
    category: params.category,
    categoryLabel: catMeta.label,
    severity: params.severity,
    severityScore: score,
    stageBusinessDays: params.stageBusinessDays,
    maxExpectedBusinessDays: params.maxExpectedBusinessDays,
    idleDays: params.idleDays,
    ageDays: params.ageDays,
    picName: params.picName,
    picEmail: params.picEmail,
    storeLabel: params.storeLabel,
    headline: params.headline,
    contextNote: params.contextNote,
    question: `${params.headline} — ${params.contextNote}`,
    nextStep: params.nextStep,
    suggestedPushNote: params.suggestedPushNote.slice(0, 140),
    isSnoozed: params.snoozedUntilMs > params.nowMs,
    snoozedUntilMs: params.snoozedUntilMs,
    snoozeReason: String(params.ticket.areaManagerSnoozeReason || '').trim() || undefined,
    ticket: params.ticket,
  };
}

function evaluateTechConcerns(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  t: Record<string, any> & { id: string },
  sla: ReturnType<typeof analyzeTicketSlaForAi>,
  idleDays: number,
  ageDays: number,
  storeLabel: string,
  spec: LoadModeSpec,
  brandStatsMap: Map<string, BrandQueueStats>,
  techLoadMap: Map<string, TechWorkloadMetric>,
  snoozedUntilMs: number,
  nowMs: number
): AreaManagerIssue | null {
  const status = String(t.status || '');
  const techEmail = String(t.agentEmail || '').trim().toLowerCase() || undefined;
  const techName = String(t.agentName || '').trim() || 'Belum ada teknisi';
  const days = sla.stageBusinessDays;
  const startStr = sla.stageStartedAtWib || '-';
  const hasPendingPart = isPartApprovalPending(t) || Boolean(t.manualPendingPart);
  const brand = String(t.brand || 'Bose');
  const brandInfo = brandStatsMap.get(brand);
  const isPriority = Boolean(t.isPriority || t.isWarranty);

  // 1. Eskalasi AI Manager yang memang diarahkan ke Teknisi
  if (t.aiManagerEscalated && t.aiManagerDivision === 'TECH') {
    const reason = String(t.aiManagerReason || 'Customer meminta update progres perbaikan.');
    return makeIssue({
      ticket: t,
      division: 'TECH',
      category: TECH_BENCH_STATUSES.has(status) ? 'TECH_BENCH_STALLED' : 'TECH_QUEUE_UNCLAIMED',
      severity: 'critical',
      stageBusinessDays: days,
      maxExpectedBusinessDays: spec.onCheckMaxDays,
      idleDays,
      ageDays,
      picName: techName,
      picEmail: techEmail,
      storeLabel,
      headline: reason,
      contextNote: `Dieskalasi AI Manager dari chat · Status ${status} (${days} hari kerja sejak ${startStr})`,
      nextStep: status === 'In Queue' ? 'Segera ambil tiket atau beri estimasi realistis ke After Sales.' : 'Update progres diagnosa/perbaikan hari ini.',
      suggestedPushNote: `[Manager] Eskalasi customer (${days} hari kerja): mohon update progres segera.`,
      snoozedUntilMs,
      nowMs,
    });
  }

  // 2. Anomali Part (biaya ACC & part TIDAK pending gudang tapi masih diem, atau inden > 10 hari)
  if (
    status === 'Waiting Sparepart' ||
    (['On Check', 'Approved - Ready to Repair', 'In Repair'].includes(status) && hasPendingPart)
  ) {
    const readyButDiem = status === 'Waiting Sparepart' && t.costStatus === 'Approved' && !hasPendingPart && idleDays >= 2;
    const overdueIndent = days > 10;
    if (!readyButDiem && !overdueIndent) return null; // Normal waiting sparepart = BUKAN konsen

    return makeIssue({
      ticket: t,
      division: 'TECH',
      category: 'TECH_PART_ANOMALY',
      severity: readyButDiem ? 'critical' : 'attention',
      stageBusinessDays: days,
      maxExpectedBusinessDays: 10,
      idleDays,
      ageDays,
      picName: techName,
      picEmail: techEmail,
      storeLabel,
      headline: readyButDiem
        ? `Biaya ACC & part aman tapi masih di Waiting Sparepart (${idleDays} hari)`
        : `Tertahan sparepart ${days} hari kerja (${String(t.manualPendingPartNote || 'menunggu gudang')})`,
      contextNote: readyButDiem
        ? 'Harusnya bisa langsung lanjut dikerjakan teknisi.'
        : `Sejak ${startStr} · perlu kepastian ETA PO/stok dari gudang.`,
      nextStep: readyButDiem ? 'Pindahkan ke In Repair & kerjakan.' : 'Konfirmasi ETA stok sparepart dengan Gudang.',
      suggestedPushNote: readyButDiem
        ? `[Manager] Biaya ACC & part aman — mohon lanjutkan perbaikan.`
        : `[Manager] Part tertahan ${days} hari kerja — mohon info ETA ke After Sales.`,
      snoozedUntilMs,
      nowMs,
    });
  }

  // 3. Antrean Belum Diambil (In Queue) — HANYA kalau lewat batas beban ATAU Garansi/Prioritas kesalip
  if (status === 'In Queue') {
    const queueCount = brandInfo?.inQueueTotal || 0;
    const priorityTriggered = isPriority && days >= 2;
    const overloadTriggered = days > spec.inQueueMaxDays;
    if (!priorityTriggered && !overloadTriggered) return null; // Antrean normal kapasitas = BUKAN konsen

    const activeTechList = Array.from(techLoadMap.values())
      .sort((a, b) => a.totalActive - b.totalActive)
      .slice(0, 3)
      .map(x => `${x.name.split(' ')[0]} (${x.totalActive})`)
      .join(', ');

    const contextReason = priorityTriggered
      ? `Prioritas/Garansi masuk ${days} hari kerja lalu — berisiko kesalip antrean reguler (${queueCount} unit antre di ${brand}).`
      : `Antrean ${brand} total ${queueCount} unit (${brandInfo?.inQueueOverdue || 0} unit >${spec.inQueueMaxDays} hari). Beban aktif meja teknisi: ${activeTechList || 'penuh'}.`;

    return makeIssue({
      ticket: t,
      division: 'TECH',
      category: 'TECH_QUEUE_UNCLAIMED',
      severity: days > spec.inQueueMaxDays + 3 || (isPriority && days >= 3) ? 'critical' : 'attention',
      stageBusinessDays: days,
      maxExpectedBusinessDays: spec.inQueueMaxDays,
      idleDays,
      ageDays,
      picName: 'Antrean Workshop',
      picEmail: undefined,
      storeLabel,
      headline: priorityTriggered
        ? `Prioritas / Garansi belum diambil (${days} hari kerja)`
        : `Antrean ${days} hari kerja belum diambil (batas ${spec.inQueueMaxDays} hari)`,
      contextNote: contextReason,
      nextStep: priorityTriggered ? 'Tarik duluan oleh teknisi yang slotnya paling longgar.' : 'Bagi tugas ke teknisi yang unit aktifnya lebih sedikit atau Tunda jika memang antrean wajar.',
      suggestedPushNote: `[Manager] Tiket #${t.id} (${days} hari di antrean) perlu segera diambil.`,
      snoozedUntilMs,
      nowMs,
    });
  }

  // 4. Sedang Dipegang Teknisi Tapi Mandek Melewati Batas Beban
  if (status === 'On Check' && days > spec.onCheckMaxDays) {
    return makeIssue({
      ticket: t,
      division: 'TECH',
      category: 'TECH_BENCH_STALLED',
      severity: days > spec.onCheckMaxDays + 2 ? 'critical' : 'attention',
      stageBusinessDays: days,
      maxExpectedBusinessDays: spec.onCheckMaxDays,
      idleDays,
      ageDays,
      picName: techName,
      picEmail: techEmail,
      storeLabel,
      headline: `On Check ${days} hari kerja oleh ${techName} (batas ${spec.onCheckMaxDays} hari)`,
      contextNote: `Masuk pengecekan sejak ${startStr} (${idleDays} hari tanpa update).`,
      nextStep: 'Selesaikan diagnosa lalu laporkan hasil atau kendala.',
      suggestedPushNote: `[Manager] On Check ${days} hari kerja — apa kendala diagnosanya?`,
      snoozedUntilMs,
      nowMs,
    });
  }

  if (['Approved - Ready to Repair', 'In Repair'].includes(status) && days > spec.repairMaxDays) {
    return makeIssue({
      ticket: t,
      division: 'TECH',
      category: 'TECH_BENCH_STALLED',
      severity: days > spec.repairMaxDays + 2 ? 'critical' : 'attention',
      stageBusinessDays: days,
      maxExpectedBusinessDays: spec.repairMaxDays,
      idleDays,
      ageDays,
      picName: techName,
      picEmail: techEmail,
      storeLabel,
      headline: `${status} ${days} hari kerja setelah ACC (batas ${spec.repairMaxDays} hari)`,
      contextNote: `Customer sudah setuju biaya sejak ${startStr}; dipegang ${techName}.`,
      nextStep: 'Selesaikan perbaikan & set Completed atau infokan jika ada kendala.',
      suggestedPushNote: `[Manager] Perbaikan pasca-ACC sudah ${days} hari kerja — mohon update progres.`,
      snoozedUntilMs,
      nowMs,
    });
  }

  if (status === 'Cancel Perbaikan' && days >= 3) {
    return makeIssue({
      ticket: t,
      division: 'TECH',
      category: 'TECH_BENCH_STALLED',
      severity: days >= 5 ? 'critical' : 'attention',
      stageBusinessDays: days,
      maxExpectedBusinessDays: 3,
      idleDays,
      ageDays,
      picName: techName,
      picEmail: techEmail,
      storeLabel,
      headline: `Cancel Perbaikan ${days} hari kerja belum dirakit ulang`,
      contextNote: `Masuk sejak ${startStr} — customer menunggu unit dikembalikan.`,
      nextStep: 'Selesaikan rakit ulang unit lalu serahkan ke After Sales.',
      suggestedPushNote: `[Manager] Cancel Perbaikan ${days} hari — mohon selesaikan rakit ulang.`,
      snoozedUntilMs,
      nowMs,
    });
  }

  return null;
}

function evaluateAfterSalesConcerns(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  t: Record<string, any> & { id: string },
  sla: ReturnType<typeof analyzeTicketSlaForAi>,
  idleDays: number,
  ageDays: number,
  storeLabel: string,
  snoozedUntilMs: number,
  nowMs: number,
  atServiceCenter: boolean
): AreaManagerIssue[] {
  const issues: AreaManagerIssue[] = [];
  const status = String(t.status || '');
  const techName = String(t.agentName || '').trim() || '-';
  const days = sla.stageBusinessDays;
  const startStr = sla.stageStartedAtWib || '-';

  // 1. Chat & Eskalasi Nyangkut (Minta Staf, Eskalasi AI, janji koordinasi admin, atau belum dibalas)
  const lastMsgClean = String(t.lastMessage || '').replace(/\s+/g, ' ').trim();
  const hasEscalatedChat =
    Boolean(t.humanRequested) ||
    Boolean(t.aiManagerEscalated && t.aiManagerDivision !== 'TECH') ||
    t.botLastIntent === 'escalate_human' ||
    (t.lastMessageSender !== 'admin' && UNFULFILLED_CHAT_SIGNAL_RE.test(lastMsgClean));

  const replyBadge = getHumanReplyBadge(t);
  const needsHumanSoon = isTicketWaitingHumanReply(t) && (replyBadge.hoursWaiting >= 2 || Boolean(t.humanRequested));
  const botNeedsCheck = isBotRepliedUnread(t) && hasEscalatedChat;

  if (hasEscalatedChat || needsHumanSoon || botNeedsCheck || (hasAnyChatNotification(t) && idleDays >= 1)) {
    const aiReason = String(t.aiManagerReason || '').trim();
    const waitInfo = replyBadge.requestedAtLabel
      ? `Sejak ${replyBadge.requestedAtLabel} (${replyBadge.elapsedShort} lalu)`
      : `Aktivitas terakhir ${idleDays} hari lalu`;

    // Cukup inti pertanyaan pelanggan; awalan otomatis dibuang supaya tidak berulang.
    const question = String(t.humanRequestReason || aiReason || lastMsgClean || 'Butuh balasan')
      .replace(/^(Customer (me)?minta (dijawab|jawab)[^:]*:|Up · Tanya lagi( \(Mode Staf\))?:|Chat perlu tindak lanjut:|Minta Dijawab Staf:)\s*/i, '')
      .replace(/^"+|"+$/g, '')
      .slice(0, 95);
    const waitStartMs = toMs(t.staffWaitSince);
    const workWait = t.humanRequested && waitStartMs ? workMinutesBetween(waitStartMs, nowMs) : null;
    const aiCovering = Boolean(t.humanRequested) && toMs(t.humanTimeoutHandledAt) >= toMs(t.humanRequestedAt) && toMs(t.humanTimeoutHandledAt) > 0;

    const headline = t.humanRequested
      ? `Menunggu balasan staf: "${question}"`
      : aiReason
      ? aiReason
      : hasEscalatedChat
      ? `Chat butuh tindakan/koordinasi staf: "${lastMsgClean.slice(0, 95) || '-'}"`
      : `Chat belum dibalas (${replyBadge.elapsedShort || `${idleDays} hari`})`;

    issues.push(
      makeIssue({
        ticket: t,
        division: 'AFTER_SALES',
        category: 'AS_CHAT_ACTION',
        severity: t.humanRequested || t.aiManagerEscalated || replyBadge.overdue4h ? 'critical' : 'attention',
        stageBusinessDays: days,
        maxExpectedBusinessDays: null,
        idleDays,
        ageDays,
        picName: 'After Sales',
        storeLabel,
        headline,
        contextNote: [
          workWait === null
            ? waitInfo
            : `Menunggu ${formatMinutes(workWait)} (dihitung jam kerja)${workWait > SLA_RESPONSE_MINUTES ? ` (lewat SLA ${SLA_RESPONSE_MINUTES} mnt)` : ''}`,
          aiCovering ? 'AI sedang menjawab sementara' : '',
          `Status tiket: ${status}`,
        ].filter(Boolean).join(' · '),
        nextStep: 'Buka Chat / Tiket, eksekusi permintaan di status jika perlu, lalu balas customer.',
        suggestedPushNote: `[Manager] ${headline}`.slice(0, 140),
        snoozedUntilMs,
        nowMs,
      })
    );
  }

  // 2. Hasil Teknisi Mengendap (Waiting Pricing / Completed / Void / Ready to Ship belum lanjut >= 1 hari kerja)
  if (status === 'Waiting Pricing' || (status === 'Completed' && t.costStatus === 'Needs Pricing')) {
    if (days >= 1 || idleDays >= 1) {
      issues.push(
        makeIssue({
          ticket: t,
          division: 'AFTER_SALES',
          category: 'AS_WORKSHOP_READY',
          severity: days > 2 ? 'critical' : 'attention',
          stageBusinessDays: days,
          maxExpectedBusinessDays: 2,
          idleDays,
          ageDays,
          picName: 'After Sales',
          storeLabel,
          headline: `Diagnosa selesai (${techName}) · ${days} hari kerja belum input harga`,
          contextNote: `Selesai diagnosa sejak ${startStr} — customer menunggu penawaran biaya.`,
          nextStep: 'Input rincian biaya lalu kirim penawaran ke customer.',
          suggestedPushNote: `[Manager] Diagnosa ${techName} selesai ${days} hari kerja lalu — mohon ajukan harga.`,
          snoozedUntilMs,
          nowMs,
        })
      );
    }
  } else if (
    ['Completed', 'Void', 'Ready to Ship'].includes(status) &&
    t.costStatus !== 'Needs Pricing' &&
    t.costStatus !== 'Awaiting Approval' &&
    (days >= 1 || idleDays >= 1)
  ) {
    const isBranch = t.unitOrigin === 'CABANG' || !atServiceCenter;
    const voidLabel = isNoRepairOutcome(t) ? 'Void/Tanpa Repair' : 'Selesai Perbaikan';
    issues.push(
      makeIssue({
        ticket: t,
        division: 'AFTER_SALES',
        category: 'AS_WORKSHOP_READY',
        severity: days > 1 || idleDays >= 2 ? 'critical' : 'attention',
        stageBusinessDays: days,
        maxExpectedBusinessDays: 1,
        idleDays,
        ageDays,
        picName: 'After Sales',
        storeLabel,
        headline: isBranch
          ? `${voidLabel} mengendap ${idleDays} hari — belum dikirim ke ${storeLabel}`
          : `${voidLabel} di ${status} (${idleDays} hari) — belum Set Ready/Kirim`,
        contextNote: `Teknisi selesai sejak ${startStr} · bola di After Sales.`,
        nextStep: isBranch ? `Jadwalkan & kirim unit ke ${storeLabel}.` : 'Pindahkan ke Siap Ambil / jadwalkan kurir.',
        suggestedPushNote: isBranch
          ? `[Manager] Unit selesai ${idleDays} hari — mohon proses kirim ke ${storeLabel}.`
          : `[Manager] Unit selesai ${idleDays} hari di ${status} — mohon Set Ready.`,
        snoozedUntilMs,
        nowMs,
      })
    );
  }

  // 3. Macet Jangka Panjang (hanya yang benar-benar kelamaan, bukan tunggu ACC/pickup normal 1-3 hari)
  if ((status === 'Waiting Approval' || (status === 'Completed' && t.costStatus === 'Awaiting Approval')) && days >= 4) {
    issues.push(
      makeIssue({
        ticket: t,
        division: 'AFTER_SALES',
        category: 'AS_STALE_HANDOVER',
        severity: idleDays >= 7 ? 'critical' : 'attention',
        stageBusinessDays: days,
        maxExpectedBusinessDays: 4,
        idleDays,
        ageDays,
        picName: 'After Sales',
        storeLabel,
        headline: `Tunggu ACC customer ${idleDays} hari tanpa jawaban`,
        contextNote: `Penawaran dikirim sejak ${startStr} — perlu follow-up keputusan Setuju/Tolak.`,
        nextStep: 'Follow up customer via WA agar tiket bisa lanjut atau diputus.',
        suggestedPushNote: `[Manager] Tunggu ACC ${idleDays} hari — mohon follow up ulang via WA.`,
        snoozedUntilMs,
        nowMs,
      })
    );
  } else if (['In Transit to Center', 'Shipped to Store'].includes(status) && days >= 4) {
    issues.push(
      makeIssue({
        ticket: t,
        division: 'AFTER_SALES',
        category: 'AS_STALE_HANDOVER',
        severity: days >= 6 ? 'critical' : 'attention',
        stageBusinessDays: days,
        maxExpectedBusinessDays: 3,
        idleDays,
        ageDays,
        picName: status === 'In Transit to Center' ? 'After Sales' : `Toko ${storeLabel}`,
        storeLabel,
        headline:
          status === 'In Transit to Center'
            ? `Kiriman dari ${storeLabel} ke Pusat ${days} hari kerja belum diterima`
            : `Kiriman ke ${storeLabel} ${days} hari kerja belum dikonfirmasi sampai`,
        contextNote: `Dikirim sejak ${startStr} — cek fisik paket & klik Terima.`,
        nextStep: 'Konfirmasi penerimaan fisik atau lacak ekspedisi internal.',
        suggestedPushNote: `[Manager] Transit ${storeLabel} sudah ${days} hari kerja — mohon cek paket.`,
        snoozedUntilMs,
        nowMs,
      })
    );
  } else if (['Ready to Pickup', 'Arrived at Store', 'Awaiting Device'].includes(status) && idleDays >= 14) {
    issues.push(
      makeIssue({
        ticket: t,
        division: 'AFTER_SALES',
        category: 'AS_STALE_HANDOVER',
        severity: idleDays >= 45 ? 'critical' : 'attention',
        stageBusinessDays: days,
        maxExpectedBusinessDays: null,
        idleDays,
        ageDays,
        picName: status === 'Arrived at Store' ? `Toko ${storeLabel}` : 'After Sales',
        storeLabel,
        headline:
          status === 'Awaiting Device'
            ? `Awaiting Device ${idleDays} hari — unit belum pernah datang`
            : `Siap ambil mengendap ${idleDays} hari di ${storeLabel}`,
        contextNote:
          status === 'Awaiting Device'
            ? 'Konfirmasi jadi kirim/drop atau tutup jika batal.'
            : 'Kirim reminder pengambilan ke customer (ingat batas 90 hari).',
        nextStep: status === 'Awaiting Device' ? 'Tutup jika batal / follow up customer.' : 'Ingatkan customer ambil unit.',
        suggestedPushNote: `[Manager] ${status} mengendap ${idleDays} hari — mohon reminder customer.`,
        snoozedUntilMs,
        nowMs,
      })
    );
  }

  // 4. Part telat: dikerjakan teknisi/gudang, tapi After Sales yang harus mengabari pelanggan.
  const waitingPart =
    status === 'Waiting Sparepart' ||
    (['On Check', 'Approved - Ready to Repair', 'In Repair'].includes(status) &&
      (isPartApprovalPending(t) || Boolean(t.manualPendingPart)));
  if (waitingPart && days > 10) {
    issues.push(
      makeIssue({
        ticket: t,
        division: 'AFTER_SALES',
        category: 'AS_PART_UPDATE',
        severity: days > 20 ? 'critical' : 'attention',
        stageBusinessDays: days,
        maxExpectedBusinessDays: 10,
        idleDays,
        ageDays,
        picName: 'After Sales',
        storeLabel,
        headline: `Part tertahan ${days} hari kerja — pastikan customer dikabari`,
        contextNote: `Menunggu sejak ${startStr} · penyediaan part dipantau di tab Teknisi.`,
        nextStep: 'Minta ETA ke gudang, lalu kabari customer.',
        suggestedPushNote: `[Manager] Part tertahan ${days} hari kerja — mohon kabari customer + ETA.`,
        snoozedUntilMs,
        nowMs,
      })
    );
  }

  return issues;
}

function summarizeDivision(
  active: AreaManagerIssue[],
  snoozed: AreaManagerIssue[],
  healthySkippedCount: number
): DivisionAuditSummary {
  const byCategory: Record<string, number> = {};
  let criticalCount = 0;
  let attentionCount = 0;
  for (const item of active) {
    byCategory[item.category] = (byCategory[item.category] || 0) + 1;
    if (item.severity === 'critical') criticalCount += 1;
    else attentionCount += 1;
  }
  return {
    totalConcerns: active.length,
    criticalCount,
    attentionCount,
    snoozedCount: snoozed.length,
    healthySkippedCount,
    byCategory,
  };
}

/**
 * Audit berbasis KONSEN SAJA — tidak membanjiri layar dengan tiket antrean normal.
 * Memperhitungkan mode beban bengkel (Normal / Padat ~400/bln / Peak), beban per teknisi,
 * dan status tunda (Snooze) oleh manager.
 */
const STAGE_DEFS: Array<{ key: StageKey; label: string }> = [
  { key: 'transit', label: 'Konsul / Transit' },
  { key: 'queue', label: 'Antre Workshop' },
  { key: 'check', label: 'On Check / Harga' },
  { key: 'approval', label: 'Tunggu ACC' },
  { key: 'part', label: 'Tunggu Part' },
  { key: 'repair', label: 'Proses Repair' },
  { key: 'ready', label: 'Siap Ambil / Kirim' },
];

function classifyStageKey(status: string): StageKey {
  if (['Consultation', 'Awaiting Device', 'In Transit to Center'].includes(status)) return 'transit';
  if (status === 'In Queue') return 'queue';
  if (['On Check', 'Waiting Pricing'].includes(status)) return 'check';
  if (status === 'Waiting Approval') return 'approval';
  if (status === 'Waiting Sparepart') return 'part';
  if (['Approved - Ready to Repair', 'In Repair', 'Cancel Perbaikan'].includes(status)) return 'repair';
  return 'ready';
}

function classifyAgingBucket(days: number): AgingBucket {
  if (days <= 3) return 'd0_3';
  if (days <= 7) return 'd4_7';
  if (days <= 14) return 'd8_14';
  return 'd15plus';
}

function jakartaDateKey(ms: number): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jakarta',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date(ms));
  const y = parts.find(p => p.type === 'year')?.value || '2026';
  const m = parts.find(p => p.type === 'month')?.value || '01';
  const d = parts.find(p => p.type === 'day')?.value || '01';
  return `${y}-${m}-${d}`;
}

function jakartaShortDay(ms: number): string {
  return new Intl.DateTimeFormat('id-ID', {
    timeZone: 'Asia/Jakarta',
    day: 'numeric',
    month: 'short',
  }).format(new Date(ms));
}

export function auditConcernsForAreaManager(params: {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  tickets: Array<Record<string, any> & { id: string }>;
  stores?: Array<{ id: string; name?: string; isServiceCenter?: boolean }>;
  loadMode?: WorkshopLoadMode;
  nowMs?: number;
  canViewAllTech?: boolean;
  viewerEmail?: string;
}): AreaManagerAuditResult {
  const { tickets, stores = [], loadMode = 'busy', nowMs = Date.now(), canViewAllTech = true } = params;
  const viewerEmailLower = String(params.viewerEmail || '').trim().toLowerCase();
  const spec = WORKSHOP_LOAD_MODES[loadMode] || WORKSHOP_LOAD_MODES.busy;

  const storesMap = new Map<string, string>();
  const serviceCenterIds = new Set(stores.filter(s => s.isServiceCenter).map(s => s.id));
  for (const s of stores) {
    if (s.id) storesMap.set(s.id, s.name || s.id);
  }

  const activeTickets = tickets.filter(t => {
    const s = String(t.status || '');
    return Boolean(s) && !DONE_CLOSED.has(s) && !t.mergedIntoTicketId;
  });

  // 14-day inflow vs completion trend (WIB calendar days)
  const dayBuckets: FlowTrendDay[] = [];
  const dayMap = new Map<string, FlowTrendDay>();
  for (let i = 13; i >= 0; i--) {
    const dayMs = nowMs - i * 86_400_000;
    const dateKey = jakartaDateKey(dayMs);
    const entry: FlowTrendDay = { dateKey, label: jakartaShortDay(dayMs), masuk: 0, selesai: 0 };
    dayBuckets.push(entry);
    dayMap.set(dateKey, entry);
  }
  let inbound14d = 0;
  let completed14d = 0;

  for (const t of tickets) {
    if (t.mergedIntoTicketId) continue;
    const isMineOrQueue =
      canViewAllTech ||
      (viewerEmailLower && String(t.agentEmail || '').trim().toLowerCase() === viewerEmailLower) ||
      String(t.status || '') === 'In Queue';
    if (!isMineOrQueue) continue;

    const createdMs = toMs(t.createdAt);
    if (createdMs) {
      const ck = jakartaDateKey(createdMs);
      const b = dayMap.get(ck);
      if (b) {
        b.masuk += 1;
        inbound14d += 1;
      }
    }
    const doneMs = toMs(t.completedAt || t.cancelledAt || (DONE_CLOSED.has(String(t.status || '')) ? t.closedAt : 0));
    if (doneMs) {
      const dk = jakartaDateKey(doneMs);
      const b = dayMap.get(dk);
      if (b) {
        b.selesai += 1;
        completed14d += 1;
      }
    }
  }

  // Hitung kapasitas per brand & beban per teknisi terlebih dahulu (untuk memberi konteks!)
  const brandStatsMap = new Map<string, BrandQueueStats>();
  const techLoadMap = new Map<string, TechWorkloadMetric>();

  for (const t of activeTickets) {
    const brand = String(t.brand || 'Bose');
    if (!brandStatsMap.has(brand)) {
      brandStatsMap.set(brand, {
        brand,
        inQueueTotal: 0,
        inQueueOverdue: 0,
        inQueuePriority: 0,
        onBenchTotal: 0,
      });
    }
    const bs = brandStatsMap.get(brand)!;
    const status = String(t.status || '');
    const sla = analyzeTicketSlaForAi(t, nowMs);

    if (status === 'In Queue') {
      bs.inQueueTotal += 1;
      if (sla.stageBusinessDays > spec.inQueueMaxDays) bs.inQueueOverdue += 1;
      if (t.isPriority || t.isWarranty) bs.inQueuePriority += 1;
    } else if (TECH_BENCH_STATUSES.has(status)) {
      bs.onBenchTotal += 1;
      const email = String(t.agentEmail || '').trim().toLowerCase();
      if (email) {
        if (!techLoadMap.has(email)) {
          techLoadMap.set(email, {
            email,
            name: String(t.agentName || email.split('@')[0]),
            totalActive: 0,
            onCheckCount: 0,
            inRepairCount: 0,
            cancelCount: 0,
            concernCount: 0,
          });
        }
        const tm = techLoadMap.get(email)!;
        tm.totalActive += 1;
        if (status === 'On Check') tm.onCheckCount += 1;
        else if (status === 'In Repair' || status === 'Approved - Ready to Repair') tm.inRepairCount += 1;
        else if (status === 'Cancel Perbaikan') tm.cancelCount += 1;
      }
    }
  }

  const stageMap = new Map<StageKey, StageBottleneckMetric>(
    STAGE_DEFS.map(s => [
      s.key,
      { stageKey: s.key, label: s.label, total: 0, d0_3: 0, d4_7: 0, d8_14: 0, d15plus: 0, concernCount: 0 },
    ])
  );
  const storeSummaryMap = new Map<string, StoreAreaMetric>();
  const agingTotals: Record<AgingBucket, number> = { d0_3: 0, d4_7: 0, d8_14: 0, d15plus: 0 };
  const activeRows: ActiveManagerTicketRow[] = [];

  const techIssues: AreaManagerIssue[] = [];
  const snoozedTechIssues: AreaManagerIssue[] = [];
  const afterSalesIssues: AreaManagerIssue[] = [];
  const snoozedAfterSalesIssues: AreaManagerIssue[] = [];
  let healthyTechSkipped = 0;
  let healthyAsSkipped = 0;
  let pushedCount = 0;
  let unclaimedQueueCount = 0;
  let readyMengendapCount = 0;

  for (const t of activeTickets) {
    const sla = analyzeTicketSlaForAi(t, nowMs);
    const idleDays = getStageIdleDays(t, nowMs);
    const ageDays = getTicketAgeDays(t);
    const storeLabel = resolveStoreLabel(t, storesMap);
    const snoozedUntilMs = toMs(t.areaManagerSnoozedUntil);
    const isSnoozed = snoozedUntilMs > nowMs;
    const status = String(t.status || '');
    const stageKey = classifyStageKey(status);
    const stageDef = STAGE_DEFS.find(s => s.key === stageKey)!;
    const agingBucket = classifyAgingBucket(sla.stageBusinessDays);

    const techIssue = evaluateTechConcerns(
      t,
      sla,
      idleDays,
      ageDays,
      storeLabel,
      spec,
      brandStatsMap,
      techLoadMap,
      snoozedUntilMs,
      nowMs
    );
    if (techIssue) {
      const isMine = Boolean(viewerEmailLower && techIssue.picEmail && techIssue.picEmail === viewerEmailLower);
      const isUnclaimedQueue = techIssue.category === 'TECH_QUEUE_UNCLAIMED';
      if (canViewAllTech || isMine || isUnclaimedQueue) {
        if (techIssue.isSnoozed) {
          snoozedTechIssues.push(techIssue);
        } else {
          techIssues.push(techIssue);
          if (techIssue.picEmail && techLoadMap.has(techIssue.picEmail)) {
            techLoadMap.get(techIssue.picEmail)!.concernCount += 1;
          }
        }
      }
    } else if (status === 'In Queue' || TECH_BENCH_STATUSES.has(status)) {
      healthyTechSkipped += 1;
    }

    const loc = String(t.location || '').trim();
    const atServiceCenter = !loc || loc === 'PUSAT' || loc === 'SC_PIK' || serviceCenterIds.has(loc);
    const asList = evaluateAfterSalesConcerns(t, sla, idleDays, ageDays, storeLabel, snoozedUntilMs, nowMs, atServiceCenter);
    if (asList.length > 0) {
      for (const item of asList) {
        if (item.isSnoozed) snoozedAfterSalesIssues.push(item);
        else afterSalesIssues.push(item);
      }
    } else {
      healthyAsSkipped += 1;
    }

    // Visual & table row scope: Admin/Coordinator lihat semua; Teknisi biasa lihat miliknya + antrean In Queue
    const agentEmailLower = String(t.agentEmail || '').trim().toLowerCase() || undefined;
    const rowVisible =
      canViewAllTech ||
      (viewerEmailLower && agentEmailLower === viewerEmailLower) ||
      status === 'In Queue';
    if (!rowVisible) continue;

    if (status === 'In Queue') unclaimedQueueCount += 1;
    if (['Completed', 'Void', 'Ready to Ship', 'Shipped to Store', 'Arrived at Store', 'Ready to Pickup'].includes(status) && idleDays >= 2) {
      readyMengendapCount += 1;
    }

    const stageBucket = stageMap.get(stageKey)!;
    stageBucket.total += 1;
    stageBucket[agingBucket] += 1;
    agingTotals[agingBucket] += 1;

    const hasActiveConcern = Boolean((techIssue && !techIssue.isSnoozed) || asList.some(x => !x.isSnoozed));
    if (hasActiveConcern) stageBucket.concernCount += 1;

    if (!storeSummaryMap.has(storeLabel)) {
      storeSummaryMap.set(storeLabel, {
        storeLabel,
        totalActive: 0,
        waitingInbound: 0,
        inWorkshop: 0,
        readyAtStoreOrReturn: 0,
        concernCount: 0,
      });
    }
    const sm = storeSummaryMap.get(storeLabel)!;
    sm.totalActive += 1;
    if (['Awaiting Device', 'In Transit to Center'].includes(status)) sm.waitingInbound += 1;
    else if (status === 'In Queue' || TECH_BENCH_STATUSES.has(status)) sm.inWorkshop += 1;
    else if (['Completed', 'Void', 'Ready to Ship', 'Shipped to Store', 'Arrived at Store', 'Ready to Pickup'].includes(status)) {
      sm.readyAtStoreOrReturn += 1;
    }
    if (hasActiveConcern) sm.concernCount += 1;

    const handoffAtMs = toMs(t.lastHandoffAt);
    const handoffByName = String(t.lastHandoffByName || '').trim();
    const isManagerPush = Boolean(
      handoffByName.startsWith('Manager') ||
      handoffByName.startsWith('AI Manager') ||
      t.aiManagerEscalated
    );
    if (isManagerPush) pushedCount += 1;

    activeRows.push({
      ticketId: t.id,
      stageKey,
      stageLabel: stageDef.label,
      agingBucket,
      stageBusinessDays: sla.stageBusinessDays,
      idleDays,
      ageDays,
      storeLabel,
      picName: String(t.agentName || '').trim() || (stageKey === 'queue' ? 'Antrean Workshop' : 'After Sales'),
      picEmail: agentEmailLower,
      isSnoozed,
      snoozedUntilMs,
      isPushed: isManagerPush,
      pushedNote: String(t.lastHandoffNote || t.aiManagerReason || '').trim() || undefined,
      pushedByName: handoffByName || undefined,
      pushedAtMs: handoffAtMs,
      techConcern: techIssue,
      asConcern: asList[0] || null,
      ticket: t,
    });
  }

  techIssues.sort((a, b) => b.severityScore - a.severityScore);
  afterSalesIssues.sort((a, b) => b.severityScore - a.severityScore);

  const techWorkloads = canViewAllTech
    ? Array.from(techLoadMap.values()).sort((a, b) => b.totalActive - a.totalActive)
    : Array.from(techLoadMap.values()).filter(x => x.email === viewerEmailLower);

  const storeSummaries = Array.from(storeSummaryMap.values()).sort(
    (a, b) => b.concernCount - a.concernCount || b.totalActive - a.totalActive
  );

  return {
    loadSpec: spec,
    techIssues,
    afterSalesIssues,
    snoozedTechIssues,
    snoozedAfterSalesIssues,
    techSummary: summarizeDivision(techIssues, snoozedTechIssues, healthyTechSkipped),
    afterSalesSummary: summarizeDivision(afterSalesIssues, snoozedAfterSalesIssues, healthyAsSkipped),
    brandStats: Array.from(brandStatsMap.values()),
    techWorkloads,
    stageBottleneck: STAGE_DEFS.map(s => stageMap.get(s.key)!),
    flowTrend14d: dayBuckets,
    storeSummaries,
    activeRows,
    overviewTotals: {
      totalActive: activeRows.length,
      inbound14d,
      completed14d,
      pushedCount,
      unclaimedQueueCount,
      readyMengendapCount,
      aging: agingTotals,
    },
  };
}

// Kompatibilitas dengan route.ts & caller lama
export function auditTicketsForAreaManager(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  tickets: Array<Record<string, any> & { id: string }>,
  stores: Array<{ id: string; name?: string }> = [],
  nowMs = Date.now()
) {
  return auditConcernsForAreaManager({ tickets, stores, nowMs });
}
