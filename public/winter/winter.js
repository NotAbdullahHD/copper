/* copper 1.1.1 "winter"
   A cosmetic coat on 1.1.0: snowfall, a garland, snow on the search bar, a santa-hatted golem,
   and a daily gift on the dock (an advent calendar for December 1-25).

   Gated by the store key copper.winter (1 = on, the default; 0 = off) with a switch in
   settings > appearance, under wallpaper. Off means nothing is added to the page.
   It never touches the proxy, the games, chat or analytics, and makes no network requests.
   Load it last, after js/guide.js. */
(() => {
  'use strict';

  const KEY = 'winter';
  const root = document.documentElement;
  const $ = s => document.querySelector(s);
  const still = matchMedia('(prefers-reduced-motion: reduce)');
  const rnd = (a, b) => a + Math.random() * (b - a);

  // store and toast are Copper's own (app.js); fall back quietly if they are ever missing
  const isOn = () => { try { const v = store.get(KEY, 1); return !(v === 0 || v === false); } catch { return true; } };
  const setOn = v => { try { store.set(KEY, v ? 1 : 0); } catch {} };
  const say = m => { try { toast(m); } catch {} };

  /* ---------- daily gifts: state ---------- */

  // [id, main colour, stripe colour, gifts needed to unlock]
  const SCARVES = [
    ['red', '#c8343a', '#f4f8fc', 0], ['green', '#2f8f55', '#f4f8fc', 5], ['blue', '#3d6fb8', '#f4f8fc', 10],
    ['gold', '#d9a441', '#fff3cf', 15], ['violet', '#8b5cc8', '#f4f8fc', 20], ['white', '#dfe7ef', '#8fa7c0', 25]
  ];
  const ORN = ['#e5484d', '#ffb347', '#7cc4f5', '#f4e285', '#e58ac9'];

  function gifts() {
    let s = null;
    try { s = store.get('wgifts', null); } catch {}
    const y = new Date().getFullYear();
    return s && s.y === y && Array.isArray(s.days) ? s : { y, days: [], scarf: 'red' };
  }
  const saveGifts = s => { try { store.set('wgifts', s); } catch {} };
  // 0 = before December, 1-25 = the door that is open today, 26 = calendar closed
  function today() { const d = new Date(); return d.getMonth() !== 11 ? 0 : d.getDate() <= 25 ? d.getDate() : 26; }

  /* ---------- pixel art helpers ---------- */

  const rects = (rows, y0, map) => rows.map((row, i) => [...row].map((ch, x) =>
    map[ch] ? `<rect x="${x}" y="${y0 + i}" width="1" height="1" fill="${map[ch]}"/>` : '').join('')).join('');

  // hat and scarf on the sprite's 12 x 16 grid: head is rows 3-7, shoulders start at row 8
  const HAT = ['........rrrr', '.....rrrrr..', '....drrrrr..', '...ddrrrrr..', '..dddrrrrr..', '.wwwwwwwwww.'];
  const SCARF = ['..ssttsstt..', '........ss..', '........tt..', '........ss..'];

  let burst = () => {};      // set by snow(), used when a gift opens
  let paintHat = () => {};   // set by hat(), used when the scarf changes

  /* ---------- snowfall ---------- */

  function snow() {
    const c = document.createElement('canvas');
    c.id = 'w-snow'; c.setAttribute('aria-hidden', 'true');
    document.body.insertBefore(c, $('#home') || document.body.firstChild);
    const g = c.getContext('2d');
    let W = 0, H = 0, flakes = [], raf = 0, last = 0, rt = 0;

    const mk = fast => {
      const r = Math.random(), kind = r < .74 ? 0 : r < .95 ? 1 : 2;   // dot, plus, small flake
      return { x: rnd(0, W), y: fast ? rnd(-30, -2) : rnd(0, H), kind, fast,
        vy: fast ? rnd(30, 60) : kind === 0 ? rnd(5, 9) : rnd(8, 14),
        amp: rnd(2, 7), f: rnd(.3, .8), ph: rnd(0, 6.28), a: kind === 0 ? rnd(.4, .85) : rnd(.5, .75) };
    };
    const paint = t => {
      g.clearRect(0, 0, W, H);
      const rgb = root.dataset.theme === 'light' ? '110,140,178' : '222,236,250';
      for (const f of flakes) {
        const x = Math.round(f.x + Math.sin(t * f.f + f.ph) * f.amp), y = Math.round(f.y);
        g.fillStyle = `rgba(${rgb},${f.a})`;
        if (f.kind === 0) { g.fillRect(x, y, 1, 1); continue; }
        g.fillRect(x - 1, y, 3, 1); g.fillRect(x, y - 1, 1, 3);
        if (f.kind === 2) for (const [dx, dy] of [[-2, -2], [2, -2], [-2, 2], [2, 2]]) g.fillRect(x + dx, y + dy, 1, 1);
      }
    };
    // the canvas is drawn at half size and scaled up, so every flake is a 2px pixel
    const size = () => {
      W = c.width = Math.ceil(innerWidth / 2); H = c.height = Math.ceil(innerHeight / 2);
      flakes = Array.from({ length: Math.max(26, Math.min(64, Math.round(innerWidth * innerHeight / 24000))) }, () => mk(false));
      if (still.matches) paint(0);
    };
    const frame = now => {
      raf = requestAnimationFrame(frame);
      const dt = Math.min(.1, (now - last) / 1000); last = now;
      if (document.hidden || document.body.classList.contains('viewing')) return;
      for (let i = flakes.length - 1; i >= 0; i--) {
        const f = flakes[i]; f.y += f.vy * dt;
        if (f.y > H + 3) { if (f.fast) flakes.splice(i, 1); else { f.y = -3; f.x = rnd(0, W); } }
      }
      paint(now / 1000);
    };
    const run = () => { cancelAnimationFrame(raf); if (still.matches) paint(0); else { last = performance.now(); raf = requestAnimationFrame(frame); } };
    const onResize = () => { clearTimeout(rt); rt = setTimeout(size, 150); };
    const onMotion = () => { size(); run(); };

    size(); run();
    addEventListener('resize', onResize);
    still.addEventListener('change', onMotion);
    burst = () => { if (!still.matches) for (let i = 0; i < 36; i++) flakes.push(mk(true)); };

    return () => {
      cancelAnimationFrame(raf); clearTimeout(rt);
      removeEventListener('resize', onResize); still.removeEventListener('change', onMotion);
      burst = () => {}; c.remove();
    };
  }

  /* ---------- garland ---------- */

  function garland() {
    const el = document.createElement('div');
    el.className = 'w-garland'; el.setAttribute('aria-hidden', 'true');
    document.body.prepend(el);
    const COL = ['#ffe2a8', '#e5484d', '#ffb347'];
    let rt = 0;

    const draw = () => {
      const w = innerWidth, n = w < 640 ? 2 : Math.max(3, Math.round(w / 430)), sw = w / n, sag = w < 640 ? 26 : 36;
      const yAt = x => Math.round((-3 + sag * 4 * ((x % sw) / sw) * (1 - (x % sw) / sw)) / 2) * 2;   // 2px steps
      let d = 'M0 ' + yAt(0), bulbs = '', k = 0;
      for (let x = 4; x <= w; x += 4) d += 'H' + x + 'V' + yAt(x);
      const per = Math.max(4, Math.round(sw / 56));
      for (let s = 0; s < n; s++) for (let i = 0; i < per; i++, k++) {
        const x = s * sw + (i + .5) * sw / per;
        bulbs += `<i style="left:${x.toFixed(1)}px;top:${yAt(x) + 1}px;--b:${COL[k % 3]};--d:-${(Math.random() * 5).toFixed(2)}s"></i>`;
      }
      el.innerHTML = `<svg width="${w}" height="84" aria-hidden="true"><path d="${d}"/></svg>${bulbs}`;
    };
    const onResize = () => { clearTimeout(rt); rt = setTimeout(draw, 150); };
    draw(); addEventListener('resize', onResize);
    return () => { clearTimeout(rt); removeEventListener('resize', onResize); el.remove(); };
  }

  /* ---------- the golem's hat and scarf ---------- */

  function hat() {
    const g = $('#golem');
    if (!g) return () => {};
    const el = document.createElement('div');
    el.className = 'w-hat'; el.setAttribute('aria-hidden', 'true');
    ($('#golem-eyes') || g).after(el);   // a later sibling of #golem, so CSS can copy its hop

    paintHat = () => {
      const [, s, t] = SCARVES.find(x => x[0] === gifts().scarf) || SCARVES[0];
      el.innerHTML = `<svg viewBox="0 0 12 16" aria-hidden="true">${rects(HAT, -2, { r: '#c8343a', d: '#9b2530', w: '#f4f8fc' })}` +
        `${rects(SCARF, 8, { s, t })}<rect class="w-pom" x="10" y="-1" width="2" height="2" fill="#f4f8fc"/></svg>`;
    };
    paintHat();

    // every so often the golem shivers, hat and all
    let tm = 0;
    const shiver = () => {
      tm = setTimeout(shiver, rnd(20000, 40000));
      if (still.matches || document.hidden || document.body.classList.contains('viewing')) return;
      g.classList.add('w-shiver'); setTimeout(() => g.classList.remove('w-shiver'), 650);
    };
    tm = setTimeout(shiver, rnd(12000, 20000));

    return () => { clearTimeout(tm); g.classList.remove('w-shiver'); el.remove(); paintHat = () => {}; };
  }

  /* ---------- daily gift: dock button and advent panel ---------- */

  const hwAt = y => { const t = y < 22 ? 0 : y < 35 ? 1 : 2; return [2, 4, 6][t] + Math.floor((y - [8, 20, 32][t]) * .6); };

  function tree(days, fresh) {
    let s = '';
    for (let y = 8; y < 48; y++) {
      const hw = hwAt(y);
      s += `<rect x="${20 - hw}" y="${y}" width="${hw * 2}" height="1" fill="#2f7d4f"/><rect x="${20 - hw}" y="${y}" width="2" height="1" fill="#24633f"/>`;
    }
    s += '<rect x="18" y="48" width="4" height="6" fill="#6b4a2f"/>';
    const star = days.includes(25) ? '#ffd45e' : '#3a3f46';
    s += `<rect x="19" y="3" width="2" height="1" fill="${star}"/><rect x="18" y="4" width="4" height="1" fill="${star}"/>` +
         `<rect x="17" y="5" width="6" height="1" fill="${star}"/><rect x="18" y="6" width="4" height="1" fill="${star}"/><rect x="19" y="7" width="2" height="1" fill="${star}"/>`;
    for (const d of days) {
      if (d > 24) continue;
      const k = ((d - 1) * 11) % 24, y = 16 + Math.round(k * 1.3), x = 20 + Math.round((((k * .618) % 1) - .5) * 2 * (hwAt(y) - 3));
      s += `<rect class="w-orn${d === fresh ? ' new' : ''}" x="${x}" y="${y}" width="2" height="2" fill="${ORN[k % 5]}"/>`;
    }
    return `<svg viewBox="0 0 40 54" aria-hidden="true">${s}</svg>`;
  }

  function advent() {
    const dock = $('#dock .dk-mid');
    const btn = document.createElement('button');
    btn.className = 'dk w-gift'; btn.id = 'open-gift'; btn.title = 'Daily gift'; btn.setAttribute('aria-label', 'Daily gift');
    btn.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="8" width="18" height="4" rx="1"/><path d="M12 8v13"/><path d="M19 12v7a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2v-7"/><path d="M7.5 8a2.5 2.5 0 0 1 0-5A4.8 8 0 0 1 12 8a4.8 8 0 0 1 4.5-5 2.5 2.5 0 0 1 0 5"/></svg><span>gift</span>';
    if (dock) dock.append(btn);

    const dlg = document.createElement('dialog');
    dlg.className = 'wide'; dlg.id = 'w-adv';
    dlg.innerHTML = '<div class="dh"><h3>advent</h3><button class="ib" id="w-x" aria-label="Close">×</button></div><div id="w-body"></div>';
    document.body.append(dlg);
    const body = dlg.querySelector('#w-body');

    const waiting = () => { const d = today(); return d >= 1 && d <= 25 && !gifts().days.includes(d); };
    // days that went by without a gift. The calendar keeps them instead of throwing them away,
    // so starting on the 4th still collects every ornament (and the scarf that wants 25).
    const behind = () => { const t = today(), s = gifts(), out = [];
      if (t < 1 || t > 25) return out;
      for (let i = 1; i < t; i++) if (!s.days.includes(i)) out.push(i);
      return out; };
    const refresh = () => btn.classList.toggle('has', waiting() || behind().length > 0);

    function render(fresh, note) {
      const s = gifts(), d = today(), n = s.days.length, done = s.days.includes(d);
      const late = behind();
      const msg = note ||
        (d === 0 ? 'The calendar opens on December 1.' :
         d === 26 ? 'The calendar is closed until next December.' :
         done ? (d === 25 ? 'That’s all 25. Merry Christmas.' : `Day ${d} is open. Day ${d + 1} opens tomorrow.`) :
         `Day ${d} is waiting.` + (late.length ? ` ${late.length} earlier ${late.length === 1 ? 'door is' : 'doors are'} still shut.` : ''));
      body.innerHTML = `<div class="w-adv"><div class="w-tree">${tree(s.days, fresh)}</div><div class="w-side">` +
        `<p class="w-count">${n} of 25 opened</p><p class="w-msg">${msg}</p>` +
        (waiting() ? '<button class="w-open" data-a="open">open today’s gift</button>' : '') +
        (late.length ? `<button class="w-catch" data-a="catch">open the ${late.length} missed ${late.length === 1 ? 'door' : 'doors'}</button>` : '') +
        `<div class="w-scarf"><span>scarf</span><div>${SCARVES.map(([id, c, , at]) =>
          `<button class="w-sw${s.scarf === id ? ' on' : ''}" data-a="scarf" data-id="${id}" style="--c:${c}" ` +
          `${n >= at ? '' : 'disabled'} title="${n >= at ? id : 'unlocks after ' + at + ' gifts'}" aria-label="${id} scarf"></button>`).join('')}</div></div></div></div>`;
      refresh();
    }

    function open() {
      const s = gifts(), d = today();
      if (!waiting()) return;
      const before = SCARVES.filter(x => x[3] <= s.days.length).length;
      s.days.push(d); saveGifts(s);
      const after = SCARVES.filter(x => x[3] <= s.days.length).length;
      burst();
      render(d, `Day ${d}: ${d === 25 ? 'the star for the top of the tree' : 'a new ornament for the tree'}.${after > before ? ' New scarf unlocked.' : ''}`);
    }

    function catchUp() {   // every door that went by, in one go, so a late start loses nothing
      const late = behind();
      if (!late.length) return;
      const s = gifts(), before = SCARVES.filter(x => x[3] <= s.days.length).length;
      late.forEach(d => s.days.push(d)); saveGifts(s);
      const after = SCARVES.filter(x => x[3] <= s.days.length).length;
      burst();
      render(late[late.length - 1], `${late.length} missed ${late.length === 1 ? 'door' : 'doors'} opened.` +
        (after > before ? ' New scarf unlocked.' : ''));
    }

    dlg.addEventListener('click', e => {
      if (e.target.closest('#w-x')) return dlg.close();
      const b = e.target.closest('[data-a]');
      if (b && b.dataset.a === 'open') return open();
      if (b && b.dataset.a === 'catch') return catchUp();
      if (b && b.dataset.a === 'scarf') { const s = gifts(); s.scarf = b.dataset.id; saveGifts(s); paintHat(); return render(); }
      const r = dlg.getBoundingClientRect();
      if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) dlg.close();
    });
    btn.addEventListener('click', () => { render(); dlg.showModal(); });
    document.addEventListener('visibilitychange', refresh);
    refresh();

    return () => { document.removeEventListener('visibilitychange', refresh); if (dlg.open) dlg.close(); dlg.remove(); btn.remove(); };
  }

  /* ---------- on / off ---------- */

  let parts = [], active = false;
  function apply() {
    const want = isOn();
    if (want === active) return;
    active = want;
    if (want) { root.classList.add('winter'); parts = [snow(), garland(), hat(), advent()]; }
    else { parts.forEach(f => { try { f(); } catch {} }); parts = []; root.classList.remove('winter'); }
  }

  /* settings > appearance: a winter switch right under the wallpaper row */
  function settingsRow() {
    const wall = $('#s-wall'), row = wall && wall.closest('.set'), panel = $('.sp[data-p="appearance"]');
    if (!row && !panel) return;
    const d = document.createElement('div');
    d.className = 'set'; d.id = 'w-row';
    d.innerHTML = '<span>winter</span><span class="seg" id="s-winter"><button data-v="1">on</button><button data-v="0">off</button></span>';
    if (row) row.after(d); else panel.append(d);
    const seg = d.querySelector('.seg');
    const paint = () => seg.querySelectorAll('button').forEach(b => b.classList.toggle('on', (b.dataset.v === '1') === isOn()));
    seg.addEventListener('click', e => {
      const b = e.target.closest('button'); if (!b) return;
      setOn(b.dataset.v === '1'); apply(); paint(); say('winter ' + (isOn() ? 'on' : 'off'));
    });
    paint();
  }

  settingsRow();
  apply();
  addEventListener('storage', e => { if (e.key === 'copper.' + KEY) apply(); });   // another tab flipped it
})();
