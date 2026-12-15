/*
 * The phone app's service worker (ADR 0033, phase 4): it shows a notification when a push arrives and opens the right
 * app on a tap. It keeps no files and answers no request, so it can never serve an old version of the app.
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
/** "/admin/" and "/inventory/" are apps of their own; everything else is the phone app. */
const appOf = (href) => new URL(href).pathname.split("/")[1] || "";

self.addEventListener("push", (event) => {
  // Every push shows something: a browser takes the permission away from an app that stays silent.
  const n = read(event) || { title: "Notification", body: "Something changed. Open the app to see it." };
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
      const same = open.find((c) => c.url.startsWith(self.location.origin) && appOf(c.url) === appOf(url));
      if (same) {
        await same.focus();
        if ("navigate" in same && same.url !== url) await same.navigate(url).catch(() => {});
        return;
      }
      await self.clients.openWindow(url);
    })(),
  );
});
