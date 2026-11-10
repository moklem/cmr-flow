import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkBudget } from '@/scripts/record-routes';
import { routeFixtureSchema } from '@/lib/route/fixtures';

// Size and schema budget for the recorded routes (an empty folder passes).
const dir = path.join(process.cwd(), 'fixtures', 'routes');
const names = readdirSync(dir).filter((f) => f.endsWith('.json'));

describe('recorded route fixtures', () => {
  it('stay within 150 KB per file and 1.5 MB in total', () => {
    const files = names.map((name) => ({ name, bytes: statSync(path.join(dir, name)).size }));
    expect(checkBudget(files)).toEqual([]);
  });

  it.each(names)('%s parses with the fixture schema and carries no secret-looking field', (name) => {
    const text = readFileSync(path.join(dir, name), 'utf8');
    expect(routeFixtureSchema.safeParse(JSON.parse(text)).success).toBe(true);
    expect(text).not.toMatch(/authorization|api_key|apikey/i);
  });
});
