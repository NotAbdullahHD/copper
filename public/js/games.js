/* games page: a hand-picked library (games-data.js), a small player, and golem hop */
const gp=$('#gp'),gl=$('#gl');let gcat='all',gq='';
const SD='https://rawcdn.githack.com/ShadowDevLabs/files/main/';        // game pages (the rawcid githack host serves text/html, with no notice page)
const SDICON='https://cdn.jsdelivr.net/gh/ShadowDevLabs/files@main/';   // the logos living in each folder
const CATS=['all','arcade','action','puzzle','strategy','sandbox','sports','racing','classic','emulator'];
const BUILTIN={n:'Golem Hop',cat:'arcade',own:true,h:24,k:'copper golem jump',run:startHop};

function library(){
  return [BUILTIN].concat(GAMES.map(([n,f,c,h,t,k,icon])=>{
    // A full address is the game's own page; so is a path this site serves itself
    // (the Zeli arcade is built into public/zeli rather than kept on githack).
    const direct=/^(https?:|\/)/.test(f);
    return {n,folder:direct?'':f,u:direct?f:SD+f+'/index.html',cat:c,h,tag:t,k:k||'',icon:icon||''};
  }));
}
function initials(n){
  const words=n.replace(/[^\w\s.]/g,'').split(/[\s.]+/).filter(Boolean);
  return (words.length>1?words[0][0]+words[1][0]:n.replace(/[^\w]/g,'').slice(0,2)).toUpperCase();
}
/* a folder keeps its own artwork under one of a few names; walk the list until one loads.
   A handpicked game names its own artwork outright, a file this site serves, and that
   file is the only thing to try: a fallback list would be guessing at somebody else's folder. */
function iconInto(art,g){
  if(!g.icon)return; // a game with no artwork keeps its initials tile instead of firing 404s
  const own=/^(https?:|\/)/.test(g.icon);
  if(!own&&!g.folder)return;
  const tries=own?[g.icon]:[g.icon,'logo.png','logo.jpg','icon.png', g.folder+'.png', g.folder+'.jpg','splash.png','favicon.png','favicon.ico']
    .filter((v,i,a)=>v&&a.indexOf(v)===i);
  const im=new Image();im.className='gic';im.alt='';im.loading='lazy';im.decoding='async';im.referrerPolicy='no-referrer';
  let at=0;
  im.onload=()=>{
    if(im.naturalWidth<2)return;
    art.classList.add('has');
    if(im.naturalWidth/im.naturalHeight>1.75)art.classList.add('cover'); // wide splash art fills the card
  };
  im.onerror=()=>{if(!own&&++at<tries.length)im.src=SDICON+g.folder+'/'+tries[at];else im.remove()};
  im.src=own?g.icon:SDICON+g.folder+'/'+tries[0];
  art.append(im);
}
function card(g){
  const b=document.createElement('button');b.className='gcard';b.type='button';b.title=g.n;
  const art=document.createElement('div');art.className='gcover';art.style.setProperty('--h',g.h);
  const tile=document.createElement('span');tile.className='gtile';tile.setAttribute('aria-hidden','true');
  tile.textContent=initials(g.n);art.append(tile);
  iconInto(art,g);
  if(g.tag==='hot'){const t=document.createElement('span');t.className='gbadge';t.textContent='hot';art.append(t)}
  const n=document.createElement('b');n.textContent=g.n;
  const s=document.createElement('small');s.textContent=g.own?'built in · by copper':g.cat;
  b.append(art,n,s);
  b.onclick=()=>{
    track('game_play',{game:g.n});
    const pl=new Set(store.get('played',[]));pl.add(g.n);store.set('played',[...pl]);
    if(pl.size>=5)badge('gamer');if(pl.size>=15)badge('gamer15');
    g.run?g.run():playGame(g.n,g.u);
  };
  return b;
}
function match(g){
  const q=gq;
  return (gcat==='all'||g.cat===gcat)&&(!q||g.n.toLowerCase().includes(q)||(g.k||'').includes(q));
}
function drawLib(){
  const all=library(),emu=gcat==='emulator';
  const panel=$('#emu-panel'),q=$('#gp-q');
  if(panel)panel.hidden=!emu;
  if(q)q.placeholder=emu?'search homebrew':'search games';
  if(emu){
    if(window.CopperEmulator)window.CopperEmulator.showCatalog(gq);
    else{const p=document.createElement('p');p.className='gp-empty';p.textContent='emulator is not ready';gl.replaceChildren(p);$('#gp-count').textContent='homebrew'}
  }else{
    const list=all.filter(match),cards=list.map(card);
    if(!cards.length){const p=document.createElement('p');p.className='gp-empty';p.textContent='nothing here for “'+gq+'”';cards.push(p)}
    gl.replaceChildren(...cards);
    $('#gp-count').textContent=list.length+(list.length===1?' game':' games');
  }
  $('#gp-cats').replaceChildren(...CATS.filter(c=>c==='all'||c==='emulator'||all.some(g=>g.cat===c)).map(c=>{
    const b=document.createElement('button');b.type='button';b.textContent=c;b.className=c===gcat?'on':'';
    b.onclick=()=>{gcat=c;drawLib()};return b}));
}

let curGame=null,gTimer=0;
function playGame(name,u){
  if(window.CopperEmulator)window.CopperEmulator.stop();
  curGame=u;$('#gpl-t').textContent=name;gp.classList.add('playing');clearTimeout(gTimer);
  $('#emu-tip').hidden=true;$('#gpl-ext').hidden=false;
  const load=document.createElement('div');load.className='gload';
  const t=document.createElement('b');t.textContent=name;
  const spin=document.createElement('span');spin.className='gspin';
  const tip=document.createElement('small');tip.textContent='starting… if it never does, open it in a new tab ↗';
  load.append(spin,t,tip);
  const f=document.createElement('iframe');
  f.allow='fullscreen; autoplay; gamepad; clipboard-write; pointer-lock';
  f.setAttribute('allowfullscreen','');f.title=name;
  /* A game page on somebody else's server can be blocked: a school filter can cut that host, and a
     cross-origin isolated Copper page (the node server) cannot frame a document that does not ask
     to be framed. Copper's own proxy answers both - it sends the embedder policy Copper needs and
     it lives on Copper's worker - so the frame falls back to it when the direct one stays empty. */
  const lite=String(window.COPPER_LITE||'').replace(/\/$/,'');
  const viaProxy=/^https?:/i.test(u)&&lite?lite+'/p/'+u:'';
  let onProxy=false;
  const useProxy=()=>{
    if(!viaProxy||onProxy)return false;
    onProxy=true;tip.textContent='loading through copper…';clearTimeout(gTimer);
    f.src=viaProxy;return true;
  };
  f.addEventListener('load',()=>{clearTimeout(gTimer);load.classList.add('gone')});
  if(viaProxy&&window.crossOriginIsolated){onProxy=true;f.src=viaProxy;tip.textContent='loading through copper…'}
  else {
    f.src=u;
    /* A frame only shows the browser's own error page when a filter cuts the host, and that page
       still fires load, so the frame cannot tell us it was blocked. Ask for the same address
       without CORS and watch it fail instead: a refused connection is the one honest signal. */
    if(viaProxy) fetch(u,{mode:'no-cors',cache:'no-store'}).catch(()=>{load.classList.remove('gone');useProxy()});
  }
  $('#gslot').replaceChildren(load,f);
  // some of these pages take a while on first run; say so instead of showing a spinner forever
  gTimer=setTimeout(()=>{if(!load.classList.contains('gone'))tip.textContent='still loading — big games take a minute the first time. if it stays black, use "new tab ↗" in the bar'},25000);
}
function stopGame(){clearTimeout(gTimer);if(window.CopperEmulator)window.CopperEmulator.stop();gp.classList.remove('playing');$('#gslot').replaceChildren();$('#emu-tip').hidden=true;$('#gpl-ext').hidden=false;curGame=null}

$('#open-games').onclick=()=>{drawLib();gp.classList.add('on')};
$('#gp-back').onclick=()=>gp.classList.remove('on');
$('#gpl-back').onclick=stopGame;
$('#gpl-fs').onclick=()=>{const f=$('#gslot iframe');f&&f.requestFullscreen&&f.requestFullscreen()};
$('#gpl-ext').onclick=()=>curGame&&window.open(curGame,'_blank','noopener');
$('#gp-q').oninput=e=>{gq=e.target.value.trim().toLowerCase();drawLib()};
addEventListener('keydown',e=>{
  if(e.key!=='Escape'||!gp.classList.contains('on')||gm.open||/INPUT/.test(document.activeElement.tagName))return;
  gp.classList.contains('playing')?stopGame():gp.classList.remove('on');
});
