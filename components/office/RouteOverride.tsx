'use client';

import { OctagonAlert, RotateCcw, X } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useId, useState } from 'react';

export type RouteOverrideState = {
  start: string;
  end: string;
  /** Transit countries of the stored result (computed or overridden). */
  transit: string[];
  overridden: boolean;
  /** `at` is already formatted for the viewer on the server. */
  override: { transit: string[]; reason: string; by: string; at: string } | null;
  knownCountries: string[];
  countryNames: Record<string, string>;
};

// A disabled button looks flat and grey (not just faded), so it never reads as "ready but broken".
const BUTTON =
  'min-h-12 rounded-lg border-2 border-ink bg-surface px-4 text-base font-semibold disabled:cursor-not-allowed disabled:border-line disabled:bg-panel disabled:text-ink-muted';
const PRIMARY =
  'min-h-12 rounded-lg border-2 border-ink bg-ink px-4 text-base font-semibold text-surface disabled:cursor-not-allowed disabled:border-line disabled:bg-panel disabled:text-ink-muted';

type Action = 'rerun' | 'override' | 'reset';
type ErrorKey = 'UNKNOWN_COUNTRY' | 'REASON_TOO_LONG' | 'NO_ROUTE_INPUT' | 'generic';

function sameSet(a: string[], b: string[]): boolean {
  if (a.length !== b.length) return false;
  const sb = new Set(b);
  return a.every((x) => sb.has(x));
}

/**
 * Client island of the Route check tab. `state === null` means there is no readable stored result: only
 * Re-run is offered. Otherwise a clerk edits the transit list with a short reason (D-08); the server
 * validates again, recomputes the verdict and writes an audited route_override event (plan 09).
 */
export function RouteOverride({ cmrId, state }: { cmrId: string; state: RouteOverrideState | null }) {
  const t = useTranslations('route');
  const router = useRouter();
  const ids = useId();
  const [list, setList] = useState<string[]>(state?.transit ?? []);
  const [code, setCode] = useState('');
  const [codeError, setCodeError] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState<Action | null>(null);
  const [error, setError] = useState<ErrorKey | null>(null);

  const trimmed = reason.trim();
  const nameOf = (c: string) => state?.countryNames[c] ?? c;

  // A code typed into the field but not yet added with "Add country" still counts: Save adds it.
  const pending = code.trim().toUpperCase();
  const pendingProblem: 'invalid' | 'duplicate' | null = !pending
    ? null
    : !state || !/^[A-Z]{2}$/.test(pending) || !state.knownCountries.includes(pending)
      ? 'invalid'
      : list.includes(pending) || pending === state.start || pending === state.end
        ? 'duplicate'
        : null;
  const effective = pending && !pendingProblem ? [...list, pending] : list;
  const changed = state ? !sameSet(effective, state.transit) : false;
  const canSave = changed && !pendingProblem;

  async function post(action: Action) {
    setBusy(action);
    setError(null);
    const payload =
      action === 'override' ? { action, transit: effective, reason: trimmed } : { action };
    try {
      const res = await fetch(`/api/internal/office/cmrs/${encodeURIComponent(cmrId)}/route`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (!res.ok) {
        let errCode = '';
        try {
          errCode = ((await res.json()) as { error?: { code?: string } }).error?.code ?? '';
        } catch {
          errCode = '';
        }
        setError(
          errCode === 'UNKNOWN_COUNTRY' || errCode === 'REASON_TOO_LONG' || errCode === 'NO_ROUTE_INPUT'
            ? errCode
            : 'generic',
        );
        return;
      }
      setReason('');
      setCode('');
      router.refresh();
    } catch {
      setError('generic');
    } finally {
      setBusy(null);
    }
  }

  function add(e: React.FormEvent) {
    e.preventDefault();
    if (!state) return;
    const c = code.trim().toUpperCase();
    if (!/^[A-Z]{2}$/.test(c) || !state.knownCountries.includes(c)) {
      setCodeError(t('override.invalidCode'));
      return;
    }
    if (list.includes(c) || c === state.start || c === state.end) {
      setCodeError(t('override.duplicate'));
      return;
    }
    setList([...list, c]);
    setCode('');
    setCodeError(null);
  }

  const rerun = (
    <button
      type="button"
      onClick={() => post('rerun')}
      disabled={busy !== null}
      data-testid="route-rerun"
      className={`${BUTTON} inline-flex items-center gap-2`}
    >
      <RotateCcw aria-hidden="true" size={20} />
      {busy === 'rerun' ? t('rerunning') : t('rerun')}
    </button>
  );

  const errorBox = (
    <div role="alert" aria-live="assertive">
      {error && (
        <p data-testid="route-error" className="flex items-center gap-1 text-base font-semibold text-bad">
          <OctagonAlert aria-hidden="true" size={20} />
          {t(`override.errors.${error}`)}
        </p>
      )}
    </div>
  );

  if (!state) {
    return (
      <div className="flex flex-col gap-2">
        <div>{rerun}</div>
        {errorBox}
      </div>
    );
  }

  return (
    <section aria-labelledby={`${ids}-h`} className="flex flex-col gap-4 rounded-lg border-2 border-line p-4">
      <div>
        <h4 id={`${ids}-h`} className="text-lg font-semibold">
          {t('override.heading')}
        </h4>
        <p className="text-base text-ink-muted">{t('override.hint')}</p>
      </div>

      {state.override && (
        <p data-testid="route-override-active" className="rounded-lg bg-info-bg px-3 py-2 text-base text-info">
          {state.override.reason
            ? t('override.active', { by: state.override.by, date: state.override.at, reason: state.override.reason })
            : t('override.activeNoReason', { by: state.override.by, date: state.override.at })}
        </p>
      )}

      <div>
        <p className="mb-2 text-base font-semibold">{t('override.transitLabel')}</p>
        {list.length === 0 ? (
          <p className="text-base text-ink-muted">{t('override.empty')}</p>
        ) : (
          <ul className="flex flex-wrap gap-2" data-testid="route-override-list">
            {list.map((c) => (
              <li key={c}>
                <button
                  type="button"
                  onClick={() => setList(list.filter((x) => x !== c))}
                  aria-label={t('override.removeLabel', { country: nameOf(c) })}
                  data-testid="route-override-chip"
                  data-iso2={c}
                  className="inline-flex min-h-12 items-center gap-2 rounded-full border-2 border-line bg-panel px-4 text-base font-semibold"
                >
                  {nameOf(c)}
                  <X aria-hidden="true" size={20} />
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>

      <form onSubmit={add} noValidate className="flex flex-wrap items-end gap-2">
        <div className="flex flex-col gap-1">
          <label htmlFor={`${ids}-code`} className="text-base font-semibold">
            {t('override.addLabel')}
          </label>
          <input
            id={`${ids}-code`}
            value={code}
            onChange={(e) => {
              setCode(e.target.value.toUpperCase());
              setCodeError(null);
            }}
            maxLength={2}
            autoCapitalize="characters"
            autoComplete="off"
            spellCheck={false}
            placeholder={t('override.addPlaceholder')}
            aria-invalid={codeError ? true : undefined}
            aria-describedby={codeError ? `${ids}-code-err` : undefined}
            className="min-h-12 w-40 rounded-lg border-2 border-line bg-panel px-3 text-base uppercase"
          />
        </div>
        <button type="submit" className={BUTTON}>
          {t('override.addButton')}
        </button>
        {codeError && (
          <p id={`${ids}-code-err`} role="alert" className="basis-full text-base font-semibold text-bad">
            {codeError}
          </p>
        )}
      </form>

      <div className="flex flex-col gap-1">
        <label htmlFor={`${ids}-reason`} className="text-base font-semibold">
          {t('override.reasonLabel')}
        </label>
        <input
          id={`${ids}-reason`}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          maxLength={200}
          autoComplete="off"
          aria-describedby={`${ids}-reason-hint`}
          className="min-h-12 w-full rounded-lg border-2 border-line bg-panel px-3 text-base"
        />
        <p id={`${ids}-reason-hint`} className="text-base text-ink-muted">
          {t('override.reasonHint')}
        </p>
      </div>

      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => post('override')}
          disabled={busy !== null || !canSave}
          aria-describedby={!canSave ? `${ids}-save-hint` : undefined}
          data-testid="route-override-save"
          className={PRIMARY}
        >
          {busy === 'override' ? t('override.saving') : t('override.save')}
        </button>
        {state.overridden && (
          <button
            type="button"
            onClick={() => post('reset')}
            disabled={busy !== null}
            data-testid="route-override-reset"
            className={BUTTON}
          >
            {busy === 'reset' ? t('override.resetting') : t('override.reset')}
          </button>
        )}
        {rerun}
      </div>
      {!canSave && (
        <p id={`${ids}-save-hint`} data-testid="route-override-save-hint" className="text-base text-ink-muted">
          {pendingProblem === 'invalid'
            ? t('override.invalidCode')
            : pendingProblem === 'duplicate'
              ? t('override.duplicate')
              : t('override.saveHint')}
        </p>
      )}
      {errorBox}
    </section>
  );
}
