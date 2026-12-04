import { NextResponse } from 'next/server';
import { FieldValue } from 'firebase-admin/firestore';
import { dbAdmin, verifyAdminRequest } from '@/lib/firebaseAdmin';
import { KPI_GROUPS } from '@/lib/serviceKpiTemplate';

// KPI berisi nominal bonus per orang: lihat = Superadmin atau izin `serviceKpi`; ubah = Superadmin saja.
// Koleksi `service_kpi` tidak punya aturan di firestore.rules, jadi browser tidak bisa membacanya langsung.
async function access(request: Request) {
  const staff = await verifyAdminRequest(request);
  if (!staff) return null;
  const canEdit = staff.role === 'SUPERADMIN';
  if (!canEdit && !(await dbAdmin.collection('users').doc(staff.uid).get()).data()?.permissions?.serviceKpi) return null;
  return { uid: staff.uid, canEdit };
}

const yearOk = (y: number) => Number.isInteger(y) && y >= 2025 && y <= 2100;

export async function GET(request: Request) {
  const who = await access(request);
  if (!who) return NextResponse.json({ error: 'Tidak diizinkan.' }, { status: 403 });
  const year = Number(new URL(request.url).searchParams.get('year'));
  if (!yearOk(year)) return NextResponse.json({ error: 'Tahun tidak valid.' }, { status: 400 });
  const snap = await dbAdmin.collection('service_kpi').doc(String(year)).get();
  return NextResponse.json({ groups: KPI_GROUPS, values: snap.data()?.values || {}, canEdit: who.canEdit });
}

export async function POST(request: Request) {
  const who = await access(request);
  if (!who?.canEdit) return NextResponse.json({ error: 'Hanya Superadmin yang bisa mengubah KPI.' }, { status: 403 });
  const body = await request.json().catch(() => null);
  const { year, month, groupId, person, scores, extra } = body || {};
  const group = KPI_GROUPS.find(g => g.id === groupId);
  if (!yearOk(year) || !(month >= 1 && month <= 12) || !group?.people.includes(person)
    || !Array.isArray(scores) || scores.length !== group.items.length) {
    return NextResponse.json({ error: 'Data tidak valid.' }, { status: 400 });
  }
  // Nilai aktual tiap indikator: 0 sampai bobotnya.
  const a = scores.map((v: unknown, i: number) => Math.min(group.items[i].weight, Math.max(0, Number(v) || 0)));
  await dbAdmin.collection('service_kpi').doc(String(year)).set({
    values: { [`${groupId}__${person}`]: { [month]: { a, extra: Math.max(0, Math.round(Number(extra) || 0)), by: who.uid } } },
    updatedAt: FieldValue.serverTimestamp(),
  }, { merge: true });
  return NextResponse.json({ ok: true, scores: a });
}
