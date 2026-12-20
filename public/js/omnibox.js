/* omnibox helpers: DuckDuckGo search suggestions and the school filter checker.
   Both features fail quietly: no error toast, no broken navigation, no report sent anywhere. */
(() => {
  'use strict';
  const el = id => document.getElementById(id);
  const qEl = el('q'), form = el('sf'), suggEl = el('sugg'), lcBtn = el('lc'), lcPop = el('lcpop');
  if (!qEl || !form || !suggEl || !lcBtn || !lcPop) return;

  const urlInput = v => {
    try { return typeof isUrl === 'function' ? isUrl(v) : /^https?:\/\//i.test(v) || /^(localhost|[\w-]+(\.[\w-]+)+)(:\d+)?(\/.*)?$/i.test(v); }
    catch { return /^https?:\/\//i.test(v); }
  };
  /* Static hosts serve the page, not the API. Ask the active Lite worker when one is set;
     relative paths only work on the local Node server. */
  const apiUrl = path => {
    const base = String(window.COPPER_LITE || '').replace(/\/+$/, '');
    return base ? base + path : path;
  };
  const submitForm = () => {
    if (typeof form.requestSubmit === 'function') form.requestSubmit();
    else form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  };
  function fitDrop(node, cap) {
    if (!node || node.hidden) return;
    const room = Math.max(140, window.innerHeight - node.getBoundingClientRect().top - 70);
    node.style.maxHeight = Math.min(cap, room) + 'px';
  }

  /* ---------- search suggestions ---------- */
  const SUGGEST_DELAY = 250;
  let sugTimer = 0, sugCtl = null, sugItems = [], sugActive = -1, sugBase = '';

  function abortSuggest() {
    clearTimeout(sugTimer);
    if (sugCtl) { sugCtl.abort(); sugCtl = null; }
  }
  function hideSuggest() {
    abortSuggest();
    sugItems = []; sugActive = -1; sugBase = '';
    suggEl.hidden = true; suggEl.replaceChildren();
    qEl.setAttribute('aria-expanded', 'false');
  }
  function setSuggestActive(i, fill) {
    sugActive = i;
    [...suggEl.children].forEach((b, j) => {
      b.classList.toggle('on', j === i);
      b.setAttribute('aria-selected', j === i ? 'true' : 'false');
    });
    if (fill) qEl.value = i >= 0 && sugItems[i] ? sugItems[i] : sugBase;
  }
  function pickSuggest(i, submit) {
    const text = sugItems[i];
    if (!text) return;
    qEl.value = text;
    hideSuggest();
    if (typeof syncUrlBadge === 'function') syncUrlBadge();
    syncLc();
    if (submit) submitForm();
  }
  function showSuggest(base, items) {
    sugBase = base; sugItems = items; sugActive = -1;
    suggEl.replaceChildren();
    items.forEach((text, i) => {
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'sugg-item'; b.id = 'sugg-' + i;
      b.setAttribute('role', 'option'); b.setAttribute('aria-selected', 'false');
      const s = document.createElement('span'); s.textContent = text; b.append(s);
      b.addEventListener('pointerdown', e => e.preventDefault());
      b.addEventListener('click', () => pickSuggest(i, true));
      suggEl.append(b);
    });
    suggEl.hidden = false;
    fitDrop(suggEl, 360);
    qEl.setAttribute('aria-expanded', 'true');
  }
  async function fetchSuggest(query) {
    abortSuggest();
    const ctl = new AbortController(); sugCtl = ctl;
    const to = setTimeout(() => ctl.abort(), 4500);
    try {
      const r = await fetch(apiUrl('/api/suggest?q=' + encodeURIComponent(query)), { signal: ctl.signal, headers: { accept: 'application/json' } });
      clearTimeout(to);
      if (!r.ok) throw 0;
      const data = await r.json();
      if (sugCtl !== ctl) return;
      sugCtl = null;
      const raw = Array.isArray(data) ? data[1] : (data && Array.isArray(data.suggestions) ? data.suggestions : []);
      const items = [], seen = new Set();
      for (const x of raw) {
        const s = String(x == null ? '' : x).replace(/\s+/g, ' ').trim();
        if (!s) continue;
        const k = s.toLowerCase(); if (seen.has(k)) continue;
        seen.add(k); items.push(s);
        if (items.length >= 8) break;
      }
      if (!items.length || qEl.value.trim() !== query) { hideSuggest(); return; }
      showSuggest(query, items);
    } catch {
      clearTimeout(to);
      if (sugCtl === ctl) { sugCtl = null; hideSuggest(); }
    }
  }
  function scheduleSuggest() {
    abortSuggest();
    const v = qEl.value.trim();
    if (!v || urlInput(v)) { hideSuggest(); return; }
    sugTimer = setTimeout(() => fetchSuggest(v), SUGGEST_DELAY);
  }

  /* ---------- school web filter checker ---------- */
  const LC_TTL = 15 * 60 * 1000;
  const lcCache = new Map();
  let lcDead = false, lcOpen = false, lcUrl = '', lcCtl = null, lcSeq = 0;

  const lcTarget = v => {
    let s = v;
    if (!/^https?:\/\//i.test(s)) s = 'https://' + s;
    try {
      const u = new URL(s);
      if (!/^https?:$/.test(u.protocol) || !u.hostname) return '';
      u.hash = '';
      return u.href;
    } catch { return ''; }
  };
  function hideLcPop() {
    lcOpen = false;
    if (lcCtl) { lcCtl.abort(); lcCtl = null; }
    lcPop.hidden = true; lcPop.replaceChildren();
    lcBtn.classList.remove('on');
    lcBtn.setAttribute('aria-expanded', 'false');
  }
  function resetLc() {
    lcUrl = ''; lcDead = false;
    hideLcPop();
    lcBtn.hidden = true;
  }
  function syncLc() {
    const v = qEl.value.trim();
    if (!v || !urlInput(v)) { resetLc(); return; }
    const target = lcTarget(v);
    if (!target) { resetLc(); return; }
    if (target !== lcUrl) { lcUrl = target; lcDead = false; hideLcPop(); }
    if (lcDead) { lcBtn.hidden = true; hideLcPop(); return; }
    lcBtn.hidden = false;
  }
  function loadingCard() {
    const d = document.createElement('div'); d.className = 'lc-loading';
    const i = document.createElement('i'); i.setAttribute('aria-hidden', 'true');
    const s = document.createElement('span'); s.textContent = 'checking school filters…';
    d.append(i, s); return d;
  }
  function renderLc(data, target) {
    if (!lcOpen || lcUrl !== target || !data || !Array.isArray(data.results)) return;
    const results = data.results.filter(r => r && (r.label || r.id));
    if (!results.length) return;
    const blocked = results.filter(r => r.blocked === true).length;
    const allowed = results.filter(r => r.blocked === false).length;
    const unknown = results.length - blocked - allowed;
    const rank = r => r.blocked === true ? 0 : (r.blocked === false ? 2 : 1);
    results.sort((a, b) => rank(a) - rank(b));
    lcPop.replaceChildren();

    const head = document.createElement('div'); head.className = 'lc-head';
    const ico = document.createElement('span'); ico.className = 'lc-ico';
    const svg = lcBtn.querySelector('svg'); if (svg) ico.append(svg.cloneNode(true));
    const titles = document.createElement('div'); titles.className = 'lc-titles';
    const title = document.createElement('b'); title.textContent = 'School filters';
    const host = document.createElement('small');
    try { host.textContent = new URL(data.url || target).hostname.replace(/^www\./, ''); } catch { host.textContent = target; }
    titles.append(title, host);
    const close = document.createElement('button');
    close.type = 'button'; close.className = 'lc-x'; close.setAttribute('aria-label', 'Close'); close.textContent = '×';
    close.onclick = hideLcPop;
    head.append(ico, titles, close);

    const sum = document.createElement('div'); sum.className = 'lc-sum';
    const chip = (cls, text) => { const s = document.createElement('span'); s.className = 'lc-chip ' + cls; s.textContent = text; return s; };
    sum.append(chip('blocked', blocked + ' blocked'), chip('allowed', allowed + ' allowed'));
    if (unknown) sum.append(chip('unknown', unknown + ' unknown'));

    const list = document.createElement('div'); list.className = 'lc-list';
    for (const r of results) {
      const row = document.createElement('div');
      row.className = 'lc-row ' + (r.blocked === true ? 'blocked' : (r.blocked === false ? 'allowed' : 'unknown'));
      const name = document.createElement('div'); name.className = 'lc-name';
      const label = document.createElement('b'); label.textContent = String(r.label || r.id);
      name.append(label);
      const cat = r.category == null ? '' : String(r.category).trim();
      if (cat && !/^(unknown|unclassified|uncategorized|null)$/i.test(cat)) {
        const small = document.createElement('small'); small.textContent = cat; name.append(small);
      }
      const st = document.createElement('span'); st.className = 'lc-st';
      st.textContent = r.blocked === true ? 'Blocked' : (r.blocked === false ? 'Allowed' : 'Unknown');
      row.append(name, st); list.append(row);
    }
    const note = document.createElement('div'); note.className = 'lc-note';
    note.textContent = 'Public filter lookups · Nocturne';
    lcPop.append(head, sum, list, note);
    fitDrop(lcPop, 470);
  }
  async function openLc() {
    const target = lcUrl;
    if (!target || lcDead) return;
    hideSuggest();
    lcOpen = true; lcBtn.classList.add('on'); lcBtn.setAttribute('aria-expanded', 'true');
    lcPop.hidden = false; lcPop.replaceChildren(loadingCard()); fitDrop(lcPop, 470);

    const cached = lcCache.get(target);
    if (cached && Date.now() - cached.at < LC_TTL) { renderLc(cached.data, target); return; }
    if (lcCtl) lcCtl.abort();
    const ctl = new AbortController(); lcCtl = ctl;
    const seq = ++lcSeq;
    const to = setTimeout(() => ctl.abort(), 14000);
    try {
      const r = await fetch(apiUrl('/api/linkcheck?url=' + encodeURIComponent(target)), { signal: ctl.signal, headers: { accept: 'application/json' } });
      clearTimeout(to);
      if (lcCtl === ctl) lcCtl = null;
      if (seq !== lcSeq || lcUrl !== target) return;
      if (!r.ok) throw 0;
      const data = await r.json();
      if (!data || !Array.isArray(data.results) || !data.results.length) throw 0;
      lcCache.set(target, { at: Date.now(), data });
      renderLc(data, target);
    } catch {
      clearTimeout(to);
      if (lcCtl === ctl) lcCtl = null;
      if (seq !== lcSeq || lcUrl !== target) return;
      lcDead = true;
      hideLcPop();
      lcBtn.hidden = true;
    }
  }

  /* ---------- events ---------- */
  qEl.addEventListener('input', () => { syncLc(); scheduleSuggest(); });
  qEl.addEventListener('change', syncLc);
  qEl.addEventListener('keydown', e => {
    if (e.key === 'Escape') {
      if (!suggEl.hidden || !lcPop.hidden) { e.preventDefault(); hideSuggest(); hideLcPop(); }
      return;
    }
    if (suggEl.hidden || !sugItems.length) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setSuggestActive(sugActive < sugItems.length - 1 ? sugActive + 1 : 0, true);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setSuggestActive(sugActive > 0 ? sugActive - 1 : -1, true);
    } else if (e.key === 'Enter' && sugActive >= 0) {
      e.preventDefault();
      pickSuggest(sugActive, true);
    }
  });
  lcBtn.addEventListener('click', e => {
    e.preventDefault(); e.stopPropagation();
    if (lcOpen) hideLcPop(); else openLc();
  });
  form.addEventListener('submit', () => { hideSuggest(); hideLcPop(); });
  document.addEventListener('pointerdown', e => {
    if (!e.target.closest('.searchwrap')) { hideSuggest(); hideLcPop(); }
  });
  addEventListener('resize', () => {
    fitDrop(suggEl, 360);
    if (lcOpen) fitDrop(lcPop, 470);
  });
  syncLc();
})();
