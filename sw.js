const CACHE_NAME = 'made3d-studio-static-v8';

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
    url.searchParams.has('__aistudio_auth_token') ||
    url.searchParams.has('__session_index')
  ) {
    return false;
  }
  if (
    url.pathname.startsWith('/_/') ||
    url.pathname.startsWith('/__') ||
    url.pathname.includes('/@vite/') ||
    url.pathname.includes('/@id/') ||
    url.pathname.includes('/@fs/') ||
    url.pathname.includes('/node_modules/')
  ) {
    return false;
  }
  return true;
}

self.addEventListener('message', (event) => {
  if (event?.data?.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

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
            .filter(
              (key) =>
                (key.startsWith('made3d-studio-') && key !== CACHE_NAME) ||
                key.startsWith('workbox-') ||
                key.startsWith('vite-pwa-')
            )
            .map((key) => caches.delete(key))
        )
      )
      .then(() => self.clients.claim())
  );
});

async function cacheResponseSafely(request, response, url) {
  if (
    !response ||
    !response.ok ||
    (response.type !== 'basic' && response.type !== 'cors')
  ) {
    return;
  }
  const copy = response.clone();
  const isHtmlNav =
    request.mode === 'navigate' ||
    url.pathname === '/' ||
    url.pathname.endsWith('.html');
  const canonicalCopy = isHtmlNav && url.search ? response.clone() : null;

  try {
    const cache = await caches.open(CACHE_NAME);
    await cache.put(request, copy);
    if (canonicalCopy) {
      await cache.put(url.origin + url.pathname, canonicalCopy);
    }
  } catch {
    // Ignore cache quota / opaque errors
  }
}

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
  // con respaldo seguro ante redirecciones y modo sin conexión.
  event.respondWith(
    (async () => {
      try {
        const response = await fetch(networkRequest);
        if (!isPreloadReq) {
          void cacheResponseSafely(request, response, url);
        }

        if (request.mode === 'navigate' && response.redirected) {
          if (response.url && response.url !== request.url) {
            return Response.redirect(response.url, 302);
          }
          return new Response(response.body, {
            status: response.status,
            statusText: response.statusText,
            headers: response.headers,
          });
        }

        return response;
      } catch {
        if (request.mode === 'navigate') {
          try {
            return await fetch(request);
          } catch {
            // Fall through to offline cache
          }
        }
        try {
          const cache = await caches.open(CACHE_NAME);
          if (request.mode === 'navigate') {
            return (
              (await cache.match(request, { ignoreSearch: true })) ||
              (await cache.match(new URL('./index.html', self.location.href).href)) ||
              Response.error()
            );
          }
          return (
            (await cache.match(request, { ignoreSearch: isPreloadReq })) ||
            Response.error()
          );
        } catch {
          return Response.error();
        }
      }
    })()
  );
});
