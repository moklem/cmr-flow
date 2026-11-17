import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

// NFR-07 / T-03-16: no geolocation is collected. PRIVACY.md says so; this proves it for the code that
// ships (app, components, lib). Geolocation would need consent, a screen and a PRIVACY.md change first.

const ROOT = path.resolve(__dirname, '../..');
const SKIP = new Set(['node_modules', '.next', 'generated']);
const EXT = /\.(ts|tsx|js|jsx|mjs|cjs)$/;
const FORBIDDEN = [/geolocation/i, /navigator\.geo/i, /getCurrentPosition/i, /watchPosition/i];

function* walk(dir: string): Generator<string> {
  for (const name of readdirSync(dir)) {
    if (SKIP.has(name)) continue;
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) yield* walk(full);
    else if (EXT.test(name)) yield full;
  }
}

describe('no geolocation code (NFR-07)', () => {
  it('scans app, components and lib and finds no geolocation API', () => {
    let scanned = 0;
    const hits: string[] = [];
    for (const tree of ['app', 'components', 'lib']) {
      for (const file of walk(path.join(ROOT, tree))) {
        scanned += 1;
        // The Permissions-Policy header turns the feature off (`geolocation=()`); that is the opposite of use.
        const text = readFileSync(file, 'utf8').replaceAll('geolocation=()', '');
        for (const re of FORBIDDEN) {
          if (re.test(text)) hits.push(`${path.relative(ROOT, file)} matches ${String(re)}`);
        }
      }
    }
    expect(scanned).toBeGreaterThan(100);
    expect(hits).toEqual([]);
  });
});
