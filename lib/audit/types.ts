// Pure types for the hash chain. No imports from the database layer (see ESLint pure-layer rule).

export type JsonValue =
  | string
  | number
  | boolean
  | null
  | JsonValue[]
  | { [key: string]: JsonValue };

export type ActorKind = 'field_user' | 'office_user' | 'api_client' | 'system';

/** Pseudonymous reference only (D-11). Names, device IDs and IPs live in ActorProfile. */
export type ChainActor = { ref: string; kind: ActorKind };

/** Exactly the object that is canonicalized and hashed. `at` is a millisecond ISO string (D-13). */
export type EventHashInput = {
  v: 1;
  cmrId: string;
  seq: number;
  type: string;
  actor: ChainActor;
  payload: JsonValue;
  at: string;
  prevHash: string;
};

export type StoredEvent = EventHashInput & { hash: string; canonical: string };

export type StoredVersion = {
  versionNo: number;
  data: JsonValue;
  dataHash: string;
  canonical: string;
};

export type StoredFile = {
  id: string;
  page: number | null;
  sha256: string;
  bytes: Uint8Array;
  /** FileKind of the row. Absent means an original page (older callers and fixtures). */
  kind?: string;
};

/** The head the mutable CmrRecord claims: the last event seq (= event count) and its hash. */
export type ChainHead = { seq: number; hash: string };

/**
 * Which check failed (CR-01). chain: event links and hashes; head: the events do not end where
 * CmrRecord says they do (truncated or appended); versions: a version row is not self-consistent
 * or the numbers are not 1..N; versionAnchors: versions do not match the fingerprints in the
 * events; files: a stored blob does not match its sha256; fileAnchors: the stored original pages
 * do not match the pages recorded in the captured event.
 */
export type ChainFailure = 'chain' | 'head' | 'versions' | 'versionAnchors' | 'files' | 'fileAnchors';

export type ChainVerdict = {
  valid: boolean;
  brokenAtSeq: number | null;
  versionsValid: boolean;
  filesValid: boolean;
  entries: number;
  headHash: string | null;
  /** false when the events do not end at the record head (FR-T-03). Always true without a head. */
  headValid: boolean;
  /** false when versions or stored pages disagree with the fingerprints inside the events. */
  anchorsValid: boolean;
  /** Which checks failed, in a stable order. Empty when valid. */
  failures: ChainFailure[];
  problems: string[];
};
