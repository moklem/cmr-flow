'use client';

import { Eye, EyeOff, OctagonAlert } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Button } from '@/components/ui/Button';

const INPUT = 'min-h-12 w-full rounded-lg border-2 border-line bg-panel px-3 text-lg';

export function LoginForm() {
  const t = useTranslations('office.login');
  const router = useRouter();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await fetch('/api/internal/office/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password }),
      });
      if (res.ok) {
        router.replace('/inbox');
        router.refresh();
        return;
      }
      setError(res.status === 429 ? t('throttled') : res.status === 401 ? t('error') : t('generic'));
    } catch {
      setError(t('generic'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
      {error && (
        <div role="alert" className="flex items-start gap-2 rounded-lg bg-bad-bg p-3 text-base font-semibold text-bad">
          <OctagonAlert aria-hidden="true" size={20} className="mt-0.5 shrink-0" />
          <span>{error}</span>
        </div>
      )}
      <div className="flex flex-col gap-1">
        <label htmlFor="username" className="text-base font-semibold">
          {t('username')}
        </label>
        <input
          id="username"
          name="username"
          autoComplete="username"
          autoCapitalize="none"
          spellCheck={false}
          required
          value={username}
          onChange={(e) => setUsername(e.target.value)}
          className={INPUT}
        />
      </div>
      <div className="flex flex-col gap-1">
        <label htmlFor="password" className="text-base font-semibold">
          {t('password')}
        </label>
        <div className="flex gap-2">
          <input
            id="password"
            name="password"
            type={show ? 'text' : 'password'}
            autoComplete="current-password"
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className={INPUT}
          />
          <button
            type="button"
            onClick={() => setShow((s) => !s)}
            aria-label={show ? t('hidePassword') : t('showPassword')}
            aria-pressed={show}
            className="inline-flex min-h-12 min-w-12 items-center justify-center rounded-lg border-2 border-ink bg-surface"
          >
            {show ? <EyeOff aria-hidden="true" size={20} /> : <Eye aria-hidden="true" size={20} />}
          </button>
        </div>
      </div>
      <Button type="submit" disabled={busy || username.length === 0 || password.length === 0}>
        {busy ? t('submitting') : t('submit')}
      </Button>
    </form>
  );
}
