export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return;
  // `next build` imports instrumentation for type collection; never start workers then.
  if (process.env.NEXT_PHASE === 'phase-production-build') return;

  try {
    const { startWorkers } = await import('./lib/jobs/start');
    await startWorkers();
  } catch (err) {
    // The web app must keep serving even if the worker bootstrap fails.
    console.error('worker bootstrap failed', err);
  }
}
