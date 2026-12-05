/**
 * Pitch archive (SPEC 24.17), command line:
 *
 *   pnpm pitch:archive
 *
 * Builds the sixteen invented, already decided records of prisma/seed-data/archive-records.ts in the
 * database of DATABASE_URL (run `pnpm db:seed` first: it needs the Demo dock link). Idempotent: an
 * archive record that exists is kept. On the hosted pitch instance the admin demo reset does the same
 * when DEMO_ARCHIVE_RECORDS=true.
 */
import 'dotenv/config';
import { archiveClerk } from '@/lib/demo/route';
import { seedArchiveRecords } from '@/lib/demo/seed-archive';
import { prisma } from '@/lib/db';

async function main(): Promise<void> {
  const link = await prisma.captureLink.findFirst({ where: { label: 'Demo dock' } });
  if (!link) throw new Error('No "Demo dock" capture link: run `pnpm db:seed` first.');
  const result = await seedArchiveRecords({ captureLinkToken: link.token, clerk: archiveClerk() });
  console.log(`Archive records ready: ${result.seeded.length}`);
  if (result.missing.length > 0) {
    console.error(`Failed: ${result.missing.join(', ')}`);
    process.exitCode = 1;
  }
}

main()
  .catch((err: unknown) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
