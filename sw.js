const CACHE_NAME = 'made3d-studio-static-v5';

const CORE_PRECACHE_ASSETS = [
  './',
  './index.html',
  './studio.html',
  './settings.html',
  './manifest.json',
  './icon.svg',
  './apple-touch-icon.png',
  './pwa-192x192.png',
  './pwa-512x512.png',
  './pwa-maskable-512x512.png',
  './projects.css',
  './settings.css',
  './style.css',
  './styles/base.css',
  './styles/tools-bars.css',
  './styles/dock-and-popovers.css',
  './styles/animation-and-modals.css',
  './styles/layout-editor.css',
  './styles/mobile-landscape.css',
  './styles/web-controls.css',
  './projects.js',
  './app.js',
  './settings.js',
  './made3d.module.js',
  './src/core/viewportCoords.js',
  './editor/ui/safeArea.js',
  './editor/ui/pageTransition.js',
  './editor/ui/mobileLandscape.js',
  './editor/ui/pwa.js',
  './editor/ui/themePreferences.js',
  './editor/ui/layoutConfig.js',
  './editor/ui/scrollbars.js',
  './editor/ui/rangeControls.js',
  './editor/ui/webControls.js',
  './editor/ui/virtualKeyboard.js',
];

function isCacheableStaticRequest(url) {
  if (url.origin !== self.location.origin) return false;
  if (
    url.pathname.includes('/@vite/') ||
    url.pathname.includes('/@fs/') ||
    url.pathname.includes('/node_modules/')
  ) {
    return false;
  }
  return true;
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) =>
        Promise.allSettled(
          CORE_PRECACHE_ASSETS.map((asset) => {
            const reqUrl = new URL(asset, self.location.href).href;
            return cache.add(new Request(reqUrl, { cache: 'reload' }));
          })
        )
      )
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key.startsWith('made3d-studio-') && key !== CACHE_NAME)
            .map((key) => caches.delete(key))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  let url;
  try {
    url = new URL(request.url);
  } catch {
    return;
  }

  if (url.protocol !== 'http:' && url.protocol !== 'https:') return;
  if (!isCacheableStaticRequest(url)) return;

  const isPreloadReq = url.searchParams.get('made3d_preload') === '1';
  const networkRequest =
    request.cache === 'only-if-cached'
      ? request
      : new Request(url.href, {
          method: 'GET',
          cache: 'no-store',
          credentials: 'same-origin',
          redirect: 'follow',
        });

  // Network-first sin caché HTTP obsoleta para mantener HTML, CSS y JS sincronizados,
  // con respaldo completo desde caché cuando no hay conexión.
  event.respondWith(
    fetch(networkRequest)
      .then((response) => {
        if (
          !isPreloadReq &&
          response &&
          response.ok &&
          (response.type === 'basic' || response.type === 'cors')
        ) {
          const copy = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(request, copy)).catch(() => {});
        }
        return response;
      })
      .catch(async () => {
        const cache = await caches.open(CACHE_NAME);
        if (request.mode === 'navigate') {
          return (
            (await cache.match(request, { ignoreSearch: true })) ||
            (await cache.match(new URL('./index.html', self.location.href).href))
          );
        }
        return (await cache.match(request, { ignoreSearch: isPreloadReq })) || Response.error();
      })
  );
});
