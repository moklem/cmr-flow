import QRCode from 'qrcode';
import { expect, test, type Page } from '@playwright/test';
import { addPhoto, confirmDelivery, fixtureImage, recordByPublicId, reachPages, withDb } from './helpers';

async function smallTargets(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const out: string[] = [];
    for (const el of document.querySelectorAll<HTMLElement>('button, a[href], label:has(input[type=checkbox])')) {
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) continue;
      if (r.height < 47.5 || r.width < 47.5) out.push(`${el.tagName} ${el.textContent?.trim()} ${r.width}x${r.height}`);
    }
    return out;
  });
}

// SPEC section 20, scenario 1: a clean signed POD photographed through the real UI is read,
// matched by its printed order reference, confirmed on the phone and approved by the system.
// This is the only spec that uploads the pod-clean-100002 image through the UI (a second upload
// of the same order and moment would be a DUPLICATE_SUSPECTED); office-review rejects its own
// clean record at the end of its test for the same reason.
test.describe('scan POD: clean, auto-approved', () => {
  test('photo, processing steps, confirm with acknowledgement, done with receipt and verify QR, system approval', async ({
    page,
  }) => {
    await reachPages(page);
    await addPhoto(page, 'pod-clean-100002.jpg', fixtureImage('pod-clean-100002'));
    // A quality prompt here would add QUALITY_OVERRIDE and make this scenario unapprovable.
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await page.getByRole('button', { name: /Send CMR/ }).click();

    await expect(page.getByText('Photos received')).toBeVisible({ timeout: 30_000 });

    await expect(page.getByRole('heading', { name: 'Check these details' })).toBeVisible({ timeout: 30_000 });
    // The full page image is shown (the original bytes), not a crop of box 24.
    const image = page.getByTestId('confirm-page-image');
    await expect(image).toBeVisible();
    await expect.poll(() => image.evaluate((el: HTMLImageElement) => el.naturalWidth)).toBeGreaterThan(0);
    // Clean read: the order is matched by its printed reference and the delivery asks for box 24.
    await expect(page.getByText('Matched to order DSV-RD-2026-100002')).toBeVisible();
    // Touch targets on the confirm screen: every control is at least 48 px (the checkbox through its row).
    expect(await smallTargets(page)).toEqual([]);
    const confirmButton = page.getByRole('button', { name: 'Confirm and send' });
    await expect(confirmButton).toBeDisabled();
    await expect(page.getByText('Tick the box above to continue.')).toBeVisible();

    const publicId = await confirmDelivery(page);

    // Done: large receipt, QR of the VIEW url, secondary actions.
    await expect(page.getByRole('heading', { name: 'Sent. Thank you.' })).toBeVisible();
    await expect(page.getByText('Keep this number as proof that you submitted the CMR.')).toBeVisible();
    const row = await recordByPublicId(publicId);
    const qr = page.getByTestId('verify-qr');
    await expect(qr).toBeVisible();
    const encoded = (await qr.getAttribute('data-encoded-url'))!;
    expect(encoded).toContain('/v/');
    expect(encoded).not.toContain(row.statusToken);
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

    // Version 2 (user_confirmed) and a system approval, both recorded in the audit chain.
    expect(row.currentVersion).toBe(2);
    expect(row.reviewStatus).toBe('APPROVED');
    expect(row.flagCodes).toEqual([]);
    const events = await withDb(async (db) => {
      const res = await db.query<{ type: string; kind: string; payload: { box24Acknowledged?: boolean } }>(
        `SELECT type, actor->>'kind' AS kind, payload FROM "AuditEvent" WHERE "cmrId" = $1 ORDER BY seq`,
        [row.id],
      );
      return res.rows;
    });
    const confirmed = events.find((e) => e.type === 'confirmed');
    expect(confirmed?.kind).toBe('field_user');
    expect(confirmed?.payload.box24Acknowledged).toBe(true);
    const approved = events.find((e) => e.type === 'approved');
    expect(approved?.kind).toBe('system');

    // Scan next CMR returns to the moment step.
    await page.getByRole('button', { name: 'Scan next CMR' }).click();
    await expect(page.getByRole('heading', { name: 'What are you photographing?' })).toBeVisible();
  });
});
