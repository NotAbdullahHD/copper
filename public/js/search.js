/* Copper's own results page. It is a tab like any other — the tab strip and the address bar stay
   where they are — but the document is drawn by Copper from the Lite worker's JSON instead of
   being somebody else's results page in a frame. That is why every engine answers here: Google
   and DuckDuckGo hand a framed page a captcha wall, but the worker asks them directly and the
   hits arrive as data. The engine is chosen in settings; this page only reports which one answered
   and when a different one had to fill in.
   The page has four tabs (All, Images, Videos, News), a SafeSearch picker, a knowledge panel from
   DuckDuckGo's Instant Answer API and a picture viewer. The page lives in an iframe srcdoc, so it
   cannot read Copper's stylesheet: theme() reads the CSS variables from the parent page and bakes
   them into the frame, and a MutationObserver redraws the frame when the theme changes. Clicks that
   open a page post copperOpen to the parent, which opens it through Copper's proxy. */
(function(){
  const NAME={ddg:'DuckDuckGo',bing:'Bing',brave:'Brave',google:'Google'};
  const SEARCH=(typeof SE!=='undefined'&&SE)||{ddg:'https://duckduckgo.com/html/?q=',bing:'https://www.bing.com/search?q=',brave:'https://search.brave.com/search?q=',google:'https://www.google.com/search?q='};
  const base=()=>window.COPPER_LITE?String(window.COPPER_LITE).replace(/\/$/,''):'';
  const engine=()=>store.get('search','bing');
  const hostOf=u=>{try{return new URL(u).hostname.replace(/^www\./,'')}catch{return String(u||'')}};
  const hostFull=u=>{try{return new URL(u).hostname}catch{return hostOf(u)}};
  const SAFE=['off','moderate','strict'];

  /* ---------- text: decode HTML entities first, then escape for HTML ---------- */
  const NAMED={amp:'&',lt:'<',gt:'>',quot:'"',apos:"'",nbsp:' ',rsquo:'\u2019',lsquo:'\u2018',ldquo:'\u201c',rdquo:'\u201d',hellip:'\u2026',mdash:'\u2014',ndash:'\u2013',middot:'\u00b7',copy:'\u00a9',reg:'\u00ae',trade:'\u2122',laquo:'\u00ab',raquo:'\u00bb'};
  function dec(s){
    let t=String(s==null?'':s);
    for(let i=0;i<3;i++){
      const n=t.replace(/&#x([0-9a-f]+);/gi,(m,h)=>{const x=parseInt(h,16);return x>0&&x<0x110000?String.fromCodePoint(x):m})
        .replace(/&#(\d+);/g,(m,d)=>{const x=+d;return x>0&&x<0x110000?String.fromCodePoint(x):m})
        .replace(/&([a-z][a-z0-9]*);/gi,(m,n)=>{const v=NAMED[n.toLowerCase()];return v!==undefined?v:m});
      if(n===t)break;t=n;
    }
    return t;
  }
  const esc=s=>String(s==null?'':s).replace(/[&<>"']/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
  const tx=s=>esc(dec(s).replace(/\s+/g,' ').trim());
  const clean=s=>dec(s).replace(/\s+/g,' ').trim();

  /* ---------- theme: read Copper's variables, never hardcode a surface ---------- */
  const hex=s=>{const m=/^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(String(s||'').trim());if(!m)return null;let h=m[1];if(h.length===3)h=h.split('').map(x=>x+x).join('');return [parseInt(h.slice(0,2),16),parseInt(h.slice(2,4),16),parseInt(h.slice(4,6),16)]};
  const lum=rgb=>{if(!rgb)return 0;const f=v=>{v/=255;return v<=.03928?v/12.92:Math.pow((v+.055)/1.055,2.4)};return .2126*f(rgb[0])+.7152*f(rgb[1])+.0722*f(rgb[2])};
  function theme(){
    const cs=getComputedStyle(document.documentElement),v=(n,f)=>{const x=cs.getPropertyValue(n).trim();return x||f};
    const bg=v('--bg-main',v('--bg','#0c0b0a')),accent=v('--accent','#c98b5f');
    const light=lum(hex(bg))>.45;
    return {bg,accent,light,ink:lum(hex(accent))>.4?'#17120e':'#ffffff',
      surface:v('--bg-card',v('--surface','#171412')),line:v('--border-main',v('--line','#292524')),
      text:v('--text-main',v('--text','#e9e4de')),muted:v('--text-dim',v('--muted','#8b8178'))};
  }

  /* ---------- state ---------- */
  const S={q:'',tab:'all',ss:'moderate',web:null,images:[],videos:[],news:[],newsLoaded:false,newsBusy:false,ia:null,err:'',loading:true,scroll:0};
  const imgProxy=u=>u&&base()?base()+'/search?type=img&u='+encodeURIComponent(u):(u||'');

  async function ask(q,type,ss){
    if(!base())throw new Error('no Lite worker is set, so Copper cannot ask an engine');
    const r=await fetch(base()+'/search?format=json&type='+encodeURIComponent(type)+'&q='+encodeURIComponent(q)+'&e='+encodeURIComponent(engine())+'&ss='+encodeURIComponent(ss||'moderate'),{cache:'no-store'});
    if(!/json/i.test(r.headers.get('content-type')||''))throw new Error('this Lite worker is older than its /search route');
    const j=await r.json();
    if(!r.ok||j.error)throw new Error(j.error||('search '+r.status));
    return j;
  }

  /* ---------- small html pieces ---------- */
  const fav=u=>`<img class="fav" src="https://www.google.com/s2/favicons?domain=${encodeURIComponent(hostFull(u))}&sz=32" alt="" data-l="${esc((hostOf(u)||'?').charAt(0).toUpperCase())}" loading="lazy" referrerpolicy="no-referrer">`;
  function crumb(u,maxSeg){
    try{
      const x=new URL(u),host=x.hostname.replace(/^www\./,'');
      const segs=x.pathname.split('/').filter(Boolean).slice(0,maxSeg||3).map(s=>{try{return decodeURIComponent(s)}catch{return s}});
      const one=[host,...segs].join(' › ');
      return one.length>84?one.slice(0,82)+'…':one;
    }catch{return String(u||'')}
  }
  function timeAgo(s){
    const t=Date.parse(s);if(!t)return '';
    const d=Math.max(0,Date.now()-t),m=Math.round(d/6e4),h=Math.round(d/36e5),dd=Math.round(d/864e5);
    if(m<60)return m<=1?'just now':m+'m ago';
    if(h<24)return h+'h ago';
    if(dd<30)return dd+'d ago';
    return new Date(t).toLocaleDateString(undefined,{month:'short',day:'numeric',year:'numeric'});
  }
  const loadingBlock=what=>`<div class="loadbox"><span class="sp"></span><span>Searching ${esc(what)}…</span><div class="skel"></div><div class="skel s2"></div><div class="skel s3"></div></div>`;

  /* ---------- header: search bar, category tabs, meta + SafeSearch ---------- */
  function head(q){
    const w=S.web,rows=(w&&w.results)||[];
    const active=(w&&w.engine)||engine();
    const srcTitle=(w&&w.sources&&w.sources.length>1)?w.sources.map(e=>NAME[e]||e).join(' · '):(NAME[active]||active);
    let count;
    if(S.loading&&!w)count='<b>…</b> searching';
    else if(S.tab==='all')count=`<b>${rows.length}</b> result${rows.length===1?'':'s'}`;
    else if(S.tab==='images')count=`<b>${S.images.length}</b> image${S.images.length===1?'':'s'}`;
    else if(S.tab==='videos')count=`<b>${S.videos.length}</b> video${S.videos.length===1?'':'s'}`;
    else count=S.newsLoaded?`<b>${S.news.length}</b> stor${S.news.length===1?'y':'ies'}`:'<b>…</b> loading';
    const note=w&&w.note?`<span class="note" title="${esc(dec(w.note))}">${tx(w.note)}</span>`:'';
    const tabs=[['all','All'],['images','Images'],['videos','Videos'],['news','News']]
      .map(([k,l])=>`<button class="tab${S.tab===k?' on':''}" data-tab="${k}" type="button">${l}</button>`).join('');
    const opts=SAFE.map(k=>`<option value="${k}"${S.ss===k?' selected':''}>${k.charAt(0).toUpperCase()+k.slice(1)}</option>`).join('');
    return `<header class="top"><div class="in-top">
<form class="sbar" id="sf" autocomplete="off"><svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>
<input id="q" name="q" value="${esc(q)}" placeholder="Search the web" aria-label="Search" spellcheck="false">
<button type="button" class="clr${q?' on':''}" id="clr" title="Clear search" aria-label="Clear search">×</button>
<button type="submit" class="go">Search</button></form>
<div class="tabsbar"><nav class="tabs" aria-label="Search categories">${tabs}</nav>
<div class="meta">${note}<span class="cnt">${count}</span><span class="src" title="${esc(srcTitle)}">${tx(NAME[active]||active)}</span>
<label class="ss"><span>SafeSearch</span><select id="ss" aria-label="SafeSearch">${opts}</select></label></div></div>
</div></header>`;
  }

  /* ---------- All tab ---------- */
  function resRow(r,top){
    const sl=(r.sitelinks&&r.sitelinks.length)
      ?`<div class="sl">${r.sitelinks.map(s=>`<a href="${esc(s.url)}" data-open="${esc(s.url)}" rel="noopener"><b>${tx(s.title)}</b>${s.snippet?`<span>${tx(s.snippet)}</span>`:''}</a>`).join('')}</div>`:'';
    return `<div class="${top?'rcard':'res'}"><a class="rmain" href="${esc(r.url)}" data-open="${esc(r.url)}" rel="noopener">
      <span class="rline">${fav(r.url)}<span class="crumb">${esc(crumb(r.url,top?4:3))}</span></span>
      <span class="rtitle${top?'':' sm'}">${tx(r.title)}</span>
      ${r.snippet?`<span class="snippet">${tx(r.snippet)}</span>`:''}</a>${sl}</div>`;
  }
  function vcard(v,cls){
    return `<button type="button" class="${cls}" data-open="${esc(v.url)}" title="${esc(clean(v.title||''))}">
      <span class="pv"><img src="${esc(v.thumb||'')}" alt="" loading="lazy" referrerpolicy="no-referrer">${v.duration?`<span class="dur">${tx(v.duration)}</span>`:''}<span class="play" aria-hidden="true"></span></span>
      <b>${tx(v.title||v.url)}</b><small>${tx(v.site||hostOf(v.url))}${v.author?' · '+tx(v.author):''}</small></button>`;
  }
  function strip(){
    const im=S.images.slice(0,8),vi=S.videos.slice(0,5);
    if(!im.length&&!vi.length)return '';
    let h='<section class="strip">';
    if(im.length){
      h+=`<div class="sh"><h2>Images</h2><button type="button" data-tab="images">View all →</button></div><div class="thumbs">`
        +im.map(x=>`<button type="button" class="ith" data-img="${esc(imgProxy(x.url))}" data-fb="${esc(x.url)}" data-title="${esc(clean(x.title||''))}" data-page="${esc(x.page||'')}" title="${esc(clean(x.title||x.site||''))}"><img src="${esc(x.thumb||x.url)}" alt="${esc(clean(x.title||''))}" loading="lazy" referrerpolicy="no-referrer"></button>`).join('')+'</div>';
    }
    if(vi.length){
      h+=`<div class="sh"><h2>Videos</h2><button type="button" data-tab="videos">View all →</button></div><div class="thumbs">`
        +vi.map(v=>vcard(v,'vth')).join('')+'</div>';
    }
    return h+'</section>';
  }
  function relatedBox(){
    const rel=((S.ia&&S.ia.related)||[]).filter(x=>x.text&&x.text.length>2);
    if(!rel.length)return '';
    return `<section class="relbox"><h3>Related searches</h3><div class="rchips">${rel.slice(0,8).map(x=>`<button type="button" class="rchip" data-q="${esc(x.text)}"><span class="ra">↗</span>${tx(x.text)}</button>`).join('')}</div></section>`;
  }
  function allTab(){
    const q=S.q,w=S.web,rows=(w&&w.results)||[];
    if(S.loading&&!w)return loadingBlock('the web');
    if(!w){
      const real=(SEARCH[engine()]||SEARCH.bing)+encodeURIComponent(q);
      return `<div class="empty"><b>Copper could not ask the engine this time.</b><p>${tx(S.err||'')}</p>
        <p><a class="btn" href="${esc(real)}" data-raw="${esc(real)}" rel="noopener">Open this search on ${tx(NAME[engine()]||engine())} ↗</a></p></div>`+relatedBox();
    }
    if(!rows.length){
      const why=(w.tried||[]).map(x=>(NAME[x.e]||x.e)+': '+x.why).join(' · ');
      return `<div class="empty"><b>Nothing came back.</b><p>${tx(why||'Try another word or a shorter phrase.')}</p></div>`+relatedBox();
    }
    return resRow(rows[0],true)+strip()+rows.slice(1).map(r=>resRow(r,false)).join('')+relatedBox();
  }

  /* ---------- Images, Videos, News tabs ---------- */
  function imagesTab(){
    if(S.loading&&!S.images.length)return loadingBlock('images');
    if(!S.images.length)return `<div class="empty"><b>No images came back.</b><p>Try another word, or set SafeSearch to Moderate.</p></div>`;
    return `<div class="mason">`+S.images.map(x=>`<button type="button" class="icard" data-img="${esc(imgProxy(x.url))}" data-fb="${esc(x.url)}" data-title="${esc(clean(x.title||''))}" data-page="${esc(x.page||'')}">
      <img src="${esc(x.thumb||x.url)}" alt="${esc(clean(x.title||''))}" loading="lazy" referrerpolicy="no-referrer">
      <span class="ic-meta"><b>${tx(x.title||x.site||'image')}</b><small>${tx(x.site||hostOf(x.page||x.url))}</small></span></button>`).join('')+'</div>';
  }
  function videosTab(){
    if(S.loading&&!S.videos.length)return loadingBlock('videos');
    if(!S.videos.length)return `<div class="empty"><b>No videos came back.</b><p>Try another word, or set SafeSearch to Moderate.</p></div>`;
    return `<div class="vgrid">`+S.videos.map(v=>vcard(v,'vcard')).join('')+`</div>`;
  }
  function newsTab(){
    if(S.newsBusy||!S.newsLoaded)return loadingBlock('stories');
    if(!S.news.length)return `<div class="empty"><b>No stories came back.</b><p>Try another word.</p></div>`;
    return `<div class="nlist">`+S.news.map(n=>`<a class="nitem" href="${esc(n.url)}" data-open="${esc(n.url)}" rel="noopener">
      ${n.image?`<img class="nimg" src="${esc(n.image)}" alt="" loading="lazy" referrerpolicy="no-referrer">`:''}
      <span class="nb"><span class="nsrc">${fav(n.url)}${tx(n.source||hostOf(n.url))}${n.time?' · '+esc(timeAgo(n.time)):''}</span>
      <span class="ntt">${tx(n.title)}</span>${n.snippet?`<span class="nsnip">${tx(n.snippet)}</span>`:''}</span></a>`).join('')+`</div>`;
  }

  /* ---------- knowledge panel ---------- */
  function panel(){
    const ia=S.ia;
    if(!ia)return '';
    const has=ia.abstract||ia.answer||(ia.infobox&&ia.infobox.length)||ia.image;
    if(!has)return '';
    const img=ia.image?`<img class="kimg" src="${esc(imgProxy(ia.image))}" data-fb="${esc(ia.image)}" alt="" referrerpolicy="no-referrer" loading="lazy">`:'';
    const facts=(ia.infobox&&ia.infobox.length)?`<table class="facts">`+ia.infobox.map(f=>`<tr><th>${tx(f.label)}</th><td>${tx(f.value.replace(/\s*\([^)]*\)\s*$/,''))}</td></tr>`).join('')+`</table>`:'';
    const body=ia.answer?`<p class="ans">${tx(ia.answer)}</p>`:(ia.abstract?`<p>${tx(ia.abstract)}</p>`:'');
    const src=ia.source?`<div class="ksrc">from ${tx(ia.source)}</div>`:'';
    const btn=ia.url?`<a class="btn pri" href="${esc(ia.url)}" data-open="${esc(ia.url)}" rel="noopener">Open site ↗</a>`:'';
    return `<aside class="side"><details class="kp" open><summary>Knowledge panel</summary>
      <h2>${tx(ia.heading||S.q)}</h2>${src}${img}${body}${facts}${btn}</details></aside>`;
  }

  /* ---------- modal + styles + iframe script ---------- */
  const modalHtml=`<div class="mod" id="mod" role="dialog" aria-modal="true" aria-label="Image preview"><div class="mbox">
    <img id="mim" class="mimg" alt="" referrerpolicy="no-referrer">
    <div class="mbar"><span class="mtxt" id="mttl"></span>
    <a class="btn pri" id="mopen" href="#" data-open="" rel="noopener">Open Image ↗</a>
    <a class="btn" id="msite" href="#" data-open="" rel="noopener">Visit Site ↗</a>
    <button type="button" class="btn" id="mclose">Close</button></div></div></div>`;

  const FRAME_JS=`(function(){
  var P=function(m){parent.postMessage({sr:m},'*')};
  function $(s){return document.querySelector(s)}
  var input=$('#q'),clr=$('#clr');
  function syncClr(){if(clr)clr.classList.toggle('on',!!input.value)}
  if(input)input.addEventListener('input',syncClr);
  if(clr)clr.addEventListener('click',function(){input.value='';syncClr();input.focus()});
  var sf=$('#sf');if(sf)sf.addEventListener('submit',function(e){e.preventDefault();var v=input.value.trim();if(v)P({type:'query',q:v})});
  var ss=$('#ss');if(ss)ss.addEventListener('change',function(e){P({type:'ss',v:e.target.value})});
  var mod=$('#mod');
  function openModal(src,fb,title,page){
    if(!mod)return;
    var im=$('#mim');im.src=src;im.setAttribute('data-fb',fb||'');delete im.dataset.tried;im.alt=title||'';
    $('#mttl').textContent=title||'';
    $('#mopen').setAttribute('data-open',fb||src);
    var v=$('#msite');if(page){v.setAttribute('data-open',page);v.hidden=false}else v.hidden=true;
    mod.classList.add('on');
  }
  function closeModal(){if(mod)mod.classList.remove('on')}
  document.addEventListener('click',function(e){
    var el=e.target;
    var t=el.closest&&el.closest('[data-tab]');if(t){e.preventDefault();P({type:'tab',tab:t.getAttribute('data-tab')});return}
    var q=el.closest&&el.closest('[data-q]');if(q){e.preventDefault();P({type:'query',q:q.getAttribute('data-q')});return}
    var im=el.closest&&el.closest('[data-img]');if(im){e.preventDefault();openModal(im.getAttribute('data-img'),im.getAttribute('data-fb'),im.getAttribute('data-title'),im.getAttribute('data-page'));return}
    if(el.id==='mclose'||el.id==='mod'){closeModal();return}
    var o=el.closest&&el.closest('[data-open]');if(o){e.preventDefault();var u=o.getAttribute('data-open');if(/^https?:/.test(u))parent.postMessage({copperOpen:u},'*');return}
    var r=el.closest&&el.closest('[data-raw]');if(r){e.preventDefault();parent.postMessage({copperRaw:r.getAttribute('data-raw')},'*');return}
  });
  document.addEventListener('keydown',function(e){if(e.key==='Escape'){if(mod&&mod.classList.contains('on')){closeModal();return}parent.postMessage({copperHome:1},'*')}});
  document.addEventListener('error',function(e){
    var el=e.target;if(!el||el.tagName!=='IMG')return;
    if(el.dataset.fb&&!el.dataset.tried){el.dataset.tried='1';el.src=el.dataset.fb;return}
    if(el.classList.contains('fav')){var s=document.createElement('span');s.className='fav fb';s.textContent=el.getAttribute('data-l')||'?';el.replaceWith(s)}
  },true);
  window.scrollTo(0,__SCROLLY__);
})();`;

  function styles(c){
    return `:root{color-scheme:${c.light?'light':'dark'};--bg:${c.bg};--surface:${c.surface};--line:${c.line};--text:${c.text};--muted:${c.muted};--accent:${c.accent};--ink:${c.ink};
  --hover:color-mix(in srgb,var(--text) 6%,var(--bg));--card:color-mix(in srgb,var(--surface) 86%,var(--bg));--accent-soft:color-mix(in srgb,var(--accent) 16%,var(--surface));--scrim:color-mix(in srgb,var(--bg) 80%,transparent)}
*{box-sizing:border-box}
html,body{margin:0;background:var(--bg);color:var(--text)}
body{font:15px/1.55 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;-webkit-font-smoothing:antialiased;min-height:100vh}
button,select,input{font:inherit;color:inherit}button{cursor:pointer}a{color:inherit}
:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
.top{position:sticky;top:0;z-index:5;background:var(--scrim);backdrop-filter:blur(10px);border-bottom:1px solid var(--line);padding:14px clamp(20px,3vw,36px) 0}
.sbar{display:flex;align-items:center;gap:8px;background:var(--surface);border:1px solid var(--line);border-radius:999px;padding:0 8px 0 16px;height:46px;max-width:820px;transition:border-color .15s,box-shadow .15s}
.sbar:focus-within{border-color:var(--accent);box-shadow:0 0 0 3px color-mix(in srgb,var(--accent) 22%,transparent)}
.sbar .ico{flex:none;width:18px;height:18px;color:var(--muted)}
.sbar input{flex:1;min-width:0;background:none;border:0;outline:0;height:100%;font-size:16px;color:var(--text)}
.sbar input::placeholder{color:var(--muted)}
.clr{flex:none;width:26px;height:26px;border-radius:50%;display:none;place-items:center;font-size:17px;line-height:1;color:var(--muted);background:transparent;border:0;padding:0}
.clr.on{display:grid}.clr:hover{background:var(--hover);color:var(--text)}
.go{flex:none;height:34px;padding:0 18px;border-radius:999px;background:var(--accent);color:var(--ink);font-weight:650;font-size:14px;border:0}
.go:hover{filter:brightness(1.05)}
.tabsbar{display:flex;align-items:center;justify-content:space-between;gap:8px 16px;flex-wrap:wrap;margin-top:5px}
.tabs{display:flex;gap:2px}
.tab{position:relative;background:none;border:0;padding:9px 12px 11px;color:var(--muted);font-size:14px;font-weight:500;border-radius:8px 8px 0 0}
.tab:hover{color:var(--text);background:var(--hover)}
.tab.on{color:var(--text);font-weight:650}
.tab.on::after{content:"";position:absolute;left:10px;right:10px;bottom:0;height:3px;border-radius:3px 3px 0 0;background:var(--accent)}
.meta{display:flex;align-items:center;gap:10px;font-size:12px;color:var(--muted);padding-bottom:6px;flex-wrap:wrap;min-width:0}
.meta .cnt{white-space:nowrap}.meta b{color:var(--text);font-weight:600}
.meta .src{padding:1px 8px;border:1px solid var(--line);border-radius:999px;background:var(--surface);white-space:nowrap}
.meta .note{font-size:11.5px;opacity:.85;max-width:300px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.ss{display:inline-flex;align-items:center;gap:6px;white-space:nowrap}
.ss select{background:var(--surface);border:1px solid var(--line);border-radius:7px;height:26px;padding:0 6px;font-size:12px;color:var(--text);outline:0}
.ss select:focus{border-color:var(--accent)}
.wrap{width:100%;padding:22px clamp(20px,3vw,36px) 72px;display:grid;grid-template-columns:minmax(0,65fr) minmax(0,35fr);gap:clamp(20px,3vw,40px);align-items:start}
.wrap.single{grid-template-columns:minmax(0,1fr)}
.wrap.single .side{display:none}
.col{min-width:0}
.fav{width:18px;height:18px;border-radius:5px;flex:none;object-fit:contain;background:var(--surface)}
.fav.fb{display:inline-grid;place-items:center;background:var(--accent-soft);color:var(--text);font-size:10px;font-weight:700}
.rline{display:flex;align-items:center;gap:8px;min-width:0;font-size:12.5px;color:var(--muted);margin-bottom:3px}
.crumb{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.rmain{display:block;text-decoration:none;color:inherit}
.rtitle{display:block;font-size:19px;font-weight:650;line-height:1.32;color:var(--text)}
.rtitle.sm{font-size:17px;font-weight:620}
.rmain:hover .rtitle{text-decoration:underline;text-decoration-color:var(--accent);text-decoration-thickness:2px;text-underline-offset:3px}
.snippet{display:block;font-size:14px;color:var(--muted);margin-top:2px}
.rcard{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:16px 18px 14px;margin-bottom:18px;transition:border-color .15s}
.rcard:hover{border-color:var(--accent)}
.res{padding:11px 12px;border-radius:12px;margin:0 -12px 2px}
.res:hover{background:var(--hover)}
.sl{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:6px 14px;margin-top:12px;padding-top:12px;border-top:1px solid var(--line)}
.sl a{display:block;padding:8px 10px;border-radius:9px;text-decoration:none;min-width:0}
.sl a:hover{background:var(--hover)}
.sl b{display:block;font-size:13.5px;font-weight:600;color:var(--text);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.sl span{display:block;font-size:12px;color:var(--muted);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;margin-top:1px}
.strip{margin:2px 0 20px}
.sh{display:flex;align-items:center;justify-content:space-between;margin:0 0 8px}
.sh h2{font-size:14px;font-weight:650;margin:0}
.sh button{background:none;border:0;color:var(--text);font-size:12.5px;padding:2px 6px;border-radius:6px;text-decoration:underline;text-decoration-color:var(--accent);text-underline-offset:3px}
.sh button:hover{background:var(--hover)}
.thumbs{display:flex;gap:10px;overflow-x:auto;padding-bottom:6px;margin-bottom:6px;scrollbar-width:thin}
.ith{flex:none;width:150px;height:100px;border-radius:10px;overflow:hidden;border:1px solid var(--line);background:var(--surface);padding:0}
.ith img{width:100%;height:100%;object-fit:cover;display:block}
.ith:hover{border-color:var(--accent)}
.vth{flex:none;width:200px;text-align:left;background:none;border:0;padding:0}
.vth .pv{position:relative;display:block;width:100%;height:112px;border-radius:10px;overflow:hidden;border:1px solid var(--line);background:var(--surface)}
.pv img{width:100%;height:100%;object-fit:cover;display:block}
.vth:hover .pv,.vcard:hover .pv{border-color:var(--accent)}
.dur{position:absolute;right:6px;bottom:6px;background:var(--scrim);color:var(--text);font-size:11px;font-weight:600;padding:1px 5px;border-radius:4px}
.play{position:absolute;left:50%;top:50%;width:34px;height:34px;margin:-17px 0 0 -17px;border-radius:50%;background:var(--scrim);border:1px solid var(--line)}
.play::after{content:"";position:absolute;left:13px;top:10px;border-style:solid;border-width:7px 0 7px 11px;border-color:transparent transparent transparent var(--text)}
.vth b{display:block;font-size:13px;font-weight:600;margin-top:6px;color:var(--text);line-height:1.3;overflow:hidden;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical}
.vth small{display:block;font-size:11.5px;color:var(--muted);margin-top:2px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.mason{column-width:236px;column-gap:12px}
.icard{break-inside:avoid;margin:0 0 12px;border-radius:12px;overflow:hidden;border:1px solid var(--line);background:var(--card);display:block;width:100%;padding:0;text-align:left}
.icard:hover{border-color:var(--accent)}
.icard img{display:block;width:100%;height:auto;min-height:60px;background:var(--surface)}
.ic-meta{display:block;padding:8px 10px}
.ic-meta b{display:block;font-size:12.5px;font-weight:600;line-height:1.3;overflow:hidden;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical}
.ic-meta small{display:block;font-size:11.5px;color:var(--muted);margin-top:3px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.vgrid{display:grid;grid-template-columns:repeat(auto-fill,minmax(240px,1fr));gap:18px 16px}
.vcard{text-align:left;background:none;border:0;padding:0;min-width:0}
.vcard .pv{position:relative;display:block;width:100%;aspect-ratio:16/9;height:auto;border-radius:11px;overflow:hidden;border:1px solid var(--line);background:var(--surface)}
.vcard b{display:block;font-size:14px;font-weight:620;margin-top:8px;color:var(--text);line-height:1.35;overflow:hidden;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical}
.vcard small{display:block;font-size:12px;color:var(--muted);margin-top:3px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.nlist{display:flex;flex-direction:column;gap:10px;max-width:860px}
.nitem{display:flex;gap:14px;padding:12px;border:1px solid var(--line);border-radius:13px;background:var(--card);text-decoration:none}
.nitem:hover{border-color:var(--accent)}
.nimg{width:150px;height:96px;border-radius:9px;object-fit:cover;flex:none;background:var(--surface)}
.nb{min-width:0;display:block}
.nsrc{display:flex;align-items:center;gap:6px;font-size:12px;color:var(--muted)}
.nsrc .fav{width:15px;height:15px;border-radius:4px}
.ntt{display:block;font-size:15.5px;font-weight:650;margin:3px 0 4px;line-height:1.32;color:var(--text)}
.nitem:hover .ntt{text-decoration:underline;text-decoration-color:var(--accent);text-decoration-thickness:2px;text-underline-offset:3px}
.nsnip{display:block;font-size:13px;color:var(--muted);line-height:1.45;overflow:hidden;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical}
.relbox{margin-top:22px}
.relbox h3{font-size:13px;font-weight:650;color:var(--muted);text-transform:uppercase;letter-spacing:.04em;margin:0 0 10px}
.rchips{display:flex;flex-wrap:wrap;gap:8px}
.rchip{display:inline-flex;align-items:center;gap:6px;padding:8px 13px;border-radius:999px;border:1px solid var(--line);background:var(--card);font-size:13px;color:var(--text);text-align:left}
.rchip:hover{border-color:var(--accent);background:var(--hover)}
.rchip .ra{color:var(--accent);font-size:11px}
.side .kp{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:16px 18px;position:sticky;top:132px}
.kp summary{display:none}
.kp h2{font-size:18px;font-weight:650;margin:0 0 2px;line-height:1.3}
.ksrc{font-size:12px;color:var(--muted);margin-bottom:10px}
.kp .kimg{width:100%;max-height:190px;object-fit:cover;border-radius:10px;margin:0 0 10px;display:block;background:var(--surface);border:1px solid var(--line)}
.kp p{font-size:13.5px;color:var(--text);margin:0 0 10px}
.kp p.ans{font-size:14px;font-weight:600}
.kp .facts{width:100%;border-collapse:collapse;margin:4px 0 12px;font-size:12.5px}
.kp .facts th{text-align:left;color:var(--muted);font-weight:500;padding:5px 8px 5px 0;vertical-align:top;width:38%}
.kp .facts td{padding:5px 0;vertical-align:top}
.kp .facts tr+tr th,.kp .facts tr+tr td{border-top:1px solid var(--line)}
.btn{display:inline-flex;align-items:center;gap:6px;height:36px;padding:0 14px;border-radius:9px;font-size:13px;font-weight:600;text-decoration:none;border:1px solid var(--line);background:var(--bg);color:var(--text);white-space:nowrap}
.btn:hover{border-color:var(--accent)}
.btn.pri{background:var(--accent);color:var(--ink);border-color:var(--accent)}
.btn[hidden]{display:none}
.loadbox{display:flex;flex-direction:column;align-items:flex-start;gap:10px;padding:8px 0;color:var(--muted);font-size:13px}
.loadbox>span:first-child{display:inline-block}
.sp{width:16px;height:16px;border:2px solid var(--line);border-top-color:var(--accent);border-radius:50%;animation:spin .8s linear infinite;display:inline-block;vertical-align:-3px;margin-right:8px}
@keyframes spin{to{transform:rotate(360deg)}}
.skel{height:14px;width:100%;max-width:620px;border-radius:6px;background:var(--hover);animation:pulse 1.2s ease-in-out infinite}
.skel.s2{max-width:480px;animation-delay:.15s}.skel.s3{max-width:560px;animation-delay:.3s}
@keyframes pulse{50%{opacity:.45}}
.empty{padding:24px 4px;color:var(--muted);max-width:620px}
.empty b{color:var(--text);font-size:16px;display:block;margin-bottom:6px}
.empty p{margin:0 0 10px;font-size:13.5px}
.mod{position:fixed;inset:0;z-index:20;display:none;place-items:center;background:var(--scrim);backdrop-filter:blur(6px);padding:20px}
.mod.on{display:grid}
.mbox{background:var(--surface);border:1px solid var(--line);border-radius:16px;max-width:min(980px,94vw);max-height:92vh;overflow:auto;display:flex;flex-direction:column;box-shadow:0 18px 50px color-mix(in srgb,var(--bg) 70%,transparent)}
.mimg{display:block;max-width:100%;max-height:64vh;object-fit:contain;background:var(--bg);margin:0 auto}
.mbar{display:flex;align-items:center;gap:10px;padding:12px 14px;flex-wrap:wrap}
.mbar .mtxt{flex:1;min-width:140px;font-size:13px;color:var(--muted);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
@media(max-width:980px){
  .wrap{grid-template-columns:minmax(0,1fr);padding-top:18px}
  .side .kp{position:static;margin-bottom:18px;padding:14px 16px}
  .kp summary{display:flex;align-items:center;cursor:pointer;font-weight:650;font-size:14px;list-style:none}
  .kp summary::-webkit-details-marker{display:none}
  .kp summary::after{content:"+";margin-left:auto;color:var(--muted)}
  .kp[open] summary::after{content:"−"}
}
@media(max-width:620px){
  .go{padding:0 14px}
  .nitem{flex-direction:column}
  .nimg{width:100%;height:160px}
  .meta .note{max-width:100%;order:5;flex-basis:100%}
  .sl{grid-template-columns:1fr}
}
@media(prefers-reduced-motion:reduce){.sp,.skel{animation:none}}`;
  }

  function shell(title,c,body,scroll){
    const js=FRAME_JS.replace('__SCROLLY__',String(Number(scroll)||0));
    return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title>
<style>${styles(c)}</style></head><body>
${body}
<script>${js}</script>
</body></html>`;
  }

  function page(){
    const c=theme(),q=S.q;
    const side=S.tab==='all'?panel():'';
    let main;
    if(S.tab==='images')main=imagesTab();
    else if(S.tab==='videos')main=videosTab();
    else if(S.tab==='news')main=newsTab();
    else main=allTab();
    const body=head(q)+`<main class="wrap${side?'':' single'}"><section class="col maincol">${main}</section>${side}</main>`+modalHtml;
    return shell('search · '+q,c,body,S.scroll);
  }

  function paint(t,keep){
    if(!t||!t.f)return;
    if(keep){try{S.scroll=t.f.contentWindow.scrollY||0}catch{S.scroll=0}}else S.scroll=0;
    t.f.srcdoc=page();
  }

  async function pull(t,q,ss){
    const jobs=[ask(q,'web',ss).catch(e=>({__err:e})),ask(q,'images',ss).catch(()=>null),ask(q,'videos',ss).catch(()=>null),ask(q,'ia',ss).catch(()=>null)];
    const [w,im,vi,ia]=await Promise.all(jobs);
    if(t.q!==q||S.ss!==ss)return;
    if(w&&w.__err){S.web=null;S.err=String(w.__err.message||w.__err)}else{S.web=w;S.err=''}
    S.images=(im&&im.images)||[];S.videos=(vi&&vi.videos)||[];S.ia=(ia&&ia.ia)||null;
    S.loading=false;
    paint(t);
  }
  async function pullNews(t,q){
    S.newsBusy=true;paint(t);
    let j=null;try{j=await ask(q,'news',S.ss)}catch{}
    if(t.q!==q)return;
    S.news=(j&&j.news)||[];S.newsLoaded=true;S.newsBusy=false;
    paint(t);
  }

  /* the tab asks for this: draw the skeleton now, then the hits when the worker answers */
  window.srDraw=async function(t,q){
    S.q=q;S.tab='all';S.scroll=0;
    const saved=store.get('safesearch','moderate');S.ss=SAFE.includes(saved)?saved:'moderate';
    S.web=null;S.images=[];S.videos=[];S.news=[];S.newsLoaded=false;S.newsBusy=false;S.ia=null;S.err='';S.loading=true;
    paint(t);
    try{await pull(t,q,S.ss)}
    catch(err){if(t.q===q){S.loading=false;S.err=String(err&&err.message||err);paint(t)}}
  };

  /* controls inside the frame: tab switches, SafeSearch, a new query from its own box */
  addEventListener('message',e=>{
    const d=e.data&&e.data.sr;if(!d)return;
    const t=tabs.find(x=>x.f&&x.f.contentWindow===e.source&&x.q);if(!t)return;
    const q=t.q;
    if(d.type==='tab'){
      const tab=d.tab;if(!['all','images','videos','news'].includes(tab))return;
      S.tab=tab;
      if(tab==='news'&&!S.newsLoaded&&!S.newsBusy){pullNews(t,q);return}
      paint(t);
    }else if(d.type==='ss'){
      const v=d.v;if(!SAFE.includes(v)||v===S.ss)return;
      S.ss=v;store.set('safesearch',v);
      S.loading=true;paint(t);
      pull(t,q,v);
    }else if(d.type==='query'){
      const v=String(d.q||'').trim();if(!v)return;
      if(v===q){S.tab='all';paint(t);return}
      if(typeof load==='function'&&typeof SEARCH_MARK!=='undefined')load(t,SEARCH_MARK+encodeURIComponent(v));
    }
  });

  /* a theme change in Copper redraws the open search tab in the new colours */
  try{
    new MutationObserver(()=>{
      const t=tabs.find(x=>x.q&&x.f);if(!t||t!==tabs[act]||t.q!==S.q)return;
      paint(t,true);
    }).observe(document.documentElement,{attributes:true,attributeFilter:['data-theme','style']});
  }catch{}

  /* the home bar calls this */
  window.srOpen=q=>{
    q=String(q||'').trim();if(!q)return;
    if(typeof openSearchTab==='function')openSearchTab(q);
    else newTab((SEARCH[engine()]||SEARCH.bing)+encodeURIComponent(q));
  };
})();
