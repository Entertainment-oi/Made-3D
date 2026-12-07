const CACHE_NAME = 'made3d-studio-static-v18';

const CORE_PRECACHE_ASSETS = [
  './',
  './index.html',
  './studio.html',
  './settings.html',
  './manifest.json',
  './public/icon.svg',
  './public/apple-touch-icon.png',
  './public/pwa-192x192.png',
  './public/pwa-512x512.png',
  './public/pwa-maskable-512x512.png',
  './pages/projects.css',
  './pages/settings.css',
  './pages/style.css',
  './styles/base.css',
  './styles/tools-bars.css',
  './styles/dock-and-popovers.css',
  './styles/animation-and-modals.css',
  './styles/layout-editor.css',
  './styles/mobile-landscape.css',
  './styles/web-controls.css',
  './pages/projects.js',
  './pages/app.js',
  './pages/settings.js',
  './made3d.module.js',
  './src/core/viewportCoords.js',
  './editor/settings/state.js',
  './editor/settings/preferences.js',
  './editor/settings/theme.js',
  './editor/settings/editorControls.js',
  './editor/settings/info.js',
  './editor/ui/safeArea.js',
  './editor/ui/pageTransition.js',
  './editor/ui/mobileLandscape.js',
  './editor/ui/pwa.js',
  './editor/ui/storagePrompt.js',
  './editor/ui/tutorial.js',
  './editor/ui/themePreferences.js',
  './editor/ui/layoutConfig.js',
  './editor/ui/scrollbars.js',
  './editor/ui/rangeControls.js',
  './editor/ui/webControls.js',
  './editor/ui/virtualKeyboard.js',
  './editor/media/chromaKey.js',
  './editor/media/videoSegments.js',
  './editor/media/videoRuntime.js',
  './editor/media/audioRuntime.js',
  './editor/media/audioExport.js',
  './editor/media/mediaModal.js',
];

function isCssPathname(pathname) {
  return typeof pathname === 'string' && pathname.toLowerCase().endsWith('.css');
}

function isStylesheetRequest(request, url) {
  if (request?.destination === 'style') return true;
  return isCssPathname(url?.pathname) && request?.destination !== 'script';
}

function buildNetworkHeaders(request, url) {
  const headers = new Headers();
  const accept = request?.headers?.get?.('accept');
  if (accept) {
    headers.set('accept', accept);
  }
  if (isStylesheetRequest(request, url)) {
    const currentAccept = headers.get('accept') || '';
    if (!currentAccept.includes('text/css')) {
      headers.set('accept', 'text/css,*/*;q=0.1');
    }
  } else if (request?.mode === 'navigate' && !headers.has('accept')) {
    headers.set('accept', 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8');
  }
  return headers;
}

function hasCompatibleMime(request, response, url) {
  const contentType = String(response?.headers?.get?.('content-type') || '').toLowerCase();
  if (!contentType) return true;
  if (isStylesheetRequest(request, url)) {
    return contentType.includes('text/css');
  }
  const pathname = String(url?.pathname || '').toLowerCase();
  if (pathname.endsWith('.js') || pathname.endsWith('.mjs')) {
    return contentType.includes('javascript') || contentType.includes('ecmascript');
  }
  if (pathname.endsWith('.wasm')) {
    return contentType.includes('wasm');
  }
  if (request?.mode === 'navigate' || pathname === '/' || pathname.endsWith('.html')) {
    return contentType.includes('text/html');
  }
  return true;
}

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
          CORE_PRECACHE_ASSETS.map(async (asset) => {
            const reqUrl = new URL(asset, self.location.href);
            const headers = new Headers();
            const isCss = isCssPathname(reqUrl.pathname);
            if (isCss) {
              headers.set('accept', 'text/css,*/*;q=0.1');
            } else if (reqUrl.pathname === '/' || reqUrl.pathname.endsWith('.html')) {
              headers.set('accept', 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8');
            }
            const req = new Request(reqUrl.href, {
              cache: 'reload',
              headers,
              credentials: 'same-origin',
            });
            const response = await fetch(req);
            if (
              response &&
              response.ok &&
              (response.type === 'basic' || response.type === 'cors') &&
              hasCompatibleMime({ destination: isCss ? 'style' : '', mode: '' }, response, reqUrl)
            ) {
              await cache.put(reqUrl.href, response);
            }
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
    (response.type !== 'basic' && response.type !== 'cors') ||
    !hasCompatibleMime(request, response, url)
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
  const isStyleReq = isStylesheetRequest(request, url);
  const networkHeaders = buildNetworkHeaders(request, url);
  const networkRequest =
    request.cache === 'only-if-cached'
      ? request
      : new Request(url.href, {
          method: 'GET',
          headers: networkHeaders,
          cache: 'no-store',
          credentials: 'same-origin',
          redirect: 'follow',
        });

  // Network-first sin caché HTTP obsoleta para mantener HTML, CSS y JS sincronizados,
  // con respaldo seguro ante redirecciones y modo sin conexión.
  event.respondWith(
    (async () => {
      try {
        let response = await fetch(networkRequest);
        if (isStyleReq && response && response.ok && !hasCompatibleMime(request, response, url)) {
          const directUrl = new URL(url.href);
          if (!directUrl.searchParams.has('direct')) {
            directUrl.searchParams.set('direct', '');
            const directResponse = await fetch(
              new Request(directUrl.href, {
                method: 'GET',
                headers: networkHeaders,
                cache: 'no-store',
                credentials: 'same-origin',
                redirect: 'follow',
              })
            );
            if (directResponse && directResponse.ok && hasCompatibleMime(request, directResponse, url)) {
              response = directResponse;
            }
          }
        }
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
          const cached = await cache.match(request, { ignoreSearch: isPreloadReq });
          if (cached && (!isStyleReq || hasCompatibleMime(request, cached, url))) {
            return cached;
          }
          return Response.error();
        } catch {
          return Response.error();
        }
      }
    })()
  );
});
