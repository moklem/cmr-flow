import { KEY_FIELD_PATHS, getAtPath, isFieldShape, keyValues, type KeyValues } from '@/lib/cmr/fields';
import type { CmrFields } from '@/lib/cmr/schema';
import { FLAG_SEVERITY, type Flag, type FlagCode, type Issue, type Severity } from './types';

// Flags and the auto-approval decision (SPEC §9.6, FR-B-20, D-14). Pure and deterministic:
// same input, same output; no clock, no random sampling (D-16), no environment reads.
//
// Auto-approval needs INDEPENDENT signals: an exact printed order reference, clean validators,
// a clean order comparison and box-24 evidence taken from the document. The model's own confidence
// is a necessary condition, never a sufficient one (principle 3). Flags are derived on every call,
// so a re-evaluation can neither drop nor duplicate them.

export type EvaluateInput = {
  data: CmrFields;
  ruleIssues: Issue[];
  compareIssues: Issue[];
  match: { status: 'MATCHED' | 'SUGGESTED' | 'UNMATCHED'; exactRef: boolean; orderId: string | null };
  moment: 'DELIVERY_POD' | 'PICKUP' | 'TERMINAL_ARRIVAL';
  /** What the person at the phone said about box 24 (FR-B-19). Not evidence on its own. */
  podAssertion: 'present' | 'not_signed' | null;
  parseStatus: 'ok' | 'partial';
  documentType: 'cmr' | 'other' | 'unknown';
  /** publicId of the earlier record this one duplicates, if any. */
  duplicateOf: string | null;
  qualityOverrides: { page: number; reason: string }[];
  userConfirmedPaths: string[];
  config: { autoApprove: boolean; autoApproveThreshold: number; confirmThreshold: number };
};

export type EvaluateResult = {
  flags: Flag[];
  decision: 'APPROVED' | 'NEEDS_REVIEW';
  /** Why the record was not approved (empty when approved). For the audit trail and debugging. */
  reasons: string[];
};

const KEY_PROP: Readonly<Record<string, keyof KeyValues>> = {
  'otherIndications.dsvOrderRef': 'dsvOrderRef',
  'consignee.name': 'consigneeName',
  'delivery.place.city': 'deliveryCity',
  'delivery.place.countryIso2': 'deliveryCountry',
  'goods.packagesTotal': 'packagesTotal',
  'goods.weightTotalKg': 'weightTotalKg',
  'consigneeReceipt.present': 'box24Signature',
  'consigneeReceipt.stampPresent': 'box24Stamp',
  'consigneeReceipt.date': 'box24Date',
  'carrierReservations.present': 'carrierReservations',
  'consigneeReceipt.reservationsPresent': 'consigneeReservations',
};

const BOX24_PATHS = new Set([
  'consigneeReceipt.present',
  'consigneeReceipt.stampPresent',
  'consigneeReceipt.date',
  'consigneeReceipt.reservationsPresent',
]);

/** Values the order comparison needs. A missing one means the record was NOT really compared. */
const COMPARED_PROPS: (keyof KeyValues)[] = [
  'dsvOrderRef',
  'consigneeName',
  'deliveryCity',
  'packagesTotal',
  'weightTotalKg',
];

const SEVERITY_ORDER: Record<Severity, number> = { block: 0, warn: 1, info: 2 };

function flag(code: FlagCode, message: string, extra: { field?: string; params?: Flag['params'] } = {}): Flag {
  return { code, severity: FLAG_SEVERITY[code], message, ...extra };
}

/**
 * Key fields that matter for this record. Box 24 only counts at delivery. Of the two evidence
 * fields (signature, stamp) one is enough: the other is exempt when the first is true.
 */
function relevantKeyPaths(moment: EvaluateInput['moment'], kv: KeyValues): string[] {
  return KEY_FIELD_PATHS.filter((p) => {
    if (moment !== 'DELIVERY_POD' && BOX24_PATHS.has(p)) return false;
    if (moment === 'DELIVERY_POD') {
      if (p === 'consigneeReceipt.stampPresent' && kv.box24Signature.value === true) return false;
      if (p === 'consigneeReceipt.present' && kv.box24Signature.value !== true && kv.box24Stamp.value === true) {
        return false;
      }
    }
    return true;
  });
}

/**
 * Box-24 evidence must come from the document (or a clerk who looked at the image). A value the
 * person at the phone typed in is that person's claim, not evidence (T-01-41).
 */
function hasDocumentEvidence(kv: KeyValues): boolean {
  const ok = (f: KeyValues['box24Signature']) => f.value === true && f.source !== 'user';
  return ok(kv.box24Signature) || ok(kv.box24Stamp);
}

export function evaluate(input: EvaluateInput): EvaluateResult {
  const { data, config } = input;
  const kv = keyValues(data);
  const flags: Flag[] = [];
  const isOther = input.documentType === 'other';

  const confirmed = (path: string): boolean => {
    const prop = KEY_PROP[path];
    const src = prop ? kv[prop].source : undefined;
    return src === 'user' || src === 'office' || input.userConfirmedPaths.includes(path);
  };

  // --- document and extraction level -------------------------------------------------------
  if (isOther) flags.push(flag('NOT_A_CMR', 'This image does not look like a CMR consignment note.'));
  if (input.parseStatus === 'partial') {
    flags.push(flag('EXTRACTION_PARTIAL', 'Only part of the document could be read. Check every field.'));
  }
  if (input.duplicateOf) {
    flags.push(
      flag('DUPLICATE_SUSPECTED', `Same photo, or same order and moment, as record ${input.duplicateOf}.`, {
        params: { publicId: input.duplicateOf },
      }),
    );
  }
  if (input.qualityOverrides.length > 0) {
    flags.push(
      flag('QUALITY_OVERRIDE', 'A photo that failed the quality check was kept.', {
        params: { pages: input.qualityOverrides.length },
      }),
    );
  }

  // --- content level (meaningless for a non-CMR photo) -------------------------------------
  if (!isOther) {
    if (input.moment === 'DELIVERY_POD') {
      if (!hasDocumentEvidence(kv)) {
        const userClaim =
          input.podAssertion === 'present' ||
          (kv.box24Signature.value === true && kv.box24Signature.source === 'user') ||
          (kv.box24Stamp.value === true && kv.box24Stamp.source === 'user');
        if (userClaim) {
          flags.push(
            flag(
              'POD_SIGNATURE_DISPUTED',
              'The sender says box 24 is signed, but no signature or stamp was detected.',
              { field: 'consigneeReceipt.present' },
            ),
          );
        } else {
          flags.push(
            flag('POD_INCOMPLETE', 'Receiver signature or stamp not found in box 24.', {
              field: 'consigneeReceipt.present',
            }),
          );
        }
      }
    }

    if (kv.carrierReservations.value === true) {
      flags.push(flag('RESERVATIONS_LOADING', 'The carrier noted reservations at loading.', { field: 'carrierReservations.present' }));
    }
    if (kv.consigneeReservations.value === true) {
      flags.push(
        flag('RESERVATIONS_DELIVERY', 'The receiver noted reservations at delivery.', {
          field: 'consigneeReceipt.reservationsPresent',
        }),
      );
    }

    if (input.match.status === 'UNMATCHED') {
      flags.push(flag('ORDER_UNMATCHED', 'No DSV order matches this CMR.'));
    } else if (input.match.status === 'SUGGESTED') {
      flags.push(flag('ORDER_SUGGESTED', 'A likely order was found but needs confirmation.'));
    }

    for (const issue of input.compareIssues) {
      flags.push(flag('DATA_MISMATCH', issue.message, { field: issue.path, params: { field: issue.path } }));
    }

    // LOW_CONFIDENCE: one flag naming every shaky field. Key fields below the confirm threshold
    // that nobody confirmed, validator findings on fields nobody confirmed, an undecided document type.
    // A field that already carries a DATA_MISMATCH is not flagged a second time.
    const mismatched = new Set(input.compareIssues.map((i) => i.path));
    const shaky: string[] = [];
    for (const path of relevantKeyPaths(input.moment, kv)) {
      const prop = KEY_PROP[path];
      if (!prop || mismatched.has(path)) continue;
      if (kv[prop].confidence < config.confirmThreshold && !confirmed(path)) shaky.push(path);
    }
    for (const issue of input.ruleIssues) {
      if (issue.code === 'WEIGHT_REPARSED') continue;
      const leaf = getAtPath(data, issue.path);
      const human = isFieldShape(leaf) && (leaf.source === 'user' || leaf.source === 'office');
      if (!human && !shaky.includes(issue.path)) shaky.push(issue.path);
    }
    if (input.documentType === 'unknown') shaky.push('meta.documentType');
    if (shaky.length > 0) {
      flags.push(
        flag('LOW_CONFIDENCE', `Some fields could not be read reliably: ${shaky.join(', ')}.`, {
          field: shaky[0],
          params: { fields: shaky.join(', '), count: shaky.length },
        }),
      );
    }
  }

  flags.sort(
    (a, b) =>
      SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity] ||
      a.code.localeCompare(b.code) ||
      (a.field ?? '').localeCompare(b.field ?? ''),
  );

  // --- the auto-approval rule (FR-B-20, D-14) ---------------------------------------------
  const reasons: string[] = [];
  if (!config.autoApprove) reasons.push('auto-approval is switched off');
  if (!(input.match.status === 'MATCHED' && input.match.exactRef && input.match.orderId !== null)) {
    reasons.push('no exact printed order reference matched an order');
  }
  const blocking = flags.filter((f) => f.severity !== 'info');
  if (blocking.length > 0) reasons.push(`open flags: ${[...new Set(blocking.map((f) => f.code))].join(', ')}`);
  if (input.compareIssues.length > 0) reasons.push('the order comparison found differences');
  if (input.ruleIssues.some((i) => i.code !== 'WEIGHT_REPARSED')) reasons.push('a validator rule failed');
  if (input.parseStatus !== 'ok') reasons.push('the extraction was only partial');
  if (input.documentType !== 'cmr') reasons.push(`document type is ${input.documentType}`);

  const missing = COMPARED_PROPS.filter((p) => kv[p].value === null);
  if (missing.length > 0) reasons.push(`not compared, value missing: ${missing.join(', ')}`);

  const weak = relevantKeyPaths(input.moment, kv).filter((path) => {
    const prop = KEY_PROP[path];
    return prop ? kv[prop].confidence < config.autoApproveThreshold && !confirmed(path) : false;
  });
  if (weak.length > 0) reasons.push(`key fields below the auto-approve threshold: ${weak.join(', ')}`);

  // The assertion of the person at the phone is never evidence (T-01-41).
  if (input.moment === 'DELIVERY_POD' && !hasDocumentEvidence(kv)) {
    reasons.push('no box-24 signature or stamp found in the document');
  }

  return { flags, decision: reasons.length === 0 ? 'APPROVED' : 'NEEDS_REVIEW', reasons };
}
