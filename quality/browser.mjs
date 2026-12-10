import {chromium} from 'playwright';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {resolve,sep,extname} from 'node:path';
import {once} from 'node:events';

const mimes={'.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8','.js':'text/javascript; charset=utf-8','.json':'application/json','.png':'image/png','.webmanifest':'application/manifest+json'};
export async function serve(directory){
 const root=resolve(directory);
 const server=createServer(async(req,res)=>{
  try{
   const key=decodeURIComponent(new URL(req.url,'http://localhost').pathname);
   const path=resolve(root,'.'+(key==='/'?'/index.html':key));
   if(!path.startsWith(root+sep)||!mimes[extname(path)]){res.writeHead(404).end();return}
   const file=await readFile(path);
   res.writeHead(200,{'Content-Type':mimes[extname(path)],'Cache-Control':'no-store'}).end(file);
  }catch{res.writeHead(404).end()}
 });
 server.listen(0,'127.0.0.1');
 await once(server,'listening');
 return {url:'http://127.0.0.1:'+server.address().port+'/',close:()=>new Promise(resolve=>server.close(resolve))};
}
export const launch=()=>chromium.launch(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{});
export async function makePage(browser,url,{phone=true,fixedDate=true}={}){
 const context=await browser.newContext({
  viewport:phone?{width:390,height:844}:{width:1280,height:800},deviceScaleFactor:phone?3:1,
  ...(phone?{hasTouch:true,isMobile:true,userAgent:'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile Safari/604.1'}:{}),
  timezoneId:'Asia/Tokyo',locale:'ja-JP',serviceWorkers:'block',
 });
 await context.route('**/*',route=>route.request().url().startsWith(url)?route.continue():route.abort());
 const page=await context.newPage();
 if(fixedDate)await page.clock.setFixedTime(new Date('2026-12-05T03:00:00Z'));
 return {context,page};
}

// The second release stage is enabled only in the isolated HTML fixture.
export async function enableOutcomeFixture(page,url){
 await page.route(url,async route=>{
  const response=await route.fetch();
  const html=(await response.text()).replace('<script src="./market.js?', '<script data-market-outcomes="enabled" src="./market.js?');
  await route.fulfill({response,body:html});
 });
}
