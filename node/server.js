import express from 'express';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { server as wisp } from '@mercuryworkshop/wisp-js/server';

const require = createRequire(import.meta.url);
const { scramjetPath } = require('@mercuryworkshop/scramjet/path');
const { uvPath } = require('@titaniumnetwork-dev/ultraviolet');
const { baremuxPath } = require('@mercuryworkshop/bare-mux/node');
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const nm = p => join(root, 'node_modules', p);

/* ---- omnibox APIs ------------------------------------------------------------
   /api/suggest proxies DuckDuckGo's autocomplete list. /api/linkcheck asks Nocturne's public
   link checker whether common school filters block a URL. Both answer JSON with CORS headers and
   keep short in-memory caches; failures return JSON errors so the browser can hide the UI quietly. */
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const OMNIBOX_CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type', 'Access-Control-Max-Age': '86400' };
const SUGGEST_TTL = 600 * 1000;
const LINKCHECK_TTL = 15 * 60 * 1000;
const LINKCHECK_BASES = ['https://lc.nocturne.lol/api/v1/linkcheck', 'https://nocturne.lol/api/v1/linkcheck'];
let linkcheckBase = 0;
const omniCache = new Map();
function cacheGet(key) {
  const hit = omniCache.get(key);
  if (!hit) return null;
  if (hit.exp <= Date.now()) { omniCache.delete(key); return null; }
  return hit.val;
}
function cacheSet(key, val, ttl) {
  if (omniCache.size >= 500) omniCache.delete(omniCache.keys().next().value);
  omniCache.set(key, { val, exp: Date.now() + ttl });
}
function omniSend(res, status, body, extra = {}) {
  res.status(status).set({ ...OMNIBOX_CORS, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...extra }).send(JSON.stringify(body));
}
async function omniFetchJson(url, opts, ms) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), ms);
  try {
    const r = await fetch(url, { ...opts, signal: ctl.signal });
    if (!r.ok) throw new Error('upstream ' + r.status);
    return await r.json();
  } finally { clearTimeout(timer); }
}
function cleanSuggestions(raw) {
  const arr = Array.isArray(raw) ? raw[1] : (raw && Array.isArray(raw.suggestions) ? raw.suggestions : []);
  const out = [], seen = new Set();
  for (const x of arr) {
    const s = String(x == null ? '' : x).replace(/\s+/g, ' ').trim();
    if (!s) continue;
    const k = s.toLowerCase(); if (seen.has(k)) continue;
    seen.add(k); out.push(s);
    if (out.length >= 8) break;
  }
  return out;
}
function validLinkcheckUrl(raw) {
  if (!raw || raw.length > 2048) return null;
  let u; try { u = new URL(raw); } catch { return null; }
  if (!/^https?:$/.test(u.protocol) || !u.hostname) return null;
  u.hash = '';
  return u.href;
}
function cleanLinkcheck(data, url) {
  if (!data || typeof data !== 'object' || !Array.isArray(data.results)) return null;
  const results = [];
  for (const x of data.results.slice(0, 32)) {
    if (!x || typeof x !== 'object') continue;
    const id = String(x.id || '').slice(0, 40);
    const label = String(x.label || id).slice(0, 80);
    if (!id || !label) continue;
    results.push({
      id, label,
      category: x.category == null ? '' : String(x.category).slice(0, 120),
      blocked: x.blocked === true ? true : (x.blocked === false ? false : null),
      ms: Number.isFinite(+x.ms) ? Math.max(0, Math.round(+x.ms)) : null,
      ...(x.error ? { error: String(x.error).slice(0, 120) } : {}),
    });
  }
  if (!results.length) return null;
  const blocked = results.filter(x => x.blocked === true).length;
  const allowed = results.filter(x => x.blocked === false).length;
  return {
    url,
    checkedAt: data.checkedAt ? String(data.checkedAt).slice(0, 40) : new Date().toISOString(),
    summary: { total: results.length, blocked, allowed, errors: results.length - blocked - allowed },
    results,
  };
}
const app = express();
app.options(['/api/suggest', '/api/linkcheck'], (req, res) => {
  res.status(204).set(OMNIBOX_CORS).end();
});
app.get('/api/suggest', async (req, res) => {
  const q = String(req.query.q || '').replace(/\s+/g, ' ').trim().slice(0, 160);
  if (!q) return omniSend(res, 400, { error: 'missing q', q: '', suggestions: [] });
  const key = 'suggest:' + q.toLowerCase();
  const hit = cacheGet(key);
  if (hit) return omniSend(res, 200, hit, { 'Cache-Control': 'public, max-age=600' });
  try {
    const raw = await omniFetchJson('https://ac.duckduckgo.com/ac/?q=' + encodeURIComponent(q) + '&type=list', { headers: { 'user-agent': UA, 'accept': 'application/json, text/javascript, */*' } }, 4500);
    const out = { q, suggestions: cleanSuggestions(raw) };
    cacheSet(key, out, SUGGEST_TTL);
    return omniSend(res, 200, out, { 'Cache-Control': 'public, max-age=600' });
  } catch {
    return omniSend(res, 502, { error: 'suggest unavailable', q, suggestions: [] });
  }
});
app.get('/api/linkcheck', async (req, res) => {
  const url = validLinkcheckUrl(String(req.query.url || '').trim());
  if (!url) return omniSend(res, 400, { error: 'invalid url' });
  const key = 'lc:' + url;
  const hit = cacheGet(key);
  if (hit) return omniSend(res, 200, hit, { 'Cache-Control': 'public, max-age=900' });
  let clean = null;
  for (let n = 0; n < LINKCHECK_BASES.length; n++) {
    const idx = (linkcheckBase + n) % LINKCHECK_BASES.length;
    const base = LINKCHECK_BASES[idx];
    try {
      const raw = await omniFetchJson(base + '?url=' + encodeURIComponent(url) + '&filters=all', { headers: { 'user-agent': UA, 'accept': 'application/json' } }, idx === 0 ? 6000 : 15000);
      clean = cleanLinkcheck(raw, url);
      if (!clean) throw new Error('bad linkcheck reply');
      linkcheckBase = idx;
      break;
    } catch {}
  }
  if (!clean) return omniSend(res, 502, { error: 'link check unavailable' });
  cacheSet(key, clean, LINKCHECK_TTL);
  return omniSend(res, 200, clean, { 'Cache-Control': 'public, max-age=900' });
});

// Don't let the proxy reach this machine's own network.
wisp.options.allow_loopback_ips = false;
wisp.options.allow_private_ips = false;


// Scramjet runs on the wasm rewriter, which reaches for SharedArrayBuffer — and a browser only
// hands that out to a page that is cross-origin isolated. Both headers go on documents and on
// the workers themselves; scraping a script that is importScripts()'d back into a worker fails
// if that script carries them too. credentialless rather than require-corp: the start page
// still loads its fonts and favicons from other origins, which require-corp would refuse.
const isDocument = req => (req.headers.accept || '').includes('text/html');
const isWorkerScript = req => /^\/(sj-sw|uv-sw)\.js$/.test(req.path);
app.use((req, res, next) => {
  // Only documents and the workers themselves: a subresource served with these headers
  // cannot be importScripts()'d back into the worker (Chrome refuses it outright).
  if (isDocument(req) || isWorkerScript(req)) {
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
    res.setHeader('Cross-Origin-Embedder-Policy', isWorkerScript(req) ? 'require-corp' : 'credentialless');
  }
  next();
});
// Homebrew Hub catalogue for local dev: the deployed Lite worker does not allow localhost, so the
// optional Node server fetches the public JSON for the emulator page. Static hosts use the worker.
app.get('/api/homebrew/search', async (req, res) => {
  try {
    const r = await fetch('https://hh3.gbdev.io/api/search?results=50&typetag=game', { headers: { accept: 'application/json', 'user-agent': 'copper-local/1' } });
    if (!r.ok) return res.status(502).json({ error: 'homebrew hub answered ' + r.status });
    res.set('Cache-Control', 'public, max-age=300').type('application/json').send(await r.text());
  } catch { res.status(502).json({ error: 'homebrew hub unavailable' }); }
});
app.use(express.static(join(root, 'public')));
app.use('/scramjet', express.static(scramjetPath));
app.use('/controller', express.static(nm('@mercuryworkshop/scramjet-controller/dist')));
app.use('/uv', express.static(uvPath));
app.use('/baremux', express.static(baremuxPath));
app.use('/libcurl', express.static(nm('@mercuryworkshop/libcurl-transport/dist')));

// The deployed site is served with single-page-app fallback, so /home and /movies/... answer with
// index.html. Locally express only knew the files, and every deep link was "Cannot GET /home" —
// the dev server behaving differently from production is how router bugs hide.
app.use((req, res, next) => {
  if (req.method !== 'GET' || /\.[a-z0-9]+$/i.test(req.path)) return next();
  res.sendFile(join(root, 'public', 'index.html'));
});

const server = createServer(app);
server.on('upgrade', (req, socket, head) => {
  if (req.url.startsWith('/wisp/')) wisp.routeRequest(req, socket, head);
  else socket.end();
});
// PORT=0 is a real thing to pass a program ("pick any free port"), and taking it literally is how
// this server ended up listening on a random port while its log still promised 8080.
const asked = Number(process.env.PORT), port = Number.isFinite(asked) && asked > 0 ? asked : 8080;
server.listen(port, () => console.log(`Copper on http://localhost:${port}`));
