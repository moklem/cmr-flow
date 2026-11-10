import type { z } from 'zod';
import type {
  routeCheckResultSchema,
  routeFlagSchema,
  routeInfoSchema,
  routeInputSchema,
  routeReasonSchema,
  verdictSchema,
} from './schema';

export type Verdict = z.infer<typeof verdictSchema>;
export type RouteInput = z.infer<typeof routeInputSchema>;
export type RouteInfo = z.infer<typeof routeInfoSchema>;
export type RouteReason = z.infer<typeof routeReasonSchema>;
export type RouteFlag = z.infer<typeof routeFlagSchema>;
export type RouteCheckResult = z.infer<typeof routeCheckResultSchema>;

/** Everything the pure engine needs besides the input. All of it is injected (rules are data). */
export type RulesData = {
  parties: { iso2: string; inForceDate: string }[];
  euMembers: string[];
  euTransitOk: boolean;
  checkedOn: { parties: string; euMembers: string; rules: string };
  rulesVersion: string;
  staleAfterDays: number;
  /** First day on which EU authorities must accept eFTI data (YYYY-MM-DD), from data/route-rules-meta.json. */
  eftiFrom: string;
  /** Today as YYYY-MM-DD (injected so the function stays deterministic). */
  today: string;
  /** ISO timestamp copied into the result. */
  evaluatedAt: string;
  knownCountries: Set<string>;
  sources: { title: string; url: string }[];
};
