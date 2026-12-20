/* Build Copper as a single SVG file in dist/index.svg.

   The Copper XHTML markup is rendered directly inside <foreignObject>, with no Blob
   redirect. Local CSS/JS are inlined, while covers, fonts and icons are copied into
   dist/ and pointed at the jsDelivr CDN base. Built-in Node modules only; public/ is
   never modified. */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PUBLIC = path.join(ROOT, 'public');
const DIST = path.join(ROOT, 'dist');
const OUT = path.join(DIST, 'index.svg');
const ASSET_DIRS = ['covers', 'fonts', 'img'];

function loadEnvFile(file) {
  const out = {};
  if (!fs.existsSync(file)) return out;
  for (const raw of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const m = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
    if (!m) continue;
    let value = m[2].trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    out[m[1]] = value;
  }
  return out;
}

const deployEnv = { ...loadEnvFile(path.join(ROOT, '.env.deploy')), ...process.env };
const CDN_USERNAME = deployEnv.CDN_GITHUB_USERNAME || 'copperon';
const CDN_REPO = deployEnv.CDN_GITHUB_REPO || 'assets';
const CDN_BASE = `https://cdn.jsdelivr.net/gh/${CDN_USERNAME}/${CDN_REPO}@main/`;

const isExternal = ref => /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(ref);
const cleanRef = ref => String(ref || '').trim().split(/[?#]/)[0];
const inside = abs => abs === PUBLIC || abs.startsWith(PUBLIC + path.sep);
const isFile = abs => inside(abs) && fs.existsSync(abs) && fs.statSync(abs).isFile();

function resolvePublic(ref) {
  const clean = cleanRef(ref);
  if (!clean || isExternal(clean)) return null;
  const abs = path.resolve(PUBLIC, clean.replace(/^\/+/, ''));
  return isFile(abs) ? abs : null;
}

function resolveFrom(dir, ref) {
  const clean = cleanRef(ref);
  if (!clean || isExternal(clean)) return null;
  const abs = clean.startsWith('/') ? path.resolve(PUBLIC, clean.replace(/^\/+/, '')) : path.resolve(dir, clean);
  return isFile(abs) ? abs : null;
}

function assetUrl(abs) {
  if (!abs) return null;
  const rel = path.relative(PUBLIC, abs).replace(/\\/g, '/');
  const top = rel.split('/')[0];
  return ASSET_DIRS.includes(top) ? CDN_BASE + rel : null;
}

function inlineCss(abs) {
  let css = fs.readFileSync(abs, 'utf8');
  css = css.replace(/url\(\s*(['"]?)([^'")]+)\1\s*\)/gi, (full, quote, ref) => {
    const clean = cleanRef(ref);
    if (!clean || isExternal(clean) || clean.startsWith('#')) return full;
    const url = assetUrl(resolveFrom(path.dirname(abs), clean));
    return url ? 'url("' + url + '")' : full;
  });
  // In the SVG document :root is the outer <svg>; the live theme lives on <html>.
  css = css.replace(/:root\[data-theme/g, '[data-theme');
  return css;
}

function inlineJs(abs, rel) {
  let js = fs.readFileSync(abs, 'utf8');

  // Root-relative local assets are served from the jsDelivr CDN repo.
  js = js.replace(/(["'`])\/(covers|fonts|img)\//g, (match, quote, dir) => quote + CDN_BASE + dir + '/');

  // These two libraries are inlined before their users, so the lazy fallback
  // must not request a relative path that changes on path-based hosts.
  if (rel === 'js/chat.js') js = js.replace("s.src='js/emoji-data.js'", "s.src='data:text/javascript,'");
  if (rel === 'js/movies.js') js = js.replace("s.src='vendor/hls.min.js'", "s.src='data:text/javascript,'");

  return js.replace(/<\/script/gi, '<\\/script');
}

function scriptTag(js) {
  return '<script>\n' + js + '\n</script>';
}

const SHIM = `(function () {
  var XHTML = 'http://www.w3.org/1999/xhtml', SVG = 'http://www.w3.org/2000/svg';
  var svgRoot = document.documentElement;
  var html = document.querySelector('html');
  var head = document.querySelector('head');
  var body = document.querySelector('body');
  if (!html || !head || !body) return;

  // Carry theme values set by the head inline script before remapping documentElement.
  if (svgRoot && svgRoot !== html) {
    var theme = svgRoot.getAttribute('data-theme');
    if (theme) html.setAttribute('data-theme', theme);
    var style = svgRoot.getAttribute('style');
    if (style) html.setAttribute('style', style);
  }

  var titleEl = html.querySelector('title');
  var svgTitleEl = null;
  try { svgTitleEl = svgRoot.querySelector(':scope > title'); } catch (e) {}

  try { Object.defineProperty(document, 'body', { get: function () { return body; }, configurable: true }); } catch (e) {}
  try { Object.defineProperty(document, 'head', { get: function () { return head; }, configurable: true }); } catch (e) {}
  try { Object.defineProperty(document, 'documentElement', { get: function () { return html; }, configurable: true }); } catch (e) {}
  try {
    Object.defineProperty(document, 'title', {
      get: function () { return titleEl ? titleEl.textContent : ''; },
      set: function (value) {
        value = String(value);
        if (titleEl) titleEl.textContent = value;
        if (svgTitleEl) svgTitleEl.textContent = value;
      },
      configurable: true
    });
  } catch (e) {}

  // An SVG XML document creates elements without the XHTML namespace by default.
  document.createElement = function (name) {
    var tag = String(name).toLowerCase();
    return document.createElementNS(tag === 'svg' ? SVG : XHTML, name);
  };

  // innerHTML in an XML document also keeps inline <svg> in the wrong namespace.
  var desc = Object.getOwnPropertyDescriptor(Element.prototype, 'innerHTML');
  if (desc && desc.set) {
    Object.defineProperty(Element.prototype, 'innerHTML', {
      configurable: true,
      enumerable: desc.enumerable,
      get: desc.get,
      set: function (markup) {
        var doc = new DOMParser().parseFromString('<!doctype html><html><body>' + markup + '</body></html>', 'text/html');
        while (this.firstChild) this.removeChild(this.firstChild);
        for (var n = doc.body.firstChild; n; n = n.nextSibling) this.append(document.importNode(n, true));
      }
    });
  }

  // Routing history is meaningless for a single SVG file (and breaks on jsDelivr),
  // so pushState/replaceState become no-ops on .svg paths and /gh/ CDN paths.
  var pathname = location.pathname || '';
  if (/\\.svg$/i.test(pathname) || pathname.indexOf('/gh/') === 0) {
    var noop = function () {};
    try { history.pushState = noop; history.replaceState = noop; } catch (e) {}
    try {
      Object.defineProperty(history, 'pushState', { value: noop, writable: false, configurable: false });
      Object.defineProperty(history, 'replaceState', { value: noop, writable: false, configurable: false });
    } catch (e) {}
  }
})();`;

let html = fs.readFileSync(path.join(PUBLIC, 'index.html'), 'utf8');

// The root-relative base tag breaks sub-path and CDN hosts; assets are now absolute.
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

// Inline local scripts, plus the two lazy libraries the UI expects as globals.
let hlsAdded = false;
let emojiAdded = false;
let shimAdded = false;
html = html.replace(/<script\b([^>]*)\bsrc\s*=\s*(["'])(.*?)\2([^>]*)>\s*<\/script>/gi, (full, pre, quote, src, post) => {
  const abs = resolvePublic(src);
  if (!abs) return full;
  const rel = path.relative(PUBLIC, abs).replace(/\\/g, '/');
  let out = '';
  if (!shimAdded) {
    out += scriptTag(SHIM) + '\n';
    shimAdded = true;
  }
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

// Rewrite any local asset attributes left in the markup.
html = html.replace(/(\b(?:src|href)\s*=\s*["'])\/?(covers|fonts|img)\//gi, (match, pre, dir) => pre + CDN_BASE + dir + '/');

/* ---- HTML -> XHTML serializer for the foreignObject payload ---- */
const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr']);
const RAW = new Set(['script', 'style']);

function xmlText(text) {
  return String(text)
    .replace(/&(?!(?:amp|lt|gt|quot|apos|#\d+|#x[0-9a-f]+);)/gi, '&amp;')
    .replace(/]]>/g, ']]&gt;');
}

function xmlAttr(value) {
  return String(value)
    .replace(/&(?!(?:amp|lt|gt|quot|apos|#\d+|#x[0-9a-f]+);)/gi, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/"/g, '&quot;');
}

function findTagEnd(source, from) {
  let quote = null;
  for (let i = from; i < source.length; i++) {
    const ch = source[i];
    if (quote) {
      if (ch === quote) quote = null;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === '>') {
      return i;
    }
  }
  return source.length;
}

function parseAttrs(source) {
  const attrs = [];
  let i = 0;
  while (i < source.length) {
    while (i < source.length && /\s/.test(source[i])) i++;
    if (i >= source.length) break;
    const start = i;
    while (i < source.length && !/[\s=/>]/.test(source[i])) i++;
    const name = source.slice(start, i);
    if (!name) { i++; continue; }
    while (i < source.length && /\s/.test(source[i])) i++;
    let value = null;
    if (source[i] === '=') {
      i++;
      while (i < source.length && /\s/.test(source[i])) i++;
      if (source[i] === '"' || source[i] === "'") {
        const quote = source[i++];
        const vstart = i;
        while (i < source.length && source[i] !== quote) i++;
        value = source.slice(vstart, i);
        if (source[i] === quote) i++;
      } else {
        const vstart = i;
        while (i < source.length && !/[\s>]/.test(source[i])) i++;
        value = source.slice(vstart, i);
      }
    }
    attrs.push({ name, value: value === null ? '' : value });
  }
  return attrs;
}

function splitCdata(text) {
  return String(text).replace(/]]>/g, ']]]]><![CDATA[>');
}

function xmlSafeCdata(text, rawName) {
  let out = '';
  for (const ch of String(text)) {
    const code = ch.codePointAt(0);
    const bad = (code < 0x20 && code !== 0x09 && code !== 0x0a && code !== 0x0d) || code === 0xfffe || code === 0xffff;
    if (!bad) { out += ch; continue; }
    // XML 1.0 forbids these raw control characters even inside CDATA. Escape them
    // so JS strings/regexes and CSS keep the same value.
    out += rawName === 'style' ? '\\' + code.toString(16) + ' ' : '\\u' + code.toString(16).padStart(4, '0');
  }
  return out.replace(/]]>/g, ']]]]><![CDATA[>');
}

function toXhtml(source) {
  let out = '';
  let i = 0;
  while (i < source.length) {
    const lt = source.indexOf('<', i);
    if (lt === -1) {
      out += xmlText(source.slice(i));
      break;
    }
    if (lt > i) out += xmlText(source.slice(i, lt));

    if (source.startsWith('<!--', lt)) {
      const end = source.indexOf('-->', lt + 4);
      i = end === -1 ? source.length : end + 3;
      continue;
    }
    if (source.startsWith('<![CDATA[', lt)) {
      const end = source.indexOf(']]>', lt + 9);
      const content = end === -1 ? source.slice(lt + 9) : source.slice(lt + 9, end);
      out += '<![CDATA[' + splitCdata(content) + ']]>';
      i = end === -1 ? source.length : end + 3;
      continue;
    }
    if (source.startsWith('<!', lt) || source.startsWith('<?', lt)) {
      const end = source.indexOf('>', lt + 2);
      i = end === -1 ? source.length : end + 1;
      continue;
    }
    if (source[lt + 1] === '/') {
      const end = source.indexOf('>', lt + 2);
      if (end === -1) break;
      out += source.slice(lt, end + 1);
      i = end + 1;
      continue;
    }

    const gt = findTagEnd(source, lt + 1);
    if (gt >= source.length) {
      out += xmlText(source.slice(lt));
      break;
    }
    let inner = source.slice(lt + 1, gt);
    let selfClose = /\/\s*$/.test(inner);
    if (selfClose) inner = inner.replace(/\/\s*$/, '');
    const m = /^([A-Za-z][\w:-]*)([\s\S]*)$/.exec(inner);
    if (!m) {
      out += xmlText(source.slice(lt, gt + 1));
      i = gt + 1;
      continue;
    }
    const name = m[1];
    const lname = name.toLowerCase();
    const attrs = parseAttrs(m[2]);
    if (lname === 'html' && !attrs.some(a => a.name.toLowerCase() === 'xmlns')) {
      attrs.unshift({ name: 'xmlns', value: 'http://www.w3.org/1999/xhtml' });
    }
    if (lname === 'svg' && !attrs.some(a => a.name.toLowerCase() === 'xmlns')) {
      attrs.unshift({ name: 'xmlns', value: 'http://www.w3.org/2000/svg' });
    }
    let open = '<' + name;
    for (const a of attrs) open += ' ' + a.name + '="' + xmlAttr(a.value) + '"';
    const closeNow = selfClose || VOID.has(lname);
    out += open + (closeNow ? ' />' : '>');
    i = gt + 1;

    if (RAW.has(lname) && !closeNow) {
      const closeRe = new RegExp('</' + lname + '\\s*>', 'i');
      const rest = source.slice(i);
      const cm = closeRe.exec(rest);
      const content = cm ? rest.slice(0, cm.index) : rest;
      out += '<![CDATA[' + xmlSafeCdata(content, lname) + ']]></' + name + '>';
      i += cm ? cm.index + cm[0].length : rest.length;
    }
  }
  return out;
}

const xhtml = toXhtml(html);

const svg = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="100%" height="100%" style="background:#0D0C0C">
<title>copper</title>
<foreignObject width="100%" height="100%">${xhtml}</foreignObject>
</svg>
`;

fs.mkdirSync(DIST, { recursive: true });
for (const dir of ASSET_DIRS) {
  const src = path.join(PUBLIC, dir);
  if (!fs.existsSync(src)) continue;
  const dest = path.join(DIST, dir);
  fs.rmSync(dest, { recursive: true, force: true });
  fs.cpSync(src, dest, { recursive: true });
}
fs.rmSync(path.join(DIST, 'copper.svg'), { force: true });
fs.writeFileSync(OUT, svg, 'utf8');
console.log('built ' + path.relative(ROOT, OUT).replace(/\\/g, '/') + ' (' + Math.round(Buffer.byteLength(svg) / 1024) + ' KB), assets from ' + CDN_BASE);
