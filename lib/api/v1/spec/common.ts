import { z } from 'zod';

/** ISO 8601 date-time string, for example 2026-11-10T08:00:00.000Z. */
export const isoDateTime = z.string().datetime({ offset: true });

/** Every error leaves the API in this shape (FR-API-01). */
export const errorBodySchema = z.object({
  error: z.object({
    code: z.string(),
    message: z.string(),
    details: z.unknown().optional(),
  }),
});

/** Query fragments shared by paged lists. No zod preprocess: it renders a wrong OpenAPI type. */
export const cursorQuerySchema = {
  limit: z.coerce.number().int().min(1).max(100).default(50),
  cursor: z.string().min(1).max(500).optional(),
  since: isoDateTime.optional(),
};
