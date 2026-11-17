import { z } from 'zod';

// Zod only (no database, no env): shared by the API route, the office route and the OpenAPI document.
// The order number rule is the one of POST /orders (a gate system knows the same numbers).

export const arrivalCreateSchema = z
  .object({
    dsvOrderId: z
      .string()
      .trim()
      .regex(/^[A-Za-z0-9._-]{3,64}$/)
      .describe('The DSV order number of this truck visit, as in `POST /orders`.'),
    terminal: z.string().trim().min(1).max(80).describe('The terminal or warehouse the driver must go to.'),
    gate: z.string().trim().max(20).optional().describe('The gate or dock at that terminal, if the gate system assigned one.'),
    expiresAt: z
      .string()
      .datetime({ offset: true })
      .optional()
      .describe('Optional: after this time the QR code no longer works. Without it the code expires after 7 days (the operator can change that with ARRIVAL_LINK_DAYS); it can be revoked earlier.'),
  })
  .strict();

export type ArrivalCreate = z.infer<typeof arrivalCreateSchema>;

export const arrivalCreatedSchema = z.object({
  token: z.string().describe('The unguessable token inside the link. Treat it like a password for this visit.'),
  url: z.string().describe('The driver link the QR code points at. Open it on a phone.'),
  qrPngDataUrl: z.string().describe('The QR code of `url` as a `data:image/png;base64,...` URL, ready to show or print.'),
  dsvOrderId: z.string(),
  terminal: z.string(),
  gate: z.string().nullable(),
  expiresAt: z.string().nullable(),
  createdAt: z.string(),
  orderKnown: z
    .boolean()
    .describe(
      'True when the order number exists in CMR Flow. When false the arrival still works, but the picture is matched by hand in the back office.',
    ),
});

export type ArrivalCreated = z.infer<typeof arrivalCreatedSchema>;
