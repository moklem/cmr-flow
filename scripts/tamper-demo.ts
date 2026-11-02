/**
 * Demo of tamper evidence (FR-T-06, SPEC scenario 6).
 *
 *   pnpm tamper:demo -- <publicId|cmrId> [--seq N]
 *
 * Edits one AuditEvent payload behind the application's back. The immutability triggers are
 * switched off for exactly one statement and ALWAYS switched back on (finally). Afterwards the
 * verify page /v/{token} must show "Integrity check failed".
 *
 * `ALTER TABLE ... DISABLE TRIGGER USER` (not ALL) works for the table owner without superuser and
 * leaves the internal FK triggers alone. The change runs in one transaction, so even a killed
 * process cannot leave the triggers disabled.
 */
import 'dotenv/config';
import { pathToFileURL } from 'node:url';
import pg from 'pg';

export type PgQueryable = Pick<pg.Client, 'query'>;

function hostOf(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return '';
  }
}

export function isLocalUrl(url: string): boolean {
  return ['localhost', '127.0.0.1', '::1', '[::1]'].includes(hostOf(url));
}

/** Protects a real database: non-local targets need ALLOW_DEMO_RESET=true. */
export function assertSafeTarget(url: string, allowDemoReset: string | undefined): void {
  if (isLocalUrl(url)) return;
  if (allowDemoReset?.trim().toLowerCase() === 'true') return;
  throw new Error(
    `Refusing to tamper with a non-local database (${hostOf(url) || 'unknown host'}). Set ALLOW_DEMO_RESET=true to allow it.`,
  );
}

/** pg options for a URL; hosted databases (Render) need TLS (RESEARCH Pitfall 14). */
export function clientConfig(url: string): pg.ClientConfig {
  return isLocalUrl(url)
    ? { connectionString: url }
    : { connectionString: url, ssl: { rejectUnauthorized: false } };
}

/**
 * Change the payload of event `seq` of `cmrId`. The triggers are re-enabled in `finally`, also
 * when the UPDATE fails. Returns the number of tampered rows (throws when no row matched).
 */
export async function tamper(cmrId: string, seq: number, client: PgQueryable): Promise<number> {
  let tampered = 0;
  try {
    await client.query('BEGIN');
    await client.query('ALTER TABLE "AuditEvent" DISABLE TRIGGER USER');
    const res = await client.query(
      `UPDATE "AuditEvent" SET payload = jsonb_set(payload, '{tampered}', 'true'::jsonb) WHERE "cmrId" = $1 AND seq = $2`,
      [cmrId, seq],
    );
    tampered = res.rowCount ?? 0;
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    // Belt and braces: after commit/rollback the triggers must be on, whatever happened above.
    await client.query('ALTER TABLE "AuditEvent" ENABLE TRIGGER USER');
  }
  if (tampered === 0) throw new Error(`No event with seq ${seq} found for record ${cmrId}`);
  return tampered;
}

async function main(): Promise<void> {
  const args = process.argv.slice(2).filter((a) => a !== '--');
  const seqFlag = args.indexOf('--seq');
  const seq = seqFlag >= 0 ? Number(args[seqFlag + 1]) : 1;
  const ref = args.find((a, i) => !a.startsWith('--') && i !== seqFlag + 1);
  if (!ref || !Number.isInteger(seq) || seq < 1) {
    console.error('Usage: pnpm tamper:demo -- <publicId|cmrId> [--seq N]');
    process.exit(2);
  }

  const url = process.env.DATABASE_URL;
  if (!url) {
    console.error('DATABASE_URL is not set');
    process.exit(2);
  }
  assertSafeTarget(url, process.env.ALLOW_DEMO_RESET);

  const client = new pg.Client(clientConfig(url));
  await client.connect();
  try {
    const rec = await client.query<{ id: string; publicId: string }>(
      'SELECT id, "publicId" FROM "CmrRecord" WHERE id = $1 OR "publicId" = $1',
      [ref],
    );
    const row = rec.rows[0];
    if (!row) throw new Error(`Record not found: ${ref}`);

    await tamper(row.id, seq, client);

    const link = await client.query<{ token: string }>(
      `SELECT token FROM "ShareLink" WHERE "cmrId" = $1 AND scope = 'VIEW' AND "revokedAt" IS NULL ORDER BY "createdAt" LIMIT 1`,
      [row.id],
    );
    const base = process.env.APP_BASE_URL ?? 'http://localhost:3000';
    console.log(`Tampered with event #${seq} of ${row.publicId}. Triggers are enabled again.`);
    console.log(link.rows[0] ? `Check it at: ${base}/v/${link.rows[0].token}` : 'No view link exists for this record.');
    console.log('Expected: Integrity check failed');
  } finally {
    await client.end();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err: unknown) => {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
