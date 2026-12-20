'use strict';
const CACHE = 'prototype-card-shell-v8';
const SHELL = ['/pwa/', '/pwa/app.mjs', '/pwa/store.mjs', '/pwa/style.css', '/pwa/manifest.webmanifest', '/pwa/icon-192.png', '/pwa/icon-512.png', '/pwa/icon-180.png'];
self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(SHELL.map(url => new Request(url, { cache: 'reload', credentials: 'same-origin' })))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(key => key.startsWith('prototype-card-shell-') && key !== CACHE).map(key => caches.delete(key)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', event => {
  const request = event.request, url = new URL(request.url);
  // Never cache API responses, action tokens, query strings or authenticated requests.
  if (request.method !== 'GET' || url.origin !== self.location.origin || url.search || request.headers.has('authorization')) return;
  const navigation = request.mode === 'navigate' && ['/pwa/', '/pwa/action'].includes(url.pathname);
  const shellPath = navigation ? '/pwa/' : url.pathname;
  if (!SHELL.includes(shellPath)) return;
  event.respondWith(caches.open(CACHE).then(async cache => {
    const saved = await cache.match(shellPath);
    if (saved) return saved;
    // Only the listed static shell is cached. Credentials allow the preview gate.
    const response = await fetch(new Request(shellPath, { credentials: 'same-origin', cache: 'no-store' }));
    if (response.ok) await cache.put(shellPath, response.clone());
    return response;
  }));
});
