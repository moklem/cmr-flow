'use client';

import { Check, OctagonAlert, Pencil, TriangleAlert } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import type { FieldDef } from '@/lib/cmr/fields';
import type { Field } from '@/lib/cmr/schema';
import type { Tone } from '@/lib/cmr/tone';

type Props = {
  cmrId: string;
  def: FieldDef;
  /** Concrete path, e.g. `goods[0].packages`. */
  path: string;
  label: string;
  field: Field<unknown>;
  /** From confidenceTone(c, 'office', source): the one mapping shared with the phone screen. */
  tone: Tone;
  canEdit: boolean;
  onSaved: (message: string) => void;
  /** Set when the same field is rendered a second time (Flags tab): keeps ids and test ids apart. */
  scope?: string;
};

const TONE_STYLE: Record<Tone, { Icon: typeof Check; text: string }> = {
  ok: { Icon: Check, text: 'text-ok' },
  warn: { Icon: TriangleAlert, text: 'text-warn' },
  bad: { Icon: OctagonAlert, text: 'text-bad' },
};

const INPUT =
  'min-h-10 w-full max-w-md rounded-lg border-2 border-line bg-surface px-3 text-base text-ink focus:outline-3 focus:outline-offset-2 focus:outline-accent';

function toDraft(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (Array.isArray(value)) return value.join(', ');
  return String(value);
}

type Parsed = { ok: true; value: unknown } | { ok: false; error: 'number' };

/** Draft text to the value the API expects. Empty clears the field (null). */
function parseDraft(def: FieldDef, draft: string): Parsed {
  const text = draft.trim();
  if (text === '') return { ok: true, value: null };
  switch (def.type) {
    case 'number':
    case 'int': {
      const n = Number(text.replace(',', '.'));
      return Number.isFinite(n) ? { ok: true, value: n } : { ok: false, error: 'number' };
    }
    case 'boolean':
      return { ok: true, value: text === 'true' };
    case 'list':
      return { ok: true, value: text.split(',').map((s) => s.trim()).filter(Boolean) };
    case 'country':
      return { ok: true, value: text.toUpperCase() };
    default:
      return { ok: true, value: text };
  }
}

/**
 * One field of the record (UI-SPEC O3): label with the IRU box number, value, confidence as tone
 * icon + percentage, source, and an edit pencil. Saving posts to the edit route; the server answers
 * with the new version number, never an invented value (an empty field says "Not found").
 */
export function FieldRow({ cmrId, def, path, label, field, tone, canEdit, onSaved, scope }: Props) {
  const t = useTranslations('office.grid');
  const tRecord = useTranslations('office.record');
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inputId = scope ? `edit-${scope}-${path}` : `edit-${path}`;

  const style = TONE_STYLE[tone];
  const pct = Math.round(field.confidence * 100);
  const editable = canEdit && def.editable;

  let shown: string | null = null;
  if (field.value !== null && field.value !== undefined && field.value !== '') {
    if (typeof field.value === 'boolean') shown = field.value ? t('yes') : t('no');
    else if (Array.isArray(field.value)) shown = field.value.length ? field.value.join(', ') : null;
    else shown = String(field.value);
  }

  function open() {
    setDraft(toDraft(field.value));
    setError(null);
    setEditing(true);
  }

  async function save() {
    const parsed = parseDraft(def, draft);
    if (!parsed.ok) {
      setError(t('numberInvalid'));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/internal/office/cmrs/${encodeURIComponent(cmrId)}/edit`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ edits: [{ path, value: parsed.value }] }),
      });
      if (!res.ok) {
        setError(res.status === 422 ? t('invalid') : res.status === 409 ? t('notReviewable') : t('failed'));
        return;
      }
      const out = (await res.json()) as { changed: boolean; versionNo: number };
      setEditing(false);
      onSaved(out.changed ? t('saved', { n: out.versionNo }) : t('noChange'));
      // Refresh the server data: the flags, the order panel and the fields come from the new version.
      router.refresh();
    } catch {
      setError(t('failed'));
    } finally {
      setBusy(false);
    }
  }

  function control() {
    if (def.type === 'boolean' || def.type === 'enum') {
      const options = def.type === 'boolean' ? ['true', 'false'] : [...(def.options ?? [])];
      return (
        <select id={inputId} value={draft} onChange={(e) => setDraft(e.target.value)} className={INPUT}>
          <option value="">{t('notSet')}</option>
          {options.map((o) => (
            <option key={o} value={o}>
              {def.type === 'boolean' ? (o === 'true' ? t('yes') : t('no')) : o}
            </option>
          ))}
        </select>
      );
    }
    const type = def.type === 'number' || def.type === 'int' ? 'number' : def.type === 'date' ? 'date' : def.type === 'time' ? 'time' : 'text';
    return (
      <input
        id={inputId}
        type={type}
        step={type === 'number' ? (def.type === 'int' ? 1 : 'any') : undefined}
        maxLength={type === 'text' ? 2000 : undefined}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            void save();
          } else if (e.key === 'Escape') {
            setEditing(false);
          }
        }}
        className={INPUT}
        aria-describedby={error ? `${inputId}-error` : undefined}
        aria-invalid={error ? true : undefined}
      />
    );
  }

  return (
    <>
      <tr className="border-b border-line-soft align-top" data-testid={scope ? 'flag-field-row' : 'field-row'} data-path={path}>
        <th scope="row" className="w-1/3 py-2 pr-3 text-left text-base font-normal">
          <span className="block">{label}</span>
          {def.iruBox && <span className="block text-base text-ink-muted">{t('box', { box: def.iruBox })}</span>}
        </th>
        <td className="py-2 pr-3 text-base break-words">
          {shown !== null ? (
            <span data-testid="field-value">{shown}</span>
          ) : (
            <span className="font-semibold text-warn" data-testid="field-value">
              {tRecord('notFilled')}
            </span>
          )}
        </td>
        <td className="py-2 pr-3 text-base whitespace-nowrap">
          <span className={`inline-flex items-center gap-1 font-semibold tabular-nums ${style.text}`}>
            <style.Icon aria-hidden="true" size={20} strokeWidth={2} />
            <span className="sr-only">{t(`tone.${tone}`)}: </span>
            {pct}%
          </span>
        </td>
        <td className="py-2 pr-3 text-base text-ink-muted">{t(`source.${field.source}`)}</td>
        <td className="py-2 text-right">
          {editable && !editing && (
            <button
              type="button"
              onClick={open}
              aria-label={t('edit', { field: label })}
              className="inline-flex min-h-10 min-w-10 items-center justify-center rounded-lg border-2 border-ink bg-surface"
            >
              <Pencil aria-hidden="true" size={20} />
            </button>
          )}
        </td>
      </tr>
      {editing && (
        <tr className="border-b border-line-soft bg-panel" data-testid="field-edit">
          <td colSpan={5} className="p-3">
            <label htmlFor={inputId} className="mb-1 block text-base font-semibold">
              {t('newValue', { field: label })}
            </label>
            {control()}
            <p className="mt-1 text-base text-ink-muted">
              {def.type === 'list' ? `${t('listHint')} ` : ''}
              {t('clearHint')}
            </p>
            {error && (
              <p id={`${inputId}-error`} role="alert" className="mt-2 text-base font-semibold text-bad">
                {error}
              </p>
            )}
            <div className="mt-3 flex gap-2">
              <button
                type="button"
                onClick={() => void save()}
                disabled={busy}
                className="min-h-10 rounded-lg border-2 border-accent bg-accent px-4 text-base font-semibold text-on-accent hover:bg-accent-strong disabled:opacity-60"
              >
                {busy ? t('saving') : t('save')}
              </button>
              <button
                type="button"
                onClick={() => setEditing(false)}
                disabled={busy}
                className="min-h-10 rounded-lg border-2 border-ink bg-surface px-4 text-base font-semibold disabled:opacity-60"
              >
                {t('discard')}
              </button>
            </div>
          </td>
        </tr>
      )}
    </>
  );
}
