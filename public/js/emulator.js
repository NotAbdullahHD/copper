/* retro console emulator inside /games: local ROM upload and Homebrew Hub catalogue.
   EmulatorJS runs in an HTML iframe so it never touches Copper's SVG/XML mirror DOM.
   No backend, no bundled ROMs, and local files stay in this browser. */
(function () {
  const EXT = {
    nes: { core: 'nes', label: 'NES' },
    sfc: { core: 'snes', label: 'SNES' },
    smc: { core: 'snes', label: 'SNES' },
    gba: { core: 'gba', label: 'GBA' },
    gbc: { core: 'gbc', label: 'GBC' },
    gb: { core: 'gb', label: 'GB' },
    nds: { core: 'nds', label: 'NDS' },
    n64: { core: 'n64', label: 'N64' },
    z64: { core: 'n64', label: 'N64' },
    md: { core: 'segaMD', label: 'Sega MD' },
    gen: { core: 'segaMD', label: 'Sega MD' },
    bin: { core: 'segaMD', label: 'Sega MD' }
  };
  const HH_STATIC = 'https://hh3.gbdev.io/static/';
  const HH_CACHE = 'copper.emulator.homebrew.v1';
  // Homebrew Hub moved its API from hh.gbdev.io/api/search?limit=50 to hh3.gbdev.io
  // with `results` for page size; keep the older URL as a fallback.
  const HH_ENDPOINTS = [
    'https://hh3.gbdev.io/api/search?results=50&typetag=game',
    'https://hh.gbdev.io/api/search?limit=50'
  ];
  const PLATFORM_CORE = { GB: 'gb', GBC: 'gbc', GBA: 'gba' };
  const PLATFORM_BASE = { GB: 'database-gb', GBC: 'database-gb', GBA: 'database-gba' };

  let catalog = null, loading = null, query = '', blobUrl = '';
  const grid = () => $('#gl');
  const count = () => $('#gp-count');
  const isEmuView = () => { const p = $('#emu-panel'); return !!p && !p.hidden; };

  function encPath(p) {
    return String(p || '').split('/').map(encodeURIComponent).join('/');
  }
  function devName(d) {
    if (!d) return '';
    if (typeof d === 'string') return d;
    if (Array.isArray(d)) return d.map(x => typeof x === 'string' ? x : (x && x.name) || '').filter(Boolean).join(', ');
    return d.name || '';
  }
  function hashId(s) {
    let h = 2166136261 >>> 0;
    for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
    return (h >>> 0) || 1;
  }
  function fromApi(data) {
    if (Array.isArray(data)) return data;
    if (data && Array.isArray(data.entries)) return data.entries;
    if (data && Array.isArray(data.results)) return data.results;
    if (data && Array.isArray(data.games)) return data.games;
    return [];
  }
  function normEntry(e) {
    const platform = String((e && e.platform) || '').toUpperCase();
    const core = PLATFORM_CORE[platform];
    if (!core) return null;
    const files = Array.isArray(e.files) ? e.files : [];
    const rom = files.find(f => f && f.default && f.playable) || files.find(f => f && f.playable);
    if (!rom || !rom.filename || !e.slug) return null;
    const basepath = e.basepath || PLATFORM_BASE[platform];
    if (!basepath) return null;
    const base = HH_STATIC + encPath(basepath) + '/entries/' + encodeURIComponent(e.slug) + '/';
    const shot = (Array.isArray(e.screenshots) ? e.screenshots : []).find(Boolean) || '';
    return {
      id: String(e.slug),
      title: String(e.title || e.slug).trim(),
      platform,
      core,
      rom: base + encPath(rom.filename),
      cover: shot ? base + encPath(shot) : '',
      by: devName(e.developer),
      tags: Array.isArray(e.tags) ? e.tags.map(String).slice(0, 4) : []
    };
  }
  function normalize(data) {
    const seen = new Set(), out = [];
    for (const e of fromApi(data)) {
      const g = normEntry(e);
      if (!g || seen.has(g.id)) continue;
      seen.add(g.id);
      out.push(g);
    }
    return out;
  }
  function readCache() {
    try {
      const raw = sessionStorage.getItem(HH_CACHE);
      if (!raw) return null;
      const list = JSON.parse(raw);
      if (!Array.isArray(list) || !list.length) return null;
      if (!list.every(g => g && typeof g.title === 'string' && typeof g.rom === 'string' && typeof g.core === 'string' && typeof g.platform === 'string')) return null;
      return list;
    } catch { return null; }
  }
  function writeCache(list) {
    try { sessionStorage.setItem(HH_CACHE, JSON.stringify(list)); } catch {}
  }
  async function loadCatalog() {
    if (catalog) return catalog;
    const cached = readCache();
    if (cached) { catalog = cached; return catalog; }
    if (loading) return loading;
    loading = (async () => {
      const lite = String(window.COPPER_LITE || '').replace(/\/+$/, '');
      const urls = [];
      if (/^(localhost|127\.0\.0\.1|\[::1\])$/i.test(location.hostname)) urls.push('/api/homebrew/search');
      for (const api of HH_ENDPOINTS) {
        if (lite) urls.push(lite + '/p/' + api);
        urls.push(api);
      }
      let last;
      for (const url of urls) {
        try {
          const r = await fetch(url, { headers: { accept: 'application/json' }, cache: 'no-store' });
          if (!r.ok) throw new Error('Homebrew Hub answered ' + r.status);
          const list = normalize(await r.json());
          if (!list.length) throw new Error('No playable homebrew games found');
          catalog = list;
          writeCache(list);
          return list;
        } catch (e) { last = e; }
      }
      throw last || new Error('Homebrew Hub did not answer');
    })();
    try { return await loading; } finally { loading = null; }
  }
  function emptyEl(text, cls) {
    const p = document.createElement('p');
    p.className = 'gp-empty' + (cls ? ' ' + cls : '');
    p.textContent = text;
    return p;
  }
  function coreForName(name) {
    const m = /\.([a-z0-9]+)$/i.exec(String(name || ''));
    if (!m) return null;
    const ext = m[1].toLowerCase(), info = EXT[ext];
    return info ? { core: info.core, label: info.label, ext } : null;
  }
  function card(g) {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'gcard emucard'; b.title = g.title;
    const art = document.createElement('div');
    art.className = 'gcover';
    const tile = document.createElement('span');
    tile.className = 'gtile'; tile.textContent = g.platform; art.append(tile);
    if (g.cover) {
      const im = new Image();
      im.className = 'gic'; im.alt = ''; im.loading = 'lazy'; im.decoding = 'async';
      im.referrerPolicy = 'no-referrer';
      im.onload = () => { if (im.naturalWidth > 1) art.classList.add('has'); };
      im.onerror = () => im.remove();
      im.src = g.cover;
      art.append(im);
    }
    const badge = document.createElement('span');
    badge.className = 'gbadge emu-badge'; badge.textContent = g.platform; art.append(badge);
    const n = document.createElement('b'); n.textContent = g.title;
    const s = document.createElement('small');
    s.textContent = g.by ? 'homebrew · ' + g.by : 'homebrew';
    b.append(art, n, s);
    b.onclick = () => openHomebrew(g);
    return b;
  }
  function drawCatalog() {
    const g = grid();
    if (!g || !catalog) return;
    const q = query;
    const list = q ? catalog.filter(x =>
      x.title.toLowerCase().includes(q) ||
      x.platform.toLowerCase().includes(q) ||
      x.by.toLowerCase().includes(q) ||
      (x.tags || []).join(' ').toLowerCase().includes(q)
    ) : catalog;
    if (!list.length) g.replaceChildren(emptyEl('no homebrew games match “' + query + '”'));
    else g.replaceChildren(...list.map(card));
    const c = count();
    if (c) c.textContent = list.length + (list.length === 1 ? ' homebrew game' : ' homebrew games');
  }
  function drawError(err) {
    const g = grid();
    if (!g) return;
    const box = document.createElement('div');
    box.className = 'gp-empty emu-error';
    const p = document.createElement('p');
    p.textContent = 'Could not load Homebrew Hub games. ' + (err && err.message ? err.message + '. ' : '') + 'Check your connection and try again.';
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'mg-btn pri'; b.textContent = 'try again';
    b.onclick = () => { catalog = null; loading = null; showCatalog(query); };
    box.append(p, b);
    g.replaceChildren(box);
    const c = count(); if (c) c.textContent = 'homebrew';
  }
  function showCatalog(q) {
    query = String(q || '').trim().toLowerCase();
    if (catalog) { drawCatalog(); return; }
    const g = grid();
    if (!g) return;
    if (!loading) {
      g.replaceChildren(emptyEl('loading homebrew games…', 'emu-loading'));
      const c = count(); if (c) c.textContent = 'homebrew';
      loadCatalog().then(() => { if (isEmuView()) drawCatalog(); }).catch(err => { if (isEmuView()) drawError(err); });
      return;
    }
    if (!g.querySelector('.emu-loading')) g.replaceChildren(emptyEl('loading homebrew games…', 'emu-loading'));
    const c = count(); if (c) c.textContent = 'homebrew';
  }

  function jsStr(v) {
    return JSON.stringify(String(v)).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
  }
  function buildDoc(o) {
    const gameId = hashId(o.id || (o.gameName + '|' + o.core));
    return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<style>
html,body{width:100%;height:100%;margin:0;background:#000;overflow:hidden;font-family:system-ui,sans-serif}
#game{width:100%;height:100%}
#emu-boot{position:fixed;inset:0;display:grid;place-items:center;color:#c9b6a6;background:#090807;font:13px/1.5 system-ui,sans-serif;z-index:1;pointer-events:none}
#emu-err{position:fixed;inset:0;display:none;place-items:center;padding:24px;background:#090807;color:#f2c7a5;font:14px/1.6 system-ui,sans-serif;text-align:center;z-index:99}
#emu-err.on{display:grid}
</style></head>
<body><div id="game"></div><div id="emu-boot">loading emulator…</div><div id="emu-err"></div>
<script>
(function(){
  var err=document.getElementById('emu-err');
  function fail(msg){
    var b=document.getElementById('emu-boot'); if(b)b.remove();
    err.textContent=msg; err.classList.add('on');
  }
  window.addEventListener('error',function(e){ if(!window.EJS_emulator) fail('Could not start the emulator'+(e&&e.message?' · '+e.message:'.')); }, true);
  window.EJS_player='#game';
  window.EJS_core=${jsStr(o.core)};
  window.EJS_gameUrl=${jsStr(o.url)};
  window.EJS_gameName=${jsStr(o.gameName)};
  window.EJS_gameID=${gameId};
  window.EJS_pathtodata='https://cdn.emulatorjs.org/stable/data/';
  window.EJS_color='#d97736';
  window.EJS_startOnLoaded=true;
  window.EJS_volume=0.7;
  window.EJS_backgroundColor='#090807';
  window.EJS_defaultOptions={'save-state-location':'browser'};
  window.EJS_ready=function(){ var b=document.getElementById('emu-boot'); if(b)b.remove(); };
  window.EJS_onGameStart=function(){ var b=document.getElementById('emu-boot'); if(b)b.remove(); };
  var s=document.createElement('script');
  s.src='https://cdn.emulatorjs.org/stable/data/loader.js';
  s.onerror=function(){ fail('EmulatorJS could not be loaded. Check your connection or school filter.'); };
  document.head.appendChild(s);
})();
<\/script></body></html>`;
  }
  function launch(o) {
    if (typeof stopGame === 'function') stopGame();
    blobUrl = o.isBlob ? o.url : '';
    const gp = $('#gp'), slot = $('#gslot'), title = $('#gpl-t'), tip = $('#emu-tip'), ext = $('#gpl-ext');
    if (!gp || !slot) return;
    if (title) title.textContent = o.title + (o.label ? ' · ' + o.label : '');
    if (ext) ext.hidden = true;
    if (tip) tip.hidden = false;
    gp.classList.add('playing');
    const frame = document.createElement('iframe');
    frame.className = 'emu-frame';
    frame.title = o.title + (o.label ? ' (' + o.label + ')' : '');
    frame.allow = 'fullscreen; autoplay; gamepad; clipboard-write; pointer-lock';
    frame.setAttribute('allowfullscreen', '');
    frame.srcdoc = buildDoc(o);
    slot.replaceChildren(frame);
  }
  function openHomebrew(g) {
    track('game_play', { game: g.title, system: g.platform, source: 'homebrew' });
    launch({
      title: g.title, gameName: g.title, core: g.core, label: g.platform,
      url: g.rom, id: g.id, isBlob: false
    });
  }
  function loadLocal(file) {
    if (!file) return;
    const info = coreForName(file.name);
    if (!info) {
      toast('unsupported ROM type · use .nes .sfc .smc .gba .gbc .gb .nds .n64 .z64 .md .gen .bin', 4500);
      return;
    }
    track('game_play', { game: file.name, system: info.label, source: 'local' });
    const url = URL.createObjectURL(file);
    const base = file.name.replace(/\.[^.]+$/, '') || file.name;
    launch({
      title: base, gameName: base, core: info.core, label: info.label,
      url, id: 'local:' + file.name + ':' + file.size, isBlob: true
    });
  }
  function stop() {
    if (!blobUrl) return;
    try { URL.revokeObjectURL(blobUrl); } catch {}
    blobUrl = '';
  }

  window.CopperEmulator = {
    showCatalog,
    stop,
    detect: coreForName,
    openFile: loadLocal
  };

  const pick = $('#emu-pick'), input = $('#emu-file'), drop = $('#emu-drop');
  if (pick && input && drop) {
    pick.addEventListener('click', e => { e.stopPropagation(); input.click(); });
    drop.addEventListener('click', e => { if (!e.target.closest('button')) input.click(); });
    input.addEventListener('change', () => {
      const f = input.files && input.files[0];
      if (f) loadLocal(f);
      input.value = '';
    });
    ['dragenter', 'dragover'].forEach(ev => drop.addEventListener(ev, e => {
      e.preventDefault(); drop.classList.add('drag');
    }));
    drop.addEventListener('dragleave', e => {
      if (!drop.contains(e.relatedTarget)) drop.classList.remove('drag');
    });
    drop.addEventListener('drop', e => {
      e.preventDefault(); drop.classList.remove('drag');
      const f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
      if (f) loadLocal(f);
    });
  }
  const saves = $('#emu-saves');
  if (saves) saves.addEventListener('click', () => {
    if (typeof showPanel === 'function') showPanel('data');
    const st = $('#st');
    if (st && !st.open) st.showModal();
  });
})();
