/**
 * Havenvi — Service Worker v9
 * ============================
 * iOS/WebKit fix définitif :
 *   Les requêtes de NAVIGATION (mode=navigate) ne sont PAS interceptées.
 *   Le navigateur gère lui-même le HTML via son cache HTTP (Cache-Control: no-cache).
 *   En mode offline, le navigateur sert la copie en cache HTTP — sans aucune
 *   intervention du SW qui provoque "Response served by service worker has redirections".
 *
 *   v9 : suppression totale des appels externes (ex Google Fonts) — l'app
 *   n'effectue plus aucune requête réseau vers un domaine tiers. Confort RGPD :
 *   aucune IP transmise à un tiers.
 *
 *   Le SW gère uniquement :
 *   - Assets statiques (icon, manifest)
 *   - Autres ressources GET (network-first avec fallback)
 */

const VERSION = 'havenvi-v9';
const RUNTIME = 'havenvi-runtime-v9';
const ASSETS  = 'havenvi-assets-v9';

// ── Install : pré-cache les assets statiques (pas le HTML) ───────────────
self.addEventListener('install', e => {
  e.waitUntil(
    caches.open(ASSETS).then(async cache => {
      await Promise.allSettled(
        ['/icon.png', '/manifest.json'].map(url =>
          cache.add(url).catch(err => console.warn('[SW] Cache miss:', url, err))
        )
      );
    }).then(() => self.skipWaiting())
  );
});

// ── Activate : purge les anciens caches ──────────────────────────────────
self.addEventListener('activate', e => {
  const keep = [ASSETS, RUNTIME];
  e.waitUntil(
    caches.keys()
      .then(keys => Promise.all(
        keys.filter(k => !keep.includes(k)).map(k => caches.delete(k))
      ))
      .then(() => self.clients.claim())
  );
});

// ── Helpers ───────────────────────────────────────────────────────────────
function isCacheable(res) {
  return res && res.ok && !res.redirected;
}

// ── Fetch ─────────────────────────────────────────────────────────────────
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET') return;
  const url = new URL(e.request.url);
  if (!url.protocol.startsWith('http')) return;

  // ── NAVIGATION : NE PAS INTERCEPTER ──────────────────────────────────
  // Le navigateur gère le HTML lui-même via son cache HTTP.
  // Évite définitivement "Response served by service worker has redirections"
  // sur Safari/WebKit iOS.
  if (e.request.mode === 'navigate') return;

  // ── Assets statiques (icon, manifest) → Cache-first ───────────────────
  if (['/icon.png', '/manifest.json'].includes(url.pathname)) {
    e.respondWith(
      caches.match(e.request).then(cached => {
        if (cached) return cached;
        return fetch(e.request).then(res => {
          if (isCacheable(res)) caches.open(ASSETS).then(c => c.put(e.request, res.clone()));
          return res;
        });
      })
    );
    return;
  }

  // ── Tout le reste → Network-first avec fallback cache ─────────────────
  e.respondWith(
    fetch(e.request)
      .then(res => {
        if (isCacheable(res)) caches.open(RUNTIME).then(c => c.put(e.request, res.clone()));
        return res;
      })
      .catch(() => caches.match(e.request))
  );
});

// ── Notifications planifiées ──────────────────────────────────────────────
let _scheduleCache = [];
let _timers = [];

function clearTimers() { _timers.forEach(id => clearTimeout(id)); _timers = []; }

function applySchedule(notifs) {
  clearTimers();
  _scheduleCache = notifs || [];
  const now = Date.now();
  _scheduleCache.forEach(n => {
    const delay = n.fireAt - now;
    if (delay < -30000 || delay > 86_400_000) return;
    if (delay <= 0) { self.registration.showNotification(n.title, buildNotifOpts(n)); return; }
    _timers.push(setTimeout(() => self.registration.showNotification(n.title, buildNotifOpts(n)), delay));
  });
}

function buildNotifOpts(n) {
  return { body: n.body || '', icon: '/icon.png', badge: '/icon.png',
           tag: n.tag || n.title, renotify: false, data: { url: '/' } };
}

self.addEventListener('message', e => {
  if (!e.data) return;
  if (e.data.type === 'SCHEDULE') { applySchedule(e.data.notifs); e.source?.postMessage({ type: 'SCHEDULE_ACK', count: _timers.length }); }
  if (e.data.type === 'GET_SCHEDULE') { e.source?.postMessage({ type: 'SCHEDULE_DATA', notifs: _scheduleCache }); }
  if (e.data.type === 'PING') { e.source?.postMessage({ type: 'PONG' }); }
});

self.addEventListener('notificationclick', e => {
  e.notification.close();
  const target = e.notification.data?.url || '/';
  e.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(clients => {
      const existing = clients.find(c => c.url.includes(self.location.origin));
      if (existing) return existing.focus();
      return self.clients.openWindow(target);
    })
  );
});
