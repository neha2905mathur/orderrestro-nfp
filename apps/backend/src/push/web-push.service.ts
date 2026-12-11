import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import {
  encryptPushPayload,
  vapidAuthorization,
  vapidKeysFromScalar,
  vapidKeysFromSecret,
  type VapidKeys,
} from './web-push.crypto';

export interface WebPushMessage {
  title: string;
  body: string;
  /** Page the browser opens when the notification is tapped. */
  path?: string;
  icon?: string;
  badge?: string;
  image?: string;
  /** Replaces an earlier notification with the same tag instead of stacking. */
  tag?: string;
  data?: Record<string, string>;
}

const ICON = '/icons/icon-192-v2.png';
const BADGE = '/icons/badge-96-v2.png';
const IMAGE = '/icons/notif-image.png';

/**
 * Background push to installed PWAs and closed browser tabs through the Web
 * Push protocol, with VAPID keys held by this server only.
 *
 * This is the web twin of PushService (which speaks FCM to the mobile app):
 * same callers, same message shape, but it reaches a browser whose site is
 * closed, because the push service delivers to the service worker (/sw.js)
 * rather than to a page. Nothing here blocks or fails the action that caused
 * the push.
 */
@Injectable()
export class WebPushService implements OnModuleInit {
  private readonly log = new Logger(WebPushService.name);
  private keys: VapidKeys | null = null;

  constructor(private readonly prisma: PrismaService) {}

  onModuleInit() {
    const subject =
      process.env.VAPID_SUBJECT ??
      `mailto:${process.env.VAPID_EMAIL ?? 'admin@anshulsoftware.app'}`;
    const explicitKey = process.env.VAPID_PRIVATE_KEY?.trim();
    if (explicitKey) {
      try {
        this.keys = vapidKeysFromScalar(
          Buffer.from(explicitKey, 'base64url'),
          subject,
        );
      } catch (e) {
        this.log.warn(
          `VAPID_PRIVATE_KEY is unusable (${(e as Error).message}); deriving keys from the server secret instead`,
        );
      }
    }
    if (!this.keys) {
      const secret =
        process.env.VAPID_KEY_SEED ??
        process.env.JWT_SECRET ??
        process.env.DATABASE_URL ??
        'anshul-software-web-push';
      this.keys = vapidKeysFromSecret(secret, subject);
    }
    // Public half only: it is handed to browsers, never a secret.
    this.log.log(`Web push ready (VAPID public key ${this.keys.publicKey})`);
  }

  get enabled() {
    return this.keys !== null;
  }

  /** The VAPID public key a browser needs before it can subscribe. */
  get publicKey() {
    return this.keys?.publicKey ?? '';
  }

  async subscribe(
    userId: string,
    sub: { endpoint: string; p256dh: string; auth: string; userAgent?: string },
  ) {
    await this.prisma.webPushSubscription.upsert({
      where: { endpoint: sub.endpoint },
      create: {
        userId,
        endpoint: sub.endpoint,
        p256dh: sub.p256dh,
        auth: sub.auth,
        userAgent: sub.userAgent?.slice(0, 300) ?? null,
      },
      update: {
        userId,
        p256dh: sub.p256dh,
        auth: sub.auth,
        userAgent: sub.userAgent?.slice(0, 300) ?? null,
        lastSeenAt: new Date(),
        lastError: null,
      },
    });
  }

  async unsubscribe(endpoint: string) {
    await this.prisma.webPushSubscription.deleteMany({ where: { endpoint } });
  }

  countForUser(userId: string) {
    return this.prisma.webPushSubscription.count({ where: { userId } });
  }

  /** Fire and forget: never throws, never slows the caller. */
  /** Everyone in one restaurant who turned notifications on (fire and forget). */
  sendToRestaurant(restaurantId: string, msg: WebPushMessage): void {
    if (!this.enabled) return;
    void this.deliverToRestaurant(restaurantId, msg).catch((e: Error) =>
      this.log.warn(`Web push to restaurant failed: ${e.message}`),
    );
  }

  private async deliverToRestaurant(restaurantId: string, msg: WebPushMessage) {
    const subs = await this.prisma.webPushSubscription.findMany({
      where: { user: { restaurantId } },
      select: { userId: true },
    });
    const ids = [...new Set(subs.map((s) => s.userId))];
    if (ids.length === 0) return;
    await this.deliver(ids, msg);
  }

  /**
   * A guest's own phone, subscribed to the order it placed. One row per order,
   * so this reaches only the phone that asked to hear about THAT order.
   * Fire and forget, like every other push here.
   */
  sendToOrder(orderId: string, msg: WebPushMessage): void {
    if (!this.enabled) return;
    void this.deliverToOrder(orderId, msg).catch((e: Error) =>
      this.log.warn(`Guest web push failed: ${e.message}`),
    );
  }

  private async deliverToOrder(orderId: string, msg: WebPushMessage) {
    const keys = this.keys;
    if (!keys) return;
    const subs = await this.prisma.guestPushSubscription.findMany({
      where: { orderId },
    });
    if (subs.length === 0) return;
    for (const sub of subs) {
      try {
        // Each phone gets its own page path: the guest page it subscribed from.
        const payload = Buffer.from(
          JSON.stringify({
            title: msg.title,
            body: msg.body,
            path: msg.path ?? sub.pagePath ?? '/',
            icon: msg.icon ?? ICON,
            badge: msg.badge ?? BADGE,
            ...(msg.tag ? { tag: msg.tag } : {}),
            data: msg.data ?? {},
          }),
          'utf8',
        );
        const body = encryptPushPayload(sub, payload);
        const res = await fetch(sub.endpoint, {
          method: 'POST',
          headers: {
            Authorization: vapidAuthorization(sub.endpoint, keys),
            'Content-Encoding': 'aes128gcm',
            'Content-Type': 'application/octet-stream',
            TTL: '3600',
            Urgency: 'high',
          },
          body: new Uint8Array(body),
          signal: AbortSignal.timeout(10_000),
        });
        if (res.status === 404 || res.status === 410) {
          await this.prisma.guestPushSubscription.deleteMany({
            where: { endpoint: sub.endpoint },
          });
          continue;
        }
        if (!res.ok) {
          this.log.warn(
            `Guest web push ${res.status}: ${(await res.text()).slice(0, 200)}`,
          );
        }
      } catch (e) {
        this.log.warn(`Guest web push send failed: ${(e as Error).message}`);
      }
    }
  }

  /** The guest's phone asks to hear about its own order (accepted, ready). */
  async subscribeOrder(
    orderId: string,
    sub: { endpoint: string; p256dh: string; auth: string; pagePath?: string },
  ) {
    await this.prisma.guestPushSubscription.upsert({
      where: { endpoint: sub.endpoint },
      create: {
        orderId,
        endpoint: sub.endpoint,
        p256dh: sub.p256dh,
        auth: sub.auth,
        pagePath: sub.pagePath?.slice(0, 300) ?? null,
      },
      update: {
        orderId,
        p256dh: sub.p256dh,
        auth: sub.auth,
        pagePath: sub.pagePath?.slice(0, 300) ?? null,
      },
    });
  }

  sendToUsers(userIds: string[], msg: WebPushMessage): void {
    if (!this.enabled || userIds.length === 0) return;
    void this.deliver(userIds, msg).catch((e: Error) =>
      this.log.warn(`Web push failed: ${e.message}`),
    );
  }

  /** Same as sendToUsers but resolves when the sends are done (test button). */
  sendToUsersNow(userIds: string[], msg: WebPushMessage) {
    return this.deliver(userIds, msg);
  }

  private async deliver(userIds: string[], msg: WebPushMessage) {
    const keys = this.keys;
    const empty = { sent: 0, failed: 0, removed: 0, subscriptions: 0 };
    if (!keys) return empty;
    const subs = await this.prisma.webPushSubscription.findMany({
      where: { userId: { in: userIds } },
    });
    if (subs.length === 0) return empty;

    const payload = Buffer.from(
      JSON.stringify({
        title: msg.title,
        body: msg.body,
        path: msg.path ?? '/dashboard',
        icon: msg.icon ?? ICON,
        badge: msg.badge ?? BADGE,
        image: msg.image ?? IMAGE,
        ...(msg.tag ? { tag: msg.tag } : {}),
        data: msg.data ?? {},
      }),
      'utf8',
    );

    let sent = 0;
    let failed = 0;
    let removed = 0;
    for (const sub of subs) {
      try {
        const body = encryptPushPayload(sub, payload);
        const res = await fetch(sub.endpoint, {
          method: 'POST',
          headers: {
            Authorization: vapidAuthorization(sub.endpoint, keys),
            'Content-Encoding': 'aes128gcm',
            'Content-Type': 'application/octet-stream',
            TTL: '86400',
            Urgency: 'high',
          },
          body: new Uint8Array(body),
          signal: AbortSignal.timeout(10_000),
        });
        if (res.status === 404 || res.status === 410) {
          // The browser dropped the subscription (uninstalled, permission
          // revoked, or the push service expired it).
          await this.prisma.webPushSubscription.deleteMany({
            where: { endpoint: sub.endpoint },
          });
          removed += 1;
          continue;
        }
        if (!res.ok) {
          const text = (await res.text()).slice(0, 200);
          failed += 1;
          this.log.warn(
            `Web push ${res.status} from ${new URL(sub.endpoint).origin}: ${text}`,
          );
          await this.prisma.webPushSubscription
            .update({
              where: { endpoint: sub.endpoint },
              data: { lastError: `${res.status} ${text}`.slice(0, 300) },
            })
            .catch(() => undefined);
          continue;
        }
        sent += 1;
        await this.prisma.webPushSubscription
          .update({
            where: { endpoint: sub.endpoint },
            data: { lastSeenAt: new Date(), lastError: null },
          })
          .catch(() => undefined);
      } catch (e) {
        failed += 1;
        this.log.warn(`Web push send failed: ${(e as Error).message}`);
      }
    }
    return { sent, failed, removed, subscriptions: subs.length };
  }
}
