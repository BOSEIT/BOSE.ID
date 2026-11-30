import { analyzeTicketSlaForAi } from '@/lib/serviceSlaAnalysis';
import { getStageIdleDays, getTicketAgeDays } from '@/lib/slaCheck';
import { isPartApprovalPending } from '@/lib/partApproval';
import { getHumanReplyBadge, hasAnyChatNotification, isBotRepliedUnread, isTicketWaitingHumanReply } from '@/lib/ticketReplyPriority';
import { isNoRepairOutcome } from '@/lib/ticketHandoff';

export type ManagerDivision = 'TECH' | 'AFTER_SALES';
export type IssueSeverity = 'critical' | 'attention' | 'watch';

export type ManagerCategoryId =
  | 'TECH_ESCALATION'
  | 'TECH_QUEUE'
  | 'TECH_DIAGNOSIS'
  | 'TECH_REPAIR'
  | 'TECH_SPAREPART'
  | 'TECH_CANCEL_REBUILD'
  | 'AS_CHAT_PENDING'
  | 'AS_PRICING'
  | 'AS_APPROVAL'
  | 'AS_READY_UNFULFILLED'
  | 'AS_STALE_PICKUP'
  | 'AS_INBOUND';

export interface ManagerCategoryMeta {
  id: ManagerCategoryId;
  division: ManagerDivision;
  label: string;
  shortLabel: string;
}

export const MANAGER_CATEGORIES: ManagerCategoryMeta[] = [
  // Manager Teknisi
  { id: 'TECH_ESCALATION', division: 'TECH', label: 'Eskalasi Chat / AI Manager', shortLabel: 'Eskalasi' },
  { id: 'TECH_QUEUE', division: 'TECH', label: 'Antrean Belum Diambil', shortLabel: 'Antrean' },
  { id: 'TECH_DIAGNOSIS', division: 'TECH', label: 'Diagnosa Mengendap', shortLabel: 'Diagnosa' },
  { id: 'TECH_REPAIR', division: 'TECH', label: 'Perbaikan Mandek', shortLabel: 'Perbaikan' },
  { id: 'TECH_SPAREPART', division: 'TECH', label: 'Tertahan Sparepart', shortLabel: 'Sparepart' },
  { id: 'TECH_CANCEL_REBUILD', division: 'TECH', label: 'Cancel Belum Rakit Ulang', shortLabel: 'Cancel' },
  // Manager After Sales
  { id: 'AS_CHAT_PENDING', division: 'AFTER_SALES', label: 'Eskalasi Chat & Minta Staf', shortLabel: 'Chat & Eskalasi' },
  { id: 'AS_PRICING', division: 'AFTER_SALES', label: 'Diagnosa Selesai · Butuh Harga', shortLabel: 'Input Harga' },
  { id: 'AS_APPROVAL', division: 'AFTER_SALES', label: 'Menunggu ACC Customer', shortLabel: 'Tunggu ACC' },
  { id: 'AS_READY_UNFULFILLED', division: 'AFTER_SALES', label: 'Selesai · Belum Set Ready / Kirim', shortLabel: 'Belum Kirim/Ready' },
  { id: 'AS_STALE_PICKUP', division: 'AFTER_SALES', label: 'Siap Ambil / Transit Cabang Lama', shortLabel: 'Mengendap' },
  { id: 'AS_INBOUND', division: 'AFTER_SALES', label: 'Kiriman / Pra-Fisik Tertahan', shortLabel: 'Inbound/Online' },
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
  question: string;
  nextStep: string;
  suggestedPushNote: string;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  ticket: Record<string, any> & { id: string };
}

export interface DivisionAuditSummary {
  totalIssues: number;
  criticalCount: number;
  attentionCount: number;
  watchCount: number;
  byCategory: Record<string, number>;
}

export interface AreaManagerAuditResult {
  techIssues: AreaManagerIssue[];
  afterSalesIssues: AreaManagerIssue[];
  techSummary: DivisionAuditSummary;
  afterSalesSummary: DivisionAuditSummary;
}

const DONE_CLOSED = new Set(['Closed', 'Cancelled']);

function resolveStoreLabel(
  ticket: Record<string, unknown>,
  storesMap: Map<string, string>
): string {
  const loc = String(ticket.location || '').trim();
  if (!loc || loc === 'PUSAT' || loc === 'SC_PIK') return 'Pusat PIK';
  return storesMap.get(loc) || loc;
}

function severityScoreOf(
  severity: IssueSeverity,
  stageBusinessDays: number,
  idleDays: number,
  isPriority: boolean,
  hasUnreadChat: boolean
): number {
  const base = severity === 'critical' ? 300 : severity === 'attention' ? 150 : 20;
  return base + stageBusinessDays * 8 + idleDays * 3 + (isPriority ? 25 : 0) + (hasUnreadChat ? 35 : 0);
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
  question: string;
  nextStep: string;
  suggestedPushNote: string;
}): AreaManagerIssue {
  const catMeta = MANAGER_CATEGORIES.find(c => c.id === params.category)!;
  const hasUnreadChat = isTicketWaitingHumanReply(params.ticket);
  return {
    key: `${params.division}:${params.category}:${params.ticket.id}`,
    ticketId: params.ticket.id,
    division: params.division,
    category: params.category,
    categoryLabel: catMeta.label,
    severity: params.severity,
    severityScore: severityScoreOf(
      params.severity,
      params.stageBusinessDays,
      params.idleDays,
      Boolean(params.ticket.isPriority),
      hasUnreadChat
    ),
    stageBusinessDays: params.stageBusinessDays,
    maxExpectedBusinessDays: params.maxExpectedBusinessDays,
    idleDays: params.idleDays,
    ageDays: params.ageDays,
    picName: params.picName,
    picEmail: params.picEmail,
    storeLabel: params.storeLabel,
    question: params.question,
    nextStep: params.nextStep,
    suggestedPushNote: params.suggestedPushNote.slice(0, 140),
    ticket: params.ticket,
  };
}

const UNFULFILLED_CHAT_SIGNAL_RE =
  /\b(meneruskan permintaan|berkoordinasi dengan admin|tim after sales|tidak ingin trade\s*in|ambil .* di toko|minta\s*dijawab\s*staf|dijawab\s*staff|serah terima)\b/i;

function evaluateTechIssues(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  t: Record<string, any> & { id: string },
  sla: ReturnType<typeof analyzeTicketSlaForAi>,
  idleDays: number,
  ageDays: number,
  storeLabel: string
): AreaManagerIssue[] {
  const issues: AreaManagerIssue[] = [];
  const status = String(t.status || '');
  const techName = String(t.agentName || '').trim() || 'Belum ada teknisi';
  const techEmail = String(t.agentEmail || '').trim() || undefined;
  const startStr = sla.stageStartedAtWib ? ` sejak ${sla.stageStartedAtWib}` : '';
  const days = sla.stageBusinessDays;
  const hasPendingPart = isPartApprovalPending(t) || Boolean(t.manualPendingPart);

  // Eskalasi khusus dari AI Manager / push customer ke bengkel teknisi
  if (t.aiManagerEscalated && t.aiManagerDivision === 'TECH') {
    const reason = String(t.aiManagerReason || 'Tiket dieskalasi AI Manager untuk segera diproses teknisi.');
    issues.push(
      makeIssue({
        ticket: t,
        division: 'TECH',
        category: 'TECH_ESCALATION',
        severity: 'critical',
        stageBusinessDays: days,
        maxExpectedBusinessDays: sla.maxExpectedBusinessDays,
        idleDays,
        ageDays,
        picName: techName,
        picEmail: techEmail,
        storeLabel,
        question: reason,
        nextStep: 'Teknisi segera ambil/update diagnosa agar After Sales bisa memberi kepastian ke customer.',
        suggestedPushNote: `[Manager] Eskalasi: ${reason.slice(0, 120)}`,
      })
    );
  }

  // Sparepart pending yang memblokir tahap bengkel
  if (
    status === 'Waiting Sparepart' ||
    (['In Queue', 'On Check', 'Approved - Ready to Repair', 'In Repair'].includes(status) && hasPendingPart)
  ) {
    const readyButStillWaiting =
      status === 'Waiting Sparepart' && t.costStatus === 'Approved' && !hasPendingPart;
    const partNote = String(t.manualPendingPartNote || '').trim();
    const severity: IssueSeverity = readyButStillWaiting || days > 10 || idleDays >= 5
      ? 'critical'
      : days >= 3 || idleDays >= 2 || isPartApprovalPending(t)
      ? 'attention'
      : 'watch';

    issues.push(makeIssue({
      ticket: t,
      division: 'TECH',
      category: 'TECH_SPAREPART',
      severity,
      stageBusinessDays: days,
      maxExpectedBusinessDays: sla.maxExpectedBusinessDays,
      idleDays,
      ageDays,
      picName: techName,
      picEmail: techEmail,
      storeLabel,
      question: readyButStillWaiting
        ? `Biaya sudah ACC dan tidak ada part pending — kenapa tiket masih tertahan di Waiting Sparepart (${days} hr kerja)?`
        : `Tertahan sparepart ${days} hr kerja${startStr}${partNote ? ` (${partNote})` : ''} — stok/PO partnya sudah ada kepastian?`,
      nextStep: readyButStillWaiting
        ? 'Pindahkan ke perbaikan atau mulai kerjakan unit.'
        : 'Konfirmasi ketersediaan part ke Gudang / update ETA ke After Sales.',
      suggestedPushNote: readyButStillWaiting
        ? `[Manager] Biaya & part sudah aman (${days} hr kerja) — mohon segera lanjutkan perbaikan.`
        : `[Manager] Cek status sparepart tertahan ${days} hr kerja — mohon info ETA ke After Sales.`,
    }));
    return issues;
  }

  if (status === 'In Queue') {
    const severity: IssueSeverity =
      days > 7 || (t.isPriority && days >= 2) || (days >= 4 && t.unreadAdmin)
        ? 'critical'
        : days >= 3 || idleDays >= 3 || Boolean(t.isPriority)
        ? 'attention'
        : 'watch';

    issues.push(makeIssue({
      ticket: t,
      division: 'TECH',
      category: 'TECH_QUEUE',
      severity,
      stageBusinessDays: days,
      maxExpectedBusinessDays: sla.maxExpectedBusinessDays,
      idleDays,
      ageDays,
      picName: techName,
      picEmail: techEmail,
      storeLabel,
      question:
        days > 7
          ? `Sudah ${days} hr kerja di In Queue${startStr} (melewati batas maksimal 7 hr kerja) — kenapa belum diambil teknisi?`
          : t.isPriority
          ? `Tiket PRIORITAS / GARANSI masuk In Queue ${days} hr kerja lalu${startStr} — kenapa belum diprioritaskan?`
          : `Menunggu di antrean In Queue selama ${days} hr kerja${startStr} — kapan dijadwalkan diambil teknisi?`,
      nextStep: 'Ambil tiket oleh teknisi yang tersedia atau assign oleh koordinator teknisi.',
      suggestedPushNote: `[Manager] Unit sudah ${days} hr kerja di In Queue — mohon teknisi segera ambil & cek unit.`,
    }));
    return issues;
  }

  if (status === 'On Check') {
    const severity: IssueSeverity = days > 5 || (days >= 3 && t.unreadAdmin) ? 'critical' : days >= 2 || idleDays >= 2 ? 'attention' : 'watch';
    issues.push(makeIssue({
      ticket: t,
      division: 'TECH',
      category: 'TECH_DIAGNOSIS',
      severity,
      stageBusinessDays: days,
      maxExpectedBusinessDays: sla.maxExpectedBusinessDays,
      idleDays,
      ageDays,
      picName: techName,
      picEmail: techEmail,
      storeLabel,
      question: `Dipegang ${techName} di tahap On Check selama ${days} hr kerja${startStr} — apa kendala hingga belum ada hasil diagnosa?`,
      nextStep: 'Selesaikan diagnosa lalu submit hasil (Butuh Harga / Siap / Void).',
      suggestedPushNote: `[Manager] On Check sudah ${days} hr kerja belum ada hasil — mohon update kendala diagnosa.`,
    }));
    return issues;
  }

  if (status === 'Approved - Ready to Repair' || status === 'In Repair') {
    const severity: IssueSeverity = days > 3 ? 'critical' : days >= 2 || idleDays >= 2 ? 'attention' : 'watch';
    issues.push(makeIssue({
      ticket: t,
      division: 'TECH',
      category: 'TECH_REPAIR',
      severity,
      stageBusinessDays: days,
      maxExpectedBusinessDays: sla.maxExpectedBusinessDays,
      idleDays,
      ageDays,
      picName: techName,
      picEmail: techEmail,
      storeLabel,
      question: `Biaya sudah disetujui customer${startStr} (${days} hr kerja di ${status}) — kenapa pengerjaan oleh ${techName} belum selesai?`,
      nextStep: 'Lanjutkan & selesaikan pengerjaan unit atau laporkan jika ada part tambahan.',
      suggestedPushNote: `[Manager] Unit sudah ACC sejak ${days} hr kerja lalu — mohon update progres perbaikan.`,
    }));
    return issues;
  }

  if (status === 'Cancel Perbaikan') {
    const severity: IssueSeverity = days > 3 || idleDays >= 3 ? 'critical' : idleDays >= 1 ? 'attention' : 'watch';
    issues.push(makeIssue({
      ticket: t,
      division: 'TECH',
      category: 'TECH_CANCEL_REBUILD',
      severity,
      stageBusinessDays: days,
      maxExpectedBusinessDays: sla.maxExpectedBusinessDays,
      idleDays,
      ageDays,
      picName: techName,
      picEmail: techEmail,
      storeLabel,
      question: `Pembatalan servis masuk${startStr} (${days} hr kerja) — kenapa unit belum selesai dirakit ulang untuk dikembalikan ke customer?`,
      nextStep: 'Selesaikan pembongkaran/perakitan ulang lalu set selesai cancel.',
      suggestedPushNote: `[Manager] Cancel Perbaikan sudah ${days} hr kerja — mohon selesaikan rakit ulang unit.`,
    }));
    return issues;
  }

  return issues;
}

function evaluateAfterSalesIssues(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  t: Record<string, any> & { id: string },
  sla: ReturnType<typeof analyzeTicketSlaForAi>,
  idleDays: number,
  ageDays: number,
  storeLabel: string
): AreaManagerIssue[] {
  const issues: AreaManagerIssue[] = [];
  const status = String(t.status || '');
  const techName = String(t.agentName || '').trim() || '-';
  const startStr = sla.stageStartedAtWib ? ` sejak ${sla.stageStartedAtWib}` : '';
  const days = sla.stageBusinessDays;

  // 1. Eskalasi chat, Minta Staf, janji AI/Staff belum dieksekusi, atau chat belum dibalas
  const lastMsgClean = String(t.lastMessage || '').replace(/\s+/g, ' ').trim();
  const hasEscalatedChat =
    Boolean(t.humanRequested) ||
    Boolean(t.aiManagerEscalated && t.aiManagerDivision !== 'TECH') ||
    t.botLastIntent === 'escalate_human' ||
    (t.lastMessageSender !== 'admin' && UNFULFILLED_CHAT_SIGNAL_RE.test(lastMsgClean));

  if (hasAnyChatNotification(t) || hasEscalatedChat) {
    const humanWaiting = isTicketWaitingHumanReply(t);
    const botWaitingReview = isBotRepliedUnread(t);
    const lastMsg = lastMsgClean.slice(0, 85);
    const aiReason = String(t.aiManagerReason || '').trim();
    const isUrgentEsc =
      Boolean(t.humanRequested) ||
      Boolean(t.aiManagerEscalated) ||
      t.botLastIntent === 'escalate_human' ||
      (humanWaiting && (idleDays >= 1 || sla.isOverdue));

    const severity: IssueSeverity = isUrgentEsc
      ? 'critical'
      : humanWaiting || botWaitingReview
      ? 'attention'
      : 'watch';

    const replyBadge = getHumanReplyBadge(t);
    const waitInfo = replyBadge.requestedAtLabel
      ? ` (sejak ${replyBadge.requestedAtLabel} · ${replyBadge.elapsedShort} lalu)`
      : '';
    const questionText = aiReason
      ? `Eskalasi Chat AI Manager: ${aiReason}${waitInfo} — apakah permintaan ini sudah dikerjakan & dikabari ke customer?`
      : t.humanRequested
      ? `Customer meminta dijawab langsung oleh staf ("${String(t.humanRequestReason || lastMsg || 'Minta Staf')}")${waitInfo} — kenapa belum dibalas After Sales?`
      : hasEscalatedChat
      ? `Percakapan terakhir butuh koordinasi/tindakan After Sales ("${lastMsg || '-'}")${waitInfo} — sudah diproses di status tiket atau masih mengendap?`
      : botWaitingReview
      ? `Bot sudah membalas sementara ("${lastMsg || 'pesan customer'}")${waitInfo} — After Sales belum cek & konfirmasi tindak lanjut?`
      : `Pesan customer belum dibalas ("${lastMsg || 'menunggu respon'}")${waitInfo} — kenapa belum direspon oleh After Sales?`;

    issues.push(
      makeIssue({
        ticket: t,
        division: 'AFTER_SALES',
        category: 'AS_CHAT_PENDING',
        severity,
        stageBusinessDays: days,
        maxExpectedBusinessDays: sla.maxExpectedBusinessDays,
        idleDays,
        ageDays,
        picName: 'After Sales / CS',
        storeLabel,
        question: questionText,
        nextStep: 'Buka Chat Room / Tiket, eksekusi permintaan customer (kirim cabang / atur pickup / ACC) lalu balas customer.',
        suggestedPushNote: `[Manager] Eskalasi chat perlu tindakan After Sales: ${(aiReason || lastMsg || 'Cek chat customer').slice(0, 100)}`,
      })
    );
  }

  // 2. Diagnosa selesai · Butuh harga
  if (status === 'Waiting Pricing' || (status === 'Completed' && t.costStatus === 'Needs Pricing')) {
    const severity: IssueSeverity = days > 2 || idleDays >= 2 ? 'critical' : 'attention';
    issues.push(
      makeIssue({
        ticket: t,
        division: 'AFTER_SALES',
        category: 'AS_PRICING',
        severity,
        stageBusinessDays: days,
        maxExpectedBusinessDays: sla.maxExpectedBusinessDays,
        idleDays,
        ageDays,
        picName: 'After Sales',
        storeLabel,
        question: `Teknisi (${techName}) sudah selesai diagnosa${startStr} (${days} hr kerja) — kenapa estimasi harga belum diajukan ke customer?`,
        nextStep: 'Input biaya sparepart/jasa dan kirim penawaran ke customer.',
        suggestedPushNote: `[Manager] Diagnosa teknisi selesai ${days} hr kerja lalu — mohon segera ajukan biaya ke customer.`,
      })
    );
  }

  // 3. Menunggu ACC customer
  if (status === 'Waiting Approval' || (status === 'Completed' && t.costStatus === 'Awaiting Approval')) {
    const severity: IssueSeverity = idleDays >= 5 || days >= 4 ? 'critical' : idleDays >= 2 ? 'attention' : 'watch';
    issues.push(
      makeIssue({
        ticket: t,
        division: 'AFTER_SALES',
        category: 'AS_APPROVAL',
        severity,
        stageBusinessDays: days,
        maxExpectedBusinessDays: sla.maxExpectedBusinessDays,
        idleDays,
        ageDays,
        picName: 'After Sales',
        storeLabel,
        question: `Penawaran harga sudah dikirim${startStr} (${days} hr kerja) tanpa keputusan Setuju/Tolak — apakah customer sudah di-follow up ulang via WA?`,
        nextStep: 'Follow up keputusan biaya ke customer via Chat / WhatsApp.',
        suggestedPushNote: `[Manager] Tunggu ACC customer sudah ${idleDays} hari — mohon follow up ulang via WA.`,
      })
    );
  }

  // 4. Unit selesai mengendap di Completed / Void / Ready to Ship
  if (
    (['Completed', 'Void', 'Ready to Ship'].includes(status)) &&
    t.costStatus !== 'Needs Pricing' &&
    t.costStatus !== 'Awaiting Approval'
  ) {
    const isBranch = t.unitOrigin === 'CABANG' || (Boolean(t.location) && t.location !== 'PUSAT' && t.location !== 'SC_PIK');
    const severity: IssueSeverity =
      (status !== 'Ready to Ship' && days > 1) || idleDays >= 2 ? 'critical' : 'attention';
    const reasonText = isNoRepairOutcome(t) ? 'status Void / tanpa perbaikan' : 'unit sudah selesai diperbaiki';

    issues.push(
      makeIssue({
        ticket: t,
        division: 'AFTER_SALES',
        category: 'AS_READY_UNFULFILLED',
        severity,
        stageBusinessDays: days,
        maxExpectedBusinessDays: sla.maxExpectedBusinessDays,
        idleDays,
        ageDays,
        picName: isBranch ? `After Sales · ${storeLabel}` : 'After Sales',
        storeLabel,
        question: isBranch
          ? `${reasonText} di status ${status} selama ${idleDays} hari (${days} hr kerja) — kenapa belum dijadwalkan/dikirim ke cabang ${storeLabel}?`
          : `${reasonText} di status ${status} selama ${idleDays} hari (${days} hr kerja) — kenapa belum dipindah ke Siap Ambil / dikirim ke customer?`,
        nextStep: isBranch
          ? `Jadwalkan pengiriman ke ${storeLabel} atau konfirmasi resi kirim.`
          : 'Set Ready to Pickup / jadwalkan pengiriman & infokan ke customer.',
        suggestedPushNote: isBranch
          ? `[Manager] Unit selesai mengendap ${idleDays} hari — mohon proses kirim ke cabang ${storeLabel}.`
          : `[Manager] Unit selesai ${idleDays} hari di ${status} — mohon segera Set Ready / proses kirim.`,
      })
    );
  }

  // 5. Mengendap di Siap Ambil / Transit Cabang
  if (['Ready to Pickup', 'Arrived at Store', 'Shipped to Store', 'Shipped to Customer'].includes(status)) {
    const isTransit = status === 'Shipped to Store';
    const isCourierOut = status === 'Shipped to Customer';
    const severity: IssueSeverity =
      (isTransit && days > 3) || idleDays >= 30
        ? 'critical'
        : isTransit && days >= 2
        ? 'attention'
        : !isTransit && !isCourierOut && idleDays >= 5
        ? 'attention'
        : isCourierOut && idleDays >= 7
        ? 'attention'
        : 'watch';

    issues.push(
      makeIssue({
        ticket: t,
        division: 'AFTER_SALES',
        category: 'AS_STALE_PICKUP',
        severity,
        stageBusinessDays: days,
        maxExpectedBusinessDays: sla.maxExpectedBusinessDays,
        idleDays,
        ageDays,
        picName: isTransit || status === 'Arrived at Store' ? `Cabang ${storeLabel}` : 'After Sales / Front Desk',
        storeLabel,
        question: isTransit
          ? `Unit dikirim ke cabang ${storeLabel} sudah ${days} hr kerja belum dikonfirmasi tiba — apakah paket sudah diterima di toko?`
          : isCourierOut
          ? `Unit dikirim ke alamat customer sudah ${idleDays} hari — apakah sudah diterima & tiket bisa ditutup?`
          : `Unit siap diambil di ${storeLabel} sudah ${idleDays} hari belum diambil — customer sudah dihubungi ulang?`,
        nextStep: isTransit
          ? 'Minta konfirmasi cabang penerima (Sampai Toko).'
          : isCourierOut
          ? 'Cek status resi; jika sudah diterima, tutup tiket.'
          : 'Kirim reminder pengambilan ke customer (ingat batas 90 hari).',
        suggestedPushNote: isTransit
          ? `[Manager] Kiriman ke ${storeLabel} sudah ${days} hr kerja — mohon cek konfirmasi tiba di toko.`
          : `[Manager] Unit siap ambil mengendap ${idleDays} hari — mohon reminder ulang customer.`,
      })
    );
  }

  // 6. Inbound / Pra-Fisik tertahan
  if (['In Transit to Center', 'Awaiting Device'].includes(status)) {
    const isBranchTransit = status === 'In Transit to Center';
    const severity: IssueSeverity =
      (isBranchTransit && days > 3) || (!isBranchTransit && idleDays >= 14)
        ? 'critical'
        : isBranchTransit || idleDays >= 3
        ? 'attention'
        : 'watch';

    issues.push(
      makeIssue({
        ticket: t,
        division: 'AFTER_SALES',
        category: 'AS_INBOUND',
        severity,
        stageBusinessDays: days,
        maxExpectedBusinessDays: sla.maxExpectedBusinessDays,
        idleDays,
        ageDays,
        picName: isBranchTransit ? `Resepsionis / ${storeLabel}` : 'After Sales',
        storeLabel,
        question: isBranchTransit
          ? `Unit dikirim dari ${storeLabel} ke Pusat sudah ${days} hr kerja di In Transit — apakah unit sudah sampai meja resepsionis PIK?`
          : `Tiket Awaiting Device sudah ${idleDays} hari tanpa kedatangan unit — apakah customer jadi mengirim unit ke service center?`,
        nextStep: isBranchTransit
          ? 'Konfirmasi Terima Unit di Resepsionis agar masuk antrean In Queue.'
          : 'Tanyakan status pengiriman unit ke customer atau tutup jika batal.',
        suggestedPushNote: isBranchTransit
          ? `[Manager] Transit dari ${storeLabel} sudah ${days} hr kerja — mohon cek fisik di Resepsionis PIK.`
          : `[Manager] Tiket Awaiting Device ${idleDays} hari — mohon konfirmasi jadi kirim atau tutup.`,
      })
    );
  }

  return issues;
}

function summarizeDivision(issues: AreaManagerIssue[]): DivisionAuditSummary {
  const byCategory: Record<string, number> = {};
  let criticalCount = 0;
  let attentionCount = 0;
  let watchCount = 0;

  for (const item of issues) {
    byCategory[item.category] = (byCategory[item.category] || 0) + 1;
    if (item.severity === 'critical') criticalCount += 1;
    else if (item.severity === 'attention') attentionCount += 1;
    else watchCount += 1;
  }

  return {
    totalIssues: issues.length,
    criticalCount,
    attentionCount,
    watchCount,
    byCategory,
  };
}

/**
 * Menjalankan audit deterministik (0 token AI) atas seluruh tiket aktif dan membagi
 * temuan ke dua peran manajerial: Manager Teknisi dan Manager After Sales.
 */
export function auditTicketsForAreaManager(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  tickets: Array<Record<string, any> & { id: string }>,
  stores: Array<{ id: string; name?: string }> = [],
  nowMs = Date.now()
): AreaManagerAuditResult {
  const storesMap = new Map<string, string>();
  for (const s of stores) {
    if (s.id) storesMap.set(s.id, s.name || s.id);
  }

  const techIssues: AreaManagerIssue[] = [];
  const afterSalesIssues: AreaManagerIssue[] = [];

  for (const t of tickets) {
    const status = String(t.status || '');
    if (!status || DONE_CLOSED.has(status) || t.mergedIntoTicketId) continue;

    const sla = analyzeTicketSlaForAi(t, nowMs);
    const idleDays = getStageIdleDays(t, nowMs);
    const ageDays = getTicketAgeDays(t);
    const storeLabel = resolveStoreLabel(t, storesMap);

    const techItems = evaluateTechIssues(t, sla, idleDays, ageDays, storeLabel);
    techIssues.push(...techItems);

    const asIssues = evaluateAfterSalesIssues(t, sla, idleDays, ageDays, storeLabel);
    afterSalesIssues.push(...asIssues);
  }

  techIssues.sort((a, b) => b.severityScore - a.severityScore);
  afterSalesIssues.sort((a, b) => b.severityScore - a.severityScore);

  return {
    techIssues,
    afterSalesIssues,
    techSummary: summarizeDivision(techIssues),
    afterSalesSummary: summarizeDivision(afterSalesIssues),
  };
}
