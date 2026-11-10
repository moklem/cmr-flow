import { z } from 'zod';
import { cmrFieldsSchema } from '@/lib/cmr/schema';
import { routeCheckResultSchema, verdictSchema } from '@/lib/route/schema';
import { cursorQuerySchema, isoDateTime } from '@/lib/api/v1/spec/common';

// Zod only (cmr/schema and route/schema are zod-only modules): no database, no env.

export const reviewStatusSchema = z.enum(['NONE', 'PROCESSING', 'NEEDS_REVIEW', 'APPROVED', 'REJECTED']);
export const originSchema = z.enum(['PAPER', 'DIGITAL']);
export const matchStatusSchema = z.enum(['MATCHED', 'SUGGESTED', 'UNMATCHED']);
export const fileKindSchema = z.enum([
  'ORIGINAL_PAGE',
  'DERIVED_PAGE',
  'SIGNATURE_SENDER',
  'SIGNATURE_CARRIER',
  'SIGNATURE_CONSIGNEE',
  'DAMAGE_PHOTO',
  'PDF',
]);

export const cmrFlagSchema = z.object({
  code: z.string(),
  severity: z.enum(['info', 'warn', 'block']),
  message: z.string(),
  field: z.string().optional(),
  params: z.record(z.string(), z.union([z.string(), z.number()])).optional(),
});

export const actorApiSchema = z.object({
  ref: z.string(),
  kind: z.enum(['field_user', 'office_user', 'api_client', 'system']),
});

export const fileSchema = z.object({
  id: z.string(),
  kind: fileKindSchema,
  page: z.number().int().nullable(),
  mime: z.string(),
  sha256: z.string(),
  bytes: z.number().int(),
});

/**
 * The stored route check without who overrode it and why: the clerk username and the free-text reason
 * stay in the office UI and the audit trail (T-02-35).
 */
export const routeCheckApiSchema = routeCheckResultSchema.omit({ override: true }).extend({
  override: z.object({ transit: z.array(z.string()), at: z.string() }).nullable().optional(),
});

export const cmrSummarySchema = z.object({
  id: z.string(),
  publicId: z.string(),
  origin: originSchema,
  stage: z.enum(['CAPTURED', 'DRAFT', 'ISSUED', 'DELIVERED', 'CLOSED']),
  status: reviewStatusSchema,
  captureMoment: z.enum(['DELIVERY_POD', 'PICKUP', 'TERMINAL_ARRIVAL']).nullable(),
  dsvOrderId: z.string().nullable(),
  matchStatus: matchStatusSchema,
  matchScore: z.number().nullable(),
  flagCodes: z.array(z.string()),
  routeVerdict: verdictSchema.nullable(),
  currentVersion: z.number().int(),
  capturedAt: isoDateTime,
  decidedAt: isoDateTime.nullable(),
  updatedAt: isoDateTime,
});

export const cmrListSchema = z.object({
  items: z.array(cmrSummarySchema),
  /** Opaque; pass it back as `cursor`. Null when there is nothing more to read. */
  nextCursor: z.string().nullable(),
});

export const cmrFullSchema = cmrSummarySchema.extend({
  fields: cmrFieldsSchema.nullable(),
  flags: z.array(cmrFlagSchema),
  routeCheck: routeCheckApiSchema.nullable(),
  match: z.object({ status: matchStatusSchema, score: z.number().nullable() }),
  dataHash: z.string().nullable(),
  headSeq: z.number().int(),
  headHash: z.string(),
  files: z.array(fileSchema),
});

export const versionSchema = z.object({
  versionNo: z.number().int(),
  reason: z.string(),
  actor: actorApiSchema,
  at: isoDateTime,
  dataHash: z.string(),
  data: cmrFieldsSchema.nullable(),
});

export const eventSchema = z.object({
  seq: z.number().int(),
  type: z.string(),
  at: isoDateTime,
  actor: actorApiSchema,
  /** Only for approved, rejected, reopened, matched, flag_added, route_checked and route_override; null otherwise. */
  payload: z.record(z.string(), z.unknown()).nullable(),
  prevHash: z.string(),
  hash: z.string(),
});

export const verifySchema = z.object({
  valid: z.boolean(),
  brokenAtSeq: z.number().int().nullable(),
  versionsValid: z.boolean(),
  filesValid: z.boolean(),
  headValid: z.boolean(),
  anchorsValid: z.boolean(),
  entries: z.number().int(),
  headHash: z.string().nullable(),
  failures: z.array(z.string()),
});

export const cmrParamsSchema = z.object({ id: z.string().min(1).max(100) });
export const cmrFileParamsSchema = z.object({ id: z.string().min(1).max(100), fileId: z.string().min(1).max(100) });

export const cmrListQuerySchema = z.object({
  ...cursorQuerySchema,
  status: reviewStatusSchema.optional(),
  flag: z.string().min(1).max(64).optional(),
  origin: originSchema.optional(),
  dsvOrderId: z.string().min(1).max(100).optional(),
});

export type CmrSummaryApi = z.infer<typeof cmrSummarySchema>;
export type CmrFullApi = z.infer<typeof cmrFullSchema>;
export type VersionApi = z.infer<typeof versionSchema>;
export type EventApi = z.infer<typeof eventSchema>;
export type FileApi = z.infer<typeof fileSchema>;
export type VerifyApi = z.infer<typeof verifySchema>;
export type CmrListQuery = z.infer<typeof cmrListQuerySchema>;
