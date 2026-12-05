/* ROTINI service worker
   Version: rotini-v6 (2026-12-05) - offline hardening + safe cache lifecycle + self-heal

   Rules this file must keep:
   1) Cache names carry the "rotini-" prefix. This worker only reads, writes or deletes
      caches with that prefix. Every other app's cache on this origin is left untouched.
   2) It only handles requests inside this app's scope (/rotini-app/).
   3) Every fetch path resolves to a real Response. The last resort is an offline page,
      never null/undefined (that aborts the request with "Returned response is null").
   4) Core files must all cache, otherwise the new version is not adopted. Optional files
      are best effort and never sink the install.
   5) The previous cache is NOT deleted by the activation that installs this version.
      It is removed only after this version is proven complete and has served the app.
*/
const PREFIX = 'rotini-';
const VERSION = 'rotini-v6';

let SCOPE_URL;
try { SCOPE_URL = new URL(self.registration.scope); }
catch (_) { SCOPE_URL = new URL('./', self.location.href); }

const BASE_PATH = SCOPE_URL.pathname;                  // "/rotini-app/"
const ROOT_HREF = new URL('./', SCOPE_URL).href;
const INDEX_HREF = new URL('index.html', SCOPE_URL).href;

// Without these the app cannot run at all.
const CORE = ['index.html', 'style.css', 'app.js'];
// Nice to have; a failure here must not block anything.
const OPTIONAL = ['manifest.webmanifest', 'icon-192.png', 'icon-512.png', 'apple-touch-icon.png'];

const abs = (p) => new URL(p, SCOPE_URL).href;

/* ---------- helpers ---------- */

async function openCache(name) {
  try { return await caches.open(name || VERSION); } catch (_) { return null; }
}

async function putSafe(cache, key, res) {
  if (!cache || !res) return false;
  try { await cache.put(key, res); return true; } catch (_) { return false; }
}

async function matchUrl(cache, href) {
  if (!cache || !href) return null;
  try {
    const r = await cache.match(href, { ignoreSearch: true });
    if (r) return r;
  } catch (_) {}
  try {
    const r = await cache.match(new Request(href), { ignoreSearch: true });
    if (r) return r;
  } catch (_) {}
  return null;
}

// Bypass the HTTP cache: GitHub Pages caches for 10 minutes, and a stale copy here
// would freeze old app files into the offline cache.
function freshInput(href) {
  try { return new Request(href, { cache: 'reload' }); } catch (_) { return href; }
}

async function fetchAndStore(cache, href) {
  if (!cache) return false;
  try {
    const res = await fetch(freshInput(href));
    if (res && res.ok) return await putSafe(cache, href, res);
  } catch (_) {}
  try {
    const res = await fetch(href);
    if (res && res.ok) return await putSafe(cache, href, res);
  } catch (_) {}
  return false;
}

function fetchWithTimeout(input, ms) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (!settled) { settled = true; reject(new Error('timeout')); }
    }, ms);
    fetch(input).then((res) => {
      if (!settled) { settled = true; clearTimeout(timer); resolve(res); }
    }).catch((err) => {
      if (!settled) { settled = true; clearTimeout(timer); reject(err); }
    });
  });
}

async function isComplete(cache) {
  if (!cache) return false;
  for (const f of CORE) {
    if (!(await matchUrl(cache, abs(f)))) return false;
  }
  return true;
}

// The shell lives under both "/rotini-app/" and "/rotini-app/index.html".
async function ensureShellKeys(cache) {
  const idx = await matchUrl(cache, INDEX_HREF);
  const root = await matchUrl(cache, ROOT_HREF);
  if (idx && !root) await putSafe(cache, ROOT_HREF, idx.clone());
  if (root && !idx) await putSafe(cache, INDEX_HREF, root.clone());
}

let cleanupDone = false;

// Remove older "rotini-*" caches, but only once this version is complete and has
// already served the app. Nothing outside the "rotini-" prefix is ever touched.
// servedFromCurrent must be true: the page has to have come out of THIS version's
// cache. A Response existing is not proof on its own, because an older cache of
// this app can serve the shell during the overlap window.
async function cleanupOldCaches(servedFromCurrent) {
  if (cleanupDone) return false;
  if (servedFromCurrent !== true) return false;
  try {
    const cache = await openCache(VERSION);
    if (!(await isComplete(cache))) return false;
    const keys = await caches.keys();
    const old = keys.filter((k) => k.indexOf(PREFIX) === 0 && k !== VERSION);
    await Promise.all(old.map((k) => caches.delete(k)));
    cleanupDone = true;
    return true;
  } catch (_) {
    return false;
  }
}

let healing = false;

// Self-heal: iOS can drop cached data, another app's older worker can wipe this
// cache, and an interrupted install can leave it half filled. On the next online
// load we quietly re-download whatever is missing. Never touches user data.
async function healIfNeeded() {
  if (healing) return;
  healing = true;
  try {
    const cache = await openCache(VERSION);
    if (!cache) return;
    for (const f of CORE) {
      if (!(await matchUrl(cache, abs(f)))) await fetchAndStore(cache, abs(f));
    }
    for (const f of OPTIONAL) {
      if (!(await matchUrl(cache, abs(f)))) {
        try { await fetchAndStore(cache, abs(f)); } catch (_) {}
      }
    }
    await ensureShellKeys(cache);
  } catch (_) {
  } finally {
    healing = false;
  }
}

// Answers where a shell response came from, so the caller never has to guess:
//   { res, source: 'current' }  -> served by this version's own cache
//   { res, source: '<name>' }   -> served by an older cache of this app
//   { res: null, source: null } -> nothing cached
async function matchShell(cache, req) {
  const order = [req && req.url, ROOT_HREF, INDEX_HREF];
  for (const href of order) {
    const hit = await matchUrl(cache, href);
    if (hit) return { res: hit, source: 'current' };
  }
  // Still inside the overlap window: an older cache of this app can serve the shell.
  try {
    const keys = (await caches.keys()).filter((k) => k.indexOf(PREFIX) === 0 && k !== VERSION);
    for (const k of keys) {
      const c = await caches.open(k);
      const hit = (await matchUrl(c, ROOT_HREF)) || (await matchUrl(c, INDEX_HREF));
      if (hit) return { res: hit, source: k };
    }
  } catch (_) {}
  return { res: null, source: null };
}

function offlinePage() {
  const html = '<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width,initial-scale=1">' +
    '<title>روتيني - غير متصل</title></head>' +
    '<body style="margin:0;background:#0b0b0c;color:#eee;font-family:system-ui,-apple-system,sans-serif;' +
    'display:flex;align-items:center;justify-content:center;min-height:100vh;text-align:center">' +
    '<div style="padding:24px;max-width:420px">' +
    '<h1 style="font-size:20px;margin:0 0 12px">روتيني</h1>' +
    '<p style="line-height:1.7;color:#bbb">النسخة المحفوظة على الجهاز غير مكتملة، والتطبيق مش متصل بالإنترنت دلوقتي. ' +
    'افتح التطبيق مرة واحدة والنت شغال، وبعدها هيشتغل بدون نت.</p>' +
    '<button onclick="location.reload()" style="margin-top:16px;padding:10px 18px;border-radius:10px;' +
    'border:1px solid #444;background:#1a1a1d;color:#eee;font-size:15px">إعادة المحاولة</button>' +
    '</div></body></html>';
  return new Response(html, {
    status: 200,
    headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' }
  });
}

/* ---------- lifecycle ---------- */

self.addEventListener('install', (e) => {
  e.waitUntil((async () => {
    const cache = await openCache(VERSION);
    // Core first: if any of them fails, this install fails and the running version
    // stays in place instead of being replaced by a broken one.
    for (const f of CORE) {
      const ok = await fetchAndStore(cache, abs(f));
      if (!ok) throw new Error('core file failed to cache: ' + f);
    }
    await ensureShellKeys(cache);
    // Optional: best effort, never blocks adoption.
    for (const f of OPTIONAL) {
      try { await fetchAndStore(cache, abs(f)); } catch (_) {}
    }
    try { await fetchAndStore(cache, ROOT_HREF); } catch (_) {}
    await ensureShellKeys(cache);
    try { await self.skipWaiting(); } catch (_) {}
  })());
});

self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    // Deliberately does NOT delete the previous cache: it stays as a safety net
    // until this version is verified complete and has served the app at least once.
    try {
      const cache = await openCache(VERSION);
      if (!(await isComplete(cache))) await healIfNeeded();
    } catch (_) {}
    try { await self.clients.claim(); } catch (_) {}
  })());
});

/* ---------- fetch ---------- */

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (!req || req.method !== 'GET') return;

  let url;
  try { url = new URL(req.url); } catch (_) { return; }

  // Other origins and other apps on this origin are not ours to handle.
  if (url.origin !== SCOPE_URL.origin) return;
  if (url.pathname.indexOf(BASE_PATH) !== 0) return;
  if (req.headers && req.headers.get('range')) return;

  const isDocument = req.mode === 'navigate' || req.destination === 'document';
  e.respondWith(isDocument ? handleDocument(req) : handleAsset(req));
});

async function handleDocument(req) {
  try {
    const cache = await openCache(VERSION);
    const found = await matchShell(cache, req);
    if (found.res) {
      if (found.source === 'current') {
        // Served out of this version's own cache: that is the proof cleanup needs.
        if (!(await isComplete(cache))) healIfNeeded();
        cleanupOldCaches(true);
      } else {
        // Served by an older cache of this app. Keep it as the safety net and only
        // top up this version's cache in the background; nothing gets deleted.
        healIfNeeded();
      }
      return found.res;
    }

    const res = await fetchWithTimeout(freshInput(req.url), 8000);
    if (res && res.ok) {
      await putSafe(cache, ROOT_HREF, res.clone());
      await ensureShellKeys(cache);
      return res;
    }
    if (res) return res;
  } catch (_) {}

  return offlinePage();
}

async function handleAsset(req) {
  try {
    const cache = await openCache(VERSION);
    const hit = await matchUrl(cache, req.url);
    if (hit) return hit;

    const res = await fetch(req);
    if (res) {
      if (res.ok && res.type === 'basic') putSafe(cache, req.url, res.clone());
      return res;
    }
  } catch (_) {}

  // Offline and not cached: still a real Response, never null.
  return new Response('', { status: 504, statusText: 'Offline' });
}
