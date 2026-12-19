/* voice chat: three rooms, no database. People talk straight to each other (WebRTC, a small "mesh": everyone connects to everyone, so a room holds
   at most 6). Supabase Realtime is only the switchboard: one presence channel shows who sits in which room, and short broadcast messages carry
   the offer / answer / ICE handshake. Nothing is stored and no table or SQL is needed.
   Needs https (the browser only gives out the microphone there). STUN is free and built in; a TURN relay is optional, for people on strict
   networks (school wifi, some mobile data). Add one in config.local.js:  COPPER_SUPABASE.turn = [{urls:'turn:host:3478',username:'..',credential:'..'}] */
(()=>{
if(window.CopperVoice)return;
const ROOMS=[{id:'lounge',name:'lounge'},{id:'gaming',name:'gaming'},{id:'chill',name:'chill'}];
const MAX=6;
const cfg=window.COPPER_SUPABASE||{};
const ICE=[{urls:['stun:stun.l.google.com:19302','stun:stun1.l.google.com:19302']},...(Array.isArray(cfg.turn)?cfg.turn:[])];
const supported=!!(window.RTCPeerConnection&&navigator.mediaDevices&&navigator.mediaDevices.getUserMedia);

let ch=null,me=null,roster={},room=null,stream=null,muted=false,deaf=false,wasMuted=false;
const peers=new Map(),meters=new Map(),speaking=new Set(),subs=new Set(),subSpeak=new Set();
let ac=null,tick=0;
const emit=()=>subs.forEach(f=>{try{f()}catch{}});

/* ----- who is where (presence) ----- */
const meta=()=>({room,mute:muted||deaf,deaf,at:Date.now()});
const track=()=>{if(ch&&me)ch.track(meta()).catch(()=>{})};
function readRoster(){
  const st=ch.presenceState(),o={};
  for(const k of Object.keys(st)){const m=st[k]&&st[k][st[k].length-1];if(m&&m.room)o[k]=m}
  roster=o;
}
function members(id){return Object.keys(roster).filter(u=>roster[u].room===id).map(u=>({id:u,mute:!!roster[u].mute,deaf:!!roster[u].deaf}))}
function start(profile){ // join the roster (cheap); call again any time, it does nothing twice
  if(ch||!profile||!window.ChatAPI||!ChatAPI.rt)return;
  me=profile;
  ch=ChatAPI.rt('copper-voice',{config:{presence:{key:me.id},broadcast:{self:false}}});
  ch.on('presence',{event:'sync'},()=>{readRoster();reconcile();emit()})
    .on('broadcast',{event:'sig'},p=>onSignal(p&&p.payload))
    .subscribe(s=>{if(s==='SUBSCRIBED')track()});
}
function stop(){ // close the switchboard when the chat page is closed and nobody is talking
  if(room||!ch)return;
  ChatAPI.rtOff(ch);ch=null;roster={};emit();
}

/* ----- joining and leaving ----- */
async function join(id){
  if(!supported)throw new Error("this browser can't use a microphone here (voice needs https)");
  if(!ROOMS.some(r=>r.id===id))return;
  if(room===id)return;
  if(!ch)throw new Error('voice is not ready yet, try again in a second');
  const ban=await ChatAPI.myBan().catch(()=>null);if(ban)throw new Error("you can't join voice while timed out or banned");
  if(members(id).filter(m=>m.id!==me.id).length>=MAX)throw new Error('that room is full ('+MAX+' people)');
  if(room)await leave();
  try{stream=await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:true,noiseSuppression:true,autoGainControl:true},video:false})}
  catch(e){throw new Error(e&&e.name==='NotFoundError'?'no microphone found':'microphone blocked. allow it in the address bar, then try again')}
  room=id;deaf=false;muted=wasMuted;stream.getAudioTracks().forEach(t=>t.enabled=!muted);
  meter('me',stream);track();reconcile();emit();
}
async function leave(quiet){
  if(!room&&!stream)return;
  room=null;deaf=false;
  try{[...peers.keys()].forEach(closePeer)}catch{}
  try{if(stream)stream.getTracks().forEach(t=>t.stop())}catch{}
  stream=null;
  try{[...meters.keys()].forEach(dropMeter)}catch{}
  speaking.clear();track();if(!quiet)emit();
}
function setMuted(v){muted=!!v;wasMuted=muted;if(stream)stream.getAudioTracks().forEach(t=>t.enabled=!muted&&!deaf);track();emit()}
function setDeaf(v){ // deafen also mutes you, like on Discord; undeafen gives the mic back
  deaf=!!v;if(deaf)muted=true;else muted=wasMuted;
  if(stream)stream.getAudioTracks().forEach(t=>t.enabled=!muted&&!deaf);
  peers.forEach(p=>{if(p.audio)p.audio.muted=deaf});track();emit();
}

/* ----- peers ----- */
const sig=(to,type,data)=>ch&&ch.send({type:'broadcast',event:'sig',payload:{to,from:me.id,type,data}});
function mkPeer(uid){
  const pc=new RTCPeerConnection({iceServers:ICE}),p={uid,pc,audio:null,queue:[]};
  stream.getAudioTracks().forEach(t=>pc.addTrack(t,stream));
  pc.onicecandidate=e=>{if(e.candidate)sig(uid,'ice',e.candidate.toJSON())};
  pc.ontrack=e=>{
    if(!p.audio){p.audio=new Audio();p.audio.autoplay=true;p.audio.playsInline=true}
    p.audio.srcObject=e.streams[0];p.audio.muted=deaf;p.audio.play().catch(()=>{});
    meter(uid,e.streams[0]);
  };
  pc.onconnectionstatechange=()=>{
    if(pc.connectionState==='connected')emit();
    if(pc.connectionState==='failed'){closePeer(uid);setTimeout(reconcile,1500)}   // the one with the bigger id calls again
  };
  peers.set(uid,p);return p;
}
function closePeer(uid){
  const p=peers.get(uid);if(!p)return;peers.delete(uid);
  try{p.pc.onicecandidate=p.pc.ontrack=p.pc.onconnectionstatechange=null;p.pc.close()}catch{}
  if(p.audio){p.audio.srcObject=null;p.audio=null}
  dropMeter(uid);
}
async function call(uid){
  const p=mkPeer(uid);
  try{await p.pc.setLocalDescription(await p.pc.createOffer());sig(uid,'offer',p.pc.localDescription.toJSON())}catch{closePeer(uid)}
}
function reconcile(){ // make the connections match the room: one per person who is in my room
  if(!room||!stream){[...peers.keys()].forEach(closePeer);return}
  const here=new Set(members(room).map(m=>m.id).filter(u=>u!==me.id));
  peers.forEach((_,u)=>{if(!here.has(u))closePeer(u)});
  here.forEach(u=>{if(!peers.has(u)&&me.id>u)call(u)});   // always the same side calls, so two offers never cross
}
async function onSignal(m){
  if(!m||m.to!==me.id||!room||!stream)return;
  const from=m.from;if(!roster[from]||roster[from].room!==room)return;
  try{
    if(m.type==='offer'){
      closePeer(from);const p=mkPeer(from);
      await p.pc.setRemoteDescription(m.data);await flush(p);
      await p.pc.setLocalDescription(await p.pc.createAnswer());sig(from,'answer',p.pc.localDescription.toJSON());
    }else if(m.type==='answer'){
      const p=peers.get(from);if(!p||p.pc.signalingState!=='have-local-offer')return;
      await p.pc.setRemoteDescription(m.data);await flush(p);
    }else if(m.type==='ice'){
      const p=peers.get(from);if(!p)return;
      if(p.pc.remoteDescription)await p.pc.addIceCandidate(m.data).catch(()=>{});else p.queue.push(m.data);
    }
  }catch{closePeer(from)}
}
async function flush(p){while(p.queue.length)await p.pc.addIceCandidate(p.queue.shift()).catch(()=>{})}

/* ----- who is speaking (a small level meter on every stream) ----- */
function meter(key,s){
  try{
    ac=ac||new (window.AudioContext||window.webkitAudioContext)();if(ac.state==='suspended')ac.resume().catch(()=>{});
    dropMeter(key);
    const src=ac.createMediaStreamSource(s),an=ac.createAnalyser();an.fftSize=512;src.connect(an);
    meters.set(key,{src,an,buf:new Uint8Array(an.fftSize),hold:0});
    if(!tick)tick=setInterval(measure,110);
  }catch{}
}
function dropMeter(key){const m=meters.get(key);if(!m)return;try{m.src.disconnect()}catch{}meters.delete(key);if(speaking.delete(key))pushSpeak();if(!meters.size&&tick){clearInterval(tick);tick=0}}
function measure(){
  let changed=false;
  meters.forEach((m,k)=>{
    m.an.getByteTimeDomainData(m.buf);let sum=0;for(let i=0;i<m.buf.length;i++){const v=(m.buf[i]-128)/128;sum+=v*v}
    const loud=Math.sqrt(sum/m.buf.length)>.035&&!(k==='me'&&(muted||deaf));
    if(loud)m.hold=Date.now()+280;
    const on=Date.now()<m.hold;
    if(on&&!speaking.has(k)){speaking.add(k);changed=true}else if(!on&&speaking.has(k)){speaking.delete(k);changed=true}
  });
  if(changed)pushSpeak();
}
const pushSpeak=()=>subSpeak.forEach(f=>{try{f()}catch{}});

addEventListener('pagehide',()=>{if(room)leave(true)});

window.CopperVoice={
  ROOMS,MAX,supported,start,stop,join,leave,members,
  toggleMute:()=>deaf?setDeaf(false):setMuted(!muted),toggleDeaf:()=>setDeaf(!deaf),
  get room(){return room},get muted(){return muted||deaf},get deaf(){return deaf},
  get linked(){return [...peers.values()].filter(p=>p.pc.connectionState==='connected').length},
  isSpeaking:id=>speaking.has(id===(me&&me.id)?'me':id),
  onChange:f=>{subs.add(f);return()=>subs.delete(f)},
  onSpeak:f=>{subSpeak.add(f);return()=>subSpeak.delete(f)}
};
})();
