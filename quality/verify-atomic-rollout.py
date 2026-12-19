"""Chromium (local, synthetic only): python quality/verify-atomic-rollout.py MAIN_DIRECTORY CHROMIUM.
MAIN_DIRECTORY must be a clean checkout/export of the main commit, not a user's live PWA.
Requires Python playwright. External requests are disabled except the synthetic HTTP origin.
"""
import asyncio, json, os, signal, subprocess, sys
from contextlib import suppress
from copy import deepcopy
from functools import partial
from http.server import SimpleHTTPRequestHandler,ThreadingHTTPServer
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Thread
from playwright.async_api import async_playwright, expect, Error

SITE=Path(__file__).resolve().parent.parent
BASE=Path(sys.argv[1]).resolve()
CHROME=Path(sys.argv[2]).resolve()
assert BASE.is_dir() and BASE!=SITE and CHROME.is_file()
FIELDS=('events','templates','records','marketEntries')
DAY='2026-12-08'
def fixture(label,n):
 return dict(app='nagame-calendar',version=3,events=[dict(id='plan',date=DAY,title='架空予定'+label,time='09:00',color='mint')],
  templates=[dict(id='button',title='架空ボタン'+label,color='mint')],
  records=[dict(id='diary',date=DAY,title='架空日記'+label,body='見本'+label,color='mint',createdAt='',updatedAt='')],
  marketEntries=[dict(date=DAY,nikkei=n,nikkeiChange=1,topix=n+10,topixChange=2,growth250=n+20,growth250Change=-3)])
A,B=fixture('A',111),fixture('B',222)
FLAGS=['--no-sandbox','--no-proxy-server','--disable-background-networking',
 '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1']
KEYS=['nagame-calendar-display-v2','nagame-market-sync-code-v1','nagame-market-sync-deleted-v1']
class Handler(SimpleHTTPRequestHandler):
 def log_message(self,*_):pass
 def do_GET(self):
  # Mutable delivery simulates a same-URL PWA upgrade, with old clients still open.
  self.directory=str(self.server.edition)
  super().do_GET()
 def end_headers(self):
  self.send_header('Cache-Control','no-store');super().end_headers()
async def ready(page,url,integrated):
 await page.goto(url,wait_until='domcontentloaded')
 if integrated:
  try:
   await expect(page.locator('html')).to_have_attribute('data-atomic-build','integrated-1216-migration-pending',timeout=6000)
  except AssertionError:
   print('BOOT',await page.evaluate("""({scripts:[...document.scripts].map(s=>s.src),msg:document.querySelector('#atomicStartupMessage')?.textContent,state:document.documentElement.dataset.calendarReady,c:navigator.serviceWorker.controller?.scriptURL})"""),flush=True)
   raise
 else:await page.wait_for_function('!!window.MarketArchive')
async def restore(p,fixture,works=True):
 if not await p.locator('#importBtn').is_visible(): await p.locator('#settingsBtn').click()
 p.once('dialog',lambda d:d.accept())
 async with p.expect_file_chooser() as pick:await p.locator('#importBtn').click()
 await (await pick.value).set_files(dict(name='fixture.json',mimeType='application/json',buffer=json.dumps(fixture).encode()))
 await expect(p.locator('#toastText')).to_contain_text('を読み込みました' if works else '読み込めません')
async def backup(p):
 if await p.locator('#recordOverlay .close-btn').is_visible():await p.locator('#recordOverlay .close-btn').click()
 if not await p.locator('#exportBtn').is_visible():await p.locator('#settingsBtn').click()
 async with p.expect_download(timeout=7000) as dl:await p.locator('#exportBtn').click()
 data=json.loads(Path(await (await dl.value).path()).read_bytes())
 assert set(data)==set(FIELDS)|{'app','version','exportedAt'}
 return data
def data(b):return {k:b[k] for k in FIELDS}
async def close_settings(p):
 if await p.locator('#settingsOverlay .close-btn').is_visible():await p.locator('#settingsOverlay .close-btn').click()
async def add_plan(p,title):
 await close_settings(p)
 await p.locator('#showPlansBtn').click()
 await p.locator('button[data-date="'+DAY+'"]').click()
 await p.locator('#eventTitle').fill(title)
 await p.locator('#saveEventBtn').click()
 await expect(p.locator('#toastText')).to_contain_text('を登録しました')
async def edit_diary(p,body='統合版で編集した架空本文'):
 await close_settings(p)
 await p.locator('#showRecordsBtn').click()
 await p.locator('button[data-date="'+DAY+'"]').click()
 await p.locator('#existingRecords .record-item').first.click()
 await p.locator('#recordReadEdit').click()
 await p.locator('#recordBody').fill(body)
 await p.locator('#saveRecordBtn').click()
 await expect(p.locator('#toastText')).to_contain_text('更新')
async def edit_close(p,close='333'):
 if await p.locator('#recordOverlay .close-btn').is_visible():await p.locator('#recordOverlay .close-btn').click()
 await p.locator('#showRecordsBtn').click()
 await p.locator('button[data-date="'+DAY+'"]').click()
 await p.locator('#marketEditBtn').click()
 await p.locator('#marketNikkeiClose').fill(close)
 await p.locator('#marketForm button[type="submit"]').click()
 await expect(p.locator('#marketForm')).to_be_hidden()
async def settings(p):
 return await p.evaluate('keys=>keys.map(k=>localStorage.getItem(k))',KEYS)
async def rollout(browser,site,url,width):
 site.edition=BASE
 ctx=await browser.new_context(viewport={'width':width,'height':820},accept_downloads=True)
 try:
  await ctx.add_init_script("""(()=>{const f=fetch.bind(window);window.fetch=(r,o)=>new URL(r,location.href).origin===location.origin?f(r,o):Promise.resolve(new Response('[]'));})()""")
  old=await ctx.new_page();await ready(old,url,False)
  await restore(old,A)
  await old.evaluate("async()=>{await navigator.serviceWorker.ready;}")
  await old.wait_for_function('!!navigator.serviceWorker.controller')
  await old.evaluate("""keys=>{
    localStorage.setItem(keys[0],'{"central":true,"local":true,"g2":false,"g3":true}');
    localStorage.setItem(keys[1],'x'.repeat(43));
    localStorage.setItem(keys[2],'["2026-12-07"]');
  }""",KEYS)
  initial=await settings(old)
  site.edition=SITE
  await old.evaluate("""async()=>{
    const initial=navigator.serviceWorker.controller;
    const changed=new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>reject(Error('new worker did not take control')),8000);
      navigator.serviceWorker.addEventListener('controllerchange',()=>{
        if(navigator.serviceWorker.controller!==initial){clearTimeout(timer);resolve();}
      });
    });
    await (await navigator.serviceWorker.ready).update();
    await changed;
  }""")
  new=await ctx.new_page();new.on("pageerror",lambda e:print("BROWSER",e,flush=True));new.on("console",lambda x:print(x.text,flush=True) if x.type=="error" else None);await ready(new,url,True)
  assert data(await backup(new))==data(A)
  assert await settings(new)==initial
  assert not await new.locator('#showG2').is_checked()
  assert await new.evaluate("window.AtomicCalendar.data('market').skipped")==['2026-12-07']
  print(f'{width}px 1 PASS: real service worker update; exact A, display, synthetic sync code and exclusions preserved',flush=True)
  await restore(new,B)
  await add_plan(old,'旧画面から保存した架空予定')
  await edit_diary(old,'旧画面から保存した架空本文');await edit_close(old,'144')
  old_edited=await backup(old)
  assert any(e['title']=='旧画面から保存した架空予定' for e in old_edited['events'])
  assert old_edited['records'][0]['body']=='旧画面から保存した架空本文' and old_edited['marketEntries'][0]['nikkei']==144
  # Also verify that a stale *new* tab cannot commit over a newer revision.
  stale=await ctx.new_page();await ready(stale,url,True)
  await add_plan(new,'統合版で追加した架空予定')
  await stale.locator('button[data-date="'+DAY+'"]').click()
  await stale.locator('#eventTitle').fill('古い統合画面')
  await stale.locator('#saveEventBtn').click()
  await expect(stale.locator('#toastText')).to_contain_text('別の画面で保存')
  await ready(new,url,True)
  edited=await backup(new)
  assert [x['title'] for x in edited['events']]==['架空予定B','統合版で追加した架空予定']
  assert edited['records']==B['records'] and edited['marketEntries']==B['marketEntries'] and edited['templates']==B['templates']
  print(f'{width}px 2 PASS: old screen wrote its old store; stale new revision refused; restored B unchanged',flush=True)
  await edit_diary(new);await edit_close(new)
  out=await backup(new)
  assert any(e['title']=='統合版で追加した架空予定' for e in out['events'])
  assert out['records'][0]['body']=='統合版で編集した架空本文' and out['marketEntries'][0]['nikkei']==333
  await close_settings(new)
  await ready(new,url,True)
  assert data(await backup(new))==data(out)
  # Simulate recovering to older app in a clean fallback profile, never overwriting the original.
  site.edition=BASE
  fallback=await browser.new_context(viewport={'width':width,'height':820},accept_downloads=True)
  try:
   page=await fallback.new_page();await ready(page,url,False)
   await restore(page,out);await ready(page,url,False)
   assert data(await backup(page))==data(out)
   print(f'{width}px 3 PASS: new backup imported to fallback, exact plans/buttons, edited diary and close after restart',flush=True)
  finally:await fallback.close()
 finally:await ctx.close()

async def kill(proc):
 if proc.poll() is None:
  os.killpg(proc.pid,signal.SIGKILL)
  assert await asyncio.to_thread(proc.wait,5)==-signal.SIGKILL
async def close(proc,conn):
 with suppress(Error):await (await conn.new_browser_cdp_session()).send('Browser.close')
 assert await asyncio.to_thread(proc.wait,8)==0
async def launch(pw,profile,url,width):
 marker=profile/'DevToolsActivePort';marker.unlink(missing_ok=True)
 proc=subprocess.Popen([str(CHROME),*FLAGS,'--remote-debugging-address=127.0.0.1','--remote-debugging-port=0',
  '--user-data-dir='+str(profile),'about:blank'],stdin=subprocess.DEVNULL,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,start_new_session=True)
 try:
  for _ in range(250):
   if marker.exists() and marker.stat().st_size:break
   assert proc.poll() is None
   await asyncio.sleep(.025)
  conn=await pw.chromium.connect_over_cdp('http://127.0.0.1:'+marker.read_text().splitlines()[0])
  p=conn.contexts[0].pages[0];await p.set_viewport_size({'width':width,'height':820})
  await ready(p,url,True)
  return proc,conn,p
 except BaseException:
  await kill(proc);raise
async def durability(pw,site,url,width,mode):
 site.edition=SITE
 with TemporaryDirectory(prefix='synthetic-atomic-rollout-') as tmp:
  profile=Path(tmp);proc,conn,p=await launch(pw,profile,url,width)
  try:
   await restore(p,A);await close(proc,conn)
  finally:await kill(proc)
  proc,conn,p=await launch(pw,profile,url,width)
  try:
   if mode=='crash':
    await restore(p,B)
    await expect(p.locator('#toastText')).to_be_visible()
    await kill(proc)
   else:
    await p.evaluate("""mode=>{
     const impl=IDBObjectStore.prototype.put;window.faultCount=0;
     IDBObjectStore.prototype.put=function(...args){
      if(this.name!=='generations'||args[1]!=='snapshot')return impl.apply(this,args);
      if(this.transaction.durability!=='strict')throw Error('fixture requires strict');
      window.faultCount++;
      if(mode==='error')throw new DOMException('synthetic save failure','QuotaExceededError');
      const tx=this.transaction,r=impl.apply(this,args);
      r.addEventListener('success',()=>tx.abort(),{once:true});
      return r;
     };
    }""",mode)
    await restore(p,B,False)
    assert await p.evaluate('window.faultCount')==1
    await close(proc,conn)
  finally:await kill(proc)
  proc,conn,p=await launch(pw,profile,url,width)
  try:
   want=B if mode=='crash' else A
   assert data(await backup(p))==data(want)
   print(f'{width}px durability {mode} PASS: exact {want["events"][0]["title"]} / {want["records"][0]["title"]} / {want["marketEntries"][0]["nikkei"]}',flush=True)
   await close(proc,conn)
  finally:await kill(proc)

async def main():
 with ThreadingHTTPServer(('127.0.0.1',0),Handler) as s:
  s.edition=BASE
  thread=Thread(target=s.serve_forever,daemon=True);thread.start()
  url=f'http://127.0.0.1:{s.server_port}/index.html'
  try:
   async with async_playwright() as pw:
    browser=await pw.chromium.launch(executable_path=str(CHROME),args=FLAGS)
    try:
     for width in (390,1280):await rollout(browser,s,url,width)
    finally:await browser.close()
    for width in (390,1280):
     for mode in ('error','abort','crash'):await durability(pw,s,url,width,mode)
  finally:s.shutdown();thread.join()
if __name__=='__main__':asyncio.run(main())
