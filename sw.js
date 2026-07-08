/* WM Sticker 2026 — Service Worker für Offline-Nutzung (Schulhof/Sporthalle).
   WICHTIG: CACHE_NAME bei jeder inhaltlichen Änderung an index.html/assets
   hochzählen (z.B. wm-sticker-v2) — sonst bleiben Nutzer auf altem Stand
   hängen, weil "activate" alte Caches nur beim Versionswechsel aufräumt. */
const CACHE_NAME = "wm-sticker-v1";
const PRECACHE_URLS = [
  "./",
  "./index.html",
  "./manifest.webmanifest",
  "./assets/wm-bg.jpg",
  "./assets/icon-180.png",
  "./assets/icon-192.png",
  "./assets/icon-512.png",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => cache.addAll(PRECACHE_URLS))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET" || !req.url.startsWith(self.location.origin)) return;

  const isHtmlNav = req.mode === "navigate" || (req.headers.get("accept") || "").includes("text/html");

  if (isHtmlNav) {
    // HTML-Shell: immer die neueste Version vom Netz holen (Auto-Deploy!),
    // Cache dient nur als Fallback, wenn kein Netz da ist.
    event.respondWith(
      fetch(req)
        .then((res) => {
          const copy = res.clone();
          caches.open(CACHE_NAME).then((c) => c.put(req, copy));
          return res;
        })
        .catch(() => caches.match("./index.html"))
    );
    return;
  }

  // Statische Assets (Bilder, Icons, Manifest): Cache zuerst, Netz als Fallback/Auffrischung.
  event.respondWith(
    caches.match(req).then((cached) => cached || fetch(req).then((res) => {
      const copy = res.clone();
      caches.open(CACHE_NAME).then((c) => c.put(req, copy));
      return res;
    }))
  );
});
