/* chat data layer: Supabase (username + password accounts, realtime). The chat page only talks to window.ChatAPI,
   so tests can swap in a fake one. Setup steps are in supabase/SETUP.md.
   Accounts: Supabase wants an email to log in, so we sign people up with a hidden address <username>@<emailDomain>.
   No mail is ever sent to it. The optional real email is kept separately for password recovery. */
(()=>{
if(window.ChatAPI)return;
const cfg=window.COPPER_SUPABASE||{};
const DOMAIN=(cfg.emailDomain||'members.copper-chat.app').toLowerCase();   // must match 'email_domain' in the bot_config table
const configured=!!(cfg.url&&cfg.key&&window.supabase);
const sb=configured?window.supabase.createClient(cfg.url,cfg.key,{auth:{persistSession:true,autoRefreshToken:true,detectSessionInUrl:false}}):null;
const synth=u=>String(u||'').trim().toLowerCase()+'@'+DOMAIN;
let uid=null;
// The recovery email is gmail-only: a burner address there is useless for getting back in, and it is the only
// place a real address is ever stored. googlemail.com is the same mailbox as gmail.com in some countries.
const GMAIL=/^[^@\s]+@(gmail|googlemail)\.com$/i;
const emailProblem=raw=>{const e=String(raw||'').trim();return !e||GMAIL.test(e)?'':'use a gmail address (name@gmail.com), or leave it empty'};

const fail=e=>{
  const m=String((e&&e.message)||e||'');
  if(/slow down/i.test(m))throw new Error('slow down a little');
  if(/automod: /i.test(m))throw new Error('automod held your edit · '+m.replace(/^.*automod: /i,''));
  if(/invalid login credentials/i.test(m))throw new Error('wrong username or password');
  if(/already registered|already been registered|user_already_exists/i.test(m))throw new Error('that username is taken');
  if(/database error saving new user/i.test(m))throw new Error("that username can't be used (3-20 letters, numbers or _, and not a reserved word)");
  if(/password should be at least|weak.?password|password is known/i.test(m))throw new Error('pick a stronger password (8+ characters)');
  if(/rate limit|too many requests|over_request_rate_limit/i.test(m))throw new Error('too many tries right now, wait a minute and try again');
  if(/signups? (are )?(not allowed|disabled)/i.test(m))throw new Error('sign-ups are switched off');
  if(/anonymous sign-ins are disabled/i.test(m))throw new Error('chat is not switched on yet');
  if(e&&e.code==='23505'&&/reports/i.test(m))throw new Error('you already reported that message');
  if(e&&e.code==='23505')throw new Error('that already exists');
  if(e&&e.code==='23514')throw new Error("that isn't allowed (check the length and characters)");
  if((e&&e.code==='42501')||/row-level security|permission denied/i.test(m))throw new Error("you can't do that right now (read-only channel, timed out or banned)");
  if(/failed to fetch|networkerror|load failed/i.test(m))throw new Error("couldn't reach the chat server · check your connection");
  throw new Error(m||'something went wrong');
};
const ok=async p=>{const r=await p;if(r.error)fail(r.error);return r.data};
const PUB_BASE='id,username,display_name,color,avatar,avatar_url,banner_url,pronouns,bio,role,created_at';
// avatar_decoration is a newer column (added by supabase/chat-v8-automod.sql). Until that script has been run, everything
// keeps working without it: the first request that mentions it fails, we notice, and fall back to the old list.
const has={avatar_decoration:true,profile_decoration:true};   // each new column is dropped on its own if the database does not have it yet
const pubCols=()=>PUB_BASE+Object.keys(has).filter(k=>has[k]).map(k=>','+k).join('');
const noDeco=e=>{const m=String((e&&(e.message||e.details))||'');let hit=false;for(const k of Object.keys(has))if(has[k]&&m.includes(k)){has[k]=false;hit=true}return hit};
const withPub=async make=>{ // make(cols) -> a Supabase query. Retries once without the new column.
  let r=await make(pubCols());
  for(let i=0;i<2&&r.error&&noDeco(r.error);i++)r=await make(pubCols());
  if(r.error)fail(r.error);return r.data};
const MSG='id,channel_id,dm_id,user_id,content,gif_url,reply_to,deleted,edited_at,created_at,reactions(user_id,emoji),reply:messages!reply_to(id,user_id,content,deleted,gif_url)';
const col=s=>s.dm?'dm_id':'channel_id',val=s=>s.dm||s.channel;
const clean=r=>{ // reactions come back as a list of {user_id,emoji} (only the active ones)
  r.reactions=r.reactions||[];return r};

window.ChatAPI={
  configured,
  emailProblem,
  /* ----- accounts ----- */
  async start(){ // -> profile of the signed-in person, or null (show the sign-in page)
    const {data:{session}}=await sb.auth.getSession();
    if(!session)return null;
    uid=session.user.id;
    const p=await withPub(c=>sb.from('profiles').select(c).eq('id',uid).maybeSingle());
    if(!p){await sb.auth.signOut();uid=null;return null}   // leftover session from an account that no longer exists
    return p;
  },
  async signUp({username,password,email}){
    const u=String(username||'').trim().toLowerCase(),em=String(email||'').trim();
    const prob=emailProblem(em);if(prob)throw new Error(prob);
    const r=await sb.auth.signUp({email:synth(u),password,options:{data:{username:u,recovery_email:em}}});
    if(r.error)fail(r.error);
    if(!r.data.session)throw new Error('chat sign-ups are not ready yet (the owner must turn off "Confirm email" in Supabase)');
    return this.start();
  },
  async signIn({username,password}){
    const r=await sb.auth.signInWithPassword({email:synth(username),password});
    if(r.error)fail(r.error);
    return this.start();
  },
  async signOut(){await sb.auth.signOut();uid=null},
  async changePassword(oldPw,newPw){
    const me=await ok(sb.from('profiles').select('username').eq('id',uid).single());
    const r=await sb.auth.signInWithPassword({email:synth(me.username),password:oldPw});
    if(r.error)throw new Error('your current password is wrong');
    const u=await sb.auth.updateUser({password:newPw});if(u.error)fail(u.error);
  },
  async myRecoveryEmail(){const d=await ok(sb.from('profiles_private').select('recovery_email').eq('id',uid).maybeSingle());return d&&d.recovery_email||''},
  async setRecoveryEmail(e){const v=String(e||'').trim();const prob=emailProblem(v);if(prob)throw new Error(prob);await ok(sb.rpc('set_recovery_email',{e:v}))},
  async myBan(){const d=await ok(sb.from('bans').select('until,reason').eq('user_id',uid).maybeSingle());
    return d&&(!d.until||new Date(d.until)>new Date())?d:null},
  async deleteMe(){
    for(const b of ['avatars','banners']){ // remove uploaded images first (best effort), then the account
      try{const l=await sb.storage.from(b).list(uid);if(l.data&&l.data.length)await sb.storage.from(b).remove(l.data.map(f=>uid+'/'+f.name))}catch{}}
    await ok(sb.rpc('delete_me'));await sb.auth.signOut();uid=null},
  get decorationsSaved(){return has.avatar_decoration},   // false until the v6 SQL script has been run
  get effectsSaved(){return has.profile_decoration},      // false until the v7 SQL script has been run
  updateProfile:p=>withPub(c=>{
    const row={display_name:p.display_name,pronouns:p.pronouns||'',color:p.color,avatar:p.avatar,bio:p.bio||'',avatar_url:p.avatar_url||null,banner_url:p.banner_url||null};
    if(has.avatar_decoration)row.avatar_decoration=p.avatar_decoration||null;
    if(has.profile_decoration)row.profile_decoration=p.profile_decoration||null;
    return sb.from('profiles').update(row).eq('id',uid).select(c).single()}),
  async uploadImage(bucket,blob){ // bucket: 'avatars' | 'banners'. Files live in a folder named after you.
    const ext=blob.type==='image/webp'?'webp':blob.type==='image/png'?'png':'jpg',path=uid+'/'+Date.now()+'.'+ext;
    const r=await sb.storage.from(bucket).upload(path,blob,{contentType:blob.type,cacheControl:'31536000'});
    if(r.error)fail(r.error);
    return sb.storage.from(bucket).getPublicUrl(path).data.publicUrl;
  },
  async removeImage(url){const m=/\/storage\/v1\/object\/public\/(avatars|banners)\/(.+)$/.exec(url||'');if(m)await sb.storage.from(m[1]).remove([decodeURIComponent(m[2])])},

  /* ----- structure + people ----- */
  categories:()=>ok(sb.from('categories').select('id,name,position').order('position')),
  channels:()=>ok(sb.from('channels').select('id,category_id,name,topic,position,read_rank,write_rank').order('position')),
  members:()=>withPub(c=>sb.from('profiles').select(c).order('created_at').limit(1000)),

  /* ----- messages (scope is {channel:id} or {dm:id}) ----- */
  async messages(scope,before){
    let q=sb.from('messages').select(MSG).eq(col(scope),val(scope)).eq('deleted',false).eq('reactions.active',true);
    if(before)q=q.lt('created_at',before);
    const d=await ok(q.order('created_at',{ascending:false}).limit(60));
    return d.reverse().map(clean);
  },
  async message(id){const d=await ok(sb.from('messages').select(MSG).eq('id',id).eq('reactions.active',true).maybeSingle());return d&&clean(d)},
  async send(scope,content,replyTo,gifUrl){
    const row={user_id:uid,content,[col(scope)]:val(scope)};if(replyTo)row.reply_to=replyTo;if(gifUrl)row.gif_url=gifUrl;
    // not .single(): when automod holds a message the insert stores nothing, and PostgREST would roll the whole call back (the strike with it)
    const r=await sb.from('messages').insert(row).select('id');
    if(r.error)fail(r.error);
    if(!r.data||!r.data.length){   // held by automod (supabase/chat-v8-automod.sql): ask it why
      let why='';try{const w=await sb.rpc('automod_check',{txt:content||'',dm:!!scope.dm});why=w.data||''}catch{}
      throw new Error('automod held that message'+(why?' · '+why:''));
    }
    return this.message(r.data[0].id);
  },
  async edit(id,content){await ok(sb.from('messages').update({content}).eq('id',id))},
  async remove(id){await ok(sb.from('messages').update({deleted:true}).eq('id',id))},
  async report(id,reason){await ok(sb.from('reports').insert({message_id:id,reporter_id:uid,reason:(reason||'').slice(0,200)}))},
  async react(id,emoji){await ok(sb.rpc('toggle_reaction',{mid:id,emo:emoji}))},
  onScope(scope,cb){ // live messages and reactions of one channel or DM
    const f=col(scope)+'=eq.'+val(scope),key=(scope.dm?'dm-':'room-')+val(scope);
    const c=sb.channel(key)
      .on('postgres_changes',{event:'*',schema:'public',table:'messages',filter:f},p=>{
        if(p.new&&p.new.id)cb({type:'message',row:p.new});
        else if(p.eventType==='DELETE'&&p.old&&p.old.id)cb({type:'gone',id:p.old.id})})
      .on('postgres_changes',{event:'*',schema:'public',table:'reactions',filter:f},p=>{if(p.new&&p.new.message_id)cb({type:'reaction',row:p.new})})
      .subscribe();
    return()=>sb.removeChannel(c);
  },
  presence(me,cb,meta){ // who is here right now, plus each person's short status. off.update({st}) changes yours
    const c=sb.channel('copper-online',{config:{presence:{key:me.id}}});
    const read=()=>{const o={},st=c.presenceState();for(const k of Object.keys(st)){const m=st[k]&&st[k][st[k].length-1]||{};o[k]={st:String(m.st||'').slice(0,40)}}return o};
    c.on('presence',{event:'sync'},()=>cb(read())).subscribe(async s=>{if(s==='SUBSCRIBED')await c.track({at:Date.now(),...(meta||{})})});
    const off=()=>sb.removeChannel(c);off.update=m=>c.track({at:Date.now(),...m}).catch(()=>{});return off;
  },
  onAll(cb){ // every new channel message you are allowed to read (drives unread dots and @mentions)
    const c=sb.channel('copper-all').on('postgres_changes',{event:'INSERT',schema:'public',table:'messages'},p=>{if(p.new&&p.new.id&&p.new.channel_id)cb(p.new)}).subscribe();
    return()=>sb.removeChannel(c);
  },
  async recent(){ // a light look at the latest messages, to work out what is unread
    const d=await ok(sb.from('messages').select('channel_id,user_id,content,created_at').not('channel_id','is',null).eq('deleted',false).order('created_at',{ascending:false}).limit(400));
    return d||[];
  },
  rt:(name,config)=>sb.channel(name,config),   // a bare realtime channel, for voice.js
  rtOff:c=>sb.removeChannel(c),
  typing(key,cb){ // "someone is typing" travels as a live signal only, nothing is stored
    const c=sb.channel('typing-'+key,{config:{broadcast:{self:false}}}).on('broadcast',{event:'typing'},p=>{if(p.payload&&p.payload.id)cb(p.payload.id)}).subscribe();
    return{send:()=>{c.send({type:'broadcast',event:'typing',payload:{id:uid}})},off:()=>sb.removeChannel(c)};
  },

  /* ----- friends + DMs ----- */
  friendships:()=>ok(sb.from('friendships').select('id,requester,addressee,status,created_at').order('created_at',{ascending:false})),
  friendRequest:username=>ok(sb.rpc('friend_request',{uname:username})),
  async friendRespond(id,accept){await ok(sb.rpc('friend_respond',{req:id,accept}))},
  async friendRemove(other){await ok(sb.rpc('friend_remove',{other}))},
  onFriends(cb){const c=sb.channel('my-friends').on('postgres_changes',{event:'*',schema:'public',table:'friendships'},p=>cb(p)).subscribe();return()=>sb.removeChannel(c)},
  dms:()=>ok(sb.from('dms').select('id,user_a,user_b,last_message_at,last_sender,a_read_at,b_read_at')),
  openDm:other=>ok(sb.rpc('open_dm',{other})),
  async markDmRead(id){await ok(sb.rpc('mark_dm_read',{did:id}))},
  onDms(cb){const c=sb.channel('my-dms').on('postgres_changes',{event:'*',schema:'public',table:'dms'},p=>{if(p.new&&p.new.id)cb(p.new)}).subscribe();return()=>sb.removeChannel(c)},

  /* ----- GIFs (Klipy). The key comes from config.local.js as klipyKey ----- */
  gifsOn:!!cfg.klipyKey,
  async gifs(q,page){
    if(!cfg.klipyKey)throw new Error('gifs are not switched on yet (add klipyKey to config.local.js)');
    const qs=new URLSearchParams({page:page||1,per_page:24,rating:cfg.klipyRating||'pg',customer_id:uid||'anon'});if(q)qs.set('q',q);
    let r;try{r=await fetch('https://api.klipy.com/api/v1/'+encodeURIComponent(cfg.klipyKey)+'/gifs/'+(q?'search':'trending')+'?'+qs)}catch{throw new Error("couldn't reach the gif service")}
    if(r.status===401||r.status===403)throw new Error('the gif key was rejected');
    if(r.status===429)throw new Error('too many gif searches, wait a bit');
    if(!r.ok)throw new Error('gif search failed ('+r.status+')');
    const j=await r.json(),page_=j&&j.data;if(!j||!j.result||!page_)throw new Error('gif search failed');
    const pick=(f,order)=>{for(const k of order){const g=f&&f[k]&&f[k].gif;if(g&&/^https:\/\//.test(g.url||''))return g}return null};
    const items=(page_.data||[]).filter(g=>g&&g.type!=='ad'&&g.file).map(g=>{const pv=pick(g.file,['sm','xs','md','hd']),big=pick(g.file,['md','sm','hd','xs']);
      return pv&&big?{slug:g.slug,title:g.title||'gif',preview:pv.url,url:big.url,w:big.width||pv.width||0,h:big.height||pv.height||0}:null}).filter(Boolean);
    return{items,hasNext:!!page_.has_next};
  },

  /* ----- moderation ----- */
  async recordIp(){ // tells the server which address you come from (used by IP bans)
    if(this._ip)return;
    try{const t=await(await fetch('https://www.cloudflare.com/cdn-cgi/trace')).text(),m=/^ip=(.+)$/m.exec(t);if(m){this._ip=m[1].trim();await sb.rpc('record_ip',{addr:this._ip})}}catch{}
  },
  adminUsers:()=>ok(sb.rpc('admin_users')),
  async banIp(id){await ok(sb.rpc('ban_ip',{target:id,why:''}))},
  async unbanIp(id){await ok(sb.rpc('unban_ip',{target:id}))},
  async ban(id,minutes){await ok(sb.rpc('ban_user',{target:id,minutes:minutes||null,why:''}))},
  async unban(id){await ok(sb.rpc('unban_user',{target:id}))},
  async setRole(id,role){await ok(sb.rpc('set_role',{target:id,new_role:role}))}
};
})();
