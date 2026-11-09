self.addEventListener('push', (event) => {
  const data = event.data?.json() ?? {};
  const title = data.title ?? 'Bose Indonesia';
  const options = {
    body: data.body ?? 'Ada notifikasi baru',
    icon: '/bose-logo-favicon.png',
    badge: '/bose-logo-favicon.png',
    tag: data.tag ?? 'bose-admin',
    data: { url: data.url ?? '/admin/orders' },
    vibrate: [200, 100, 200],
    requireInteraction: true,
  };
  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = event.notification.data?.url ?? '/admin/orders';
  event.waitUntil(
    clients.matchAll({ type: 'window', includeUncontrolled: true }).then((windowClients) => {
      const existing = windowClients.find((c) => c.url.includes('/admin'));
      if (existing) return existing.focus();
      return clients.openWindow(url);
    })
  );
});
