'use client';

import { useEffect, useState } from 'react';
import {
  isAvailabilityPayload, statusAfterPoll,
  type AvailabilityStatus, type PublicAvailability,
} from '@/lib/availability';

export type { AvailabilityStatus };

const POLL_MS = 30_000;


/**
 * Live-ish desk/room availability from /api/availability (PII-free).
 * Replaces the old direct Firestore reads of the `tabs` / `stays` slices,
 * which the locked-down rules no longer allow.
 *
 * FAILS CLOSED: until the first successful load `status` is 'loading', and if
 * the route can't be reached it is 'error'. Pages must NOT show free/full
 * unless `status === 'ok'` — empty lists would otherwise read as "all free".
 * After one good load, a failed poll keeps the last good data for up to 3 min.
 */
export function useAvailability(): {
  tabs: PublicAvailability['tabs'];
  stays: PublicAvailability['stays'];
  status: AvailabilityStatus;
  loading: boolean;
} {
  const [data, setData] = useState<PublicAvailability | null>(null);
  const [status, setStatus] = useState<AvailabilityStatus>('loading');

  useEffect(() => {
    let alive = true;
    let lastOkAt: number | null = null;
    const load = async () => {
      let body: PublicAvailability | null = null;
      try {
        const res = await fetch('/api/availability', { cache: 'no-store' });
        const json: unknown = res.ok ? await res.json() : null;
        if (isAvailabilityPayload(json)) body = json;
      } catch { /* network error → body stays null */ }
      if (!alive) return;
      const now = Date.now();
      if (body) { lastOkAt = now; setData(body); }
      setStatus(statusAfterPoll(body !== null, lastOkAt, now));
    };
    void load();
    const timer = setInterval(load, POLL_MS);
    const onFocus = () => { void load(); };
    window.addEventListener('focus', onFocus);
    return () => { alive = false; clearInterval(timer); window.removeEventListener('focus', onFocus); };
  }, []);

  return { tabs: data?.tabs ?? [], stays: data?.stays ?? [], status, loading: status === 'loading' };
}

/** Text to show instead of free/full while availability isn't known (`short` for small card badges). */
export function availabilityUnknownLabel(status: AvailabilityStatus, short = false): string {
  if (status === 'loading') return short ? 'Checking…' : 'Checking availability…';
  return short ? 'Call to confirm' : 'Availability unknown — please call us';
}
