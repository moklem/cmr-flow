import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

// T-01-18 / FND-02: only the kernel (lib/cmr/service.ts) may create history rows or touch the
// CmrRecord projection. Demo and ops scripts that bypass triggers on purpose are listed here.
const ROOT = path.resolve(__dirname, '../..');
const SCAN_DIRS = ['app', 'lib', 'scripts', 'prisma'];
const ALLOWED = new Set([
  'lib/cmr/service.ts',
  // the Storage implementation owns the Blob insert; it is only reachable through
  // storage.put(tx, ...), which the second test restricts to the kernel
  'lib/storage/postgres.ts',
  'scripts/tamper-demo.ts',
  'scripts/demo-reset.ts',
  // seed writes Order, ApiKey, OfficeUser, CaptureLink only
  'prisma/seed.ts',
]);
const SKIP_DIRS = new Set(['node_modules', '.next', 'generated']);
const WRITES = 'create|createMany|createManyAndReturn|update|updateMany|upsert|delete|deleteMany';
const FORBIDDEN = new RegExp(
  `\\b(?:auditEvent|cmrVersion|fileRef|blob|webhookDelivery)\\s*\\.\\s*(?:${WRITES})\\b|\\bcmrRecord\\s*\\.\\s*(?:${WRITES})\\b`,
  'g',
);
const STORAGE_PUT = /\bstorage\s*\.\s*put\b/;

function scan(source: string): string[] {
  // strip comments first so explanatory text can neither trip nor hide the check
  const code = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  return [...code.matchAll(FORBIDDEN)].map((m) => m[0].replace(/\s+/g, ' '));
}

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (SKIP_DIRS.has(name)) continue;
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (/\.(ts|tsx|mjs|js)$/.test(name)) out.push(full);
  }
  return out;
}

function sources(): { rel: string; text: string }[] {
  const files: { rel: string; text: string }[] = [];
  for (const d of SCAN_DIRS) {
    for (const file of walk(path.join(ROOT, d))) {
      const rel = path.relative(ROOT, file).split(path.sep).join('/');
      if (ALLOWED.has(rel)) continue;
      files.push({ rel, text: readFileSync(file, 'utf8') });
    }
  }
  return files;
}

describe('kernel single-writer guard', () => {
  it('no file outside the kernel creates history rows or writes CmrRecord', () => {
    const offenders = sources().flatMap(({ rel, text }) => scan(text).map((hit) => `${rel}: ${hit}`));
    expect(offenders).toEqual([]);
  });

  it('storage.put is only called from the kernel', () => {
    expect(sources().filter(({ text }) => STORAGE_PUT.test(text)).map(({ rel }) => rel)).toEqual([]);
  });

  it('the pattern catches the forbidden calls (so the guard cannot silently go blind)', () => {
    for (const bad of [
      'await tx.auditEvent.create({ data })',
      'prisma.cmrVersion.create(x)',
      'db.fileRef.create(x)',
      'tx.blob.create(x)',
      'tx.webhookDelivery.create(x)',
      'await prisma.cmrRecord.update({})',
      'tx.cmrRecord.create({})',
      'tx.auditEvent\n  .create({})',
    ]) {
      expect(scan(bad)).toHaveLength(1);
    }
    expect(scan('await prisma.cmrRecord.findUnique({})')).toHaveLength(0);
    expect(scan('// tx.cmrRecord.update() is only allowed in the kernel')).toHaveLength(0);
    expect(scan('/* tx.auditEvent.create */ const a = 1;')).toHaveLength(0);
  });
});
