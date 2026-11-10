/** Retry schedule (D-14): 1 initial attempt plus 6 retries, delays in seconds after each failed attempt. */
export const RETRY_SCHEDULE_S = [60, 120, 240, 480, 960, 1920] as const;
export const MAX_ATTEMPTS = RETRY_SCHEDULE_S.length + 1;

/** Delay before the next attempt after `attemptJustFailed` (1-based), or null when no attempt is left. */
export const nextDelayS = (attemptJustFailed: number): number | null =>
  Number.isInteger(attemptJustFailed) && attemptJustFailed >= 1 ? (RETRY_SCHEDULE_S[attemptJustFailed - 1] ?? null) : null;
