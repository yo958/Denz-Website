'use client';

import { useEffect, useState } from 'react';
import type { PublicAvailability } from '@/lib/availability';

const POLL_MS = 30_000;

/**
 * Live-ish desk/room availability from /api/availability (PII-free).
 * Replaces the old direct Firestore reads of the `tabs` / `stays` slices,
 * which the locked-down rules no longer allow.
 */
export function useAvailability(): { tabs: PublicAvailability['tabs']; stays: PublicAvailability['stays']; loading: boolean } {
  const [data, setData] = useState<PublicAvailability | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let alive = true;
    const load = async () => {
      try {
        const res = await fetch('/api/availability', { cache: 'no-store' });
        if (res.ok && alive) setData(await res.json() as PublicAvailability);
      } catch { /* keep last good data */ }
      if (alive) setLoading(false);
    };
    void load();
    const timer = setInterval(load, POLL_MS);
    const onFocus = () => { void load(); };
    window.addEventListener('focus', onFocus);
    return () => { alive = false; clearInterval(timer); window.removeEventListener('focus', onFocus); };
  }, []);

  return { tabs: data?.tabs ?? [], stays: data?.stays ?? [], loading };
}
