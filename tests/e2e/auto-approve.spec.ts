import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { addPhoto, fixtureImage, reachPages, recordByPublicId, sendAndGetReceipt, waitForRecord, withDb } from './helpers';
import { rejectAsClerk } from './helpers/office-actions';
import { E2E_CLERK } from './office-users';

// SPEC 24.15: automatic approval. This spec only runs with the app started with the default
// AUTO_APPROVE_MIN_MATCH (0.8); the shared e2e server runs with automatic approval switched off so
// that the other specs can exercise the clerk flow. Run it with: pnpm test:e2e:auto
// (playwright.config.ts starts the web server with E2E_AUTO_APPROVE=1 and only matches this file).
test.describe('automatic approval of a clean POD (SPEC 24.15)', () => {
  test('@auto a clean POD that matches its order is approved by the system and shown as such', async ({ page, request }) => {
    const subId = `e2e-auto-sub-${randomUUID()}`;
    await withDb((db) =>
      db.query(
        `INSERT INTO "WebhookSubscription" (id, url, events, secret, active)
         VALUES ($1, 'http://127.0.0.1:9/e2e-hook', ARRAY['cmr.approved','cmr.needs_review'], 'e2e-secret', true)`,
        [subId],
      ),
    );
    let recordId = '';
    try {
      await reachPages(page);
      await addPhoto(page, 'pod-clean-100002.jpg', fixtureImage('pod-clean-100002'));
      await expect(page.getByRole('dialog')).toHaveCount(0);
      const publicId = await sendAndGetReceipt(page);

      // The record never waits for a clerk: it is APPROVED by the system when the reading is done.
      const row = await waitForRecord(publicId, { reviewStatus: 'APPROVED' });
      recordId = row.id;
      expect(row.flagCodes).toEqual([]);
      const state = await withDb(async (db) => {
        const rec = await db.query<{ decidedBy: string | null; matchScore: number | null; decidedAt: Date | null }>(
          'SELECT "decidedBy", "matchScore", "decidedAt" FROM "CmrRecord" WHERE id = $1',
          [row.id],
        );
        const ev = await db.query<{ type: string; kind: string; payload: { by?: string; matchScore?: number; threshold?: number } }>(
          `SELECT type, actor->>'kind' AS kind, payload FROM "AuditEvent" WHERE "cmrId" = $1 ORDER BY seq`,
          [row.id],
        );
        const hooks = await db.query<{ event: string }>(
          'SELECT event FROM "WebhookDelivery" WHERE "cmrId" = $1 AND "subscriptionId" = $2',
          [row.id, subId],
        );
        return { rec: rec.rows[0]!, events: ev.rows, hooks: hooks.rows.map((h) => h.event) };
      });
      expect(state.rec.decidedBy).toBe('system');
      expect(state.rec.decidedAt).not.toBeNull();
      expect(state.rec.matchScore).toBe(1);
      expect(state.events.map((e) => e.type)).toEqual(['captured', 'extracted', 'matched', 'approved']);
      const approved = state.events.find((e) => e.type === 'approved')!;
      expect(approved.kind).toBe('system');
      expect(approved.payload).toMatchObject({ by: 'system', matchScore: 1, threshold: 0.8 });
      expect(state.hooks.filter((e) => e === 'cmr.approved')).toHaveLength(1);
      expect(state.hooks).not.toContain('cmr.needs_review');

      // The driver's status page says approved.
      const statusRes = await page.request.get(`/api/internal/captures/${(await recordByPublicId(publicId)).statusToken}`);
      expect(await statusRes.json()).toMatchObject({ publicId, reviewStatus: 'APPROVED' });

      // The clerk sees it as approved automatically, with the score; nothing is waiting in the queue for it.
      await page.setViewportSize({ width: 1280, height: 800 });
      await page.goto('/login');
      await page.getByLabel('Username').fill(E2E_CLERK.username);
      await page.getByLabel('Password', { exact: true }).fill(E2E_CLERK.password);
      await page.getByRole('button', { name: 'Log in', exact: true }).click();
      await expect(page).toHaveURL(/\/inbox$/);

      await page.goto(`/inbox?q=${publicId}`);
      await expect(page.getByTestId('inbox-row')).toHaveCount(0); // default view = Needs review
      await page.goto(`/inbox?status=APPROVED&q=${publicId}`);
      const inboxRow = page.getByTestId('inbox-row');
      await expect(inboxRow).toHaveCount(1);
      await expect(inboxRow.getByTestId('auto-approved-chip')).toHaveText('Automatic, match 100 %');
      await expect(page.getByTestId('kpi-auto-approved')).not.toHaveText('0');

      await page.getByRole('link', { name: publicId }).click();
      await expect(page.getByTestId('auto-approved-chip')).toHaveText('Approved automatically, match 100 %');
      await expect(page.getByTestId('auto-approved-note')).toBeVisible();
      await expect(page.getByText('Approved automatically (match 100 %)')).toBeVisible();
      await expect(page.getByRole('button', { name: 'Approve', exact: true })).toBeDisabled();
    } finally {
      // A non-rejected clean POD of order 100002 would make later clean PODs DUPLICATE_SUSPECTED (FR-X-04).
      if (recordId) await rejectAsClerk(request, recordId, 'e2e cleanup after the automatic approval check');
      await withDb(async (db) => {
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
