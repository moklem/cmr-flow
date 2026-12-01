// Runs the automatic approval e2e spec (SPEC 24.15) with the app on its default threshold.
// Cross-platform replacement for `E2E_AUTO_APPROVE=1 playwright test`. Extra arguments are passed on.
import { spawnSync } from 'node:child_process';

const args = process.argv.slice(2).map((a) => JSON.stringify(a));
const result = spawnSync(['pnpm', 'exec', 'playwright', 'test', ...args].join(' '), {
  stdio: 'inherit',
  shell: true,
  env: { ...process.env, E2E_AUTO_APPROVE: '1' },
});
process.exit(result.status ?? 1);
