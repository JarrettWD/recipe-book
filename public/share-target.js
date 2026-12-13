/*
 * "Share to Recipes" (Android): when a PDF, photo or link is shared to the installed app, Android
 * POSTs it to /recipe-book/share-target. GitHub Pages can't take a POST, so the app's service worker
 * catches it here, keeps what was shared in a small cache for the Import screen, and opens
 * /recipe-book/import?shared=1, which picks it up and clears it.
 * Loaded into the service worker with importScripts (see vite.config.ts).
 */
const SHARE_CACHE = "shared-to-import";
const SHARE_PREFIX = "/recipe-book/__shared/";

self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== "POST" || url.pathname !== "/recipe-book/share-target") return;
  event.respondWith(
    (async () => {
      try {
        const form = await event.request.formData();
        const files = form.getAll("files").filter((f) => f && typeof f === "object" && f.size > 0);
        const cache = await caches.open(SHARE_CACHE);
        for (const key of await cache.keys()) await cache.delete(key);
        const list = [];
        for (const [i, f] of files.entries()) {
          const key = `${SHARE_PREFIX}file-${i}`;
          await cache.put(key, new Response(f, { headers: { "content-type": f.type || "application/octet-stream" } }));
          list.push({ key, name: f.name || `shared-${i}`, type: f.type || "" });
        }
        const meta = {
          title: String(form.get("title") || ""),
          text: String(form.get("text") || ""),
          url: String(form.get("url") || ""),
          files: list,
          at: Date.now(),
        };
        await cache.put(`${SHARE_PREFIX}meta`, new Response(JSON.stringify(meta), { headers: { "content-type": "application/json" } }));
        return Response.redirect("/recipe-book/import?shared=1", 303);
      } catch (e) {
        return Response.redirect(`/recipe-book/import?shared=failed&why=${encodeURIComponent(String(e && e.message || e))}`, 303);
      }
    })(),
  );
});
