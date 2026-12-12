/* manga page: MangaDex public API, routed through the Copper Lite worker
   (MangaDex sends no CORS headers to other sites and asks that images be proxied). */
const mg=$('#mg'),mgb=$('#mgbody'),MD='https://api.mangadex.org',RATE='&contentRating[]=safe&contentRating[]=suggestive';
const lite=u=>window.COPPER_LITE.replace(/\/$/,'')+'/?url='+encodeURIComponent(u);
/* Copper's own manga endpoint on the Lite worker: it asks MangaDex with the headers the API wants and
   fetches covers with the referer the image host wants, then caches both. Going through it is what
   keeps the shelf from being a wall of broken covers. */
const mgBase=()=>String(window.COPPER_LITE||'').replace(/\/$/,'');
const mgImg=u=>mgBase()+'/mg/img?u='+encodeURIComponent(u);
async function api(p,tries=4){
  if(!window.COPPER_LITE)throw new Error('set COPPER_LITE in js/config.js');
  for(let attempt=0;;attempt++){
  let r;try{
    r=await fetch(mgBase()+'/mg?p='+encodeURIComponent(p),{headers:{accept:'application/json'}});
    // a worker deployed before /mg existed still answers through the generic proxy
    if(r.status===404)r=await fetch(lite(MD+p),{headers:{accept:'application/json'},redirect:'manual'});
  }catch{throw new Error('the proxy hit a snag — the Lite worker may be asleep.')}
  const bounced=r.type==='opaqueredirect'||r.status===0,text=bounced?'':await r.text();let d=null;if(!bounced)try{d=JSON.parse(text)}catch{}
  if(r.ok&&d&&!d.error)return d;
  // MangaDex challenges the worker's address every so often: the worker hands the challenge
  // page through as HTML, or wraps it in a JSON error. The next try usually goes through.
  const challenged=bounced||(r.ok&&!d&&/^\s*</.test(text))||!!(d&&d.error&&/web page instead of data/i.test(d.error));
  if(challenged&&attempt<tries){await new Promise(x=>setTimeout(x,500+attempt*900));continue}
  if(r.status===429)throw new Error('MangaDex is rate limiting, wait a few seconds');
  if(r.status===403&&/only works inside Copper/i.test(text))throw new Error('the Lite Worker blocked this site · add its address to ALLOWED in the worker file');
  if(d&&d.error&&challenged)throw new Error('MangaDex is putting up a challenge — try again in a moment.');
  if(d&&d.error)throw new Error(d.error+' (status '+(d.status||r.status)+(d.host?' from '+d.host:'')+')');
  if(d&&d.errors&&d.errors[0])throw new Error('MangaDex: '+(d.errors[0].detail||d.errors[0].title||r.status));
  if(/^\s*</.test(text))throw new Error('MangaDex is putting up a challenge — try again in a moment.');
  throw new Error('MangaDex error '+r.status);
  }
}
const h=(t,p={},...k)=>{const e=document.createElement(t);
  for(const[a,v]of Object.entries(p)){if(a==='class')e.className=v;else if(a.startsWith('on'))e[a]=v;else e.setAttribute(a,v)}
  e.append(...k.filter(x=>x!=null));return e};
const mTitle=m=>{const t=m.attributes.title;return t.en||Object.values(t)[0]||'Untitled'};
/* A picture that cannot be fetched leaves a quiet copper card instead of a broken-image icon. */
const noCover=e=>{const i=e.target;i.onerror=null;i.removeAttribute('src');i.classList.add('mg-blank')};
const cover=(m,sz=256)=>{const r=m.relationships.find(x=>x.type==='cover_art');
  return r&&r.attributes?mgImg(`https://uploads.mangadex.org/covers/${m.id}/${r.attributes.fileName}.${sz}.jpg`):''};
function empty(t,retry,busy){
  t=/failed to fetch|networkerror|load failed/i.test(t)?"couldn't reach the server. check your connection and try again":t;
  const i=new Image();i.src=$('#golem').src;i.alt='';
  return h('div',{class:'mg-empty'+(busy?' busy':'')},i,h('span',{},t),retry?h('button',{class:'mg-btn',onclick:retry},'try again'):null);
}
const note=(t,retry)=>mgb.replaceChildren(empty(t,retry,t==='loading…'||t==='loading chapters…'||t==='loading chapter…'));
const credit=()=>h('p',{class:'mg-credit'},'data and images from MangaDex');

let tab='popular',query='',cur=null,back=closeManga;
function closeManga(){mg.classList.remove('on')}
$('#open-manga').onclick=()=>{mg.classList.add('on');if(!mgb.childElementCount)showList()};
$('#mg-back').onclick=()=>back();
$('#mg-tabs').onclick=e=>{const b=e.target.closest('button');if(!b)return;tab=b.dataset.t;query='';$('#mg-q').value='';
  document.querySelectorAll('#mg-tabs button').forEach(x=>x.classList.toggle('on',x===b));showList()};
let qt;$('#mg-q').oninput=e=>{clearTimeout(qt);qt=setTimeout(()=>{query=e.target.value.trim();showList()},450)};
addEventListener('keydown',e=>{if(e.key==='Escape'&&mg.classList.contains('on')&&!/INPUT/.test(document.activeElement.tagName))back()});

async function showList(){
  back=closeManga;note('loading…');
  const lib=store.get('lib',[]);
  let path;
  if(query)path=`/manga?limit=30&title=${encodeURIComponent(query)}&order[relevance]=desc&hasAvailableChapters=true`;
  else if(tab==='library'){if(!lib.length)return note('nothing saved yet. open one and hit save.');
    path='/manga?limit=100&'+lib.slice(0,100).map(i=>'ids[]='+i).join('&')}
  else path='/manga?limit=30&order['+(tab==='latest'?'latestUploadedChapter':'followedCount')+']=desc&hasAvailableChapters=true&availableTranslatedLanguage[]=en';
  try{
    const d=await api(path+'&includes[]=cover_art'+RATE);
    if(!d.data.length)return note('nothing matched. try another spelling.');
    mgb.replaceChildren(h('div',{class:'mg-grid'},...d.data.map(m=>h('button',{class:'mg-card',onclick:()=>openManga(m)},
      h('img',{src:cover(m),loading:'lazy',decoding:'async',alt:'',onerror:noCover}),h('span',{},mTitle(m))))),credit());
  }catch(e){note(e.message,showList)}
}

async function openManga(m){
  track('manga_open');badge('reader');
  back=showList;note('loading chapters…');
  try{
    const seen=new Map();
    for(let o=0;o<500;o+=100){
      const d=await api(`/manga/${m.id}/feed?limit=100&offset=${o}&translatedLanguage[]=en&order[chapter]=asc&includeExternalUrl=0${RATE}`);
      d.data.filter(c=>c.attributes.pages>0).forEach(c=>{const k=c.attributes.chapter??c.id;if(!seen.has(k))seen.set(k,{id:c.id,n:c.attributes.chapter||'oneshot',t:c.attributes.title||''})});
      if(o+100>=d.total)break;
    }
    cur={m,chs:[...seen.values()]};detail();
  }catch(e){note(e.message)}
}
function detail(){
  const {m,chs}=cur,lib=store.get('lib',[]),prog=store.get('prog',{}),last=prog[m.id],
    li=Math.max(0,chs.findIndex(c=>c.id===last)),saved=lib.includes(m.id);
  back=showList;
  const save=h('button',{class:'mg-btn',onclick:()=>{const l=store.get('lib',[]);
    store.set('lib',l.includes(m.id)?l.filter(i=>i!==m.id):[m.id,...l]);detail()}},saved?'saved ✓':'save');
  mgb.replaceChildren(
    h('div',{class:'mg-detail'},h('img',{class:'mg-cover',src:cover(m,512),decoding:'async',alt:'',onerror:noCover}),h('div',{},
      h('h2',{},mTitle(m)),h('p',{class:'mg-desc'},(m.attributes.description.en||'').slice(0,420)),
      h('div',{class:'mg-actions'},chs.length?h('button',{class:'mg-btn pri',onclick:()=>read(li)},last?'continue · ch '+chs[li].n:'start reading'):null,save))),
    chs.length?h('div',{class:'mg-chs'},...chs.map((c,i)=>h('button',{class:'mg-ch'+(i<li&&last?' done':''),onclick:()=>read(i)},'ch '+c.n+(c.t?' · '+c.t:'')))):h('p',{class:'mg-note'},'no english chapters hosted on MangaDex'),
    credit());
}
async function read(i){
  const {m,chs}=cur,c=chs[i];back=detail;note('loading chapter…');
  try{
    const d=await api(`/at-home/server/${c.id}?forcePort443=true`);
    const base=`${d.baseUrl}/data-saver/${d.chapter.hash}/`;
    const p=store.get('prog',{});p[m.id]=c.id;store.set('prog',p);
    const nav=()=>h('div',{class:'mg-nav'},h('button',{class:'mg-btn',onclick:()=>detail()},'chapters'),
      i>0?h('button',{class:'mg-btn',onclick:()=>read(i-1)},'← prev'):null,
      i<chs.length-1?h('button',{class:'mg-btn pri',onclick:()=>read(i+1)},'next →'):null);
    mgb.replaceChildren(nav(),h('div',{class:'mg-read'},...d.chapter.dataSaver.map(f=>h('img',{class:'mg-page',src:mgImg(base+f),loading:'lazy',decoding:'async',alt:'',onerror:noCover}))),nav(),credit());
    mgb.scrollTop=0;
  }catch(e){note(e.message)}
}
