import { expect, it } from 'vitest';
// Imported BEFORE the builder on purpose: in a running server another route loads the spec modules first
// (zod 4 schemas created before the OpenAPI extension have no .openapi()). The document must still build.
import '@/lib/api/v1/spec/cmrs';
import '@/lib/api/v1/spec/orders-write';
import { buildDocument } from '@/lib/api/v1/spec/build';

it('builds the document even when the schema modules were loaded first', () => {
  const doc = buildDocument();
  expect(doc.openapi).toBe('3.1.0');
  expect(Object.keys(doc.paths ?? {}).length).toBeGreaterThan(10);
});
