/* Build a single-file SVG copy of Copper in dist/copper.svg.
   Built-in modules only: reads public/, inlines local CSS/JS and small assets, then wraps
   the HTML in an SVG bootstrapper so it renders when served as image/svg+xml (for hosts
   such as jsDelivr that serve .html as text/plain). public/ is never modified. */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PUBLIC = path.join(ROOT, 'public');
const DIST = path.join(ROOT, 'dist');
const OUT = path.join(DIST, 'copper.svg');

const MIME = {
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml'
};

const isExternal = ref => /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(ref);
const cleanRef = ref => String(ref || '').trim().split(/[?#]/)[0];
const inside = abs => abs === PUBLIC || abs.startsWith(PUBLIC + path.sep);

function resolvePublic(ref) {
  const clean = cleanRef(ref);
  if (!clean || isExternal(clean)) return null;
  const rel = clean.replace(/^\/+/, '');
  const abs = path.resolve(PUBLIC, rel);
  return inside(abs) && fs.existsSync(abs) && fs.statSync(abs).isFile() ? abs : null;
}

function dataUri(abs) {
  const mime = MIME[path.extname(abs).toLowerCase()] || 'application/octet-stream';
  return 'data:' + mime + ';base64,' + fs.readFileSync(abs).toString('base64');
}

function inlineCss(abs) {
  let css = fs.readFileSync(abs, 'utf8');
  css = css.replace(/url\(\s*(['"]?)([^'")]+)\1\s*\)/gi, (full, quote, ref) => {
    const clean = cleanRef(ref);
    if (!clean || isExternal(clean) || clean.startsWith('#')) return full;
    const target = clean.startsWith('/')
      ? resolvePublic(clean)
      : (() => {
          const candidate = path.resolve(path.dirname(abs), clean);
          return inside(candidate) && fs.existsSync(candidate) && fs.statSync(candidate).isFile() ? candidate : null;
        })();
    if (!target) return full;
    const ext = path.extname(target).toLowerCase();
    if (['.woff2', '.woff', '.ttf', '.otf'].includes(ext)) return 'url("' + dataUri(target) + '")';
    // Other local art (for example the large chat profile PNGs) resolves from the current origin
    // root. A missing decoration is optional and falls back cleanly without breaking the UI.
    return 'url("/' + path.relative(PUBLIC, target).replace(/\\/g, '/') + '")';
  });
  return css;
}

function inlineJs(abs, rel) {
  let js = fs.readFileSync(abs, 'utf8');

  // Small game cover images travel inside the bundle so /covers/... works on path-based hosts.
  js = js.replace(/\/covers\/([A-Za-z0-9._-]+)/g, (match, file) => {
    const cover = path.join(PUBLIC, 'covers', file);
    return fs.existsSync(cover) ? dataUri(cover) : match;
  });
  if (rel === 'js/games.js') {
    // Inlined cover art is a data: URL; let owned artwork keep that branch.
    js = js.replace('const own=/^(https?:|\\/)/.test(g.icon)', 'const own=/^(https?:|data:|\\/)/.test(g.icon)');
  }
  // These two scripts are inlined ahead of their users, so their fallback loader must not
  // request a relative file path that changes on path-based hosts.
  if (rel === 'js/chat.js') js = js.replace("s.src='js/emoji-data.js'", "s.src='data:text/javascript,'");
  if (rel === 'js/movies.js') js = js.replace("s.src='vendor/hls.min.js'", "s.src='data:text/javascript,'");

  return js.replace(/<\/script/gi, '<\\/script');
}

function scriptTag(js) {
  return '<script>\n' + js + '\n</script>';
}

let html = fs.readFileSync(path.join(PUBLIC, 'index.html'), 'utf8');

// The old root base tag breaks hosts that serve the project from a sub-path. The payload
// carries its own styles, scripts, fonts and covers, so no root base is needed.
html = html.replace(/<base\b[^>]*>\s*/gi, '');

// Inline local stylesheets.
html = html.replace(/<link\b[^>]*>/gi, tag => {
  if (!/\brel\s*=\s*["']?stylesheet/i.test(tag)) return tag;
  const m = /\bhref\s*=\s*(["'])(.*?)\1/i.exec(tag);
  if (!m) return tag;
  const abs = resolvePublic(m[2]);
  if (!abs) return tag;
  const media = /\bmedia\s*=\s*(["'])(.*?)\1/i.exec(tag);
  return '<style' + (media ? ' media="' + media[2] + '"' : '') + '>\n' + inlineCss(abs) + '\n</style>';
});

// Inline local scripts, plus the two lazy libraries that the UI expects as globals.
let hlsAdded = false;
let emojiAdded = false;
html = html.replace(/<script\b([^>]*)\bsrc\s*=\s*(["'])(.*?)\2([^>]*)>\s*<\/script>/gi, (full, pre, quote, src, post) => {
  const abs = resolvePublic(src);
  if (!abs) return full;
  const rel = path.relative(PUBLIC, abs).replace(/\\/g, '/');
  let out = '';
  if (rel === 'js/movies.js' && !hlsAdded) {
    const hls = path.join(PUBLIC, 'vendor', 'hls.min.js');
    if (fs.existsSync(hls)) {
      out += scriptTag(inlineJs(hls, 'vendor/hls.min.js')) + '\n';
      hlsAdded = true;
    }
  }
  if (rel === 'js/chat.js' && !emojiAdded) {
    const emoji = path.join(PUBLIC, 'js', 'emoji-data.js');
    if (fs.existsSync(emoji)) {
      out += scriptTag(inlineJs(emoji, 'js/emoji-data.js')) + '\n';
      emojiAdded = true;
    }
  }
  return out + scriptTag(inlineJs(abs, rel));
});

// Wrap the HTML as an SVG document with a bootstrapper script. The script builds a Blob
// HTML document and replaces the SVG document with it, so document.body, localStorage,
// dialogs, history guards and all Copper scripts run as a normal HTML page. The
// foreignObject is the no-script fallback shown while the bootstrapper starts.
const payload = JSON.stringify(html).replace(/]]>/g, ']]\\u003e');
const svg = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="100%" height="100%">
<title>Copper</title>
<foreignObject width="100%" height="100%">
<div xmlns="http://www.w3.org/1999/xhtml" style="box-sizing:border-box;width:100%;height:100%;display:flex;align-items:center;justify-content:center;background:#0c0b0a;color:#e9e4de;font:15px system-ui,sans-serif">Loading Copper…</div>
</foreignObject>
<script><![CDATA[
(function () {
  var html = ${payload};
  var blob = new Blob([html], { type: 'text/html;charset=utf-8' });
  location.replace(URL.createObjectURL(blob));
})();
]]></script>
</svg>
`;

fs.mkdirSync(DIST, { recursive: true });
fs.writeFileSync(OUT, svg, 'utf8');
console.log('built ' + path.relative(ROOT, OUT).replace(/\\/g, '/') + ' (' + Math.round(Buffer.byteLength(svg) / 1024) + ' KB)');
