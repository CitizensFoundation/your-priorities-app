// Only the production build knows which files are immutable public assets.
// The app shell and API responses can depend on the tenant and logged-in user.
const CACHE_PREFIX = 'yrpri-client-assets-';
const CACHE_NAME = CACHE_PREFIX + '__ASSET_VERSION__';
const PUBLIC_ASSETS = new Set(/*__PUBLIC_ASSETS__*/[]);
const LOCALES_PATH = '/__PUBLIC_LOCALES__/';
// Embedded at build time. An offline page must still work without Cache
// Storage and must never be a login redirect or tenant-specific response.
const OFFLINE_HTML = /*__OFFLINE_HTML__*/'Offline';

function offlinePage() {
  return new Response(OFFLINE_HTML, {
    status: 503,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; img-src data:",
    },
  });
}

self.addEventListener('install', event => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    try {
      const names = await caches.keys();
      await Promise.all(names
        .filter(name => name === 'yrpri9-cachev1' ||
          (name.startsWith(CACHE_PREFIX) && name !== CACHE_NAME))
        .map(name => caches.delete(name)));
    } catch {
      // Storage is optional. Keep navigation and the offline page available.
    }
    await self.clients.claim();
  })());
});

async function publicAsset(request) {
  let cache;
  try {
    cache = await caches.open(CACHE_NAME);
    if (!['reload', 'no-cache'].includes(request.cache)) {
      const hit = await cache.match(request);
      if (hit) return hit;
    }
  } catch {
    // Private browsing and storage quotas can make the Cache API unavailable.
  }
  const response = await fetch(request);
  const type = response.headers.get('Content-Type') || '';
  if (cache && response.status === 200 && !response.redirected &&
      /^(?:(?:application|text)\/(?:javascript|json)|font\/woff2|text\/css)(?:;|$)/i.test(type) &&
      !/private|no-store|no-cache/i.test(response.headers.get('Cache-Control') || '') &&
      !/(?:^|,)\s*(?:\*|cookie|authorization)\s*(?:,|$)/i.test(response.headers.get('Vary') || '')) {
    try {
      await cache.put(request, response.clone());
    } catch {
      // A rejected cache write must not turn a usable response into an error.
    }
  }
  return response;
}

self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET' || request.cache === 'no-store' ||
      request.headers.has('Authorization') || request.headers.has('Range')) return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin || /^\/api(?:\/|$)/i.test(url.pathname)) return;
  if (request.mode === 'navigate') {
    event.respondWith(fetch(request).catch(offlinePage));
    return;
  }
  if (url.search) return;
  const locale = url.pathname.startsWith(LOCALES_PATH) &&
    /^[\w-]+\/translation\.json$/.test(url.pathname.slice(LOCALES_PATH.length));
  if (PUBLIC_ASSETS.has(url.pathname) || locale) {
    event.respondWith(publicAsset(request));
  }
});
