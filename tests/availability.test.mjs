// PII test for the public availability payload (src/lib/availability.ts).
//   node --test tests/availability.test.mjs        (Node ≥ 23.6: imports .ts directly)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { toPublicTabs, toPublicStays, activeSpaceNames, statusAfterPoll, isAvailabilityPayload, STALE_OK_MS } from '../src/lib/availability.ts';

const SPACES = activeSpaceNames([{ id: 's1', name: 'Hot Desk 1' }, { id: 's2', name: 'Office' }, { id: 's3', name: 'Old Desk', archived: true }]);

const PII = ['Alice Smith', '+66 81 234 5678', 'alice@example.com', 'Bob Jones', 'bob@example.com',
  '+44 7700 900123', 'Room for Bob', 'allergic to nuts', 'cust_123', 'Table 4 - Alice'];

// Realistic raw POS slices (shape of lib/types.ts Tab / Stay), full of PII.
const rawTabs = [
  {
    id: 'tab_1', type: 'desk', label: 'Hot Desk 1', customerName: 'Alice Smith', customerId: 'cust_123',
    customerPhone: '+66 81 234 5678', customerEmail: 'alice@example.com', notes: 'allergic to nuts',
    status: 'open', openedAt: { __d: '2026-12-03T02:00:00.000Z' }, bookingEndsAt: '2026-12-03T11:00:00.000Z',
    paidAt: null, discount: 10, payments: [{ method: 'cash', amount: 300 }], paymentReceived: true,
    items: [
      { id: 'li1', productId: 'space1-daily', qty: 1, modifiers: [], note: 'allergic to nuts',
        product: { id: 'space1-daily', name: 'Hot Desk 1 — Daily', category: 'desks', price: 300, cost: 120 } },
      { id: 'li2', productId: 'latte', qty: 2, modifiers: [],
        product: { id: 'latte', name: 'Latte', category: 'coffee', price: 90 } },
    ],
  },
  { // café tab with no desk items → dropped entirely
    id: 'tab_2', type: 'cafe', label: 'Table 4 - Alice', customerName: 'Bob Jones', status: 'open',
    openedAt: '2026-12-03T03:00:00.000Z',
    items: [{ id: 'li3', productId: 'latte', product: { id: 'latte', name: 'Latte', category: 'coffee' } }],
  },
  { // non-desk tab that contains a desk item → kept, label blanked
    id: 'tab_3', type: 'room', label: 'Room for Bob', customerName: 'Bob Jones', customerEmail: 'bob@example.com',
    status: 'paid', paidAt: '2026-12-02T10:00:00.000Z', openedAt: '2026-12-02T09:00:00.000Z',
    items: [{ id: 'li4', productId: 'space2-weekly', product: { id: 'space2-weekly', name: 'Office — Weekly', category: 'desks' } }],
  },
  { id: 'tab_4', type: 'desk', label: 'Hot Desk 2', customerName: 'Alice Smith', status: 'open', deleted: true, items: [] },
];
const rawStays = [
  { id: 'stay_1', guestName: 'Bob Jones', guestPhone: '+44 7700 900123', roomId: 'room1', roomName: 'Room for Bob',
    nightlyRate: 1500, nights: 3, checkInAt: { __d: '2026-12-01T07:00:00.000Z' }, checkOutAt: undefined,
    folioTabId: 'tab_3', customerId: 'cust_123', status: 'active', notes: 'allergic to nuts' },
];

const FORBIDDEN_KEY = /name$|phone|email|customer|guest|note|price|cost|payment|discount|folio|rate/i;

function walk(v, path, visit) {
  visit(v, path);
  if (Array.isArray(v)) v.forEach((x, i) => walk(x, `${path}[${i}]`, visit));
  else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) walk(x, `${path}.${k}`, visit);
}

test('availability payload has no name, phone, email or other customer fields', () => {
  const payload = { tabs: toPublicTabs(rawTabs, SPACES), stays: toPublicStays(rawStays) };
  walk(payload, '$', (v, path) => {
    const key = path.split('.').pop().replace(/\[\d+\]$/, '');
    // The only `name` allowed is the catalogue desk product (e.g. "Hot Desk 1 — Daily").
    if (/\.product\.name$/.test(path)) return;
    assert.ok(!FORBIDDEN_KEY.test(key), `forbidden field in public payload: ${path}`);
  });
  const json = JSON.stringify(payload);
  for (const s of PII) assert.ok(!json.includes(s), `PII value leaked: ${s}`);
});

test('desk product names are catalogue names only', () => {
  const names = toPublicTabs(rawTabs, SPACES).flatMap(t => t.items.map(i => i.product.name));
  assert.deepEqual(names, ['Hot Desk 1 — Daily', 'Office — Weekly']);
});

test('keeps exactly what the availability logic needs', () => {
  const tabs = toPublicTabs(rawTabs, SPACES);
  assert.deepEqual(tabs.map(t => t.id), ['tab_1', 'tab_3']); // café-only + deleted tabs dropped
  assert.deepEqual(tabs[0], {
    id: 'tab_1', type: 'desk', label: 'Hot Desk 1', status: 'open',
    openedAt: '2026-12-03T02:00:00.000Z', bookingEndsAt: '2026-12-03T11:00:00.000Z', paidAt: null,
    items: [{ productId: 'space1-daily', product: { id: 'space1-daily', category: 'desks', name: 'Hot Desk 1 — Daily' } }],
  });
  assert.equal(tabs[1].label, ''); // non-desk tab label could be a customer/table name → blanked
  assert.deepEqual(toPublicStays(rawStays), [
    { id: 'stay_1', roomId: 'room1', status: 'active', checkInAt: '2026-12-01T07:00:00.000Z', checkOutAt: null, nights: 3 },
  ]);
});

test('desk label only emitted when it is an active space name', () => {
  const tabs = toPublicTabs([
    { id: 'a', type: 'desk', label: 'Hot Desk 1', status: 'open', items: [] },
    { id: 'b', type: 'desk', label: 'Alice Smith desk', status: 'open', items: [] }, // free text typed by staff
    { id: 'c', type: 'desk', label: 'Old Desk', status: 'open', items: [] },          // archived space
  ], SPACES);
  assert.deepEqual(tabs.map(t => t.label), ['Hot Desk 1', '', '']);
});

test('availability fails closed: never "ok" (free/full) without a good load', () => {
  const now = 1_000_000_000;
  assert.equal(statusAfterPoll(false, null, now), 'error');                    // first poll failed
  assert.equal(statusAfterPoll(true, null, now), 'ok');
  assert.equal(statusAfterPoll(false, now - 60_000, now), 'ok');               // brief blip keeps last good data
  assert.equal(statusAfterPoll(false, now - STALE_OK_MS - 1, now), 'error');   // stale → unknown
  assert.equal(isAvailabilityPayload({ error: 'not_configured' }), false);     // 503 body
  assert.equal(isAvailabilityPayload({ tabs: [], stays: [] }), true);
  assert.equal(isAvailabilityPayload(null), false);
});
