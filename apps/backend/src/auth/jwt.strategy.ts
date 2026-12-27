import { Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { PassportStrategy } from '@nestjs/passport';
import type { SessionUser } from '@nodedr-restaurant/types';
import type { Request, Response } from 'express';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { SESSION_COOKIE, setSessionCookie } from './session-cookie';
import {
  effectivePermissions,
  permissionInclude,
} from './effective-permissions';
import { PrismaService } from '../prisma/prisma.service';

interface JwtPayload {
  sub: string;
  /** Set when the session was created by a phone: that phone's id. */
  did?: string;
  /** Milliseconds since epoch when the session was issued (the library's own `iat` only has 1s resolution). */
  ms?: number;
  /** Set on a token this sliding code issued; carries the session's original start so the cap holds. */
  sld?: number;
}

/**
 * A session that is being used is kept alive; one that is only being held is
 * not. The kitchen display is opened once in the morning and never touched
 * again, so with a fixed 12-hour cookie it went blind every evening: the board
 * bounced to the login form and no ticket reached the kitchen until somebody
 * noticed. This renews the cookie while a screen keeps asking for data.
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

/**
 * A session is dead if it was issued before the moment the account's sessions were revoked. Millisecond
 * resolution matters: with whole seconds, signing in right after a password change could land in the same
 * second as the change and be revoked by mistake.
 */
export function isRevoked(
  issuedAtMs: number | undefined,
  validFrom: Date | null | undefined,
): boolean {
  if (!validFrom) return false;
  if (typeof issuedAtMs !== 'number') return true; // issued before this check existed, so before the revocation
  return issuedAtMs < validFrom.getTime();
}

const cookieExtractor = (req: {
  cookies?: Record<string, string>;
}): string | null => {
  return req.cookies?.[SESSION_COOKIE] ?? null;
};

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  constructor(
    config: ConfigService,
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
  ) {
    super({
      jwtFromRequest: ExtractJwt.fromExtractors([cookieExtractor]),
      ignoreExpiration: false,
      secretOrKey: config.getOrThrow<string>('JWT_SECRET'),
      passReqToCallback: true,
    });
  }

  /**
   * Re-issues the session cookie for a screen that is still in use. `ms` (the
   * session's original start) is carried over unchanged, so revoking sessions
   * still kills a renewed one, and the absolute cap still lands.
   */
  private async slideSession(
    req: Request,
    payload: JwtPayload,
  ): Promise<void> {
    if (!shouldSlideSession(payload, Date.now())) return;
    const res = (req as unknown as { res?: Response }).res;
    if (!res || typeof res.cookie !== 'function') return;
    const token = await this.jwt.signAsync({
      sub: payload.sub,
      ...(payload.did ? { did: payload.did } : {}),
      ...(typeof payload.ms === 'number' ? { ms: payload.ms } : {}),
      sld: payload.sld ?? payload.ms ?? Date.now(),
    });
    setSessionCookie(res, token);
    res.setHeader('X-Session-Renewed', '1');
  }

  async validate(req: Request, payload: JwtPayload): Promise<SessionUser> {
    const user = await this.prisma.user.findUnique({
      where: { id: payload.sub },
      include: permissionInclude,
    });

    if (!user || !user.isActive) {
      throw new UnauthorizedException('Session no longer valid');
    }

    if (isRevoked(payload.ms, user.sessionsValidFrom)) {
      throw new UnauthorizedException('Session no longer valid');
    }

    if (payload.did) {
      const device = await this.prisma.posDevice.findUnique({
        where: {
          restaurantId_deviceId: {
            restaurantId: user.restaurantId,
            deviceId: payload.did,
          },
        },
        select: { revokedAt: true },
      });
      if (device?.revokedAt) {
        throw new UnauthorizedException({
          message: 'This phone was removed by the owner.',
          code: 'DEVICE_REVOKED',
        });
      }
    }

    // A failure here must never fail the request: the old cookie still works
    // until it expires, and the next request tries again.
    await this.slideSession(req, payload).catch(() => undefined);

    return {
      id: user.id,
      restaurantId: user.restaurantId,
      name: user.name,
      roleId: user.roleId,
      roleName: user.role.name,
      permissions: effectivePermissions(user),
    };
  }
}
