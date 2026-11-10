import { z } from 'zod';
import {
  dateOnlySchema,
  iso2Schema,
  routeCheckResultSchema,
  routeFlagSchema,
  routeReasonSchema,
} from '@/lib/route/schema';

// Zod only (imports the zod-only route schema): no database, no env.

const placeSchema = z
  .object({
    address: z.string().trim().max(200).optional(),
    postcode: z.string().trim().max(20).optional(),
    city: z.string().trim().max(100).optional(),
    countryIso2: iso2Schema,
  })
  .strict();

/** A calendar date that exists (2026-02-30 is refused). */
const transportDateSchema = dateOnlySchema.refine((d) => {
  const t = Date.parse(`${d}T00:00:00Z`);
  return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === d;
}, 'Not a valid calendar date');

/** SPEC 11.1. Country codes are checked against the known list in handleRouteCheck (422 UNKNOWN_COUNTRY). */
export const routeCheckRequestSchema = z
  .object({
    takingOver: placeSchema,
    delivery: placeSchema,
    transportDate: transportDateSchema,
    dangerousGoods: z.boolean(),
    consigneeAcceptsDigital: z.boolean(),
    transitOverride: z
      .array(z.string().regex(/^[A-Za-z]{2}$/))
      .max(20)
      .optional(),
  })
  .strict();

export type RouteCheckRequest = z.infer<typeof routeCheckRequestSchema>;

/** The engine result without `input` and `override` (no override author or free text ever leaves), plus text. */
export const routeCheckApiResultSchema = routeCheckResultSchema
  .omit({ input: true, override: true, reasons: true, flags: true })
  .extend({
    reasons: z.array(routeReasonSchema.extend({ message: z.string() })),
    flags: z.array(routeFlagSchema.extend({ message: z.string() })),
    advisory: z.string(),
  });

export type RouteCheckApiResult = z.infer<typeof routeCheckApiResultSchema>;
