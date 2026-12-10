// Service worker: only here so the page can show notifications (phones require one). No caching, no tracking.
// Clicking a notification brings the page back to the front.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));
self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true })
    .then((cs) => cs.length ? cs[0].focus() : self.clients.openWindow("./")));
});
