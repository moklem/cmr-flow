import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

// One-time download of the Natural Earth 1:50m admin-0 countries polygons (public domain).
// Used by the route checker in Phase 2 and, today, for the list of valid ISO country codes.
// The source URL and the check date are recorded in data/route-rules-meta.json.
const SOURCE =
  'https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_50m_admin_0_countries.geojson';
const TARGET = path.join(process.cwd(), 'data', 'borders', 'ne_50m_admin_0_countries.geojson');

async function main(): Promise<void> {
  const res = await fetch(SOURCE);
  if (!res.ok) throw new Error(`Download failed: ${res.status} ${res.statusText}`);
  const text = await res.text();
  const parsed = JSON.parse(text) as { type?: string; features?: unknown[] };
  if (parsed.type !== 'FeatureCollection' || !Array.isArray(parsed.features) || parsed.features.length < 200) {
    throw new Error('Unexpected content: not a Natural Earth FeatureCollection');
  }
  await mkdir(path.dirname(TARGET), { recursive: true });
  await writeFile(TARGET, text, 'utf8');
  console.log(`Wrote ${TARGET}: ${(text.length / 1e6).toFixed(2)} MB, ${parsed.features.length} features`);
}

main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
