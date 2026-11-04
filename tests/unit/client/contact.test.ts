import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  getStoredContact,
  markSynced,
  saveContact,
  setLastStatusToken,
  syncContact,
} from '@/lib/client/contact';

class MemoryStorage {
  data = new Map<string, string>();
  getItem(k: string) {
    return this.data.get(k) ?? null;
  }
  setItem(k: string, v: string) {
    this.data.set(k, v);
  }
  removeItem(k: string) {
    this.data.delete(k);
  }
}

let storage: MemoryStorage;
let events: number;

beforeEach(() => {
  storage = new MemoryStorage();
  events = 0;
  vi.stubGlobal('localStorage', storage);
  vi.stubGlobal('window', {
    dispatchEvent: () => {
      events += 1;
      return true;
    },
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

const PHONE = { channel: 'PHONE' as const, value: '+491701234567' };

describe('getStoredContact', () => {
  it('is null when nothing is stored', () => {
    expect(getStoredContact()).toBeNull();
  });

  it('is null for garbage', () => {
    for (const raw of [
      'not json',
      '[]',
      '{"channel":"FAX","value":"x"}',
      '{"channel":"PHONE","value":""}',
      'null',
    ]) {
      storage.setItem('cmrflow.contact', raw);
      expect(getStoredContact(), raw).toBeNull();
    }
  });

  it('is null when localStorage throws', () => {
    vi.stubGlobal('localStorage', {
      getItem() {
        throw new Error('denied');
      },
      setItem() {
        throw new Error('denied');
      },
    });
    expect(getStoredContact()).toBeNull();
    expect(() => saveContact(PHONE)).not.toThrow();
  });

  it('returns the same object while the stored text is unchanged', () => {
    saveContact(PHONE);
    expect(getStoredContact()).toBe(getStoredContact());
  });
});

describe('saveContact / setLastStatusToken / markSynced', () => {
  it('stores the contact unsynced with the remembered receipt token and notifies', () => {
    setLastStatusToken('tok-1');
    const before = events;
    saveContact(PHONE);
    const c = getStoredContact();
    expect(c).toMatchObject({ ...PHONE, synced: false, lastStatusToken: 'tok-1' });
    expect(typeof c?.savedAt).toBe('string');
    expect(events).toBeGreaterThan(before);
  });

  it('setLastStatusToken keeps the contact and updates the token', () => {
    saveContact(PHONE);
    markSynced(PHONE.value);
    setLastStatusToken('tok-2');
    expect(getStoredContact()).toMatchObject({ ...PHONE, synced: true, lastStatusToken: 'tok-2' });
  });

  it('markSynced does not mark a value that changed meanwhile', () => {
    saveContact(PHONE);
    saveContact({ channel: 'EMAIL', value: 'driver@example.test' });
    markSynced(PHONE.value);
    expect(getStoredContact()).toMatchObject({ channel: 'EMAIL', synced: false });
    markSynced('driver@example.test');
    expect(getStoredContact()?.synced).toBe(true);
  });
});

describe('syncContact', () => {
  const ok = (status: number) => vi.fn(async () => new Response('{}', { status }));

  it('POSTs the contact as JSON and marks it synced on 200', async () => {
    setLastStatusToken('tok-1');
    saveContact(PHONE);
    const fetchImpl = ok(200);
    expect(await syncContact({ fetchImpl })).toBe('synced');
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('/api/internal/driver-contact');
    expect(init.method).toBe('POST');
    expect((init.headers as Record<string, string>)['Content-Type']).toBe('application/json');
    const body = JSON.parse(init.body as string) as Record<string, string>;
    expect(body).toMatchObject({ statusToken: 'tok-1', channel: 'PHONE', value: PHONE.value });
    expect(typeof body.deviceId).toBe('string');
    expect(getStoredContact()?.synced).toBe(true);
  });

  it.each([404, 429, 500, 503])('stays unsynced and asks for a retry on %i', async (status) => {
    setLastStatusToken('tok-1');
    saveContact(PHONE);
    expect(await syncContact({ fetchImpl: ok(status) })).toBe('retry');
    expect(getStoredContact()?.synced).toBe(false);
  });

  it('retries after a network error or timeout', async () => {
    setLastStatusToken('tok-1');
    saveContact(PHONE);
    const fetchImpl = vi.fn(async () => {
      throw new TypeError('network');
    });
    expect(await syncContact({ fetchImpl })).toBe('retry');
    expect(getStoredContact()?.synced).toBe(false);
  });

  it('reports invalid on 400 and keeps the contact unsynced', async () => {
    setLastStatusToken('tok-1');
    saveContact(PHONE);
    expect(await syncContact({ fetchImpl: ok(400) })).toBe('invalid');
    expect(getStoredContact()?.synced).toBe(false);
  });

  it('skips without a contact or without a receipt token', async () => {
    const fetchImpl = ok(200);
    expect(await syncContact({ fetchImpl })).toBe('skipped');
    saveContact(PHONE);
    expect(await syncContact({ fetchImpl })).toBe('skipped');
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});
