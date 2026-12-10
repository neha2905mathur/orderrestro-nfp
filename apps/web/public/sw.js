/* Anshul Software service worker: background notifications.
 *
 * The site is usually closed when a push arrives, so this worker - not a page -
 * shows the notification, using the brand mark, the small badge and the wide
 * banner image the server sends with every message. Tapping it focuses an open
 * tab on the same origin, or opens the page named in the payload.
 *
 * It caches nothing: a stale screen must never look like live restaurant data.
 */
const ICON = '/icons/icon-192-v2.png';
const BADGE = '/icons/badge-96-v2.png';
const IMAGE = '/icons/notif-image.png';

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('push', (event) => {
  let payload = {};
  try {
    payload = event.data ? event.data.json() : {};
  } catch {
    payload = { body: event.data ? event.data.text() : '' };
  }
  const title = payload.title || 'Anshul Software';
  const options = {
    body: payload.body || '',
    icon: payload.icon || ICON,
    badge: payload.badge || BADGE,
    image: payload.image || IMAGE,
    tag: payload.tag || 'anshul-software',
    renotify: true,
    requireInteraction: false,
    data: { path: payload.path || '/dashboard', ...(payload.data || {}) },
  };
  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const target = (event.notification.data && event.notification.data.path) || '/dashboard';
  event.waitUntil(
    (async () => {
      const clientList = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      for (const client of clientList) {
        if (new URL(client.url).origin === self.location.origin) {
          await client.focus();
          if ('navigate' in client) {
            try {
              await client.navigate(target);
            } catch {
              /* focus alone is enough when the client cannot be navigated */
            }
          }
          return;
        }
      }
      await self.clients.openWindow(target);
    })(),
  );
});
