import { z } from 'zod';
import { EVENT_TYPES } from '@/lib/webhooks/events';
import { isoDateTime } from '@/lib/api/v1/spec/common';

// Zod only (events.ts is a pure module): no database, no env.

export const eventTypeSchema = z.enum(EVENT_TYPES);

export const webhookCreateSchema = z.object({
  url: z.string().url().max(2000),
  events: z.array(eventTypeSchema).min(1).max(8),
});

export const webhookSchema = z.object({
  id: z.string(),
  url: z.string(),
  events: z.array(eventTypeSchema),
  active: z.boolean(),
  createdAt: isoDateTime,
});

/** The secret is returned only here, once. */
export const webhookCreatedSchema = webhookSchema.extend({ secret: z.string() });

export const webhookParamsSchema = z.object({ id: z.string().min(1).max(100) });
