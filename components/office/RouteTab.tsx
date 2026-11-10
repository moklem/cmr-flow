import { Check, ExternalLink, Info, OctagonAlert, Route as RouteIcon, TriangleAlert } from 'lucide-react';
import { getFormatter, getLocale, getTranslations } from 'next-intl/server';
import { Chip } from '@/components/ui/Chip';
import { RouteOverride } from '@/components/office/RouteOverride';
import { loadIsoCountries } from '@/lib/data/loaders';
import { flagParams, reasonParams, type ParamFormatters } from '@/lib/route/format';
import { routeCheckResultSchema } from '@/lib/route/schema';
import { routeAdvisoryKey } from '@/lib/legal/labels';
import type { Verdict } from '@/lib/route/types';

const BANNER: Record<Verdict, { box: string; Icon: typeof Check }> = {
  DIGITAL_OK: { box: 'bg-ok-bg text-ok', Icon: Check },
  PRINT_RECOMMENDED: { box: 'bg-warn-bg text-warn', Icon: TriangleAlert },
  PRINT_REQUIRED: { box: 'bg-bad-bg text-bad', Icon: OctagonAlert },
};

/** Only plain https links from the rules data are rendered as links (T-02-77). */
function safeHttpsUrl(url: string | null): string | null {
  if (!url) return null;
  try {
    const u = new URL(url);
    return u.protocol === 'https:' ? u.toString() : null;
  } catch {
    return null;
  }
}

/**
 * Route check tab (FR-R-06). Everything comes from the stored result of the route job; this component
 * never calls a provider. Texts are message keys filled with the stored params, country names come from
 * Intl.DisplayNames in the viewer's language. The advisory sentence is always shown (D-07).
 */
export async function RouteTab({
  cmrId,
  routeCheck,
  linkedToOrder,
}: {
  cmrId: string;
  routeCheck: unknown;
  linkedToOrder: boolean;
}) {
  const t = await getTranslations('route');
  const tRoot = await getTranslations();
  const format = await getFormatter();
  const locale = await getLocale();

  const names = new Intl.DisplayNames([locale], { type: 'region' });
  const country = (iso2: string): string => {
    try {
      return names.of(iso2) ?? iso2;
    } catch {
      return iso2;
    }
  };
  const date = (iso: string): string => {
    const d = new Date(`${iso}T00:00:00Z`);
    return Number.isNaN(d.getTime()) ? iso : format.dateTime(d, { dateStyle: 'medium', timeZone: 'UTC' });
  };
  const formatters: ParamFormatters = { country, date };

  const advisory = (rulesDate: string | null) => (
    <p data-testid="route-advisory" className="text-base text-ink-muted">
      {tRoot(routeAdvisoryKey())}
      {rulesDate && <> &middot; {t('rulesDate', { date: date(rulesDate) })}</>}
    </p>
  );

  if (routeCheck === null || routeCheck === undefined) {
    return (
      <div className="flex flex-col gap-4" data-testid="route-tab">
        <p className="rounded-lg bg-panel p-4 text-base" data-testid="route-none">
          {t('none')}
        </p>
        {advisory(null)}
        <RouteOverride cmrId={cmrId} state={null} />
      </div>
    );
  }

  const parsed = routeCheckResultSchema.safeParse(routeCheck);
  if (!parsed.success) {
    return (
      <div className="flex flex-col gap-4" data-testid="route-tab">
        <p className="rounded-lg bg-panel p-4 text-base" data-testid="route-unreadable">
          {t('unreadable')}
        </p>
        {advisory(null)}
        <RouteOverride cmrId={cmrId} state={null} />
      </div>
    );
  }

  const r = parsed.data;
  const banner = BANNER[r.verdict];
  const stale = r.flags.find((f) => f.code === 'RULES_STALE');
  const overridden = r.route.overridden || Boolean(r.override);
  const source = r.input?.source ?? (linkedToOrder ? 'order' : 'cmr');
  const listedFlags = r.flags.filter((f) => f.code !== 'RULES_STALE');

  const known = [...loadIsoCountries()].sort();
  const countryNames: Record<string, string> = {};
  for (const code of known) countryNames[code] = country(code);
  for (const code of [r.countries.start, r.countries.end]) countryNames[code] ??= country(code);

  return (
    <div className="flex flex-col gap-5" data-testid="route-tab">
      <h3 className="text-xl font-semibold">{t('tab.heading')}</h3>

      <div
        data-testid="route-verdict"
        data-verdict={r.verdict}
        className={`flex items-center gap-3 rounded-lg px-4 py-3 text-xl font-semibold ${banner.box}`}
      >
        <banner.Icon aria-hidden="true" size={28} strokeWidth={2} />
        <span>{t(`banner.${r.verdict}`)}</span>
      </div>

      {advisory(r.dataVersion.oldestCheckedOn)}

      {stale && (
        <p
          role="status"
          data-testid="route-stale"
          className="flex items-center gap-2 rounded-lg bg-warn-bg px-3 py-2 text-base text-warn"
        >
          <TriangleAlert aria-hidden="true" size={20} />
          {t('stale', { date: date(String(stale.params.date ?? r.dataVersion.oldestCheckedOn)) })}
        </p>
      )}

      <p className="text-base" data-testid="route-inputs">
        {t('inputs.transportDate', { date: date(r.transportDate) })}
        {' · '}
        <span data-testid="route-input-source" data-source={source}>
          {t(`inputs.${source}`)}
        </span>
        {r.route.distanceKm !== null && r.route.durationH !== null && (
          <>
            {' · '}
            {t('distance', {
              km: format.number(Math.round(r.route.distanceKm)),
              hours: format.number(Math.round(r.route.durationH * 10) / 10),
            })}
          </>
        )}
      </p>

      <section aria-labelledby="route-countries-h">
        <h4 id="route-countries-h" className="mb-2 text-base font-semibold text-ink-muted">
          {t('countries.heading')}
        </h4>
        <ul className="flex flex-wrap items-center gap-2" data-testid="route-countries">
          <li>
            <span
              data-testid="route-country"
              data-role="start"
              data-iso2={r.countries.start}
              className="inline-flex min-h-10 items-center gap-2 rounded-full bg-panel px-3 text-base font-semibold"
            >
              <span className="text-ink-muted">{t('countries.start')}</span>
              {country(r.countries.start)}
            </span>
          </li>
          {r.countries.transit.length === 0 ? (
            <li className="text-base text-ink-muted">{t('countries.noTransit')}</li>
          ) : (
            r.countries.transit.map((c) => (
              <li key={c.iso2}>
                <span
                  data-testid="route-country"
                  data-role="transit"
                  data-iso2={c.iso2}
                  className="inline-flex min-h-10 items-center gap-2 rounded-full border-2 border-line bg-surface px-3 text-base font-semibold"
                >
                  <span className="text-ink-muted">{t('countries.transit')}</span>
                  {country(c.iso2)}
                  <span className="font-normal tabular-nums text-ink-muted">
                    {c.km !== null ? `${format.number(Math.round(c.km))} km` : ''}
                  </span>
                </span>
              </li>
            ))
          )}
          <li>
            <span
              data-testid="route-country"
              data-role="end"
              data-iso2={r.countries.end}
              className="inline-flex min-h-10 items-center gap-2 rounded-full bg-panel px-3 text-base font-semibold"
            >
              <span className="text-ink-muted">{t('countries.end')}</span>
              {country(r.countries.end)}
            </span>
          </li>
          {overridden && (
            <li>
              <Chip tone="info">{t('countries.overridden')}</Chip>
            </li>
          )}
        </ul>
      </section>

      {r.route.quality === 'countries_only' && (
        <p className="flex items-center gap-2 rounded-lg bg-info-bg px-3 py-2 text-base text-info" data-testid="route-quality">
          <Info aria-hidden="true" size={20} />
          {t('quality.countries_only')}
        </p>
      )}
      {r.route.ferryInferred && (
        <p className="flex items-center gap-2 rounded-lg bg-info-bg px-3 py-2 text-base text-info" data-testid="route-ferry-inferred">
          <Info aria-hidden="true" size={20} />
          {t('quality.ferryInferred')}
        </p>
      )}

      <section aria-labelledby="route-reasons-h">
        <h4 id="route-reasons-h" className="mb-2 text-base font-semibold text-ink-muted">
          {t('reasonsHeading')}
        </h4>
        {r.reasons.length === 0 ? (
          <p className="text-base">{t('noReasons')}</p>
        ) : (
          <ul className="flex flex-col gap-3">
            {r.reasons.map((reason, i) => {
              const href = safeHttpsUrl(reason.sourceUrl);
              return (
                <li
                  key={`${reason.ruleId}-${i}`}
                  data-testid="route-reason"
                  data-rule={reason.ruleId}
                  className="rounded-lg bg-panel p-3 text-base"
                >
                  <div className="mb-1 flex items-center gap-2">
                    <Chip tone={reason.outcome === 'PRINT_REQUIRED' ? 'bad' : reason.outcome === 'PRINT_RECOMMENDED' ? 'warn' : 'ok'}>
                      {t(`verdict.${reason.outcome}`)}
                    </Chip>
                    <span className="font-semibold">{reason.ruleId}</span>
                  </div>
                  <p>{t(`reasons.${reason.ruleId}`, reasonParams(reason, formatters))}</p>
                  <p className="mt-1 text-ink-muted">
                    {t('basisLabel')}: {reason.basis}
                  </p>
                  {href && (
                    <a
                      href={href}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="mt-1 inline-flex min-h-12 items-center gap-1 font-semibold underline"
                    >
                      <ExternalLink aria-hidden="true" size={18} />
                      {t('sourceLink')}
                    </a>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {listedFlags.length > 0 && (
        <section aria-labelledby="route-flags-h">
          <h4 id="route-flags-h" className="mb-2 text-base font-semibold text-ink-muted">
            {t('flagsHeading')}
          </h4>
          <ul className="flex flex-col gap-2" data-testid="route-flags">
            {listedFlags.map((f) => (
              <li
                key={f.id}
                data-testid="route-flag"
                data-code={f.code}
                className="flex items-start gap-2 rounded-lg bg-panel p-3 text-base"
              >
                {f.code === 'FERRY' || f.code === 'CUSTOMS_BORDER' ? (
                  <RouteIcon aria-hidden="true" size={20} className="mt-0.5 shrink-0" />
                ) : (
                  <Info aria-hidden="true" size={20} className="mt-0.5 shrink-0" />
                )}
                <span>{t(`flags.${f.id}`, flagParams(f, formatters))}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <RouteOverride
        key={`${r.countries.transit.map((c) => c.iso2).join(',')}|${r.override?.at ?? ''}|${r.evaluatedAt}`}
        cmrId={cmrId}
        state={{
          start: r.countries.start,
          end: r.countries.end,
          transit: r.countries.transit.map((c) => c.iso2),
          overridden,
          override: r.override
            ? {
                transit: r.override.transit,
                reason: r.override.reason,
                by: r.override.by,
                at: format.dateTime(new Date(r.override.at), { dateStyle: 'medium', timeStyle: 'short' }),
              }
            : null,
          knownCountries: known,
          countryNames,
        }}
      />
    </div>
  );
}
