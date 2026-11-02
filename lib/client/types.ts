/** A quality warning the user accepted with "Use anyway" (FR-B-06). Page numbers are added at send time. */
export type QualityFinding = { reason: string; metric?: number };

/** One captured page held in memory on the capture screen until it is queued for upload. */
export type PageItem = {
  id: string;
  file: File;
  /** Object URL for the thumbnail and the zoom viewer. */
  url: string;
  findings: QualityFinding[];
};

export const MAX_PAGES = 4;

// --- Offline capture queue (FR-B-08) ---

export type CaptureStatus = 'QUEUED' | 'SENDING' | 'SENT' | 'REJECTED';

/** Pages are stored as ArrayBuffer + mime, not Blob: old iOS Safari builds fail on Blob in IndexedDB. */
export type StoredPage = { buffer: ArrayBuffer; mime: string; name: string; sha256: string };

export type CaptureMeta = {
  captureToken: string;
  moment: 'delivery_pod' | 'pickup' | 'terminal_arrival';
  actorName: string;
  deviceId: string;
  locale: 'en' | 'de' | 'nl' | 'pl';
  qualityOverrides: { page: number; reason: string; metric?: number }[];
  orderHint?: string;
  mockScenario?: string;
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
