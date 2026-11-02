import 'dotenv/config';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import pg from 'pg';

const DEFAULT_TEST_URL = 'postgresql://cmr:cmr@localhost:5433/cmr_test';

/**
 * Reset the dedicated test database (public + pgboss schemas) and apply all migrations.
 * Runs once before the integration project.
 */
export default async function setup(): Promise<void> {
  const url = process.env.TEST_DATABASE_URL ?? DEFAULT_TEST_URL;
  if (!/_test(\?|$)/.test(url)) {
    throw new Error(`Refusing to reset a database that does not end in _test: ${url}`);
  }

  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    await client.query('DROP SCHEMA IF EXISTS public CASCADE');
    await client.query('DROP SCHEMA IF EXISTS pgboss CASCADE');
    await client.query('CREATE SCHEMA public');
  } finally {
    await client.end();
  }

  // Run the prisma CLI through node directly: cross-platform, no shell needed.
  const prismaCli = createRequire(import.meta.url).resolve('prisma/build/index.js');
  execFileSync(process.execPath, [prismaCli, 'migrate', 'deploy'], {
    env: { ...process.env, DATABASE_URL: url },
    stdio: 'inherit',
  });

  process.env.DATABASE_URL = url;
  process.env.TEST_DATABASE_URL = url;
}
