import { FieldValue } from 'firebase-admin/firestore';
import { dbAdmin } from '@/lib/firebaseAdmin';
import { callAiJson, extractJsonObject, hasAiProviderConfigured } from '@/lib/bot/aiProvider';
import { buildHandoffSignal } from '@/lib/ticketHandoff';
import { analyzeTicketSlaForAi } from '@/lib/serviceSlaAnalysis';
import { isExplicitStaffRequest } from '@/lib/bot/consultationEngine';
import { hasOpenCustomerChat } from '@/lib/aiTimeoutGuard';
import type { ManagerDivision } from '@/lib/areaManagerAudit';

const PUSH_COOLDOWN_MS = 4 * 60 * 60 * 1000;
const DONE_STATUSES = new Set(['Closed', 'Cancelled']);

const CHAT_UNFULFILLED_RE =
  /\b(berkoordinasi dengan admin|admin\/?frontdesk|meneruskan permintaan ini ke tim|tim after sales kami|tidak\s*(ingin|mau)\s*trade\s*in|ambil\s*.*\bdi\s*toko\b|kapan\s*(saya|bisa)?\s*serah terima)\b/i;

function toMs(val: unknown): number {
  if (!val) return 0;
  if (typeof val === 'number') return Number.isFinite(val) ? val : 0;
  if (typeof val === 'object' && val !== null) {
    const o = val as { toMillis?: () => number; toDate?: () => Date; _seconds?: number; seconds?: number };
    if (typeof o.toMillis === 'function') return o.toMillis();
    if (typeof o.toDate === 'function') return o.toDate().getTime();
    if (typeof o._seconds === 'number') return o._seconds * 1000;
    if (typeof o.seconds === 'number') return o.seconds * 1000;
  }
  const ms = Date.parse(String(val));
  return Number.isNaN(ms) ? 0 : ms;
}

/**
 * Masking PII dasar sebelum teks chat dikirim ke LLM eksternal (no HP, email, PIN panjang)
 * supaya AI hanya melihat konteks keluhan/servis tanpa data kontak sensitif customer.
 */
export function redactPiiText(raw: string): string {
  return String(raw || '')
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[email]')
    .replace(/(?:\+?62|0)8[0-9\-\s]{7,13}/g, '[no-hp]')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 220);
}

export function buildTicketChatSignature(ticket: Record<string, unknown>): string {
  const lastMsgMs = toMs(ticket.lastCustomerMessageAt) || toMs(ticket.answeredAt) || toMs(ticket.updatedAt);
  return [
    lastMsgMs,
    String(ticket.lastMessageSender || '-'),
    String(ticket.status || '-'),
    String(ticket.costStatus || '-'),
    ticket.humanRequested ? 'H1' : 'H0',
    String(ticket.lastMessage || '').slice(0, 40),
  ].join('|');
}

interface ScannedTicketCandidate {
  id: string;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  ticket: Record<string, any>;
  chatSig: string;
  compactMessages: string[];
  openCustomerChat: boolean;
  slaOverdue: boolean;
  slaSummary: string | null;
}

interface AiScanDecision {
  ticketId: string;
  escalate: boolean;
  division: ManagerDivision;
  flipStaffMode: boolean;
  reason: string;
}

function ruleEvaluateChatCandidate(c: ScannedTicketCandidate): AiScanDecision {
  const t = c.ticket;
  const lastMsg = String(t.lastMessage || '');
  const joinedMsgs = c.compactMessages.join(' ');
  const explicitStaff = Boolean(t.humanRequested) || isExplicitStaffRequest(joinedMsgs);
  const botOrCustomerCoord =
    t.botLastIntent === 'escalate_human' ||
    CHAT_UNFULFILLED_RE.test(lastMsg) ||
    CHAT_UNFULFILLED_RE.test(joinedMsgs);

  if (explicitStaff) {
    return {
      ticketId: c.id,
      escalate: true,
      division: 'AFTER_SALES',
      flipStaffMode: true,
      reason: String(t.humanRequestReason || 'Customer meminta/menunggu balasan staf After Sales'),
    };
  }
  if (botOrCustomerCoord || Boolean(t.needsHumanReply) || Boolean(t.waitingReply)) {
    return {
      ticketId: c.id,
      escalate: true,
      division: c.slaOverdue && ['In Queue', 'On Check', 'In Repair', 'Approved - Ready to Repair'].includes(String(t.status))
        ? 'TECH'
        : 'AFTER_SALES',
      flipStaffMode: CHAT_UNFULFILLED_RE.test(joinedMsgs),
      reason: c.slaSummary || `Chat berisi permintaan/janji koordinasi belum selesai (${t.status})`,
    };
  }
  if (c.slaOverdue) {
    return {
      ticketId: c.id,
      escalate: true,
      division: ['In Queue', 'On Check', 'In Repair', 'Approved - Ready to Repair', 'Cancel Perbaikan'].includes(String(t.status))
        ? 'TECH'
        : 'AFTER_SALES',
      flipStaffMode: false,
      reason: c.slaSummary || `Status ${t.status} melewati batas hari kerja`,
    };
  }
  return {
    ticketId: c.id,
    escalate: false,
    division: 'AFTER_SALES',
    flipStaffMode: false,
    reason: '',
  };
}

export interface AutoScanResult {
  scanned: number;
  skippedUnchanged: number;
  escalatedCount: number;
  pushedCount: number;
  escalatedTickets: Array<{
    ticketId: string;
    productName: string;
    division: ManagerDivision;
    reason: string;
    pushed: boolean;
  }>;
  source: 'ai' | 'rules';
}

/**
 * Menandai eskalasi AI Manager pada sebuah tiket sudah ditangani / diselesaikan staf.
 */
export async function resolveAreaManagerEscalation(ticketId: string, actorName: string): Promise<boolean> {
  const ref = dbAdmin.collection('tickets').doc(ticketId);
  const snap = await ref.get();
  if (!snap.exists) return false;

  const t = snap.data() || {};
  const chatSig = buildTicketChatSignature(t);
  const now = FieldValue.serverTimestamp();

  const batch = dbAdmin.batch();
  batch.update(ref, {
    aiManagerEscalated: false,
    aiManagerResolvedAt: now,
    aiManagerResolvedBy: actorName,
    aiChatAuditSig: chatSig,
    humanRequested: false,
    humanRequestedAt: null,
    humanRequestReason: null,
    staffWaitSince: null,
    needsHumanReply: false,
    waitingReply: false,
    handoffUnreadForAdmin: false,
    handoffUnreadForTech: false,
    updatedAt: now,
  });
  batch.set(ref.collection('logs').doc(), {
    text: `Eskalasi Area Manager ditandai selesai oleh ${actorName}.`,
    createdAt: now,
  });
  await batch.commit();
  return true;
}

/**
 * AI Autopilot Scanner untuk menggantikan pengecekan manual satu-per-satu oleh manager.
 * - Hanya membaca tiket aktif yang chat/statusnya BERUBAH sejak scan terakhir (hemat token).
 * - Membaca chat terakhir (Customer, AI Bot, dan Staf) dibanding status & costStatus saat ini.
 * - Otomatis meng-eskalasi & mem-push PIC (dan membalik toggle ke Mode Staf bila perlu).
 */
export async function runAutonomousManagerChatScan(options?: {
  maxTickets?: number;
  brandFilter?: string;
  autoPush?: boolean;
  forceRescan?: boolean;
  triggeredBy?: string;
}): Promise<AutoScanResult> {
  const maxTickets = Math.min(Math.max(Number(options?.maxTickets) || 12, 1), 25);
  const brandFilter = options?.brandFilter && options.brandFilter !== 'All' ? options.brandFilter : null;
  const autoPush = options?.autoPush !== false;
  const forceRescan = Boolean(options?.forceRescan);
  const byName = String(options?.triggeredBy || 'AI Manager Autopilot');

  const activeSnap = await dbAdmin
    .collection('tickets')
    .where('status', 'not-in', ['Closed', 'Cancelled'])
    .limit(120)
    .get();

  const sortedDocs = activeSnap.docs
    .map(d => ({ id: d.id, ...d.data() } as Record<string, unknown> & { id: string }))
    .filter(t => !t.mergedIntoTicketId && !DONE_STATUSES.has(String(t.status || '')))
    .filter(t => !brandFilter || t.brand === brandFilter)
    .sort((a, b) => (toMs(b.updatedAt) || toMs(b.createdAt)) - (toMs(a.updatedAt) || toMs(a.createdAt)));

  const candidatesToScan: ScannedTicketCandidate[] = [];
  let skippedUnchanged = 0;

  for (const t of sortedDocs) {
    if (candidatesToScan.length >= maxTickets) break;
    const chatSig = buildTicketChatSignature(t);
    if (!forceRescan && t.aiChatAuditSig === chatSig) {
      skippedUnchanged += 1;
      continue;
    }

    const msgSnap = await dbAdmin
      .collection('tickets')
      .doc(t.id)
      .collection('messages')
      .orderBy('createdAt', 'desc')
      .limit(20)
      .get()
      .catch(() => null);

    const sla = analyzeTicketSlaForAi(t);
    if ((!msgSnap || msgSnap.empty) && !sla.isOverdue) {
      skippedUnchanged += 1;
      continue;
    }

    const chronological = (msgSnap?.docs || []).map(d => d.data() as Record<string, unknown>).reverse();
    const compactMessages = chronological
      .slice(-6)
      .map(m => {
        const role = m.isBot ? 'AI' : m.isSystem ? 'SYS' : m.isAdmin ? 'STAF' : 'CUST';
        return `[${role}] ${redactPiiText(String(m.text || m.message || ''))}`;
      })
      .filter(Boolean);

    candidatesToScan.push({
      id: t.id,
      ticket: t,
      chatSig,
      compactMessages,
      // Gagal baca chat = anggap ada, supaya pertanyaan pelanggan tidak hilang dari antrean.
      openCustomerChat: !msgSnap || hasOpenCustomerChat(chronological),
      slaOverdue: sla.isOverdue,
      slaSummary: sla.managerAlertSummaryId,
    });
  }

  if (candidatesToScan.length === 0) {
    return {
      scanned: 0,
      skippedUnchanged,
      escalatedCount: 0,
      pushedCount: 0,
      escalatedTickets: [],
      source: hasAiProviderConfigured() ? 'ai' : 'rules',
    };
  }

  const decisions = new Map<string, AiScanDecision>();
  let usedAi = false;

  if (hasAiProviderConfigured()) {
    const compactPayload = candidatesToScan.map(c => {
      const firstName = String(c.ticket.userName || 'Pelanggan').trim().split(/\s+/)[0];
      return {
        id: c.id,
        firstName,
        unit: String(c.ticket.productName || '-').slice(0, 50),
        status: String(c.ticket.status || '-'),
        costStatus: String(c.ticket.costStatus || '-'),
        isExchange: Boolean(c.ticket.isExchange),
        humanRequested: Boolean(c.ticket.humanRequested),
        slaOverdue: c.slaOverdue,
        msgs: c.compactMessages,
      };
    });

    const sysPrompt = `
PERAN: Kamu adalah AI Service Center Manager otomatis Bose & Breville Indonesia.
TUGAS: Audit chat terakhir (CUST, AI, STAF) dibanding STATUS tiket saat ini untuk menemukan tiket yang WAJIB DIESKALASI karena manager manusia tidak sempat memeriksa satu per satu.
WAJIB escalate=true JIKA ADA SALAH SATU:
1. CUST menyampaikan keputusan/permintaan tindakan nyata yang belum dijalankan (contoh: menolak trade-in & minta ambil unit di toko cabang, minta serah terima unit tukar baru, minta kirim/resi/cancel) tapi belum selesai ditangani staf.
2. AI atau STAF dalam chat berjanji "meneruskan ke After Sales", "berkoordinasi dengan admin/frontdesk", "akan kami cek/kabari", namun status/chat mandek dan CUST kembali bertanya atau belum terjawab tuntas.
3. CUST meminta dijawab staf manusia atau komplain (set flipStaffMode=true).
4. slaOverdue=true dengan pesan CUST menunggu update.
PRIVASI: Jangan tulis nomor HP/email/PIN di alasan.
`.trim();

    const userPrompt = [
      `DAFTAR TIKET (${compactPayload.length}):\n${JSON.stringify(compactPayload)}`,
      'Jawab HANYA JSON valid:',
      '{"results":[{"ticketId":"ID","escalate":boolean,"division":"AFTER_SALES|TECH","flipStaffMode":boolean,"reason":"alasan singkat <= 115 karakter bila escalate=true"}]}',
    ].join('\n\n');

    const aiOut = await callAiJson<{ results: AiScanDecision[] }>(
      sysPrompt,
      userPrompt,
      (raw) => {
        const obj = extractJsonObject<{ results?: Array<Record<string, unknown>> }>(raw);
        if (!obj || !Array.isArray(obj.results)) return null;
        return {
          results: obj.results.map(r => ({
            ticketId: String(r.ticketId || '').trim(),
            escalate: Boolean(r.escalate),
            division: r.division === 'TECH' ? 'TECH' : 'AFTER_SALES',
            flipStaffMode: Boolean(r.flipStaffMode),
            reason: String(r.reason || '').trim().slice(0, 140),
          })),
        };
      },
      { maxTokens: 780, temperature: 0.15, timeoutMs: 13000 }
    );

    if (aiOut && aiOut.results.length > 0) {
      usedAi = true;
      for (const r of aiOut.results) {
        if (r.ticketId) decisions.set(r.ticketId, r);
      }
    }
  }

  let escalatedCount = 0;
  let pushedCount = 0;
  const escalatedTickets: AutoScanResult['escalatedTickets'] = [];

  for (const c of candidatesToScan) {
    const decision = decisions.get(c.id) || ruleEvaluateChatCandidate(c);
    const ruleFallback = ruleEvaluateChatCandidate(c);
    const shouldEscalate = decision.escalate || ruleFallback.escalate;
    const division: ManagerDivision = decision.escalate ? decision.division : ruleFallback.division;
    const flipStaffMode = decision.flipStaffMode || ruleFallback.flipStaffMode;
    const reason = (decision.reason || ruleFallback.reason || 'Perlu tindak lanjut tim berdasarkan chat terakhir').slice(0, 140);

    const ref = dbAdmin.collection('tickets').doc(c.id);
    const now = FieldValue.serverTimestamp();
    const patch: Record<string, unknown> = {
      aiChatAuditSig: c.chatSig,
      aiChatAuditAt: now,
    };

    let didPush = false;
    if (c.slaOverdue) patch.aiManagerOverdueFlag = true;
    // Telat SLA tanpa chat pelanggan yang menggantung cukup di-push internal; antrean chat
    // ("Minta Staf" / "Wajib Dijawab") hanya untuk pelanggan yang memang menunggu balasan.
    if (shouldEscalate && (c.openCustomerChat || c.slaOverdue)) {
      escalatedCount += 1;
      if (c.openCustomerChat) {
        patch.aiManagerEscalated = true;
        patch.aiManagerEscalatedAt = now;
        patch.aiManagerDivision = division;
        patch.aiManagerReason = reason;
        patch.needsHumanReply = true;
        patch.waitingReply = true;
        patch.unreadAdmin = true;
      }
      if (c.openCustomerChat && flipStaffMode) {
        patch.humanRequested = true;
        if (!c.ticket.humanRequestedAt) patch.humanRequestedAt = now;
        if (!c.ticket.humanRequested) patch.staffWaitSince = now;
        patch.humanRequestReason = reason;
      }

      const lastPushMs = toMs(c.ticket.aiManagerLastPushAt);
      const canPushNow =
        autoPush &&
        (!lastPushMs || Date.now() - lastPushMs >= PUSH_COOLDOWN_MS || String(c.ticket.lastHandoffNote || '') !== reason);

      if (canPushNow) {
        didPush = true;
        pushedCount += 1;
        const target = division === 'TECH' ? 'TECH' : 'ADMIN';
        Object.assign(
          patch,
          buildHandoffSignal({
            target,
            byRole: 'ADMIN',
            byName,
            note: reason,
            timestampValue: now,
          })
        );
        patch.handoffUnreadForAdmin = true;
        patch.handoffUnreadForTech = target === 'TECH';
        patch.aiManagerLastPushAt = now;
        patch.updatedAt = now;
      }

      escalatedTickets.push({
        ticketId: c.id,
        productName: String(c.ticket.productName || c.id),
        division,
        reason,
        pushed: didPush,
      });
    }

    await ref.update(patch);

    if (didPush) {
      await ref.collection('logs').add({
        text: `${byName} (${division === 'TECH' ? 'Teknisi' : 'After Sales'}): ${reason}`,
        createdAt: now,
      });
      await ref.collection('internalMessages').add({
        text: `🤖 [AI Service Manager · Autopilot Eskalasi]\n${reason}`,
        senderId: 'ai-manager',
        senderName: 'AI Service Manager',
        senderRole: 'MANAGER',
        isAdmin: true,
        isAiManager: true,
        createdAt: now,
      });
    }
  }

  return {
    scanned: candidatesToScan.length,
    skippedUnchanged,
    escalatedCount,
    pushedCount,
    escalatedTickets,
    source: usedAi ? 'ai' : 'rules',
  };
}
