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
};

export type ChainVerdict = {
  valid: boolean;
  brokenAtSeq: number | null;
  versionsValid: boolean;
  filesValid: boolean;
  entries: number;
  headHash: string | null;
  problems: string[];
};
