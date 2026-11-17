import { useSyncExternalStore } from 'react';

// The token of a field page comes from the browser location, never from router state.
//
// The service worker (sw/sw.ts, NFR-03) answers an offline navigation to /s/<B> with the one shared
// shell that was stored on an earlier visit (possibly of /s/<A>). The HTML and its RSC payload of that
// shell describe the earlier token, so useParams() could return it and a photo would be sent with the
// wrong capture token. window.location is always the URL that was actually requested.

const TOKEN_PATH = /^\/(?:s|a)\/([^/]+)\/?$/;

/** Returns the token of `/s/<token>` or `/a/<token>`, or undefined for any other path. */
export function tokenFromPathname(pathname: string): string | undefined {
  // A query string or fragment is not part of a pathname, but be tolerant of a full "path?query".
  const clean = pathname.split(/[?#]/, 1)[0] ?? '';
  const match = TOKEN_PATH.exec(clean);
  if (!match?.[1]) return undefined;
  try {
    return decodeURIComponent(match[1]);
  } catch {
    return undefined;
  }
}

const noopSubscribe = () => () => {};
const clientSnapshot = () => tokenFromPathname(window.location.pathname);
const serverSnapshot = (): string | undefined => undefined;

/**
 * The route token. undefined on the server and during hydration (so the markup matches the server),
 * the pathname token on the client afterwards. The location of a page does not change while it is
 * open (a different token is a new navigation), so there is nothing to subscribe to.
 */
export function useRouteToken(): string | undefined {
  return useSyncExternalStore(noopSubscribe, clientSnapshot, serverSnapshot);
}
