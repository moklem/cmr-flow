// Edits and ticks on the confirm screen survive a reload (UI-SPEC accessibility), keyed by the
// statusToken. localStorage may throw (private mode); then the draft simply lives in memory only.
export type ConfirmDraft = {
  edits: Record<string, string | number | boolean | null>;
  box24Acknowledged: boolean;
  podAssertion: 'present' | 'not_signed' | null;
  /** The POD hint choice was made, so the confirm view may show. */
  podHintDone: boolean;
};

export const EMPTY_DRAFT: ConfirmDraft = { edits: {}, box24Acknowledged: false, podAssertion: null, podHintDone: false };

const key = (statusToken: string) => `cmrflow.confirm.${statusToken}`;

export function loadDraft(statusToken: string): ConfirmDraft {
  try {
    const raw = localStorage.getItem(key(statusToken));
    if (!raw) return EMPTY_DRAFT;
    const p = JSON.parse(raw) as Partial<ConfirmDraft>;
    return {
      edits: typeof p.edits === 'object' && p.edits !== null ? p.edits : {},
      box24Acknowledged: p.box24Acknowledged === true,
      podAssertion: p.podAssertion === 'present' || p.podAssertion === 'not_signed' ? p.podAssertion : null,
      podHintDone: p.podHintDone === true,
    };
  } catch {
    return EMPTY_DRAFT;
  }
}

export function saveDraft(statusToken: string, draft: ConfirmDraft): void {
  try {
    localStorage.setItem(key(statusToken), JSON.stringify(draft));
  } catch {
    // not persisted
  }
}

export function clearDraft(statusToken: string): void {
  try {
    localStorage.removeItem(key(statusToken));
  } catch {
    // nothing to clear
  }
}
