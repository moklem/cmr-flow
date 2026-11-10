import { z } from 'zod';
import { iso2Schema } from '@/lib/route/schema';

// Zod only (plus the zod-only route schema): no database, no env. No zod preprocess (wrong OpenAPI type).
// POST /orders is an upsert with full-replace semantics: optional fields that are left out are
// cleared, dangerousGoods defaults to false and consigneeAcceptsDigital to true. podStatus is never
// an input; it is derived from the linked delivery proofs (FR-X-02).

const text = (max: number) => z.string().trim().max(max);

export const orderPartyWriteSchema = z
  .object({
    name: text(200).min(1),
    address: text(200),
    postcode: text(20),
    city: text(100),
    countryIso2: iso2Schema,
    openingHours: text(200).optional(),
  })
  .strict();

export const goodsLineWriteSchema = z
  .object({
    marks: text(200),
    packages: z.number().int().min(0).max(1_000_000),
    packing: text(100),
    nature: text(500),
    grossWeightKg: z.number().min(0).max(1_000_000),
    volumeM3: z.number().min(0).max(100_000).optional(),
    adr: z
      .object({ unNumber: text(20), class: text(20), packingGroup: text(20) })
      .strict()
      .optional(),
  })
  .strict();

export const orderUpsertSchema = z
  .object({
    dsvOrderId: z.string().regex(/^[A-Za-z0-9._-]{3,64}$/),
    customerRef: text(100).optional(),
    sender: orderPartyWriteSchema,
    consignee: orderPartyWriteSchema,
    carrier: orderPartyWriteSchema,
    takingOverPlace: orderPartyWriteSchema,
    deliveryPlace: orderPartyWriteSchema,
    plannedPickupDate: z.string().datetime({ offset: true }),
    goods: z.array(goodsLineWriteSchema).max(50),
    tractorPlate: text(20).optional(),
    trailerPlate: text(20).optional(),
    dangerousGoods: z.boolean().default(false),
    consigneeAcceptsDigital: z.boolean().default(true),
    agreements: text(1000).optional(),
    payments: z
      .object({ payer: z.enum(['sender', 'consignee', 'other']), text: text(200).optional() })
      .strict()
      .optional(),
    cod: z
      .object({
        amount: z.number().min(0).max(100_000_000),
        currency: z.string().regex(/^[A-Z]{3}$/),
      })
      .strict()
      .optional(),
  })
  .strict();

export type OrderUpsert = z.infer<typeof orderUpsertSchema>;
