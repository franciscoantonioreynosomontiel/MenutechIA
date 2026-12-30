const CACHE_NAME = 'menutech-modelos-v2';
const MAX_ENTRIES = 90;
const REVALIDATE_AFTER = 24 * 60 * 60 * 1000;

function isModelAsset(url) {
  if (url.origin === self.location.origin) {
    return (
      url.pathname.includes('/assets/models/') ||
      url.pathname.endsWith('/assets/personaje.svg') ||
      /\/assets\/js\/vendor\/(model-viewer|meshopt_decoder|gltf-optimizer|draco\/|basis\/)/.test(url.pathname)
    );
  }
  return url.hostname === 'res.cloudinary.com' && /\/(raw|image)\/upload\//.test(url.pathname);
}

async function trim(cache) {
  const keys = await cache.keys();
  if (keys.length <= MAX_ENTRIES) return;
  for (const request of keys.slice(0, keys.length - MAX_ENTRIES)) {
    await cache.delete(request);
  }
}

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const names = await caches.keys();
      await Promise.all(
        names
          .filter((name) => name.startsWith('menutech-modelos-') && name !== CACHE_NAME)
          .map((name) => caches.delete(name)),
      );
      await self.clients.claim();
    })(),
  );
});

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;
  if (event.request.headers.has('range')) return;

  const url = new URL(event.request.url);
  if (!isModelAsset(url)) return;

  event.respondWith(
    (async () => {
      const cache = await caches.open(CACHE_NAME);
      const cached = await cache.match(event.request);
      if (cached) {
        const date = Date.parse(cached.headers.get('date') || '');
        const stale = !Number.isNaN(date) && Date.now() - date > REVALIDATE_AFTER;
        if (stale) {
          event.waitUntil(
            fetch(event.request)
              .then(async (response) => {
                if (response.ok || response.type === 'opaque') {
                  await cache.put(event.request, response.clone());
                }
              })
              .catch(() => {}),
          );
        }
        return cached;
      }

      const response = await fetch(event.request);
      if (response.ok || response.type === 'opaque') {
        event.waitUntil(
          (async () => {
            await cache.put(event.request, response.clone());
            await trim(cache);
          })(),
        );
      }
      return response;
    })(),
  );
});
