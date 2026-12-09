/**
 * SmartPantry v2 Offline-First Service Worker
 *
 * Pre-caches core static assets using relative paths so the app loads
 * instantaneously offline on GitHub Pages (/smartpantry/) and Capacitor.
 */
const CACHE_NAME = "smartpantry-v2-cache-2";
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
          .filter((key) => key !== CACHE_NAME)
          .map((key) => caches.delete(key))
      )
    )
  );
  self.clients.claim();
});

self.addEventListener("fetch", (event) => {
  if (event.request.method !== "GET") return;
  const reqUrl = new URL(event.request.url);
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
