'use client';

import { OctagonAlert } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Button } from '@/components/ui/Button';

const INPUT = 'min-h-12 w-full rounded-lg border-2 border-line bg-panel px-3 text-lg';

/** Admin and clerk. After the code is created the printable QR page opens. */
export function CreateArrivalForm() {
  const t = useTranslations('arrivals.create');
  const router = useRouter();
  const [order, setOrder] = useState('');
  const [terminal, setTerminal] = useState('');
  const [gate, setGate] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await fetch('/api/internal/office/arrivals', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          dsvOrderId: order.trim(),
          terminal: terminal.trim(),
          ...(gate.trim() ? { gate: gate.trim() } : {}),
        }),
      });
      if (res.ok) {
        const body = (await res.json()) as { token: string };
        router.push(`/arrivals/${encodeURIComponent(body.token)}/print`);
        return;
      }
      setError(t('error'));
    } catch {
      setError(t('error'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      onSubmit={submit}
      data-testid="create-arrival-form"
      className="mb-8 flex max-w-xl flex-col gap-4 rounded-lg bg-panel p-4"
      noValidate
    >
      <h2 className="text-2xl font-semibold">{t('heading')}</h2>
      {error && (
        <div role="alert" className="flex items-start gap-2 rounded-lg bg-bad-bg p-3 text-base font-semibold text-bad">
          <OctagonAlert aria-hidden="true" size={20} className="mt-0.5 shrink-0" />
          <span>{error}</span>
        </div>
      )}
      <div className="flex flex-col gap-1">
        <label htmlFor="ar-order" className="text-base font-semibold">
          {t('order')}
        </label>
        <input
          id="ar-order"
          name="dsvOrderId"
          maxLength={64}
          required
          autoComplete="off"
          value={order}
          onChange={(e) => setOrder(e.target.value)}
          aria-describedby="ar-order-hint"
          className={INPUT}
        />
        <p id="ar-order-hint" className="text-base text-ink-muted">
          {t('orderHint')}
        </p>
      </div>
      <div className="flex flex-col gap-1">
        <label htmlFor="ar-terminal" className="text-base font-semibold">
          {t('terminal')}
        </label>
        <input
          id="ar-terminal"
          name="terminal"
          maxLength={80}
          required
          autoComplete="off"
          value={terminal}
          onChange={(e) => setTerminal(e.target.value)}
          aria-describedby="ar-terminal-hint"
          className={INPUT}
        />
        <p id="ar-terminal-hint" className="text-base text-ink-muted">
          {t('terminalHint')}
        </p>
      </div>
      <div className="flex flex-col gap-1">
        <label htmlFor="ar-gate" className="text-base font-semibold">
          {t('gate')}
        </label>
        <input
          id="ar-gate"
          name="gate"
          maxLength={20}
          autoComplete="off"
          value={gate}
          onChange={(e) => setGate(e.target.value)}
          aria-describedby="ar-gate-hint"
          className={INPUT}
        />
        <p id="ar-gate-hint" className="text-base text-ink-muted">
          {t('gateHint')}
        </p>
      </div>
      <Button type="submit" block={false} disabled={busy || order.trim().length < 3 || terminal.trim().length === 0}>
        {busy ? t('submitting') : t('submit')}
      </Button>
    </form>
  );
}
