// Per-phone identity helpers for the field flow. Browser only; every storage access is guarded
// because Safari private mode and locked-down WebViews throw on localStorage.
const DEVICE_KEY = 'cmrflow.deviceId';
const NAME_KEY = 'cmrflow.actorName';

/** randomUUID needs a secure context; the fallback keeps old browsers and plain-http dev working. */
export function newUuid(): string {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6]! & 0x0f) | 0x40;
  b[8] = (b[8]! & 0x3f) | 0x80;
  const h = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

export function getDeviceId(): string {
  try {
    const existing = localStorage.getItem(DEVICE_KEY);
    if (existing) return existing;
    const created = newUuid();
    localStorage.setItem(DEVICE_KEY, created);
    return created;
  } catch {
    return newUuid();
  }
}

export function getActorName(): string {
  try {
    return localStorage.getItem(NAME_KEY)?.trim() ?? '';
  } catch {
    return '';
  }
}

export function setActorName(name: string): void {
  try {
    localStorage.setItem(NAME_KEY, name.trim());
  } catch {
    // Not persisted; the name is still used for this capture.
  }
  notifyActorName();
}

/** One key per capture. A retry after a lost response reuses it, so the server dedupes. */
export function newCaptureKey(): string {
  return newUuid();
}

// useSyncExternalStore wiring so components can read the stored name without an effect and
// without a hydration mismatch (server snapshot is null = "not read yet").
const NAME_EVENT = 'cmrflow:actor-name';

export function subscribeActorName(listener: () => void): () => void {
  window.addEventListener(NAME_EVENT, listener);
  window.addEventListener('storage', listener);
  return () => {
    window.removeEventListener(NAME_EVENT, listener);
    window.removeEventListener('storage', listener);
  };
}

export function notifyActorName(): void {
  window.dispatchEvent(new Event(NAME_EVENT));
}

/** The locales the capture endpoint accepts; anything else is sent as English. */
export function narrowLocale(l: string): 'en' | 'de' | 'nl' | 'pl' {
  return l === 'de' || l === 'nl' || l === 'pl' ? l : 'en';
}
