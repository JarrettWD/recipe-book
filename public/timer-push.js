/*
 * Cook mode timer notifications (Web Push), in the app's service worker.
 * The timer-push Edge Function sends { kind, timerId, title, body, url }; this shows it like a normal app
 * notification, even when the app is closed or the phone is locked. Tapping it opens (or brings back) the
 * app on that recipe's Cook mode at the right step. Loaded with importScripts (see vite.config.ts).
 * Also the morning slow-cooker reminder: { kind: "reminder", id, title, body, url }, a gentle buzz.
 */
self.addEventListener("push", (event) => {
  let msg = {};
  try {
    msg = event.data ? event.data.json() : {};
  } catch {
    msg = { title: "⏰ Time's up!", body: event.data ? event.data.text() : "" };
  }
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      // The app is open on screen: it's already ringing there, so the notification stays quiet.
      const onScreen = windows.some((w) => w.visibilityState === "visible");
      const reminder = msg.kind === "reminder";
      const done = msg.kind !== "heads-up" && !reminder;
      await self.registration.showNotification(msg.title || "⏰ Time's up!", {
        body: msg.body || "",
        tag: reminder ? `reminder-${msg.id || "x"}` : `timer-${msg.timerId || "x"}`,
        renotify: true,
        requireInteraction: done,
        // A reminder isn't ringing anywhere in the app, so it always makes its sound.
        silent: onScreen && !reminder,
        vibrate: done ? [500, 250, 500, 250, 500, 250, 500] : reminder ? [300, 150, 300] : [200],
        icon: "/recipe-book/icon-192.png",
        badge: "/recipe-book/favicon-32.png",
        data: { url: msg.url || "/recipe-book/book" },
      });
    })(),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = new URL((event.notification.data && event.notification.data.url) || "/recipe-book/book", self.location.origin).href;
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      const app = windows.find((w) => new URL(w.url).pathname.startsWith("/recipe-book/"));
      if (app) {
        try {
          const moved = await app.navigate(url);
          return (moved || app).focus();
        } catch {
          /* navigate isn't allowed for this window: open a new one */
        }
      }
      return self.clients.openWindow(url);
    })(),
  );
});
