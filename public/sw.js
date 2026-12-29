'use strict';

// Service worker: keeps a copy of the app shell on the phone so a sleeping
// free host can never turn the first open into a hosting error page. The shell
// is served from cache in milliseconds and the app then retries /api/state
// until the instance is awake. Scores are never cached here: /api/* always
// goes to the network, so nothing stale can be shown as a live result.

const VERSION = 'match-shell-v1';
const SHELL = ['/index.html', '/app.js', '/styles.css', '/favicon.svg'];
const NAV_TIMEOUT_MS = 3000;

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(VERSION)
      .then((cache) => cache.addAll(SHELL))
      .catch(() => {})
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  // Never cache the scores. Every number on screen must come from the network.
  if (url.pathname.startsWith('/api/')) return;

  if (req.mode === 'navigate') {
    event.respondWith(navigation(req));
    return;
  }
  event.respondWith(asset(req));
});

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function navigation(req) {
  const cache = await caches.open(VERSION);
  const cached = await cache.match('/index.html');
  if (!cached) return fetch(req); // very first visit: nothing to fall back to

  const network = fetch(req, { cache: 'no-store' })
    .then((res) => {
      if (res && res.ok) {
        cache.put('/index.html', res.clone()).catch(() => {});
        return res;
      }
      return null;
    })
    .catch(() => null);

  const raced = await Promise.race([network, sleep(NAV_TIMEOUT_MS).then(() => null)]);
  return raced || cached;
}

async function asset(req) {
  const cache = await caches.open(VERSION);
  const cached = await cache.match(req);
  const network = fetch(req)
    .then((res) => {
      if (res && res.ok) cache.put(req, res.clone()).catch(() => {});
      return res;
    })
    .catch(() => null);
  if (cached) return cached;
  const res = await network;
  return res || new Response('', { status: 504 });
}
