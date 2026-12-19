/* search, tabs (icons, pins, recent), page viewer */
function normalize(s){s=s.trim();if(!s||/\s/.test(s))return null;
  if(/^https?:\/\//i.test(s))return s;
  if(/^(localhost|[\w-]+(\.[\w-]+)+)(:\d+)?(\/.*)?$/i.test(s))return 'https://'+s;return null}
const SE={ddg:'https://duckduckgo.com/html/?q=',bing:'https://www.bing.com/search?q=',brave:'https://search.brave.com/search?q=',google:'https://www.google.com/search?q='};
const liteOrigin=()=>window.COPPER_LITE?String(window.COPPER_LITE).replace(/\/$/,''):'';
/* A search is a tab like any other, so the tab strip and the address bar stay put; only the
   document inside it is Copper's, drawn from the Lite worker's results. */
const SEARCH_MARK='copper:search?';
const SEARCH_ICON='data:image/svg+xml;utf8,'+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="#c98b5f" stroke-width="2"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>');
const toUrl=s=>normalize(s)||(SE[store.get('search','bing')]||SE.bing)+encodeURIComponent(s.trim());
/* Sites remember the engine that last loaded them: a page that only works on Scramjet should not
   be handed back to Lite on the next visit, and a page Lite opens instantly should not pay for a
   heavy engine again. */
const engmem=()=>store.get('engmem',{})||{};
function engineFor(h){return engmem()[h]||store.get('engine',DEFAULT_ENGINE)}
function rememberEngine(h,e){if(!h||!e||e==='search')return;const m=engmem();m[h]=e;const ks=Object.keys(m);if(ks.length>80)delete m[ks[0]];store.set('engmem',m)}
/* A page that never finished is the one case where retrying the same engine is pointless: the tab
   remembers that and ↻ comes back on the other one instead of waiting out the same silence again. */
const ENG_NAME={auto:'fast',lite:'lite',scramjet:'scramjet',uv:'ultraviolet',direct:'direct',search:'search'};
const otherEngine=e=>(e==='lite'||e==='auto')?'scramjet':'lite';
const MODE_LABEL={auto:'Lite Worker',lite:'Lite Worker',scramjet:'Scramjet',uv:'Ultraviolet',direct:'Direct'};
const FAULT_MODES=['lite','scramjet','uv','direct'];

const tabs=[],frames=$('#frames'),bar=$('#load'),golemSrc=$('#golem').src;let act=-1,hintT;
const favSrc=t=>(t.fixed?golemSrc:t.q?SEARCH_ICON:'https://www.google.com/s2/favicons?domain='+host(t.u)+'&sz=32');
const icon=src=>{const i=new Image();i.src=src;i.alt='';i.onerror=()=>i.remove();return i};
const loaded=()=>tabs.filter(t=>t.f).length;
function showFault(t,f){
  if(!t||!f)return;
  t.fault=f;t.busy=false;t.failed=true;
  if(t===tabs[act]){setReloadIcon(t);frames.classList.remove('busy');paintFault()}
}
function paintFault(){
  const el=$('#fault');if(!el)return;
  const t=tabs[act],f=t&&t.fault;
  if(!t||!f||t.q){el.hidden=true;el.replaceChildren();return}
  el.hidden=false;el.replaceChildren();
  const cur=t.engine==='auto'?'lite':t.engine;
  const card=document.createElement('div');card.className='fault-card';
  const top=document.createElement('div');top.className='fault-top';
  const kicker=document.createElement('span');kicker.className='fault-kicker';kicker.textContent='proxy fault';
  const stage=document.createElement('span');stage.className='fault-stage';stage.textContent=f.stage;
  top.append(kicker,stage);
  const id=document.createElement('div');id.className='fault-id';id.textContent=f.id;
  const h=document.createElement('h2');h.textContent=f.title;
  const p=document.createElement('p');p.className='fault-expl';p.textContent=f.explanation;
  const u=document.createElement('div');u.className='fault-url';u.textContent=f.url||t.u||'';
  const actions=document.createElement('div');actions.className='fault-actions';
  const again=document.createElement('button');again.className='fault-btn pri';again.type='button';again.textContent='Try again';
  again.onclick=()=>{t.pre=cur;t.fault=null;t.failed=false;load(t,t.u)};
  actions.append(again);
  FAULT_MODES.filter(m=>m!==cur&&(typeof canUseEngine!=='function'||canUseEngine(m))).forEach(m=>{
    const b=document.createElement('button');b.className='fault-btn';b.type='button';b.textContent='Retry with '+MODE_LABEL[m];
    b.onclick=()=>{t.pre=m;t.fault=null;t.failed=false;load(t,t.u)};
    actions.append(b);
  });
  const foot=document.createElement('div');foot.className='fault-foot';foot.textContent='Copper did not send this code anywhere.';
  card.append(top,id,h,p,u,actions,foot);
  el.append(card);
}

function hint(){const h=$('#hint');h.classList.remove('on');clearTimeout(hintT);
  hintT=setTimeout(()=>{h.classList.add('on');setTimeout(()=>h.classList.remove('on'),7000)},3500)}

/* pins persist; they come back as lazy tabs (no page loads until you click them) */
const savePins=()=>store.set('pins',tabs.filter(t=>t.pinned).map(t=>({u:t.u,title:t.title,fixed:t.fixed,pre:t.pre})));
store.get('pins',[]).forEach(p=>tabs.push({...p,pinned:true,f:null}));
function togglePin(i){
  const t=tabs[i],cur=tabs[act];t.pinned=!t.pinned;
  if(!t.pinned&&!t.f)tabs.splice(i,1);
  tabs.sort((a,b)=>!!b.pinned-!!a.pinned);act=tabs.indexOf(cur);
  savePins();drawTabs();toast(t.pinned?'pinned · stays after you close Copper':'unpinned');if(t.pinned)badge('pinned');
}

/* recent sites (games excluded) */
function addRecent(t){
  if(t.fixed||t.q)return;
  const r=store.get('recent',[]).filter(x=>x.u!==t.u);r.unshift({u:t.u,t:t.title});store.set('recent',r.slice(0,8));
}
function chip(label,src,onclick,pin){
  const b=document.createElement('button');b.className='rc'+(pin?' pin':'');
  const s=document.createElement('span');s.textContent=label;b.append(icon(src),s);b.onclick=onclick;return b;
}
function drawRecent(){
  const el=$('#recent');el.textContent='';
  const pins=tabs.map((t,i)=>[t,i]).filter(([t])=>t.pinned);
  const rec=store.get('recent',[]).filter(r=>!tabs.some(t=>t.pinned&&t.u===r.u)).slice(0,6);
  if(!pins.length&&!rec.length)return;
  pins.forEach(([t,i])=>el.append(chip(t.title,favSrc(t),()=>select(i),true)));
  rec.forEach(r=>el.append(chip(r.t,'https://www.google.com/s2/favicons?domain='+host(r.u)+'&sz=32',()=>newTab(r.u))));
  if(rec.length){const c=document.createElement('button');c.className='rc clear';c.textContent='clear';
    c.onclick=()=>{store.set('recent',[]);drawRecent()};el.append(c)}
}

function drawTabs(){
  const el=$('#tabs');el.textContent='';
  tabs.forEach((t,i)=>{
    const b=document.createElement('button');b.className='tab'+(i===act?' on':'')+(t.pinned?' pin':'');
    b.title=t.pinned?t.title+' · double-click to unpin':'double-click to pin';
    const s=document.createElement('span');s.textContent=t.title;
    const x=document.createElement('i');x.textContent='×';x.onclick=e=>{e.stopPropagation();closeTab(i)};
    b.append(icon(favSrc(t)),s,x);
    b.onclick=()=>select(i);b.ondblclick=()=>togglePin(i);
    b.oncontextmenu=e=>{e.preventDefault();togglePin(i)};
    b.onauxclick=e=>{if(e.button===1&&!t.pinned)closeTab(i)};
    el.append(b);
  });
  const p=document.createElement('button');p.className='tab plus';p.textContent='+';p.title='New tab';p.onclick=goHome;el.append(p);
  const n=loaded(),bk=$('#back');bk.hidden=!n;bk.textContent='↩ '+n+(n>1?' tabs':' tab');
  drawRecent();
}

function syncSame(t){ // Scramjet and Ultraviolet pages share our origin, so we can read their title (and UV's real address)
  try{
    const d=t.f.contentDocument;if(!d)return;
    if(d.title&&!t.fixed)t.title=d.title.slice(0,40);
    if(window.__uv$config){const p=t.f.contentWindow.location.pathname,x=__uv$config.prefix;
      if(p.startsWith(x)){const u=__uv$config.decodeUrl(p.slice(x.length));if(/^https?:\/\//.test(u)){t.u=u;if(tabs[act]===t)$('#url').value=u}}}
    drawTabs();
  }catch{}
}
/* A site that reloads itself — a cookie wall it can never satisfy, a bot check, an app waiting
   for something a proxy can't hand it — never settles: every load restarts the page, so it spins
   forever and the tab can never be used. Nothing in Copper noticed that, so the tab just kept
   reloading. Watch what each tab loads; if the same address comes back three times, or a tab eats
   a dozen loads, stop it and say why. Reload (↻) resets this and tries once more. */
const LOOP_HITS=3,LOOP_TOTAL=12,LOOP_MS=15000;
// Scramjet puts a fresh random id in every address it navigates to, so the same page looks like a
// new one each time. Drop that segment before comparing.
const loadKey=src=>String(src||'').replace(/\/~\/sj\/[^/]+\/[^/]+\//,'/~/sj/');
function watchReloads(t){
  if(t.looped)return;
  const now=Date.now(),src=loadKey(t.f&&t.f.src);
  t.loads=(t.loads||[]).filter(x=>now-x.at<LOOP_MS);t.loads.push({at:now,src});
  if(t.loads.filter(x=>x.src===src).length<LOOP_HITS&&t.loads.length<LOOP_TOTAL)return;
  t.looped=true;t.loads=[];
  try{t.f.src='about:blank'}catch{}
  if(t===tabs[act]){toast('this site keeps reloading itself · open it in a new tab from the hint',6000);hint()}
}
function mkFrame(t){
  const f=document.createElement('iframe');f.referrerPolicy='no-referrer';f.allow='fullscreen';f.title='page';frames.append(f);
  f.onload=()=>{
    if(t.fault&&!t.fault.soft){t.busy=false;setReloadIcon(t);if(t===tabs[act])frames.classList.remove('busy');return}
    if(t.fault&&t.fault.soft){t.fault=null;if(t===tabs[act])paintFault()}
    t.busy=false;t.failed=false;setReloadIcon(t);if(t===tabs[act])frames.classList.remove('busy');if(!t.q)watchReloads(t);hookPanic(f);syncSame(t);if(t===tabs[act]){bar.style.width='100%';setTimeout(()=>bar.style.width='0',350)}
  };
  t.f=f;t.sj=null;
}
function setReloadIcon(t){const b=$('#reload');if(!b)return;const busy=!!(t&&t.busy);b.textContent=busy?'×':'↻';b.title=busy?'Stop loading':'Reload'}
async function load(t,u){
  if(u.startsWith(SEARCH_MARK)){
    const q=decodeURIComponent(u.slice(SEARCH_MARK.length));
    t.u=u;t.q=q;t.looped=false;t.loads=[];t.fault=null;const tok=t.tok=(t.tok||0)+1;t.title='search · '+q;t.engine='search';t.busy=true;t.pref=null;if(t===tabs[act])paintFault();
    $('#url').value=q;bar.style.width='0';frames.classList.add('busy');requestAnimationFrame(()=>bar.style.width='70%');hint();drawTabs();
    paintEngine(t);setReloadIcon(t);clearTimeout(t.wd);
    if(typeof srDraw==='function')srDraw(t,q);
    return;
  }
  t.u=u;t.q=null;t.looped=false;t.loads=[];t.fault=null;const tok=t.tok=(t.tok||0)+1;t.title=t.fixed||host(u);$('#url').value=u;if(t.pinned)savePins();if(t===tabs[act])paintFault();
  bar.style.width='0';frames.classList.add('busy');requestAnimationFrame(()=>bar.style.width='70%');hint();drawTabs();
  const h=host(u),e=t.pre||engineFor(h);
  if(t.engine&&t.engine!==e){const nf=document.createElement('iframe');nf.referrerPolicy='no-referrer';nf.allow='fullscreen';nf.title='page';
    nf.className=t.f.className;nf.onload=t.f.onload;t.f.replaceWith(nf);t.f=nf;t.sj=null}
  t.engine=e;t.busy=true;t.failed=false;setReloadIcon(t);paintEngine(t);track('site_open',{engine:e});
  // A frame the browser refuses to render (a blocked or refused response) fires no load event at
  // all, so the tab used to sit on a spinner forever. Say so, and let ↻ bring the other engine.
  clearTimeout(t.wd);
  t.wd=setTimeout(()=>{
    if(!t.busy||t.tok!==tok)return;
    const f=CopperFaults.create('NT03',{mode:e==='auto'?(liteBase()?'lite':'direct'):e,url:u,detail:'page load timed out'});
    f.soft=true;showFault(t,f);
  },14000);
  try{await Engines[e](t,u);rememberEngine(h,e)}
  catch(err){
    console.error(err);
    if(t.tok!==tok)return;
    const f=CopperFaults.classify(err,{mode:e==='auto'?(liteBase()?'lite':'direct'):e,url:u,phase:'engine'});
    showFault(t,f);
  }
}
function openSearchTab(q){
  const u=SEARCH_MARK+encodeURIComponent(q),t=tabs.find(x=>x.q);
  if(t){select(tabs.indexOf(t));load(t,u);return}
  newTab(u);
}
function newTab(u,pre,title){
  badge('first-tab');{const n=store.get('opened',0)+1;store.set('opened',n);if(n>=100)badge('tabs100')}
  const t={u,title:title||host(u),fixed:title,pre};tabs.push(t);mkFrame(t);select(tabs.length-1);load(t,u);
}
function select(i){
  const t=tabs[i];act=i;document.body.classList.add('viewing');
  if(!t.f){mkFrame(t);load(t,t.u)}
  tabs.forEach((x,j)=>x.f&&x.f.classList.toggle('on',j===i));$('#url').value=t.q||t.u;paintEngine(t);setReloadIcon(t);paintFault();drawTabs();
}
function closeTab(i){
  const t=tabs[i];t.f&&t.f.remove();tabs.splice(i,1);
  if(!loaded()){act=-1;drawTabs();return goHome()}
  let j=Math.min(i,tabs.length-1);while(j>=0&&!tabs[j].f)j--;if(j<0)j=tabs.findIndex(x=>x.f);select(j);
}
function goHome(){document.body.classList.remove('viewing');act=-1;$('#hint').classList.remove('on');paintFault();drawTabs()}
const openUrl=newTab;

$('#sf').onsubmit=e=>{
  e.preventDefault();const v=q.value.trim();if(!v)return;
  const u=normalize(v);
  if(u)newTab(u);else if(typeof srOpen==='function')srOpen(v);else newTab(toUrl(v));
  q.value='';q.blur();
};
$('#home-btn').onclick=goHome;
/* the engine picker lives in settings only; the bar keeps just the label of the engine in use */
$('#back').onclick=()=>{let j=tabs.length-1;while(j>=0&&!tabs[j].f)j--;if(j>=0)select(j)};
function navTab(dir){
  const t=tabs[act];if(!t||!t.f)return;
  if((window.CopperLite&&CopperLite.isWorkerSrc(t.f.src))||(window.COPPER_LITE&&t.f.src.startsWith(liteOrigin()+'/'))){t.f.contentWindow.postMessage({copperNav:dir},'*');return}
  if(t.sj){t.sj[dir]();return}
  try{t.f.contentWindow.history[dir]()}catch{toast('back and forward need Lite, Scramjet or Ultraviolet')}
}
$('#nav-back').onclick=()=>navTab('back');$('#nav-fwd').onclick=()=>navTab('forward');
addEventListener('message',e=>{ // Lite pages report their real address and title
  const raw=e.data||{};
  if(raw.copperFault){
    const t=tabs.find(x=>x.f&&x.f.contentWindow===e.source);if(!t||t.q)return;
    const info=raw.copperFault||{};
    const mode=t.engine==='auto'?(liteBase()?'lite':'direct'):t.engine;
    const f=CopperFaults.classify(new Error(info.detail||'proxy transport failed'),{mode,url:t.u,phase:'sw',codeHint:info.code});
    showFault(t,f);return;
  }
  if(raw.copperHome){goHome();return}
  if(raw.copperRaw){ // a real browser tab, outside the proxy
    if(/^https?:\/\//.test(raw.copperRaw))window.open(raw.copperRaw,'_blank','noopener');
    return;
  }
  if(raw.copperOpen){
    const t=tabs.find(x=>x.f&&x.f.contentWindow===e.source);
    if(t&&/^https?:\/\//.test(raw.copperOpen))newTab(raw.copperOpen);
    return;
  }
  const d=raw.copperPage;if(!d||!/^https?:\/\//.test(d.u||''))return;
  const t=tabs.find(x=>x.f&&x.f.contentWindow===e.source);if(!t)return;
  if(t.q)return;
  t.u=d.u;if(d.t&&!t.fixed)t.title=String(d.t).slice(0,40);if(t.pinned)savePins();if(tabs[act]===t){$('#url').value=d.u;paintEngine(t)}drawTabs();
});
$('#reload').onclick=()=>{
  const t=tabs[act];if(!t)return;
  if(t.busy){t.busy=false;t.failed=false;try{t.f.src='about:blank'}catch{}setReloadIcon(t);toast('stopped');return}
  if(t.failed){
    const alt=otherEngine(t.engine||'lite');t.pre=alt;t.failed=false;
    toast('trying '+ENG_NAME[alt]);load(t,t.u);return;
  }
  load(t,t.u);
};
/* The button at the end of the bar switches the whole window in and out of fullscreen. */
const FS_MAX='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 3H5a2 2 0 0 0-2 2v3"/><path d="M21 8V5a2 2 0 0 0-2-2h-3"/><path d="M3 16v3a2 2 0 0 0 2 2h3"/><path d="M16 21h3a2 2 0 0 0 2-2v-3"/></svg>';
const FS_MIN='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 3v3a2 2 0 0 1-2 2H3"/><path d="M21 8h-3a2 2 0 0 1-2-2V3"/><path d="M3 16h3a2 2 0 0 1 2 2v3"/><path d="M16 21v-3a2 2 0 0 1 2-2h3"/></svg>';
function drawFs(){
  const b=$('#ext');if(!b)return;
  const on=!!document.fullscreenElement;
  b.innerHTML=on?FS_MIN:FS_MAX;b.title=on?'Exit fullscreen':'Fullscreen';b.setAttribute('aria-label',b.title);b.classList.toggle('on',on);
}
$('#ext').onclick=()=>{
  if(document.fullscreenElement){document.exitFullscreen&&document.exitFullscreen().catch(()=>{});return}
  const root=document.documentElement;
  if(!root.requestFullscreen){toast('fullscreen is not available here');return}
  const p=root.requestFullscreen();if(p&&p.catch)p.catch(()=>toast('fullscreen is blocked here'));
};
document.addEventListener('fullscreenchange',drawFs);
drawFs();
$('#hint-ext').onclick=()=>{
  const t=tabs[act];if(!t)return;
  const u=t.q?(SE[store.get('search','bing')]||SE.bing)+encodeURIComponent(t.q):t.u;
  window.open(u,'_blank','noopener');
};
$('#url').addEventListener('keydown',e=>{
  if(e.key!=='Enter'||act<0)return;
  const v=e.target.value.trim();if(!v)return;
  const t=tabs[act];
  if(t.q&&!normalize(v)){load(t,SEARCH_MARK+encodeURIComponent(v));return}
  load(t,toUrl(v));
});
addEventListener('keydown',e=>{
  const viewing=document.body.classList.contains('viewing');
  if(e.key==='Escape'&&viewing&&!$('#dlg').open)goHome();
  if(viewing&&e.altKey&&e.key==='ArrowLeft'){e.preventDefault();navTab('back')}
  if(viewing&&e.altKey&&e.key==='ArrowRight'){e.preventDefault();navTab('forward')}
  if(e.key==='/'&&!viewing&&!/INPUT|TEXTAREA/.test(document.activeElement.tagName)){e.preventDefault();q.focus()}
});
drawTabs();
