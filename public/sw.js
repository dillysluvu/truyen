const SHELL_CACHE = "mac-thanh-shell-v3";
const WASM_CACHE = "mac-thanh-wasm-v2";
const MAX_SHELL_ENTRIES = 120;
const PRECACHE_URLS = [
  "/",
  "/manifest.json",
  "/favicon.svg",
  "/icons/icon-192.png",
  "/icons/icon-512.png",
  "/icons/apple-touch-icon.png",
  "/worklets/pcm-ring-processor.js",
  "/worklets/mic-capture-processor.js",
];

async function trimCache(cacheName, maxItems = MAX_SHELL_ENTRIES) {
  try {
    const cache = await caches.open(cacheName);
    const keys = await cache.keys();
    if (keys.length <= maxItems) return;
    const overflow = keys.length - maxItems;
    await Promise.all(keys.slice(0, overflow).map((req) => cache.delete(req)));
  } catch {
    // ignore cache eviction errors
  }
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(SHELL_CACHE)
      .then((cache) => cache.addAll(PRECACHE_URLS))
      .catch(() => undefined)
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter(
              (key) =>
                key !== SHELL_CACHE &&
                key !== WASM_CACHE &&
                !key.startsWith("truyen-am-tts-") &&
                !key.startsWith("mac-thanh-models-")
            )
            .map((key) => caches.delete(key))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener("message", (event) => {
  if (event.data && event.data.type === "SKIP_WAITING") {
    self.skipWaiting();
  }
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;
  const url = new URL(request.url);

  // Never intercept API calls (especially /api/tts MP3/PCM streaming or /api/ai SSE) or cross-origin requests.
  if (url.origin !== self.location.origin || url.pathname.startsWith("/api/")) {
    return;
  }

  // Cache-first immutable strategy for versioned Rust/WASM modules and AudioWorklets.
  if (url.pathname.startsWith("/wasm/") || url.pathname.startsWith("/worklets/")) {
    event.respondWith(
      caches.open(WASM_CACHE).then((cache) =>
        cache.match(request).then((cached) => {
          if (cached) return cached;
          return fetch(request).then((response) => {
            if (response.ok) {
              cache.put(request, response.clone()).catch(() => undefined);
            }
            return response;
          });
        })
      )
    );
    return;
  }

  // Network-first for HTML navigation so fresh deploys work immediately, fallback to cache offline.
  if (request.mode === "navigate") {
    event.respondWith(
      fetch(request)
        .then((response) => {
          const copy = response.clone();
          caches
            .open(SHELL_CACHE)
            .then((cache) => cache.put(request, copy))
            .then(() => trimCache(SHELL_CACHE, MAX_SHELL_ENTRIES))
            .catch(() => undefined);
          return response;
        })
        .catch(() =>
          caches.match(request).then((res) => res || caches.match("/"))
        )
    );
    return;
  }

  // Stale-while-revalidate for static assets with bounded FIFO cache trimming.
  if (
    url.pathname.startsWith("/_next/static/") ||
    url.pathname.startsWith("/icons/") ||
    url.pathname === "/favicon.svg" ||
    url.pathname === "/manifest.json"
  ) {
    event.respondWith(
      caches.match(request).then((cached) => {
        const fetched = fetch(request)
          .then((response) => {
            if (response.ok) {
              const copy = response.clone();
              caches
                .open(SHELL_CACHE)
                .then((cache) => cache.put(request, copy))
                .then(() => trimCache(SHELL_CACHE, MAX_SHELL_ENTRIES))
                .catch(() => undefined);
            }
            return response;
          })
          .catch(() => cached);
        return cached || fetched;
      })
    );
  }
});
