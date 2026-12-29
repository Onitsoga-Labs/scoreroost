/* Copy this file to the root of your web game, and register it there: navigator.serviceWorker.register("/push-worker.js"). It shows each push, and opens the game on a press. */
self.addEventListener("push", (event) => {
  const { title, body, icon, image, tag, silent, app_badge, navigate, data } = event.data.json().notification;
  if (app_badge != null) self.navigator.setAppBadge?.(app_badge).catch(() => {});
  event.waitUntil(self.registration.showNotification(title, { body, icon, image, tag, silent, data: { ...data, navigate } }));
});
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  // An open tab of the game comes to the front, also the one that registered this file and was not loaded again since. Without one, a new one opens.
  event.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(([open]) => (open ? open.focus() : self.clients.openWindow(event.notification.data.navigate ?? "/"))));
});
