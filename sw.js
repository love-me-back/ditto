/* Ditto 离线缓存：联网时一律先取新版，断网时用缓存。只缓存网站文件，不碰聊天资料 */
const CACHE='ditto-c5c011a4f3';
const LOCAL=["js/features/ditto-catchup.js", "./", "index.html", "manifest.json", "css/styles.css", "js/app.js", "js/backup-engine.js", "js/config.js", "js/core.js", "js/data.js", "js/features.js", "js/features/backup-actions.js", "js/features/call.js", "js/features/ditto-fanlib.js", "js/features/ditto-home.js", "js/features/ditto-install.js", "js/features/ditto-twitter.js", "js/features/envelope.js", "js/features/mood.js", "js/features/music-diary.js", "js/features/reply-library.js", "js/features/reverse-cards.js", "js/features/theme-editor.js", "js/games.js", "js/listeners.js", "js/onboarding.js", "js/state.js", "js/utils.js", "icons/apple-touch-icon.png", "icons/icon-192.png", "icons/icon-512.png", "icons/maskable-512.png"];
const CDN=["https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.4.0/css/all.min.css", "https://cdnjs.cloudflare.com/ajax/libs/jszip/3.10.1/jszip.min.js", "https://cdnjs.cloudflare.com/ajax/libs/localforage/1.10.0/localforage.min.js", "https://fonts.googleapis.com/css2?family=Noto+Serif+SC:wght@400;500;600&display=swap"];
const HOSTS=['cdnjs.cloudflare.com','cdn.jsdelivr.net','fonts.googleapis.com','fonts.gstatic.com'];
self.addEventListener('install',e=>{self.skipWaiting();e.waitUntil(caches.open(CACHE).then(c=>Promise.allSettled([...LOCAL,...CDN].map(u=>c.add(new Request(u,{mode:'cors',cache:'reload'}))))))});
self.addEventListener('activate',e=>e.waitUntil(caches.keys().then(ks=>Promise.all(ks.filter(k=>k.startsWith('ditto-')&&k!==CACHE).map(k=>caches.delete(k)))).then(()=>self.clients.claim())));
self.addEventListener('fetch',e=>{
  const req=e.request,url=new URL(req.url);if(req.method!=='GET')return;
  const own=url.origin===location.origin;if(!own&&!HOSTS.includes(url.hostname))return;
  const keep=res=>{if(res.ok||res.type==='opaque'){const copy=res.clone();e.waitUntil(caches.open(CACHE).then(c=>c.put(req,copy)))}return res};
  if(own)e.respondWith(fetch(req).then(keep).catch(()=>caches.match(req,{ignoreSearch:true}).then(r=>r||(req.mode==='navigate'?caches.match('index.html'):Response.error()))));
  else e.respondWith(caches.match(req).then(r=>r||fetch(req).then(keep)));
});
