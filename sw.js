/* LeectureNote: only public, same-origin static files are cached. */
'use strict';
const CACHE='leecturenote-public-v2';
const PREFIX='leecturenote-public-';
const BASE=new URL('./',self.location.href);
const url=p=>new URL(p,BASE).href;
const shell=['index.html','app.webmanifest','icon-192.png','icon-512.png','tikz.bin','NOTICE.txt'];
const imgRE=/^images\/[a-f0-9-]{36}\.(?:png|jpg|webp)$/i;
function publicPath(request){
 const u=new URL(request.url);
 if(request.method!=='GET'||u.origin!==BASE.origin||!u.pathname.startsWith(BASE.pathname)||request.headers.has('Authorization'))return null;
 const p=u.pathname.slice(BASE.pathname.length);
 if(p===''||p==='index.html')return 'index.html';
 if(p==='notes.json'||shell.includes(p)||imgRE.test(p))return p;
 return null;
}
async function fetchPublic(p,signal){
 const r=await fetch(url(p),{cache:'reload',credentials:'omit',redirect:'error',signal});
 if(p==='notes.json'&&r.status===404)return new Response('[]',{headers:{'Content-Type':'application/json'}});
 if(!r.ok||r.type==='opaque')throw Error('Could not save '+p+' ('+r.status+')');
 return r;
}
async function notesData(r){
 const notes=await r.clone().json();
 if(!Array.isArray(notes)||notes.some(n=>!n||typeof n.body!=='string'))throw Error('Invalid public notes');
 return notes;
}
async function install(){
 const c=await caches.open(CACHE);
 // Critical shell files must all be present before the worker becomes active.
 await Promise.all(shell.map(async p=>c.put(url(p),await fetchPublic(p))));
 // Public notes are optional at install time; Save offline can retry later.
 try{const r=await fetchPublic('notes.json');await notesData(r);await c.put(url('notes.json'),r)}catch{}
 await self.skipWaiting();
}
self.addEventListener('install',e=>e.waitUntil(install()));
self.addEventListener('activate',e=>e.waitUntil((async()=>{
 for(const k of await caches.keys())if(k.startsWith(PREFIX)&&k!==CACHE)await caches.delete(k);
 await self.clients.claim();
})()));
async function serve(p){
 const c=await caches.open(CACHE);
 // Package and images use immutable names or this versioned cache.
 if(p!=='index.html'&&p!=='notes.json'){
  const hit=await c.match(url(p));
  if(hit)return hit;
 }
 const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),8000);
 try{
  const r=await fetchPublic(p,controller.signal);
  if(p==='notes.json')await notesData(r);
  try{await c.put(url(p),r.clone())}catch{}
  return r;
 }catch{
  const saved=await c.match(url(p));
  if(saved)return saved;
  return new Response('Not available offline. Reconnect and save offline.',{status:503,headers:{'Content-Type':'text/plain'}});
 }finally{clearTimeout(timer)}
}
self.addEventListener('fetch',e=>{const p=publicPath(e.request);if(p!==null)e.respondWith(serve(p))});
let refreshTask=null;
async function refresh(){
 const c=await caches.open(CACHE),controller=new AbortController(),timer=setTimeout(()=>controller.abort(),80000);
 try{
  const response=await fetchPublic('notes.json',controller.signal),notes=await notesData(response),paths=new Set();
  for(const n of notes)for(const m of n.body.matchAll(/\\includegraphics(?:\[[^\]]*\])?\{(images\/[a-f0-9-]{36}\.(?:png|jpg|webp))\}/gi))if(imgRE.test(m[1]))paths.add(m[1]);
  // Retain any previous usable offline copy until all requested files are ready.
  const queue=[...paths];
  await Promise.all(Array.from({length:Math.min(4,queue.length)},async()=>{while(queue.length){const p=queue.shift();if(!await c.match(url(p)))await c.put(url(p),await fetchPublic(p,controller.signal));}}));
  await c.put(url('notes.json'),response);
  return {count:notes.length};
 }finally{clearTimeout(timer)}
}
self.addEventListener('message',e=>{
 if(e.data!=='refresh'||!e.ports[0])return;
 if(!refreshTask)refreshTask=refresh().catch(err=>({error:String(err.message||err)})).finally(()=>{refreshTask=null});
 e.waitUntil(refreshTask.then(result=>e.ports[0].postMessage(result)));
});
