import admin from 'firebase-admin';
import { dbAdmin } from '@/lib/firebaseAdmin';
import { customerMessageCount } from '@/lib/ticketChatCount';
import { mergeBlockers, sameCustomer } from '@/lib/ticketMerge';

const SUBCOLLECTIONS = ['messages', 'internalMessages', 'logs'];
const BATCH_SIZE = 400;
const INACTIVE_STATUSES = new Set(['Closed', 'Cancelled']);
const PRE_PHYSICAL_STATUSES = new Set(['Consultation', 'Awaiting Device']);

export class MergeRefused extends Error {}

function cleanSn(val: unknown): string {
  const s = String(val || '').trim().toUpperCase();
  if (!s || s === '-' || s === 'NO-SN') return '';
  return s;
}

function cleanProduct(val: unknown): string {
  return String(val || '').trim().toLowerCase().replace(/\s+/g, ' ');
}

function cleanBrand(val: unknown): string {
  return String(val || '').trim().toLowerCase() === 'breville' ? 'Breville' : 'Bose';
}

async function copyHistory(
  source: FirebaseFirestore.DocumentReference,
  target: FirebaseFirestore.DocumentReference
) {
  for (const name of SUBCOLLECTIONS) {
    const snap = await source.collection(name).get();
    for (let i = 0; i < snap.docs.length; i += BATCH_SIZE) {
      const batch = dbAdmin.batch();
      snap.docs.slice(i, i + BATCH_SIZE).forEach((d) => {
        batch.set(target.collection(name).doc(`${source.id}_${d.id}`), {
          ...d.data(),
          mergedFromTicketId: source.id,
        });
      });
      await batch.commit();
    }
  }
}

export async function executeTicketMerge({
  sourceId,
  targetId,
  byName,
  isAiAuto = false,
  reasonNote,
}: {
  sourceId: string;
  targetId: string;
  byName: string;
  isAiAuto?: boolean;
  reasonNote?: string;
}): Promise<{ targetId: string; pin: string }> {
  const sourceRef = dbAdmin.collection('tickets').doc(sourceId);
  const targetRef = dbAdmin.collection('tickets').doc(targetId);

  const loadPair = async (
    get: (ref: FirebaseFirestore.DocumentReference) => Promise<FirebaseFirestore.DocumentSnapshot>
  ) => {
    const [sourceSnap, targetSnap] = await Promise.all([get(sourceRef), get(targetRef)]);
    if (!sourceSnap.exists || !targetSnap.exists) throw new MergeRefused('Tiket tidak ditemukan.');
    const source: Record<string, unknown> & { id: string } = { id: sourceSnap.id, ...(sourceSnap.data() as Record<string, unknown>) };
    const target: Record<string, unknown> & { id: string } = { id: targetSnap.id, ...(targetSnap.data() as Record<string, unknown>) };
    const blockers = mergeBlockers(source, target);
    if (blockers.length > 0) throw new MergeRefused(blockers.join(' '));
    return { source, target };
  };

  await loadPair((ref) => ref.get());
  const [sourceChats, targetChats] = await Promise.all([
    customerMessageCount(sourceRef),
    customerMessageCount(targetRef),
  ]);
  const useSourcePin = sourceChats > targetChats;
  await copyHistory(sourceRef, targetRef);

  let finalPin = '';
  const { FieldValue } = admin.firestore;

  await dbAdmin.runTransaction(async (tx) => {
    const { source, target } = await loadPair((ref) => tx.get(ref));
    const isRealUser = (uid: unknown): uid is string =>
      typeof uid === 'string' && !!uid && !uid.startsWith('GUEST-');
    const sourceViewers = Array.isArray(source.viewerUids) ? (source.viewerUids as string[]) : [];
    const viewers = [...sourceViewers, ...(isRealUser(source.userId) ? [source.userId] : [])];
    const sourcePin = String(source.trackingPin || '');
    const targetPin = String(target.trackingPin || '');
    const keepPin = useSourcePin && sourcePin ? sourcePin : targetPin;
    const otherPins = [sourcePin, targetPin].filter((pin) => pin && pin !== keepPin);
    finalPin = keepPin;
    const targetEmailIsPlaceholder = !target.userEmail || String(target.userEmail).endsWith('.local');

    tx.update(targetRef, {
      mergedFrom: FieldValue.arrayUnion(sourceId),
      trackingPin: keepPin,
      ...(otherPins.length > 0 && { mergedPins: FieldValue.arrayUnion(...otherPins) }),
      ...(viewers.length > 0 && { viewerUids: FieldValue.arrayUnion(...viewers) }),
      ...(targetEmailIsPlaceholder && source.userEmail && !String(source.userEmail).endsWith('.local')
        ? { userEmail: source.userEmail }
        : {}),
      ...(!target.phone && source.phone ? { phone: source.phone } : {}),
      ...(!isRealUser(target.userId) && isRealUser(source.userId) ? { userId: source.userId } : {}),
      unreadCustomer: true,
      lastMessage: 'Riwayat chat tiket sebelumnya digabungkan ke tiket ini.',
      updatedAt: FieldValue.serverTimestamp(),
    });

    tx.update(sourceRef, {
      status: 'Cancelled',
      mergedIntoTicketId: targetId,
      mergedAt: FieldValue.serverTimestamp(),
      mergedByName: byName,
      ...(isAiAuto ? { autoMergedByAi: true } : {}),
      updatedAt: FieldValue.serverTimestamp(),
    });

    const mergeLabel = isAiAuto
      ? `ℹ️ Tiket konsultasi ${sourceId} terdeteksi untuk unit yang sama dan otomatis digabungkan ke tiket aktif ${targetId}. Lanjutkan percakapan di sini, PIN lama & baru tetap berlaku.`
      : `ℹ️ Riwayat chat tiket ${sourceId} digabungkan ke tiket ini. Lanjutkan percakapan di sini, PIN Anda tetap bisa dipakai.`;

    tx.set(targetRef.collection('messages').doc(), {
      text: mergeLabel,
      senderId: 'system',
      senderName: 'System',
      isAdmin: true,
      isSystem: true,
      createdAt: FieldValue.serverTimestamp(),
    });

    if (isAiAuto) {
      tx.set(targetRef.collection('internalMessages').doc(), {
        text: `🤖 [AI Service Manager · Gabung Otomatis]\nTiket dobel ${sourceId} otomatis digabungkan ke tiket ini (${targetId}).${reasonNote ? `\nAlasan kecocokan: ${reasonNote}` : ''}`,
        senderId: 'ai-manager',
        senderName: 'AI Service Manager',
        senderRole: 'MANAGER',
        isAdmin: true,
        isAiManager: true,
        createdAt: FieldValue.serverTimestamp(),
      });
    }

    tx.set(targetRef.collection('logs').doc(), {
      text: `Tiket ${sourceId} digabung ke tiket ini oleh ${byName}${reasonNote ? ` (${reasonNote})` : ''}.`,
      createdAt: FieldValue.serverTimestamp(),
    });
    tx.set(sourceRef.collection('logs').doc(), {
      text: `Tiket ini digabung ke ${targetId} oleh ${byName}${reasonNote ? ` (${reasonNote})` : ''}.`,
      createdAt: FieldValue.serverTimestamp(),
    });
  });

  return { targetId, pin: finalPin };
}

/**
 * Menilai apakah pasangan (source -> target) 100% aman digabung otomatis oleh AI.
 * Prinsip ketat: JANGAN PERNAH menebak jika ada kemungkinan 2 unit berbeda atau ambigu.
 */
export function evaluateStrictAutoMergePair(
  source: Record<string, unknown> & { id: string },
  target: Record<string, unknown> & { id: string }
): { confident: boolean; reason?: string } {
  if (mergeBlockers(source, target).length > 0) return { confident: false };
  if (source.batchId && source.batchId === target.batchId) return { confident: false };
  if (source.trackingPin && source.trackingPin === target.trackingPin) return { confident: false };
  const notDupA = Array.isArray(source.notDuplicateOf) ? source.notDuplicateOf : [];
  const notDupB = Array.isArray(target.notDuplicateOf) ? target.notDuplicateOf : [];
  if (notDupA.includes(target.id) || notDupB.includes(source.id)) return { confident: false };
  if (source.handoverPrintedAt) return { confident: false };
  if (!sameCustomer(source, target)) return { confident: false };
  if (cleanBrand(source.brand) !== cleanBrand(target.brand)) return { confident: false };

  const snSource = cleanSn(source.serialNumber);
  const snTarget = cleanSn(target.serialNumber);
  if (snSource && snTarget && snSource !== snTarget) {
    // SN jelas berbeda -> unit fisik berbeda, DILARANG gabung.
    return { confident: false };
  }

  // Case 1: Kedua tiket punya SN identik -> pasti unit fisik yang sama.
  if (snSource && snTarget && snSource === snTarget) {
    return { confident: true, reason: `Customer sama & Serial Number identik (${snTarget})` };
  }

  // Case 2: Tiket sumber masih online pra-fisik (Consultation / Awaiting Device, bukan walk-in),
  // sedangkan tiket tujuan sudah walk-in / unit diterima fisik, dengan nama produk PERSIS sama.
  const sourceIsOnlinePrePhysical =
    PRE_PHYSICAL_STATUSES.has(String(source.status || '')) && source.origin !== 'walk_in';
  const targetIsPhysicallyReceived =
    target.origin === 'walk_in' || !PRE_PHYSICAL_STATUSES.has(String(target.status || ''));

  const prodSource = cleanProduct(source.productName);
  const prodTarget = cleanProduct(target.productName);
  if (
    sourceIsOnlinePrePhysical &&
    targetIsPhysicallyReceived &&
    prodSource &&
    prodTarget &&
    prodSource === prodTarget
  ) {
    return {
      confident: true,
      reason: `Customer sama, produk identik (${String(target.productName)}), tiket awal belum terima unit (${String(source.status)})`,
    };
  }

  return { confident: false };
}

/**
 * Mencari 1 pasangan duplikat yang 100% pasti untuk tiket `ticketId`.
 * Jika kandidat lebih dari 1 (ambigu) atau tidak yakin sama -> TIDAK menggabungkan.
 */
export async function tryAutoMergeTicket(
  ticketId: string,
  ticketData?: Record<string, unknown>
): Promise<{ merged: boolean; role?: 'source' | 'target'; sourceId?: string; targetId?: string; pin?: string; reason?: string }> {
  const snap = ticketData ? null : await dbAdmin.collection('tickets').doc(ticketId).get();
  const baseData = ticketData || (snap?.exists ? (snap.data() as Record<string, unknown>) : null);
  if (!baseData) return { merged: false, reason: 'not_found' };
  const current: Record<string, unknown> & { id: string } = { id: ticketId, ...baseData };

  if (INACTIVE_STATUSES.has(String(current.status || '')) || current.mergedIntoTicketId) {
    return { merged: false, reason: 'inactive_or_already_merged' };
  }

  const queries: Promise<FirebaseFirestore.QuerySnapshot>[] = [];
  const phone = String(current.phone || '').trim();
  const email = String(current.userEmail || '').trim().toLowerCase();
  if (phone) queries.push(dbAdmin.collection('tickets').where('phone', '==', phone).limit(20).get());
  if (email && !email.endsWith('.local')) {
    queries.push(dbAdmin.collection('tickets').where('userEmail', '==', email).limit(20).get());
  }
  if (queries.length === 0) return { merged: false, reason: 'no_customer_identifier' };

  const snaps = await Promise.all(queries);
  const candidateMap = new Map<string, Record<string, unknown> & { id: string }>();
  snaps.forEach((s) =>
    s.docs.forEach((d) => {
      if (d.id === ticketId) return;
      const data = d.data() as Record<string, unknown>;
      if (INACTIVE_STATUSES.has(String(data.status || '')) || data.mergedIntoTicketId) return;
      candidateMap.set(d.id, { id: d.id, ...data });
    })
  );

  const matches: Array<{ sourceId: string; targetId: string; role: 'source' | 'target'; reason: string }> = [];
  for (const other of candidateMap.values()) {
    // Cek current sebagai source (tiket online lama) -> other sebagai target (walk-in/diterima)
    const asSource = evaluateStrictAutoMergePair(current, other);
    if (asSource.confident && asSource.reason) {
      matches.push({ sourceId: current.id, targetId: other.id, role: 'source', reason: asSource.reason });
      continue;
    }
    // Cek other sebagai source (tiket online lama) -> current sebagai target (walk-in baru)
    const asTarget = evaluateStrictAutoMergePair(other, current);
    if (asTarget.confident && asTarget.reason) {
      matches.push({ sourceId: other.id, targetId: current.id, role: 'target', reason: asTarget.reason });
    }
  }

  // JANGAN PERNAH menebak kalau ada >1 kandidat cocok (mis. customer punya beberapa unit sama).
  if (matches.length !== 1) {
    return { merged: false, reason: matches.length > 1 ? 'ambiguous_multiple_candidates' : 'no_confident_match' };
  }

  const chosen = matches[0];
  try {
    const result = await executeTicketMerge({
      sourceId: chosen.sourceId,
      targetId: chosen.targetId,
      byName: 'AI Service Manager',
      isAiAuto: true,
      reasonNote: chosen.reason,
    });
    return {
      merged: true,
      role: chosen.role,
      sourceId: chosen.sourceId,
      targetId: chosen.targetId,
      pin: result.pin,
      reason: chosen.reason,
    };
  } catch (err) {
    if (err instanceof MergeRefused) {
      return { merged: false, reason: err.message };
    }
    throw err;
  }
}
