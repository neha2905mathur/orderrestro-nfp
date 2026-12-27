import type { Response } from 'express';

// One place for the staff session cookie: login sets it, logout clears it, and
// the sliding-session code in JwtStrategy re-issues it. All three must agree on
// the name and the lifetime, or a screen would be signed out by a mismatch.
export const SESSION_COOKIE = 'nodedr_session';

// Long enough for one shift. A screen that is actually being used keeps getting
// a fresh cookie (see JwtStrategy), so this is the idle limit, not a hard stop.
export const SESSION_COOKIE_MAX_AGE_MS = 12 * 60 * 60 * 1000;

// A `Secure` cookie is silently dropped by every browser on a plain
// `http://` origin - including the default `http://<lan-ip>:1995` this app is
// normally reached at. Deriving this from `NODE_ENV === 'production'` (the old
// behavior) meant every Docker deployment set `Secure` on the session cookie
// yet was served over HTTP, so login "succeeded" but the browser never stored
// the cookie and every following request came back 401 Unauthorized. Default to
// false; opt in explicitly via COOKIE_SECURE once the app is served over HTTPS.
export function isCookieSecure(): boolean {
  return process.env.COOKIE_SECURE === 'true';
}

export function setSessionCookie(res: Response, token: string): void {
  res.cookie(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: isCookieSecure(),
    maxAge: SESSION_COOKIE_MAX_AGE_MS,
  });
}

export function clearSessionCookie(res: Response): void {
  res.clearCookie(SESSION_COOKIE, {
    httpOnly: true,
    sameSite: 'lax',
    secure: isCookieSecure(),
  });
}
