import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { defineConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_ICON_FILES = [
  'icon.svg',
  'apple-touch-icon.png',
  'pwa-192x192.png',
  'pwa-512x512.png',
  'pwa-maskable-512x512.png',
];

function getIconMimeType(filename) {
  if (filename.endsWith('.svg')) return 'image/svg+xml; charset=utf-8';
  if (filename.endsWith('.png')) return 'image/png';
  return 'application/octet-stream';
}

export default defineConfig(() => {
  return {
    base: './',
    publicDir: false,
    plugins: [
      {
        name: 'made3d-public-icons',
        configureServer(server) {
          server.middlewares.use((req, res, next) => {
            if ((req.method !== 'GET' && req.method !== 'HEAD') || !req.url) {
              next();
              return;
            }
            const [pathname] = req.url.split('?');
            const cleanPath = String(pathname || '').replace(/^\/+/, '');
            const iconName = cleanPath.startsWith('public/')
              ? cleanPath.slice('public/'.length)
              : cleanPath;
            if (!PUBLIC_ICON_FILES.includes(iconName)) {
              next();
              return;
            }
            const filePath = path.resolve(__dirname, 'public', iconName);
            if (!fs.existsSync(filePath)) {
              next();
              return;
            }
            res.statusCode = 200;
            res.setHeader('Content-Type', getIconMimeType(iconName));
            res.setHeader('Cache-Control', 'no-cache');
            if (req.method === 'HEAD') {
              res.end();
              return;
            }
            res.end(fs.readFileSync(filePath));
          });
        },
        generateBundle() {
          for (const iconName of PUBLIC_ICON_FILES) {
            const filePath = path.resolve(__dirname, 'public', iconName);
            if (!fs.existsSync(filePath)) continue;
            this.emitFile({
              type: 'asset',
              fileName: `public/${iconName}`,
              source: fs.readFileSync(filePath),
            });
          }
        },
      },
      {
        name: 'made3d-dev-css-mime-guard',
        apply: 'serve',
        configureServer(server) {
          server.middlewares.use((req, _res, next) => {
            if ((req.method === 'GET' || req.method === 'HEAD') && req.url) {
              const [pathname, rawQuery = ''] = req.url.split('?');
              if (
                pathname &&
                pathname.toLowerCase().endsWith('.css') &&
                !pathname.includes('/@') &&
                req.headers['sec-fetch-dest'] !== 'script' &&
                !/(?:^|&)import(?:=|&|$)/.test(rawQuery)
              ) {
                const accept = String(req.headers.accept || '');
                if (!accept.includes('text/css')) {
                  req.headers.accept = accept ? `text/css,${accept}` : 'text/css,*/*;q=0.1';
                }
              }
            }
            next();
          });
        },
      },
      {
        name: 'made3d-vite-manifest-dedupe',
        apply: 'build',
        enforce: 'pre',
        transformIndexHtml: {
          order: 'pre',
          handler(html) {
            return html.replace(/^\s*<link\s+rel=["']manifest["'][^>]*>\s*\r?\n?/gim, '');
          },
        },
      },
      VitePWA({
        registerType: 'autoUpdate',
        injectRegister: false,
        filename: 'sw.js',
        manifestFilename: 'manifest.json',
        includeAssets: [],
        manifest: {
          id: './',
          name: 'Made3D Studio Beta',
          short_name: 'Made3D Beta',
          description:
            'Estudio 3D interactivo WebGL2 y WebGPU con modelado, esculpido, animación y exportación.',
          theme_color: '#0d0e12',
          background_color: '#0d0e12',
          display: 'standalone',
          display_override: ['standalone'],
          orientation: 'any',
          start_url: './',
          scope: './',
          lang: 'es',
          icons: [
            {
              src: 'public/pwa-192x192.png',
              sizes: '192x192',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: 'public/pwa-512x512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: 'public/pwa-maskable-512x512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'maskable',
            },
          ],
        },
        workbox: {
          globPatterns: ['**/*.{js,css,html,ico,png,svg,woff,woff2,wasm}'],
          globIgnores: ['sw.js', 'workbox-*.js', 'public/pwa-*.png'],
          maximumFileSizeToCacheInBytes: 6 * 1024 * 1024,
          navigateFallback: 'index.html',
          navigateFallbackDenylist: [
            /\.(?:js|css|wasm|png|svg|ico|json|map|txt)$/i,
            /(?:^|\/)(?:studio|settings)\.html(?:$|[?#])/i,
            /\/__/,
          ],
          skipWaiting: true,
          clientsClaim: true,
          ignoreURLParametersMatching: [
            /^project$/,
            /^preload$/,
            /^made3d_preload$/,
            /^layoutEditor$/,
            /^section$/,
            /^pref$/,
            /^editorMode$/,
            /^profileId$/,
            /^new$/,
            /^utm_/,
            /^fbclid$/,
            /^gclid$/,
            /^source$/,
            /^ref$/,
          ],
          cleanupOutdatedCaches: true,
          runtimeCaching: [
            {
              urlPattern: ({ request, sameOrigin }) =>
                sameOrigin && request.mode === 'navigate',
              handler: 'NetworkFirst',
              options: {
                cacheName: 'made3d-pages-cache',
                networkTimeoutSeconds: 3,
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
            {
              urlPattern: ({ request, sameOrigin }) =>
                sameOrigin && request.mode !== 'navigate',
              handler: 'StaleWhileRevalidate',
              options: {
                cacheName: 'made3d-assets-cache',
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
            {
              urlPattern: /^https:\/\/fonts\.googleapis\.com\/.*/i,
              handler: 'StaleWhileRevalidate',
              options: {
                cacheName: 'google-fonts-cache',
                expiration: {
                  maxEntries: 10,
                  maxAgeSeconds: 60 * 60 * 24 * 365,
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
            {
              urlPattern: /^https:\/\/fonts\.gstatic\.com\/.*/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'gstatic-fonts-cache',
                expiration: {
                  maxEntries: 10,
                  maxAgeSeconds: 60 * 60 * 24 * 365,
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
          ],
        },
        devOptions: {
          enabled: false,
          type: 'module',
          navigateFallback: undefined,
        },
      }),
    ],
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    build: {
      rollupOptions: {
        input: {
          main: path.resolve(__dirname, 'index.html'),
          studio: path.resolve(__dirname, 'studio.html'),
          settings: path.resolve(__dirname, 'settings.html'),
        },
      },
    },
    server: {
      host: '0.0.0.0',
      port: 3000,
      allowedHosts: true,
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
