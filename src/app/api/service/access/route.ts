import { NextResponse } from 'next/server';
import admin from 'firebase-admin';
import { dbAdmin, verifyFirebaseToken } from '@/lib/firebaseAdmin';
import { pinMatches } from '@/lib/serviceTicketAuth';

// POST /api/service/access
// Body: { ticketIds: string[], pin: string } + header Authorization: Bearer <idToken>
//
// Dokumen tiket nggak lagi bisa di-get publik (dulu `allow get: if true` → siapa pun
// yang nebak ID urut kayak BS1026001 bisa baca trackingPin-nya). Pelanggan yang buka
// lewat PIN (sering tanpa akun / sesi anonymous di HP) didaftarkan dulu UID sesinya ke
// `viewerUids` di sini setelah PIN-nya dicek server-side — habis itu onSnapshot tiket,
// chat (messages) & logs di client lolos firestore.rules seperti biasa.
const MAX_TICKETS = 20;

export async function POST(request: Request) {
  const user = await verifyFirebaseToken(request);
  if (!user) {
    return NextResponse.json({ error: 'Sesi tidak valid' }, { status: 401 });
  }

  let body: { ticketIds?: unknown; pin?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Body tidak valid' }, { status: 400 });
  }

  const pin = String(body.pin || '').trim();
  const ticketIds = Array.isArray(body.ticketIds)
    ? [...new Set(body.ticketIds.map(id => String(id || '').trim()).filter(Boolean))]
    : [];
  if (!/^\d{6}$/.test(pin) || ticketIds.length === 0 || ticketIds.length > MAX_TICKETS) {
    return NextResponse.json({ error: 'Parameter tidak valid' }, { status: 400 });
  }

  try {
    const snaps = await dbAdmin.getAll(...ticketIds.map(id => dbAdmin.collection('tickets').doc(id)));
    const granted: string[] = [];
    const batch = dbAdmin.batch();
    for (const snap of snaps) {
      if (!snap.exists || !pinMatches(snap.data(), pin)) continue;
      granted.push(snap.id);
      if (!(snap.data()!.viewerUids || []).includes(user.uid)) {
        batch.update(snap.ref, { viewerUids: admin.firestore.FieldValue.arrayUnion(user.uid) });
      }
    }
    if (granted.length === 0) {
      return NextResponse.json({ error: 'PIN tidak valid' }, { status: 403 });
    }
    await batch.commit();
    return NextResponse.json({ ok: true, granted });
  } catch (err: any) {
    console.error('[/api/service/access]', err?.message || err);
    return NextResponse.json({ error: 'Gagal memverifikasi akses' }, { status: 500 });
  }
}
