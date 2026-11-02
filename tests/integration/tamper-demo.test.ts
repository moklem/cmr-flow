import 'dotenv/config';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createPrismaClient } from '@/lib/db';
import { getBoss } from '@/lib/jobs/boss';
import { verifyRecord } from '@/lib/cmr/chain-loader';
import { loadHistory } from '@/lib/cmr/history';
import { createCmr, mutate } from '@/lib/cmr/service';
import { assertSafeTarget, clientConfig, tamper } from '../../scripts/tamper-demo';
import { captureInput, TEST_URL } from './helpers';

process.env.DATABASE_URL = TEST_URL;

const db = createPrismaClient(TEST_URL, 10);
let client: pg.Client;

async function triggerStates(): Promise<{ tgname: string; tgenabled: string }[]> {
  const res = await client.query<{ tgname: string; tgenabled: string }>(
    `SELECT tgname, tgenabled FROM pg_trigger WHERE tgrelid = '"AuditEvent"'::regclass AND NOT tgisinternal`,
  );
  return res.rows;
}

beforeAll(async () => {
  await getBoss();
  client = new pg.Client(clientConfig(TEST_URL));
  await client.connect();
});

afterAll(async () => {
  await client.end();
  await (await getBoss()).stop({ graceful: false });
  await db.$disconnect();
});

describe('tamper demo (FR-T-06)', () => {
  it('flips the verdict to invalid at the tampered seq and leaves the triggers enabled', async () => {
    const { record } = await createCmr(captureInput(), { db });
    expect((await verifyRecord(record.id, db)).valid).toBe(true);

    expect(await tamper(record.id, 1, client)).toBe(1);

    const verdict = await verifyRecord(record.id, db);
    expect(verdict.valid).toBe(false);
    expect(verdict.brokenAtSeq).toBe(1);

    // triggers are back on: a plain UPDATE is rejected again
    for (const t of await triggerStates()) expect(t.tgenabled).toBe('O');
    await expect(client.query(`UPDATE "AuditEvent" SET type = 'x' WHERE "cmrId" = $1`, [record.id])).rejects.toThrow(
      /immutable table/,
    );
  });

  it('re-enables the triggers when the update fails halfway (bad seq type)', async () => {
    const { record } = await createCmr(captureInput(), { db });
    await expect(tamper(record.id, 'not-a-number' as unknown as number, client)).rejects.toThrow();
    for (const t of await triggerStates()) expect(t.tgenabled).toBe('O');
    // the connection is usable again and the trigger still guards the table
    await expect(client.query(`UPDATE "AuditEvent" SET type = 'x' WHERE "cmrId" = $1`, [record.id])).rejects.toThrow(
      /immutable table/,
    );
    expect((await verifyRecord(record.id, db)).valid).toBe(true);
  });

  it('throws and keeps triggers enabled when no event matches', async () => {
    const { record } = await createCmr(captureInput(), { db });
    await expect(tamper(record.id, 99, client)).rejects.toThrow(/No event with seq 99/);
    for (const t of await triggerStates()) expect(t.tgenabled).toBe('O');
  });

  it('refuses non-local databases unless ALLOW_DEMO_RESET=true', () => {
    expect(() => assertSafeTarget('postgresql://u:p@localhost:5433/cmr', undefined)).not.toThrow();
    expect(() => assertSafeTarget('postgresql://u:p@db.example.com/cmr', undefined)).toThrow(/Refusing/);
    expect(() => assertSafeTarget('postgresql://u:p@db.example.com/cmr', 'false')).toThrow(/Refusing/);
    expect(() => assertSafeTarget('postgresql://u:p@db.example.com/cmr', 'true')).not.toThrow();
    expect(clientConfig('postgresql://u:p@db.example.com/cmr').ssl).toEqual({ rejectUnauthorized: false });
    expect(clientConfig('postgresql://u:p@localhost/cmr').ssl).toBeUndefined();
  });
});

describe('verify page history data (D-11, FR-T-04)', () => {
  it('lists role and name from ActorProfile, and no name once the profile is redacted', async () => {
    const { record } = await createCmr(
      captureInput({ actor: { kind: 'field_user', label: 'Anna Beispiel', deviceId: 'dev-hist-1', ip: '203.0.113.9' } }),
      { db },
    );
    await mutate(
      record.id,
      { kind: 'office_user', label: 'clerk-hist' },
      () => ({ events: [{ type: 'office_edit', payload: { n: 1 } }] }),
      { db },
    );

    const before = await loadHistory(record.id, db);
    expect(before.map((e) => [e.seq, e.type, e.role, e.name, e.redacted])).toEqual([
      [1, 'captured', 'field_user', 'Anna Beispiel', false],
      [2, 'office_edit', 'office_user', 'clerk-hist', false],
    ]);
    expect(before[0]!.shortHash).toHaveLength(12);
    // nothing but role/name/time/hash leaves the loader: no device id or ip
    expect(JSON.stringify(before)).not.toContain('dev-hist-1');
    expect(JSON.stringify(before)).not.toContain('203.0.113.9');

    // redaction touches only the mutable profile; the chain stays valid
    await db.actorProfile.updateMany({ where: { label: 'Anna Beispiel' }, data: { label: null, redactedAt: new Date() } });
    const after = await loadHistory(record.id, db);
    expect(after[0]).toMatchObject({ role: 'field_user', name: null, redacted: true });
    expect(after[1]).toMatchObject({ name: 'clerk-hist', redacted: false });
    expect((await verifyRecord(record.id, db)).valid).toBe(true);
  });
});
