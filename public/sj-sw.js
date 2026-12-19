// Scramjet's bundle grabs URL.createObjectURL and binds it the moment it is imported — and a
// service worker has no createObjectURL at all, so the import throws and the worker never gets
// as far as registering a fetch handler. That is why the whole engine looked dead: every
// Scramjet tab failed with "ServiceWorker script evaluation failed" and fell back to Lite.
// The proxy path itself never calls these; the stub only keeps the module from crashing on load.
if (!self.URL.createObjectURL) {
  self.URL.createObjectURL = () => { throw new Error('createObjectURL is unavailable in a service worker'); };
  self.URL.revokeObjectURL = () => {};
}

importScripts('/scramjet/scramjet.js','/controller/controller.sw.js');
addEventListener('install',()=>skipWaiting());
addEventListener('activate',e=>e.waitUntil(clients.claim()));
function copperFaultResponse(err){
  const detail=String(err&&err.message||err||'proxy request failed').slice(0,200);
  const payload=JSON.stringify({copperFault:{detail}}).replace(/</g,()=>String.fromCharCode(92)+'u003c');
  return new Response(`<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Copper proxy fault</title><style>html,body{height:100%;margin:0}body{display:grid;place-items:center;background:#080808;color:#c98b5f;font:13px ui-monospace,monospace}</style></head><body><p>Copper proxy fault</p><script>try{parent.postMessage(${payload},'*')}catch(e){}</script></body></html>`,{status:200,headers:{'content-type':'text/html; charset=utf-8','cache-control':'no-store','cross-origin-embedder-policy':'credentialless'}});
}
addEventListener('fetch',e=>{
  if(!$scramjetController.shouldRoute(e))return;
  e.respondWith(Promise.resolve().then(()=>$scramjetController.route(e)).catch(err=>copperFaultResponse(err)));
});
