// The driver's contact (mobile number or email) on this phone, plus its sync to the server
// (SPEC 24.8). Browser only; every storage access is guarded because Safari private mode and
// locked-down WebViews throw on localStorage. Same shape as lib/client/device.ts.
import { useSyncExternalStore } from 'react';
import type { ContactChannel } from '@/lib/contact/normalize';
import { getDeviceId } from '@/lib/client/device';

const CONTACT_KEY = 'cmrflow.contact';
/** The newest receipt's status token, kept even before a contact exists: the server binds a contact to a capture. */
const TOKEN_KEY = 'cmrflow.contactToken';
const CONTACT_EVENT = 'cmrflow:contact';

export type StoredContact = {
  channel: ContactChannel;
  value: string;
  savedAt: string;
  synced: boolean;
  lastStatusToken: string | null;
};

export type SyncResult = 'synced' | 'retry' | 'invalid' | 'skipped';

function parse(raw: string | null): StoredContact | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as Partial<StoredContact> | null;
    if (!v || typeof v !== 'object') return null;
    if (v.channel !== 'PHONE' && v.channel !== 'EMAIL') return null;
    if (typeof v.value !== 'string' || v.value === '') return null;
    return {
      channel: v.channel,
      value: v.value,
      savedAt: typeof v.savedAt === 'string' ? v.savedAt : '',
      synced: v.synced === true,
      lastStatusToken:
        typeof v.lastStatusToken === 'string' && v.lastStatusToken !== ''
          ? v.lastStatusToken
          : null,
    };
  } catch {
    return null;
  }
}

// useSyncExternalStore needs a referentially stable snapshot while nothing changed.
let cache: { raw: string | null; value: StoredContact | null } | undefined;

export function getStoredContact(): StoredContact | null {
  let raw: string | null;
  try {
    raw = localStorage.getItem(CONTACT_KEY);
  } catch {
    return null;
  }
  if (cache && cache.raw === raw) return cache.value;
  cache = { raw, value: parse(raw) };
  return cache.value;
}

function readToken(): string | null {
  try {
    return localStorage.getItem(TOKEN_KEY) || null;
  } catch {
    return null;
  }
}

function write(contact: StoredContact): void {
  try {
    localStorage.setItem(CONTACT_KEY, JSON.stringify(contact));
  } catch {
    // Not persisted; the driver is simply asked again on the next receipt.
  }
  notifyContact();
}

/** Stores a confirmed contact (value already normalised). It is unsynced until the server accepted it. */
export function saveContact(input: { channel: ContactChannel; value: string }): void {
  write({
    channel: input.channel,
    value: input.value,
    savedAt: new Date().toISOString(),
    synced: false,
    lastStatusToken: readToken(),
  });
}

/** Remembers the receipt the contact is sent with; keeps a stored contact and updates its token. */
export function setLastStatusToken(token: string): void {
  try {
    localStorage.setItem(TOKEN_KEY, token);
  } catch {
    // Without storage the token only lives in this page's contact object below.
  }
  const current = getStoredContact();
  if (current && current.lastStatusToken !== token) write({ ...current, lastStatusToken: token });
}

/** Marks the contact synced only if it is still the value that was sent (a change in flight stays unsynced). */
export function markSynced(value: string): void {
  const current = getStoredContact();
  if (!current || current.value !== value || current.synced) return;
  write({ ...current, synced: true });
}

export async function syncContact(opts: { fetchImpl?: typeof fetch } = {}): Promise<SyncResult> {
  const fetchImpl = opts.fetchImpl ?? fetch;
  const contact = getStoredContact();
  if (!contact || !contact.lastStatusToken) return 'skipped';
  try {
    const res = await fetchImpl('/api/internal/driver-contact', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        statusToken: contact.lastStatusToken,
        deviceId: getDeviceId(),
        channel: contact.channel,
        value: contact.value,
      }),
      signal: AbortSignal.timeout(15_000),
    });
    if (res.ok) {
      markSynced(contact.value);
      return 'synced';
    }
    if (res.status === 400) return 'invalid';
    return 'retry';
  } catch {
    return 'retry';
  }
}

export function subscribeContact(listener: () => void): () => void {
  window.addEventListener(CONTACT_EVENT, listener);
  window.addEventListener('storage', listener);
  return () => {
    window.removeEventListener(CONTACT_EVENT, listener);
    window.removeEventListener('storage', listener);
  };
}

export function notifyContact(): void {
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(CONTACT_EVENT));
}

/** The stored contact; null on the server, before hydration and when none is saved. */
export function useStoredContact(): StoredContact | null {
  return useSyncExternalStore(subscribeContact, getStoredContact, () => null);
}

const noop = () => () => undefined;

/** False on the server and during hydration, true afterwards (to tell "not read yet" from "no contact"). */
export function useHydrated(): boolean {
  return useSyncExternalStore(
    noop,
    () => true,
    () => false,
  );
}
