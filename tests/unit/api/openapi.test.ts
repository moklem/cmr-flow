import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { buildDocument } from '@/lib/api/v1/spec/build';
import { EVENT_TYPES, FIRING_EVENT_TYPES, RESERVED_EVENT_TYPES } from '@/lib/webhooks/events';
import { MAX_ATTEMPTS, RETRY_SCHEDULE_S } from '@/lib/webhooks/schedule';

const ROOT = fileURLToPath(new URL('../../..', import.meta.url));
const API_V1 = path.join(ROOT, 'app', 'api', 'v1');
const API_ALL = path.join(ROOT, 'app', 'api');

const HTTP_METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'];
const SEGMENT_CONFIG = ['runtime', 'dynamic', 'revalidate', 'maxDuration', 'preferredRegion', 'dynamicParams', 'fetchCache'];

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) walk(full, out);
    else out.push(full);
  }
  return out;
}

const routeFiles = (dir: string) => walk(dir).filter((f) => path.basename(f) === 'route.ts');

function exportedNames(source: string): string[] {
  const names: string[] = [];
  for (const m of source.matchAll(/^export\s+(?:async\s+)?(?:const|let|var|function|class)\s+(\w+)/gm)) names.push(m[1]!);
  for (const m of source.matchAll(/^export\s*\{([^}]*)\}/gm)) {
    for (const part of m[1]!.split(',')) {
      const name = part.trim().split(/\s+as\s+/).pop()!.trim();
      if (name) names.push(name);
    }
  }
  if (/^export\s+default\b/m.test(source)) names.push('default');
  return names;
}

/** `app/api/v1/cmrs/[id]/files/[fileId]/route.ts` -> `/cmrs/{id}/files/{fileId}`. */
function urlPath(file: string): string {
  const rel = path.relative(API_V1, path.dirname(file)).split(path.sep).join('/');
  return '/' + rel.replace(/\[(\w+)\]/g, '{$1}');
}

/** Methods exported by every route.ts under app/api/v1, except the document itself. */
function routesOnDisk(): Set<string> {
  const set = new Set<string>();
  for (const file of routeFiles(API_V1)) {
    if (urlPath(file) === '/openapi.json') continue;
    for (const name of exportedNames(readFileSync(file, 'utf8'))) {
      if (HTTP_METHODS.includes(name)) set.add(`${name} ${urlPath(file)}`);
    }
  }
  return set;
}

type Doc = ReturnType<typeof buildDocument>;
const doc: Doc = buildDocument();

function registered(d: Doc): Set<string> {
  const set = new Set<string>();
  for (const [p, item] of Object.entries(d.paths ?? {})) {
    for (const method of Object.keys(item)) {
      if (HTTP_METHODS.includes(method.toUpperCase())) set.add(`${method.toUpperCase()} ${p}`);
    }
  }
  return set;
}

describe('OpenAPI 3.1 document', () => {
  it('has the 3.1 structure, a bearer scheme and the /api/v1 server', () => {
    expect(doc.openapi).toBe('3.1.0');
    expect(doc.info.title).toBe('CMR Flow API');
    expect(doc.servers).toEqual([{ url: '/api/v1' }]);
    expect(doc.components?.securitySchemes?.bearerAuth).toMatchObject({ type: 'http', scheme: 'bearer' });
  });

  it('secures every operation with bearerAuth and uses the shared Error schema for errors', () => {
    for (const [p, item] of Object.entries(doc.paths ?? {})) {
      for (const [method, op] of Object.entries(item)) {
        if (!HTTP_METHODS.includes(method.toUpperCase())) continue;
        const o = op as { security?: unknown[]; responses: Record<string, { content?: Record<string, { schema?: unknown }> }> };
        expect(o.security, `${method} ${p}`).toEqual([{ bearerAuth: [] }]);
        for (const code of ['401', '429']) expect(o.responses[code], `${method} ${p} ${code}`).toBeDefined();
        for (const [code, res] of Object.entries(o.responses)) {
          if (!/^[45]/.test(code)) continue;
          expect(res.content?.['application/json']?.schema, `${method} ${p} ${code}`).toEqual({
            $ref: '#/components/schemas/Error',
          });
        }
      }
    }
  });

  it('registers exactly the methods and paths that exist as route files', () => {
    const disk = routesOnDisk();
    const doc_ = registered(doc);
    const missing = [...disk].filter((r) => !doc_.has(r));
    const orphan = [...doc_].filter((r) => !disk.has(r));
    expect(missing, `routes without an OpenAPI registration: ${missing.join(', ')}`).toEqual([]);
    expect(orphan, `registered paths without a route file: ${orphan.join(', ')}`).toEqual([]);
    expect(disk.size).toBeGreaterThanOrEqual(15);
  });

  it('marks the planned endpoints x-status planned with a 501 Error response', () => {
    const paths = doc.paths as Record<string, Record<string, Record<string, unknown>>>;
    for (const [p, m] of [
      ['/cmrs', 'post'],
      ['/cmrs/{id}/pdf', 'get'],
    ] as const) {
      const op = paths[p]![m]!;
      expect(op['x-status'], `${m} ${p}`).toBe('planned');
      const r501 = (op.responses as Record<string, { content: Record<string, { schema: unknown }> }>)['501'];
      expect(r501?.content['application/json']?.schema).toEqual({ $ref: '#/components/schemas/Error' });
    }
  });

  it('documents the cmr list filter as dsvOrderId, not orderId', () => {
    const op = (doc.paths as Record<string, Record<string, { parameters: { name: string; in: string }[] }>>)['/cmrs']!.get!;
    const names = op.parameters.filter((p) => p.in === 'query').map((p) => p.name);
    expect(names).toContain('dsvOrderId');
    expect(names).not.toContain('orderId');
  });

  it('lists all eight webhook events, the two reserved ones marked x-status reserved', () => {
    const webhooks = (doc as unknown as { webhooks: Record<string, Record<string, Record<string, unknown>>> }).webhooks;
    expect(Object.keys(webhooks).sort()).toEqual([...EVENT_TYPES].sort());
    for (const t of FIRING_EVENT_TYPES) expect(webhooks[t]!.post!['x-status']).toBeUndefined();
    for (const t of RESERVED_EVENT_TYPES) expect(webhooks[t]!.post!['x-status']).toBe('reserved');
  });

  it('webhook payloads carry the envelope, the 13 base keys and the event extras', () => {
    const webhooks = (doc as unknown as { webhooks: Record<string, Record<string, { requestBody: { content: Record<string, { schema: { properties: Record<string, { properties?: Record<string, unknown> }> } }> } }>> }).webhooks;
    const schema = (t: string) => webhooks[t]!.post!.requestBody.content['application/json']!.schema;
    const base = [
      'cmrId', 'publicId', 'reviewStatus', 'stage', 'orderId', 'dsvOrderId', 'origin',
      'captureMoment', 'podStatus', 'podComplete', 'flagCodes', 'headSeq', 'headHash',
    ];
    const extras: Record<string, string[]> = {
      'cmr.captured': ['pageCount'],
      'cmr.extracted': ['parseStatus', 'flags'],
      'cmr.needs_review': ['flags'],
      'cmr.flagged': ['newFlags'],
      'cmr.approved': ['decidedBy', 'decidedAt'],
      'cmr.rejected': ['reason'],
    };
    for (const t of EVENT_TYPES) {
      const s = schema(t);
      expect(Object.keys(s.properties).sort()).toEqual(['data', 'id', 'occurredAt', 'type']);
      const dataKeys = Object.keys(s.properties.data!.properties ?? {});
      for (const k of [...base, ...(extras[t] ?? [])]) expect(dataKeys, `${t} ${k}`).toContain(k);
    }
  });

  it('describes signature, headers, retry schedule and delivery semantics in the document', () => {
    const webhooks = (doc as unknown as { webhooks: Record<string, Record<string, { description: string }>> }).webhooks;
    const text = webhooks['cmr.approved']!.post!.description;
    expect(text).toContain('X-CMR-Signature: t=<unix>,v1=<hex hmac_sha256(secret, t + "." + body)>');
    for (const h of ['X-CMR-Event', 'X-CMR-Event-Id', 'X-CMR-Delivery']) expect(text).toContain(h);
    // The prose retry schedule must equal the real one.
    expect(text).toContain(`${MAX_ATTEMPTS} attempts in total`);
    expect(text).toContain('60, 120, 240, 480, 960 and 1920 seconds');
    expect([...RETRY_SCHEDULE_S]).toEqual([60, 120, 240, 480, 960, 1920]);
    expect(text).toContain('at-least-once');
    expect(text).toContain('Deduplicate on `id`');
    expect(text).toContain('data.headSeq');
  });

  it('has no dangling $ref', () => {
    const json = JSON.stringify(doc);
    const refs = new Set([...json.matchAll(/"\$ref":"([^"]+)"/g)].map((m) => m[1]!));
    expect(refs.size).toBeGreaterThan(5);
    for (const ref of refs) {
      expect(ref.startsWith('#/'), ref).toBe(true);
      let node: unknown = doc;
      for (const part of ref.slice(2).split('/')) {
        node = (node as Record<string, unknown> | undefined)?.[part.replace(/~1/g, '/').replace(/~0/g, '~')];
      }
      expect(node, `dangling ${ref}`).toBeDefined();
    }
  });

  it('is idempotent and states the legal position without forbidden wording', () => {
    expect(JSON.stringify(buildDocument())).toBe(JSON.stringify(doc));
    const d = doc.info.description ?? '';
    expect(d).toContain('verified digital copy');
    expect(d).toContain('Advisory, not legal advice');
  });
});

describe('spec import graph', () => {
  const TYPE_ONLY = /^\s*import\s+type\b/;

  /** Runtime import specifiers of a source file: type-only imports are erased and ignored. */
  function runtimeImports(source: string): string[] {
    const out: string[] = [];
    const re = /^\s*(import|export)\s+(?:([\s\S]*?)\s+from\s+)?['"]([^'"]+)['"]/gm;
    for (const m of source.matchAll(re)) {
      const full = m[0];
      if (m[1] === 'export' && m[2] === undefined) continue;
      if (TYPE_ONLY.test(full) || /^\s*export\s+type\b/.test(full)) continue;
      const clause = m[2];
      if (clause !== undefined) {
        const named = /^\{([\s\S]*)\}$/.exec(clause.trim());
        if (named) {
          const parts = named[1]!.split(',').map((p) => p.trim()).filter(Boolean);
          if (parts.length > 0 && parts.every((p) => /^type\s/.test(p))) continue;
        }
      }
      out.push(m[3]!);
    }
    return out;
  }

  function resolveAt(spec: string): string | null {
    const base = path.join(ROOT, spec.slice(2));
    for (const candidate of [`${base}.ts`, path.join(base, 'index.ts'), `${base}.tsx`, base]) {
      if (existsSync(candidate) && statSync(candidate).isFile()) return candidate;
    }
    return null;
  }

  function graph(entry: string): { files: Set<string>; specifiers: Set<string> } {
    const files = new Set<string>();
    const specifiers = new Set<string>();
    const queue = [entry];
    while (queue.length > 0) {
      const file = queue.pop()!;
      if (files.has(file)) continue;
      files.add(file);
      for (const spec of runtimeImports(readFileSync(file, 'utf8'))) {
        specifiers.add(spec);
        if (spec.startsWith('@/')) {
          const next = resolveAt(spec);
          if (next) queue.push(next);
        }
      }
    }
    return { files, specifiers };
  }

  it('the import resolver ignores type-only imports and follows runtime ones', () => {
    const sample = [
      "import type { A } from '@/lib/db';",
      "import { type B, type C } from '@/lib/env';",
      "import { D } from '@/lib/ok';",
      "import { type E, F } from '@/lib/mixed';",
      "export * from '@/lib/star';",
    ].join('\n');
    expect(runtimeImports(sample)).toEqual(['@/lib/ok', '@/lib/mixed', '@/lib/star']);
  });

  it('build.ts never reaches env, db, the generated Prisma client or next/', () => {
    const { files, specifiers } = graph(path.join(ROOT, 'lib', 'api', 'v1', 'spec', 'build.ts'));
    const rel = [...files].map((f) => path.relative(ROOT, f).split(path.sep).join('/'));
    expect(rel).toContain('lib/api/v1/spec/paths.ts');
    expect(rel).not.toContain('lib/env.ts');
    expect(rel).not.toContain('lib/db.ts');
    for (const spec of specifiers) {
      expect(spec, spec).not.toMatch(/^@\/lib\/(env|db)$/);
      expect(spec, spec).not.toMatch(/^@\/generated\/prisma/);
      expect(spec, spec).not.toMatch(/^next(\/|$)/);
      expect(spec, spec).not.toMatch(/^@prisma\//);
    }
  });
});

describe('route files', () => {
  it('export only HTTP method handlers and Next segment config', () => {
    const files = routeFiles(API_ALL);
    expect(files.length).toBeGreaterThan(20);
    const bad: string[] = [];
    for (const file of files) {
      for (const name of exportedNames(readFileSync(file, 'utf8'))) {
        if (!HTTP_METHODS.includes(name) && !SEGMENT_CONFIG.includes(name)) {
          bad.push(`${path.relative(ROOT, file)}: ${name}`);
        }
      }
    }
    expect(bad).toEqual([]);
  });
});
