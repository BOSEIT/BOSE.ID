import { NextResponse } from 'next/server';
import { FieldValue, Timestamp } from 'firebase-admin/firestore';
import { dbAdmin, verifyAdminRequest } from '@/lib/firebaseAdmin';
import { callAiJson, extractJsonObject, hasAiProviderConfigured } from '@/lib/bot/aiProvider';
import { analyzeTicketSlaForAi } from '@/lib/serviceSlaAnalysis';
import { auditTicketsForAreaManager, WORKSHOP_LOAD_MODES, type ManagerDivision, type WorkshopLoadMode } from '@/lib/areaManagerAudit';
import { buildHandoffSignal } from '@/lib/ticketHandoff';
import { canManageAllTechArea } from '@/lib/serviceRoles';
import {
  redactPiiText,
  resolveAreaManagerEscalation,
  runAutonomousManagerChatScan,
} from '@/lib/aiManagerAutopilot';

export interface TicketInvestigationResult {
  directAnswer: string;
  suspectedBottleneck: string;
  hardQuestions: string[];
  recommendedAction: string;
  pushNoteDraft: string;
  targetTeam: 'TECH' | 'ADMIN';
}

export interface BoardAuditAiResult {
  headline: string;
  topBottlenecks: string[];
  questionsForTeam: Array<{ ticketId: string; target: string; question: string }>;
  immediatePlan: string[];
}

function formatWibShort(ts: unknown): string {
  if (!ts) return '-';
  let ms: number | null = null;
  if (typeof ts === 'object' && ts !== null) {
    const o = ts as { toMillis?: () => number; toDate?: () => Date; _seconds?: number; seconds?: number };
    if (typeof o.toMillis === 'function') ms = o.toMillis();
    else if (typeof o.toDate === 'function') ms = o.toDate().getTime();
    else if (typeof o._seconds === 'number') ms = o._seconds * 1000;
    else if (typeof o.seconds === 'number') ms = o.seconds * 1000;
  } else {
    const parsed = Date.parse(String(ts));
    if (!Number.isNaN(parsed)) ms = parsed;
  }
  if (!ms) return '-';
  return new Intl.DateTimeFormat('id-ID', {
    timeZone: 'Asia/Jakarta',
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(ms));
}

function buildRuleFallbackInvestigation(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  ticket: Record<string, any> & { id: string },
  division: ManagerDivision
): TicketInvestigationResult {
  const audit = auditTicketsForAreaManager([ticket], []);
  const match = (division === 'TECH' ? audit.techIssues : audit.afterSalesIssues)[0];
  const targetTeam: 'TECH' | 'ADMIN' = division === 'TECH' ? 'TECH' : 'ADMIN';

  if (match) {
    return {
      directAnswer: match.question,
      suspectedBottleneck: `${match.categoryLabel} (${match.picName})`,
      hardQuestions: [
        match.question,
        `Status saat ini sudah berjalan ${match.stageBusinessDays} hari kerja (${match.idleDays} hari tanpa pergerakan) — apa kendala pastinya?`,
      ],
      recommendedAction: match.nextStep,
      pushNoteDraft: match.suggestedPushNote,
      targetTeam,
    };
  }

  return {
    directAnswer: `Tiket #${ticket.id} saat ini berstatus ${ticket.status || '-'} dan masih dalam batas wajar divisi ${division === 'TECH' ? 'Teknisi' : 'After Sales'}.`,
    suspectedBottleneck: 'Dalam batas normal / tidak ada blocker terdeteksi',
    hardQuestions: [
      `Kapan estimasi langkah berikutnya untuk status ${ticket.status || '-'} dijalankan?`,
    ],
    recommendedAction: 'Pantau progres sesuai jadwal SLA berjalan.',
    pushNoteDraft: `[Manager] Mohon update progres tiket #${ticket.id} (${ticket.productName || 'unit'}).`,
    targetTeam,
  };
}

async function handleInvestigateTicket(body: Record<string, unknown>) {
  const ticketId = String(body.ticketId || '').trim();
  const division: ManagerDivision = body.division === 'TECH' ? 'TECH' : 'AFTER_SALES';
  const customQuestion = String(body.question || '').trim().slice(0, 300);

  if (!ticketId) {
    return NextResponse.json({ error: 'ticketId wajib diisi.' }, { status: 400 });
  }

  const ticketRef = dbAdmin.collection('tickets').doc(ticketId);
  const [ticketSnap, msgSnap, logSnap] = await Promise.all([
    ticketRef.get(),
    ticketRef.collection('messages').orderBy('createdAt', 'desc').limit(10).get().catch(() => null),
    ticketRef.collection('logs').orderBy('createdAt', 'desc').limit(10).get().catch(() => null),
  ]);

  if (!ticketSnap.exists) {
    return NextResponse.json({ error: 'Tiket tidak ditemukan.' }, { status: 404 });
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const ticket: Record<string, any> & { id: string } = { id: ticketSnap.id, ...(ticketSnap.data() || {}) };
  const sla = analyzeTicketSlaForAi(ticket);
  const fallback = buildRuleFallbackInvestigation(ticket, division);

  if (!hasAiProviderConfigured()) {
    return NextResponse.json({ ok: true, source: 'rules', investigation: fallback });
  }

  const messages = (msgSnap?.docs || [])
    .map(d => d.data() as Record<string, unknown>)
    .reverse()
    .map(m => `[${formatWibShort(m.createdAt)} · ${m.isBot ? 'BOT' : m.isAdmin ? 'STAFF' : m.isSystem ? 'SYSTEM' : 'CUSTOMER'}] ${redactPiiText(String(m.text || m.message || '').replace(/\s+/g, ' ')).slice(0, 180)}`)
    .filter(Boolean);

  const logs = (logSnap?.docs || [])
    .map(d => d.data() as Record<string, unknown>)
    .reverse()
    .map(l => `[${formatWibShort(l.createdAt)}] ${redactPiiText(String(l.text || l.message || l.action || '').replace(/\s+/g, ' ')).slice(0, 180)}`)
    .filter(Boolean);

  const facts = {
    ticketId: ticket.id,
    brand: ticket.brand || 'Bose',
    productName: ticket.productName || '-',
    customerFirstName: String(ticket.userName || 'Pelanggan').trim().split(/\s+/)[0],
    status: ticket.status || '-',
    costStatus: ticket.costStatus || '-',
    isPriority: Boolean(ticket.isPriority),
    assignedTech: ticket.agentName || 'Belum ada',
    location: ticket.location || ticket.unitOrigin || 'PUSAT',
    createdAtWib: sla.createdAtWib,
    stageStartedAtWib: sla.stageStartedAtWib,
    stageBusinessDays: sla.stageBusinessDays,
    maxExpectedBusinessDays: sla.maxExpectedBusinessDays,
    isOverdue: sla.isOverdue,
    unreadAdmin: Boolean(ticket.unreadAdmin),
    waitingReply: Boolean(ticket.waitingReply),
    humanRequested: Boolean(ticket.humanRequested),
    partApprovalPending: Boolean(ticket.partApprovalPending),
    manualPendingPart: Boolean(ticket.manualPendingPart),
    manualPendingPartNote: ticket.manualPendingPartNote || undefined,
    techNotes: ticket.techNotes ? redactPiiText(String(ticket.techNotes)).slice(0, 220) : undefined,
    lastHandoffNote: ticket.lastHandoffNote ? redactPiiText(String(ticket.lastHandoffNote)) : undefined,
  };

  const roleDesc =
    division === 'TECH'
      ? 'Manager Teknisi Workshop (mengawasi antrean In Queue, diagnosa On Check, ketersediaan sparepart, pengerjaan teknisi, dan rakit ulang cancel).'
      : 'Manager After Sales & Koordinasi Customer (mengawasi respon chat customer, pengajuan harga Waiting Pricing, follow-up ACC, kesiapan kirim/cabang, dan unit siap ambil mengendap).';

  const systemPrompt = `
PERAN: Kamu adalah ${roleDesc} di Bose & Breville Service Center Indonesia.
TUGAS: Jangan hanya merangkum pasif. Bersikaplah kritis, faktual, dan profesional untuk MEMPERTANYAKAN kenapa tiket ini belum diproses / mandek berdasarkan DATA LIVE, LOG, dan CHAT.
ATURAN:
- Selalu sebut fakta tanggal/durasi/PIC yang nyata dari data. Jangan mengarang fakta yang tidak ada.
- Jika memang salah satu pihak menahan alur (misal diagnosa selesai tapi After Sales belum input harga, atau In Queue > 7 hari kerja belum diambil teknisi, atau customer sudah tanya update tapi belum dibalas manusia), tegaskan dengan sopan tapi lugas.
- Semua kalimat dalam Bahasa Indonesia profesional gaya Bose (ringkas, tajam, siap ditindaklanjuti).
`.trim();

  const userPrompt = [
    `DIVISI PENGAWASAN: ${division === 'TECH' ? 'Manager Teknisi' : 'Manager After Sales'}`,
    `PERTANYAAN ATASAN: "${customQuestion || 'Kenapa tiket ini belum diproses / masih tertahan, apa akar masalahnya, dan apa yang harus dipertanyakan ke PIC?'}"`,
    `DATA TIKET:\n${JSON.stringify(facts)}`,
    logs.length > 0 ? `LOG AKTIVITAS TERAKHIR:\n${logs.join('\n')}` : 'LOG AKTIVITAS: belum ada catatan log.',
    messages.length > 0 ? `CHAT TERAKHIR:\n${messages.join('\n')}` : 'CHAT TERAKHIR: tidak ada pesan.',
    `TARGET TEGURAN YANG DISARANKAN: ${division === 'TECH' ? 'TECH' : 'ADMIN'}`,
    'Balas HANYA JSON valid tanpa markdown:',
    '{"directAnswer":"jawaban lugas 2-3 kalimat menjawab pertanyaan atasan","suspectedBottleneck":"frasa pendek akar masalah","hardQuestions":["pertanyaan tajam 1 ke PIC","pertanyaan tajam 2 ke PIC"],"recommendedAction":"1 langkah konkret sekarang","pushNoteDraft":"draft teguran <= 135 karakter diawali [Manager]","targetTeam":"TECH|ADMIN"}',
  ].join('\n\n');

  const parsed = await callAiJson<TicketInvestigationResult>(
    systemPrompt,
    userPrompt,
    (raw) => {
      const obj = extractJsonObject<Record<string, unknown>>(raw);
      if (!obj || !obj.directAnswer) return null;
      const hardQuestions = Array.isArray(obj.hardQuestions)
        ? obj.hardQuestions.map(q => String(q || '').trim()).filter(Boolean).slice(0, 3)
        : fallback.hardQuestions;
      return {
        directAnswer: String(obj.directAnswer).trim(),
        suspectedBottleneck: String(obj.suspectedBottleneck || fallback.suspectedBottleneck).trim(),
        hardQuestions: hardQuestions.length > 0 ? hardQuestions : fallback.hardQuestions,
        recommendedAction: String(obj.recommendedAction || fallback.recommendedAction).trim(),
        pushNoteDraft: String(obj.pushNoteDraft || fallback.pushNoteDraft).trim().slice(0, 140),
        targetTeam: obj.targetTeam === 'TECH' || obj.targetTeam === 'ADMIN' ? obj.targetTeam : fallback.targetTeam,
      };
    },
    { maxTokens: 520, temperature: 0.2, timeoutMs: 11000 }
  );

  return NextResponse.json({
    ok: true,
    source: parsed ? 'ai' : 'rules',
    investigation: parsed || fallback,
  });
}

async function handleBoardAuditSummary(body: Record<string, unknown>) {
  const division: ManagerDivision = body.division === 'TECH' ? 'TECH' : 'AFTER_SALES';
  const focusQuestion = String(body.focusQuestion || '').trim().slice(0, 300);
  const summaryCounts = body.summaryCounts && typeof body.summaryCounts === 'object' ? body.summaryCounts : {};
  const topItems = Array.isArray(body.topItems) ? body.topItems.slice(0, 12) : [];

  const fallback: BoardAuditAiResult = {
    headline:
      topItems.length === 0
        ? `Tidak ada bottleneck kritis di area ${division === 'TECH' ? 'Teknisi' : 'After Sales'} saat ini.`
        : `${topItems.length} tiket teratas perlu ditanyakan progresnya kepada tim ${division === 'TECH' ? 'Teknisi' : 'After Sales'}.`,
    topBottlenecks: topItems.slice(0, 3).map((item: Record<string, unknown>) =>
      `${String(item.ticketId || '-')}: ${String(item.question || item.categoryLabel || 'Mandek')}`
    ),
    questionsForTeam: topItems.slice(0, 4).map((item: Record<string, unknown>) => ({
      ticketId: String(item.ticketId || ''),
      target: String(item.picName || (division === 'TECH' ? 'Teknisi' : 'After Sales')),
      question: String(item.question || 'Mohon update kendala proses tiket ini.'),
    })),
    immediatePlan: [
      division === 'TECH'
        ? 'Prioritaskan tiket lewat SLA dan antrean terlama untuk segera diambil teknisi.'
        : 'Balas seluruh pesan customer tertunda lalu selesaikan input harga & jadwal kirim yang mengendap.',
    ],
  };

  if (!hasAiProviderConfigured() || topItems.length === 0) {
    return NextResponse.json({ ok: true, source: 'rules', audit: fallback });
  }

  const systemPrompt = `
PERAN: Kamu adalah asisten manajer operasional senior di Bose & Breville Service Center.
KONTEKS KAPASITAS NYATA: Bengkel menangani ~400 tiket/bulan dengan total 3 teknisi Bose + 2 teknisi Breville. Jangan pernah menganggap semua tiket antrean normal sebagai kesalahan — fokus ONLY pada konsen yang benar-benar mendesak (chat/minta staf nyangkut, diagnosa/unit selesai mengendap di After Sales, garansi/prioritas kesalip, atau unit yang mandek melebihi batas beban).
TUGAS: Berikan arahan eksekutif yang realistis, singkat, dan langsung menunjuk tiket mana yang paling perlu disentuh dulu.
`.trim();

  const capacityBlock = body.capacityContext ? `KAPASITAS REAL TIM:\n${JSON.stringify(body.capacityContext)}` : '';
  const userPrompt = [
    `PERTANYAAN MANAGER: "${focusQuestion || 'Dengan kapasitas 3 teknisi Bose & 2 Breville, mana 3-5 konsen paling penting yang wajib dibereskan duluan?'}"`,
    capacityBlock,
    `RINGKASAN KONSEN:\n${JSON.stringify(summaryCounts)}`,
    `TOP KONSEN TERATAS (MAKS 12):\n${JSON.stringify(topItems)}`,
    'Balas HANYA JSON valid:',
    '{"headline":"1 kalimat kesimpulan realistis & padat","topBottlenecks":["konsen utama 1","konsen utama 2","konsen utama 3"],"questionsForTeam":[{"ticketId":"ID","target":"PIC/Tim","question":"pertanyaan/tindakan konkret"}],"immediatePlan":["prioritas kerja 1","prioritas kerja 2"]}',
  ].filter(Boolean).join('\n\n');

  const parsed = await callAiJson<BoardAuditAiResult>(
    systemPrompt,
    userPrompt,
    (raw) => {
      const obj = extractJsonObject<Record<string, unknown>>(raw);
      if (!obj || !obj.headline) return null;
      return {
        headline: String(obj.headline).trim(),
        topBottlenecks: Array.isArray(obj.topBottlenecks)
          ? obj.topBottlenecks.map(x => String(x || '').trim()).filter(Boolean).slice(0, 4)
          : fallback.topBottlenecks,
        questionsForTeam: Array.isArray(obj.questionsForTeam)
          ? obj.questionsForTeam
              .map((q: Record<string, unknown>) => ({
                ticketId: String(q?.ticketId || '').trim(),
                target: String(q?.target || '').trim(),
                question: String(q?.question || '').trim(),
              }))
              .filter(q => q.ticketId && q.question)
              .slice(0, 5)
          : fallback.questionsForTeam,
        immediatePlan: Array.isArray(obj.immediatePlan)
          ? obj.immediatePlan.map(x => String(x || '').trim()).filter(Boolean).slice(0, 4)
          : fallback.immediatePlan,
      };
    },
    { maxTokens: 560, temperature: 0.2, timeoutMs: 11000 }
  );

  return NextResponse.json({
    ok: true,
    source: parsed ? 'ai' : 'rules',
    audit: parsed || fallback,
  });
}

async function handlePushPic(
  body: Record<string, unknown>,
  staff: { uid: string; role: string }
) {
  const staffDoc = await dbAdmin.collection('users').doc(staff.uid).get().catch(() => null);
  const staffData = staffDoc?.data() as { permissions?: Record<string, boolean>; fullName?: string; firstName?: string; email?: string } | undefined;
  if (staffData?.permissions?.frontliner) {
    return NextResponse.json({ error: 'Akun Frontliner tidak dapat mengirim teguran.' }, { status: 403 });
  }
  const ticketId = String(body.ticketId || '').trim();
  const target: 'TECH' | 'ADMIN' = body.target === 'TECH' ? 'TECH' : 'ADMIN';
  const note = String(body.note || '').trim().slice(0, 160);
  if (!ticketId || !note) {
    return NextResponse.json({ error: 'ticketId dan note wajib diisi.' }, { status: 400 });
  }

  const ticketRef = dbAdmin.collection('tickets').doc(ticketId);
  const snap = await ticketRef.get();
  if (!snap.exists) {
    return NextResponse.json({ error: 'Tiket tidak ditemukan.' }, { status: 404 });
  }

  const staffName = staffData?.fullName || staffData?.firstName || staffData?.email || 'Area Manager';
  const batch = dbAdmin.batch();
  batch.update(ticketRef, {
    // Jejak push manusia untuk memantau hasilnya (field handoff bisa tertimpa aktivitas lain).
    managerPush: { atMs: Date.now(), target, by: staffName, statusAtPush: String(snap.data()?.status || '') },
    ...buildHandoffSignal({
      target,
      byRole: 'ADMIN',
      byName: `Manager · ${staffName}`,
      note,
      timestampValue: FieldValue.serverTimestamp(),
    }),
    updatedAt: FieldValue.serverTimestamp(),
  });
  batch.set(ticketRef.collection('logs').doc(), {
    text: `Teguran / Push Area Manager (${target === 'TECH' ? 'ke Teknisi' : 'ke After Sales'}): "${note}" — oleh ${staffName}`,
    createdAt: FieldValue.serverTimestamp(),
  });
  await batch.commit();

  return NextResponse.json({ ok: true, ticketId, target, note });
}

export async function POST(request: Request) {
  const staff = await verifyAdminRequest(request);
  if (!staff) {
    return NextResponse.json({ error: 'Tidak diizinkan.' }, { status: 401 });
  }

  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) {
    return NextResponse.json({ error: 'Payload tidak valid.' }, { status: 400 });
  }

  const action = String(body.action || 'investigate');
  if (action === 'investigate') return handleInvestigateTicket(body);
  if (action === 'audit_summary') return handleBoardAuditSummary(body);
  if (action === 'push_pic') return handlePushPic(body, staff);

  if (action === 'auto_scan_chats') {
    const staffDoc = await dbAdmin.collection('users').doc(staff.uid).get().catch(() => null);
    const staffData = staffDoc?.data() as { permissions?: Record<string, boolean>; fullName?: string; firstName?: string; email?: string } | undefined;
    if (staffData?.permissions?.frontliner) {
      return NextResponse.json({ error: 'Akun Frontliner tidak dapat menjalankan eskalasi otomatis.' }, { status: 403 });
    }
    const actor = staffData?.fullName || staffData?.firstName || staffData?.email || 'Area Manager';
    const summary = await runAutonomousManagerChatScan({
      maxTickets: Number(body.maxTickets) || 12,
      autoPush: body.autoPush !== false,
      brandFilter: String(body.brandFilter || 'All'),
      triggeredBy: `AI Manager · ${actor}`,
    });
    return NextResponse.json({ ok: true, ...summary });
  }

  if (action === 'resolve_escalation') {
    const ticketId = String(body.ticketId || '').trim();
    if (!ticketId) return NextResponse.json({ error: 'ticketId wajib diisi.' }, { status: 400 });
    const staffDoc = await dbAdmin.collection('users').doc(staff.uid).get().catch(() => null);
    const staffData = staffDoc?.data() as { permissions?: Record<string, boolean>; fullName?: string; firstName?: string; email?: string } | undefined;
    if (staffData?.permissions?.frontliner) {
      return NextResponse.json({ error: 'Akun Frontliner tidak dapat menyelesaikan eskalasi.' }, { status: 403 });
    }
    const actor = staffData?.fullName || staffData?.firstName || staffData?.email || 'Area Manager';
    const resolved = await resolveAreaManagerEscalation(ticketId, actor);
    if (!resolved) return NextResponse.json({ error: 'Tiket tidak ditemukan.' }, { status: 404 });
    return NextResponse.json({ ok: true, ticketId });
  }

  if (action === 'snooze_concern') {
    const ticketId = String(body.ticketId || '').trim();
    const days = Math.min(Math.max(Number(body.days) || 0, 0), 30);
    const reason = String(body.reason || '').trim().slice(0, 140);
    if (!ticketId) return NextResponse.json({ error: 'ticketId wajib diisi.' }, { status: 400 });
    const staffDoc = await dbAdmin.collection('users').doc(staff.uid).get().catch(() => null);
    const staffData = staffDoc?.data() as { permissions?: Record<string, boolean>; fullName?: string; firstName?: string; email?: string } | undefined;
    if (staffData?.permissions?.frontliner) {
      return NextResponse.json({ error: 'Akun Frontliner tidak dapat menunda konsen.' }, { status: 403 });
    }
    const actor = staffData?.fullName || staffData?.firstName || staffData?.email || 'Manager';
    const ref = dbAdmin.collection('tickets').doc(ticketId);
    const snap = await ref.get();
    if (!snap.exists) return NextResponse.json({ error: 'Tiket tidak ditemukan.' }, { status: 404 });

    const untilMs = days > 0 ? Date.now() + days * 24 * 60 * 60 * 1000 : 0;
    await ref.update({
      areaManagerSnoozedUntil: days > 0 ? Timestamp.fromMillis(untilMs) : null,
      areaManagerSnoozeReason: days > 0 ? (reason || `Ditunda ${days} hari — antrean/proses wajar`) : null,
      areaManagerSnoozedBy: days > 0 ? actor : null,
    });
    await ref.collection('logs').add({
      text: days > 0
        ? `Area Manager (${actor}) menunda konsen ${days} hari${reason ? `: ${reason}` : ''}.`
        : `Area Manager (${actor}) mengaktifkan kembali pantauan konsen tiket ini.`,
      createdAt: FieldValue.serverTimestamp(),
    });
    return NextResponse.json({ ok: true, ticketId, days, untilMs });
  }

  if (action === 'set_load_mode') {
    const mode = String(body.mode || 'busy') as WorkshopLoadMode;
    if (!(mode in WORKSHOP_LOAD_MODES)) {
      return NextResponse.json({ error: 'Mode beban tidak valid.' }, { status: 400 });
    }
    const staffDoc = await dbAdmin.collection('users').doc(staff.uid).get().catch(() => null);
    const staffData = staffDoc?.data() as { role?: string; permissions?: Record<string, boolean>; fullName?: string; email?: string } | undefined;
    if (!canManageAllTechArea({ role: staffData?.role || staff.role, permissions: staffData?.permissions })) {
      return NextResponse.json({ error: 'Hanya Admin / Supervisor Area Manager yang dapat mengubah mode beban.' }, { status: 403 });
    }
    const changedBy = staffData?.fullName || staffData?.email || 'Admin';
    await dbAdmin.collection('settings').doc('area_manager').set(
      {
        loadMode: mode,
        history: FieldValue.arrayUnion({ mode, by: changedBy, atMs: Date.now() }),
        updatedBy: changedBy,
        updatedAt: FieldValue.serverTimestamp(),
      },
      { merge: true }
    );
    return NextResponse.json({ ok: true, loadMode: mode });
  }

  if (action === 'assign_tech') {
    const ticketId = String(body.ticketId || '').trim();
    const targetEmail = String(body.agentEmail || '').trim();
    const targetName = String(body.agentName || '').trim();
    if (!ticketId || !targetEmail) {
      return NextResponse.json({ error: 'ticketId dan agentEmail wajib diisi.' }, { status: 400 });
    }
    const staffDoc = await dbAdmin.collection('users').doc(staff.uid).get().catch(() => null);
    const staffData = staffDoc?.data() as { role?: string; permissions?: Record<string, boolean>; fullName?: string; email?: string } | undefined;
    if (!canManageAllTechArea({ role: staffData?.role || staff.role, permissions: staffData?.permissions })) {
      return NextResponse.json({ error: 'Hanya Admin / Supervisor yang dapat membagi tiket teknisi.' }, { status: 403 });
    }
    const ref = dbAdmin.collection('tickets').doc(ticketId);
    const snap = await ref.get();
    if (!snap.exists) return NextResponse.json({ error: 'Tiket tidak ditemukan.' }, { status: 404 });
    const data = snap.data() || {};
    const actor = staffData?.fullName || staffData?.email || 'Manager';
    const nextStatus = data.status === 'In Queue' ? 'On Check' : String(data.status || 'On Check');
    const techLabel = targetName || targetEmail.split('@')[0];

    await ref.update({
      agentEmail: targetEmail,
      agentName: techLabel,
      status: nextStatus,
      ...(data.status === 'In Queue'
        ? {
            firstQueuedAt: data.firstQueuedAt || data.techQueuedAt || data.deviceArrivedAt || data.inQueueAt || FieldValue.serverTimestamp(),
            assignedAt: FieldValue.serverTimestamp(),
          }
        : {}),
      ...buildHandoffSignal({
        target: 'TECH',
        byRole: 'ADMIN',
        byName: actor,
        note: `Ditugaskan ke ${techLabel} lewat Area Manager`,
        timestampValue: FieldValue.serverTimestamp(),
      }),
      updatedAt: FieldValue.serverTimestamp(),
    });
    await ref.collection('logs').add({
      text: `Area Manager (${actor}) menugaskan tiket ke teknisi ${techLabel}.`,
      createdAt: FieldValue.serverTimestamp(),
    });
    return NextResponse.json({ ok: true, ticketId, agentEmail: targetEmail, agentName: techLabel, status: nextStatus });
  }

  return NextResponse.json({ error: 'Action tidak dikenali.' }, { status: 400 });
}
