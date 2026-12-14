/*
 * VeganCheck – Service Worker
 * - App-Shell: beim Installieren cachen, danach network-first (Updates kommen sofort an,
 *   offline wird aus dem Cache geliefert)
 * - Open Food Facts / Open Beauty Facts API: network-first, Fallback Cache
 * - Produktbilder, Schriften, ZXing-Bibliothek: cache-first (begrenzt)
 */
'use strict';

var VERSION = 'v1.4.1';
var SHELL_CACHE = 'vc-shell-' + VERSION;
var API_CACHE = 'vc-api-v1';
var ASSET_CACHE = 'vc-assets-v1';
var IMG_CACHE = 'vc-img-v1';
// BLS-Daten: eigener Cache mit Versionsschlüssel – bei neuen Daten BLS_VERSION erhöhen
var BLS_VERSION = 'bls-4.0-1';
var DATA_CACHE = 'vc-data-' + BLS_VERSION;
var BLS_FILES = ['./data/bls.json', './data/bls-meta.json']; // bls.sample.json ist nur für die Entwicklung (nicht im Auslieferungspaket)
// Tierversuche-Daten: im Daten-Cache, stale-while-revalidate (Liste wird öfter aktualisiert)
var CF_FILES = ['./data/cruelty-free.json', './data/cruelty-free-meta.json', './data/cruelty-free-peta.json'];

var SHELL = [
  './',
  './index.html',
  './style.css',
  './app.js',
  './vegan-engine.js',
  './health-engine.js',
  './bls-engine.js',
  './sources.js',
  './cf-engine.js',
  './manifest.webmanifest',
  './icons/icon.svg',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-512.png',
  './icons/apple-touch-icon.png'
];
var ZXING_URL = 'https://cdn.jsdelivr.net/npm/@zxing/library@0.21.3/umd/index.min.js';

self.addEventListener('install', function (event) {
  event.waitUntil(
    caches.open(SHELL_CACHE).then(function (cache) {
      // Einzeln cachen: eine fehlende Datei (z. B. vegan-engine.js) bricht nicht alles ab
      return Promise.all(SHELL.map(function (url) {
        return cache.add(new Request(url, { cache: 'reload' })).catch(function () { /* ignorieren */ });
      }));
    }).then(function () {
      // ZXing für Offline-Scans vorab laden (optional)
      return caches.open(ASSET_CACHE).then(function (c) {
        return c.add(new Request(ZXING_URL, { mode: 'cors' })).catch(function () { /* ignorieren */ });
      });
    }).then(function () {
      // BLS-Daten für die Offline-Suche (optional, falls vorhanden)
      return caches.open(DATA_CACHE).then(function (c) {
        return Promise.all(BLS_FILES.concat(CF_FILES).map(function (u) { return c.add(new Request(u, { cache: 'reload' })).catch(function () { /* ignorieren */ }); }));
      });
    }).then(function () { return self.skipWaiting(); })
  );
});

self.addEventListener('activate', function (event) {
  var keep = [SHELL_CACHE, API_CACHE, ASSET_CACHE, IMG_CACHE, DATA_CACHE];
  event.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(keys.map(function (k) {
        if (keep.indexOf(k) === -1) return caches.delete(k);
      }));
    }).then(function () { return self.clients.claim(); })
  );
});

function isApi(url) {
  // nur die Open-Food-Facts-Familie; USDA/UPCitemdb werden bewusst NICHT gecacht
  return /(^|\.)open(food|beauty|petfood|products)facts\.(org|net)$/.test(url.hostname) && url.pathname.indexOf('/api/') === 0;
}
function isImage(url, req) {
  return /^images\.open(food|beauty|petfood|products)facts\.(org|net)$/.test(url.hostname) ||
    /^static\.open(food|beauty|petfood|products)facts\.(org|net)$/.test(url.hostname) ||
    req.destination === 'image' && url.origin !== self.location.origin;
}
function isAsset(url) {
  return url.hostname === 'fonts.googleapis.com' || url.hostname === 'fonts.gstatic.com' || url.hostname === 'cdn.jsdelivr.net';
}

function trimCache(name, max) {
  return caches.open(name).then(function (cache) {
    return cache.keys().then(function (keys) {
      if (keys.length <= max) return;
      return Promise.all(keys.slice(0, keys.length - max).map(function (k) { return cache.delete(k); }));
    });
  });
}

function networkFirst(req, cacheName, opts) {
  opts = opts || {};
  return fetch(req).then(function (res) {
    if (res && (res.ok || res.status === 404)) {
      var copy = res.clone();
      caches.open(cacheName).then(function (c) {
        c.put(opts.cacheKey || req, copy);
        if (opts.max) trimCache(cacheName, opts.max);
      });
    }
    return res;
  }).catch(function (err) {
    return caches.match(opts.cacheKey || req, { ignoreSearch: !!opts.ignoreSearch }).then(function (hit) {
      if (hit) return hit;
      if (opts.fallback) return caches.match(opts.fallback);
      throw err;
    });
  });
}

function cacheFirst(req, cacheName, max) {
  return caches.match(req).then(function (hit) {
    if (hit) return hit;
    return fetch(req).then(function (res) {
      // opake Antworten (Bilder ohne CORS) sind ok
      if (res && (res.ok || res.type === 'opaque')) {
        var copy = res.clone();
        caches.open(cacheName).then(function (c) {
          c.put(req, copy);
          if (max) trimCache(cacheName, max);
        });
      }
      return res;
    });
  });
}

function staleWhileRevalidate(event, req, cacheName) {
  return caches.open(cacheName).then(function (cache) {
    return cache.match(req).then(function (hit) {
      var net = fetch(req).then(function (res) {
        if (res && res.ok) cache.put(req, res.clone());
        return res;
      });
      if (hit) { event.waitUntil(net.catch(function () {})); return hit; }
      return net;
    });
  });
}

self.addEventListener('fetch', function (event) {
  var req = event.request;
  if (req.method !== 'GET') return;
  var url;
  try { url = new URL(req.url); } catch (e) { return; }

  // Navigation (index.html) – network-first mit Offline-Fallback
  if (req.mode === 'navigate' && url.origin === self.location.origin) {
    event.respondWith(networkFirst(req, SHELL_CACHE, { cacheKey: './index.html', fallback: './index.html' }));
    return;
  }
  // BLS-Daten: cache-first (große Datei, ändert sich nur mit neuer Version)
  if (url.origin === self.location.origin && /\/data\/bls(\.sample)?\.json$/.test(url.pathname)) {
    event.respondWith(cacheFirst(req, DATA_CACHE));
    return;
  }
  if (url.origin === self.location.origin && /\/data\/cruelty-free(-meta|-peta)?\.json$/.test(url.pathname)) {
    event.respondWith(staleWhileRevalidate(event, req, DATA_CACHE));
    return;
  }
  // Eigene Dateien
  if (url.origin === self.location.origin) {
    event.respondWith(networkFirst(req, SHELL_CACHE, { ignoreSearch: true }));
    return;
  }
  // Produkt-API
  if (isApi(url)) {
    event.respondWith(networkFirst(req, API_CACHE, { max: 200 }));
    return;
  }
  if (isAsset(url)) {
    event.respondWith(cacheFirst(req, ASSET_CACHE, 40));
    return;
  }
  if (isImage(url, req)) {
    event.respondWith(cacheFirst(req, IMG_CACHE, 120));
    return;
  }
  // alles andere: Browser-Standard
});
