'use client';

import { Check, TriangleAlert } from 'lucide-react';
import { useFormatter, useTranslations } from 'next-intl';
import { useId, useState } from 'react';
import { Button } from '@/components/ui/Button';
import { parseEditInput, type EditValue } from '@/lib/client/edit-input';
import type { FieldDef } from '@/lib/cmr/fields';
import type { Tone } from '@/lib/cmr/tone';

type Props = {
  label: string;
  def: FieldDef;
  /** The value as stored (or as edited on this screen). null = nothing was found. */
  value: EditValue;
  tone: Tone;
  /** The person changed this value on this screen. */
  edited: boolean;
  onSave: (value: EditValue) => void;
  onDiscard: () => void;
};

const INPUT =
  'min-h-14 w-full rounded-lg border-2 border-line bg-surface px-3 text-lg text-ink focus:border-accent';

/** One key-field row of the confirm screen (F6): label, value or "Not found", tone, Edit. */
export function ConfirmFieldRow({ label, def, value, tone, edited, onSave, onDiscard }: Props) {
  const t = useTranslations('field');
  const format = useFormatter();
  const inputId = useId();
  const errorId = useId();
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState('');
  const [bool, setBool] = useState<boolean | null>(null);
  const [invalid, setInvalid] = useState(false);

  const canEdit = tone === 'warn' || edited;

  function display(): string | null {
    if (value === null || value === '') return null;
    if (typeof value === 'boolean') return value ? t('yes') : t('no');
    if (typeof value === 'number') return format.number(value);
    if (def.type === 'date' && /^\d{4}-\d{2}-\d{2}$/.test(value)) {
      return format.dateTime(new Date(`${value}T00:00:00Z`), { dateStyle: 'medium', timeZone: 'UTC' });
    }
    return value;
  }

  function startEdit() {
    setInvalid(false);
    setText(value === null ? '' : String(value));
    setBool(typeof value === 'boolean' ? value : null);
    setEditing(true);
  }

  function save() {
    if (def.type === 'boolean') {
      if (bool === null) {
        setInvalid(true);
        return;
      }
      onSave(bool);
      setEditing(false);
      return;
    }
    const parsed = parseEditInput(def.type, text);
    if (parsed === undefined) {
      setInvalid(true);
      return;
    }
    onSave(parsed);
    setEditing(false);
  }

  const shown = display();
  const toneClass = tone === 'warn' ? 'border-warn-edge bg-warn-bg' : 'border-line-soft bg-surface';

  return (
    <li data-testid="confirm-row" data-path={def.path} data-tone={tone} className={`rounded-lg border-2 p-3 ${toneClass}`}>
      <div className="flex min-h-14 items-center gap-3">
        <div className="min-w-0 flex-1">
          <p className="text-base text-ink-muted">{label}</p>
          <p className={`text-lg break-words ${shown === null ? 'font-semibold text-warn' : ''}`}>
            {shown ?? t('notFound')}
          </p>
          {edited ? <p className="text-base text-info">{t('changedByYou')}</p> : null}
        </div>
        <span className={tone === 'warn' ? 'text-warn' : 'text-ok'}>
          {tone === 'warn' ? (
            <TriangleAlert aria-hidden="true" size={24} />
          ) : (
            <Check aria-hidden="true" size={24} />
          )}
          <span className="sr-only">{tone === 'warn' ? t('toneCheck') : t('toneOk')}</span>
        </span>
        {canEdit && !editing ? (
          <Button variant="secondary" block={false} onClick={startEdit} aria-label={t('editField', { label })}>
            {t('edit')}
          </Button>
        ) : null}
      </div>

      {editing ? (
        <div className="mt-3 flex flex-col gap-3">
          {def.type === 'boolean' ? (
            <fieldset className="flex gap-3">
              <legend className="mb-2 text-base text-ink-muted">{label}</legend>
              {([true, false] as const).map((b) => (
                <label
                  key={String(b)}
                  className={`flex min-h-14 flex-1 items-center justify-center rounded-lg border-2 text-lg font-semibold ${
                    bool === b ? 'border-accent bg-surface' : 'border-line bg-surface'
                  }`}
                >
                  <input
                    type="radio"
                    name={inputId}
                    className="sr-only"
                    checked={bool === b}
                    onChange={() => {
                      setBool(b);
                      setInvalid(false);
                    }}
                  />
                  {b ? t('yes') : t('no')}
                </label>
              ))}
            </fieldset>
          ) : (
            <div>
              <label htmlFor={inputId} className="mb-1 block text-base text-ink-muted">
                {label}
              </label>
              <input
                id={inputId}
                className={INPUT}
                type={def.type === 'date' ? 'date' : 'text'}
                inputMode={def.type === 'int' ? 'numeric' : def.type === 'number' ? 'decimal' : undefined}
                autoCapitalize={def.type === 'country' ? 'characters' : undefined}
                maxLength={def.type === 'country' ? 2 : 200}
                value={text}
                aria-invalid={invalid || undefined}
                aria-describedby={invalid ? errorId : undefined}
                onChange={(e) => {
                  setText(e.target.value);
                  setInvalid(false);
                }}
              />
            </div>
          )}
          {invalid ? (
            <p id={errorId} role="alert" className="text-base text-bad">
              {t('editInvalid')}
            </p>
          ) : null}
          <Button onClick={save}>{t('saveChange')}</Button>
          <Button
            variant="text"
            onClick={() => {
              setEditing(false);
              setInvalid(false);
              if (edited) onDiscard();
            }}
          >
            {t('discardEdit')}
          </Button>
        </div>
      ) : null}
    </li>
  );
}
