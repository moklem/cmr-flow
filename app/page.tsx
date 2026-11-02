import { getTranslations } from 'next-intl/server';

export default async function HomePage() {
  const t = await getTranslations('common');
  return (
    <main className="mx-auto flex min-h-dvh max-w-xl items-center justify-center p-6">
      <h1 className="text-2xl font-semibold">{t('appName')}</h1>
    </main>
  );
}
