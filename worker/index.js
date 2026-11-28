// Copper Lite: a Cloudflare Worker that fetches pages for you, strips the headers that block framing,
// and rewrites links/assets so everything flows through the Worker. No Node server, no Wisp needed.
// Good for articles, docs, search, simple sites, and now anything that needs cookies or a socket.
// Heavy web apps still won't run here — they need the full engine (node/server.js).
const PRIVATE = /^(localhost|.*\.local|.*\.internal|127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.|0\.|\[?::1\]?$)/i;
const DROP = ['x-frame-options','content-security-policy','content-security-policy-report-only','set-cookie','cross-origin-opener-policy','cross-origin-embedder-policy','content-length','content-encoding','strict-transport-security','referrer-policy'];
// Only these sites may use this proxy. Add your own domain here when you get one (no trailing slash).
// A mirror (Pages, Netlify, Vercel) must be listed too, or the proxy answers "only works inside Copper".
const ALLOWED = [
  'https://copper.gghh.workers.dev',   // the main site
  'https://copper-p08m.onrender.com',  // render mirror
  'https://copperion.pages.dev',      // cloudflare pages mirror
  'https://copper.freesrv.com',       // freesrv mirror (no deep-link fallback)
  'https://copper.netlify.app',        // netlify mirror
  'https://copper.vercel.app',         // vercel mirror
  'https://copper-start.surge.sh',     // surge mirror (npm run deploy:surge)
];
const VERSION = 12; // bump when the browser side needs something new; Copper warns if your deployed copy is older
const SKIP = /^(data:|javascript:|#|mailto:|tel:|blob:|about:)/i;

// Every proxied site shares this worker's origin, so their cookies would land in one jar and
// overwrite each other. Give each site's cookies a short tag from its host and hide the rest.
const tagOf = host => 'c' + [...host].reduce((a, ch) => (a * 31 + ch.charCodeAt(0)) >>> 0, 7).toString(36) + '_';

// Which site does this request belong to? A page that navigates itself (location.href = '/inbox',
// a reload after pushState) asks for a path on this worker's own origin, and the only thing left
// that remembers the site is the referer of the page doing it.
function refererTarget(req, self) {
  try {
    const ref = new URL(req.headers.get('referer'));
    if (ref.origin !== self.origin) return null;
    const u = ref.searchParams.get('url');
    if (!u) return null;
    const t = new URL(u);
    return /^https?:$/.test(t.protocol) ? t : null;
  } catch { return null; }
}

function refPk(req) {
  try { return new URL(req.headers.get('referer')).searchParams.get('pk'); } catch { return null; }
}

function permitted(req, self) {
  if (req.headers.get('sec-fetch-site') === 'same-origin') return true; // the proxied page loading its own assets
  const origin = req.headers.get('origin') || '';
  let ref = '';
  try { ref = new URL(req.headers.get('referer')).origin; } catch {}
  return [origin, ref].some(o => o === self.origin || ALLOWED.includes(o));
}

/* ---- search ---------------------------------------------------------------
   Framing an engine is what made only Brave look like it worked: Google answers a
   datacenter IP with a JavaScript wall and DuckDuckGo with an "anomaly" page, so a
   proxied tab showed that instead of results. Copper now asks the engine itself and
   renders the results here — Bing's RSS endpoint and Brave's HTML are the two that
   answer a Worker. If the engine you picked refuses, the next one answers and the
   page says so, so every engine in the picker returns real results. */
const SEARCH_NAME = { ddg: 'DuckDuckGo', bing: 'Bing', brave: 'Brave', google: 'Google' };
const SEARCH_ORDER = ['ddg', 'bing', 'brave', 'google'];
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const plain = s => String(s || '').replace(/<!\[CDATA\[|\]\]>/g, '').replace(/<[^>]*>/g, ' ')
  .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#0?39;/g, "'")
  .replace(/\s+/g, ' ').trim();
const siteOf = u => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return ''; } };
function usable(list) {
  const seen = new Set(), out = [];
  for (const r of list) {
    if (!r || !r.title || !/^https?:\/\//i.test(r.url || '')) continue;
    let u; try { u = new URL(r.url); } catch { continue; }
    if (!/^https?:$/.test(u.protocol)) continue;
    const k = u.href.replace(/#.*$/, '');
    if (seen.has(k)) continue;
    seen.add(k);
    out.push({ title: r.title, url: u.href, snippet: r.snippet || '', site: siteOf(u.href) });
  }
  return out;
}
async function bingSearch(q) {
  const r = await fetch('https://www.bing.com/search?format=rss&count=20&q=' + encodeURIComponent(q), { headers: { 'user-agent': UA, 'accept-language': 'en' } });
  if (!r.ok) throw new Error('bing ' + r.status);
  const xml = await r.text(), out = [];
  for (const m of xml.matchAll(/<item>([\s\S]*?)<\/item>/g)) {
    const b = m[1], t = /<title>([\s\S]*?)<\/title>/.exec(b), l = /<link>([\s\S]*?)<\/link>/.exec(b), d = /<description>([\s\S]*?)<\/description>/.exec(b);
    if (t && l) out.push({ title: plain(t[1]), url: plain(l[1]), snippet: d ? plain(d[1]) : '' });
  }
  return usable(out);
}
async function braveSearch(q) {
  const r = await fetch('https://search.brave.com/search?q=' + encodeURIComponent(q) + '&source=web', { headers: { 'user-agent': UA, 'accept-language': 'en', accept: 'text/html' } });
  if (!r.ok) throw new Error('brave ' + r.status);
  const html = await r.text();
  if (/Just a moment|Enable JavaScript/i.test(html) && !/search-snippet-title/.test(html)) throw new Error('brave wants JavaScript');
  const parts = html.split('class="title search-snippet-title'), out = [];
  for (let i = 1; i < parts.length; i++) {
    // Brave serves some hits from its own cdn and wraps others in a redirect, so the first link that
    // is not brave.com is the page the person actually wants.
    const hrefs = [...parts[i - 1].matchAll(/href="(https?:\/\/[^"]+)"/g)].map(m => m[1].replace(/&amp;/g, '&'))
      .filter(u => !/^https?:\/\/([a-z0-9-]+\.)*brave\.com\//i.test(u));
    let url = hrefs.length ? hrefs[0] : '';
    try { const rr = new URL(url); const t = rr.searchParams.get('u') || rr.searchParams.get('url'); if (t && /^https?:/i.test(t)) url = t; } catch {}
    const t = /title="([^"]*)"/.exec(parts[i]);
    const sn = /class="content[^"]*"[^>]*>([\s\S]*?)<\/div>/.exec(parts[i]);
    if (t && url) out.push({ title: plain(t[1]), url, snippet: sn ? plain(sn[1]) : '' });
  }
  return usable(out);
}
async function ddgSearch(q) {
  const r = await fetch('https://html.duckduckgo.com/html/', {
    method: 'POST', body: 'q=' + encodeURIComponent(q),
    headers: { 'user-agent': UA, 'accept-language': 'en', 'content-type': 'application/x-www-form-urlencoded' },
  });
  const html = await r.text();
  if (!/result__a/.test(html)) throw new Error(/anomaly|long inline script/i.test(html) ? 'duckduckgo blocked the request' : 'duckduckgo ' + r.status);
  const out = [], snips = [...html.matchAll(/class="[^"]*result__snippet[^"]*"[^>]*>([\s\S]*?)<\/a>/g)].map(x => plain(x[1]));
  let m, i = 0;
  const re = /<a[^>]+class="[^"]*result__a[^"]*"[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/g;
  while ((m = re.exec(html))) {
    let u = m[1];
    const uu = /[?&]uddg=([^&]+)/.exec(u); if (uu) u = decodeURIComponent(uu[1]);
    if (u.startsWith('//')) u = 'https:' + u;
    out.push({ title: plain(m[2]), url: u, snippet: snips[i++] || '' });
  }
  return usable(out);
}
async function googleSearch(q) {
  const r = await fetch('https://www.google.com/search?q=' + encodeURIComponent(q) + '&num=20&hl=en', { headers: { 'user-agent': UA, 'accept-language': 'en', accept: 'text/html' } });
  const html = await r.text();
  if (!/\/url\?q=/.test(html)) throw new Error('google asks every server request for JavaScript');
  const out = [], re = /<a[^>]+href="\/url\?q=([^"&]+)[^"]*"[^>]*>([\s\S]*?)<\/a>/g;
  let m;
  while ((m = re.exec(html))) out.push({ title: plain(m[2]), url: decodeURIComponent(m[1]), snippet: '' });
  return usable(out);
}
const ASK = { bing: bingSearch, brave: braveSearch, ddg: ddgSearch, google: googleSearch };
async function findResults(q, asked) {
  const order = [asked, ...SEARCH_ORDER.filter(e => e !== asked)];
  const tried = [];
  for (const e of order) {
    try {
      const list = await ASK[e](q);
      if (list.length) return { engine: e, results: list.slice(0, 20), tried };
      tried.push({ e, why: 'no results' });
    } catch (err) { tried.push({ e, why: String(err && err.message || err) }); }
  }
  return { engine: null, results: [], tried };
}
function searchHtml(q, asked, found) {
  const chips = SEARCH_ORDER.map(e => `<a class="chip${e === asked ? ' on' : ''}" href="/search?q=${encodeURIComponent(q)}&e=${e}">${SEARCH_NAME[e]}</a>`).join('');
  const rows = found.results.map((r, i) => `<a class="r" href="/?url=${encodeURIComponent(r.url)}" data-u="${esc(r.url)}">
    <span class="n">${i + 1}</span><span class="u">${esc(r.site)}</span>
    <h3>${esc(r.title)}</h3>
    ${r.snippet ? `<p>${esc(r.snippet)}</p>` : ''}
  </a>`).join('');
  const note = found.engine && found.engine !== asked
    ? `<p class="note">${esc(SEARCH_NAME[asked])} won't answer Copper's server, so these are ${esc(SEARCH_NAME[found.engine])} results.</p>` : '';
  const empty = found.results.length ? rows : `<div class="empty"><b>no results</b><p>${esc(found.tried.map(t => SEARCH_NAME[t.e] + ': ' + t.why).join(' · '))}</p></div>`;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(q)} · copper search</title><style>
:root{--bg:#0b0b0c;--fg:#e8e4df;--dim:#8d8781;--line:#23211f;--acc:#c98b5f}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--fg);font:15px/1.5 ui-sans-serif,system-ui,-apple-system,Segoe UI,Roboto,sans-serif}
.top{position:sticky;top:0;background:rgba(11,11,12,.92);backdrop-filter:blur(8px);border-bottom:1px solid var(--line);padding:14px 18px;z-index:2}
form{display:flex;gap:8px;max-width:820px;margin:0 auto}input{flex:1;min-width:0;background:#151413;border:1px solid var(--line);color:var(--fg);border-radius:999px;padding:10px 16px;font:inherit;outline:none}
input:focus{border-color:var(--acc)}button{background:var(--acc);color:#150f0b;border:0;border-radius:999px;padding:0 18px;font:inherit;font-weight:600;cursor:pointer}
.chips{display:flex;gap:6px;max-width:820px;margin:10px auto 0;flex-wrap:wrap}.chip{color:var(--dim);text-decoration:none;border:1px solid var(--line);border-radius:999px;padding:4px 12px;font-size:13px}
.chip.on{color:#150f0b;background:var(--acc);border-color:var(--acc);font-weight:600}
main{max-width:820px;margin:0 auto;padding:16px 18px 60px}.note{color:#c9a27f;font-size:13px;margin:12px 0}
.r{display:block;position:relative;padding:12px 12px 14px 44px;border-radius:12px;text-decoration:none;color:inherit}
.r:hover{background:#121110}.r .n{position:absolute;left:8px;top:13px;color:#4a453f;font-size:12px;width:26px;text-align:right}.r .u{color:var(--dim);font-size:12px}
.r h3{margin:2px 0 3px;font-size:17px;font-weight:600;color:#cbb49f;line-height:1.35}.r:hover h3{text-decoration:underline}
.r p{margin:0;color:#a29b94;font-size:13.5px}.empty{padding:28px 8px;color:var(--dim)}.empty b{color:var(--fg)}.empty p{font-size:13px}
</style></head><body>
<div class="top"><form action="/search" method="get"><input name="q" value="${esc(q)}" aria-label="Search" autocomplete="off"><input type="hidden" name="e" value="${esc(asked)}"><button>Search</button></form><div class="chips">${chips}</div></div>
<main>${note}${empty}</main>
<script>document.addEventListener('click',e=>{const a=e.target.closest('a.r');if(a&&a.dataset.u){try{parent.postMessage({copperPage:{u:a.dataset.u,t:''}},'*')}catch{}}});</script>
</body></html>`;
}
/* ---- manga ---------------------------------------------------------------
   MangaDex sends no CORS headers to other sites, challenges requests that look like a browser coming
   from a datacenter, and refuses its own images unless the referer is mangadex.org — which is what
   the generic proxy sends, so the shelf filled with broken covers. These two routes are Copper's own
   manga API: /mg?p=<api path> asks MangaDex server-side, /mg/img?u=<image url> fetches a cover or a
   page with the referer it wants. Both are cached at the edge, and only mangadex hosts are reachable
   through the image route. */
const MG_HOST = /(^|\.)mangadex\.(org|network)$/i;
const MG_PATH = /^\/(manga|chapter|at-home|cover)(\/|\?|$)/;
async function mangaRoute(req, self, ctx) {
  const cors = { 'access-control-allow-origin': '*', 'cross-origin-resource-policy': 'cross-origin' };
  const json = o => new Response(JSON.stringify(o), { status: 400, headers: { ...cors, 'content-type': 'application/json' } });
  if (!permitted(req, self)) return json({ error: 'blocked' });
  const cache = caches.default;
  if (self.pathname === '/mg') {
    const p = self.searchParams.get('p') || '';
    if (!MG_PATH.test(p)) return json({ error: 'unknown path' });
    const key = new Request('https://manga.cache/' + encodeURIComponent(p));
    const hit = await cache.match(key);
    if (hit) return new Response(hit.body, { headers: { ...cors, 'content-type': 'application/json', 'cache-control': 'public, max-age=300' } });
    let up;
    try { up = await fetch('https://api.mangadex.org' + p, { headers: { 'user-agent': 'copper-lite/' + VERSION, accept: 'application/json' } }); }
    catch { return new Response(JSON.stringify({ error: 'could not reach MangaDex' }), { status: 502, headers: { ...cors, 'content-type': 'application/json' } }); }
    const body = await up.text();
    const res = new Response(body, { status: up.status, headers: { ...cors, 'content-type': 'application/json', 'cache-control': up.ok ? 'public, max-age=300' : 'no-store' } });
    if (up.ok) ctx.waitUntil(cache.put(key, res.clone()));
    return res;
  }
  const raw = self.searchParams.get('u') || '';
  let img; try { img = new URL(raw); } catch { return json({ error: 'bad url' }); }
  if (!/^https?:$/.test(img.protocol) || !MG_HOST.test(img.hostname)) return new Response('only mangadex images', { status: 403, headers: cors });
  const cover = /\/covers\//.test(img.pathname);
  const key = new Request('https://manga.cache/img/' + encodeURIComponent(img.href));
  const hit = await cache.match(key);
  const cacheFor = cover ? 'public, max-age=2592000, immutable' : 'public, max-age=86400';
  if (hit) return new Response(hit.body, { headers: { ...cors, 'content-type': hit.headers.get('content-type') || 'image/jpeg', 'cache-control': cacheFor } });
  let up;
  try {
    up = await fetch(img.href, { headers: { 'user-agent': 'Mozilla/5.0 (compatible; copper-lite/' + VERSION + ')',
      accept: 'image/avif,image/webp,image/*,*/*;q=0.8', referer: 'https://mangadex.org/' } });
  } catch { return new Response('could not reach the image host', { status: 502, headers: cors }); }
  const type = up.headers.get('content-type') || 'image/jpeg';
  const res = new Response(up.body, { status: up.status, headers: { ...cors, 'content-type': type, 'cache-control': up.ok ? cacheFor : 'no-store' } });
  if (up.ok && cover) ctx.waitUntil(cache.put(key, res.clone()));
  return res;
}

async function searchRoute(req, self, ctx) {
  // cross-origin-embedder-policy is what lets Copper's isolated page frame this document at all;
  // without it Chrome refuses the frame with ERR_BLOCKED_BY_RESPONSE and the tab looks blank.
  const cors = { 'access-control-allow-origin': '*', 'cross-origin-resource-policy': 'cross-origin', 'cross-origin-embedder-policy': 'credentialless', 'cache-control': 'public, max-age=600' };
  if (!permitted(req, self)) return new Response(JSON.stringify({ error: 'blocked' }), { status: 403, headers: { ...cors, 'content-type': 'application/json' } });
  const q = (self.searchParams.get('q') || '').replace(/\s+/g, ' ').trim().slice(0, 160);
  const asked = (self.searchParams.get('e') || 'ddg').toLowerCase();
  const json = self.searchParams.get('format') === 'json' || (req.headers.get('accept') || '').includes('application/json');
  const type = json ? 'application/json' : 'text/html; charset=utf-8';
  if (!q) return new Response(JSON.stringify({ error: 'missing q' }), { status: 400, headers: { ...cors, 'content-type': type } });
  if (!ASK[asked]) return new Response(JSON.stringify({ error: 'unknown engine' }), { status: 400, headers: { ...cors, 'content-type': type } });
  const cache = caches.default;
  const ck = new Request(`https://search.cache/${json ? 'j' : 'h'}/${asked}/${encodeURIComponent(q.toLowerCase())}`);
  const hit = await cache.match(ck);
  if (hit) return new Response(hit.body, { headers: { ...cors, 'content-type': type } });
  const found = await findResults(q, asked);
  const body = json
    ? JSON.stringify({ q, asked, engine: found.engine, fellBack: !!found.engine && found.engine !== asked, results: found.results, tried: found.tried,
        note: found.engine && found.engine !== asked ? `${SEARCH_NAME[asked]} won't answer Copper's server, so these are ${SEARCH_NAME[found.engine]} results.` : '' })
    : searchHtml(q, asked, found);
  const res = new Response(body, { headers: { ...cors, 'content-type': type } });
  if (found.results.length) ctx.waitUntil(cache.put(ck, res.clone()));
  return res;
}

// Sound-effect search through Freesound. The API key lives in the worker (secret FREESOUND_KEY), never in the page.
// Only CC0 and CC BY sounds are returned (not the non-commercial ones), each with its creator and source page.
async function sounds(self, req, env, ctx) {
  const hdr = { 'access-control-allow-origin': '*', 'content-type': 'application/json' };
  const out = (o, status = 200, extra = {}) => new Response(JSON.stringify(o), { status, headers: { ...hdr, ...extra } });
  if (!permitted(req, self)) return out({ error: 'blocked' }, 403);
  if (!env.FREESOUND_KEY) return out({ error: 'not configured' }, 501);
  const q = (self.searchParams.get('q') || '').replace(/[^\p{L}\p{N}\s'-]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 60);
  if (!q) return out({ error: 'missing query' }, 400);
  const cache = caches.default, ck = new Request('https://sounds.cache/' + encodeURIComponent(q.toLowerCase()));
  const hit = await cache.match(ck);
  if (hit) return new Response(hit.body, { headers: hdr });
  const base = env.FREESOUND_BASE || 'https://freesound.org/apiv2';
  const url = `${base}/search/text/?query=${encodeURIComponent(q)}&token=${encodeURIComponent(env.FREESOUND_KEY)}` +
    `&fields=id,name,username,license,duration,previews,url&filter=${encodeURIComponent('duration:[0 TO 15]')}&sort=rating_desc&page_size=45`;
  const r = await fetch(url);
  if (r.status === 429) return out({ error: 'Freesound is rate limiting' }, 429);
  if (!r.ok) return out({ error: 'freesound ' + r.status }, 502);
  let d; try { d = await r.json(); } catch { return out({ error: 'freesound sent something unexpected' }, 502); }
  const results = [];
  for (const s of d.results || []) {
    const lic = String(s.license || '');
    const tag = /publicdomain\/zero|\/zero\//.test(lic) ? 'CC0' : /\/licenses\/by\/\d/.test(lic) ? 'CC BY' : null;
    const pv = s.previews && (s.previews['preview-hq-mp3'] || s.previews['preview-lq-mp3']);
    if (!tag || !pv) continue;
    results.push({ id: s.id, name: s.name, by: s.username, license: tag, dur: Math.round(s.duration * 10) / 10, url: pv, page: s.url });
  }
  const res = out({ results }, 200, { 'cache-control': 'public, max-age=21600' });
  ctx.waitUntil(cache.put(ck, res.clone()));
  return res;
}

async function watchmode(self, req, env, ctx) {
  const hdr = { 'access-control-allow-origin': '*', 'content-type': 'application/json' };
  const out = (o, status = 200, extra = {}) => new Response(JSON.stringify(o), { status, headers: { ...hdr, ...extra } });
  if (!permitted(req, self)) return out({ error: 'blocked' }, 403);
  if (!env.WATCHMODE_KEY) return out({ error: 'not configured' }, 501);
  const tmdb = (self.searchParams.get('tmdb') || '').replace(/\D/g, '').slice(0, 10);
  const region = (self.searchParams.get('region') || 'US').toUpperCase().replace(/[^A-Z]/g, '').slice(0, 2) || 'US';
  if (!tmdb) return out({ error: 'missing tmdb id' }, 400);
  const cache = caches.default, ck = new Request(`https://watchmode.cache/${tmdb}/${region}`);
  const hit = await cache.match(ck);
  if (hit) return new Response(hit.body, { headers: hdr });
  const base = env.WATCHMODE_BASE || 'https://api.watchmode.com/v1', key = encodeURIComponent(env.WATCHMODE_KEY);
  let r = await fetch(`${base}/title/movie-${tmdb}/sources/?apiKey=${key}&regions=${region}`);
  if (!r.ok) { // fall back to looking the title up by its TMDB id
    const s = await fetch(`${base}/search/?apiKey=${key}&search_field=tmdb_movie_id&search_value=${tmdb}`).then(x => x.json()).catch(() => ({}));
    const id = s.title_results && s.title_results[0] && s.title_results[0].id;
    if (!id) return out({ sources: [] }, 200, { 'cache-control': 'public, max-age=3600' });
    r = await fetch(`${base}/title/${id}/sources/?apiKey=${key}&regions=${region}`);
  }
  if (!r.ok) return out({ error: 'watchmode ' + r.status }, 502);
  const seen = new Set(), sources = [];
  for (const s of await r.json()) {
    if (!['sub', 'free', 'rent', 'buy'].includes(s.type)) continue;
    const k = s.name + s.type; if (seen.has(k)) continue; seen.add(k);
    sources.push({ name: s.name, type: s.type, url: s.web_url || '' });
  }
  const res = out({ sources }, 200, { 'cache-control': 'public, max-age=86400' });
  ctx.waitUntil(cache.put(ck, res.clone()));
  return res;
}

export default {
  async fetch(req, env, ctx) {
    const self = new URL(req.url);
    // cross-origin-resource-policy on every response, not just documents: a redirect in the middle
    // of a navigation is checked too, and without it Chrome refuses the whole chain in a Copper tab.
    // Embedder policy belongs here too: Copper's own pages are cross-origin isolated, and a frame
    // without it is refused outright, so every error notice (403, 502, "could not reach") showed up
    // as an empty blocked frame that never finished loading instead of the reason.
    const cors = { 'access-control-allow-origin': '*', 'cross-origin-resource-policy': 'cross-origin',
      'cross-origin-embedder-policy': 'credentialless' };
    const raw = self.searchParams.get('url');
    if (self.pathname === '/search') return searchRoute(req, self, ctx);
    if (self.pathname === '/mg' || self.pathname === '/mg/img') return mangaRoute(req, self, ctx);
    if (self.pathname === '/wm') return watchmode(self, req, env || {}, ctx);
    if (self.pathname === '/snd') return sounds(self, req, env || {}, ctx);
    if (!raw) {
      // Nav inside a page: rebuild the site address from the referer instead of answering with
      // plain text, which used to throw the page away and look like the site vanished.
      const from = refererTarget(req, self);
      if (from) {
        let real = null;
        try { real = new URL(self.pathname + self.search, from); } catch {}
        if (real && /^https?:$/.test(real.protocol) && real.href.split('#')[0] !== from.href.split('#')[0]) {
          const k = (self.searchParams.get('pk') || refPk(req) || '').slice(0, 20);
          return new Response(null, { status: 302, headers: { ...cors, 'cache-control': 'no-store',
            location: `${self.origin}/?url=${encodeURIComponent(real.href)}${k ? '&pk=' + encodeURIComponent(k) : ''}` } });
        }
      }
      return new Response('copper lite ok v' + VERSION, { headers: cors });
    }
    if (!permitted(req, self)) return new Response('Copper Lite only works inside Copper.', { status: 403, headers: cors });
    let target;
    try { target = new URL(raw); } catch { return new Response('bad url', { status: 400, headers: cors }); }
    if (target.protocol === 'ws:' || target.protocol === 'wss:') {
      // A page opening a socket (chat, live scores, a stream) used to fail outright, and the site
      // would retry and reload forever. Carry the upgrade through to the site instead.
      const socket = new URL(target.href.replace(/^ws/, 'http'));
      if (PRIVATE.test(socket.hostname)) return new Response('blocked', { status: 403, headers: cors });
      if ((req.headers.get('upgrade') || '').toLowerCase() !== 'websocket') return new Response('expected a socket', { status: 400, headers: cors });
      let upws;
      try { upws = await fetch(socket, { headers: req.headers }); } catch { return new Response('could not reach ' + socket.host, { status: 502, headers: cors }); }
      if (upws.status !== 101 || !upws.webSocket) return new Response('socket refused', { status: 502, headers: cors });
      return new Response(null, { status: 101, webSocket: upws.webSocket });
    }
    if (!/^https?:$/.test(target.protocol) || PRIVATE.test(target.hostname)) return new Response('blocked', { status: 403, headers: cors });

    const P = self.origin;
    const pk = (self.searchParams.get('pk') || '').slice(0, 20);
    const px = u => `${P}/?url=${encodeURIComponent(u)}${pk ? '&pk=' + encodeURIComponent(pk) : ''}`;
    const abs = v => { try { return v && !SKIP.test(v.trim()) ? new URL(v.trim(), target).href : null; } catch { return null; } };
    const rw = v => { const a = abs(v); return a ? px(a) : v; };

    const ck = tagOf(target.hostname);
    // Data APIs (the manga lists) challenge anything that looks like a browser coming from a
    // datacenter, so those calls go out as our own client rather than with the visitor's user-agent.
    const json = (req.headers.get('accept') || '').includes('application/json');
    const h = { 'user-agent': json ? 'copper-lite/' + VERSION : (req.headers.get('user-agent') || 'Mozilla/5.0'), accept: req.headers.get('accept') || '*/*',
      'accept-language': req.headers.get('accept-language') || 'en', referer: target.origin + '/' };
    // Only this site's cookies go back to this site.
    const cookieIn = (req.headers.get('cookie') || '').split(';').map(c => c.trim())
      .filter(c => c.startsWith(ck)).map(c => c.slice(ck.length)).join('; ');
    if (cookieIn) h.cookie = cookieIn;
    if (req.headers.get('range')) h.range = req.headers.get('range');
    // Conditional requests. Without them the browser's cached copy is never revalidated, so every
    // navigation downloaded the site's images and scripts again through the proxy.
    for (const k of ['if-none-match', 'if-modified-since']) { const v = req.headers.get(k); if (v) h[k] = v; }
    const hasBody = !['GET', 'HEAD'].includes(req.method);
    if (hasBody && req.headers.get('content-type')) h['content-type'] = req.headers.get('content-type');
    let up;
    try { up = await fetch(target, { method: req.method, body: hasBody ? req.body : undefined, headers: h, redirect: 'manual' }); }
    catch (e) { return new Response('could not reach ' + target.host, { status: 502, headers: cors }); }

    const setCookies = typeof up.headers.getSetCookie === 'function' ? up.headers.getSetCookie() : [];
    const out = new Headers(up.headers);
    DROP.forEach(k => out.delete(k));
    // Hand the site its own cookies back under a per-site name, on this origin, for an iframe -
    // without them a consent wall or a session check never passes and the page reloads itself.
    for (const sc of setCookies) {
      const semi = sc.indexOf(';'), pair = semi === -1 ? sc : sc.slice(0, semi), eq = pair.indexOf('=');
      if (eq <= 0) continue;
      const name = pair.slice(0, eq).trim();
      const keep = (semi === -1 ? '' : sc.slice(semi)).split(';').map(a => a.trim())
        .filter(a => a && !/^(domain|path|samesite)=/i.test(a));
      out.append('set-cookie', ck + name + '=' + pair.slice(eq + 1) + (keep.length ? '; ' + keep.join('; ') : '') + '; Path=/; SameSite=None; Secure');
    }
    out.set('access-control-allow-origin', '*');
    out.set('cross-origin-resource-policy', 'cross-origin');
    const loc = up.headers.get('location');
    if (loc && up.status >= 300 && up.status < 400) {
      // A site that redirects to the address it was just asked for makes the browser reload the
      // same proxied URL forever. Notice that and stop, rather than handing the bounce back.
      let same = false;
      try { same = new URL(loc, target).href.split('#')[0] === target.href.split('#')[0]; } catch {}
      if (same) {
        if (self.searchParams.get('rd')) return new Response('this site keeps redirecting to itself', { status: 502, headers: cors });
        const hop = new URL(self); hop.searchParams.set('rd', '1');
        return new Response(null, { status: 302, headers: { ...cors, 'cache-control': 'no-store', location: hop.href } });
      }
      out.set('location', rw(loc)); return new Response(null, { status: up.status, headers: out });
    }

    const type = up.headers.get('content-type') || '';
    // A page that asked for JSON (the manga and movie lists) but got a web page back - a block page,
    // a challenge, a 404 from the wrong host - gets a JSON error it can show, not HTML it can't parse.
    if ((req.headers.get('accept') || '').includes('application/json') && !/json|javascript|text\/plain/.test(type)) {
      return new Response(JSON.stringify({ error: 'the site answered with a web page instead of data', status: up.status, host: target.host }),
        { status: 502, headers: { ...cors, 'content-type': 'application/json' } });
    }
    if (type.includes('text/css')) {
      let css = await up.text();
      css = css.replace(/url\(\s*(['"]?)([^'")]+)\1\s*\)/g, (m, q, u) => (abs(u) ? `url(${q}${rw(u)}${q})` : m))
               .replace(/@import\s+(['"])([^'"]+)\1/g, (m, q, u) => (abs(u) ? `@import ${q}${rw(u)}${q}` : m));
      return new Response(css, { status: up.status, headers: out });
    }
    if (!type.includes('text/html')) {
      // The body is byte-for-byte the site's own, so its length belongs back: video and audio cannot
      // seek, show a duration or buffer properly without it, and that is most of why players looked
      // dead in here. Zstd/gzip stay stripped because fetch already handed us the decoded bytes.
      // Only when the site sent no encoding: fetch hands back decoded bytes, so a length measured on
      // compressed bytes would cut the body short.
      const len = up.headers.get('content-encoding') ? null : up.headers.get('content-length');
      if (len) out.set('content-length', len);
      // Nothing was rewritten, so the browser may keep it. Without this, every visit paid the proxy
      // for the same scripts, images and fonts, which is most of what made sites feel slow.
      if (req.method === 'GET' && up.status === 200 && !setCookies.length && !out.get('cache-control'))
        out.set('cache-control', 'private, max-age=600');
      return new Response(up.body, { status: up.status, headers: out });
    }

    out.set('cross-origin-embedder-policy', 'credentialless'); // lets Copper's isolated pages frame this
    const attr = (sel, name) => ({ sel, name, handler: { element(el) { const v = el.getAttribute(name); if (v) el.setAttribute(name, rw(v)); } } });
    const srcset = { element(el) { const v = el.getAttribute('srcset'); if (v) el.setAttribute('srcset', v.split(',').map(p => { const [u, ...r] = p.trim().split(/\s+/); return [rw(u), ...r].join(' '); }).join(', ')); } };
    const strip = names => ({ element(el) { names.forEach(n => el.removeAttribute(n)); } });

    const inject = `<script>(()=>{const P=${JSON.stringify(P)},T=${JSON.stringify(target.href)},K=${JSON.stringify(pk)},CK=${JSON.stringify(tagOf(target.hostname))},SX=K?'&pk='+encodeURIComponent(K):'';
document.addEventListener('keydown',e=>{if(K&&e.key===K&&!e.ctrlKey&&!e.metaKey&&!e.altKey){e.preventDefault();parent.postMessage({copperPanic:1},'*')}},true);
const R=u=>{try{if(typeof u!=='string')u=String(u);const a=new URL(u,T);if(a.origin===P||!/^https?:/.test(a.protocol))return u;return P+'/?url='+encodeURIComponent(a.href)+SX}catch{return u}};
const f=window.fetch;window.fetch=(i,o)=>f(i instanceof Request?new Request(R(i.url),i):R(i),o);
const x=XMLHttpRequest.prototype.open;XMLHttpRequest.prototype.open=function(m,u,...r){return x.call(this,m,R(u),...r)};
const wo=window.open;window.open=(u,...r)=>wo(u?R(u):u,...r);
addEventListener('message',e=>{if(parent!==window&&e.source===parent&&e.data&&e.data.copperNav){e.data.copperNav==='back'?history.back():history.forward()}});
const say=()=>{if(parent!==window)parent.postMessage({copperPage:{u:T,t:document.title}},'*')};
document.addEventListener('DOMContentLoaded',say);addEventListener('load',say);
const ifd=Object.getOwnPropertyDescriptor(HTMLIFrameElement.prototype,'src');if(ifd&&ifd.set)Object.defineProperty(HTMLIFrameElement.prototype,'src',{get:ifd.get,set(v){ifd.set.call(this,v?R(v):v)},configurable:true});
const sa=Element.prototype.setAttribute;Element.prototype.setAttribute=function(n,v){return sa.call(this,n,this instanceof HTMLIFrameElement&&n==='src'&&v?R(v):v)};
['pushState','replaceState'].forEach(k=>{const o=history[k];history[k]=function(s,t,u){try{return o.call(this,s,t,u==null?u:R(String(u)))}catch{try{return o.call(this,s,t)}catch{}}}});const go=u=>location.href=R(u);
try{if(navigator.serviceWorker)navigator.serviceWorker.register=()=>Promise.reject(new Error('Copper: no service workers inside a proxied page'))}catch{}
const dc=Object.getOwnPropertyDescriptor(Document.prototype,'cookie');
if(dc&&dc.get&&dc.set)try{Object.defineProperty(document,'cookie',{configurable:true,
  get(){return (dc.get.call(document)||'').split(';').map(s=>s.trim()).filter(s=>s.startsWith(CK)).map(s=>s.slice(CK.length)).join('; ')},
  set(v){const i=v.indexOf('=');if(i>0)dc.set.call(document,CK+v.slice(0,i).trim()+v.slice(i))}})}catch{}
const WS=window.WebSocket;
if(WS){const W2=function(u,p){let q=u;try{const a=new URL(u,T);if(a.origin!==P)q=P.replace(/^http/,'ws')+'/?url='+encodeURIComponent(a.protocol.replace('http','ws')+'//'+a.host+a.pathname+a.search)+SX}catch{}
  return p===undefined?new WS(q):new WS(q,p)};
  ['CONNECTING','OPEN','CLOSING','CLOSED'].forEach(k=>W2[k]=WS[k]);W2.prototype=WS.prototype;window.WebSocket=W2}
document.addEventListener('submit',e=>{const fm=e.target;if((fm.method||'get').toLowerCase()!=='get')return;e.preventDefault();let u=new URL(fm.getAttribute('action')||T,T);if(u.origin===P&&u.searchParams.get('url'))u=new URL(u.searchParams.get('url'));new FormData(fm).forEach((v,k)=>u.searchParams.set(k,v));go(u.href)},true);
})()</script>`;

    // The script has to reach the page before anything else runs, but a document without a <head>
    // never fires that handler, so body is the fallback. Without it the whole page is dead.
    let injected = false;
    const injectInto = el => { if (injected) return; injected = true; el.prepend(inject, { html: true }); };
    const hr = new HTMLRewriter()
      .on('base', { element(el) { el.remove(); } })
      .on('meta[http-equiv]', { element(el) { if (/content-security-policy|refresh/i.test(el.getAttribute('http-equiv'))) el.remove(); } })
      .on('meta[name="referrer"]', { element(el) { el.remove(); } })
      .on('head', { element: injectInto })
      .on('body', { element: injectInto })
      .on('script[integrity], link[integrity]', strip(['integrity']))
      .on('script[nonce]', strip(['nonce']));
    [['a', 'href'], ['area', 'href'], ['link', 'href'], ['img', 'src'], ['script', 'src'], ['iframe', 'src'], ['source', 'src'],
     ['video', 'src'], ['video', 'poster'], ['audio', 'src'], ['embed', 'src'], ['track', 'src'], ['form', 'action'],
     ['object', 'data'], ['use', 'href'], ['image', 'href']]
      .forEach(([t, n]) => hr.on(`${t}[${n}]`, attr(t, n).handler));
    hr.on('img[srcset], source[srcset]', srcset);
    // url(...) inside style="" never went through the rewriter, so those images stayed broken.
    hr.on('[style]', { element(el) {
      const v = el.getAttribute('style');
      if (v && /url\(/i.test(v)) el.setAttribute('style', v.replace(/url\(\s*(['"]?)([^'")]+)\1\s*\)/g, (m, q, u) => (abs(u) ? `url(${q}${rw(u)}${q})` : m)));
    } });
    return hr.transform(new Response(up.body, { status: up.status, headers: out }));
  },
};
