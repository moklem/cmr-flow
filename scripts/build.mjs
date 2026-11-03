// Runs `next build` with a larger V8 heap than the runtime cap.
// Render sets NODE_OPTIONS=--max-old-space-size=384 for the whole service (to keep the 512 MB
// instance alive at runtime), but the Next type check needs more than that and ran out of memory
// during the first hosted build. Only the build step is raised here; `next start` keeps the cap.
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';

const BUILD_HEAP_MB = 1536;

const inherited = (process.env.NODE_OPTIONS ?? '').replace(/--max-old-space-size=\d+/g, '').trim();
const NODE_OPTIONS = `${inherited} --max-old-space-size=${BUILD_HEAP_MB}`.trim();

const nextBin = createRequire(import.meta.url).resolve('next/dist/bin/next');
const result = spawnSync(process.execPath, [nextBin, 'build'], {
  stdio: 'inherit',
  env: { ...process.env, NODE_OPTIONS },
});

process.exit(result.status ?? 1);
