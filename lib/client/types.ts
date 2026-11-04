/** A quality warning the user kept through the two-step quality gate (FR-B-06). Page numbers are added at send time. */
export type QualityFinding = { reason: string; metric?: number };

/** One captured page held in memory on the capture screen until it is queued for upload. */
export type PageItem = {
  id: string;
  file: File;
  /** Object URL for the thumbnail and the zoom viewer. */
  url: string;
  findings: QualityFinding[];
  /** ISO time of the photo check tick for this photo (SPEC 24.6); null until the driver ticked it. */
  qualityConfirmedAt: string | null;
};

export const MAX_PAGES = 4;

// --- Offline capture queue (FR-B-08) ---

export type CaptureStatus = 'QUEUED' | 'SENDING' | 'SENT' | 'REJECTED';

/** Pages are stored as ArrayBuffer + mime, not Blob: old iOS Safari builds fail on Blob in IndexedDB. */
export type StoredPage = { buffer: ArrayBuffer; mime: string; name: string; sha256: string };

/**
 * The driver's confirmation before Send: the photos meet the requirements and the CMR is signed
 * for the chosen moment. Built from the per-photo confirmations (photo check screen) plus the one
 * signature tick (pages and signature screen), SPEC 24.6. A claim, not evidence.
 */
export type AttestationClaim = {
  qualityOk: true;
  signed: true;
  moment: 'delivery_pod' | 'pickup' | 'terminal_arrival';
  /** ISO time of the signature tick. */
  at: string;
};

export type CaptureMeta = {
  captureToken: string;
  moment: 'delivery_pod' | 'pickup' | 'terminal_arrival';
  actorName: string;
  deviceId: string;
  locale: 'en' | 'de' | 'nl' | 'pl';
  qualityOverrides: { page: number; reason: string; metric?: number }[];
  orderHint?: string;
  mockScenario?: string;
  /** Optional in the type only: queue entries written by the previous app version lack it and are never sent. */
  attestation?: AttestationClaim;
};

export type CaptureResult = { publicId: string; statusToken: string; statusUrl: string; viewUrl: string };

export type CaptureItem = {
  captureKey: string;
  status: CaptureStatus;
  attempts: number;
  nextAttemptAt: number;
  createdAt: number;
  meta: CaptureMeta;
  /** Emptied once the server acknowledged the upload (the phone keeps no photo copies). */
  pages: StoredPage[];
  result?: CaptureResult;
  rejectCode?: string;
  /** Kind of the last failed attempt, for the error copy. */
  lastError?: 'network' | 'server';
  /** SENT only: true once the sent screen was shown. */
  seen?: boolean;
};

/** What the UI sees: the item without photo bytes. */
export type QueueEntry = Omit<CaptureItem, 'pages'> & { pageCount: number };
