"""Synthetic persistent Chromium profiles and process-group SIGKILL, no production access."""
import argparse, asyncio, importlib.util, json, subprocess, sys
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Thread
from http.server import ThreadingHTTPServer
from playwright.async_api import async_playwright
args=argparse.ArgumentParser()
for arg in ('support','old','draft','candidate','chromium'):
 args.add_argument(arg,type=Path)
a=args.parse_args()
a=argparse.Namespace(**{k:v.resolve() for k,v in vars(a).items()})
sys.argv=[str(a.support),str(a.old),str(a.chromium)]
spec=importlib.util.spec_from_file_location('rollout_support',a.support)
support=importlib.util.module_from_spec(spec)
spec.loader.exec_module(support)
SKIP_SW="""()=>{
 navigator.serviceWorker.register=()=>Promise.reject(new Error('disabled for persisted migration test'));
}"""
INTERRUPT="""()=>{
 const wanted=Number(new URL(location.href).searchParams.get('kill'));
 if(!wanted)return;
 let commits=0;
 const proto=IDBTransaction.prototype, d=Object.getOwnPropertyDescriptor(proto,'oncomplete');
 Object.defineProperty(proto,'oncomplete',{...d,set(fn){
   if(this.mode!=='readwrite'||!this.objectStoreNames.contains('generations'))return d.set.call(this,fn);
   return d.set.call(this,function(event){
     if(++commits===wanted){window.fixtureCommitCount=commits;return;}
     return fn.call(this,event);
   });
 }});
}"""
READ_DISK="""async()=>new Promise((resolve,reject)=>{
 const r=indexedDB.open('nagame-isolated-atomic-restore-v1',1);
 r.onerror=()=>reject(r.error);
 r.onsuccess=()=>{
   const db=r.result,tx=db.transaction('generations','readonly'),q=tx.objectStore('generations').get('snapshot');
   tx.oncomplete=()=>{db.close();resolve(q.result)};
   tx.onabort=()=>{db.close();reject(tx.error)};
 };
})"""
LEGACY_KEYS=['nagame-calendar-v1','nagame-calendar-records-v1','nagame-market-closes-v1',*support.KEYS]
async def open_raw(pw,profile,page_url,width):
 marker=profile/'DevToolsActivePort'
 marker.unlink(missing_ok=True)
 proc=subprocess.Popen([str(a.chromium),*support.FLAGS,'--remote-debugging-address=127.0.0.1','--remote-debugging-port=0',
  '--user-data-dir='+str(profile),'about:blank'],stdin=subprocess.DEVNULL,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,start_new_session=True)
 try:
  for _ in range(250):
   if marker.exists() and marker.stat().st_size:break
   assert proc.poll() is None
   await asyncio.sleep(.025)
  b=await pw.chromium.connect_over_cdp('http://127.0.0.1:'+marker.read_text().splitlines()[0])
  ctx=b.contexts[0];p=ctx.pages[0]
  assert p.url=='about:blank'
  await ctx.route('**/*',lambda r:r.continue_() if r.request.url.startswith(page_url.split('/index.html')[0]+'/') else r.abort())
  await p.set_viewport_size({'width':width,'height':820})
  await p.add_init_script(f"({SKIP_SW})()");await p.add_init_script(f"({INTERRUPT})()")
  return proc,b,p
 except BaseException:
  await support.kill(proc);raise
async def stage(pw,s,origin,w,profile,edition,action):
 s.edition=edition
 proc,b,p=await open_raw(pw,profile,origin,w)
 try:
  await action(proc,b,p)
  if proc.poll() is None:await support.close(proc,b)
 finally:await support.kill(proc)
def group_values(snap):
 g=snap['groups']
 return (g['calendar']['events'][0]['title'],g['diary']['records'][0]['title'],g['market']['entries'][0]['nikkei'])
async def run(pw,s,url,w,edition,mode):
 should_pending=mode!='finalized'
 label='draft' if edition==a.draft else 'candidate'
 with TemporaryDirectory(prefix='nagame-crash-') as tmp:
  profile=Path(tmp)
  async def initial(_,__,p):
   await support.ready(p,url,False);await support.restore(p,support.A)
   await p.evaluate("""keys=>{
      localStorage.setItem(keys[0],'{"central":true,"local":true,"g2":false,"g3":true}');
      localStorage.setItem(keys[1],'x'.repeat(43));
      localStorage.setItem(keys[2],'["2026-12-07"]');
   }""",support.KEYS)
   assert support.data(await support.backup(p))==support.data(support.A)
  await stage(pw,s,url,w,profile,a.old,initial)
  captured={}
  async def interrupt(proc,_,p):
   wanted=1 if should_pending else 2
   p.on('pageerror',lambda err:print('pageerror',err,flush=True));p.on('console',lambda msg:print('console',msg.text,flush=True) if msg.type=='error' else None)
   await p.goto(url+'?kill='+str(wanted),wait_until='domcontentloaded')
   try:await p.wait_for_function('n=>window.fixtureCommitCount===n',arg=wanted,timeout=7000)
   except Exception:
    print('DEBUG',label,wanted,await p.evaluate("""({scripts:[...document.scripts].map(s=>s.src),msg:document.querySelector('#atomicStartupMessage')?.textContent,build:document.documentElement.dataset.atomicBuild,count:window.fixtureCommitCount,keys:Object.keys(localStorage)})"""),flush=True)
    raise
   assert not await p.evaluate('Boolean(window.AtomicCalendar)')
   snap=await p.evaluate(READ_DISK)
   assert group_values(snap)==('架空予定A','架空日記A',111)
   assert ('migrationPending' in snap)==(should_pending and label=='candidate')
   assert snap['rev']==(1 if should_pending else 2)
   captured['oldbytes']=await p.evaluate('keys=>keys.map(k=>localStorage.getItem(k))',LEGACY_KEYS)
   await support.kill(proc)
   assert proc.returncode==-9
  await stage(pw,s,url,w,profile,edition,interrupt)
  persisted={}
  async def rollback(_,__,p):
   await support.ready(p,url,False)
   assert not await p.evaluate('Boolean(window.AtomicCalendar)')
   assert await p.evaluate('keys=>keys.map(k=>localStorage.getItem(k))',LEGACY_KEYS)==captured['oldbytes']
   assert support.data(await support.backup(p))==support.data(support.A)
   await support.restore(p,support.B)
   assert support.data(await support.backup(p))==support.data(support.B)
   persisted['oldbytes']=await p.evaluate('keys=>keys.map(k=>localStorage.getItem(k))',LEGACY_KEYS)
  await stage(pw,s,url,w,profile,a.old,rollback)
  async def reopen(_,__,p):
   await p.goto(url,wait_until='domcontentloaded')
   await p.wait_for_function('Boolean(document.documentElement.dataset.atomicBuild)')
   want=support.B if should_pending else support.A
   actual=await support.backup(p)
   values=(actual['events'][0]['title'],actual['records'][0]['title'],actual['marketEntries'][0]['nikkei'])
   assert (await p.evaluate('keys=>keys.map(k=>localStorage.getItem(k))',LEGACY_KEYS))==persisted['oldbytes']
   if label=='draft':
    assert support.data(actual)==support.data(support.A)
    assert support.data(actual)!=support.data(want)
    print(w,label,mode,'REPRODUCED old screen wrote B, draft reopened',values,flush=True)
   else:
    assert support.data(actual)==support.data(want)
    snap=await p.evaluate(READ_DISK)
    assert snap['rev']==2 and not ('migrationPending' in snap)
    assert snap['groups']['market']['skipped']==['2026-12-07']
    print(w,label,mode,'PASS SIGKILL -9, main rollback A→B, candidate reopened',values,flush=True)
  await stage(pw,s,url,w,profile,edition,reopen)
async def main():
 with ThreadingHTTPServer(('127.0.0.1',0),support.Handler) as s:
  s.edition=a.old
  thread=Thread(target=s.serve_forever,daemon=True);thread.start()
  url=f'http://127.0.0.1:{s.server_port}/index.html'
  try:
   async with async_playwright() as pw:
    for w in (390,1280):
     await run(pw,s,url,w,a.draft,'pending')
     for mode in ('pending','finalized'):await run(pw,s,url,w,a.candidate,mode)
  finally:s.shutdown();thread.join()
if __name__=='__main__':asyncio.run(main())
