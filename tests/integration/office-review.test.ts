import 'dotenv/config';
import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createPrismaClient } from '@/lib/db';
import { getBoss } from '@/lib/jobs/boss';
import { verifyRecord } from '@/lib/cmr/chain-loader';
import { createCmr, mutate } from '@/lib/cmr/service';
import { hashPassword } from '@/lib/auth/scrypt';
import { sessionClearCookie, SESSION_COOKIE, signSession } from '@/lib/auth/session';
import { POST as LOGIN } from '@/app/api/internal/office/login/route';
import { POST as LOGOUT } from '@/app/api/internal/office/logout/route';
import { POST as APPROVE } from '@/app/api/internal/office/cmrs/[id]/approve/route';
import { POST as REJECT } from '@/app/api/internal/office/cmrs/[id]/reject/route';
import { GET as GET_OFFICE_FILE } from '@/app/api/internal/office/files/[fileId]/route';
import { captureInput, TEST_URL } from './helpers';

process.env.DATABASE_URL = TEST_URL;
process.env.APP_BASE_URL = 'http://localhost:3000';
const ORIGIN = 'http://localhost:3000';

const db = createPrismaClient(TEST_URL, 8);
const SYSTEM = { kind: 'system', label: 'system' } as const;
const suffix = randomBytes(4).toString('hex');
const CLERK = `clerk_${suffix}`;
const PASSWORD = 'correct horse battery staple';

let clerkCookie = '';
let ipCounter = 0;
const nextIp = () => `10.9.${Math.floor(++ipCounter / 250)}.${ipCounter % 250}`;

async function makeReviewable(flagCodes: string[] = [], reviewStatus: 'NEEDS_REVIEW' | 'PROCESSING' = 'NEEDS_REVIEW') {
  const { record } = await createCmr(captureInput(), { db });
  if (reviewStatus !== 'PROCESSING') {
    await mutate(
      record.id,
      SYSTEM,
      () => ({
        events: [],
        projection: { reviewStatus, flagCodes, orderRef: 'DSV-RD-2026-100001', consigneeName: 'Test Consignee' },
      }),
      { db },
    );
  }
  return record;
}

const ctx = (id: string) => ({ params: Promise.resolve({ id }) });

function post(path: string, body: unknown, opts: { cookie?: string; origin?: string | null; ip?: string } = {}) {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  const origin = opts.origin === undefined ? ORIGIN : opts.origin;
  if (origin) headers.origin = origin;
  if (opts.cookie) headers.cookie = opts.cookie;
  if (opts.ip) headers['x-forwarded-for'] = opts.ip;
  return new Request(`${ORIGIN}${path}`, { method: 'POST', headers, body: JSON.stringify(body) });
}

const approve = (id: string, body: unknown = {}, o: Parameters<typeof post>[2] = { cookie: clerkCookie }) =>
  APPROVE(post(`/api/internal/office/cmrs/${id}/approve`, body, o), ctx(id));
const reject = (id: string, body: unknown, o: Parameters<typeof post>[2] = { cookie: clerkCookie }) =>
  REJECT(post(`/api/internal/office/cmrs/${id}/reject`, body, o), ctx(id));

async function events(cmrId: string) {
  return db.auditEvent.findMany({ where: { cmrId }, orderBy: { seq: 'asc' } });
}

describe('office login, approve and reject (FR-O-01, FR-O-03)', () => {
  beforeAll(async () => {
    await getBoss();
    const user = await db.officeUser.create({
      data: { username: CLERK, passwordHash: await hashPassword(PASSWORD), role: 'clerk' },
    });
    clerkCookie = `${SESSION_COOKIE}=${await signSession({ sub: user.id, username: user.username, role: 'clerk' })}`;
  });

  afterAll(async () => {
    // Other suites count office users (seed.test), so leave none behind.
    await db.officeUser.deleteMany({ where: { username: CLERK } });
    await (await getBoss()).stop({ graceful: false });
    await db.$disconnect();
  });

  describe('login', () => {
    it('sets an httpOnly lax session cookie on success', async () => {
      const res = await LOGIN(post('/api/internal/office/login', { username: CLERK, password: PASSWORD }, { ip: nextIp() }));
      expect(res.status).toBe(200);
      const cookie = res.headers.get('set-cookie') ?? '';
      expect(cookie).toContain(`${SESSION_COOKIE}=`);
      expect(cookie).toContain('HttpOnly');
      expect(cookie).toContain('SameSite=Lax');
    });

    it('answers unknown user and wrong password identically (no enumeration)', async () => {
      const unknown = await LOGIN(post('/api/internal/office/login', { username: 'nobody_' + suffix, password: 'whatever' }, { ip: nextIp() }));
      const wrong = await LOGIN(post('/api/internal/office/login', { username: CLERK, password: 'wrong password' }, { ip: nextIp() }));
      expect(unknown.status).toBe(401);
      expect(wrong.status).toBe(401);
      expect(await unknown.json()).toEqual(await wrong.json());
      expect(unknown.headers.get('set-cookie')).toBeNull();
    });

    it('throttles after 5 failures from one address', async () => {
      const ip = nextIp();
      for (let i = 0; i < 5; i++) {
        const r = await LOGIN(post('/api/internal/office/login', { username: CLERK, password: 'bad' + i }, { ip }));
        expect(r.status).toBe(401);
      }
      const blocked = await LOGIN(post('/api/internal/office/login', { username: CLERK, password: PASSWORD }, { ip }));
      expect(blocked.status).toBe(429);
      expect(((await blocked.json()) as { error: { code: string } }).error.code).toBe('LOGIN_THROTTLED');
    });

    it('refuses a login POST from a foreign origin', async () => {
      const res = await LOGIN(post('/api/internal/office/login', { username: CLERK, password: PASSWORD }, { origin: 'https://evil.example', ip: nextIp() }));
      expect(res.status).toBe(403);
    });

    it('logout clears the cookie', async () => {
      const res = await LOGOUT(post('/api/internal/office/logout', {}));
      expect(res.status).toBe(200);
      expect(res.headers.get('set-cookie')).toBe(sessionClearCookie());
    });
  });

  describe('guards', () => {
    it('unauthenticated approve and reject -> 401', async () => {
      const rec = await makeReviewable();
      expect((await approve(rec.id, {}, {})).status).toBe(401);
      expect((await reject(rec.id, { reason: 'unreadable' }, {})).status).toBe(401);
      const stored = await db.cmrRecord.findUniqueOrThrow({ where: { id: rec.id } });
      expect(stored.reviewStatus).toBe('NEEDS_REVIEW');
    });

    it('a forged session cookie -> 401', async () => {
      const rec = await makeReviewable();
      const forged = `${SESSION_COOKIE}=${await signSession({ sub: 'x', username: 'admin', role: 'admin' }, { secret: 'a-completely-different-secret-of-32-chars!!' })}`;
      expect((await approve(rec.id, {}, { cookie: forged })).status).toBe(401);
    });

    it('wrong Origin -> 403 CSRF_ORIGIN even with a valid session', async () => {
      const rec = await makeReviewable();
      const res = await approve(rec.id, {}, { cookie: clerkCookie, origin: 'https://evil.example' });
      expect(res.status).toBe(403);
      expect(((await res.json()) as { error: { code: string } }).error.code).toBe('CSRF_ORIGIN');
      const noOrigin = await approve(rec.id, {}, { cookie: clerkCookie, origin: null });
      expect(noOrigin.status).toBe(403);
    });

    it('the office file route needs a session', async () => {
      const rec = await makeReviewable();
      const file = await db.fileRef.findFirstOrThrow({ where: { cmrId: rec.id, kind: 'ORIGINAL_PAGE' } });
      const fctx = { params: Promise.resolve({ fileId: file.id }) };
      const anon = await GET_OFFICE_FILE(new Request(`${ORIGIN}/api/internal/office/files/${file.id}`), fctx);
      expect(anon.status).toBe(401);
      const ok = await GET_OFFICE_FILE(
        new Request(`${ORIGIN}/api/internal/office/files/${file.id}`, { headers: { cookie: clerkCookie } }),
        fctx,
      );
      expect(ok.status).toBe(200);
      expect(ok.headers.get('content-type')).toBe('image/jpeg');
      expect(ok.headers.get('cache-control')).toBe('private, no-store');
      expect(ok.headers.get('x-content-type-options')).toBe('nosniff');
      expect(new Uint8Array(await ok.arrayBuffer()).byteLength).toBe(file.bytes);
      const missing = await GET_OFFICE_FILE(
        new Request(`${ORIGIN}/api/internal/office/files/nope`, { headers: { cookie: clerkCookie } }),
        { params: Promise.resolve({ fileId: 'nope' }) },
      );
      expect(missing.status).toBe(404);
    });
  });

  describe('approve', () => {
    it('is blocked (422) while a block flag is open', async () => {
      const rec = await makeReviewable(['ORDER_UNMATCHED', 'LOW_CONFIDENCE']);
      const res = await approve(rec.id);
      expect(res.status).toBe(422);
      expect(((await res.json()) as { error: { code: string } }).error.code).toBe('BLOCKING_FLAGS');
      const stored = await db.cmrRecord.findUniqueOrThrow({ where: { id: rec.id } });
      expect(stored.reviewStatus).toBe('NEEDS_REVIEW');
      expect((await events(rec.id)).map((e) => e.type)).not.toContain('approved');
    });

    it('is refused (409) while the record is still processing', async () => {
      const rec = await makeReviewable([], 'PROCESSING');
      const res = await approve(rec.id);
      expect(res.status).toBe(409);
      expect(((await res.json()) as { error: { code: string } }).error.code).toBe('NOT_REVIEWABLE');
    });

    it('approves a NEEDS_REVIEW record with warn flags: office actor, sticky decision, webhook row, valid chain', async () => {
      const sub = await db.webhookSubscription.create({
        data: { url: 'https://example.invalid/hook', events: ['cmr.approved', 'cmr.rejected'], secret: 'test-secret' },
      });
      try {
        const rec = await makeReviewable(['LOW_CONFIDENCE']);
        const res = await approve(rec.id, { note: 'Checked against the order' });
        expect(res.status).toBe(200);
        const body = (await res.json()) as { reviewStatus: string; decidedBy: string; changed: boolean };
        expect(body).toMatchObject({ reviewStatus: 'APPROVED', decidedBy: 'office', changed: true });

        const stored = await db.cmrRecord.findUniqueOrThrow({ where: { id: rec.id } });
        expect(stored.reviewStatus).toBe('APPROVED');
        expect(stored.decidedBy).toBe('office');
        expect(stored.decidedAt).not.toBeNull();

        const evs = await events(rec.id);
        const ev = evs.find((e) => e.type === 'approved')!;
        expect(ev.payload).toMatchObject({ by: 'office', note: 'Checked against the order' });
        const actor = ev.actor as { ref: string; kind: string };
        expect(actor.kind).toBe('office_user');
        // The chain holds a pseudonymous ref only; the profile carries the username.
        expect(JSON.stringify(ev.canonical)).not.toContain(CLERK);
        const profile = await db.actorProfile.findUniqueOrThrow({ where: { id: actor.ref } });
        expect(profile.label).toBe(CLERK);

        const deliveries = await db.webhookDelivery.findMany({ where: { cmrId: rec.id, subscriptionId: sub.id } });
        expect(deliveries.map((d) => d.event)).toEqual(['cmr.approved']);
        expect((await verifyRecord(rec.id, db)).valid).toBe(true);
      } finally {
        await db.webhookDelivery.deleteMany({ where: { subscriptionId: sub.id } });
        await db.webhookSubscription.delete({ where: { id: sub.id } });
      }
    });

    it('a repeated approval writes no second event', async () => {
      const rec = await makeReviewable();
      await approve(rec.id);
      const again = await approve(rec.id);
      expect(again.status).toBe(200);
      expect(((await again.json()) as { changed: boolean }).changed).toBe(false);
      expect((await events(rec.id)).filter((e) => e.type === 'approved')).toHaveLength(1);
    });
  });

  describe('reject', () => {
    it('stores the reason, writes a rejected event by an office actor and keeps the chain valid', async () => {
      const rec = await makeReviewable(['LOW_CONFIDENCE']);
      const res = await reject(rec.id, { reason: '  Photo cut off at the bottom  ' });
      expect(res.status).toBe(200);
      const stored = await db.cmrRecord.findUniqueOrThrow({ where: { id: rec.id } });
      expect(stored.reviewStatus).toBe('REJECTED');
      expect(stored.rejectReason).toBe('Photo cut off at the bottom');
      expect(stored.decidedBy).toBe('office');

      const ev = (await events(rec.id)).find((e) => e.type === 'rejected')!;
      expect(ev.payload).toMatchObject({ reason: 'Photo cut off at the bottom' });
      const actor = ev.actor as { ref: string; kind: string };
      expect(actor.kind).toBe('office_user');
      const profile = await db.actorProfile.findUniqueOrThrow({ where: { id: actor.ref } });
      expect(profile.label).toBe(CLERK);
      expect((await verifyRecord(rec.id, db)).valid).toBe(true);
    });

    it('requires a reason (422) and rejects oversized input at the schema', async () => {
      const rec = await makeReviewable();
      for (const reason of ['', '  ', 'ab']) {
        const res = await reject(rec.id, { reason });
        expect(res.status).toBe(422);
      }
      const huge = await reject(rec.id, { reason: 'x'.repeat(2001) });
      expect(huge.status).toBe(400);
      const tooLong = await reject(rec.id, { reason: 'x'.repeat(501) });
      expect(tooLong.status).toBe(422);
      const missing = await reject(rec.id, {});
      expect(missing.status).toBe(400);
      const stored = await db.cmrRecord.findUniqueOrThrow({ where: { id: rec.id } });
      expect(stored.reviewStatus).toBe('NEEDS_REVIEW');
    });

    it('stores markup as inert text (no sanitising, no execution path)', async () => {
      const rec = await makeReviewable();
      await reject(rec.id, { reason: '<script>alert(1)</script> unreadable' });
      const stored = await db.cmrRecord.findUniqueOrThrow({ where: { id: rec.id } });
      expect(stored.rejectReason).toBe('<script>alert(1)</script> unreadable');
    });
  });

  describe('changing a decision', () => {
    it('approve -> reject -> approve are each a new event and the last decision wins', async () => {
      const rec = await makeReviewable();
      expect((await approve(rec.id)).status).toBe(200);
      expect((await reject(rec.id, { reason: 'Wrong consignee' })).status).toBe(200);
      let stored = await db.cmrRecord.findUniqueOrThrow({ where: { id: rec.id } });
      expect(stored.reviewStatus).toBe('REJECTED');
      expect(stored.rejectReason).toBe('Wrong consignee');

      expect((await approve(rec.id)).status).toBe(200);
      stored = await db.cmrRecord.findUniqueOrThrow({ where: { id: rec.id } });
      expect(stored.reviewStatus).toBe('APPROVED');
      expect(stored.rejectReason).toBeNull();

      expect((await events(rec.id)).map((e) => e.type)).toEqual(['captured', 'approved', 'rejected', 'approved']);
      expect((await verifyRecord(rec.id, db)).valid).toBe(true);
    });
  });
});
