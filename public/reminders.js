self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil((async () => {
    const home = new URL('./#tasks', self.location.href);
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const existing = windows.find((client) => {
      const url = new URL(client.url);
      return url.origin === home.origin && url.pathname === home.pathname;
    });
    if (existing) {
      await existing.focus();
      existing.postMessage({ type: 'open-tasks', uid: event.notification.data?.uid });
    } else {
      await self.clients.openWindow(home.href);
    }
  })());
});

self.addEventListener('install', event => event.waitUntil(self.skipWaiting()));
// Serialise foreground and push delivery to avoid a second alert for the same task.
let pending = Promise.resolve();
function deliver(message, background) {
  pending = pending.catch(() => {}).then(async () => {
    const cache = await caches.open('streak-alerts');
    const {uid,body,tag} = message;
    if (background && await (await cache.match('/alert-owner'))?.text() !== uid) return;
    const key = '/alert-seen/' + encodeURIComponent(tag);
    if (tag !== 'streak-test' && await cache.match(key)) return;
    await self.registration.showNotification('StreakRaj',{body,tag,data:{uid}});
    if (tag !== 'streak-test') {
      await cache.put(key,new Response('1'));
      const keys = (await cache.keys()).filter(r => new URL(r.url).pathname.startsWith('/alert-seen/'));
      await Promise.all(keys.slice(0,-100).map(r => cache.delete(r)));
    }
  });
  return pending;
}
self.addEventListener('push',event => {
  if (event.data) event.waitUntil(deliver(event.data.json(),true));
});
self.addEventListener('message',event => {
  if (event.data?.type === 'local-alert') event.waitUntil(deliver(event.data,false));
});
