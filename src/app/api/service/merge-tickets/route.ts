import { NextResponse } from 'next/server';
import admin from 'firebase-admin';
import { dbAdmin, verifyAdminRequest } from '@/lib/firebaseAdmin';
import { customerMessageCount } from '@/lib/ticketChatCount';
import { canMergeTickets, mergeBlockers } from '@/lib/ticketMerge';

const SUBCOLLECTIONS = ['messages', 'internalMessages', 'logs'];
const BATCH_SIZE = 400;

// Salin riwayat dulu dengan ID tetap (aman kalau diulang setelah gagal di tengah), baru
// tiket sumber ditutup. Tiket sumber nggak dihapus — tetap jadi jejak di arsip.
async function copyHistory(source: FirebaseFirestore.DocumentReference, target: FirebaseFirestore.DocumentReference) {
  for (const name of SUBCOLLECTIONS) {
    const snap = await source.collection(name).get();
    for (let i = 0; i < snap.docs.length; i += BATCH_SIZE) {
      const batch = dbAdmin.batch();
      snap.docs.slice(i, i + BATCH_SIZE).forEach(d => {
        batch.set(target.collection(name).doc(`${source.id}_${d.id}`), { ...d.data(), mergedFromTicketId: source.id });
      });
      await batch.commit();
    }
  }
}

export async function POST(request: Request) {
  const staff = await verifyAdminRequest(request);
  if (!staff) return NextResponse.json({ error: 'Akses ditolak.' }, { status: 401 });

  const staffSnap = await dbAdmin.collection('users').doc(staff.uid).get();
  const staffData = staffSnap.data();
  if (!canMergeTickets({ role: staff.role, permissions: staffData?.permissions })) {
    return NextResponse.json({ error: 'Hanya modul Front Desk & CS yang boleh menggabungkan tiket.' }, { status: 403 });
  }

  const body = await request.json().catch(() => null);
  const sourceId = String(body?.sourceId || '').trim();
  const targetId = String(body?.targetId || '').trim();
  if (!sourceId || !targetId) return NextResponse.json({ error: 'Tiket wajib diisi.' }, { status: 400 });

  const sourceRef = dbAdmin.collection('tickets').doc(sourceId);
  const targetRef = dbAdmin.collection('tickets').doc(targetId);
  const byName = staffData?.fullName || staffData?.firstName || staffData?.email || 'Staf';

  const loadPair = async (get: (ref: FirebaseFirestore.DocumentReference) => Promise<FirebaseFirestore.DocumentSnapshot>) => {
    const [sourceSnap, targetSnap] = await Promise.all([get(sourceRef), get(targetRef)]);
    if (!sourceSnap.exists || !targetSnap.exists) throw new MergeRefused('Tiket tidak ditemukan.');
    const source: any = { id: sourceSnap.id, ...sourceSnap.data() };
    const target: any = { id: targetSnap.id, ...targetSnap.data() };
    const blockers = mergeBlockers(source, target);
    if (blockers.length > 0) throw new MergeRefused(blockers.join(' '));
    return { source, target };
  };

  try {
    await loadPair(ref => ref.get());
    // Dihitung sebelum disalin — PIN yang dipakai customer buat ngechat yang jadi PIN utama.
    const [sourceChats, targetChats] = await Promise.all([customerMessageCount(sourceRef), customerMessageCount(targetRef)]);
    const useSourcePin = sourceChats > targetChats;
    await copyHistory(sourceRef, targetRef);
    let finalPin = '';

    const { FieldValue } = admin.firestore;
    await dbAdmin.runTransaction(async (tx) => {
      const { source, target } = await loadPair(ref => tx.get(ref));
      const isRealUser = (uid: unknown) => typeof uid === 'string' && !!uid && !uid.startsWith('GUEST-');
      const viewers = [...(source.viewerUids || []), ...(isRealUser(source.userId) ? [source.userId] : [])];
      const keepPin = useSourcePin && source.trackingPin ? source.trackingPin : target.trackingPin;
      // PIN yang kalah tetap berlaku — mungkin sudah tercetak di surat atau terkirim lewat WA.
      const otherPins = [source.trackingPin, target.trackingPin].filter(pin => pin && pin !== keepPin);
      finalPin = keepPin;
      const targetEmailIsPlaceholder = !target.userEmail || String(target.userEmail).endsWith('.local');

      tx.update(targetRef, {
        mergedFrom: FieldValue.arrayUnion(sourceId),
        trackingPin: keepPin,
        ...(otherPins.length > 0 && { mergedPins: FieldValue.arrayUnion(...otherPins) }),
        ...(viewers.length > 0 && { viewerUids: FieldValue.arrayUnion(...viewers) }),
        ...(targetEmailIsPlaceholder && source.userEmail && { userEmail: source.userEmail }),
        ...(!target.phone && source.phone && { phone: source.phone }),
        ...(!isRealUser(target.userId) && isRealUser(source.userId) && { userId: source.userId }),
        unreadCustomer: true,
        lastMessage: 'Riwayat chat tiket sebelumnya digabungkan ke tiket ini.',
        updatedAt: FieldValue.serverTimestamp(),
      });
      // Status Cancelled biar hilang dari papan aktif; mergedIntoTicketId yang membedakannya
      // dari pembatalan beneran (nggak kena fee, aturan 90 hari, atau statistik batal).
      tx.update(sourceRef, {
        status: 'Cancelled',
        mergedIntoTicketId: targetId,
        mergedAt: FieldValue.serverTimestamp(),
        mergedByName: byName,
        updatedAt: FieldValue.serverTimestamp(),
      });
      tx.set(targetRef.collection('messages').doc(), {
        text: `ℹ️ Riwayat chat tiket ${sourceId} digabungkan ke tiket ini. Lanjutkan percakapan di sini, PIN Anda tetap bisa dipakai.`,
        senderId: 'system',
        senderName: 'System',
        isAdmin: true,
        createdAt: FieldValue.serverTimestamp(),
      });
      tx.set(targetRef.collection('logs').doc(), { text: `Tiket ${sourceId} digabung ke tiket ini oleh ${byName}.`, createdAt: FieldValue.serverTimestamp() });
      tx.set(sourceRef.collection('logs').doc(), { text: `Tiket ini digabung ke ${targetId} oleh ${byName}.`, createdAt: FieldValue.serverTimestamp() });
    });
    return NextResponse.json({ ok: true, targetId, pin: finalPin });
  } catch (err: any) {
    if (err instanceof MergeRefused) return NextResponse.json({ error: err.message }, { status: 409 });
    console.error('[/api/service/merge-tickets]', err?.message || err);
    return NextResponse.json({ error: 'Gagal menggabungkan tiket.' }, { status: 500 });
  }
}

class MergeRefused extends Error {}
