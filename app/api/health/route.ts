import { NextResponse } from 'next/server';
import { prisma } from '@/lib/db';
import { env } from '@/lib/env';
import { log } from '@/lib/log';
import { getBoss } from '@/lib/jobs/boss';

export const dynamic = 'force-dynamic';

const noStore = { 'Cache-Control': 'no-store' };

// Public and unauthenticated: booleans and mode only, no versions or connection details.
export async function GET() {
  try {
    await prisma.$queryRaw`SELECT 1`;
    await getBoss();
    return NextResponse.json(
      {
        ok: true,
        db: true,
        boss: true,
        workers: globalThis.__workersStarted === true,
        mode: env.EXTRACTION_MODE,
      },
      { headers: noStore },
    );
  } catch (err) {
    log.error({ err }, 'health check failed');
    return NextResponse.json({ ok: false }, { status: 503, headers: noStore });
  }
}
