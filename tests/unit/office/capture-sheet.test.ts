import { describe, expect, it } from 'vitest';
import { buildSheetBlocks, qrSvg } from '@/lib/office/capture-sheet';

describe('buildSheetBlocks', () => {
  const blocks = buildSheetBlocks();

  it('returns four blocks in the order en, de, nl, pl, each with three steps', () => {
    expect(blocks.map((b) => b.locale)).toEqual(['en', 'de', 'nl', 'pl']);
    expect(blocks.map((b) => b.languageName)).toEqual(['English', 'Deutsch', 'Nederlands', 'Polski']);
    for (const b of blocks) {
      expect(b.steps).toHaveLength(3);
      for (const s of b.steps) expect(s.length).toBeGreaterThan(5);
    }
  });

  it('uses the text of each language, independent of any viewer locale', () => {
    const by = Object.fromEntries(blocks.map((b) => [b.locale, b]));
    expect(by.en?.steps[0]).toContain('Scan the code');
    expect(by.de?.steps[0]).toContain('Scannen Sie den Code');
    expect(by.nl?.steps[0]).toContain('Scan de code');
    expect(by.pl?.steps[0]).toContain('Zeskanuj kod');
    expect(new Set(blocks.map((b) => b.title)).size).toBe(4);
    expect(new Set(blocks.map((b) => b.steps.join('|'))).size).toBe(4);
  });
});

describe('qrSvg', () => {
  const url = 'https://cmr-flow.example.test/s/' + 'a'.repeat(75 - 'https://cmr-flow.example.test/s/'.length);

  it('is a 45 unit (version 5) SVG for a 75 character URL', async () => {
    expect(url).toHaveLength(75);
    const svg = await qrSvg(url);
    expect(svg.startsWith('<svg')).toBe(true);
    expect(svg).toContain('viewBox="0 0 45 45"');
  });

  it('never contains the location label', async () => {
    const svg = await qrSvg(url);
    expect(svg).not.toContain('E2E dock');
    expect(svg).not.toContain('<text');
  });
});
