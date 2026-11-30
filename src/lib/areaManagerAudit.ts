import { analyzeTicketSlaForAi } from '@/lib/serviceSlaAnalysis';
import { getStageIdleDays, getTicketAgeDays } from '@/lib/slaCheck';
import { isPartApprovalPending } from '@/lib/partApproval';
import {
  getHumanReplyBadge,
  hasAnyChatNotification,
  isBotRepliedUnread,
  isTicketWaitingHumanReply,
} from '@/lib/ticketReplyPriority';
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
    label: 'Normal (7 hr kerja)',
    shortLabel: 'Normal · 7h',
    inQueueMaxDays: 7,
    onCheckMaxDays: 5,
    repairMaxDays: 3,
    desc: 'Cocok saat antrean sepi/standar',
  },
  busy: {
    id: 'busy',
    label: 'Padat ~400/bln (10 hr kerja)',
    shortLabel: 'Padat · 10h',
    inQueueMaxDays: 10,
    onCheckMaxDays: 7,
    repairMaxDays: 4,
    desc: 'Realistis untuk 3 teknisi Bose + 2 Breville',
  },
  peak: {
    id: 'peak',
    label: 'Peak Overload (14 hr kerja)',
    shortLabel: 'Peak · 14h',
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
  | 'AS_STALE_HANDOVER';

export interface ManagerCategoryMeta {
  id: ManagerCategoryId;
  division: ManagerDivision;
  label: string;
  shortLabel: string;
}

export const MANAGER_CATEGORIES: ManagerCategoryMeta[] = [
  { id: 'TECH_QUEUE_UNCLAIMED', division: 'TECH', label: 'Antrean Lama Belum Diambil', shortLabel: 'Antrean Lama' },
  { id: 'TECH_BENCH_STALLED', division: 'TECH', label: 'Sedang Dipegang Tapi Mandek', shortLabel: 'Mandek di Meja' },
  { id: 'TECH_PART_ANOMALY', division: 'TECH', label: 'Part Ready Diam / Inden >10h', shortLabel: 'Anomali Part' },
  { id: 'AS_CHAT_ACTION', division: 'AFTER_SALES', label: 'Chat, Minta Staf & Eskalasi', shortLabel: 'Chat & Staf' },
  { id: 'AS_WORKSHOP_READY', division: 'AFTER_SALES', label: 'Selesai / Butuh Harga Mengendap', shortLabel: 'Siap / Harga' },
  { id: 'AS_STALE_HANDOVER', division: 'AFTER_SALES', label: 'ACC / Ambil / Kirim Macet Lama', shortLabel: 'ACC / Ambil Lama' },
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
    (params.severity === 'critical' ? 300 : 140) +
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
      contextNote: `Dieskalasi AI Manager dari chat · Status ${status} (${days} hr kerja sejak ${startStr})`,
      nextStep: status === 'In Queue' ? 'Segera ambil tiket atau beri estimasi realistis ke After Sales.' : 'Update progres diagnosa/perbaikan hari ini.',
      suggestedPushNote: `[Manager] Eskalasi customer (${days} hr kerja): mohon update progres segera.`,
      snoozedUntilMs,
      nowMs,
    });
  }

  // 2. Anomali Part (biaya ACC & part TIDAK pending gudang tapi masih diem, atau inden > 10 hr)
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
        ? `Biaya ACC & part aman tapi masih di Waiting Sparepart (${idleDays} hr)`
        : `Tertahan sparepart ${days} hr kerja (${String(t.manualPendingPartNote || 'menunggu gudang')})`,
      contextNote: readyButDiem
        ? 'Harusnya bisa langsung lanjut dikerjakan teknisi.'
        : `Sejak ${startStr} · perlu kepastian ETA PO/stok dari gudang.`,
      nextStep: readyButDiem ? 'Pindahkan ke In Repair & kerjakan.' : 'Konfirmasi ETA stok sparepart dengan Gudang.',
      suggestedPushNote: readyButDiem
        ? `[Manager] Biaya ACC & part aman — mohon lanjutkan perbaikan.`
        : `[Manager] Part tertahan ${days} hr kerja — mohon info ETA ke After Sales.`,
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
      ? `Prioritas/Garansi masuk ${days} hr kerja lalu — berisiko kesalip antrean reguler (${queueCount} unit antre di ${brand}).`
      : `Antrean ${brand} total ${queueCount} unit (${brandInfo?.inQueueOverdue || 0} unit >${spec.inQueueMaxDays} hr). Beban aktif meja teknisi: ${activeTechList || 'penuh'}.`;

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
        ? `Prioritas / Garansi belum diambil (${days} hr kerja)`
        : `Antrean ${days} hr kerja belum diambil (batas ${spec.inQueueMaxDays} hr)`,
      contextNote: contextReason,
      nextStep: priorityTriggered ? 'Tarik duluan oleh teknisi yang slotnya paling longgar.' : 'Bagi tugas ke teknisi yang unit aktifnya lebih sedikit atau Tunda jika memang antrean wajar.',
      suggestedPushNote: `[Manager] Tiket #${t.id} (${days} hr di antrean) perlu segera diambil.`,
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
      headline: `On Check ${days} hr kerja oleh ${techName} (batas ${spec.onCheckMaxDays} hr)`,
      contextNote: `Masuk pengecekan sejak ${startStr} (${idleDays} hr tanpa update).`,
      nextStep: 'Selesaikan diagnosa lalu laporkan hasil atau kendala.',
      suggestedPushNote: `[Manager] On Check ${days} hr kerja — apa kendala diagnosanya?`,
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
      headline: `${status} ${days} hr kerja setelah ACC (batas ${spec.repairMaxDays} hr)`,
      contextNote: `Customer sudah setuju biaya sejak ${startStr}; dipegang ${techName}.`,
      nextStep: 'Selesaikan perbaikan & set Completed atau infokan jika ada kendala.',
      suggestedPushNote: `[Manager] Perbaikan pasca-ACC sudah ${days} hr kerja — mohon update progres.`,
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
      headline: `Cancel Perbaikan ${days} hr kerja belum dirakit ulang`,
      contextNote: `Masuk sejak ${startStr} — customer menunggu unit dikembalikan.`,
      nextStep: 'Selesaikan rakit ulang unit lalu serahkan ke After Sales.',
      suggestedPushNote: `[Manager] Cancel Perbaikan ${days} hr — mohon selesaikan rakit ulang.`,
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
  nowMs: number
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
      : `Aktivitas terakhir ${idleDays} hr lalu`;

    const headline = aiReason
      ? aiReason
      : t.humanRequested
      ? `Customer minta dijawab staf: "${String(t.humanRequestReason || lastMsgClean || 'Butuh balasan').slice(0, 95)}"`
      : hasEscalatedChat
      ? `Chat butuh tindakan/koordinasi staf: "${lastMsgClean.slice(0, 95) || '-'}"`
      : `Chat belum dibalas (${replyBadge.elapsedShort || `${idleDays} hr`})`;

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
        picName: t.humanRequested ? 'After Sales · Minta Staf' : 'After Sales',
        storeLabel,
        headline,
        contextNote: `${waitInfo} · Status tiket: ${status}`,
        nextStep: 'Buka Chat / Tiket, eksekusi permintaan di status jika perlu, lalu balas customer.',
        suggestedPushNote: `[Manager] ${headline}`.slice(0, 140),
        snoozedUntilMs,
        nowMs,
      })
    );
  }

  // 2. Hasil Teknisi Mengendap (Waiting Pricing / Completed / Void / Ready to Ship belum lanjut >= 1 hr kerja)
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
          headline: `Diagnosa selesai (${techName}) · ${days} hr kerja belum input harga`,
          contextNote: `Selesai diagnosa sejak ${startStr} — customer menunggu penawaran biaya.`,
          nextStep: 'Input rincian biaya lalu kirim penawaran ke customer.',
          suggestedPushNote: `[Manager] Diagnosa ${techName} selesai ${days} hr kerja lalu — mohon ajukan harga.`,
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
    const isBranch = t.unitOrigin === 'CABANG' || (Boolean(t.location) && t.location !== 'PUSAT' && t.location !== 'SC_PIK');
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
        picName: isBranch ? `After Sales · ${storeLabel}` : 'After Sales',
        storeLabel,
        headline: isBranch
          ? `${voidLabel} mengendap ${idleDays} hr — belum dikirim ke ${storeLabel}`
          : `${voidLabel} di ${status} (${idleDays} hr) — belum Set Ready/Kirim`,
        contextNote: `Teknisi selesai sejak ${startStr} · bola di After Sales.`,
        nextStep: isBranch ? `Jadwalkan & kirim unit ke ${storeLabel}.` : 'Pindahkan ke Siap Ambil / jadwalkan kurir.',
        suggestedPushNote: isBranch
          ? `[Manager] Unit selesai ${idleDays} hr — mohon proses kirim ke ${storeLabel}.`
          : `[Manager] Unit selesai ${idleDays} hr di ${status} — mohon Set Ready.`,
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
        headline: `Tunggu ACC customer ${idleDays} hr tanpa jawaban`,
        contextNote: `Penawaran dikirim sejak ${startStr} — perlu follow-up keputusan Setuju/Tolak.`,
        nextStep: 'Follow up customer via WA agar tiket bisa lanjut atau diputus.',
        suggestedPushNote: `[Manager] Tunggu ACC ${idleDays} hr — mohon follow up ulang via WA.`,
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
        picName: storeLabel,
        storeLabel,
        headline:
          status === 'In Transit to Center'
            ? `Kiriman dari ${storeLabel} ke Pusat ${days} hr kerja belum diterima`
            : `Kiriman ke ${storeLabel} ${days} hr kerja belum dikonfirmasi sampai`,
        contextNote: `Dikirim sejak ${startStr} — cek fisik paket & klik Terima.`,
        nextStep: 'Konfirmasi penerimaan fisik atau lacak ekspedisi internal.',
        suggestedPushNote: `[Manager] Transit ${storeLabel} sudah ${days} hr kerja — mohon cek paket.`,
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
        picName: status === 'Arrived at Store' ? `Cabang ${storeLabel}` : 'After Sales',
        storeLabel,
        headline:
          status === 'Awaiting Device'
            ? `Awaiting Device ${idleDays} hr — unit belum pernah datang`
            : `Siap ambil mengendap ${idleDays} hr di ${storeLabel}`,
        contextNote:
          status === 'Awaiting Device'
            ? 'Konfirmasi jadi kirim/drop atau tutup jika batal.'
            : 'Kirim reminder pengambilan ke customer (ingat batas 90 hari).',
        nextStep: status === 'Awaiting Device' ? 'Tutup jika batal / follow up customer.' : 'Ingatkan customer ambil unit.',
        suggestedPushNote: `[Manager] ${status} mengendap ${idleDays} hr — mohon reminder customer.`,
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
export function auditConcernsForAreaManager(params: {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  tickets: Array<Record<string, any> & { id: string }>;
  stores?: Array<{ id: string; name?: string }>;
  loadMode?: WorkshopLoadMode;
  nowMs?: number;
  canViewAllTech?: boolean;
  viewerEmail?: string;
}): AreaManagerAuditResult {
  const { tickets, stores = [], loadMode = 'busy', nowMs = Date.now(), canViewAllTech = true } = params;
  const viewerEmailLower = String(params.viewerEmail || '').trim().toLowerCase();
  const spec = WORKSHOP_LOAD_MODES[loadMode] || WORKSHOP_LOAD_MODES.busy;

  const storesMap = new Map<string, string>();
  for (const s of stores) {
    if (s.id) storesMap.set(s.id, s.name || s.id);
  }

  const activeTickets = tickets.filter(t => {
    const s = String(t.status || '');
    return Boolean(s) && !DONE_CLOSED.has(s) && !t.mergedIntoTicketId;
  });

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

  const techIssues: AreaManagerIssue[] = [];
  const snoozedTechIssues: AreaManagerIssue[] = [];
  const afterSalesIssues: AreaManagerIssue[] = [];
  const snoozedAfterSalesIssues: AreaManagerIssue[] = [];
  let healthyTechSkipped = 0;
  let healthyAsSkipped = 0;

  for (const t of activeTickets) {
    const sla = analyzeTicketSlaForAi(t, nowMs);
    const idleDays = getStageIdleDays(t, nowMs);
    const ageDays = getTicketAgeDays(t);
    const storeLabel = resolveStoreLabel(t, storesMap);
    const snoozedUntilMs = toMs(t.areaManagerSnoozedUntil);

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
      // Aturan scope teknisi: Admin/Ditunjuk lihat semua; Teknisi biasa lihat milik sendiri + In Queue belum diambil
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
    } else if (t.status === 'In Queue' || TECH_BENCH_STATUSES.has(String(t.status || ''))) {
      healthyTechSkipped += 1;
    }

    const asList = evaluateAfterSalesConcerns(t, sla, idleDays, ageDays, storeLabel, snoozedUntilMs, nowMs);
    if (asList.length > 0) {
      for (const item of asList) {
        if (item.isSnoozed) snoozedAfterSalesIssues.push(item);
        else afterSalesIssues.push(item);
      }
    } else {
      healthyAsSkipped += 1;
    }
  }

  techIssues.sort((a, b) => b.severityScore - a.severityScore);
  afterSalesIssues.sort((a, b) => b.severityScore - a.severityScore);

  const techWorkloads = canViewAllTech
    ? Array.from(techLoadMap.values()).sort((a, b) => b.totalActive - a.totalActive)
    : Array.from(techLoadMap.values()).filter(x => x.email === viewerEmailLower);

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
