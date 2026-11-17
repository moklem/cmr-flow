import { defineConfig, devices } from '@playwright/test';
import 'dotenv/config';

const PORT = 3100;
const E2E_DATABASE_URL =
  process.env.E2E_DATABASE_URL ?? 'postgresql://cmr:cmr@localhost:5433/cmr_e2e';

export default defineConfig({
  testDir: 'tests/e2e',
  globalSetup: './tests/e2e/global-setup.ts',
  // All specs share the one E2E database, so run strictly serially.
  workers: 1,
  fullyParallel: false,
  timeout: 60_000,
  reporter: process.env.CI ? 'github' : 'list',
  use: {
    baseURL: `http://localhost:${PORT}`,
  },
  projects: [{ name: 'Pixel 7', use: { ...devices['Pixel 7'] } }],
  webServer: {
    command: 'pnpm build && pnpm start',
    port: PORT,
    timeout: 600_000,
    reuseExistingServer: !process.env.CI,
    env: {
      ...(process.env as Record<string, string>),
      DATABASE_URL: E2E_DATABASE_URL,
      EXTRACTION_MODE: 'mock',
      RUN_WORKERS: 'true',
      PORT: String(PORT),
      MOCK_LATENCY_MS: '300',
      // Offline guard (D-21): e2e never calls OpenRouteService with the developer's real key from .env;
      // an empty value makes the route provider chain use the recorded fixtures only.
      ORS_API_KEY: '',
      // Must equal the test origin so the CSRF Origin check (plan 01-09) passes.
      APP_BASE_URL: `http://localhost:${PORT}`,
      // TEST-ONLY secret (never used outside Playwright). `next start` runs with
      // NODE_ENV=production, where lib/env.ts requires SESSION_SECRET (min 32 chars).
      SESSION_SECRET: 'e2e-only-session-secret-not-for-production-0001',
    },
  },
});
