/* settings + games (golem hop) */
const gm=$('#gm'),st=$('#st');
$('#gx').onclick=()=>gm.close();$('#sx').onclick=()=>st.close();

/* settings */
function syncSettings(){
  $('#s-eng').value=store.get('engine',DEFAULT_ENGINE);$('#s-se').value=store.get('search','bing');
  paintTheme();paintAccent();paintFont();
}
$('#open-set').onclick=()=>{syncSettings();st.showModal()};
$('#s-eng').onchange=e=>{store.set('engine',e.target.value);store.set('engmem',{});toast('engine · '+e.target.value+' (applies on next load)')};
// The results page is Copper's own, so switching the engine re-runs the open search at once
// instead of waiting for the next one.
$('#s-se').onchange=e=>{
  store.set('search',e.target.value);
  const t=tabs.find(x=>x.q);
  if(t&&t.q)load(t,SEARCH_MARK+encodeURIComponent(t.q));
};

/* appearance: a theme sets the base surfaces, the accent is a separate colour the user picks */
/* the appearance panel shows one card per theme; the card with .on is the live one */
const themeCards=()=>[...document.querySelectorAll('#s-theme-grid .tcard')];
function markTheme(c){themeCards().forEach(x=>{const on=x===c;x.classList.toggle('on',on);x.setAttribute('aria-pressed',on)})}
function paintTheme(){const cards=themeCards(),want=store.get('theme','copper');
  const c=cards.find(x=>x.dataset.t===want)||cards[0];if(!c)return;
  root.dataset.theme=c.dataset.t;markTheme(c)}
const hex=c=>String(c||'').trim().toUpperCase();
/* a saved accent wins; with none saved, the theme's own accent shows */
function paintAccent(){const a=store.get('accent',null);
  if(a)root.style.setProperty('--accent',a);else root.style.removeProperty('--accent');
  const now=hex(a||getComputedStyle(root).getPropertyValue('--accent'));
  document.querySelectorAll('#s-acc2 .acc2').forEach(b=>{const on=hex(b.dataset.a)===now;
    b.classList.toggle('on',on);b.setAttribute('aria-pressed',on)})}
/* a theme card also picks that theme's paired accent, so the two start out in step */
$('#s-theme-grid').onclick=e=>{const c=e.target.closest('.tcard');if(!c)return;
  root.dataset.theme=c.dataset.t;markTheme(c);
  store.set('theme',c.dataset.t);store.set('accent',c.dataset.acc);paintAccent();
  toast('theme · '+c.querySelector('b').firstChild.textContent.trim())};
/* an accent swatch puts Copper back on as the theme, then takes that colour as the highlight */
$('#s-acc2').onclick=e=>{const b=e.target.closest('.acc2');if(!b)return;
  const c=themeCards().find(x=>x.dataset.t==='copper');
  root.dataset.theme='copper';if(c)markTheme(c);
  store.set('theme','copper');store.set('accent',b.dataset.a);paintAccent();
  toast('accent · '+b.getAttribute('aria-label'))};
/* one font for the whole UI: body, inputs and buttons all read --font-main */
function paintFont(v){const sel=$('#s-font'),want=v===undefined?store.get('font',null):v;
  const o=[...sel.options].find(o=>o.value===want)||sel.options[0];
  root.style.setProperty('--font-main',o.value);sel.value=o.value}
// apply the pick at once, so the font still changes where storage is blocked (an embedded sandbox)
$('#s-font').onchange=()=>{const sel=$('#s-font');store.set('font',sel.value);paintFont(sel.value);toast('font · '+sel.selectedOptions[0].textContent)};
paintTheme();paintAccent();paintFont();
$('#s-reset').onclick=()=>{links=DEFAULTS.map(([n,u])=>({n,u}));store.set('links',links);render();toast('shortcuts reset')};
$('#s-clear').onclick=()=>{if(confirm('Clear all Copper data in this browser?')){
  Object.keys(localStorage).filter(k=>k.startsWith('copper.')).forEach(k=>localStorage.removeItem(k));location.reload()}};

/* golem hop */
const cv=$('#gc'),cx=cv.getContext('2d'),spr=$('#golem'),GY=160;
let run=false,raf,s;
const reset=()=>s={y:0,vy:0,obs:[],sc:0,sp:5,next:50,dead:false};
function jump(){if(!run)return;if(s.dead)return reset();if(s.y===0)s.vy=9.5}
function step(){
  s.sc+=s.sp/60;s.sp=5+Math.min(6,s.sc/35);
  s.vy-=.62;s.y=Math.max(0,s.y+s.vy);if(s.y===0)s.vy=0;
  if(--s.next<=0){s.obs.push({x:cv.width,w:16+Math.random()*16|0,h:18+Math.random()*28|0});s.next=(42+Math.random()*50)*5/s.sp|0}
  s.obs.forEach(o=>o.x-=s.sp);s.obs=s.obs.filter(o=>o.x>-40);
  for(const o of s.obs)if(78>o.x+4&&48<o.x+o.w-4&&s.y<o.h-4){s.dead=true;if(s.sc>=50)badge('hop50');if(s.sc>=150)badge('hop150');
    if(s.sc>store.get('best',0)){store.set('best',Math.floor(s.sc));$('#best').textContent=Math.floor(s.sc)}}
}
function draw(){
  const cs=getComputedStyle(document.documentElement),ac=cs.getPropertyValue('--accent'),ln=cs.getPropertyValue('--line');
  cx.clearRect(0,0,cv.width,cv.height);cx.imageSmoothingEnabled=false;
  cx.fillStyle=ln;cx.fillRect(0,GY,cv.width,2);
  cx.fillStyle=ac;s.obs.forEach(o=>cx.fillRect(o.x,GY-o.h,o.w,o.h));
  try{cx.filter=getComputedStyle(spr).filter}catch{}
  cx.drawImage(spr,44,GY-48-s.y,36,48);cx.filter='none';
  cx.font='12px "DM Mono",monospace';cx.fillStyle='#8c8279';cx.textAlign='right';cx.fillText(String(Math.floor(s.sc)).padStart(5,'0'),cv.width-14,24);
  if(s.dead){cx.textAlign='center';cx.fillStyle='#f0e9e1';cx.font='22px "Pixelify Sans",sans-serif';cx.fillText('you oxidized',cv.width/2,86);
    cx.font='12px "DM Mono",monospace';cx.fillStyle='#8c8279';cx.fillText('tap or space to retry',cv.width/2,108)}
}
function loop(){if(!run)return;if(!s.dead)step();draw();raf=requestAnimationFrame(loop)}
function startHop(){$('#best').textContent=store.get('best',0);reset();gm.showModal();run=true;loop()}
gm.addEventListener('close',()=>{run=false;cancelAnimationFrame(raf)});
cv.addEventListener('pointerdown',jump);
addEventListener('keydown',e=>{if(run&&gm.open&&(e.code==='Space'||e.code==='ArrowUp')&&!/INPUT/.test(document.activeElement.tagName)){e.preventDefault();jump()}});
