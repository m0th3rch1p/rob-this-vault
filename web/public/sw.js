// Only shows the watch page's notifications and brings the page back when one is tapped. It caches nothing.
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil(self.clients.matchAll({ type: "window" }).then((pages) => pages.find((page) => "focus" in page)?.focus()));
});
