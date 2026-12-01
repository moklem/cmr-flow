import { randomUUID } from 'node:crypto';
import QRCode from 'qrcode';
import { expect, test, type Page } from '@playwright/test';
import { addPhoto, fixtureImage, recordByPublicId, reachPages, sendAndGetReceipt, waitForRecord, withDb } from './helpers';
import { E2E_CLERK } from './office-users';

async function smallTargets(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const out: string[] = [];
    for (const el of document.querySelectorAll<HTMLElement>('button, a[href]')) {
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) continue;
      if (r.height < 47.5 || r.width < 47.5) out.push(`${el.tagName} ${el.textContent?.trim()} ${r.width}x${r.height}`);
    }
    return out;
  });
}

// SPEC section 20, scenario 1 (SPEC 24.4): a clean signed POD photographed through the real UI
// gets its receipt at once, is read in the background, matched by its printed order reference and
// then waits in the Needs review queue until a clerk approves it by hand. The shared e2e server runs
// with automatic approval switched off (AUTO_APPROVE_MIN_MATCH=2, playwright.config.ts); the automatic
// path (SPEC 24.15) is auto-approve.spec.ts, run with `pnpm test:e2e:auto`. This is the only spec
// that approves a pod-clean-100002 record (a second non-rejected record of the same order and
// moment would be a DUPLICATE_SUSPECTED); office-review rejects its own clean record at the end.
test.describe('scan POD: clean, approved by a clerk (automatic approval switched off)', () => {
  test('@scenario1 photo, receipt at once, no confirm screen, no extraction data on the phone, clerk approves by hand', async ({
    page,
  }) => {
    // The phone must never call the retired confirm route.
    const confirmCalls: string[] = [];
    page.on('request', (req) => {
      if (/\/api\/internal\/captures\/[^/]+\/confirm/.test(new URL(req.url()).pathname)) confirmCalls.push(req.url());
    });

    await reachPages(page);
    await addPhoto(page, 'pod-clean-100002.jpg', fixtureImage('pod-clean-100002'));
    // A quality prompt here would add QUALITY_OVERRIDE and make the "no flags" hint impossible.
    await expect(page.getByRole('dialog')).toHaveCount(0);

    const publicId = await sendAndGetReceipt(page);

    // Done screen right after Send: large receipt, QR of the VIEW url, status link, no confirm screen.
    await expect(page.getByRole('heading', { name: 'Sent. Thank you.' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Check these details' })).toHaveCount(0);
    await expect(page.getByText('Photos received')).toHaveCount(0);
    await expect(page.getByText('Keep this number as proof that you submitted the CMR.')).toBeVisible();
    await expect(
      page.getByText('The office checks the document. Use Check status to see the result.'),
    ).toBeVisible();
    const row0 = await recordByPublicId(publicId);
    const qr = page.getByTestId('verify-qr');
    await expect(qr).toBeVisible();
    const encoded = (await qr.getAttribute('data-encoded-url'))!;
    expect(encoded).toContain('/v/');
    expect(encoded).not.toContain(row0.statusToken);
    // The image really is the QR of that URL (error correction M, quiet zone 4 modules).
    const src = (await qr.getAttribute('src'))!;
    const svg = decodeURIComponent(src.slice('data:image/svg+xml;utf8,'.length));
    expect(svg).toBe(await QRCode.toString(encoded, { type: 'svg', errorCorrectionLevel: 'M', margin: 4 }));
    const box = (await qr.boundingBox())!;
    expect(box.width).toBeGreaterThanOrEqual(224);
    expect(box.height).toBeGreaterThanOrEqual(224);
    // The status token never appears on the page as a link.
    const hrefs = await page.locator('a[href]').evaluateAll((els) => els.map((e) => e.getAttribute('href')));
    expect(hrefs.some((h) => h?.startsWith('/v/'))).toBe(true);
    await expect(page.getByRole('button', { name: 'Copy number' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Check status' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Scan next CMR' })).toBeVisible();
    expect(await smallTargets(page)).toEqual([]);

    // The record lands in the review queue; nothing approves it, one version only.
    const row = await waitForRecord(publicId, { reviewStatus: 'NEEDS_REVIEW' });
    expect(row.currentVersion).toBe(1);
    expect(row.flagCodes).toEqual([]);
    const events = await withDb(async (db) => {
      const res = await db.query<{ type: string; kind: string }>(
        `SELECT type, actor->>'kind' AS kind FROM "AuditEvent" WHERE "cmrId" = $1 ORDER BY seq`,
        [row.id],
      );
      return res.rows;
    });
    expect(events.some((e) => e.type === 'approved')).toBe(false);
    expect(events.some((e) => e.type === 'confirmed')).toBe(false);

    // The phone status document carries no extraction result (T-r7w-02).
    const statusRes = await page.request.get(`/api/internal/captures/${row.statusToken}`);
    expect(statusRes.ok()).toBe(true);
    const doc = (await statusRes.json()) as Record<string, unknown>;
    for (const key of ['keyFields', 'flags', 'match', 'confirmed']) expect(doc).not.toHaveProperty(key);
    expect(doc).toMatchObject({ publicId, reviewStatus: 'NEEDS_REVIEW' });

    // Scan next CMR returns to the moment step.
    await page.getByRole('button', { name: 'Scan next CMR' }).click();
    await expect(page.getByRole('heading', { name: 'What are you photographing?' })).toBeVisible();
    expect(confirmCalls).toEqual([]);

    // A webhook subscriber that listens to both events: only the clerk's decision may emit cmr.approved.
    const subId = `e2e-sub-${randomUUID()}`;
    await withDb((db) =>
      db.query(
        `INSERT INTO "WebhookSubscription" (id, url, events, secret, active)
         VALUES ($1, 'http://127.0.0.1:9/e2e-hook', ARRAY['cmr.approved','cmr.needs_review'], 'e2e-secret', true)`,
        [subId],
      ),
    );
    try {
      // The clerk finds it in the inbox with the non-binding hint and approves by hand.
      await page.setViewportSize({ width: 1280, height: 800 });
      await page.goto('/login');
      await page.getByLabel('Username').fill(E2E_CLERK.username);
      await page.getByLabel('Password', { exact: true }).fill(E2E_CLERK.password);
      await page.getByRole('button', { name: 'Log in', exact: true }).click();
      await expect(page).toHaveURL(/\/inbox$/);
      await page.goto(`/inbox?q=${publicId}`);
      const inboxRow = page.getByTestId('inbox-row');
      await expect(inboxRow).toHaveCount(1);
      await expect(inboxRow.getByTestId('no-flags-hint')).toHaveText('No flags, ready to check');

      await page.getByRole('link', { name: publicId }).click();
      // The driver confirmation is shown, and with a signature found there is no mismatch line.
      await expect(page.getByTestId('driver-attestation')).toContainText('Driver confirmed');
      await expect(page.getByTestId('attestation-mismatch')).toHaveCount(0);
      const approve = page.getByRole('button', { name: 'Approve', exact: true });
      await expect(approve).toBeEnabled();
      await approve.click();
      await expect(page.getByTestId('toast')).toHaveText('Record approved');

      const after = await withDb(async (db) => {
        const rec = await db.query<{ reviewStatus: string; decidedBy: string | null }>(
          'SELECT "reviewStatus", "decidedBy" FROM "CmrRecord" WHERE id = $1',
          [row.id],
        );
        const ev = await db.query<{ kind: string }>(
          `SELECT actor->>'kind' AS kind FROM "AuditEvent" WHERE "cmrId" = $1 AND type = 'approved'`,
          [row.id],
        );
        const hooks = await db.query<{ event: string }>(
          'SELECT event FROM "WebhookDelivery" WHERE "cmrId" = $1 AND "subscriptionId" = $2 ORDER BY "createdAt"',
          [row.id, subId],
        );
        return { rec: rec.rows[0]!, approvedBy: ev.rows.map((e) => e.kind), hooks: hooks.rows.map((h) => h.event) };
      });
      expect(after.rec).toEqual({ reviewStatus: 'APPROVED', decidedBy: 'office' });
      expect(after.approvedBy).toEqual(['office_user']);
      expect(after.hooks.filter((e) => e === 'cmr.approved')).toHaveLength(1);
    } finally {
      await withDb(async (db) => {
        // Attempt rows (Phase 2, one per delivery attempt) reference the delivery.
        await db.query(
          'DELETE FROM "WebhookAttempt" WHERE "deliveryId" IN (SELECT id FROM "WebhookDelivery" WHERE "subscriptionId" = $1)',
          [subId],
        );
        await db.query('DELETE FROM "WebhookDelivery" WHERE "subscriptionId" = $1', [subId]);
        await db.query('DELETE FROM "WebhookSubscription" WHERE id = $1', [subId]);
      });
    }
  });
});
