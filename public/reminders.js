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
