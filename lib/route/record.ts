import { ApiError } from '@/lib/api/errors';
import { canonicalJson, dataHash, toPlainJson } from '@/lib/audit/canonical';
import { SYSTEM_ACTOR, type ActorInput } from '@/lib/cmr/actors';
import type { MutationPlan } from '@/lib/cmr/kernel-types';
import { cmrFieldsSchema } from '@/lib/cmr/schema';
import { mutate } from '@/lib/cmr/service';
import { loadIsoCountries } from '@/lib/data/loaders';
import { prisma } from '@/lib/db';
import { getBoss } from '@/lib/jobs/boss';
import { QUEUES } from '@/lib/jobs/queues';
import { log, summarizeError } from '@/lib/log';
import { checkRoute, defaultCheckDeps, type CheckDeps, type CheckRouteInput } from '@/lib/route/check';
import type { PlaceRef } from '@/lib/route/provider-types';
import { iso2Schema, routeCheckResultSchema } from '@/lib/route/schema';
import type { RouteCheckResult } from '@/lib/route/types';
import type { PrismaClient } from '@/generated/prisma/client';

/**
 * Stores the route check on a record (FR-R-04, D-05, D-19). The result is advisory: it is written
 * through mutate() as a hash-chained `route_checked` or `route_override` event plus the projection
 * columns routeCheck and routeVerdict, and never creates a version, a webhook, a job or a review
 * decision. All network work (geocoding, directions) happens BEFORE mutate(), never inside the
 * transaction; the decision function re-checks under the row lock that the inputs it used are
 * still the current ones, otherwise the computation is repeated (at most three rounds).
 */

type Clerk = { username: string };
export type RouteTrigger = 'extracted' | 'linked' | 'rerun';

export type RouteWriteResult = { changed: boolean; result: RouteCheckResult };
type Opts = { actor?: ActorInput; deps?: CheckDeps; db?: PrismaClient };

const NO_INPUT = (msg: string) => new ApiError(409, 'NO_ROUTE_INPUT', msg);
const ROUNDS = 3;

const officeActor = (user: Clerk): ActorInput => ({ kind: 'office_user', label: user.username });

function placeFromJson(v: unknown): PlaceRef | null {
  if (typeof v !== 'object' || v === null) return null;
  const o = v as Record<string, unknown>;
  const country = typeof o.countryIso2 === 'string' ? o.countryIso2.trim().toUpperCase() : '';
  if (!/^[A-Z]{2}$/.test(country)) return null;
  const s = (k: string) => (typeof o[k] === 'string' && o[k].trim() !== '' ? (o[k] as string) : null);
  return { address: s('address'), postcode: s('postcode'), city: s('city'), countryIso2: country };
}

function placeFromField(p: {
  address: { value: string | null };
  postcode: { value: string | null };
  city: { value: string | null };
  countryIso2: { value: string | null };
}): PlaceRef | null {
  return placeFromJson({
    address: p.address.value,
    postcode: p.postcode.value,
    city: p.city.value,
    countryIso2: p.countryIso2.value,
  });
}

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
const utcDate = (d: Date) => d.toISOString().slice(0, 10);

type Loaded = {
  input: CheckRouteInput;
  stored: RouteCheckResult | null;
  snap: Snapshot;
};

type Snapshot = { orderId: string | null; currentVersion: number; overrideKey: string };

function storedOf(json: unknown): RouteCheckResult | null {
  if (json === null || json === undefined) return null;
  const parsed = routeCheckResultSchema.safeParse(json);
  return parsed.success ? parsed.data : null;
}

const overrideKey = (stored: RouteCheckResult | null) => canonicalJson(stored?.override ?? null);

async function load(cmrId: string, db: PrismaClient): Promise<Loaded> {
  const record = await db.cmrRecord.findUnique({
    where: { id: cmrId },
    include: { order: true },
  });
  if (!record) throw new ApiError(404, 'NOT_FOUND', 'Record not found');
  const stored = storedOf(record.routeCheck);
  const snap: Snapshot = { orderId: record.orderId, currentVersion: record.currentVersion, overrideKey: overrideKey(stored) };

  if (record.order) {
    const from = placeFromJson(record.order.takingOverPlace);
    const to = placeFromJson(record.order.deliveryPlace);
    if (!from || !to) throw NO_INPUT('The linked order has no country for the pickup or delivery place');
    return {
      input: {
        takingOver: from,
        delivery: to,
        transportDate: utcDate(record.order.plannedPickupDate),
        dangerousGoods: record.order.dangerousGoods,
        consigneeAcceptsDigital: record.order.consigneeAcceptsDigital,
        source: 'order',
      },
      stored,
      snap,
    };
  }

  if (record.currentVersion < 1) throw NO_INPUT('The record has no readable data yet and no order');
  const row = await db.cmrVersion.findUnique({
    where: { cmrId_versionNo: { cmrId, versionNo: record.currentVersion } },
    select: { data: true },
  });
  const data = row ? cmrFieldsSchema.safeParse(row.data) : null;
  if (!data?.success) throw NO_INPUT('The stored version cannot be read');
  const f = data.data;
  const from = placeFromField(f.takingOver.place);
  const to = placeFromField(f.delivery.place);
  if (!from || !to) throw NO_INPUT('The CMR has no country for the taking over or delivery place');
  const printed = f.takingOver.date.value?.trim() ?? '';
  return {
    input: {
      takingOver: from,
      delivery: to,
      transportDate: DATE_ONLY.test(printed) ? printed : utcDate(record.capturedAt),
      dangerousGoods: f.goods.some((g) => (g.adr.unNumber.value ?? '').trim() !== ''),
      consigneeAcceptsDigital: true,
      source: 'cmr',
    },
    stored,
    snap,
  };
}

/** Everything the check needs from the record, without the transit override (exported for tests and the tab). */
export async function loadCheckInput(cmrId: string, db: PrismaClient = prisma): Promise<CheckRouteInput> {
  return (await load(cmrId, db)).input;
}

/** Comparison form: the result without the evaluation timestamp, as plain JSON. */
const comparable = (r: RouteCheckResult) => {
  const plain = toPlainJson(r) as Record<string, unknown>;
  delete plain.evaluatedAt;
  return canonicalJson(plain);
};

type Intent =
  | { kind: 'check'; trigger: RouteTrigger }
  | { kind: 'override'; transit: string[]; reason: string; by: string }
  | { kind: 'reset' };

async function execute(cmrId: string, intent: Intent, opts: Opts): Promise<RouteWriteResult> {
  const db = opts.db ?? prisma;
  const actor = opts.actor ?? SYSTEM_ACTOR;

  for (let round = 0; round < ROUNDS; round++) {
    // (1) plain reads
    const { input, stored, snap } = await load(cmrId, db);
    const storedOverride = stored?.override ?? null;
    if (intent.kind === 'reset') {
      if (!stored) throw new ApiError(409, 'NO_ROUTE_CHECK', 'There is no route check to reset yet');
      if (!storedOverride) return { changed: false, result: stored };
    }
    const override =
      intent.kind === 'override'
        ? { transit: intent.transit, reason: intent.reason, by: intent.by, at: new Date().toISOString() }
        : intent.kind === 'reset'
          ? null
          : storedOverride;

    // (2) network, outside any transaction
    const computed = await checkRoute({ ...input, transitOverride: override?.transit ?? null }, opts.deps ?? defaultCheckDeps());
    const result = routeCheckResultSchema.parse({ ...computed, override });
    const previousTransit = stored ? stored.countries.transit.map((t) => t.iso2) : null;

    // (3) one kernel write; the decision re-checks under the row lock
    let stale = false;
    const res = await mutate(
      cmrId,
      actor,
      (ctx): MutationPlan | null => {
        const now = storedOf(ctx.record.routeCheck);
        if (
          ctx.record.orderId !== snap.orderId ||
          ctx.record.currentVersion !== snap.currentVersion ||
          overrideKey(now) !== snap.overrideKey
        ) {
          stale = true;
          return null;
        }
        if (intent.kind === 'check' && intent.trigger !== 'rerun' && now && comparable(now) === comparable(result)) {
          return null;
        }
        const event =
          intent.kind === 'check'
            ? {
                type: 'route_checked',
                payload: {
                  trigger: intent.trigger,
                  verdict: result.verdict,
                  quality: result.route.quality,
                  provider: result.route.provider ?? null,
                  start: result.countries.start,
                  end: result.countries.end,
                  transit: result.countries.transit.map((t) => t.iso2),
                  ferry: result.countries.ferry,
                  rulesVersion: result.dataVersion.rulesVersion,
                  resultSha256: dataHash(result),
                },
              }
            : intent.kind === 'override'
              ? { type: 'route_override', payload: { transit: intent.transit, reason: intent.reason, previous: previousTransit } }
              : {
                  type: 'route_override',
                  payload: { transit: null, reason: null, previous: storedOverride?.transit ?? previousTransit },
                };
        return { events: [event], projection: { routeCheck: result, routeVerdict: result.verdict } };
      },
      { db },
    );
    if (stale) continue;
    return { changed: !res.noop, result };
  }
  throw new ApiError(409, 'ROUTE_CHECK_CONFLICT', 'The record changed while the route was checked, please try again');
}

/** Compute and store the route check. Triggers `extracted` and `linked` write nothing when the result is unchanged. */
export function runRouteCheck(
  cmrId: string,
  opts: Opts & { trigger: RouteTrigger },
): Promise<RouteWriteResult> {
  return execute(cmrId, { kind: 'check', trigger: opts.trigger }, opts);
}

/** Set the transit country list by hand (D-08). Validated before any network call. */
export async function applyTransitOverride(
  cmrId: string,
  user: Clerk,
  input: { transit: string[]; reason: string },
  opts: Omit<Opts, 'actor'> = {},
): Promise<RouteWriteResult> {
  // The reason is optional (may be empty); only an overlong one is refused.
  const reason = input.reason.trim();
  if (reason.length > 200) {
    throw new ApiError(422, 'REASON_TOO_LONG', 'A reason may have at most 200 characters');
  }
  const codes = [...new Set(input.transit.map((c) => c.trim().toUpperCase()))];
  const known = loadIsoCountries();
  const unknown = codes.filter((c) => !iso2Schema.safeParse(c).success || !known.has(c));
  if (unknown.length > 0) {
    throw new ApiError(422, 'UNKNOWN_COUNTRY', 'Unknown country code', { codes: unknown });
  }
  return execute(cmrId, { kind: 'override', transit: codes, reason, by: user.username }, { ...opts, actor: officeActor(user) });
}

/** Clear the override and recompute from the route. Writes nothing when there is no override. */
export function resetTransitOverride(cmrId: string, user: Clerk, opts: Omit<Opts, 'actor'> = {}): Promise<RouteWriteResult> {
  return execute(cmrId, { kind: 'reset' }, { ...opts, actor: officeActor(user) });
}

type SendFn = (queue: string, data: object, options: Record<string, unknown>) => Promise<unknown>;

async function defaultSend(queue: string, data: object, options: Record<string, unknown>): Promise<unknown> {
  const boss = await getBoss();
  return boss.send(queue, data, options);
}

/**
 * Only ENQUEUES the check on the route queue (a fast insert), never awaits ORS and never throws. The
 * key carries the target order, so an A to B to A relink inside 5 s keeps one job per order; the
 * worker reads the CURRENT record when it runs, so the last job computes for the final order.
 * If the enqueue itself fails, the check runs detached in this process and failures are only logged.
 */
export async function scheduleRouteCheck(
  cmrId: string,
  trigger: 'extracted' | 'linked',
  orderId: string | null = null,
  deps: { send?: SendFn; check?: CheckDeps; db?: PrismaClient } = {},
): Promise<void> {
  try {
    await (deps.send ?? defaultSend)(
      QUEUES.route,
      { cmrId, trigger },
      { singletonKey: `${cmrId}:${trigger}:${orderId ?? 'none'}`, singletonSeconds: 5, retryLimit: 1 },
    );
  } catch (err) {
    log.warn({ cmrId, trigger, err: summarizeError(err) }, 'route enqueue failed, running the check in process');
    void runRouteCheck(cmrId, { trigger, deps: deps.check, db: deps.db }).catch((e: unknown) =>
      log.warn({ cmrId, trigger, err: summarizeError(e) }, 'detached route check failed'),
    );
  }
}
