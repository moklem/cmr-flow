import { getFormatter, getTranslations } from 'next-intl/server';
import { ApiKeysPanel, type ApiKeyRow } from '@/components/office/integrations/ApiKeysPanel';
import { DeliveryLog } from '@/components/office/integrations/DeliveryLog';
import { WebhooksPanel, type WebhookRow } from '@/components/office/integrations/WebhooksPanel';
import { AutoRefresh } from '@/components/office/AutoRefresh';
import { listApiKeys } from '@/lib/api/v1/key-admin';
import { requireOfficePage } from '@/lib/auth/dal';
import { log } from '@/lib/log';
import { listDeliveries } from '@/lib/webhooks/log';
import { listSubscriptions } from '@/lib/webhooks/subscriptions';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

function SectionError({ id, message }: { id: string; message: string }) {
  return (
    <section data-testid={id} className="mb-12">
      <p role="alert" className="rounded-lg bg-warn-bg p-4 text-base font-semibold text-warn">
        {message}
      </p>
    </section>
  );
}

/** Admins only (D-10): API keys, webhook subscriptions and the delivery log on one page. */
export default async function IntegrationsPage() {
  await requireOfficePage('admin');
  const t = await getTranslations('admin');
  const format = await getFormatter();
  const day = (iso: string) => format.dateTime(new Date(iso), { dateStyle: 'medium', timeStyle: 'short' });

  // A failing section shows a calm error instead of crashing the page.
  const [keys, hooks, deliveries] = await Promise.allSettled([
    listApiKeys(),
    listSubscriptions(),
    listDeliveries({ limit: 50 }),
  ]);
  for (const r of [keys, hooks, deliveries]) {
    if (r.status === 'rejected') log.error({ err: r.reason instanceof Error ? r.reason.name : 'unknown' }, 'integrations page section failed');
  }

  const keyRows: ApiKeyRow[] | null =
    keys.status === 'fulfilled'
      ? keys.value.map((k) => ({
          id: k.id,
          name: k.name,
          prefix: k.prefix,
          createdLabel: day(k.createdAt),
          lastUsedLabel: k.lastUsedAt ? day(k.lastUsedAt) : null,
          revoked: k.revokedAt !== null,
        }))
      : null;
  const hookRows: WebhookRow[] | null =
    hooks.status === 'fulfilled'
      ? hooks.value.map((h) => ({ id: h.id, url: h.url, events: h.events, createdLabel: day(h.createdAt) }))
      : null;

  return (
    <>
      <AutoRefresh intervalMs={15_000} />
      <h1 className="mb-2 text-2xl font-semibold">{t('heading')}</h1>
      <p className="mb-8 max-w-prose">{t('intro')}</p>
      {keyRows ? <ApiKeysPanel keys={keyRows} /> : <SectionError id="api-keys" message={t('sectionError')} />}
      {hookRows ? <WebhooksPanel webhooks={hookRows} /> : <SectionError id="webhooks" message={t('sectionError')} />}
      {deliveries.status === 'fulfilled' ? (
        <DeliveryLog deliveries={deliveries.value} />
      ) : (
        <SectionError id="delivery-log" message={t('sectionError')} />
      )}
    </>
  );
}
