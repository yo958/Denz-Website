// ─────────────────────────────────────────────────────────────────
// PII-free projection of the POS `tabs` and `stays` slices for public
// availability. The raw slices hold customer names, guest phones, notes,
// prices and payment data; Firestore rules no longer let the browser read
// them. The website reads them server-side (Admin SDK) and serves ONLY the
// whitelisted fields below via /api/availability.
//
// Keep this file dependency-free: tests/availability.test.mjs imports it directly.
// ─────────────────────────────────────────────────────────────────

export interface PublicDeskItem {
  productId: string;
  /** Catalogue product only (e.g. "Hot Desk — Daily"), never customer data. */
  product: { id: string; category: 'desks'; name: string };
}

export interface PublicTab {
  id: string;
  type: string;
  /** Desk tabs only, and only when it equals an active space name. Otherwise empty. */
  label: string;
  status: string;
  openedAt: string | null;
  bookingEndsAt: string | null;
  paidAt: string | null;
  items: PublicDeskItem[];
}

export interface PublicStay {
  id: string;
  roomId: string;
  status: string;
  checkInAt: string | null;
  checkOutAt: string | null;
  nights: number | null;
}

export interface PublicAvailability {
  tabs: PublicTab[];
  stays: PublicStay[];
  generatedAt: string;
}

type Raw = Record<string, unknown>;

/** Dates in the POS slices are `{ __d: ISO }` sentinels, ISO strings, or epoch ms. */
export function toIso(v: unknown): string | null {
  if (v == null) return null;
  if (typeof v === 'object' && '__d' in (v as Raw)) v = (v as Raw).__d;
  if (typeof v === 'string' || typeof v === 'number') {
    const d = new Date(v);
    return Number.isFinite(d.getTime()) ? d.toISOString() : null;
  }
  return null;
}

const str = (v: unknown): string => (typeof v === 'string' ? v : '');

/** Names of non-archived spaces from the raw POS `spaces` slice. */
export function activeSpaceNames(rawSpaces: unknown): Set<string> {
  const out = new Set<string>();
  if (!Array.isArray(rawSpaces)) return out;
  for (const sp of rawSpaces as Raw[]) {
    if (sp && typeof sp === 'object' && !sp.archived && typeof sp.name === 'string' && sp.name) out.add(sp.name);
  }
  return out;
}

/**
 * @param spaceNames active space names — a desk tab's `label` is only emitted
 *   when it matches one exactly (staff can type anything into a label).
 */
export function toPublicTabs(raw: unknown, spaceNames: Set<string>): PublicTab[] {
  if (!Array.isArray(raw)) return [];
  const out: PublicTab[] = [];
  for (const t of raw as Raw[]) {
    if (!t || typeof t !== 'object' || t.deleted) continue;
    const items: PublicDeskItem[] = [];
    for (const li of Array.isArray(t.items) ? (t.items as Raw[]) : []) {
      const p = (li?.product ?? {}) as Raw;
      if (p.category !== 'desks') continue; // café items etc. are none of the website's business
      items.push({
        productId: str(li.productId),
        product: { id: str(p.id), category: 'desks', name: str(p.name) },
      });
    }
    const isDesk = t.type === 'desk';
    if (!isDesk && items.length === 0) continue;
    out.push({
      id: str(t.id),
      type: str(t.type),
      label: isDesk && spaceNames.has(str(t.label)) ? str(t.label) : '',
      status: str(t.status),
      openedAt: toIso(t.openedAt),
      bookingEndsAt: toIso(t.bookingEndsAt),
      paidAt: toIso(t.paidAt),
      items,
    });
  }
  return out;
}

export function toPublicStays(raw: unknown): PublicStay[] {
  if (!Array.isArray(raw)) return [];
  return (raw as Raw[])
    .filter(s => s && typeof s === 'object')
    .map(s => ({
      id: str(s.id),
      roomId: str(s.roomId),
      status: str(s.status),
      checkInAt: toIso(s.checkInAt),
      checkOutAt: toIso(s.checkOutAt),
      nights: typeof s.nights === 'number' ? s.nights : null,
    }));
}

// ── Fail-closed status (used by useAvailability) ────────────────────────────
export type AvailabilityStatus = 'loading' | 'ok' | 'error';
/** How long a last good result may be shown while polls fail. */
export const STALE_OK_MS = 3 * 60_000;

/**
 * Status after a poll. Never 'ok' without a successful load; a failure before
 * any success → 'error'; a failure after one keeps 'ok' only within STALE_OK_MS.
 */
export function statusAfterPoll(pollOk: boolean, lastOkAt: number | null, now: number): AvailabilityStatus {
  if (pollOk) return 'ok';
  if (lastOkAt !== null && now - lastOkAt <= STALE_OK_MS) return 'ok';
  return 'error';
}

/** Validates a /api/availability response body. */
export function isAvailabilityPayload(v: unknown): v is PublicAvailability {
  return !!v && typeof v === 'object'
    && Array.isArray((v as Raw).tabs) && Array.isArray((v as Raw).stays);
}
