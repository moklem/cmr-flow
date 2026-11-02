'use client';

import { useEffect, useSyncExternalStore } from 'react';
import {
  getQueueView,
  getServerQueueView,
  startQueueTriggers,
  subscribeQueue,
  type QueueView,
} from '@/lib/client/queue';

/** Starts the queue triggers once per mounted capture screen and returns the live queue view. */
export function useQueue(): QueueView {
  useEffect(() => startQueueTriggers(), []);
  return useSyncExternalStore(subscribeQueue, getQueueView, getServerQueueView);
}

function subscribeOnline(listener: () => void): () => void {
  window.addEventListener('online', listener);
  window.addEventListener('offline', listener);
  return () => {
    window.removeEventListener('online', listener);
    window.removeEventListener('offline', listener);
  };
}

/** navigator.onLine; only used for wording. Failed requests, not this flag, drive retries. */
export function useOnline(): boolean {
  return useSyncExternalStore(
    subscribeOnline,
    () => navigator.onLine,
    () => true,
  );
}
