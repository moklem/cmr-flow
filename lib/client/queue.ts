// IndexedDB capture queue (FR-B-08, NFR-03). Runs in the page context because Background Sync does
// not exist on iOS Safari. Photos are written BEFORE the first network attempt, so they are never
// lost; uploads are idempotent through the stored captureKey. If IndexedDB is unusable the queue
// falls back to memory and says so (mode 'memory').
import { openDB, type IDBPDatabase } from 'idb';
import { hasAttestation } from './attestation';
import { nextDelayMs, uploadCapture } from './upload';
import type { CaptureItem, CaptureMeta, QueueEntry, StoredPage } from './types';

const DB_NAME = 'cmrflow';
const STORE = 'captures';
const SEEN_SENT_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export type QueueMode = 'idb' | 'memory';
export type QueueView = {
  loaded: boolean;
  mode: QueueMode;
  entries: QueueEntry[];
  /** Upload progress 0..1 of the item currently being sent. */
  progress: Record<string, number>;
};

export type NewCapture = { captureKey: string; meta: CaptureMeta; pages: StoredPage[] };

// --- storage (IndexedDB with a memory fallback) ---

const memory = new Map<string, CaptureItem>();
let dbPromise: Promise<IDBPDatabase | null> | null = null;
let mode: QueueMode = 'idb';

function getDb(): Promise<IDBPDatabase | null> {
  dbPromise ??= (async () => {
    try {
      if (typeof indexedDB === 'undefined') throw new Error('no indexedDB');
      return await openDB(DB_NAME, 1, {
        upgrade(db) {
          db.createObjectStore(STORE, { keyPath: 'captureKey' });
        },
      });
    } catch {
      mode = 'memory';
      return null;
    }
  })();
  return dbPromise;
}

async function putItem(item: CaptureItem): Promise<void> {
  const db = await getDb();
  if (db) {
    try {
      await db.put(STORE, item);
      return;
    } catch {
      // Quota or a private-mode failure at write time: keep the photos in memory instead.
      mode = 'memory';
    }
  }
  memory.set(item.captureKey, item);
}

async function readAll(): Promise<CaptureItem[]> {
  const db = await getDb();
  const stored = db ? ((await db.getAll(STORE)) as CaptureItem[]) : [];
  // Memory items win: they are the freshest copy when a write fell back.
  const byKey = new Map(stored.map((i) => [i.captureKey, i]));
  for (const [k, v] of memory) byKey.set(k, v);
  return [...byKey.values()].sort((a, b) => a.createdAt - b.createdAt);
}

async function deleteItem(captureKey: string): Promise<void> {
  memory.delete(captureKey);
  const db = await getDb();
  if (db) await db.delete(STORE, captureKey).catch(() => undefined);
}

// --- view for the UI (stable snapshot for useSyncExternalStore) ---

const EMPTY_VIEW: QueueView = { loaded: false, mode: 'idb', entries: [], progress: {} };
let view: QueueView = EMPTY_VIEW;
const progress: Record<string, number> = {};
const listeners = new Set<() => void>();

export function subscribeQueue(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getQueueView(): QueueView {
  return view;
}

export function getServerQueueView(): QueueView {
  return EMPTY_VIEW;
}

async function refreshView(): Promise<void> {
  const items = await readAll();
  view = {
    loaded: true,
    mode,
    entries: items.map(({ pages, ...rest }) => ({ ...rest, pageCount: pages.length })),
    progress: { ...progress },
  };
  for (const l of listeners) l();
}

function isPending(i: { status: string }): boolean {
  return i.status === 'QUEUED' || i.status === 'SENDING';
}

export async function pendingCount(): Promise<number> {
  return (await readAll()).filter(isPending).length;
}

// --- public operations ---

/** Writes the capture to the queue. Resolves once the photos are stored; sending is separate. */
export async function enqueueCapture(capture: NewCapture): Promise<void> {
  await putItem({
    captureKey: capture.captureKey,
    status: 'QUEUED',
    attempts: 0,
    nextAttemptAt: 0,
    createdAt: Date.now(),
    meta: capture.meta,
    pages: capture.pages,
  });
  await refreshView();
}

export async function markSeen(captureKey: string): Promise<void> {
  const item = (await readAll()).find((i) => i.captureKey === captureKey);
  if (!item || item.status !== 'SENT' || item.seen) return;
  await putItem({ ...item, seen: true });
  await refreshView();
}

/** Same, found through the status token (the status page knows the token, not the capture key). */
export async function markSeenByStatusToken(statusToken: string): Promise<void> {
  const item = (await readAll()).find((i) => i.status === 'SENT' && i.result?.statusToken === statusToken);
  if (item) await markSeen(item.captureKey);
}

/** Drops a finished or rejected capture from the queue. */
export async function discardCapture(captureKey: string): Promise<void> {
  await deleteItem(captureKey);
  delete progress[captureKey];
  await refreshView();
}

let inFlightKey: string | null = null;
let draining: Promise<void> | null = null;
let wakeTimer: ReturnType<typeof setTimeout> | null = null;

function offlineSkip(force: boolean): boolean {
  // navigator.onLine only ever SKIPS an attempt; a failed request is the real signal.
  return !force && typeof navigator !== 'undefined' && navigator.onLine === false;
}

async function dueItems(force: boolean): Promise<CaptureItem[]> {
  if (offlineSkip(force)) return [];
  const now = Date.now();
  return (await readAll()).filter(
    (i) =>
      (i.status === 'QUEUED' || (i.status === 'SENDING' && i.captureKey !== inFlightKey)) &&
      (force || i.nextAttemptAt <= now),
  );
}

async function drainOnce(force: boolean): Promise<void> {
  const due = await dueItems(force);
  for (const item of due) {
    if (!hasAttestation(item.meta)) {
      // Written by an app version without the driver confirmation: never sent, photos stay until
      // the driver chooses Take photos again or Discard (SPEC 24.5).
      await putItem({ ...item, status: 'REJECTED', rejectCode: 'ATTESTATION_MISSING' });
      await refreshView();
      continue;
    }
    inFlightKey = item.captureKey;
    progress[item.captureKey] = 0;
    await putItem({ ...item, status: 'SENDING' });
    await refreshView();

    const outcome = await uploadCapture(item, (fraction) => {
      progress[item.captureKey] = fraction;
      view = { ...view, progress: { ...progress } };
      for (const l of listeners) l();
    });
    inFlightKey = null;
    delete progress[item.captureKey];

    const attempts = item.attempts + 1;
    if (outcome.kind === 'sent') {
      // The server has it: drop the photo bytes, keep the receipt for the sent screen.
      await putItem({ ...item, status: 'SENT', attempts, pages: [], result: outcome.result, seen: false, lastError: undefined });
    } else if (outcome.kind === 'retry') {
      await putItem({
        ...item,
        status: 'QUEUED',
        attempts,
        nextAttemptAt: Date.now() + nextDelayMs(attempts),
        lastError: outcome.error,
      });
    } else {
      await putItem({ ...item, status: 'REJECTED', attempts, rejectCode: outcome.code });
    }
    await refreshView();
  }
}

/** Sends every due capture, one at a time. Single-flight: concurrent calls share one run. */
export function drain(options: { force?: boolean } = {}): Promise<void> {
  if (draining) return draining;
  draining = (async () => {
    try {
      await drainOnce(options.force ?? false);
      // A capture enqueued while this run was busy is due right away: pick it up now, not on the next wake.
      while ((await dueItems(false)).length > 0) await drainOnce(false);
    } finally {
      draining = null;
      void scheduleWake();
    }
  })();
  return draining;
}

/** Retry now, ignoring the backoff wait (the "Try again now" button). */
export function retryNow(): Promise<void> {
  return drain({ force: true });
}

async function scheduleWake(): Promise<void> {
  if (wakeTimer) clearTimeout(wakeTimer);
  wakeTimer = null;
  const queued = (await readAll()).filter((i) => i.status === 'QUEUED');
  if (queued.length === 0 || !started) return;
  const next = Math.min(...queued.map((i) => i.nextAttemptAt));
  wakeTimer = setTimeout(() => void drain(), Math.max(1_000, next - Date.now()));
}

let started = false;

/**
 * Starts the triggers: app open, `online`, `visibilitychange` to visible, and a backoff timer.
 * Idempotent; returns a stop function. Safe under React strict-mode double effects.
 */
export function startQueueTriggers(): () => void {
  if (started) return () => undefined;
  started = true;

  const onOnline = () => void drain();
  const onVisible = () => {
    if (document.visibilityState === 'visible') void drain();
  };
  window.addEventListener('online', onOnline);
  document.addEventListener('visibilitychange', onVisible);

  void (async () => {
    // Ask the browser not to evict our storage; iOS may still do so for sites that are not installed.
    try {
      await navigator.storage?.persist?.();
    } catch {
      // not available
    }
    await pruneOldSent();
    await refreshView();
    await drain();
  })();

  return () => {
    started = false;
    window.removeEventListener('online', onOnline);
    document.removeEventListener('visibilitychange', onVisible);
    if (wakeTimer) clearTimeout(wakeTimer);
    wakeTimer = null;
  };
}

async function pruneOldSent(): Promise<void> {
  const cutoff = Date.now() - SEEN_SENT_TTL_MS;
  for (const item of await readAll()) {
    if (item.status === 'SENT' && item.seen && item.createdAt < cutoff) await deleteItem(item.captureKey);
  }
}
