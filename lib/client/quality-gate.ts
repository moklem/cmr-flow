// FR-B-06: the strict on-device quality gate as a pure state machine (no DOM, unit-tested).
// A photo that fails the check is only kept after two deliberate steps (Send anyway, then
// Keep this photo). Retake is the primary action and Escape means Retake. The thresholds
// themselves live in quality-thresholds.ts and are still uncalibrated (SPEC 24.4).
import type { QualityReason } from '@/lib/client/quality';

export type GateState =
  | { step: 'closed' }
  | { step: 'failed'; reasons: QualityReason[] }
  | { step: 'confirmKeep'; reasons: QualityReason[] }
  | { step: 'kept'; reasons: QualityReason[] };

export type GateAction =
  | { type: 'failed'; reasons: QualityReason[] }
  | { type: 'retake' }
  | { type: 'sendAnyway' }
  | { type: 'keep' }
  | { type: 'cancel' };

export const GATE_CLOSED: GateState = { step: 'closed' };

export function gateReducer(state: GateState, action: GateAction): GateState {
  switch (action.type) {
    case 'failed':
      return { step: 'failed', reasons: action.reasons };
    case 'retake':
    case 'cancel':
      return state.step === 'closed' ? state : GATE_CLOSED;
    case 'sendAnyway':
      return state.step === 'failed' ? { step: 'confirmKeep', reasons: state.reasons } : state;
    case 'keep':
      return state.step === 'confirmKeep' ? { step: 'kept', reasons: state.reasons } : state;
  }
}
