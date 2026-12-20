// Copper Lite: a Cloudflare Worker that fetches pages for you, strips the headers that block framing,
// and rewrites links/assets so everything flows through the Worker. No Node server, no Wisp needed.
// Good for articles, docs, search, simple sites, and now anything that needs cookies or a socket.
// Heavy web apps still won't run here — they need the full engine (node/server.js).
const PRIVATE = /^(localhost|.*\.local|.*\.internal|127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.|0\.|\[?::1\]?$)/i;
const DROP = ['x-frame-options','content-security-policy','content-security-policy-report-only','set-cookie','cross-origin-opener-policy','cross-origin-embedder-policy','content-length','content-encoding','strict-transport-security','referrer-policy'];
// Only these sites may use this proxy. Add your own domain here when you get one (no trailing slash).
// A mirror (Pages, Netlify, Vercel) must be listed too, or the proxy answers "only works inside Copper".
const ALLOWED = [
  'https://cdn.jsdelivr.net',           // jsDelivr CDN (single-file SVG bundle and assets)
  'https://fastly.jsdelivr.net',       // jsDelivr Fastly mirror
  'https://originfastly.jsdelivr.net', // jsDelivr Fastly origin mirror
  'https://script.google.com',         // Google Apps Script web app
  'https://script.googleusercontent.com',
  'https://copper.gghh.workers.dev',   // the main site
  'https://copper.zeoghost.workers.dev', // the same worker on its workers.dev address
  'https://copper-p08m.onrender.com',  // render mirror
  'https://copperion.pages.dev',      // cloudflare pages mirror
  'https://copper.freesrv.com',       // freesrv mirror (no deep-link fallback)
  'https://copper.netlify.app',        // netlify mirror
  'https://copper.vercel.app',         // vercel mirror
  'https://copper-start.surge.sh',     // surge mirror (npm run deploy:surge)
  'https://copper-2012.surge.sh',
  'https://copper-school.surge.sh',
  // deed.page mirrors (one PUT, permanent)
  'https://copper-start.deed.page',
  'https://copper-2012.deed.page',
  'https://copper-school.deed.page',
  'https://copper-desk.deed.page',
  // iko.run mirrors (sandboxed bundle)
  'https://copper-start.iko.run',
  'https://copper-2012.iko.run',
  'https://copper-school.iko.run',
  'https://copper-desk.iko.run',
  'https://copper-hall.iko.run',
  // ship.page drops (anonymous, expire after 7 days)
  'https://laced-haumea-8k67y.ship.place',
  'https://gold-trouser-esz4m.ship.place',
  'https://rapid-pizza-es3mq.ship.place',
  'https://neon-grin-g5iz8.ship.place',
  'https://jet-sunday-y9aqp.ship.place',
  'https://jelly-cymbal-k9p6l.ship.place',
  'https://relic-failing-yaab1.ship.place',
  'https://helix-drip-v9ghu.ship.place',
  'https://locrian-dinner-2c0wx.ship.place',
  // here.now spare links (anonymous, expire after 24 hours)
  'https://lapis-oasis-gkm6.here.now',
  'https://tawny-ledger-72zy.here.now',
  'https://merry-brook-3c79.here.now',
  'https://tidal-yoga-hcx7.here.now',
  'https://placid-fresco-rzp6.here.now',
  'https://tidal-breeze-a5gx.here.now',
  'https://timber-olive-9jzp.here.now',
];
const VERSION = 14; // bump when the browser side needs something new; Copper warns if your deployed copy is older
const SKIP = /^(data:|javascript:|#|mailto:|tel:|blob:|about:)/i;

/* ---- proxy fault bridge -------------------------------------------------
   A frame that cannot load gets a tiny black page that reports the fault code to Copper.
   Copper then draws the error card with the reference ID and fallback buttons. */
const FAULT_HEADERS = { 'access-control-allow-origin': '*', 'cross-origin-resource-policy': 'cross-origin', 'cross-origin-embedder-policy': 'credentialless' };
function faultCodeOf(err) {
  const m = String(err && err.message || err || '').toLowerCase();
  if (/enotfound|eai_noname|nxdomain|no such host|getaddrinfo|host not found/.test(m)) return 'DN01';
  if (/cert|ssl|tls|x509|self[- ]signed/.test(m)) return /handshake|protocol|cipher/.test(m) ? 'TL02' : 'TL01';
  if (/timed? ?out|timeout|etimedout|abort/.test(m)) return 'NT03';
  if (/econnrefused|connection refused|connection reset|econnreset/.test(m)) return 'NT02';
  if (/enetunreach|ehostunreach|network unreachable|unreachable|offline/.test(m)) return 'NT01';
  return 'NT02';
}
function faultBridge(code, detail) {
  const payload = JSON.stringify({ copperFault: { code, detail: String(detail || '').slice(0, 220) } }).replace(/</g, () => String.fromCharCode(92) + 'u003c');
  return new Response(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Copper proxy fault</title><style>html,body{height:100%;margin:0}body{display:grid;place-items:center;background:#080808;color:#c98b5f;font:13px ui-monospace,monospace}</style></head><body><p>Copper proxy fault ${code}</p><script>try{parent.postMessage(${payload},'*')}catch(e){}</script></body></html>`,
    { status: 200, headers: { ...FAULT_HEADERS, 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } });
}

// Every proxied site shares this worker's origin, so their cookies would land in one jar and
// overwrite each other. Give each site's cookies a short tag from its host and hide the rest.
const tagOf = host => 'c' + [...host].reduce((a, ch) => (a * 31 + ch.charCodeAt(0)) >>> 0, 7).toString(36) + '_';
// A cookie set on .tiktok.com belongs to every tiktok.com subdomain, and the video CDN is one of
// them: tagging cookies by the exact host hid the session from v16-webapp-prime.tiktok.com, which
// answered 403 and left the player saying it could not play the video. Tag by the registrable
// domain instead, so subdomains share what the site meant to share. The second-level suffixes in
// the list are the ones common enough to matter (co.uk, com.au, ...).
const BASE2 = /^(co|com|net|org|gov|edu|ac|or|ne|go|gob|mil|sch|gen|med|ltd|plc)\./i;
function baseDomain(host) {
  const p = String(host || '').toLowerCase().replace(/^\./, '').split('.');
  if (p.length <= 2) return p.join('.');
  const last2 = p.slice(-2).join('.');
  if (BASE2.test(last2) && p.length >= 3) return p.slice(-3).join('.');
  return last2;
}

// Which site does this request belong to? A page that navigates itself (location.href = '/inbox',
// a reload after pushState) asks for a path on this worker's own origin, and the only thing left
// that remembers the site is the referer of the page doing it.
function refererTarget(req, self) {
  try {
    const ref = new URL(req.headers.get('referer'));
    if (ref.origin !== self.origin) return null;
    const u = ref.searchParams.get('url') || (ref.pathname.startsWith('/p/') ? ref.pathname.slice(3) + ref.search : null);
    if (!u) return null;
    const t = new URL(u);
    return /^https?:$/.test(t.protocol) ? t : null;
  } catch { return null; }
}

function refPk(req) {
  try { return new URL(req.headers.get('referer')).searchParams.get('pk'); } catch { return null; }
}

// The site has to see its own address as the referer, not Copper's. A proxied page's referer is
// this worker with ?url=<the page>, so unwrap that; anything else falls back to the site root.
function upstreamReferer(req, target, self) {
  try {
    const ref = new URL(req.headers.get('referer'));
    if (ref.origin === self.origin) {
      const u = ref.searchParams.get('url');
      if (u && /^https?:/i.test(u)) return u;
    }
  } catch {}
  return target.origin + '/';
}

function originAllowed(o) {
  if (!o) return false;
  if (ALLOWED.includes(o)) return true;
  // Apps Script HtmlService runs user HTML in a googleusercontent.com sandbox iframe.
  try {
    const u = new URL(o);
    return u.protocol === 'https:' && /(^|\.)googleusercontent\.com$/i.test(u.hostname);
  } catch { return false; }
}
function permitted(req, self) {
  if (req.headers.get('sec-fetch-site') === 'same-origin') return true; // the proxied page loading its own assets
  const origin = req.headers.get('origin') || '';
  let ref = '';
  try { ref = new URL(req.headers.get('referer')).origin; } catch {}
  return [origin, ref].some(o => o === self.origin || originAllowed(o));
}

/* ---- search ---------------------------------------------------------------
   Framing an engine is what made only Brave look like it worked: Google answers a
   datacenter IP with a JavaScript wall and DuckDuckGo with an "anomaly" page, so a
   proxied tab showed that instead of results. Copper now asks the engine itself and
   renders the results here — Bing's RSS endpoint and Brave's HTML are the two that
   answer a Worker. If the engine you picked refuses, the next one answers and the
   page says so, so every engine in the picker returns real results.
   The same route also serves the page's other tabs: images and videos from Bing's
   result data, news from Bing's news feed, and DuckDuckGo's Instant Answer JSON for
   the knowledge panel. `type=` picks which, `ss=` carries SafeSearch. */
const SEARCH_NAME = { ddg: 'DuckDuckGo', bing: 'Bing', brave: 'Brave', google: 'Google' };
const SEARCH_ORDER = ['ddg', 'bing', 'brave', 'google'];
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
// YouTube's TV page answers only a television: any desktop user-agent is bounced to the normal
// site before the app starts. Ask for it as a Samsung TV browser instead, and keep asking for
// every request that belongs to that page, so the TV app does not fall back to the web player.
const TV_UA = 'Mozilla/5.0 (SMART-TV; Linux; Tizen 7.0) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/6.0 TV Safari/537.36';
const TV_HOST = /(^|\.)youtube\.com$/i;
const TV_PATH = /^\/tv(\/|$)/i;
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
// Every entity in an engine result is decoded: named ones, decimal (&#39;) and hex (&#x27;).
// Bing and friends escape some fields twice (&amp;#x27;), so plain() decodes until the text stops changing.
const NAMED_ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', rsquo: '\u2019', lsquo: '\u2018', ldquo: '\u201c', rdquo: '\u201d', hellip: '\u2026', mdash: '\u2014', ndash: '\u2013', middot: '\u00b7', copy: '\u00a9', reg: '\u00ae', trade: '\u2122', laquo: '\u00ab', raquo: '\u00bb', deg: '\u00b0', euro: '\u20ac', pound: '\u00a3' };
function decodeEnt(s) {
  return String(s).replace(/&#x([0-9a-f]+);/gi, (m, h) => { const n = parseInt(h, 16); return n > 0 && n < 0x110000 ? String.fromCodePoint(n) : m; })
    .replace(/&#(\d+);/g, (m, d) => { const n = +d; return n > 0 && n < 0x110000 ? String.fromCodePoint(n) : m; })
    .replace(/&([a-z][a-z0-9]*);/gi, (m, n) => { const v = NAMED_ENT[n.toLowerCase()]; return v !== undefined ? v : m; });
}
const plain = s => {
  if (s && typeof s === 'object') s = '';
  let t = String(s || '').replace(/<!\[CDATA\[|\]\]>/g, '').replace(/<[^>]*>/g, ' ');
  for (let i = 0; i < 3; i++) { const n = decodeEnt(t); if (n === t) break; t = n; }
  return t.replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim();
};
const siteOf = u => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return ''; } };
const safeOf = s => s === 'off' || s === 'strict' ? s : 'moderate';
// Result links arrive wrapped (google /url?q=, ddg uddg=, bing ck/a, an outbound tracker) and
// carrying campaign parameters. Both are what made two hits for the same page look like two pages.
const TRACK = /^(utm_|fbclid$|gclid$|dclid$|msclkid$|yclid$|igshid$|mc_cid$|mc_eid$|_ga$|ref_src$|spm$|cmpid$)/i;
const SEARCH_HOST = /^https?:\/\/([a-z0-9-]+\.)*(google\.[a-z.]+|bing\.com|duckduckgo\.com|brave\.com|search\.brave\.com)\//i;
function unwrap(href) {
  let u; try { u = new URL(String(href).replace(/&amp;/g, '&'), 'https://x.invalid'); } catch { return ''; }
  for (const k of ['uddg', 'url', 'u', 'q', 'target', 'dest', 'redirect', 'redirect_url']) {
    const v = u.searchParams.get(k);
    if (v && /^https?:\/\//i.test(v)) return v;
  }
  if (/(^|\.)bing\.com$/i.test(u.hostname) && /^\/ck\/a/.test(u.pathname)) {
    const b = u.searchParams.get('u') || '';
    if (/^a1/i.test(b)) {
      try {
        const s = atob(b.slice(2).replace(/-/g, '+').replace(/_/g, '/'));
        if (/^https?:\/\//i.test(s)) return s;
      } catch {}
    }
  }
  return u.href;
}
function canon(href) {
  let u; try { u = new URL(href); } catch { return ''; }
  if (!/^https?:$/.test(u.protocol)) return '';
  u.hash = '';
  for (const k of [...u.searchParams.keys()]) if (TRACK.test(k)) u.searchParams.delete(k);
  u.hostname = u.hostname.toLowerCase();
  return u.href;
}
// The same page reached with its parameters in a different order is one result, but the link itself
// is left in the order the site gave: a signed or order-sensitive URL must still work.
const dedupeKey = href => {
  let u; try { u = new URL(canon(href)); } catch { return ''; }
  u.searchParams.sort();
  return u.href.replace(/\/index\.html$/i, '/').replace(/(.)\/$/, '$1').replace(/^(https?:\/\/)www\./i, '$1');
};
function usable(list) {
  const seen = new Set(), out = [];
  for (const r of list) {
    if (!r || !r.title) continue;
    const href = canon(unwrap(r.url || ''));
    if (!href || SEARCH_HOST.test(href)) continue;
    const k = dedupeKey(href);
    if (!k || seen.has(k)) continue;
    seen.add(k);
    out.push({ title: plain(r.title).slice(0, 200), url: href, snippet: plain(r.snippet || '').slice(0, 400), site: siteOf(href) });
  }
  return out;
}
async function bingSearch(q, ss, signal) {
  const r = await fetch('https://www.bing.com/search?format=rss&count=30&q=' + encodeURIComponent(q) + '&setlang=en&cc=us&adlt=' + safeOf(ss), { headers: { 'user-agent': UA, 'accept-language': 'en' }, signal });
  if (!r.ok) throw new Error('bing ' + r.status);
  const xml = await r.text(), out = [];
  for (const m of xml.matchAll(/<item>([\s\S]*?)<\/item>/g)) {
    const b = m[1], t = /<title>([\s\S]*?)<\/title>/.exec(b), l = /<link>([\s\S]*?)<\/link>/.exec(b), d = /<description>([\s\S]*?)<\/description>/.exec(b);
    if (t && l) out.push({ title: plain(t[1]), url: plain(l[1]), snippet: d ? plain(d[1]) : '' });
  }
  return usable(out);
}
async function braveSearch(q, ss, signal) {
  const r = await fetch('https://search.brave.com/search?q=' + encodeURIComponent(q) + '&source=web&safesearch=' + safeOf(ss), { headers: { 'user-agent': UA, 'accept-language': 'en', accept: 'text/html' }, signal });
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
async function ddgSearch(q, ss, signal) {
  const kp = { off: '1', moderate: '-1', strict: '-2' }[safeOf(ss)] || '-1';
  const r = await fetch('https://html.duckduckgo.com/html/', {
    method: 'POST', body: 'q=' + encodeURIComponent(q) + '&kp=' + kp, signal,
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
async function googleSearch(q, ss, signal) {
  const r = await fetch('https://www.google.com/search?q=' + encodeURIComponent(q) + '&num=20&hl=en&safe=' + (safeOf(ss) === 'off' ? 'off' : 'active'), { headers: { 'user-agent': UA, 'accept-language': 'en', accept: 'text/html' }, signal });
  const html = await r.text();
  if (!/\/url\?q=/.test(html)) throw new Error('google asks every server request for JavaScript');
  const out = [], re = /<a[^>]+href="\/url\?q=([^"&]+)[^"]*"[^>]*>([\s\S]*?)<\/a>/g;
  let m;
  while ((m = re.exec(html))) out.push({ title: plain(m[2]), url: decodeURIComponent(m[1]), snippet: '' });
  return usable(out);
}
const ASK = { bing: bingSearch, brave: braveSearch, ddg: ddgSearch, google: googleSearch };
// Every engine is asked at once with a hard deadline, then the answers are merged. One slow or
// blocked engine used to cost the whole search four requests in a row; now the worst case is a
// single 5s wait, and a page that two engines agree on outranks one that only a single engine
// mentioned. The engine that was picked still leads the merge.
const ASK_MS = 5000;
const ENGINE_WEIGHT = { bing: 1, ddg: 1, brave: 0.95, google: 0.8 };
function askEngine(e, q, ss) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), ASK_MS);
  const kill = () => clearTimeout(timer);
  return ASK[e](q, ss, ctl.signal).then(v => { kill(); return v; }, err => { kill(); throw err; });
}
function whyOf(err) {
  const m = String(err && err.message || err || 'failed');
  return /abort/i.test(m) ? 'timed out' : m.slice(0, 80);
}
async function findResults(q, asked, ss) {
  const order = [asked, ...SEARCH_ORDER.filter(e => e !== asked)];
  const settled = await Promise.allSettled(order.map(e => askEngine(e, q, ss)));
  const tried = [], answered = [];
  settled.forEach((r, i) => {
    if (r.status === 'fulfilled' && r.value.length) answered.push({ e: order[i], list: r.value });
    else tried.push({ e: order[i], why: r.status === 'fulfilled' ? 'no results' : whyOf(r.reason) });
  });
  if (!answered.length) return { engine: null, results: [], tried, sources: [] };
  const byKey = new Map();
  for (const { e, list } of answered) {
    const weight = ENGINE_WEIGHT[e] || 1;
    list.forEach((r, i) => {
      const k = dedupeKey(r.url);
      if (!k) return;
      const score = weight / Math.pow(i + 1, 0.6) + (e === asked ? 0.4 : 0);
      const hit = byKey.get(k);
      if (!hit) return byKey.set(k, { title: r.title, url: r.url, snippet: r.snippet, site: r.site, score, engines: new Set([e]) });
      hit.score += score;
      hit.engines.add(e);
      if (!hit.snippet && r.snippet) hit.snippet = r.snippet;
      if (r.title.length > hit.title.length && r.title.length < 140) hit.title = r.title;
    });
  }
  const all = [...byKey.values()].sort((a, b) => b.score - a.score);
  const results = all.slice(0, 20).map(h => ({ title: h.title, url: h.url, snippet: h.snippet, site: h.site }));
  // Sitelinks for the top hit: other pages on the same site that the engines returned.
  if (results.length) {
    const topSite = results[0].site;
    const sl = all.slice(1).filter(h => h.site === topSite).slice(0, 4)
      .map(h => ({ title: h.title.slice(0, 80), url: h.url, snippet: (h.snippet || '').slice(0, 100) }));
    if (sl.length) results[0].sitelinks = sl;
  }
  return { engine: answered[0].e, results, tried, sources: answered.map(a => a.e) };
}
/* ---- search: images, videos, news, knowledge ------------------------------ */
const BING_OPTS = { 'user-agent': UA, 'accept-language': 'en', accept: 'text/html' };
// Bing keeps each result's data in an m="{...}" attribute with the JSON escaped as HTML entities.
function attrJson(s) {
  return JSON.parse(s.replace(/&quot;/g, '"').replace(/&#39;|&#x27;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&'));
}
function bingBlobs(html) {
  const out = [];
  for (const m of html.matchAll(/\s(?:m|mmeta|vrhm)="(\{[^"]+\})"/g)) { try { out.push(attrJson(m[1])); } catch {} }
  return out;
}
async function bingImages(q, ss, signal) {
  const r = await fetch('https://www.bing.com/images/search?q=' + encodeURIComponent(q) + '&form=HDRSC2&first=1&setlang=en&cc=us&adlt=' + safeOf(ss), { headers: BING_OPTS, signal });
  if (!r.ok) throw new Error('bing images ' + r.status);
  const seen = new Set(), out = [];
  for (const j of bingBlobs(await r.text())) {
    if (!j.murl || !/^https?:\/\//i.test(j.murl)) continue;
    const k = canon(j.murl); if (!k || seen.has(k)) continue; seen.add(k);
    out.push({
      url: j.murl, thumb: /^https?:\/\//i.test(j.turl || '') ? j.turl : '', page: /^https?:\/\//i.test(j.purl || '') ? j.purl : '',
      title: plain(j.t || '').slice(0, 140), desc: plain(j.desc || '').slice(0, 200), site: siteOf(j.purl || j.murl),
    });
    if (out.length >= 40) break;
  }
  return out;
}
async function bingVideos(q, ss, signal) {
  const r = await fetch('https://www.bing.com/videos/search?q=' + encodeURIComponent(q) + '&setlang=en&cc=us&adlt=' + safeOf(ss), { headers: BING_OPTS, signal });
  if (!r.ok) throw new Error('bing videos ' + r.status);
  const seen = new Set(), out = [];
  for (const j of bingBlobs(await r.text())) {
    if (!j.murl || !/^https?:\/\//i.test(j.murl) || !(j.vt || j.du)) continue;
    const k = canon(j.murl); if (!k || seen.has(k)) continue; seen.add(k);
    out.push({
      url: j.murl,
      page: /^https?:\/\//i.test(j.purl || '') ? j.purl : (j.purl ? 'https://www.bing.com' + j.purl : ''),
      thumb: j.thid ? 'https://ts2.mm.bing.net/th?id=' + encodeURIComponent(j.thid) + '&pid=15.1' : '',
      title: plain(j.vt || '').slice(0, 160), duration: String(j.du || '').slice(0, 10),
      desc: plain(j.capt || '').slice(0, 200), site: siteOf(j.murl), author: plain(j.pub || j.cn || '').slice(0, 40),
    });
    if (out.length >= 24) break;
  }
  return out;
}
async function bingNews(q, signal) {
  const r = await fetch('https://www.bing.com/news/search?q=' + encodeURIComponent(q) + '&format=rss&setmkt=en-US&setlang=en&cc=us', { headers: { 'user-agent': UA, 'accept-language': 'en' }, signal });
  if (!r.ok) throw new Error('bing news ' + r.status);
  const out = [];
  for (const m of (await r.text()).matchAll(/<item>([\s\S]*?)<\/item>/g)) {
    const b = m[1], g = re => { const x = re.exec(b); return x ? x[1] : ''; };
    let link = plain(g(/<link>([\s\S]*?)<\/link>/));
    const un = /[?&]url=([^&]+)/.exec(link);
    if (un && /bing\.com/.test(link)) { try { link = decodeURIComponent(un[1]); } catch {} }
    const title = plain(g(/<title>([\s\S]*?)<\/title>/));
    if (!title || !/^https?:\/\//i.test(link)) continue;
    const src = plain(g(/<News:Source>([\s\S]*?)<\/News:Source>/));
    const img = plain(g(/<News:Image>([\s\S]*?)<\/News:Image>/));
    out.push({
      title: title.slice(0, 180), url: link, snippet: plain(g(/<description>([\s\S]*?)<\/description>/)).slice(0, 260),
      source: src || siteOf(link), image: /^https?:\/\//i.test(img) ? img : '', time: plain(g(/<pubDate>([\s\S]*?)<\/pubDate>/)), site: src || siteOf(link),
    });
  }
  return out.slice(0, 24);
}
async function ddgIA(q, signal) {
  const r = await fetch('https://api.duckduckgo.com/?q=' + encodeURIComponent(q) + '&format=json&no_html=1&skip_disambig=1', { headers: { 'user-agent': UA, accept: 'application/json' }, signal });
  if (!r.ok) throw new Error('duckduckgo instant answer ' + r.status);
  const j = await r.json();
  let image = j.Image || '';
  if (image.startsWith('/')) image = 'https://duckduckgo.com' + image;
  if (!/^https?:\/\//i.test(image)) image = '';
  const topics = [...(j.RelatedTopics || [])].flatMap(t => t.Topics ? t.Topics : [t]);
  const related = topics.map(t => ({ text: plain(t.Text || '').slice(0, 60), url: t.FirstURL || '' })).filter(x => x.text).slice(0, 8);
  const infobox = ((j.Infobox && j.Infobox.content) || []).map(x => ({ label: plain(x.label || ''), value: typeof x.value === 'string' ? plain(x.value) : '' })).filter(x => x.label && x.value).slice(0, 8);
  return {
    heading: plain(j.Heading || ''), abstract: plain(j.AbstractText || ''), answer: plain(j.Answer || ''), image,
    url: j.AbstractURL || '', source: plain(j.AbstractSource || ''), infobox, related,
  };
}
/* DuckDuckGo's image and video lists are the steady source: its page hands out a one-use token and its
   JSON endpoints answer with titles, pictures and links. Bing's image list is the fallback — its full
   HTML page sometimes answers with another query's pictures from a datacenter address, its async
   fragment does not. */
const DDG_H = { 'user-agent': UA, 'accept-language': 'en', accept: 'text/html' };
const DDG_J = { 'user-agent': UA, accept: 'application/json', referer: 'https://duckduckgo.com/' };
async function ddgVqd(q, kind, signal) {
  const r = await fetch('https://duckduckgo.com/?q=' + encodeURIComponent(q) + '&iax=' + kind + '&ia=' + kind, { headers: DDG_H, signal });
  const html = await r.text();
  const m = /vqd=["']?([\d-]+)/.exec(html);
  if (!m) throw new Error('duckduckgo gave no token');
  // The token comes with cookies that prove the next call is the same visitor; the image list
  // challenges a bare request from a server address without them.
  let cookie = '';
  try {
    const set = typeof r.headers.getSetCookie === 'function' ? r.headers.getSetCookie() : [];
    cookie = set.map(c => String(c).split(';')[0]).filter(Boolean).join('; ');
  } catch {}
  return { vqd: m[1], cookie };
}
async function ddgImages(q, ss, signal) {
  const { vqd, cookie } = await ddgVqd(q, 'images', signal);
  const kp = { off: '1', moderate: '-1', strict: '-2' }[safeOf(ss)] || '-1';
  const r = await fetch('https://duckduckgo.com/i.js?l=us-en&o=json&q=' + encodeURIComponent(q) + '&vqd=' + vqd + '&f=,,,&p=1&kp=' + kp, { headers: cookie ? { ...DDG_J, cookie } : DDG_J, signal });
  const txt = await r.text();
  let j; try { j = JSON.parse(txt); } catch { throw new Error('i.js ' + r.status + ' non-json ' + txt.slice(0, 60).replace(/\s+/g, ' ')); }
  const seen = new Set(), out = [];
  for (const x of j.results || []) {
    if (!x.image || !/^https?:\/\//i.test(x.image)) continue;
    const k = canon(x.image); if (!k || seen.has(k)) continue; seen.add(k);
    out.push({ url: x.image, thumb: /^https?:\/\//i.test(x.thumbnail || '') ? x.thumbnail : '', page: /^https?:\/\//i.test(x.url || '') ? x.url : '',
      title: plain(x.title || '').slice(0, 140), desc: '', site: siteOf(x.url || x.image) });
  }
  if (!out.length) throw new Error('i.js ' + r.status + ' raw ' + ((j.results || []).length) + ' ' + (j.results && j.results[0] ? Object.keys(j.results[0]).join(',') : txt.slice(0, 60)));
  return out.slice(0, 40);
}
async function ddgVideos(q, ss, signal) {
  const { vqd, cookie } = await ddgVqd(q, 'videos', signal);
  const kp = { off: '1', moderate: '-1', strict: '-2' }[safeOf(ss)] || '-1';
  const r = await fetch('https://duckduckgo.com/v.js?l=us-en&o=json&q=' + encodeURIComponent(q) + '&vqd=' + vqd + '&f=,,,&p=1&kp=' + kp, { headers: cookie ? { ...DDG_J, cookie } : DDG_J, signal });
  if (!r.ok) throw new Error('duckduckgo videos ' + r.status);
  const j = await r.json(), seen = new Set(), out = [];
  for (const x of j.results || []) {
    const link = x.content || x.url || '';
    if (!/^https?:\/\//i.test(link)) continue;
    const k = canon(link); if (!k || seen.has(k)) continue; seen.add(k);
    const img = (x.images && (x.images.large || x.images.medium || x.images.motion)) || '';
    out.push({ url: link, page: '', thumb: /^https?:\/\//i.test(img) ? img : '', title: plain(x.title || '').slice(0, 160),
      duration: String(x.duration || '').slice(0, 10), desc: plain(x.description || '').slice(0, 200),
      site: siteOf(link), author: plain(x.publisher || x.uploader || '').slice(0, 40) });
  }
  return out.slice(0, 24);
}
/* Openverse (WordPress's CC picture index) answers a server address without a challenge, so it is the
   fallback when DuckDuckGo's image list is challenged. */
async function openverseImages(q, ss, signal) {
  const r = await fetch('https://api.openverse.org/v1/images/?page_size=32&q=' + encodeURIComponent(q) + (safeOf(ss) === 'strict' ? '&mature=false' : ''), { headers: { 'user-agent': 'copper-lite/' + VERSION, accept: 'application/json' }, signal });
  if (!r.ok) throw new Error('openverse ' + r.status);
  const j = await r.json(), seen = new Set(), out = [];
  for (const x of j.results || []) {
    if (!x.url || !/^https?:\/\//i.test(x.url) || x.mature) continue;
    const k = canon(x.url); if (!k || seen.has(k)) continue; seen.add(k);
    out.push({ url: x.url, thumb: /^https?:\/\//i.test(x.thumbnail || '') ? x.thumbnail : x.url, page: x.foreign_landing_url || '',
      title: plain(x.title || '').slice(0, 140), desc: '', site: x.source || siteOf(x.foreign_landing_url || x.url) });
  }
  return out.slice(0, 40);
}
/* Wikimedia Commons answers any address with a named agent and is not tied to a daily key, so it is the
   last steady list before Bing, whose image files sometimes answer with another query's pictures. */
async function wikiImages(q, ss, signal) {
  const r = await fetch('https://commons.wikimedia.org/w/rest.php/v1/search/page?q=' + encodeURIComponent(q) + '&limit=40', { headers: { 'user-agent': 'copper-lite/' + VERSION + ' (https://copper.gghh.workers.dev)', accept: 'application/json' }, signal });
  if (!r.ok) throw new Error('wikimedia ' + r.status);
  const j = await r.json();
  const sized = (u, w) => String(u).replace(/\/\d+px-/, '/' + w + 'px-');
  const seen = new Set(), out = [];
  for (const p of j.pages || []) {
    const t = p.thumbnail && p.thumbnail.url;
    if (!t || !/^https?:\/\//i.test(t) || /\.svg/i.test(t)) continue;
    const k = canon(sized(t, 500)); if (!k || seen.has(k)) continue; seen.add(k);
    const name = String(p.title || '').replace(/^(File|Category):/i, '').replace(/\.[a-z0-9]+$/i, '').replace(/_/g, ' ').trim();
    out.push({ url: sized(t, 960), thumb: sized(t, 500), page: 'https://commons.wikimedia.org/wiki/' + encodeURIComponent(p.key || p.title || ''),
      title: plain(name).slice(0, 140), desc: plain(p.description || '').slice(0, 200), site: 'Wikimedia Commons' });
  }
  return out.slice(0, 40);
}
async function findImages(q, ss, signal) {
  let why = '';
  try { const list = await ddgImages(q, ss, signal); if (list.length) return { list, why: 'ddg' }; why = 'empty'; } catch (e) { why = whyOf(e); }
  try { const list = await wikiImages(q, ss, signal); if (list.length) return { list, why: 'wiki (' + why + ')' }; why += ' / wiki empty'; } catch (e) { why += ' / wiki ' + whyOf(e); }
  try { const list = await openverseImages(q, ss, signal); if (list.length) return { list, why: 'openverse (' + why + ')' }; why += ' / openverse empty'; } catch (e) { why += ' / openverse ' + whyOf(e); }
  const r = await fetch('https://www.bing.com/images/async?q=' + encodeURIComponent(q) + '&first=1&count=35&mmasync=1&setlang=en&cc=us&adlt=' + safeOf(ss), { headers: BING_OPTS, signal });
  if (!r.ok) throw new Error('bing images ' + r.status + ' / ddg ' + why);
  const seen = new Set(), out = [];
  for (const j of bingBlobs(await r.text())) {
    if (!j.murl || !/^https?:\/\//i.test(j.murl)) continue;
    const k = canon(j.murl); if (!k || seen.has(k)) continue; seen.add(k);
    out.push({ url: j.murl, thumb: /^https?:\/\//i.test(j.turl || '') ? j.turl : '', page: /^https?:\/\//i.test(j.purl || '') ? j.purl : '',
      title: plain(j.t || '').slice(0, 140), desc: plain(j.desc || '').slice(0, 200), site: siteOf(j.purl || j.murl) });
    if (out.length >= 40) break;
  }
  const kept = keepRelevant(out, q);
  return { list: kept, why: 'bing / ddg ' + why };
}
// Bing sometimes answers a server address with another query's pictures, so its lists are kept
// only when an item at least mentions a word of the query.
function tokensOf(q) { const w = String(q).toLowerCase().split(/[^a-z0-9]+/).filter(x => x.length >= 3); return w.length ? w : String(q).toLowerCase().split(/[^a-z0-9]+/).filter(Boolean); }
function keepRelevant(list, q) {
  const tk = tokensOf(q); if (!tk.length) return list;
  return list.filter(x => {
    let host = ''; try { host = new URL(x.page).hostname; } catch {}
    const h = (x.title + ' ' + (x.desc || '') + ' ' + (x.site || '') + ' ' + host).toLowerCase();
    return tk.some(t => h.includes(t));
  });
}
/* DuckDuckGo's video list refuses a server address after a few calls, so two public YouTube
   front-ends (Invidious and Piped) answer next, and Bing's list is the last resort. */
const fmtDur = s => { s = Math.max(0, parseInt(s, 10) || 0); const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60, p = n => String(n).padStart(2, '0'); return h ? h + ':' + p(m) + ':' + p(x) : p(m) + ':' + p(x); };
async function invidiousVideos(q, signal) {
  const r = await fetch('https://invidious.materialio.us/api/v1/search?q=' + encodeURIComponent(q) + '&type=video', { headers: { 'user-agent': UA, accept: 'application/json' }, signal });
  if (!r.ok) throw new Error('invidious ' + r.status);
  const j = await r.json(); if (!Array.isArray(j)) throw new Error('invidious non-list');
  const seen = new Set(), out = [];
  for (const x of j) {
    if (!x || !x.videoId || !x.title || x.liveNow) continue;
    const link = 'https://www.youtube.com/watch?v=' + x.videoId;
    const k = canon(link); if (!k || seen.has(k)) continue; seen.add(k);
    const th = (x.videoThumbnails || []).filter(t => /^https:\/\//i.test(t.url || '')).sort((a, b) => (b.width || 0) - (a.width || 0))[0];
    out.push({ url: link, page: '', thumb: 'https://i.ytimg.com/vi/' + x.videoId + '/hqdefault.jpg', title: plain(x.title).slice(0, 160),
      duration: fmtDur(x.lengthSeconds), desc: plain(x.description || '').slice(0, 200), site: 'youtube.com', author: plain(x.author || '').slice(0, 40) });
    if (out.length >= 24) break;
  }
  return out;
}
async function pipedVideos(q, signal) {
  const r = await fetch('https://api.piped.private.coffee/search?q=' + encodeURIComponent(q) + '&filter=videos', { headers: { 'user-agent': UA, accept: 'application/json' }, signal });
  if (!r.ok) throw new Error('piped ' + r.status);
  const j = await r.json(); const arr = (j && j.items) || []; if (!Array.isArray(arr)) throw new Error('piped non-list');
  const seen = new Set(), out = [];
  for (const x of arr) {
    const id = /(?:\?|&)v=([\w-]{6,})/.exec(String(x.url || '')); if (!id || !x.title) continue;
    const link = 'https://www.youtube.com/watch?v=' + id[1];
    const k = canon(link); if (!k || seen.has(k)) continue; seen.add(k);
    out.push({ url: link, page: '', thumb: 'https://i.ytimg.com/vi/' + id[1] + '/hqdefault.jpg', title: plain(x.title).slice(0, 160),
      duration: fmtDur(x.duration), desc: plain(x.shortDescription || '').slice(0, 200), site: 'youtube.com', author: plain(x.uploaderName || '').slice(0, 40) });
    if (out.length >= 24) break;
  }
  return out;
}
async function findVideos(q, ss, signal) {
  let why = '';
  for (let i = 0; i < 2; i++) {
    try { const list = await ddgVideos(q, ss, signal); if (list.length) return { list, why: 'ddg' }; why += 'empty;'; } catch (e) { why += whyOf(e) + ';'; }
  }
  try { const list = await invidiousVideos(q, signal); if (list.length) return { list, why: 'invidious' }; why += 'inv empty;'; } catch (e) { why += 'inv ' + whyOf(e) + ';'; }
  try { const list = await pipedVideos(q, signal); if (list.length) return { list, why: 'piped' }; why += 'piped empty;'; } catch (e) { why += 'piped ' + whyOf(e) + ';'; }
  let bing = []; try { bing = keepRelevant(await bingVideos(q, ss, signal), q); } catch (e) { why += 'bing ' + whyOf(e); }
  return { list: bing, why: 'bing ' + bing.length + ' / ' + why };
}
/* Pictures from other sites often refuse to load in a frame, so image previews go through here. */
async function imageProxy(self, req, ctx, hdr) {
  const raw = self.searchParams.get('u') || '';
  let u; try { u = new URL(raw); } catch { return new Response('bad image url', { status: 400, headers: hdr }); }
  if (!/^https?:$/.test(u.protocol) || PRIVATE.test(u.hostname)) return new Response('bad image url', { status: 400, headers: hdr });
  const cache = caches.default;
  const key = new Request('https://search.cache/img/v1/' + encodeURIComponent(u.href));
  const hit = await cache.match(key);
  if (hit) return new Response(hit.body, { headers: { ...hdr, 'content-type': hit.headers.get('content-type') || 'image/jpeg', 'cache-control': 'public, max-age=86400' } });
  let up;
  try { up = await fetch(u.href, { headers: { 'user-agent': UA, accept: 'image/avif,image/webp,image/*,*/*;q=0.8', referer: u.origin + '/' } }); }
  catch { return new Response('could not reach the image', { status: 502, headers: hdr }); }
  const type = up.headers.get('content-type') || '';
  if (!up.ok || !/^image\//i.test(type)) return new Response('not an image', { status: 502, headers: hdr });
  const res = new Response(up.body, { headers: { ...hdr, 'content-type': type, 'cache-control': 'public, max-age=86400' } });
  ctx.waitUntil(cache.put(key, res.clone()));
  return res;
}
function searchHtml(q, asked, found) {
  const chips = SEARCH_ORDER.map(e => `<a class="chip${e === asked ? ' on' : ''}" href="/search?q=${encodeURIComponent(q)}&e=${e}">${SEARCH_NAME[e]}</a>`).join('');
  const rows = found.results.map((r, i) => `<a class="r" href="/?url=${encodeURIComponent(r.url)}" data-u="${esc(r.url)}">
    <span class="n">${i + 1}</span><span class="u">${esc(r.site)}</span>
    <h3>${esc(plain(r.title))}</h3>
    ${r.snippet ? `<p>${esc(plain(r.snippet))}</p>` : ''}
  </a>`).join('');
  const note = found.note ? `<p class="note">${esc(found.note)}</p>` : '';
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
async function searchRoute(req, self, ctx) {
  // cross-origin-embedder-policy is what lets Copper's isolated page frame this document at all;
  // without it Chrome refuses the frame with ERR_BLOCKED_BY_RESPONSE and the tab looks blank.
  const cors = { 'access-control-allow-origin': '*', 'cross-origin-resource-policy': 'cross-origin', 'cross-origin-embedder-policy': 'credentialless', 'cache-control': 'public, max-age=600' };
  if (!permitted(req, self)) return new Response(JSON.stringify({ error: 'blocked' }), { status: 403, headers: { ...cors, 'content-type': 'application/json' } });
  const type = (self.searchParams.get('type') || 'web').toLowerCase();
  if (type === 'img') return imageProxy(self, req, ctx, cors);
  const json = self.searchParams.get('format') === 'json' || (req.headers.get('accept') || '').includes('application/json') || type !== 'web';
  const ctype = json ? 'application/json' : 'text/html; charset=utf-8';
  const q = (self.searchParams.get('q') || '').replace(/\s+/g, ' ').trim().slice(0, 160);
  const asked = (self.searchParams.get('e') || 'ddg').toLowerCase();
  const safe = safeOf((self.searchParams.get('ss') || 'moderate').toLowerCase());
  if (!q) return new Response(JSON.stringify({ error: 'missing q' }), { status: 400, headers: { ...cors, 'content-type': ctype } });
  if (!ASK[asked]) return new Response(JSON.stringify({ error: 'unknown engine' }), { status: 400, headers: { ...cors, 'content-type': ctype } });
  const cache = caches.default;
  const ck = new Request(`https://search.cache/v11/${json ? 'j' : 'h'}/${type}/${asked}/${safe}/${encodeURIComponent(q.toLowerCase())}`);
  const hit = await cache.match(ck);
  if (hit) return new Response(hit.body, { headers: { ...cors, 'content-type': ctype } });
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), type === 'web' ? ASK_MS + 1000 : 12000);
  let body = '', keep = false;
  try {
    if (type === 'images') {
      const found = await findImages(q, safe, ctl.signal);
      body = JSON.stringify({ q, images: found.list }); keep = found.list.length > 0;
    } else if (type === 'videos') {
      const found = await findVideos(q, safe, ctl.signal);
      body = JSON.stringify({ q, videos: found.list }); keep = found.list.length > 0;
    } else if (type === 'news') {
      const list = await bingNews(q, ctl.signal);
      body = JSON.stringify({ q, news: list }); keep = list.length > 0;
    } else if (type === 'ia') {
      const ia = await ddgIA(q, ctl.signal);
      body = JSON.stringify({ q, ia }); keep = true;
    } else {
      const found = await findResults(q, asked, safe);
      const sources = (found.sources || []).map(e => SEARCH_NAME[e]);
      found.note = !found.engine ? ''
        : found.engine !== asked ? `${SEARCH_NAME[asked]} won't answer Copper's server, so these are ${SEARCH_NAME[found.engine]} results.`
        : sources.length > 1 ? `merged from ${sources.join(' · ')}` : '';
      body = json
        ? JSON.stringify({ q, asked, engine: found.engine, fellBack: !!found.engine && found.engine !== asked, sources: found.sources || [],
            results: found.results, tried: found.tried, note: found.note, safe })
        : searchHtml(q, asked, found);
      keep = found.results.length > 0;
    }
  } catch (err) {
    return new Response(JSON.stringify({ error: whyOf(err) }), { status: 502, headers: { ...cors, 'content-type': 'application/json', 'cache-control': 'no-store' } });
  } finally { clearTimeout(timer); }
  const res = new Response(body, { headers: { ...cors, 'content-type': ctype } });
  if (keep) ctx.waitUntil(cache.put(ck, res.clone()));
  return res;
}

/* ---- omnibox APIs ---------------------------------------------------------
   /api/suggest proxies DuckDuckGo's autocomplete list. /api/linkcheck asks Nocturne's public
   link checker whether common school filters block a URL. Both answer JSON with CORS headers and
   cache good answers; failures return a small JSON error so the browser can hide the UI quietly. */
const OMNIBOX_CORS = { 'access-control-allow-origin': '*', 'access-control-allow-methods': 'GET, OPTIONS', 'access-control-allow-headers': 'Content-Type', 'access-control-max-age': '86400', 'cross-origin-resource-policy': 'cross-origin', 'cross-origin-embedder-policy': 'credentialless' };
const OMNIBOX_TTL = 900; // 15 minutes for link checks
const SUGGEST_TTL = 600; // 10 minutes for autocomplete
const LINKCHECK_BASES = ['https://lc.nocturne.lol/api/v1/linkcheck', 'https://nocturne.lol/api/v1/linkcheck'];
let linkcheckBase = 0; // remember which host answered last in this isolate
function omniJson(body, status = 200, extra = {}) {
  return new Response(JSON.stringify(body), { status, headers: { ...OMNIBOX_CORS, 'content-type': 'application/json; charset=utf-8', ...extra } });
}
function omniOptions(req) {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: OMNIBOX_CORS });
  if (req.method !== 'GET') return omniJson({ error: 'method not allowed' }, 405, { 'cache-control': 'no-store' });
  return null;
}
async function omniFetch(url, opts, ms) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), ms);
  try { return await fetch(url, { ...opts, signal: ctl.signal }); }
  finally { clearTimeout(timer); }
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
async function suggestRoute(req, self, ctx) {
  const opt = omniOptions(req); if (opt) return opt;
  const q = (self.searchParams.get('q') || '').replace(/\s+/g, ' ').trim().slice(0, 160);
  if (!q) return omniJson({ error: 'missing q', q: '', suggestions: [] }, 400, { 'cache-control': 'no-store' });
  const cache = caches.default;
  const ck = new Request('https://suggest.cache/v1/' + encodeURIComponent(q.toLowerCase()));
  try {
    const hit = await cache.match(ck);
    if (hit) return new Response(hit.body, { headers: { ...OMNIBOX_CORS, 'content-type': 'application/json; charset=utf-8', 'cache-control': 'public, max-age=' + SUGGEST_TTL } });
  } catch {}
  try {
    const r = await omniFetch('https://ac.duckduckgo.com/ac/?q=' + encodeURIComponent(q) + '&type=list', { headers: { 'user-agent': UA, 'accept': 'application/json, text/javascript, */*' } }, 4500);
    if (!r.ok) throw new Error('suggest ' + r.status);
    const suggestions = cleanSuggestions(await r.json());
    const res = omniJson({ q, suggestions }, 200, { 'cache-control': 'public, max-age=' + SUGGEST_TTL });
    if (suggestions.length) ctx.waitUntil(cache.put(ck, res.clone()).catch(() => {}));
    return res;
  } catch {
    return omniJson({ error: 'suggest unavailable', q, suggestions: [] }, 502, { 'cache-control': 'no-store' });
  }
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
async function linkcheckRoute(req, self, ctx) {
  const opt = omniOptions(req); if (opt) return opt;
  const url = validLinkcheckUrl((self.searchParams.get('url') || '').trim());
  if (!url) return omniJson({ error: 'invalid url' }, 400, { 'cache-control': 'no-store' });
  const cache = caches.default;
  const ck = new Request('https://linkcheck.cache/v1/' + encodeURIComponent(url));
  try {
    const hit = await cache.match(ck);
    if (hit) return new Response(hit.body, { headers: { ...OMNIBOX_CORS, 'content-type': 'application/json; charset=utf-8', 'cache-control': 'public, max-age=' + OMNIBOX_TTL } });
  } catch {}
  let clean = null;
  for (let n = 0; n < LINKCHECK_BASES.length; n++) {
    const idx = (linkcheckBase + n) % LINKCHECK_BASES.length;
    const base = LINKCHECK_BASES[idx];
    try {
      const r = await omniFetch(base + '?url=' + encodeURIComponent(url) + '&filters=all', { headers: { 'user-agent': UA, 'accept': 'application/json' } }, idx === 0 ? 6000 : 15000);
      if (!r.ok) throw new Error('linkcheck ' + r.status);
      clean = cleanLinkcheck(await r.json(), url);
      if (!clean) throw new Error('bad linkcheck reply');
      linkcheckBase = idx;
      break;
    } catch {}
  }
  if (!clean) return omniJson({ error: 'link check unavailable' }, 502, { 'cache-control': 'no-store' });
  const res = omniJson(clean, 200, { 'cache-control': 'public, max-age=' + OMNIBOX_TTL });
  ctx.waitUntil(cache.put(ck, res.clone()).catch(() => {}));
  return res;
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
// MangaDex now runs a proof-of-work bot check (POWBlock) in front of its files, and it challenges
// anyone who looks like a browser coming from a server: a Chrome user-agent gets the "Browser
// verification" page instead of the picture. Its own advice is not to impersonate a browser, and
// that is exactly right — the same cover asked for as copper-lite comes back as a JPEG. So the
// image host is told who is calling, the same way the API already is.
const MG_AGENT = 'copper-lite/' + VERSION;
// A mirror that is not in ALLOWED — a fresh here.now slug, the sandboxed iko page — may still read
// the shelf: it is public metadata and public pictures, and the other answer is a manga tab that
// says "blocked" on a link the site itself was just published to. Only these two routes.
const MG_MIRROR = /^https:\/\/([a-z0-9-]+\.)+(here\.now|iko\.run)$/i;
function mangaPermitted(req, self) {
  if (permitted(req, self)) return true;
  let src = req.headers.get('origin') || '';
  if (!src) { try { src = new URL(req.headers.get('referer')).origin; } catch {} }
  return MG_MIRROR.test(src);
}
async function mangaRoute(req, self, ctx) {
  const cors = { 'access-control-allow-origin': '*', 'cross-origin-resource-policy': 'cross-origin' };
  const json = o => new Response(JSON.stringify(o), { status: 400, headers: { ...cors, 'content-type': 'application/json' } });
  if (!mangaPermitted(req, self)) return json({ error: 'blocked' });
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
  // v2: the earlier version cached the bot-check page as a cover for a month, so every cover stayed
  // a blank frame even after the fetch was repaired. A new prefix asks the host again.
  const key = new Request('https://manga.cache/img/v2/' + encodeURIComponent(img.href));
  const hit = await cache.match(key);
  const cacheFor = cover ? 'public, max-age=2592000, immutable' : 'public, max-age=86400';
  if (hit) return new Response(hit.body, { headers: { ...cors, 'content-type': hit.headers.get('content-type') || 'image/jpeg', 'cache-control': cacheFor } });
  let up;
  try {
    up = await fetch(img.href, { headers: { 'user-agent': MG_AGENT,
      accept: 'image/avif,image/webp,image/*,*/*;q=0.8', referer: 'https://mangadex.org/' } });
  } catch { return new Response('could not reach the image host', { status: 502, headers: cors }); }
  const type = up.headers.get('content-type') || '';
  // The bot check answers 200 with an HTML page, and handing that back as the picture is why every
  // cover was an empty frame: the <img> got a web page, could not decode it, and showed nothing.
  // A refused picture is now a plain 502, which the page can draw as a placeholder.
  if (!up.ok || !/^image\//i.test(type)) {
    return new Response('the image host refused that picture', { status: 502, headers: { ...cors, 'content-type': 'text/plain', 'cache-control': 'no-store' } });
  }
  const res = new Response(up.body, { status: 200, headers: { ...cors, 'content-type': type, 'cache-control': cacheFor } });
  if (cover) ctx.waitUntil(cache.put(key, res.clone()));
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
    const isFrameNav = req.method === 'GET' && ((req.headers.get('sec-fetch-dest') || '') === 'iframe' || (req.headers.get('accept') || '').includes('text/html'));
    const fail = (code, msg, status = 502) => isFrameNav ? faultBridge(code, msg) : new Response(msg, { status, headers: { ...cors, 'cache-control': 'no-store' } });
    let raw = self.searchParams.get('url');
    if (!raw && self.pathname.startsWith('/p/')) {
      try { const t = new URL(self.pathname.slice(3) + self.search); if (/^https?:$/.test(t.protocol)) raw = t.href; } catch {}
    }
    if (self.pathname === '/search') return searchRoute(req, self, ctx);
    if (self.pathname === '/api/suggest') return suggestRoute(req, self, ctx);
    if (self.pathname === '/api/linkcheck') return linkcheckRoute(req, self, ctx);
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
    if (!permitted(req, self)) return fail('LT02', 'The Lite worker does not allow this Copper address.', 403);
    let target;
    try { target = new URL(raw); } catch { return fail('LT01', 'bad url', 400); }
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
    if (!/^https?:$/.test(target.protocol) || PRIVATE.test(target.hostname)) return fail('LT02', 'The Lite worker blocked that target address.', 403);

    const P = self.origin;
    const pk = (self.searchParams.get('pk') || '').slice(0, 20);
    const enc = u => String(u).replace(/%/g, '%25').replace(/&/g, '%26').replace(/#/g, '%23').replace(/\+/g, '%2B');
    // Two forms, same meaning. Without a query the address keeps the site's path visible
    // (/p/https://youtube.com/s/_/js/...), which loaders that inspect their own script URL need;
    // anything carrying a query stays in ?url= form where it cannot be misread.
    const px = u => {
      let a; try { a = new URL(u); } catch { return u; }
      if (!a.search) return `${P}/p/${a.href}${pk ? '?pk=' + encodeURIComponent(pk) : ''}`;
      return `${P}/?url=${enc(a.href)}${pk ? '&pk=' + encodeURIComponent(pk) : ''}`;
    };
    const abs = v => { try { return v && !SKIP.test(v.trim()) ? new URL(v.trim(), target).href : null; } catch { return null; } };
    const rw = v => { const a = abs(v); return a ? px(a) : v; };

    const ck = tagOf(baseDomain(target.hostname));
    // Data APIs (the manga lists) challenge anything that looks like a browser coming from a
    // datacenter, so those calls go out as our own client rather than with the visitor's user-agent.
    const json = (req.headers.get('accept') || '').includes('application/json');
    // Pass the request through the way the site's own page would send it. Sites decide whether a
    // request is real from custom headers (authorization, x-csrf-token, x-requested-with), the
    // Origin/Referer pair and the sec-fetch-* set; forwarding only a handful of them is exactly
    // what makes a sign-in or an age gate answer "not eligible". Only headers describing Copper's
    // own origin are rebuilt, and hop-by-hop ones are dropped.
    const DROP_REQ = /^(host|connection|keep-alive|proxy-|te|trailer|transfer-encoding|upgrade|cookie|origin|referer|accept-encoding|content-length|cf-|cdn-loop|x-forwarded-|x-real-ip|true-client-ip)/i;
    const h = {};
    for (const [k, v] of req.headers) if (!DROP_REQ.test(k)) h[k] = v;
    h['user-agent'] = json ? 'copper-lite/' + VERSION : (req.headers.get('user-agent') || 'Mozilla/5.0');
    if (TV_HOST.test(target.hostname) && (TV_PATH.test(target.pathname) || /\/tv(\/|$|\?|#)/.test(req.headers.get('referer') || '')))
      h['user-agent'] = TV_UA;
    if (!h.accept) h.accept = '*/*';
    if (!h['accept-language']) h['accept-language'] = 'en';
    h.referer = upstreamReferer(req, target, self);
    if (!/^(GET|HEAD)$/i.test(req.method)) h.origin = target.origin;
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
    catch (e) {
      const msg = 'could not reach ' + target.host;
      return isFrameNav ? faultBridge(faultCodeOf(e), msg + (e && e.message ? ' · ' + e.message : '')) : new Response(msg, { status: 502, headers: cors });
    }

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
        if (self.searchParams.get('rd')) return isFrameNav ? faultBridge('NT02', 'The site keeps redirecting to itself.') : new Response('this site keeps redirecting to itself', { status: 502, headers: cors });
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

    const inject = `<script>(()=>{const P=${JSON.stringify(P)},T=${JSON.stringify(target.href)},K=${JSON.stringify(pk)},CK=${JSON.stringify(tagOf(baseDomain(target.hostname)))},SX=K?'&pk='+encodeURIComponent(K):'';
document.addEventListener('keydown',e=>{if(K&&e.key===K&&!e.ctrlKey&&!e.metaKey&&!e.altKey){e.preventDefault();parent.postMessage({copperPanic:1},'*')}},true);
const R=u=>{try{if(typeof u!=='string')u=String(u);const a=new URL(u,T);if(a.origin===P||!/^https?:/.test(a.protocol))return u;if(a.search)return P+'/?url='+encodeURIComponent(a.href)+SX;return P+'/p/'+a.href+(K?'?pk='+encodeURIComponent(K):'')}catch{return u}};
const f=window.fetch;window.fetch=(i,o)=>f(i instanceof Request?new Request(R(i.url),i):R(i),o);
const x=XMLHttpRequest.prototype.open;XMLHttpRequest.prototype.open=function(m,u,...r){return x.call(this,m,R(u),...r)};
const wo=window.open;window.open=(u,...r)=>wo(u?R(u):u,...r);
addEventListener('message',e=>{if(parent!==window&&e.source===parent&&e.data&&e.data.copperNav){e.data.copperNav==='back'?history.back():history.forward()}});
const say=()=>{if(parent!==window)parent.postMessage({copperPage:{u:T,t:document.title}},'*')};
document.addEventListener('DOMContentLoaded',say);addEventListener('load',say);
const ifd=Object.getOwnPropertyDescriptor(HTMLIFrameElement.prototype,'src');if(ifd&&ifd.set)Object.defineProperty(HTMLIFrameElement.prototype,'src',{get:ifd.get,set(v){ifd.set.call(this,v?R(v):v)},configurable:true});
// A player assigns video.src (and source.src) in JavaScript long after the page loaded, so the
// HTML rewriter never sees the URL: it went straight to the site's CDN, which answered an error
// page instead of media and showed "we're having trouble playing this video". Rewriting the
// property puts the media request back through the worker, cookies and range requests included.
const msp=el=>{try{const d=Object.getOwnPropertyDescriptor(el.prototype,'src');if(d&&d.set)Object.defineProperty(el.prototype,'src',{get:d.get,set(v){d.set.call(this,v?R(v):v)},configurable:true})}catch{}};
msp(HTMLMediaElement);if(typeof HTMLSourceElement!=='undefined')msp(HTMLSourceElement);if(typeof HTMLTrackElement!=='undefined')msp(HTMLTrackElement);
// Images and beacons built in JavaScript are how a site checks that its cookie is there (TikTok
// asks /ttwid/check/ with an image). Unrewritten, that check hit the worker's own root, 404'd, and
// the site decided the session was never established.
msp(HTMLImageElement);
const sb=navigator.sendBeacon&&navigator.sendBeacon.bind(navigator);if(sb)navigator.sendBeacon=(u,d)=>sb(R(u),d);
// The rest of the runtime surface: scripts and stylesheets the page appends, form actions it
// changes, responsive images it builds, and event streams. Each of these used to reach the site
// directly and either fail CORS or leave the proxy.
msp(HTMLScriptElement);
try{const lh=Object.getOwnPropertyDescriptor(HTMLLinkElement.prototype,'href');if(lh&&lh.set)Object.defineProperty(HTMLLinkElement.prototype,'href',{get:lh.get,set(v){lh.set.call(this,v?R(v):v)},configurable:true})}catch{}
try{const fa=Object.getOwnPropertyDescriptor(HTMLFormElement.prototype,'action');if(fa&&fa.set)Object.defineProperty(HTMLFormElement.prototype,'action',{get:fa.get,set(v){fa.set.call(this,v?R(v):v)},configurable:true})}catch{}
try{const ssd=Object.getOwnPropertyDescriptor(HTMLImageElement.prototype,'srcset');if(ssd&&ssd.set)Object.defineProperty(HTMLImageElement.prototype,'srcset',{get:ssd.get,set(v){ssd.set.call(this,v?String(v).split(',').map(function(q){var a=q.trim().split(' ');a[0]=R(a[0]);return a.join(' ')}).join(', '):v)},configurable:true})}catch{}
// Web Workers are how editors and games offload work (Scratch's editor builds one for image
// loading). An unrewritten worker URL resolves against the worker's origin, is blocked or 404s,
// and the app silently never mounts.
const WK=window.Worker;
if(WK){const W2=function(u,o){let q=u;try{if(u instanceof URL)q=u.href;if(typeof q==='string')q=R(q)}catch{};return new WK(q,o)};W2.prototype=WK.prototype;window.Worker=W2}
const SWK=window.SharedWorker;
if(SWK){const S2=function(u,o){let q=u;try{if(u instanceof URL)q=u.href;if(typeof q==='string')q=R(q)}catch{};return new SWK(q,o)};S2.prototype=SWK.prototype;window.SharedWorker=S2}
const ES=window.EventSource;if(ES){const E2=function(u,c){return new ES(R(u),c)};E2.prototype=ES.prototype;E2.CONNECTING=0;E2.OPEN=1;E2.CLOSED=2;window.EventSource=E2}
const sa=Element.prototype.setAttribute;Element.prototype.setAttribute=function(n,v){const media=n==='src'&&v&&(this instanceof HTMLIFrameElement||this instanceof HTMLMediaElement||(typeof HTMLSourceElement!=='undefined'&&this instanceof HTMLSourceElement)||(typeof HTMLTrackElement!=='undefined'&&this instanceof HTMLTrackElement));return sa.call(this,n,media?R(v):v)};
['pushState','replaceState'].forEach(k=>{const o=history[k];history[k]=function(s,t,u){try{return o.call(this,s,t,u==null?u:R(String(u)))}catch{try{return o.call(this,s,t)}catch{}}}});const go=u=>location.href=R(u);
try{if(navigator.serviceWorker)navigator.serviceWorker.register=()=>Promise.reject(new Error('Copper: no service workers inside a proxied page'))}catch{}
const dc=Object.getOwnPropertyDescriptor(Document.prototype,'cookie');
const setck=v=>{const i=v.indexOf('=');if(i<=0)return;const ps=v.split(';'),keep=ps.slice(1).map(a=>a.trim()).filter(a=>/^(expires|max-age)=/i.test(a));dc.set.call(document,CK+ps[0].trim()+(keep.length?'; '+keep.join('; '):'')+'; Path=/; SameSite=None; Secure')};
if(dc&&dc.get&&dc.set)try{Object.defineProperty(document,'cookie',{configurable:true,
  get(){return (dc.get.call(document)||'').split(';').map(s=>s.trim()).filter(s=>s.startsWith(CK)).map(s=>s.slice(CK.length)).join('; ')},
  set(v){setck(v)}})}catch{}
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
