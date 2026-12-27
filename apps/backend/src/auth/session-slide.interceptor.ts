import {
  CallHandler,
  ExecutionContext,
  Injectable,
  NestInterceptor,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import type { Request, Response } from 'express';
import type { Observable } from 'rxjs';
import { SESSION_COOKIE, setSessionCookie } from './session-cookie';

interface SlidePayload {
  sub?: string;
  did?: string;
  /** Milliseconds since epoch when the session was issued. */
  ms?: number;
  /** Set on a token this code issued; carries the session's original start. */
  sld?: number;
  iat?: number;
}

/**
 * A session that is being used is kept alive; one that is only being held is
 * not. The kitchen display is opened once in the morning and never touched
 * again, so with a fixed 12-hour cookie it went blind every evening: the board
 * bounced to the login form and no ticket reached the kitchen until somebody
 * noticed. This re-issues the cookie while a screen keeps asking for data.
 *
 * It runs as an interceptor, on the response object Nest itself sends, because
 * a cookie written from inside the auth strategy never reached the browser.
 */
const SLIDE_AFTER_MS = 6 * 60 * 60 * 1000;
/** Hard stop: even a screen left open forever signs in again once a month. */
const SLIDE_ABSOLUTE_MS = 30 * 24 * 60 * 60 * 1000;

export function shouldSlideSession(
  payload: { iat?: number; ms?: number; sld?: number },
  nowMs: number,
): boolean {
  const startedAt = payload.sld ?? payload.ms;
  if (typeof startedAt !== 'number') return true; // too old to date: adopt the marker once
  if (nowMs - startedAt > SLIDE_ABSOLUTE_MS) return false; // cap reached: sign in again
  if (typeof payload.sld !== 'number') return true; // issued before sliding existed: adopt it once
  if (typeof payload.iat !== 'number') return true;
  return nowMs - payload.iat * 1000 >= SLIDE_AFTER_MS;
}

@Injectable()
export class SessionSlideInterceptor implements NestInterceptor {
  constructor(private readonly jwt: JwtService) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (context.getType() !== 'http') return next.handle();
    const req = context
      .switchToHttp()
      .getRequest<Request & { cookies?: Record<string, string>; user?: { id?: string } }>();
    const res = context.switchToHttp().getResponse<Response>();

    // Only ever slide a session the guard has already accepted, and only for
    // the user that session belongs to: an unverified token must never be
    // turned into a valid cookie.
    const userId = req.user?.id;
    const token = req.cookies?.[SESSION_COOKIE];
    if (!userId || !token) return next.handle();

    let payload: SlidePayload | null = null;
    try {
      payload = this.jwt.decode(token) as SlidePayload | null;
    } catch {
      payload = null;
    }
    if (!payload || payload.sub !== userId) return next.handle();
    if (!shouldSlideSession(payload, Date.now())) return next.handle();

    const fresh = this.jwt.sign({
      sub: userId,
      ...(payload.did ? { did: payload.did } : {}),
      ...(typeof payload.ms === 'number' ? { ms: payload.ms } : {}),
      sld: payload.sld ?? payload.ms ?? Date.now(),
    });
    setSessionCookie(res, fresh);
    res.setHeader('X-Session-Renewed', '1');
    res.setHeader(
      'X-Session-Expires',
      new Date(Date.now() + 12 * 60 * 60 * 1000).toISOString(),
    );
    return next.handle();
  }
}
