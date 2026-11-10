import { z } from 'zod';

// Zod only: no database, no env (OpenAPI generation imports this).

export const approveBodySchema = z.object({ note: z.string().trim().max(500).optional() });
export const rejectBodySchema = z.object({ reason: z.string().trim().min(3).max(500) });

/** POST /cmrs (planned, answers 501 until Module A). */
export const createCmrBodySchema = z.object({ dsvOrderId: z.string().min(1).max(100) });
