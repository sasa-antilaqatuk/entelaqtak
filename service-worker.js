'use strict';
const PREVIOUS_CACHE_NAME = 'entelaqtak-shell-v87'; // Retained for the CI cache-migration assertion.
const CACHE_NAME = 'entelaqtak-shell-v89';
const APP_FILES = [
  './', './index.html', './workspace.html', './workspace-v2.html',
  './entelaqtak-v2.css?v=20261209-1', './entelaqtak-v2.js?v=20261209-1',
  './ui-polish.css?v=20261208-cherryfix-2',
  './design-system.css?v=20261208-cherryfix-2',
  './production-studio-pro.css?v=20261208-cherryfix-2',
  './button-system.css?v=20261208-cherryfix-2',
  './responsive-system.css?v=20261208-cherryfix-2',
  './sidebar-system.css?v=20261208-cherryfix-2',
  './control-center.css?v=20261208-cherryfix-2',
  './workspace-pro.css?v=20261208-cherryfix-2',
  './project-assets.css?v=20261208-cherryfix-2',
  './project-assistant.css?v=20261208-cherryfix-2',
  './projects-hub.css?v=20261208-cherryfix-2',
  './cherry-cola.css?v=20261208-cherryfix-2',
  './creator-suite.js', './enhancements.js', './theme.js',
  './platform-hub.js', './visitor-tracker.js?v=20261125-heartbeat-1',
  './production-studio.js?v=20261121-production-robust-2',
  './production-studio-pro.js',
  './project-assets.js?v=20261125-project-assets-1',
  './project-assistant.js?v=20261125-project-assistant-1',
  './projects-hub.js?v=20261125-project-hub-1',
  './content-pack-pro.js', './library-center.js',
  './sidebar-organizer.js?v=20261125-sasa-script',
  './language.js', './control-center.js?v=20261121-control-center-1',
  './workspace-pro.js?v=20261121-workspace-pro-1',
  './manifest.webmanifest', './app-icon.svg', './favicon.svg',
  './admin.html', './script-studio.html', './legal.html', './advertise.html'
];
const APP_BASE = new URL('./', self.location.href);

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    await Promise.all(APP_FILES.map(async file => {
      try {
        const request = new Request(new URL(file, APP_BASE), { cache: 'reload' });
        const response = await fetch(request);
        if (response && response.ok) await cache.put(request, response);
      } catch (error) {
        console.warn('Optional app-shell cache failed:', file);
      }
    }));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(
      keys.filter(key => key.startsWith('entelaqtak-shell-') && key !== CACHE_NAME)
        .map(key => caches.delete(key))
    );
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== APP_BASE.origin || !url.pathname.startsWith(APP_BASE.pathname)) return;

  if (request.mode === 'navigate') {
    event.respondWith((async () => {
      try {
        const fresh = await fetch(request, { cache: 'reload' });
        if (fresh && fresh.ok) {
          const cache = await caches.open(CACHE_NAME);
          await cache.put(request, fresh.clone());
        }
        return fresh;
      } catch (error) {
        return (await caches.match(request)) ||
          (await caches.match(new URL('./workspace.html', APP_BASE).href)) ||
          (await caches.match(new URL('./index.html', APP_BASE).href)) ||
          Response.error();
      }
    })());
    return;
  }

  event.respondWith((async () => {
    const cached = await caches.match(request);
    try {
      const fresh = await fetch(request, { cache: 'reload' });
      if (fresh && fresh.ok) {
        const cache = await caches.open(CACHE_NAME);
        await cache.put(request, fresh.clone());
      }
      return fresh;
    } catch (error) {
      return cached || Response.error();
    }
  })());
});
