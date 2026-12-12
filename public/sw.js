// Offline-fallback service worker.
//
// Privacy invariant: Cache Storage never holds a response from an
// authenticated route or from /api/*. Cache Storage outlives lock and
// sign-out, so caching an app page would leave financial data readable
// offline after the user locked the app.
//
// - Precache only static files that carry no user data.
// - Navigations are network-only; when the network fails the user gets the
//   static offline page, never a cached app page.
// - Nothing is cached at runtime.
//
// Bumping CACHE makes `activate` delete every older cache, including the
// v1 cache that held the dashboard HTML. v3: the Tides icons and offline page.
const CACHE = "fc-static-v3";
const OFFLINE_URL = "/offline.html";
// Caches of older workers that held app pages (financial HTML). They are
// deleted as install starts, so deleting them never waits on this worker
// installing or activating: a failed download keeps the old worker, not them.
const SENSITIVE_CACHES = ["fc-shell-v1"];
const PRECACHE = [
  OFFLINE_URL,
  "/manifest.json",
  "/icons/icon-192.png",
  "/icons/icon-512.png",
  "/icons/icon-maskable-512.png",
  "/icons/mark.svg",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    Promise.all(SENSITIVE_CACHES.map((name) => caches.delete(name)))
      .then(() => caches.open(CACHE))
      // The offline page must be stored, or install fails and the previous
      // worker (with its offline page) stays; the rest is best effort.
      .then((cache) =>
        Promise.all([
          cache.add(OFFLINE_URL),
          ...PRECACHE.filter((url) => url !== OFFLINE_URL).map((url) =>
            cache.add(url).catch(() => {}),
          ),
        ]),
      ),
  );
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))),
  );
  self.clients.claim();
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET" || request.mode !== "navigate") return;
  event.respondWith(
    fetch(request).catch(() =>
      caches.match(OFFLINE_URL).then((r) => r ?? new Response("Offline", { status: 503 })),
    ),
  );
});
