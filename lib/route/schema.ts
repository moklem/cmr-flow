import { z } from 'zod';

// Zod-only module: it is imported by the OpenAPI spec, so it must not touch env or the database.
// No z.preprocess here (it renders a wrong OpenAPI type).

export const verdictSchema = z.enum(['DIGITAL_OK', 'PRINT_RECOMMENDED', 'PRINT_REQUIRED']);

export const iso2Schema = z.string().regex(/^[A-Z]{2}$/);

export const dateOnlySchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

const paramsSchema = z.record(z.string(), z.union([z.string(), z.number()]));

export const routeInfoSchema = z.object({
  distanceKm: z.number().nullable(),
  durationH: z.number().nullable(),
  quality: z.enum(['routed', 'countries_only']),
  overridden: z.boolean(),
  provider: z.enum(['ors', 'fixture', 'none']).optional(),
  geocodeQuality: z.enum(['address', 'street', 'locality']).nullable().optional(),
  ferryInferred: z.boolean().optional(),
});

export const routeInputSchema = z.object({
  start: iso2Schema,
  end: iso2Schema,
  transit: z.array(z.object({ iso2: iso2Schema, km: z.number().nullable() })),
  ferry: z.boolean(),
  transportDate: dateOnlySchema,
  dangerousGoods: z.boolean(),
  consigneeAcceptsDigital: z.boolean(),
  route: routeInfoSchema,
});

export const routeRuleIdSchema = z.enum(['R1', 'R2', 'R3', 'R4', 'R5', 'R6', 'R7']);

export const routeReasonSchema = z.object({
  ruleId: routeRuleIdSchema,
  outcome: verdictSchema,
  params: paramsSchema,
  basis: z.string(),
  sourceUrl: z.string().nullable(),
});

export const routeFlagSchema = z.object({
  id: z.enum(['F1', 'F2', 'F3', 'F4']),
  code: z.enum(['CUSTOMS_BORDER', 'FERRY', 'RULES_STALE', 'EFTI_INFO']),
  level: z.enum(['info', 'warn']),
  params: paramsSchema,
});

export const routeCheckResultSchema = z.object({
  verdict: verdictSchema,
  reasons: z.array(routeReasonSchema),
  flags: z.array(routeFlagSchema),
  countries: z.object({
    start: iso2Schema,
    end: iso2Schema,
    transit: z.array(z.object({ iso2: iso2Schema, km: z.number().nullable() })),
    ferry: z.boolean(),
  }),
  route: routeInfoSchema,
  dataVersion: z.object({
    ecmrPartiesCheckedOn: dateOnlySchema,
    euMembersCheckedOn: dateOnlySchema,
    rulesCheckedOn: dateOnlySchema,
    rulesVersion: z.string(),
    oldestCheckedOn: dateOnlySchema,
  }),
  evaluatedAt: z.string(),
  transportDate: dateOnlySchema,
  input: z.object({ source: z.enum(['order', 'cmr']) }).optional(),
  override: z
    .object({
      transit: z.array(iso2Schema),
      reason: z.string(),
      by: z.string(),
      at: z.string(),
    })
    .nullable()
    .optional(),
});
