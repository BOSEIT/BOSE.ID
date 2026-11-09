import { NextResponse } from 'next/server';
import { verifyAdminRequest, dbAdmin } from '@/lib/firebaseAdmin';

export async function POST(request: Request) {
  try {
    const agent = await verifyAdminRequest(request);
    if (!agent) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

    const body = await request.json();
    const { subscription } = body;
    if (!subscription?.endpoint) return NextResponse.json({ error: 'Invalid subscription' }, { status: 400 });

    await dbAdmin.collection('push_subscriptions').doc(agent.uid).set({
      subscription,
      uid: agent.uid,
      role: agent.role,
      updatedAt: new Date().toISOString(),
    });

    return NextResponse.json({ ok: true });
  } catch {
    return NextResponse.json({ error: 'Server error' }, { status: 500 });
  }
}

export async function DELETE(request: Request) {
  try {
    const agent = await verifyAdminRequest(request);
    if (!agent) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

    await dbAdmin.collection('push_subscriptions').doc(agent.uid).delete();
    return NextResponse.json({ ok: true });
  } catch {
    return NextResponse.json({ error: 'Server error' }, { status: 500 });
  }
}
