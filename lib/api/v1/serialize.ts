/**
 * Allow-list serializers for /api/v1 (T-02-35). Pure: every output key is written out by name, a row
 * is never spread, so a column added to the schema later (names, contacts, tokens, raw extraction)
 * cannot reach DSV systems by accident. Dates leave as ISO strings.
 */
import type { ChainVerdict } from '@/lib/audit/types';
import { cmrFieldsSchema } from '@/lib/cmr/schema';
import { routeCheckResultSchema } from '@/lib/route/schema';
import type {
  CmrFullApi,
  CmrSummaryApi,
  EventApi,
  FileApi,
  VerifyApi,
  VersionApi,
} from '@/lib/api/v1/spec/cmrs';
import type { OrderApi } from '@/lib/api/v1/spec/orders';
import { goodsLineApiSchema, partyApiSchema } from '@/lib/api/v1/spec/orders';

type Actor = EventApi['actor'];
const ACTOR_KINDS: readonly Actor['kind'][] = ['field_user', 'office_user', 'api_client', 'system'];

function serializeActor(raw: unknown): Actor {
  const o = (typeof raw === 'object' && raw !== null ? raw : {}) as { ref?: unknown; kind?: unknown };
  return {
    ref: typeof o.ref === 'string' ? o.ref : '',
    kind: ACTOR_KINDS.includes(o.kind as Actor['kind']) ? (o.kind as Actor['kind']) : 'system',
  };
}

// ---------- orders ----------

export type OrderRow = {
  dsvOrderId: string;
  customerRef: string | null;
  sender: unknown;
  consignee: unknown;
  carrier: unknown;
  takingOverPlace: unknown;
  deliveryPlace: unknown;
  plannedPickupDate: Date;
  goods: unknown;
  tractorPlate: string | null;
  trailerPlate: string | null;
  dangerousGoods: boolean;
  consigneeAcceptsDigital: boolean;
  agreements: string | null;
  payments: unknown;
  cod: unknown;
  podStatus: 'NONE' | 'CAPTURED' | 'APPROVED';
};

const EMPTY_PARTY = { name: '' };

function party(raw: unknown): OrderApi['sender'] {
  const r = partyApiSchema.safeParse(raw);
  return r.success ? r.data : EMPTY_PARTY;
}

function goods(raw: unknown): OrderApi['goods'] {
  if (!Array.isArray(raw)) return [];
  const out: OrderApi['goods'] = [];
  for (const line of raw) {
    const r = goodsLineApiSchema.safeParse(line);
    if (r.success) out.push(r.data);
  }
  return out;
}

export function serializeOrder(row: OrderRow, cmrIds: string[]): OrderApi {
  const payments =
    typeof row.payments === 'object' && row.payments !== null
      ? (row.payments as { payer?: unknown; text?: unknown })
      : null;
  const cod =
    typeof row.cod === 'object' && row.cod !== null ? (row.cod as { amount?: unknown; currency?: unknown }) : null;
  const payer = payments?.payer;
  return {
    dsvOrderId: row.dsvOrderId,
    customerRef: row.customerRef,
    sender: party(row.sender),
    consignee: party(row.consignee),
    carrier: party(row.carrier),
    takingOverPlace: party(row.takingOverPlace),
    deliveryPlace: party(row.deliveryPlace),
    plannedPickupDate: row.plannedPickupDate.toISOString(),
    goods: goods(row.goods),
    tractorPlate: row.tractorPlate,
    trailerPlate: row.trailerPlate,
    dangerousGoods: row.dangerousGoods,
    consigneeAcceptsDigital: row.consigneeAcceptsDigital,
    agreements: row.agreements,
    payments:
      payer === 'sender' || payer === 'consignee' || payer === 'other'
        ? { payer, ...(typeof payments?.text === 'string' ? { text: payments.text } : {}) }
        : null,
    cod:
      cod && typeof cod.amount === 'number' && typeof cod.currency === 'string'
        ? { amount: cod.amount, currency: cod.currency }
        : null,
    podStatus: row.podStatus,
    cmrIds,
  };
}

// ---------- CMR records ----------

export type CmrSummaryRow = {
  id: string;
  publicId: string;
  origin: CmrSummaryApi['origin'];
  stage: CmrSummaryApi['stage'];
  reviewStatus: CmrSummaryApi['status'];
  captureMoment: CmrSummaryApi['captureMoment'];
  matchStatus: CmrSummaryApi['matchStatus'];
  matchScore: number | null;
  flagCodes: string[];
  routeVerdict: string | null;
  currentVersion: number;
  capturedAt: Date;
  decidedAt: Date | null;
  updatedAt: Date;
  order: { dsvOrderId: string } | null;
};

const VERDICTS = ['DIGITAL_OK', 'PRINT_RECOMMENDED', 'PRINT_REQUIRED'] as const;

export function serializeCmrSummary(row: CmrSummaryRow): CmrSummaryApi {
  const verdict = VERDICTS.find((v) => v === row.routeVerdict) ?? null;
  return {
    id: row.id,
    publicId: row.publicId,
    origin: row.origin,
    stage: row.stage,
    status: row.reviewStatus,
    captureMoment: row.captureMoment,
    dsvOrderId: row.order?.dsvOrderId ?? null,
    matchStatus: row.matchStatus,
    matchScore: row.matchScore,
    flagCodes: row.flagCodes.slice(),
    routeVerdict: verdict,
    currentVersion: row.currentVersion,
    capturedAt: row.capturedAt.toISOString(),
    decidedAt: row.decidedAt ? row.decidedAt.toISOString() : null,
    updatedAt: row.updatedAt.toISOString(),
  };
}

export type FileRow = { id: string; kind: FileApi['kind']; page: number | null; mime: string; sha256: string; bytes: number };

export function serializeFile(row: FileRow): FileApi {
  return { id: row.id, kind: row.kind, page: row.page, mime: row.mime, sha256: row.sha256, bytes: row.bytes };
}

function serializeFlags(raw: unknown): CmrFullApi['flags'] {
  if (!Array.isArray(raw)) return [];
  const out: CmrFullApi['flags'] = [];
  for (const f of raw) {
    if (typeof f !== 'object' || f === null) continue;
    const o = f as { code?: unknown; severity?: unknown; message?: unknown; field?: unknown; params?: unknown };
    if (typeof o.code !== 'string') continue;
    const severity = o.severity === 'info' || o.severity === 'warn' || o.severity === 'block' ? o.severity : 'warn';
    const params: Record<string, string | number> = {};
    if (typeof o.params === 'object' && o.params !== null) {
      for (const [k, v] of Object.entries(o.params)) {
        if (typeof v === 'string' || typeof v === 'number') params[k] = v;
      }
    }
    out.push({
      code: o.code,
      severity,
      message: typeof o.message === 'string' ? o.message : '',
      ...(typeof o.field === 'string' ? { field: o.field } : {}),
      ...(Object.keys(params).length > 0 ? { params } : {}),
    });
  }
  return out;
}

/**
 * The stored route check, parsed through the schema (which drops unknown keys) with the override
 * reduced to {transit, at}: the clerk username and the free-text reason never leave (W4, T-02-35).
 */
export function serializeRouteCheck(raw: unknown): CmrFullApi['routeCheck'] {
  const parsed = routeCheckResultSchema.safeParse(raw);
  if (!parsed.success) return null;
  const { override, ...rest } = parsed.data;
  return { ...rest, override: override ? { transit: override.transit, at: override.at } : null };
}

export type CurrentVersionRow = { dataHash: string; data: unknown } | null;

export type CmrFullRow = CmrSummaryRow & {
  flags: unknown;
  routeCheck: unknown;
  headSeq: number;
  headHash: string;
  files: FileRow[];
};

function serializeFields(raw: unknown): CmrFullApi['fields'] {
  const parsed = cmrFieldsSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

export function serializeCmrFull(row: CmrFullRow, current: CurrentVersionRow): CmrFullApi {
  return {
    ...serializeCmrSummary(row),
    fields: current ? serializeFields(current.data) : null,
    flags: serializeFlags(row.flags),
    routeCheck: serializeRouteCheck(row.routeCheck),
    match: { status: row.matchStatus, score: row.matchScore },
    dataHash: current ? current.dataHash : null,
    headSeq: row.headSeq,
    headHash: row.headHash,
    files: row.files.map(serializeFile),
  };
}

// ---------- versions, events, verification ----------

export type VersionRow = {
  versionNo: number;
  reason: string;
  actorRef: string;
  actorKind: string;
  at: Date;
  dataHash: string;
  data: unknown;
};

export function serializeVersion(row: VersionRow): VersionApi {
  return {
    versionNo: row.versionNo,
    reason: row.reason,
    actor: serializeActor({ ref: row.actorRef, kind: row.actorKind }),
    at: row.at.toISOString(),
    dataHash: row.dataHash,
    data: serializeFields(row.data),
  };
}

export type EventRow = {
  seq: number;
  type: string;
  at: Date;
  actor: unknown;
  payload: unknown;
  prevHash: string;
  hash: string;
};

/** Event types whose payload may leave. Every other type, in particular `captured`, gets null. */
const PAYLOAD_TYPES = new Set([
  'approved',
  'rejected',
  'reopened',
  'matched',
  'flag_added',
  'route_checked',
  'route_override',
]);

// Keys that can carry a person's name, a contact, the attestation or secrets. Removed at any depth.
const FORBIDDEN_KEYS = new Set([
  'actorName',
  'name',
  'driverName',
  'attestation',
  'meta',
  'extraction',
  'contact',
  'statusToken',
  'captureLinkToken',
  'arrivalToken',
  'token',
]);

function scrub(value: unknown, depth = 0): unknown {
  if (depth > 6) return null;
  if (Array.isArray(value)) return value.map((v) => scrub(v, depth + 1));
  if (typeof value === 'object' && value !== null) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      if (FORBIDDEN_KEYS.has(k)) continue;
      out[k] = scrub(v, depth + 1);
    }
    return out;
  }
  return value;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function serializePayload(type: string, payload: unknown): Record<string, unknown> | null {
  if (!PAYLOAD_TYPES.has(type) || !isRecord(payload)) return null;
  if (type === 'route_override') {
    // Only the transit countries: the clerk's reason and the previous value are internal (W4).
    const transit = payload.transit;
    return { transit: Array.isArray(transit) ? transit.filter((c): c is string => typeof c === 'string') : [] };
  }
  if (type === 'route_checked') {
    // The result of a check may embed an override with its author and reason.
    const { override: _override, input: _input, ...rest } = payload;
    void _override;
    void _input;
    return scrub(rest) as Record<string, unknown>;
  }
  return scrub(payload) as Record<string, unknown>;
}

export function serializeEvent(row: EventRow): EventApi {
  return {
    seq: row.seq,
    type: row.type,
    at: row.at.toISOString(),
    actor: serializeActor(row.actor),
    payload: serializePayload(row.type, row.payload),
    prevHash: row.prevHash,
    hash: row.hash,
  };
}

/** The verdict without `problems` (free-text diagnostics stay internal). */
export function serializeVerify(v: ChainVerdict): VerifyApi {
  return {
    valid: v.valid,
    brokenAtSeq: v.brokenAtSeq,
    versionsValid: v.versionsValid,
    filesValid: v.filesValid,
    headValid: v.headValid,
    anchorsValid: v.anchorsValid,
    entries: v.entries,
    headHash: v.headHash,
    failures: [...v.failures],
  };
}
