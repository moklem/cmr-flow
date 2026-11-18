import { notFound } from 'next/navigation';
import { DemoResetPanel } from '@/components/office/DemoResetPanel';
import { requireOfficePage } from '@/lib/auth/dal';
import { env } from '@/lib/env';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/**
 * Admin-only demo reset (D-16). The page does not exist (404) unless ALLOW_DEMO_RESET=true, the same
 * rule as the endpoint, so a normal deployment does not advertise it.
 */
export default async function DemoResetPage() {
  await requireOfficePage('admin');
  if (!env.ALLOW_DEMO_RESET) notFound();
  return <DemoResetPanel />;
}
