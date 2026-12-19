// 起動を高速化: キャッシュ済みの静的ファイルを通信待ちなしで表示する。
// HTMLなど非バージョン固定の資産は背後で再検証して次の起動に反映。
// 祝日・競馬のJSONは毎回サーバーで確認し、オフライン時のみ保存版を利用する。
const CACHE='nagame-calendar-static-v32-atomic-migration-pending';
const ASSETS=['./','./index.html','./styles.css?v=20261208-turf-graded','./app.js?v=1216-4-migration-pending','./market.js?v=1216-4-migration-pending','./atomic-bootstrap.mjs?v=1216-4-migration-pending','./snapshot-store.mjs?v=1216-4-migration-pending','./holidays.js?v=20261208-official-revision','./races.js?v=20261208-official-revision','./data/holidays.json','./data/races.json','./manifest.webmanifest','./icon-warm-192.png','./icon-warm-512.png'];
const PINNED=new Map(Object.entries({"./":"sha256-uGysJLQwJbQJ/sCiEckkOjmPmLZXef6FTkG9uj6O7/E=","./index.html":"sha256-uGysJLQwJbQJ/sCiEckkOjmPmLZXef6FTkG9uj6O7/E=","./atomic-bootstrap.mjs?v=1216-4-migration-pending":"sha256-Y/chxfHxsimmc6PRot9SlcPO3gRIO0mwZDCKWngU47E=","./snapshot-store.mjs?v=1216-4-migration-pending":"sha256-aAw7QExhBFdBnRasWR70VLayKTfW7q9CAGeyaXZBIAs=","./app.js?v=1216-4-migration-pending":"sha256-5HrTfQNSQXv7e/MnQpGp0xk1qvNJ64T3HUzXM/kGWmk=","./market.js?v=1216-4-migration-pending":"sha256-v/BbkX9wWbzviftEr8m0irpnnXqKmNHmwNrTtBS7YLM="}).map(([k,digest])=>[new URL(k,self.registration.scope).href,digest]));
const paths=new Set(ASSETS.map(asset=>new URL(asset,self.registration.scope).pathname));
const JSON_PATHS=new Set(['./data/holidays.json','./data/races.json'].map(asset=>new URL(asset,self.registration.scope).pathname));
const REVALIDATE_PATHS=new Set(['./','./index.html','./holidays.js','./races.js','./manifest.webmanifest'].map(asset=>new URL(asset,self.registration.scope).pathname));

self.addEventListener('install',event=>{
  event.waitUntil(caches.open(CACHE).then(cache=>cache.addAll(ASSETS.map(k=>{
    const url=new URL(k,self.registration.scope).href;
    return new Request(url,{cache:'reload',integrity:PINNED.get(url)||''});
  }))).then(()=>self.skipWaiting()));
});
self.addEventListener('activate',event=>{
  event.waitUntil(caches.keys().then(keys=>Promise.all(
    keys.filter(key=>key.startsWith('nagame-calendar-static-')&&key!==CACHE).map(key=>caches.delete(key))
  )).then(()=>self.clients.claim()));
});
self.addEventListener('fetch',event=>{
  if(event.request.method!=='GET')return;
  const url=new URL(event.request.url);
  if(url.origin!==self.location.origin||!paths.has(url.pathname))return;

  const cacheReady=caches.open(CACHE);
  const saved=cacheReady.then(cache=>cache.match(event.request));
  const digest=PINNED.get(url.href);
  const mustBeFresh=!digest&&(JSON_PATHS.has(url.pathname)||event.request.cache==='no-store');

  async function fromNetwork(cacheControl){
    const response=digest?await fetch(url.href,{cache:'reload',integrity:digest}):await fetch(event.request,cacheControl?{cache:cacheControl}:undefined);
    if(response.ok){
      const cache=await cacheReady;
      await cache.put(event.request,response.clone()).catch(()=>{});
    }
    return response;
  }
  // Service Worker内の応答はキャッシュ優先。ただしHTML等は返却後に更新確認。
  // waitUntilをfetchイベントの同期部分で登録し、iOSでも処理を保持させる。
  if(!digest&&!mustBeFresh&&REVALIDATE_PATHS.has(url.pathname)){
    event.waitUntil(saved.then(cached=>{
      if(cached)return fromNetwork('no-cache').catch(()=>{});
    }).catch(()=>{}));
  }
  event.respondWith((async()=>{
    const cached=await saved;
    if(cached&&!mustBeFresh)return cached;
    try{return await fromNetwork(mustBeFresh?'no-store':undefined);}
    catch(error){if(cached)return cached;throw error;}
  })());
});
