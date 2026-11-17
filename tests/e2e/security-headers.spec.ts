import { randomBytes } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { captureToken, withDb } from './helpers';
import { createRecordInReview } from './helpers/force-review';
import { E2E_CLERK } from './office-users';

// NFR-06 / D-20: every response carries the security headers and no page raises a CSP violation.
// The app runs from a production build over http, which is the strictest case for 'unsafe-eval'.

const ORDER = 'DSV-RD-2026-100007';

async function recordViolations(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const w = window as unknown as { __cspViolations: string[] };
    w.__cspViolations = [];
    document.addEventListener('securitypolicyviolation', (e) => {
      w.__cspViolations.push(`${e.violatedDirective} blocked ${e.blockedURI} (${e.sourceFile ?? ''}:${e.lineNumber})`);
    });
  });
}

async function violations(page: Page): Promise<string[]> {
  return page.evaluate(() => (window as unknown as { __cspViolations?: string[] }).__cspViolations ?? []);
}

// Known benign report: zod (the app copy and the one bundled with Scalar) probes whether code generation is allowed
// (zod allowsEval: try { Function('') } catch) and falls back to plain parsing when the CSP blocks it.
// The browser still logs one script-src eval violation for the probe. The production CSP must not gain
// 'unsafe-eval' for this, so exactly this report (script-src, blocked URI eval) is ignored; any other directive fails.
const ZOD_EVAL_PROBE = /^script-src(-elem)? blocked eval /;

async function visit(
  page: Page,
  url: string,
  ready: () => Promise<void>,
): Promise<void> {
  await page.goto(url);
  await ready();
  await page.waitForTimeout(1_000); // late inline scripts and chunks; networkidle never settles on pages that poll
  const found = (await violations(page)).filter((v) => !ZOD_EVAL_PROBE.test(v));
  expect(found, `CSP violations on ${url}`).toEqual([]);
}

test.describe('security headers', () => {
  test('a response carries every header and no x-powered-by', async ({ request }) => {
    const res = await request.get('/login');
    const h = res.headers();
    expect(h['content-security-policy']).toContain("frame-ancestors 'none'");
    expect(h['content-security-policy']).not.toContain('unsafe-eval');
    expect(h['x-frame-options']).toBe('DENY');
    expect(h['permissions-policy']).toContain('geolocation=()');
    expect(h['referrer-policy']).toBe('same-origin');
    expect(h['x-content-type-options']).toBe('nosniff');
    expect(h['x-powered-by']).toBeUndefined();
    // http e2e: neither HSTS nor the upgrade directive.
    expect(h['strict-transport-security']).toBeUndefined();
    expect(h['content-security-policy']).not.toContain('upgrade-insecure-requests');
  });

  test('no page raises a securitypolicyviolation', async ({ page, request }) => {
    test.setTimeout(180_000);
    await recordViolations(page);

    // Data for the field pages: an arrival, a record (status token, view token).
    const arrivalToken = randomBytes(32).toString('base64url');
    await withDb((db) =>
      db.query(
        `INSERT INTO "Arrival" (token, "dsvOrderId", terminal, gate, "createdBy") VALUES ($1, $2, 'Terminal CSP', '3', 'e2e')`,
        [arrivalToken, ORDER],
      ),
    );
    const rec = await createRecordInReview(request, 'pod-clean-100002', 'CSP Driver');
    const viewToken = await withDb(async (db) => {
      const r = await db.query<{ token: string }>(
        `SELECT token FROM "ShareLink" WHERE "cmrId" = $1 AND scope = 'VIEW' ORDER BY "createdAt" LIMIT 1`,
        [rec.id],
      );
      return r.rows[0]!.token;
    });

    await visit(
      page,
      '/api-docs',
      () => expect(page.getByText('CMR Flow API').first()).toBeVisible({ timeout: 20_000 }),
    );
    await visit(page, '/login', () => expect(page.getByLabel('Username')).toBeVisible());
    await visit(page, '/s/' + captureToken(), () => expect(page.getByLabel('Your name')).toBeVisible());
    await visit(page, '/a/' + arrivalToken, () => expect(page.getByTestId('arrival-terminal')).toBeVisible());
    await visit(page, '/status/' + rec.statusToken, () => expect(page.getByTestId('status-card')).toBeVisible());
    await visit(page, '/v/' + viewToken, () => expect(page.getByText('Integrity check passed').first()).toBeVisible());

    // Office pages need the session.
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/login');
    await page.getByLabel('Username').fill(E2E_CLERK.username);
    await page.getByLabel('Password', { exact: true }).fill(E2E_CLERK.password);
    await page.getByRole('button', { name: 'Log in', exact: true }).click();
    await expect(page).toHaveURL(/\/inbox$/);
    await page.waitForTimeout(1_000); // late inline scripts and chunks; networkidle never settles on pages that poll
    expect((await violations(page)).filter((v) => !ZOD_EVAL_PROBE.test(v)), 'CSP violations on /inbox').toEqual([]);
    await visit(page, '/cmr/' + rec.id, () => expect(page.getByRole('tab', { name: 'Versions' })).toBeVisible());
  });
});
