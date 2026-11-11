import { NextResponse } from 'next/server';
import * as admin from 'firebase-admin';
import { FieldValue, Timestamp } from 'firebase-admin/firestore';
import { dbAdmin } from '@/lib/firebaseAdmin';
import { verifyBearer } from '@/lib/apiAuth';

// Kupon selamat datang: promo di koleksi `promos` bertanda welcomeCoupon=true & aktif diberikan sekali ke akun BARU
// (dibuat dalam WELCOME_WINDOW_DAYS hari terakhir) lewat POST. Daftar kupon akun dibaca lewat GET.
// Kupon baru terbit bila admin mengaktifkan promonya (admin → Voucher Campaign).
const WELCOME_WINDOW_DAYS = 14;
const DAY = 86400000;

export async function GET(request: Request) {
  const me = await verifyBearer(request);
  if (!me) return NextResponse.json({ error: 'Masuk dulu.' }, { status: 401 });
  const snap = await dbAdmin.collection('user_coupons').where('uid', '==', me.uid).get();
  const now = Date.now();
  const items = await Promise.all(snap.docs.map(async (d) => {
    const c = d.data() as any;
    const p = (await dbAdmin.collection('promos').doc(c.code).get()).data() as any;
    if (!p) return null;
    const expiresAt = c.expiresAt?.toMillis?.() || 0;
    const used = (p.usageByUser?.[me.uid] || 0) >= (p.usageLimitPerUser || 1);
    const status = used ? 'used' : expiresAt && expiresAt < now ? 'expired' : !p.isActive ? 'inactive' : 'available';
    return {
      code: c.code, status, expiresAt,
      discountType: p.freeShipping ? 'freeShipping' : p.discountType, value: p.discountValue || 0,
      maxDiscount: p.maxDiscount || 0, minPurchase: p.minPurchase || 0,
    };
  }));
  return NextResponse.json({ items: items.filter(Boolean).filter((i: any) => i.status !== 'inactive') }, { headers: { 'Cache-Control': 'private, no-store' } });
}

export async function POST(request: Request) {
  const me = await verifyBearer(request);
  if (!me) return NextResponse.json({ error: 'Masuk dulu.' }, { status: 401 });

  const claimRef = dbAdmin.collection('coupon_claims').doc(me.uid);
  if ((await claimRef.get()).exists) return NextResponse.json({ granted: [] });

  const created = new Date((await admin.auth().getUser(me.uid)).metadata.creationTime).getTime();
  if (Date.now() - created > WELCOME_WINDOW_DAYS * DAY) return NextResponse.json({ granted: [] });

  const promos = await dbAdmin.collection('promos').where('welcomeCoupon', '==', true).get();
  const live = promos.docs.filter((d) => {
    const p = d.data() as any;
    return p.isActive && !(p.expiryDate && new Date(p.expiryDate) < new Date());
  });
  if (live.length === 0) return NextResponse.json({ granted: [] }); // belum ada kupon aktif → coba lagi di sesi berikutnya

  const batch = dbAdmin.batch();
  const granted: string[] = [];
  for (const d of live) {
    const p = d.data() as any;
    batch.set(dbAdmin.collection('user_coupons').doc(`${me.uid}__${d.id}`), {
      uid: me.uid, code: d.id, grantedAt: FieldValue.serverTimestamp(),
      expiresAt: Timestamp.fromMillis(Date.now() + (p.welcomeValidDays || 30) * DAY),
    });
    granted.push(d.id);
  }
  batch.set(claimRef, { grantedAt: FieldValue.serverTimestamp(), codes: granted });
  await batch.commit();
  return NextResponse.json({ granted });
}
