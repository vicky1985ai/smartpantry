/**
 * SmartPantry v2 Offline-First Service Worker
 *
 * Pre-caches core static assets using relative paths so the app loads
 * instantaneously offline on GitHub Pages (/smartpantry/) and Capacitor.
 */
const CACHE_NAME = "smartpantry-v2-cache-10";
const SHARED_INBOX_CACHE = "smartpantry-shared-inbox";
const APP_ASSETS = [
  "./",
  "./index.html",
  "./config.js",
  "./store.js",
  "./analytics.js",
  "./drive-sync.js",
  "./ocr.js",
  "./app.js",
  "./manifest.json",
  "./privacy.html",
  "./terms.html",
  "./icons/logo.svg",
  "./icons/icon-192.png",
  "./icons/icon-512.png"
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(APP_ASSETS)).catch(() => {})
  );
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((key) => key !== CACHE_NAME && key !== SHARED_INBOX_CACHE)
          .map((key) => caches.delete(key))
      )
    )
  );
  self.clients.claim();
});

self.addEventListener("fetch", (event) => {
  const reqUrl = new URL(event.request.url);

  // Android Web Share Target handler: stores shared invoice/receipt/text temporarily for the app to open
  if (event.request.method === "POST" && reqUrl.origin === self.location.origin && reqUrl.pathname.endsWith("/share-target")) {
    event.respondWith(
      (async () => {
        try {
          const formData = await event.request.formData();
          const inbox = await caches.open(SHARED_INBOX_CACHE);
          const file = formData.get("receipt");
          const hasFile = file && typeof file !== "string" && file.size > 0;
          const meta = {
            title: String(formData.get("title") || ""),
            text: String(formData.get("text") || ""),
            url: String(formData.get("url") || ""),
            hasFile: Boolean(hasFile),
            fileName: hasFile ? file.name || "shared-receipt" : "",
            fileType: hasFile ? file.type || "" : "",
            at: new Date().toISOString()
          };
          await inbox.put(
            "/_shared_meta.json",
            new Response(JSON.stringify(meta), { headers: { "Content-Type": "application/json" } })
          );
          if (hasFile) {
            await inbox.put(
              "/_shared_file",
              new Response(file, { headers: { "Content-Type": file.type || "application/octet-stream" } })
            );
          } else {
            await inbox.delete("/_shared_file");
          }
        } catch (e) {}
        return Response.redirect("./?shared=1", 303);
      })()
    );
    return;
  }

  if (event.request.method !== "GET") return;
  if (reqUrl.origin !== self.location.origin) {
    return;
  }

  event.respondWith(
    caches.match(event.request).then((cached) => {
      const networkFetch = fetch(event.request)
        .then((response) => {
          if (response && response.status === 200) {
            const copy = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(event.request, copy));
          }
          return response;
        })
        .catch(() => cached);

      return cached || networkFetch;
    })
  );
});
