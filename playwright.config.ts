import { defineConfig, devices } from '@playwright/test';
import 'dotenv/config';
import { E2E_API_KEY, E2E_BACKOFFICE_USERS } from './tests/e2e/office-users';

const PORT = 3100;
// SPEC 24.15: the shared e2e server runs with automatic approval switched off (AUTO_APPROVE_MIN_MATCH=2),
// because most specs exercise the clerk flow. `pnpm test:e2e:auto` sets E2E_AUTO_APPROVE=1: the server then
// runs with the default threshold (0.8) and only tests/e2e/auto-approve.spec.ts runs.
const AUTO_APPROVE = process.env.E2E_AUTO_APPROVE === '1';
const E2E_DATABASE_URL =
  process.env.E2E_DATABASE_URL ?? 'postgresql://cmr:cmr@localhost:5433/cmr_e2e';

export default defineConfig({
  testDir: 'tests/e2e',
  testMatch: AUTO_APPROVE ? /auto-approve\.spec\.ts/ : undefined,
  testIgnore: AUTO_APPROVE ? undefined : /auto-approve\.spec\.ts/,
  globalSetup: './tests/e2e/global-setup.ts',
  // All specs share the one E2E database, so run strictly serially.
  workers: 1,
  fullyParallel: false,
  timeout: 60_000,
  reporter: process.env.CI ? 'github' : 'list',
  use: {
    baseURL: `http://localhost:${PORT}`,
  },
  projects: [
    // Chromium on a Pixel 7: runs every spec.
    { name: 'Pixel 7', use: { ...devices['Pixel 7'] } },
    // WebKit on an iPhone SE (375x667): the driver-flow subset only. The service worker spec and the
    // office specs stay Chromium only. Playwright's WebKit tracks a current engine; real iOS 16
    // Safari is covered by the device checklist of plan 03-12, not by this project.
    {
      name: 'iPhone SE',
      use: { ...devices['iPhone SE'] },
      testMatch: [
        /capture-flow\.spec/,
        /a11y-driver\.spec/,
        /field-de\.spec/,
        /field-nl\.spec/,
        /field-pl\.spec/,
        /capture-offline\.spec/,
        /arrival-capture\.spec/,
        /attestation\.spec/,
      ],
      // Tests inside those files that only make sense on the Chromium project (checked on the first run,
      // 29 of 34 passed, these five did not):
      // - the two "office:" arrival tests and "shown to the clerk" log in to the desktop back office;
      //   WebKit hydrates the login form after Playwright has filled it, so Log in stays disabled
      //   (a test race on an office page, not a driver screen);
      // - "all driver screens fit at Pixel 7 (412x915)" uses the device default viewport, which is
      //   375x667 here; the 360x640 and 390x844 variants run on both projects;
      // - "a lost response is retried" aborts a response after route.fetch(); Playwright's WebKit does
      //   not surface that abort to the page like Chromium does (the receipt arrives with no error
      //   banner). The queue and its retry are proven on Chromium; the first offline test and a real
      //   airplane-mode check on a device (plan 03-12) cover the iPhone side.
      grepInvert: /office: individual QR code|shown to the clerk|all driver screens fit at Pixel 7|a lost response is retried/,
    },
  ],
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
      // Only the demo-reset spec (plan 03-10) uses this. It is safe here because this same web server
      // env pins DATABASE_URL to the `_e2e` database above; the hosted service gets the flag by hand.
      ALLOW_DEMO_RESET: 'true',
      // The reset re-runs the seed inside the web server: pin it to the e2e accounts and key, never the
      // developer's .env values (which this env would otherwise inherit).
      BACKOFFICE_USERS: E2E_BACKOFFICE_USERS,
      SEED_API_KEY: E2E_API_KEY,
      MOCK_LATENCY_MS: '300',
      AUTO_APPROVE_MIN_MATCH: AUTO_APPROVE ? '0.8' : '2',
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
