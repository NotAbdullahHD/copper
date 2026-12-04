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
    if (!s || s.y !== y || !Array.isArray(s.days)) return { y, days: [], scarf: 'red' };
    // a door only counts once, only if it is a door, and never ahead of today's date:
    // a clock that ran forward and came back cannot leave ornaments on tomorrow's branches
    const d = today();
    const days = [...new Set(s.days.filter(x => Number.isInteger(x) && x >= 1 && x <= 25 && (d < 1 || x <= d)))].sort((a, b) => a - b);
    const scarf = SCARVES.some(x => x[0] === s.scarf) ? s.scarf : 'red';
    return days.length === s.days.length && scarf === s.scarf ? s : { ...s, days, scarf };
  }
  const saveGifts = s => { try { store.set('wgifts', { ...s, days: [...s.days].sort((a, b) => a - b) }); } catch {} };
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

  function tree(days, fresh, w, h) {   // w and h only for the share card, which draws it as a picture
    let s = '';
    for (let y = 8; y < 48; y++) {
      const hw = hwAt(y);
      s += `<rect x="${20 - hw}" y="${y}" width="${hw * 2}" height="1" fill="#2f7d4f"/><rect x="${20 - hw}" y="${y}" width="2" height="1" fill="#24633f"/>`;
    }
    s += '<rect x="18" y="48" width="4" height="6" fill="#6b4a2f"/>';
    const has = d => days.includes(d), full = days.length >= 25;
    // the star stays stone grey until all 25 are open, then it burns and throws pixel sparks
    const star = full ? '#ffd55e' : '#3a3f46';
    s += `<g class="w-star${full ? ' lit' : ''}">` +
      `<rect x="19" y="3" width="2" height="1" fill="${star}"/><rect x="18" y="4" width="4" height="1" fill="${star}"/>` +
      `<rect x="17" y="5" width="6" height="1" fill="${star}"/><rect x="18" y="6" width="4" height="1" fill="${star}"/><rect x="19" y="7" width="2" height="1" fill="${star}"/></g>`;
    if (full) for (const [i, [x, y]] of [[16, 2], [23, 3], [15, 6], [24, 7]].entries()) {
      s += `<g class="w-spark" style="animation-delay:${(i * .3).toFixed(2)}s">` +
        `<rect x="${x}" y="${y}" width="1" height="1" fill="#fff3cf"/>` +
        `<rect x="${x - 1}" y="${y + 1}" width="3" height="1" fill="#ffd55e"/><rect x="${x}" y="${y - 1}" width="1" height="3" fill="#ffd55e"/></g>`;
    }
    // day 10: candy canes hooked over the branches
    if (has(10)) for (const [x, y] of [[10, 31], [28, 27], [14, 40]]) {
      s += `<rect x="${x}" y="${y}" width="2" height="6" fill="#f4f8fc"/>` +
        `<rect x="${x}" y="${y + 1}" width="2" height="1" fill="#d9443f"/><rect x="${x}" y="${y + 3}" width="2" height="1" fill="#d9443f"/><rect x="${x}" y="${y + 5}" width="2" height="1" fill="#d9443f"/>` +
        `<rect x="${x - 1}" y="${y - 1}" width="1" height="1" fill="#f4f8fc"/><rect x="${x - 2}" y="${y}" width="1" height="2" fill="#d9443f"/>`;
    }
    // day 15: a string of fairy lights down both edges, blinking out of step
    if (has(15)) {
      const cols = ['#ffe2a8', '#e5484d', '#7cc4f5', '#f4e285'];
      let k = 0;
      for (let y = 17; y <= 41; y += 5) {
        const hw = Math.max(1, hwAt(y) - 1);
        for (const x of [20 - hw, 20 + hw]) {
          s += `<g class="w-fairy" style="animation-delay:${(k * .22).toFixed(2)}s">` +
            `<rect x="${x - 1}" y="${y - 1}" width="4" height="4" fill="#ffe9c2" opacity=".14"/>` +
            `<rect x="${x}" y="${y}" width="2" height="2" fill="${cols[k++ % 4]}"/></g>`;
        }
      }
    }
    // day 20: presents piled under the trunk
    if (has(20)) {
      const box = (x, y, bw, bh, c, ribbon) =>
        `<rect x="${x}" y="${y}" width="${bw}" height="${bh}" fill="${c}"/>` +
        `<rect x="${x + (bw >> 1)}" y="${y}" width="1" height="${bh}" fill="${ribbon}"/>` +
        `<rect x="${x}" y="${y + (bh >> 1)}" width="${bw}" height="1" fill="${ribbon}"/>`;
      s += box(9, 47, 7, 6, '#c8343a', '#ffd45e') + box(23, 48, 7, 5, '#2f6f9f', '#e9f2fb') + box(17, 51, 4, 2, '#2f8f55', '#ffd45e');
    }
    for (const d of days) {
      if (d > 24) continue;
      const k = ((d - 1) * 11) % 24, y = 16 + Math.round(k * 1.3), x = 20 + Math.round((((k * .618) % 1) - .5) * 2 * (hwAt(y) - 3));
      s += `<rect class="w-orn${d === fresh ? ' new' : ''}" x="${x}" y="${y}" width="2" height="2" fill="${ORN[k % 5]}"/>`;
    }
    // xmlns and shape-rendering are there for the share card, which turns this same string into a picture
    const size = w && h ? ` width="${w}" height="${h}"` : '';
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 54"${size} shape-rendering="crispEdges" aria-hidden="true">${s}</svg>`;
  }

  /* ---------- the share card: the same pixel tree on a canvas, no server, no upload ---------- */

  const streakNow = () => { try { return Number(store.get('streak', 0)) || 0; } catch { return 0; } };

  async function card(s) {   // -> a png blob of the tree and its stats, or null
    const W = 720, H = 960, S = 10, TW = 40 * S, TH = 54 * S;   // 400 x 540 of pixel art
    const c = document.createElement('canvas'); c.width = W; c.height = H;
    const g = c.getContext('2d');
    g.imageSmoothingEnabled = false;   // keep every pixel a hard square when the art is scaled up
    const bg = g.createLinearGradient(0, 0, 0, H);
    bg.addColorStop(0, '#16202c'); bg.addColorStop(.55, '#111a24'); bg.addColorStop(1, '#0a0e13');
    g.fillStyle = bg; g.fillRect(0, 0, W, H);
    for (let i = 0; i < 90; i++) {   // a sprinkle of snow behind the tree
      const r = Math.random(), dot = r > .8 ? 3 : 2;
      g.fillStyle = `rgba(222,236,250,${(.08 + r * .16).toFixed(2)})`;
      g.fillRect(Math.round(Math.random() * W), Math.round(Math.random() * 700), dot, dot);
    }
    const img = new Image(), loaded = new Promise(res => { img.onload = () => res(true); img.onerror = () => res(false); });
    img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(tree(s.days, -1, TW, TH));
    const fonts = document.fonts && document.fonts.ready ? document.fonts.ready.catch(() => {}) : Promise.resolve();
    const ok = await loaded; await fonts;
    if (ok) g.drawImage(img, (W - TW) / 2, 92, TW, TH);
    const scarf = (SCARVES.find(x => x[0] === s.scarf) || SCARVES[0])[0];
    g.textAlign = 'center';
    g.fillStyle = '#f4f8fc'; g.font = '600 52px "DM Mono", ui-monospace, monospace';
    g.fillText(s.days.length + ' of 25 opened', W / 2, 728);
    g.fillStyle = '#9fb3c8'; g.font = '400 26px "DM Mono", ui-monospace, monospace';
    g.fillText(scarf + ' scarf · ' + streakNow() + '-day streak', W / 2, 774);
    g.fillStyle = '#c8b09a'; g.font = '600 23px "DM Mono", ui-monospace, monospace';
    g.fillText('copper · advent ' + new Date().getFullYear(), W / 2, 848);
    g.fillStyle = '#6e7b88'; g.font = '400 19px "DM Mono", ui-monospace, monospace';
    g.fillText('copper.gghh.workers.dev', W / 2, 900);
    return await new Promise(res => c.toBlob(res, 'image/png'));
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
         n >= 25 ? 'All 25 opened. The star is lit.' :
         done ? (d === 25 ? 'That’s all 25. Merry Christmas.' : `Day ${d} is open. Day ${d + 1} opens tomorrow.`) :
         `Day ${d} is waiting.` + (late.length ? ` ${late.length} earlier ${late.length === 1 ? 'door is' : 'doors are'} still shut.` : ''));
      body.innerHTML = `<div class="w-adv"><div class="w-tree">${tree(s.days, fresh)}</div><div class="w-side">` +
        `<p class="w-count">${n} of 25 opened</p><p class="w-msg">${msg}</p>` +
        (waiting() ? '<button class="w-open" data-a="open">open today’s gift</button>' : '') +
        (late.length ? `<button class="w-catch" data-a="catch">open the ${late.length} missed ${late.length === 1 ? 'door' : 'doors'}</button>` : '') +
        `<div class="w-scarf"><span>scarf</span><div>${SCARVES.map(([id, c, , at]) =>
          `<button class="w-sw${s.scarf === id ? ' on' : ''}" data-a="scarf" data-id="${id}" style="--c:${c}" ` +
          `${n >= at ? '' : 'disabled'} title="${n >= at ? id : 'unlocks after ' + at + ' gifts'}" aria-label="${id} scarf"></button>`).join('')}</div></div>` +
        `<div class="w-share"><button data-a="copy">copy card</button><button data-a="save">save png</button></div>` +
        `</div></div>`;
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

    /* share my tree: a png drawn here in the page, copied or saved without any server */
    let cardBlob = null, cardFor = '';
    async function makeCard() {
      const g = gifts(), key = g.days.join(',') + '|' + g.scarf;
      if (cardBlob && cardFor === key) return cardBlob;
      cardBlob = await card(g).catch(() => null); cardFor = key;
      return cardBlob;
    }
    function saveCard(blob) {
      const a = document.createElement('a'), url = URL.createObjectURL(blob);
      a.href = url; a.download = 'copper-advent-' + new Date().getFullYear() + '.png';
      document.body.append(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
    }
    async function copyCard() {
      const blob = await makeCard();
      if (!blob) return say('could not make the card');
      try {
        if (!navigator.clipboard || !window.ClipboardItem) throw new Error('no clipboard');
        await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
        say('tree card copied · paste it anywhere');
      } catch { saveCard(blob); say('copying images is blocked here, so it was saved instead'); }
    }
    async function downloadCard() {
      const blob = await makeCard();
      if (!blob) return say('could not make the card');
      saveCard(blob); say('tree card saved');
    }

    dlg.addEventListener('click', e => {
      if (e.target.closest('#w-x')) return dlg.close();
      const b = e.target.closest('[data-a]');
      if (b && b.dataset.a === 'open') return open();
      if (b && b.dataset.a === 'catch') return catchUp();
      if (b && b.dataset.a === 'copy') return copyCard();
      if (b && b.dataset.a === 'save') return downloadCard();
      if (b && b.dataset.a === 'scarf') { const s = gifts(); s.scarf = b.dataset.id; saveGifts(s); paintHat(); return render(); }
      const r = dlg.getBoundingClientRect();
      if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) dlg.close();
    });
    btn.addEventListener('click', () => { render(); dlg.showModal(); });
    document.addEventListener('visibilitychange', refresh);
    refresh();

    return () => { document.removeEventListener('visibilitychange', refresh); if (dlg.open) dlg.close(); dlg.remove(); btn.remove(); };
  }

  /* ---------- little reactions: icicles that shiver, a golem that throws snow ---------- */

  function juice() {
    const clean = [];
    const on = (el, ev, fn, opt) => { if (!el) return; el.addEventListener(ev, fn, opt); clean.push(() => el.removeEventListener(ev, fn, opt)); };

    // a pixel flake that falls from a point and takes itself away
    const flake = (x, y, n = 1) => {
      for (let i = 0; i < n; i++) {
        const p = document.createElement('i'), s = 2 + Math.floor(Math.random() * 2);
        p.className = 'w-flake';
        p.style.cssText = `left:${(x + rnd(-4, 4)).toFixed(0)}px;top:${y.toFixed(0)}px;` +
          `width:${s}px;height:${s}px;--dx:${rnd(-9, 9).toFixed(1)}px;animation-delay:${i * 55}ms`;
        document.body.append(p);
        p.addEventListener('animationend', () => p.remove(), { once: true });
        setTimeout(() => p.remove(), 1800);
      }
    };

    // the icicles and the snow tufts: a shiver, and a flake lets go
    let last = 0;
    const drip = (el, x, y, burst) => {
      const now = Date.now();
      if (!burst && now - last < 300) return;
      last = now;
      el.classList.remove('w-nudge'); void el.offsetWidth; el.classList.add('w-nudge');
      setTimeout(() => el.classList.remove('w-nudge'), 560);
      flake(x, y, burst ? 3 + Math.floor(Math.random() * 3) : 1);
    };
    const band = (el, e, rightOnly) => {   // the strip the snow sits in, above the element
      const r = el.getBoundingClientRect();
      if (e.clientY < r.top - 7 || e.clientY > r.top + 12) return null;
      if (rightOnly && e.clientX < r.right - 44) return null;
      return { x: e.clientX, y: Math.max(r.top, e.clientY) };
    };
    const wrap = $('.searchwrap');
    const onSearch = e => (e.target.closest && e.target.closest('#golem')) ? null : band(wrap, e, false);
    on(wrap, 'pointermove', e => { const p = wrap && onSearch(e); if (p) drip(wrap, p.x, p.y, false); });
    on(wrap, 'pointerdown', e => { const p = wrap && onSearch(e); if (p) drip(wrap, p.x, p.y, true); });
    const tiles = $('#tiles');
    const onTile = e => {
      const t = e.target.closest && e.target.closest('.tile');
      return !t || t.classList.contains('add') ? null : { t, p: band(t, e, true) };
    };
    on(tiles, 'pointermove', e => { const h = onTile(e); if (h && h.p) drip(h.t, h.p.x, h.p.y, false); });
    on(tiles, 'pointerdown', e => { const h = onTile(e); if (h && h.p) drip(h.t, h.p.x, h.p.y, true); });

    // the golem: a wave and a snowball, on a click and on enter
    const g = $('#golem');
    const throwBall = () => {
      if (!g) return;
      const r = g.getBoundingClientRect();
      const b = document.createElement('i');
      b.className = 'w-ball';
      b.style.cssText = `left:${(r.right - 8).toFixed(0)}px;top:${(r.top + 10).toFixed(0)}px`;
      document.body.append(b);
      const dx = rnd(26, 96), dy = rnd(-14, 34);
      if (b.animate) b.animate([{ transform: 'translate(0,0)' }, { transform: `translate(${dx.toFixed(0)}px,${dy.toFixed(0)}px)` }],
        { duration: 380, easing: 'cubic-bezier(.2,.65,.5,1)', fill: 'forwards' });
      setTimeout(() => { const x = r.right - 8 + dx, y = r.top + 10 + dy; b.remove(); flake(x, y, 4); }, 390);
    };
    let wave = 0;
    const react = () => {   // a second click during a wave restarts it instead of cutting it short
      if (!g) return;
      clearTimeout(wave);
      g.classList.remove('w-wave'); void g.offsetWidth; g.classList.add('w-wave');
      wave = setTimeout(() => g.classList.remove('w-wave'), 720);
      throwBall();
    };
    on(g, 'click', react);
    on($('#sf'), 'submit', react);   // enter in the search box

    return () => { clean.forEach(f => { try { f(); } catch {} }); document.querySelectorAll('.w-flake,.w-ball').forEach(e => e.remove()); };
  }

  /* ---------- notes: festive paper the calendar hands over, and two words it answers to ---------- */

  function notes() {
    const dlg = $('#nt'), ta = $('#nta'), openBtn = $('#open-notes');
    if (!dlg || !ta) return () => {};
    // day 12 and day 18 hand over a paper. Nothing says so until the doors are open.
    const PAPERS = [['', 'plain', 0], ['wishlist', 'santa’s wishlist', 12], ['parchment', 'cozy parchment', 18]];
    const unlocked = day => !day || gifts().days.includes(day);
    // one rule for both cosmetics: a paper can only be picked once its door is open, and once picked
    // it stays on, the way a scarf stays on the golem after the calendar turns over
    const paper = () => { const p = store.get('wpaper', ''), hit = PAPERS.find(x => x[0] === p); return hit ? hit[0] : ''; };

    const row = document.createElement('div');
    row.className = 'w-papers';
    row.setAttribute('role', 'group');
    row.setAttribute('aria-label', 'paper');
    row.innerHTML = PAPERS.map(([id, label]) =>
      `<button type="button" class="w-paper" data-paper="${id}" title="${label}" aria-label="${label}"></button>`).join('');
    ta.insertAdjacentElement('afterend', row);   // sits above the "saved in this browser" line

    const paint = () => {
      const now = paper();
      row.querySelectorAll('.w-paper').forEach(b => {
        const p = PAPERS.find(x => x[0] === b.dataset.paper) || PAPERS[0], open = unlocked(p[2]);
        b.classList.toggle('on', p[0] === now);
        b.disabled = !open;
        b.title = open ? p[1] : 'unlocks on day ' + p[2];
      });
      dlg.dataset.paper = now;
    };
    const pick = e => {
      const b = e.target.closest('.w-paper');
      if (!b || b.disabled) return;
      store.set('wpaper', b.dataset.paper); paint();
    };
    row.addEventListener('click', pick);
    paint();
    const onOpen = () => paint();   // a door may have opened since the last look
    if (openBtn) openBtn.addEventListener('click', onOpen);

    /* two words the notes answer to. nothing announces them. */
    const peek = () => {
      document.querySelectorAll('.w-peek').forEach(e => e.remove());
      const g = $('#golem'); if (!g) return;
      const img = new Image();
      img.className = 'w-peek'; img.alt = ''; img.src = g.src;
      document.body.append(img);
      setTimeout(() => img.remove(), 2600);
    };
    const CHEATS = [['ho ho ho', () => burst()], ['let it snow', peek]];
    let lastWord = '', lastAt = 0;
    const check = () => {
      const t = ta.value.toLowerCase().replace(/\s+/g, ' ');
      for (const [word, fire] of CHEATS) {
        if (!t.includes(word)) continue;
        if (word === lastWord && Date.now() - lastAt < 4000) continue;   // once, not on every keystroke
        lastWord = word; lastAt = Date.now(); fire();
      }
    };
    const reset = () => { lastWord = ''; };
    ta.addEventListener('input', check);
    ta.addEventListener('blur', reset);

    return () => {
      row.remove();
      if (openBtn) openBtn.removeEventListener('click', onOpen);
      ta.removeEventListener('input', check);
      ta.removeEventListener('blur', reset);
      delete dlg.dataset.paper;
      document.querySelectorAll('.w-peek').forEach(e => e.remove());
    };
  }

  /* ---------- on / off ---------- */

  let parts = [], active = false;
  function apply() {
    const want = isOn();
    if (want === active) return;
    active = want;
    if (want) { root.classList.add('winter'); parts = [snow(), garland(), hat(), advent(), juice(), notes()]; }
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
