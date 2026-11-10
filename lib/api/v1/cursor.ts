// Pure. Opaque cursor of the GET /cmrs changes feed: the (updatedAt, id) of the last row served.

export type Cursor = { t: string; id: string };

export function encodeCursor(c: Cursor): string {
  return Buffer.from(JSON.stringify({ t: c.t, id: c.id })).toString('base64url');
}

/** Returns null for anything that is not a cursor this module produced. */
export function decodeCursor(s: string): Cursor | null {
  try {
    const o: unknown = JSON.parse(Buffer.from(s, 'base64url').toString('utf8'));
    if (typeof o !== 'object' || o === null) return null;
    const { t, id } = o as { t?: unknown; id?: unknown };
    if (typeof t !== 'string' || typeof id !== 'string' || id.length === 0) return null;
    if (Number.isNaN(Date.parse(t))) return null;
    return { t, id };
  } catch {
    return null;
  }
}
