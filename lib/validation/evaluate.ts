import {
  BOX24_KEY_PATHS as BOX24_PATHS,
  KEY_FIELD_PATHS,
  KEY_PROP_BY_PATH as KEY_PROP,
  getAtPath,
  isFieldShape,
  keyValues,
  type KeyValues,
} from '@/lib/cmr/fields';
import type { CmrFields } from '@/lib/cmr/schema';
import { FLAG_SEVERITY, type Flag, type FlagCode, type Issue, type Severity } from './types';

// Flags only (SPEC §9.6, FR-B-20, SPEC 24.4). Pure and deterministic: same input, same output;
// no clock, no random sampling (D-16), no environment reads.
//
// The system validates, flags and suggests; approval is ALWAYS a clerk action since 2026-11-03
// (there is no auto-approval and no decision in the result). The model's own confidence only
// drives the LOW_CONFIDENCE flag, never an approval (principle 3). The box-24 check uses the
// document alone: nothing the person at the phone says counts as evidence. Flags are derived on
// every call, so a re-evaluation can neither drop nor duplicate them.

export type EvaluateInput = {
  data: CmrFields;
  ruleIssues: Issue[];
  compareIssues: Issue[];
  match: { status: 'MATCHED' | 'SUGGESTED' | 'UNMATCHED'; exactRef: boolean; orderId: string | null };
  moment: 'DELIVERY_POD' | 'PICKUP' | 'TERMINAL_ARRIVAL';
  parseStatus: 'ok' | 'partial';
  documentType: 'cmr' | 'other' | 'unknown';
  /** publicId of the earlier record this one duplicates, if any. */
  duplicateOf: string | null;
  qualityOverrides: { page: number; reason: string }[];
  userConfirmedPaths: string[];
  /** confirmThreshold drives LOW_CONFIDENCE (and the amber fields in the back office). */
  config: { confirmThreshold: number };
};

export type EvaluateResult = {
  flags: Flag[];
};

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
 * Box-24 evidence must come from the document (or a clerk who looked at the image). A value with
 * source 'user' (older versions that the phone edited) is a claim, not evidence (T-01-41).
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
      // Document evidence only; no input from the phone is needed or accepted (FR-B-19).
      if (!hasDocumentEvidence(kv)) {
        flags.push(
          flag('POD_INCOMPLETE', 'Receiver signature or stamp not found in box 24.', {
            field: 'consigneeReceipt.present',
          }),
        );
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

  return { flags };
}
