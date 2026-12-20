/* Copper Lite worker pool: normalizes COPPER_LITE (one URL or an array), pings every
   configured worker on boot and every 60 seconds, keeps the fastest responding worker in
   window.COPPER_LITE for Lite mode, and draws the dock latency meter + worker popover. */
(function () {
  const readList = typeof window.copperLiteList === 'function'
    ? value => window.copperLiteList(value)
    : value => {
        const raw = Array.isArray(value) ? value : [value], out = [];
        for (const item of raw) {
          if (typeof item !== 'string') continue;
          const url = item.trim().replace(/\/+$/, '');
          if (!/^https?:\/\/[^\s]+$/i.test(url) || out.includes(url)) continue;
          out.push(url);
        }
        return out;
      };

  const workers = readList(window.COPPER_LITE);
  const entries = new Map();
  workers.forEach(url => entries.set(url, { url, status: 'checking', ms: null, version: null }));
  let active = workers[0] || '';
  window.COPPER_LITE = active;

  const listeners = new Set();
  let probing = null;
  const PING_TIMEOUT = 6000;

  function snapshot() {
    const list = workers.map(url => ({ ...entries.get(url), active: url === active }));
    const up = list.filter(w => w.status === 'up').sort((a, b) => a.ms - b.ms);
    return { workers: list, active, fastest: up[0] ? up[0].url : '', count: workers.length };
  }

  function emit() {
    const snap = snapshot();
    listeners.forEach(fn => { try { fn(snap); } catch {} });
    try { window.dispatchEvent(new CustomEvent('copper-workers', { detail: snap })); } catch {}
  }

  async function ping(url) {
    const t0 = performance.now();
    const ac = new AbortController();
    const to = setTimeout(() => ac.abort(), PING_TIMEOUT);
    try {
      const r = await fetch(url + '/', { cache: 'no-store', signal: ac.signal });
      const text = await r.text();
      if (!r.ok || !/copper lite/i.test(text)) throw new Error('unexpected response');
      const m = / v(\d+)/.exec(text);
      return { ok: true, ms: Math.max(0, Math.round(performance.now() - t0)), version: m ? +m[1] : 1 };
    } catch (e) {
      return { ok: false, ms: null, version: null, error: e && e.name === 'AbortError' ? 'timeout' : String((e && e.message) || e) };
    } finally {
      clearTimeout(to);
    }
  }

  function probe() {
    if (probing) return probing;
    if (!workers.length) {
      active = '';
      window.COPPER_LITE = '';
      emit();
      return Promise.resolve(snapshot());
    }
    workers.forEach(url => entries.set(url, { url, status: 'checking', ms: null, version: null }));
    emit();
    probing = (async () => {
      try {
        const results = new Array(workers.length);
        await Promise.all(workers.map(async (url, i) => {
          const r = await ping(url);
          results[i] = r;
          entries.set(url, { url, status: r.ok ? 'up' : 'down', ms: r.ok ? r.ms : null, version: r.ok ? r.version : null });
          const up = workers
            .map((w, j) => results[j] && results[j].ok ? { url: w, ms: results[j].ms } : null)
            .filter(Boolean)
            .sort((a, b) => a.ms - b.ms);
          if (up.length && up[0].url !== active) {
            active = up[0].url;
            window.COPPER_LITE = active;
          }
          emit();
        }));
        if (!workers.some(url => entries.get(url).status === 'up') && !workers.includes(active)) {
          active = workers[0];
          window.COPPER_LITE = active;
        }
        emit();
        return snapshot();
      } finally {
        probing = null;
      }
    })();
    return probing;
  }

  /* ---------- dock latency meter + worker popover ---------- */
  const pingEl = document.querySelector('#ping');
  const pingNum = pingEl && pingEl.querySelector('b');
  const pingPop = document.querySelector('#pingpop');
  let pingPinned = false;
  let pingCloseT = 0;

  /* Workers are named by position, not by address: the host is an internal
     detail, so the popover and tooltip never print it. */
  const workerLabel = url => {
    const i = workers.indexOf(url);
    return workers.length > 1 && i >= 0 ? 'proxy worker ' + (i + 1) : 'proxy worker';
  };

  function paintPopover(snap) {
    if (!pingPop) return;
    const list = snap.workers || [];
    if (!list.length) { pingPop.hidden = true; pingPop.replaceChildren(); return; }
    const head = document.createElement('div');
    head.className = 'ping-head';
    const title = document.createElement('b');
    title.textContent = 'lite workers';
    const count = document.createElement('small');
    count.textContent = list.length === 1 ? '1 configured' : list.length + ' configured';
    head.append(title, count);
    const rows = document.createElement('div');
    rows.className = 'ping-list';
    for (const w of list) {
      const row = document.createElement('div');
      row.className = 'ping-row' + (w.active ? ' on' : '') + (w.status === 'down' ? ' down' : '');
      row.title = workerLabel(w.url);
      const dot = document.createElement('i');
      dot.className = 'ping-dot ' + w.status;
      dot.setAttribute('aria-hidden', 'true');
      const meta = document.createElement('div');
      meta.className = 'ping-meta';
      const url = document.createElement('span');
      url.className = 'ping-url';
      url.textContent = workerLabel(w.url);
      const sub = document.createElement('small');
      sub.className = 'ping-sub';
      sub.textContent = w.status === 'up'
        ? (w.active ? 'fastest · in use' : 'responding')
        : w.status === 'down' ? 'no response' : 'checking…';
      meta.append(url, sub);
      const stat = document.createElement('div');
      stat.className = 'ping-stat';
      const st = document.createElement('span');
      st.className = 'ping-state';
      st.textContent = w.status === 'up' ? (w.active ? 'fastest' : 'up') : w.status === 'down' ? 'down' : 'checking';
      const ms = document.createElement('b');
      ms.className = 'ping-ms';
      ms.textContent = w.ms != null ? w.ms + ' ms' : w.status === 'down' ? '—' : '…';
      stat.append(st, ms);
      row.append(dot, meta, stat);
      rows.append(row);
    }
    pingPop.replaceChildren(head, rows);
  }

  function paintPing(snap) {
    if (!pingEl || !pingNum) return;
    const list = snap.workers || [];
    if (!list.length) {
      pingEl.dataset.state = 'off';
      pingNum.textContent = 'local';
      pingEl.title = 'no Lite worker set';
      if (pingPop) pingPop.hidden = true;
      return;
    }
    const up = list.filter(w => w.status === 'up').sort((a, b) => a.ms - b.ms);
    if (up.length) {
      pingEl.dataset.state = 'ok';
      pingNum.textContent = up[0].ms + ' ms';
      pingEl.title = 'proxy latency';
    } else if (list.every(w => w.status === 'checking')) {
      pingEl.dataset.state = 'checking';
      pingNum.textContent = '…';
      pingEl.title = 'checking Lite workers';
    } else {
      pingEl.dataset.state = 'down';
      pingNum.textContent = 'down';
      pingEl.title = 'Lite workers are not responding';
    }
    paintPopover(snap);
  }

  function openPingPop() {
    if (!pingPop || !pingEl) return;
    const snap = snapshot();
    if (!snap.workers.length) return;
    paintPopover(snap);
    pingPop.hidden = false;
    pingEl.setAttribute('aria-expanded', 'true');
  }
  function hidePingPop() {
    if (!pingPop || !pingEl || pingPinned) return;
    pingPop.hidden = true;
    pingEl.setAttribute('aria-expanded', 'false');
  }
  function closePingNow() {
    if (!pingPop || !pingEl) return;
    pingPop.hidden = true;
    pingEl.setAttribute('aria-expanded', 'false');
  }
  function cancelPingClose() { clearTimeout(pingCloseT); }
  function schedulePingClose() {
    clearTimeout(pingCloseT);
    pingCloseT = setTimeout(hidePingPop, 160);
  }

  if (pingEl && pingPop) {
    pingEl.addEventListener('mouseenter', () => { cancelPingClose(); openPingPop(); });
    pingEl.addEventListener('mouseleave', schedulePingClose);
    pingPop.addEventListener('mouseenter', cancelPingClose);
    pingPop.addEventListener('mouseleave', schedulePingClose);
    pingEl.addEventListener('click', e => {
      e.stopPropagation();
      cancelPingClose();
      if (pingPinned) {
        pingPinned = false;
        closePingNow();
      } else {
        pingPinned = true;
        openPingPop();
      }
    });
    pingPop.addEventListener('click', e => e.stopPropagation());
    pingEl.addEventListener('keydown', e => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pingEl.click(); }
      else if (e.key === 'Escape') { pingPinned = false; closePingNow(); }
    });
    document.addEventListener('click', () => {
      if (pingPinned) { pingPinned = false; closePingNow(); }
    });
    document.addEventListener('keydown', e => {
      if (e.key === 'Escape' && pingPinned) { pingPinned = false; closePingNow(); }
    });
  }

  listeners.add(paintPing);
  window.CopperLite = {
    workers: workers.slice(),
    get active() { return active; },
    get probing() { return !!probing; },
    snapshot,
    probe,
    onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    isWorkerSrc(src) {
      const s = String(src || '');
      return workers.some(url => s === url || s.startsWith(url + '/'));
    }
  };

  paintPing(snapshot());
  const startPool = () => {
    probe();
    setInterval(probe, 60000);
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', startPool, { once: true });
  else startPool();
  window.addEventListener('online', () => { probe(); });
})();
