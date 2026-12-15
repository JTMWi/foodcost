/*
 * Shifty's service worker (ADR 0033): it shows a notification when a push arrives and opens the app on a tap.
 * It keeps no files and answers no request, so it can never serve an old version of the app.
 */
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

/** The message as the server writes it (`payloadOf`): { web_push: 8030, notification: { title, body, navigate, tag } }. */
function read(event) {
  try {
    const n = event.data ? event.data.json().notification : null;
    if (n && typeof n.title === "string" && n.title) return n;
  } catch {
    /* not ours */
  }
  return null;
}
/** Only addresses of this install are opened; anything else opens the app itself. */
function inside(address) {
  try {
    const u = new URL(address, self.registration.scope);
    if (u.origin === self.location.origin) return u.href;
  } catch {
    /* not an address */
  }
  return self.registration.scope;
}

self.addEventListener("push", (event) => {
  // Every push shows something: a browser takes the permission away from an app that stays silent.
  const n = read(event) || { title: "Shifts", body: "Something changed. Open the app to see it." };
  event.waitUntil(
    self.registration.showNotification(n.title, {
      body: typeof n.body === "string" ? n.body : "",
      tag: typeof n.tag === "string" ? n.tag : undefined,
      icon: "icon-192.png",
      badge: "icon-192.png",
      data: { url: inside(n.navigate) },
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = (event.notification.data && event.notification.data.url) || self.registration.scope;
  event.waitUntil(
    (async () => {
      const open = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      const mine = open.find((c) => c.url.startsWith(self.registration.scope));
      if (mine) {
        await mine.focus();
        if ("navigate" in mine && mine.url !== url) await mine.navigate(url).catch(() => {});
        return;
      }
      await self.clients.openWindow(url);
    })(),
  );
});
