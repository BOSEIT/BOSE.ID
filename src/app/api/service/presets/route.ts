import { NextResponse } from 'next/server';
import { FieldValue } from 'firebase-admin/firestore';
import { dbAdmin, verifyAdminRequest } from '@/lib/firebaseAdmin';
import {
  DEFAULT_ACCESSORY_PRESETS,
  DEFAULT_ISSUE_PRESETS_BOSE,
  DEFAULT_ISSUE_PRESETS_BREVILLE,
  mergeUniquePresets,
} from '@/lib/servicePresets';

const SETTINGS_DOC = 'service_presets';

export async function GET() {
  try {
    const snap = await dbAdmin.collection('settings').doc(SETTINGS_DOC).get();
    const data = snap.exists ? snap.data() || {} : {};
    return NextResponse.json({
      issuesBose: mergeUniquePresets(DEFAULT_ISSUE_PRESETS_BOSE, data.issuesBose),
      issuesBreville: mergeUniquePresets(DEFAULT_ISSUE_PRESETS_BREVILLE, data.issuesBreville),
      accessories: mergeUniquePresets(DEFAULT_ACCESSORY_PRESETS, data.accessories),
    });
  } catch (err) {
    console.warn('[PRESETS GET] Fallback to defaults:', err instanceof Error ? err.message : err);
    return NextResponse.json({
      issuesBose: DEFAULT_ISSUE_PRESETS_BOSE,
      issuesBreville: DEFAULT_ISSUE_PRESETS_BREVILLE,
      accessories: DEFAULT_ACCESSORY_PRESETS,
    });
  }
}

export async function POST(request: Request) {
  const staff = await verifyAdminRequest(request);
  if (!staff) {
    return NextResponse.json({ error: 'Tidak diizinkan.' }, { status: 401 });
  }

  try {
    const body = (await request.json()) as {
      kind?: 'issue' | 'accessory';
      brand?: string;
      label?: string;
    };

    const kind = body.kind;
    const label = String(body.label || '').trim().slice(0, 120);
    if (!label || (kind !== 'issue' && kind !== 'accessory')) {
      return NextResponse.json({ error: 'Data preset tidak valid.' }, { status: 400 });
    }

    const field =
      kind === 'accessory'
        ? 'accessories'
        : body.brand === 'Breville'
        ? 'issuesBreville'
        : 'issuesBose';

    const ref = dbAdmin.collection('settings').doc(SETTINGS_DOC);
    await ref.set(
      {
        [field]: FieldValue.arrayUnion(label),
        updatedAt: FieldValue.serverTimestamp(),
        updatedBy: staff.uid,
      },
      { merge: true }
    );

    const updated = await ref.get();
    const data = updated.exists ? updated.data() || {} : {};
    return NextResponse.json({
      ok: true,
      label,
      issuesBose: mergeUniquePresets(DEFAULT_ISSUE_PRESETS_BOSE, data.issuesBose),
      issuesBreville: mergeUniquePresets(DEFAULT_ISSUE_PRESETS_BREVILLE, data.issuesBreville),
      accessories: mergeUniquePresets(DEFAULT_ACCESSORY_PRESETS, data.accessories),
    });
  } catch (err) {
    console.error('[PRESETS POST]', err);
    return NextResponse.json({ error: 'Gagal menyimpan preset.' }, { status: 500 });
  }
}
