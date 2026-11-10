// Service worker for Web Push reminders. Served from the site root so it controls the whole app.

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

self.addEventListener('push', (event) => {
  let data = {};
  try { data = event.data ? event.data.json() : {}; } catch { /* not JSON; fall back to defaults */ }

  event.waitUntil((async () => {
    // If the app is open and visible, its own in-app alert already covers this reminder.
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    if (windows.some((w) => w.visibilityState === 'visible')) return;

    await self.registration.showNotification(data.title || 'Medication reminder', {
      body: data.body || 'It is time to take your medicine.',
      tag: data.tag, // a repeat of the same reminder replaces the earlier notification
      icon: '/favicon.png',
      data: { url: data.url || '/dashboard' }
    });
  })());
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = (event.notification.data && event.notification.data.url) || '/dashboard';

  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const open = windows[0];
    if (open) {
      await open.focus();
      if ('navigate' in open) await open.navigate(url);
      return;
    }
    await self.clients.openWindow(url);
  })());
});
