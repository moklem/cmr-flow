import 'dotenv/config';
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import pg from 'pg';
import { E2E_API_KEY, E2E_BACKOFFICE_USERS } from './office-users';

const E2E_DATABASE_URL =
  process.env.E2E_DATABASE_URL ?? 'postgresql://cmr:cmr@localhost:5433/cmr_e2e';

/**
 * Resets the application schema of the E2E database, migrates, seeds (once a seed exists) and
 * creates one capture link for the specs.
 *
 * Playwright starts the webServer BEFORE globalSetup, so the running app has already created the
 * pg-boss schema in this database. Only `public` is reset here; dropping `pgboss` underneath a
 * live worker would break it.
 */
export default async function globalSetup(): Promise<void> {
  if (!/_e2e(\?|$)/.test(E2E_DATABASE_URL)) {
    throw new Error(`Refusing to reset a database that does not end in _e2e: ${E2E_DATABASE_URL}`);
  }

  const admin = new pg.Client({ connectionString: E2E_DATABASE_URL });
  await admin.connect();
  try {
    await admin.query('DROP SCHEMA IF EXISTS public CASCADE');
    await admin.query('CREATE SCHEMA public');
  } finally {
    await admin.end();
  }

  // The seed hashes BACKOFFICE_USERS into OfficeUser; the e2e specs log in with these accounts.
  const env = {
    ...process.env,
    DATABASE_URL: E2E_DATABASE_URL,
    BACKOFFICE_USERS: E2E_BACKOFFICE_USERS,
    // The demo API key (D-10): its hash is seeded so api-v1.spec.ts can call /api/v1.
    SEED_API_KEY: E2E_API_KEY,
  };
  const prismaCli = createRequire(import.meta.url).resolve('prisma/build/index.js');
  execFileSync(process.execPath, [prismaCli, 'migrate', 'deploy'], { env, stdio: 'inherit' });

  if (existsSync(path.resolve('prisma/seed.ts'))) {
    execFileSync(process.execPath, ['--import', 'tsx', 'prisma/seed.ts'], { env, stdio: 'inherit' });
  }

  const captureToken = randomBytes(32).toString('base64url');
  const client = new pg.Client({ connectionString: E2E_DATABASE_URL });
  await client.connect();
  try {
    await client.query('INSERT INTO "CaptureLink" (token, label) VALUES ($1, $2)', [
      captureToken,
      'E2E dock',
    ]);
  } finally {
    await client.end();
  }

  writeFileSync(path.resolve('tests/e2e/.state.json'), JSON.stringify({ captureToken }));
}
