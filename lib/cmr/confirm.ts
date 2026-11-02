import { z } from 'zod';
import { ApiError } from '@/lib/api/errors';
import type { ActorInput } from '@/lib/cmr/actors';
import { confirmPaths } from '@/lib/cmr/confirm-fields';
import { decideInTx } from '@/lib/cmr/decide';
import { applyEdits } from '@/lib/cmr/edits';
import { KEY_FIELD_PATHS } from '@/lib/cmr/fields';
import type { MutateCtx, MutationPlan } from '@/lib/cmr/kernel-types';
import { cmrFieldsSchema, type CmrFields } from '@/lib/cmr/schema';
import { mutate } from '@/lib/cmr/service';
import { prisma } from '@/lib/db';
import type { PrismaClient } from '@/generated/prisma/client';

/**
 * Confirmation on the phone (FR-B-17, FR-B-19). Version n+1 with reason `user_confirmed`: the
 * edited key fields carry source `user` and confidence 1.0, everything else keeps its stored value,
 * confidence and source. What the person said about box 24 is stored as data (`assertions`), is
 * hashed with the version and is re-evaluated by the same decision step as every other change.
 *
 * It is an acknowledgement, not proof (T-01-58): "It is there" yields POD_SIGNATURE_DISPUTED, a
 * ticked box 24 acknowledgement alone changes no flag, and a box-24 value typed here has source
 * `user`, which the evaluation never accepts as evidence. Confirming is possible once per record
 * (eventKey `confirmed:<cmrId>`).
 */

export const CONFIRM_EDIT_MAX = KEY_FIELD_PATHS.length;

export const confirmBodySchema = z.object({
  edits: z
    .array(
      z.object({
        path: z.string().min(1).max(120),
        value: z.union([z.string().max(500), z.number().finite(), z.boolean(), z.null()]),
      }),
    )
    .max(CONFIRM_EDIT_MAX),
  podAssertion: z.enum(['present', 'not_signed']).nullable(),
  box24Acknowledged: z.boolean(),
  actor: z.object({
    name: z.string().trim().min(1).max(80),
    deviceId: z.string().min(1).max(80),
    locale: z.enum(['en', 'de', 'nl', 'pl']),
  }),
});

export type ConfirmInput = z.infer<typeof confirmBodySchema>;

function parseStatusOf(ctx: MutateCtx): 'ok' | 'partial' {
  const status = (ctx.record.extraction as { parse?: { status?: unknown } } | null)?.parse?.status;
  return status === 'partial' ? 'partial' : 'ok';
}

function currentData(ctx: MutateCtx): CmrFields {
  const parsed = ctx.current ? cmrFieldsSchema.safeParse(ctx.current.data) : null;
  if (!parsed?.success) throw new ApiError(422, 'UNREADABLE_VERSION', 'The stored version cannot be read');
  return parsed.data;
}

export async function confirmCapture(
  statusToken: string,
  input: ConfirmInput,
  db: PrismaClient = prisma,
): Promise<{ cmrId: string; versionNo: number }> {
  const known = await db.cmrRecord.findUnique({ where: { statusToken }, select: { id: true } });
  if (!known) throw new ApiError(404, 'NOT_FOUND', 'Record not found');
  const cmrId = known.id;

  const actor: ActorInput = {
    kind: 'field_user',
    label: input.actor.name,
    deviceId: input.actor.deviceId,
    locale: input.actor.locale,
  };

  const result = await mutate(
    cmrId,
    actor,
    async (ctx): Promise<MutationPlan | null> => {
      const { record } = ctx;
      if (record.pipelineState !== 'DONE' || !ctx.current) {
        throw new ApiError(409, 'NOT_READY', 'The document is still being read');
      }
      if (record.reviewStatus === 'REJECTED') {
        throw new ApiError(409, 'NOT_CONFIRMABLE', 'This record was rejected by the office');
      }

      const delivery = record.captureMoment === 'DELIVERY_POD';
      for (const e of input.edits) {
        if (!KEY_FIELD_PATHS.includes(e.path)) {
          throw new ApiError(422, 'INVALID_EDIT', `Field cannot be edited on the phone: ${e.path}`);
        }
      }
      if (delivery && !input.box24Acknowledged && input.podAssertion === null) {
        throw new ApiError(422, 'BOX24_ACK_REQUIRED', 'Confirm what box 24 shows before sending');
      }
      if (input.podAssertion === 'not_signed' && input.box24Acknowledged) {
        throw new ApiError(422, 'INVALID_ASSERTION', 'Box 24 cannot be both signed and not signed');
      }

      let next: CmrFields;
      try {
        next = applyEdits(currentData(ctx), input.edits, 'user');
      } catch (err) {
        if (err instanceof ApiError) throw err;
        throw new ApiError(422, 'INVALID_EDIT', err instanceof Error ? err.message : 'Invalid edit');
      }
      // Outside a delivery, box 24 does not exist: nothing is asserted.
      const podAssertion = delivery ? input.podAssertion : null;
      const box24Acknowledged = delivery ? input.box24Acknowledged : false;
      next.assertions = { podAssertion, box24Acknowledged };

      const editedPaths = input.edits.map((e) => e.path);
      const reviewedPaths = confirmPaths(record.captureMoment);
      const decided = await decideInTx(ctx, {
        data: next,
        parseStatus: parseStatusOf(ctx),
        reason: 'user_confirmed',
        podAssertion,
        userConfirmedPaths: [...new Set([...editedPaths, ...reviewedPaths])],
      });

      return {
        version: { data: decided.data, reason: 'user_confirmed' },
        events: [
          {
            type: 'confirmed',
            payload: { paths: editedPaths, reviewed: reviewedPaths, podAssertion, box24Acknowledged },
          },
          ...decided.events,
        ],
        projection: decided.projection,
        webhooks: decided.webhooks,
      };
    },
    { eventKey: 'confirmed:' + cmrId, db },
  );

  if (result.replayed) throw new ApiError(409, 'ALREADY_CONFIRMED', 'This capture was already confirmed');
  return { cmrId, versionNo: result.versionNo };
}
