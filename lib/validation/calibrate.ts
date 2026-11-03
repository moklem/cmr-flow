import { getAtPath, isFieldShape } from '@/lib/cmr/fields';
import type { CmrFields, Field } from '@/lib/cmr/schema';
import { LOW_CONFIDENCE_CAP } from './rules';
import type { Issue } from './types';

// SPEC §18: final confidence = min(model confidence, rule confidence); a field that conflicts with
// the matched order is capped at 0.5. This only ever LOWERS a confidence, so the 0.5 cap applied to
// a salvaged (partial) extraction is preserved (D-04).
//
// NOTE: the model's self-reported confidences are not calibrated against real phone photos yet.
// This function makes them more conservative, it does not make them true. The thresholds in env
// (CONFIRM_THRESHOLD) is a starting value for the fixtures; it drives the LOW_CONFIDENCE flag and
// the amber fields in the back office. Nothing is approved on confidence (SPEC 24.4, evaluate.ts).

export const CONFLICT_CAP = 0.5;

function capField(f: Field<unknown>, cap: number): void {
  // A value a human typed or confirmed keeps its confidence; the issue is still reported.
  if (f.source === 'user' || f.source === 'office') return;
  f.confidence = Math.min(f.confidence, cap);
}

function capPath(data: CmrFields, path: string, cap: number): void {
  // The two totals are not stored leaves: cap the goods lines (and the override) they come from.
  if (path === 'goods.packagesTotal' || path === 'goods.weightTotalKg') {
    const packages = path === 'goods.packagesTotal';
    for (const line of data.goods) {
      capField(packages ? line.packages : line.grossWeightKg, cap);
    }
    const o = data.goods[0]?.override;
    const ov = packages ? o?.packagesTotal : o?.weightTotalKg;
    if (ov) capField(ov, cap);
    return;
  }
  const leaf = getAtPath(data, path);
  if (isFieldShape(leaf)) capField(leaf, cap);
}

export function calibrateConfidence(data: CmrFields, ruleIssues: Issue[], compareIssues: Issue[]): CmrFields {
  const next = structuredClone(data);
  for (const issue of ruleIssues) {
    // A weight re-parsed from its printed text is a correction, not a doubt.
    if (issue.code === 'WEIGHT_REPARSED') continue;
    capPath(next, issue.path, LOW_CONFIDENCE_CAP);
  }
  for (const issue of compareIssues) capPath(next, issue.path, CONFLICT_CAP);
  return next;
}
