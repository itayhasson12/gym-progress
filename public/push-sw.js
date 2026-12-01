// Push handling, loaded into the generated service worker (vite.config.ts,
// workbox.importScripts). Shows the "Rest over" notification from the push
// server and opens the app when it's tapped.
//
// iOS requires every push to show a notification, or it revokes push
// permission, so one is always shown, even if the app is open.

self.addEventListener('push', (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    // Not JSON: use the defaults.
  }
  event.waitUntil(
    self.registration.showNotification(data.title || 'Rest over', {
      body: data.body || 'Time for your next set.',
      tag: data.tag || 'rest',
      icon: 'pwa-192x192.png',
    }),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      const open = windows[0];
      if (open) return open.focus();
      return self.clients.openWindow(self.registration.scope);
    })(),
  );
});
