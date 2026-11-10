import { randomBytes } from 'node:crypto';
import { expect, test, type APIRequestContext } from '@playwright/test';
import { createRecordInReview, type ReviewRecord } from './helpers/force-review';
import { E2E_API_KEY, E2E_CLERK } from './office-users';

// FR-API-01..04 end to end on the production build with the seeded demo key (D-10). Everything goes
// through the real HTTP API with the `request` fixture, no browser page. Assertions on podStatus are
// relative (other specs share the database) and never depend on ORS_API_KEY (the server runs without
// one, see playwright.config.ts) or on the recorded fixtures.

const ORIGIN = 'http://localhost:3100';
const AUTH = { Authorization: `Bearer ${E2E_API_KEY}` };

type ApiOrder = {
  dsvOrderId: string;
  podStatus: 'NONE' | 'CAPTURED' | 'APPROVED';
  cmrIds: string[];
} & Record<string, unknown>;

type ApiError = { error: { code: string; message: string } };

const uniqueOrderId = () => `DSV-E2E-${randomBytes(4).toString('hex')}`;

/**
 * A fresh order with invented, deliberately different parties, places and plates. It must not resemble a
 * seeded order: the matcher ranks every order by similarity, so a look-alike would change the suggestion
 * that other specs expect for the seeded ones (the e2e database is shared by all specs).
 */
async function createOrder(request: APIRequestContext, dsvOrderId: string): Promise<ApiOrder> {
  const party = (name: string, city: string, countryIso2: string) => ({
    name,
    address: 'Probe Allee 1',
    postcode: '00000',
    city,
    countryIso2,
  });
  const write = {
    dsvOrderId,
    sender: party('Zyx Contract Probe Sender BV', 'Rotterdam', 'NL'),
    consignee: party('Qwv Contract Probe Receiver Sp. z o.o.', 'Gdansk', 'PL'),
    carrier: party('Jkl Contract Probe Haulage GmbH', 'Bremen', 'DE'),
    takingOverPlace: party('Zyx Contract Probe Sender BV', 'Rotterdam', 'NL'),
    deliveryPlace: party('Qwv Contract Probe Receiver Sp. z o.o.', 'Gdansk', 'PL'),
    plannedPickupDate: new Date().toISOString(),
    goods: [
      {
        marks: 'ZQ 1-2',
        packages: 2,
        packing: 'pallets',
        nature: 'Probe goods',
        grossWeightKg: 100,
      },
    ],
    tractorPlate: 'ZQ-PR 001',
    trailerPlate: 'ZQ-PR 002',
    dangerousGoods: false,
    consigneeAcceptsDigital: true,
  };
  const created = await request.post('/api/v1/orders', { headers: AUTH, data: write });
  expect(created.status(), await created.text()).toBe(201);
  const order = (await created.json()) as ApiOrder;
  expect(order.dsvOrderId).toBe(dsvOrderId);

  // The same call again is an update, not a second order.
  const again = await request.post('/api/v1/orders', { headers: AUTH, data: write });
  expect(again.status()).toBe(200);
  return order;
}

/** Links a record to an order the way a clerk does (hand link overrides any automatic match). */
async function linkAsClerk(
  request: APIRequestContext,
  rec: ReviewRecord,
  dsvOrderId: string,
): Promise<void> {
  const login = await request.post('/api/internal/office/login', {
    data: { username: E2E_CLERK.username, password: E2E_CLERK.password },
    headers: { origin: ORIGIN },
  });
  expect(login.status()).toBe(200);
  const search = await request.get(
    `/api/internal/office/orders?q=${encodeURIComponent(dsvOrderId)}`,
  );
  expect(search.status()).toBe(200);
  const hits = (await search.json()) as { id: string; dsvOrderId: string }[];
  const hit = hits.find((h) => h.dsvOrderId === dsvOrderId);
  expect(hit, `order ${dsvOrderId} should be found by the office search`).toBeTruthy();
  const res = await request.post(`/api/internal/office/cmrs/${rec.id}/order`, {
    data: { orderId: hit!.id },
    headers: { origin: ORIGIN },
  });
  expect(res.status(), await res.text()).toBe(200);
}

/**
 * Leaves the shared e2e database as other specs expect it: the records created here carry the printed
 * reference of the seeded orders (for example DSV-RD-2026-100002), and a non-rejected earlier record with
 * the same reference and moment makes the next clean POD a DUPLICATE_SUSPECTED. A rejected record is
 * neither a duplicate nor an open review item (inbox KPI), so every record of a test is rejected at the end.
 */
async function rejectAll(request: APIRequestContext, recs: readonly ReviewRecord[]): Promise<void> {
  for (const rec of recs) {
    const res = await request.post(`/api/v1/cmrs/${rec.id}/reject`, {
      headers: AUTH,
      data: { reason: 'e2e cleanup after the API contract check' },
    });
    expect(res.status(), await res.text()).toBe(200);
  }
}

async function getOrder(request: APIRequestContext, dsvOrderId: string): Promise<ApiOrder> {
  const res = await request.get(`/api/v1/orders/${dsvOrderId}`, { headers: AUTH });
  expect(res.status()).toBe(200);
  return (await res.json()) as ApiOrder;
}

test.describe('API v1 with the seeded demo key', () => {
  test('authentication and the order read', async ({ request }) => {
    const ok = await request.get('/api/v1/orders/DSV-RD-2026-100001', { headers: AUTH });
    expect(ok.status()).toBe(200);
    const order = (await ok.json()) as ApiOrder;
    expect(['NONE', 'CAPTURED', 'APPROVED']).toContain(order.podStatus);
    expect(Array.isArray(order.cmrIds)).toBe(true);

    const unknown = await request.get('/api/v1/orders/DSV-RD-2026-999999', { headers: AUTH });
    expect(unknown.status()).toBe(404);
    expect(((await unknown.json()) as ApiError).error.code).toBe('ORDER_NOT_FOUND');

    const noKey = await request.get('/api/v1/orders/DSV-RD-2026-100001');
    expect(noKey.status()).toBe(401);
    expect(noKey.headers()['www-authenticate']).toMatch(/^Bearer/);
    expect(((await noKey.json()) as ApiError).error.code).toBe('UNAUTHENTICATED');

    const wrongKey = await request.get('/api/v1/orders/DSV-RD-2026-100001', {
      headers: { Authorization: 'Bearer cmr_e2e_not_the_key_000000000000000000000000' },
    });
    expect(wrongKey.status()).toBe(401);
  });

  test('a record in review is readable through the feed and the record endpoints, with no private keys', async ({
    request,
  }) => {
    test.setTimeout(120_000);
    const dsvOrderId = uniqueOrderId();
    await createOrder(request, dsvOrderId);
    const first = await createRecordInReview(request, 'pod-clean-100002');
    const second = await createRecordInReview(request, 'pod-reservations-100008');
    try {
      await linkAsClerk(request, first, dsvOrderId);
      await linkAsClerk(request, second, dsvOrderId);

      const feed = await request.get(`/api/v1/cmrs?status=NEEDS_REVIEW&dsvOrderId=${dsvOrderId}`, {
        headers: AUTH,
      });
      expect(feed.status()).toBe(200);
      const list = (await feed.json()) as {
        items: { id: string; status: string; dsvOrderId: string }[];
        nextCursor: string | null;
      };
      expect(list.items.map((i) => i.id).sort()).toEqual([first.id, second.id].sort());
      for (const item of list.items) {
        expect(item.status).toBe('NEEDS_REVIEW');
        expect(item.dsvOrderId).toBe(dsvOrderId);
      }

      // Paging with limit=1 walks two different items.
      const page1 = await request.get(`/api/v1/cmrs?dsvOrderId=${dsvOrderId}&limit=1`, {
        headers: AUTH,
      });
      const p1 = (await page1.json()) as { items: { id: string }[]; nextCursor: string | null };
      expect(p1.items).toHaveLength(1);
      expect(p1.nextCursor).toBeTruthy();
      const page2 = await request.get(
        `/api/v1/cmrs?dsvOrderId=${dsvOrderId}&limit=1&cursor=${encodeURIComponent(p1.nextCursor!)}`,
        {
          headers: AUTH,
        },
      );
      const p2 = (await page2.json()) as { items: { id: string }[] };
      expect(p2.items).toHaveLength(1);
      expect(p2.items[0]!.id).not.toBe(p1.items[0]!.id);

      const one = await request.get(`/api/v1/cmrs/${first.id}`, { headers: AUTH });
      expect(one.status()).toBe(200);
      const cmr = (await one.json()) as Record<string, unknown>;
      expect(cmr).toMatchObject({ id: first.id, status: 'NEEDS_REVIEW', dsvOrderId });
      expect(cmr.fields).toBeTruthy();
      expect(Array.isArray(cmr.flags)).toBe(true);
      expect('routeCheck' in cmr).toBe(true);
      expect(typeof cmr.headHash).toBe('string');
      expect(typeof cmr.headSeq).toBe('number');
      // Allow-list: none of the private keys of the record projection leaves the API.
      // (`fields.meta` is a legitimate CMR field group, so only the top level is compared with the allow-list.)
      expect(Object.keys(cmr).sort()).toEqual(
        [
          'id',
          'publicId',
          'origin',
          'stage',
          'status',
          'captureMoment',
          'dsvOrderId',
          'matchStatus',
          'matchScore',
          'flagCodes',
          'routeVerdict',
          'currentVersion',
          'capturedAt',
          'decidedAt',
          'updatedAt',
          'fields',
          'flags',
          'routeCheck',
          'match',
          'dataHash',
          'headSeq',
          'headHash',
          'files',
        ].sort(),
      );
      const text = JSON.stringify(cmr);
      for (const key of [
        'statusToken',
        'captureLinkToken',
        'actorName',
        'deviceId',
        'attestation',
        'contact',
      ]) {
        expect(text, `private key ${key} must not be in the record JSON`).not.toContain(`"${key}"`);
      }

      const verify = await request.get(`/api/v1/cmrs/${first.id}/verify`, { headers: AUTH });
      expect(verify.status()).toBe(200);
      expect(((await verify.json()) as { valid: boolean }).valid).toBe(true);

      const missing = await request.get('/api/v1/cmrs/does-not-exist', { headers: AUTH });
      expect(missing.status()).toBe(404);
      expect(((await missing.json()) as ApiError).error.code).toBe('NOT_FOUND');
    } finally {
      await rejectAll(request, [first, second]);
    }
  });

  test('approve: blocking flags refuse, a clean delivery proof sets podStatus APPROVED, a pickup does not', async ({
    request,
  }) => {
    test.setTimeout(180_000);
    const orderA = uniqueOrderId();
    const orderB = uniqueOrderId();
    await createOrder(request, orderA);
    await createOrder(request, orderB);

    // The unsigned proof carries the blocking flag POD_INCOMPLETE.
    const blocked = await createRecordInReview(request, 'pod-unsigned-100004');
    const created: ReviewRecord[] = [blocked];
    try {
      const refused = await request.post(`/api/v1/cmrs/${blocked.id}/approve`, {
        headers: AUTH,
        data: {},
      });
      expect(refused.status()).toBe(422);
      expect(((await refused.json()) as ApiError).error.code).toBe('BLOCKING_FLAGS');

      // A clean delivery proof linked to fresh order A.
      const pod = await createRecordInReview(request, 'pod-clean-100002');
      created.push(pod);
      await linkAsClerk(request, pod, orderA);
      const beforeA = await getOrder(request, orderA);
      expect(['NONE', 'CAPTURED']).toContain(beforeA.podStatus);
      const approvedPod = await request.post(`/api/v1/cmrs/${pod.id}/approve`, {
        headers: AUTH,
        data: { note: 'e2e approve' },
      });
      expect(approvedPod.status(), await approvedPod.text()).toBe(200);
      expect(((await approvedPod.json()) as { status: string }).status).toBe('APPROVED');
      const afterA = await getOrder(request, orderA);
      expect(afterA.podStatus).toBe('APPROVED');
      expect(afterA.podStatus).not.toBe(beforeA.podStatus);
      expect(afterA.cmrIds).toContain(pod.id);

      // A pickup record linked to fresh order B is approved, but never sets the proof of delivery.
      const pickup = await createRecordInReview(request, 'pod-clean-100002', 'Review Test Driver', {
        moment: 'pickup',
      });
      created.push(pickup);
      await linkAsClerk(request, pickup, orderB);
      const beforeB = await getOrder(request, orderB);
      const approvedPickup = await request.post(`/api/v1/cmrs/${pickup.id}/approve`, {
        headers: AUTH,
        data: {},
      });
      expect(approvedPickup.status(), await approvedPickup.text()).toBe(200);
      expect(((await approvedPickup.json()) as { status: string }).status).toBe('APPROVED');
      const afterB = await getOrder(request, orderB);
      expect(afterB.podStatus).toBe(beforeB.podStatus);
      expect(afterB.podStatus).not.toBe('APPROVED');
    } finally {
      await rejectAll(request, created);
    }
  });

  test('reject needs a reason and records the decision', async ({ request }) => {
    test.setTimeout(90_000);
    const rec = await createRecordInReview(request, 'pod-reservations-100008');

    // A missing or too short reason is refused at the API boundary (400, nothing is written).
    const noReason = await request.post(`/api/v1/cmrs/${rec.id}/reject`, {
      headers: AUTH,
      data: {},
    });
    expect(noReason.status()).toBe(400);
    expect(((await noReason.json()) as ApiError).error.code).toBe('VALIDATION_ERROR');
    const short = await request.post(`/api/v1/cmrs/${rec.id}/reject`, {
      headers: AUTH,
      data: { reason: ' a ' },
    });
    expect(short.status()).toBe(400);
    const stillReview = await request.get(`/api/v1/cmrs/${rec.id}`, { headers: AUTH });
    expect(((await stillReview.json()) as { status: string }).status).toBe('NEEDS_REVIEW');

    const rejected = await request.post(`/api/v1/cmrs/${rec.id}/reject`, {
      headers: AUTH,
      data: { reason: 'Photo shows another shipment' },
    });
    expect(rejected.status()).toBe(200);
    expect(((await rejected.json()) as { status: string }).status).toBe('REJECTED');
  });

  test('stateless route check, planned endpoints and the webhook target guard', async ({
    request,
  }) => {
    const check = await request.post('/api/v1/route-check', {
      headers: AUTH,
      data: {
        takingOver: { city: 'Antwerp', countryIso2: 'BE' },
        delivery: { city: 'Nuremberg', countryIso2: 'DE' },
        transportDate: '2026-11-10',
        dangerousGoods: false,
        consigneeAcceptsDigital: true,
      },
    });
    expect(check.status(), await check.text()).toBe(200);
    const result = (await check.json()) as {
      verdict: string;
      advisory: string;
      reasons: { ruleId: string; message: string }[];
    };
    expect(result.verdict).toBe('PRINT_REQUIRED');
    expect(result.advisory.length).toBeGreaterThan(10);
    const r1 = result.reasons.find((r) => r.ruleId === 'R1');
    expect(r1, 'rule R1 (Belgium is not an e-CMR party) should be among the reasons').toBeTruthy();
    expect(r1!.message.length).toBeGreaterThan(0);

    const unknownCountry = await request.post('/api/v1/route-check', {
      headers: AUTH,
      data: {
        takingOver: { city: 'Antwerp', countryIso2: 'BE' },
        delivery: { city: 'Nuremberg', countryIso2: 'DE' },
        transportDate: '2026-11-10',
        dangerousGoods: false,
        consigneeAcceptsDigital: true,
        transitOverride: ['ZZ'],
      },
    });
    expect(unknownCountry.status()).toBe(422);
    expect(((await unknownCountry.json()) as ApiError).error.code).toBe('UNKNOWN_COUNTRY');

    // Module A endpoints are planned: authenticated, then 501 in the standard error shape.
    const create = await request.post('/api/v1/cmrs', {
      headers: AUTH,
      data: { dsvOrderId: 'DSV-RD-2026-100001' },
    });
    expect(create.status()).toBe(501);
    expect(((await create.json()) as ApiError).error.code).toBe('NOT_IMPLEMENTED');
    const pdf = await request.get('/api/v1/cmrs/anything/pdf', { headers: AUTH });
    expect(pdf.status()).toBe(501);
    expect(((await pdf.json()) as ApiError).error.code).toBe('NOT_IMPLEMENTED');

    // The production server refuses private and loopback webhook targets (SSRF guard, D-12).
    const hook = await request.post('/api/v1/webhooks', {
      headers: AUTH,
      data: { url: 'https://127.0.0.1/x', events: ['cmr.issued'] },
    });
    expect(hook.status()).toBe(422);
    expect(((await hook.json()) as ApiError).error.code).toBe('URL_NOT_ALLOWED');
  });
});
