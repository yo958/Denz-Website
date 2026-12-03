import { NextResponse } from 'next/server';
import { getAdminDb } from '@/lib/firebase-admin';
import { activeSpaceNames, toPublicStays, toPublicTabs, type PublicAvailability } from '@/lib/availability';

// Public, PII-free desk + room availability (see src/lib/availability.ts).
export const dynamic = 'force-dynamic';

async function readSlice(name: 'tabs' | 'stays' | 'spaces'): Promise<unknown> {
  const snap = await getAdminDb().doc(`stores/default/slices/${name}`).get();
  if (!snap.exists) return [];
  const serialized = snap.data()?.serialized;
  return typeof serialized === 'string' ? JSON.parse(serialized) : [];
}

export async function GET() {
  if (!process.env.FIREBASE_SERVICE_ACCOUNT_JSON) {
    return NextResponse.json({ error: 'not_configured' }, { status: 503 });
  }
  try {
    const [tabs, stays, spaces] = await Promise.all([readSlice('tabs'), readSlice('stays'), readSlice('spaces')]);
    const body: PublicAvailability = {
      tabs: toPublicTabs(tabs, activeSpaceNames(spaces)),
      stays: toPublicStays(stays),
      generatedAt: new Date().toISOString(),
    };
    return NextResponse.json(body, {
      headers: { 'Cache-Control': 'public, s-maxage=20, stale-while-revalidate=40' },
    });
  } catch (e) {
    console.error('[availability] failed', e instanceof Error ? e.message : e);
    return NextResponse.json({ error: 'unavailable' }, { status: 500 });
  }
}
