import { AxeBuilder } from '@axe-core/playwright';
import { expect, type Page } from '@playwright/test';
import { smallTargets } from '../helpers';

// NFR-04 and UI-SPEC (D-11, D-20): WCAG 2.0/2.1 A and AA via axe, touch targets of at least 48 px,
// body text of 18 px, nothing visible under 16 px, one primary action per screen state.

const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'];

/** Fails with the rule ids, the impact and the offending selectors for every WCAG A or AA violation. */
export async function expectAxeClean(page: Page, label: string, opts: { exclude?: string } = {}): Promise<void> {
  let builder = new AxeBuilder({ page }).withTags(WCAG_TAGS);
  if (opts.exclude) builder = builder.exclude(opts.exclude);
  const { violations } = await builder.analyze();
  const report = violations.map(
    (v) =>
      `${v.id} (${v.impact}): ${v.help}\n` +
      v.nodes.map((n) => `    ${n.target.join(' ')}  ${n.failureSummary?.split('\n')[1]?.trim() ?? ''}`).join('\n'),
  );
  expect(report, `${label}: axe WCAG A/AA violations`).toEqual([]);
}

/** Touch targets under 48 px (the shared `smallTargets` rule: checkboxes are measured through their label row). */
export async function expectTargets48(page: Page, label: string, within?: string): Promise<void> {
  expect(await smallTargets(page, within), `${label}: touch targets under 48 px`).toEqual([]);
}

/** The computed body font size is exactly 18 px (UI-SPEC base size). */
export async function expectBaseFont(page: Page): Promise<void> {
  const size = await page.evaluate(() => getComputedStyle(document.body).fontSize);
  expect(size, 'body font size').toBe('18px');
}

/**
 * No visible text node has a computed font size below `min` px. Ignores hidden, zero-sized and
 * screen-reader-only (1 px clipped) elements and anything inside [hidden], script, style or noscript.
 */
export async function expectTextFloor(
  page: Page,
  min: number,
  label = 'screen',
  within?: string,
): Promise<void> {
  const small = await page.evaluate(({ floor, rootSelector }) => {
    const out: string[] = [];
    const rootEl = (rootSelector ? document.querySelector(rootSelector) : null) ?? document.body;
    const walker = document.createTreeWalker(rootEl, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const text = node.textContent?.trim();
      const el = node.parentElement;
      if (!text || !el) continue;
      if (el.closest('script, style, noscript, [hidden]')) continue;
      const style = getComputedStyle(el);
      if (style.display === 'none' || style.visibility === 'hidden') continue;
      const r = el.getBoundingClientRect();
      if (r.width <= 1 || r.height <= 1) continue; // sr-only and collapsed elements
      if (el.getClientRects().length === 0) continue;
      const px = Number.parseFloat(style.fontSize);
      if (px < floor) out.push(`${el.tagName.toLowerCase()} ${px}px "${text.slice(0, 40)}"`);
    }
    return out;
  }, { floor: min, rootSelector: within });
  expect(small, `${label}: visible text under ${min} px`).toEqual([]);
}

/**
 * Exactly one visible primary action in the current screen state. The shared Button marks its
 * primary variant with `bg-accent` (the same tokens style the arrival and status links); selected
 * radios also use the accent colour and are not actions. When a modal dialog is open only that
 * dialog counts, because the screen behind it is inert.
 */
export async function expectOnePrimary(page: Page, label: string, expected = 1): Promise<void> {
  const found = await page.evaluate(() => {
    const modal = document.querySelector('dialog[open], [role="dialog"][aria-modal="true"]');
    const root: ParentNode = modal ?? document;
    const out: string[] = [];
    for (const el of root.querySelectorAll<HTMLElement>('button.bg-accent, a.bg-accent')) {
      if (el.getAttribute('role') === 'radio') continue;
      const r = el.getBoundingClientRect();
      const style = getComputedStyle(el);
      if (r.width === 0 || r.height === 0 || style.visibility === 'hidden' || style.display === 'none') continue;
      out.push(`${el.tagName.toLowerCase()} "${el.textContent?.trim().slice(0, 40)}"`);
    }
    return out;
  });
  expect(found, `${label}: visible primary actions`).toHaveLength(expected);
}
