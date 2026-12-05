import path from 'path';
import { fileURLToPath } from 'url';
import { defineConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig(() => {
  return {
    base: './',
    plugins: [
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
        includeAssets: [
          'icon.svg',
          'apple-touch-icon.png',
          'pwa-192x192.png',
          'pwa-512x512.png',
          'pwa-maskable-512x512.png',
        ],
        manifest: {
          id: './',
          name: 'Made3D Studio Beta',
          short_name: 'Made3D Beta',
          description:
            'Estudio 3D interactivo WebGL2 y WebGPU con modelado, esculpido, animación y exportación.',
          theme_color: '#0d0e12',
          background_color: '#0d0e12',
          display: 'standalone',
          start_url: './',
          scope: './',
          lang: 'es',
          icons: [
            {
              src: 'pwa-192x192.png',
              sizes: '192x192',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: 'pwa-512x512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: 'pwa-maskable-512x512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'maskable',
            },
          ],
        },
        workbox: {
          globPatterns: ['**/*.{js,css,html,ico,png,svg,woff,woff2,wasm,json}'],
          maximumFileSizeToCacheInBytes: 6 * 1024 * 1024,
          navigateFallback: null,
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
          ],
          cleanupOutdatedCaches: true,
          runtimeCaching: [
            {
              urlPattern: /^https:\/\/fonts\.googleapis\.com\/.*/i,
              handler: 'CacheFirst',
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
