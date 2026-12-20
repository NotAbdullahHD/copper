/* Build Copper as a normal HTML page for Google Apps Script.

   Reads public/index.html, inlines local CSS/JS, rewrites local assets to the
   jsDelivr CDN base, and writes apps-script/index.html. The output is the file
   to paste into an Apps Script HTML file named `index`. Built-in Node modules
   only; public/ is never modified. */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PUBLIC = path.join(ROOT, 'public');
const OUT_DIR = path.join(ROOT, 'apps-script');
const OUT = path.join(OUT_DIR, 'index.html');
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
  return css.replace(/url\(\s*(['"]?)([^'")]+)\1\s*\)/gi, (full, quote, ref) => {
    const clean = cleanRef(ref);
    if (!clean || isExternal(clean) || clean.startsWith('#')) return full;
    const url = assetUrl(resolveFrom(path.dirname(abs), clean));
    return url ? 'url("' + url + '")' : full;
  });
}

function inlineJs(abs, rel) {
  let js = fs.readFileSync(abs, 'utf8');
  js = js.replace(/(["'`])\/(covers|fonts|img)\//g, (match, quote, dir) => quote + CDN_BASE + dir + '/');
  if (rel === 'js/chat.js') js = js.replace("s.src='js/emoji-data.js'", "s.src='data:text/javascript,'");
  if (rel === 'js/movies.js') js = js.replace("s.src='vendor/hls.min.js'", "s.src='data:text/javascript,'");
  return js.replace(/<\/script/gi, '<\\/script');
}

function scriptTag(js) {
  return '<script>\n' + js + '\n</script>';
}

let html = fs.readFileSync(path.join(PUBLIC, 'index.html'), 'utf8');

// A root-relative base breaks Apps Script's googleusercontent iframe path.
html = html.replace(/<base\b[^>]*>\s*/gi, '');

html = html.replace(/<link\b[^>]*>/gi, tag => {
  if (!/\brel\s*=\s*["']?stylesheet/i.test(tag)) return tag;
  const m = /\bhref\s*=\s*(["'])(.*?)\1/i.exec(tag);
  if (!m) return tag;
  const abs = resolvePublic(m[2]);
  if (!abs) return tag;
  const media = /\bmedia\s*=\s*(["'])(.*?)\1/i.exec(tag);
  return '<style' + (media ? ' media="' + media[2] + '"' : '') + '>\n' + inlineCss(abs) + '\n</style>';
});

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

html = html.replace(/(\b(?:src|href)\s*=\s*["'])\/?(covers|fonts|img)\//gi, (match, pre, dir) => pre + CDN_BASE + dir + '/');

// Apps Script serves only this one HTML file, so the privacy link points at the main site.
html = html.replace(/(href\s*=\s*["'])\/privacy\.html(["'])/gi, '$1https://copper.gghh.workers.dev/privacy.html$2');

fs.mkdirSync(OUT_DIR, { recursive: true });
fs.writeFileSync(OUT, html, 'utf8');
console.log('built ' + path.relative(ROOT, OUT).replace(/\\/g, '/') + ' (' + Math.round(Buffer.byteLength(html) / 1024) + ' KB), assets from ' + CDN_BASE);
