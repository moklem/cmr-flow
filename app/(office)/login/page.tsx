import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { getOfficeUser } from '@/lib/auth/dal';
import { LoginForm } from './LoginForm';

export const dynamic = 'force-dynamic';

export default async function LoginPage() {
  if (await getOfficeUser()) redirect('/inbox');
  const t = await getTranslations('office.login');
  return (
    <main className="flex min-h-dvh items-center justify-center p-6">
      <div className="w-full max-w-[400px] rounded-lg border border-line-soft bg-surface p-6">
        <h1 className="mb-6 text-2xl font-semibold">{t('heading')}</h1>
        <LoginForm />
      </div>
    </main>
  );
}
