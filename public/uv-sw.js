importScripts('/baremux/index.js','/uv/uv.bundle.js','/uvconfig.js','/uv/uv.sw.js');
const uv=new UVServiceWorker();
function copperFaultResponse(err){
  const detail=String(err&&err.message||err||'proxy request failed').slice(0,200);
  const payload=JSON.stringify({copperFault:{detail}}).replace(/</g,()=>String.fromCharCode(92)+'u003c');
  return new Response(`<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Copper proxy fault</title><style>html,body{height:100%;margin:0}body{display:grid;place-items:center;background:#080808;color:#c98b5f;font:13px ui-monospace,monospace}</style></head><body><p>Copper proxy fault</p><script>try{parent.postMessage(${payload},'*')}catch(e){}</script></body></html>`,{status:200,headers:{'content-type':'text/html; charset=utf-8','cache-control':'no-store','cross-origin-embedder-policy':'credentialless'}});
}
addEventListener('fetch',e=>{
  if(!uv.route(e)){e.respondWith(fetch(e.request));return}
  e.respondWith(Promise.resolve().then(()=>uv.fetch(e)).catch(err=>copperFaultResponse(err)));
});
