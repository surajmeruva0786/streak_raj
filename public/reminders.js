self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('notificationclick', (event) => {
  const requested = event.notification.data?.profile;
  const profile = requested === 'raji' ? 'raji' : 'raj';
  event.notification.close();
  event.waitUntil((async () => {
    const home = new URL('./#tasks', self.location.href);
    home.searchParams.set('profile', profile);
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const existing = windows.find((client) => {
      const url = new URL(client.url);
      return url.origin === home.origin && url.pathname === home.pathname && url.searchParams.get('profile') === profile;
    });
    if (existing) {
      await existing.navigate(home.href);
      await existing.focus();
    } else {
      await self.clients.openWindow(home.href);
    }
  })());
});
