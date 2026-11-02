'use client';

import { LogOut } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useState } from 'react';

export function LogoutButton() {
  const t = useTranslations('office.nav');
  const router = useRouter();
  const [busy, setBusy] = useState(false);

  async function logout() {
    setBusy(true);
    try {
      await fetch('/api/internal/office/logout', { method: 'POST' });
    } finally {
      router.replace('/login');
      router.refresh();
    }
  }

  return (
    <button
      type="button"
      onClick={logout}
      disabled={busy}
      className="inline-flex min-h-10 items-center gap-2 rounded-lg border-2 border-ink bg-surface px-3 text-base font-semibold disabled:opacity-60"
    >
      <LogOut aria-hidden="true" size={20} />
      {t('logout')}
    </button>
  );
}
