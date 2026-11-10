import { z } from 'zod';

// Zod-only module (plus other spec files): the OpenAPI document is generated from it without a
// database or env.

export const partyApiSchema = z.object({
  name: z.string(),
  address: z.string().optional(),
  postcode: z.string().optional(),
  city: z.string().optional(),
  countryIso2: z.string().optional(),
  openingHours: z.string().optional(),
});

export const goodsLineApiSchema = z.object({
  marks: z.string().optional(),
  packages: z.number().optional(),
  packing: z.string().optional(),
  nature: z.string().optional(),
  grossWeightKg: z.number().optional(),
  volumeM3: z.number().optional(),
  adr: z
    .object({ unNumber: z.string(), class: z.string(), packingGroup: z.string() })
    .optional(),
});

export const podStatusSchema = z.enum(['NONE', 'CAPTURED', 'APPROVED']);

export const orderSchema = z.object({
  dsvOrderId: z.string(),
  customerRef: z.string().nullable(),
  sender: partyApiSchema,
  consignee: partyApiSchema,
  carrier: partyApiSchema,
  takingOverPlace: partyApiSchema,
  deliveryPlace: partyApiSchema,
  plannedPickupDate: z.string(),
  goods: z.array(goodsLineApiSchema),
  tractorPlate: z.string().nullable(),
  trailerPlate: z.string().nullable(),
  dangerousGoods: z.boolean(),
  consigneeAcceptsDigital: z.boolean(),
  agreements: z.string().nullable(),
  payments: z.object({ payer: z.enum(['sender', 'consignee', 'other']), text: z.string().optional() }).nullable(),
  cod: z.object({ amount: z.number(), currency: z.string() }).nullable(),
  podStatus: podStatusSchema,
  /** Ids of the CMR records linked to this order (usable in /cmrs/{id}). */
  cmrIds: z.array(z.string()),
});

export const orderParamsSchema = z.object({ dsvOrderId: z.string().min(1).max(100) });

export type OrderApi = z.infer<typeof orderSchema>;
