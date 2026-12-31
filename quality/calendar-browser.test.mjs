import test,{before,after} from 'node:test';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {launch,makePage,serve} from './browser.mjs';

let site,browser;
before(async()=>{site=await serve(fileURLToPath(new URL('../',import.meta.url)));browser=await launch()});
after(async()=>{await browser?.close();await site?.close()});
async function visit(t){
 const {context,page}=await makePage(browser,site.url);
 t.after(()=>context.close());
 page.setDefaultTimeout(7000);
 await page.goto(site.url,{waitUntil:'domcontentloaded'});
 return page;
}
const day=page=>page.locator('button[data-date="2026-12-05"]');
const raceLabels=page=>day(page).locator('.race-pill').allTextContents();
async function marketDay(page,date){
 await page.locator('#showTradesBtn').click();
 await page.locator('#marketDayBtn').click();
 await page.locator('#marketDayDate').fill(date);
 return page.locator('#marketDayOverlay');
}

test('planned entry comes before turf races; both grade switches are independent and persist',async t=>{
 const page=await visit(t);
 assert.deepEqual((await raceLabels(page)).map(x=>x.slice(0,2)),['GⅡ','GⅢ']);
 await day(page).click();await page.locator('#eventTitle').fill('予定が先');await page.locator('#saveEventBtn').click();
 if(await page.locator('#dayOverlay').isVisible())await page.locator('#dayOverlay .close-btn').click();
 assert.equal(await day(page).locator('.event-pill,.race-pill').first().innerText(),'予定が先');
 await page.locator('#settingsBtn').click();
 await page.locator('#showG2').uncheck();
 assert.deepEqual((await raceLabels(page)).map(x=>x.slice(0,2)),['GⅢ']);
 await page.locator('#showG2').check();
 await page.locator('#showG3').uncheck();
 assert.deepEqual((await raceLabels(page)).map(x=>x.slice(0,2)),['GⅡ']);
 await page.reload({waitUntil:'domcontentloaded'});
 assert.deepEqual((await raceLabels(page)).map(x=>x.slice(0,2)),['GⅡ']);
 assert.equal(await day(page).locator('.event-pill,.race-pill').first().innerText(),'予定が先');
});

test('record composition events do not duplicate saved text in a mobile-size browser',async t=>{
 const page=await visit(t);
 await page.locator('#showRecordsBtn').click();await day(page).click();
 await page.locator('#recordTitle').fill('入力の検証');
 const field=page.locator('#recordBody');await field.focus();
 await field.evaluate(el=>{
  el.dispatchEvent(new CompositionEvent('compositionstart',{bubbles:true}));
  el.value='い';
  el.dispatchEvent(new InputEvent('input',{bubbles:true,inputType:'insertCompositionText',data:'い',isComposing:true}));
  el.dispatchEvent(new CompositionEvent('compositionend',{bubbles:true,data:'い'}));
 });
 assert.equal(await field.inputValue(),'い');
 await page.locator('#recordComposeBack').click();
 await page.locator('#saveRecordBtn').click();
 if(await page.locator('#recordOverlay').isVisible())await page.locator('#recordOverlay .close-btn').click();
 await page.reload({waitUntil:'domcontentloaded'});
 await page.locator('#showRecordsBtn').click();await day(page).click();
 await page.locator('#existingRecords .record-item').filter({hasText:'入力の検証'}).click();
 assert.equal(await page.locator('#recordReadBody').innerText(),'い');
});

test('mobile clipboard fallback imports CSV once, rejects duplicate and cancelled overwrite',async t=>{
 const page=await visit(t);
 const dialogs=[];
 page.on('dialog',async d=>{dialogs.push(d.message());await (d.type()==='confirm'?d.dismiss():d.accept())});
 const csv='date,nikkei,nikkeiChange,topix,topixChange,growth250,growth250Change\n2026-12-04,15000.25,30,1500.12,-10,500.01,3';
 const paste=async content=>{
  await page.locator('#showTradesBtn').click();await page.locator('#marketPasteBtn').click();
  await page.locator('#marketPasteText').fill(content);
 };
 await paste(csv);
 const rows=page.locator('#marketHistoryList .market-history-entry');
 assert.equal(await rows.count(),1);
 assert.match(await rows.first().innerText(),/15,000\.25/);
 assert.ok(dialogs.some(s=>s.includes('保存しました')));
 await page.locator('#marketHistoryCloseBtn').click();
 await paste(csv);
 assert.ok(dialogs.some(s=>s.includes('すべて登録済み')));
 assert.equal(await rows.count(),1);
 await page.locator('#marketPasteText').fill(csv.replace('15000.25','16000.25'));
 assert.ok(dialogs.some(s=>s.includes('上書きします')));
 assert.match(await rows.first().innerText(),/15,000\.25/);
 await page.reload({waitUntil:'domcontentloaded'});
 await page.locator('#showTradesBtn').click();await page.locator('#marketHistoryBtn').click();
 assert.equal(await rows.count(),1);assert.match(await rows.first().innerText(),/15,000\.25/);
});

test('mocked cloud sync distinguishes empty, successful and failed reads without overwriting records',async t=>{
 const page=await visit(t);
 let response={status:200,rows:[]};
 const row=(date,nikkei)=>({date,nikkei,nikkeiChange:8,topix:1200,topixChange:1,growth250:500,growth250Change:-1});
 await page.route('**/rest/v1/rpc/nagame_read_market_closes?*',r=>r.fulfill({status:response.status,json:response.rows}));
 await page.locator('#showTradesBtn').click();await page.locator('#marketHistoryBtn').click();
 await page.getByRole('button',{name:'自動同期の設定'}).click();
 const status=page.locator('#marketHistoryOverlay .market-clipboard-help [role="status"]').first();
 const sync=page.getByRole('button',{name:'今すぐ株価を同期'});
 const history=page.locator('#marketHistoryList .market-history-entry');
 await page.getByRole('textbox',{name:'本人専用の同期コード'}).fill('x'.repeat(43)); // synthetic fixture only
 await status.filter({hasText:'新しい未登録データはありません'}).waitFor();
 assert.equal(await history.count(),0);
 response={status:200,rows:[row('2026-12-03',14000)]};
 await sync.click();await status.filter({hasText:'1営業日分を自動登録'}).waitFor();
 assert.equal(await history.count(),1);
 response={status:200,rows:[row('2026-12-03',16000),row('2026-12-04',15000)]};
 await sync.click();await status.filter({hasText:'1営業日分を自動登録'}).waitFor();
 assert.equal(await history.count(),2);
 assert.match(await history.last().innerText(),/14,000/);
 response={status:503,rows:[]};
 await sync.click();await status.filter({hasText:'既存の記録は保持'}).waitFor();
 assert.equal(await history.count(),2);
});

test('per-date diagnostic distinguishes cloud absence, same-date difference, exclusion and errors',async t=>{
 const page=await visit(t);
 const row=(date,nikkei=14000,nikkeiChange=8)=>({date,nikkei,nikkeiChange,topix:1200,topixChange:1,growth250:500,growth250Change:-1});
 let response={status:200,rows:[row('2026-12-01'),row('2026-12-02'),row('2026-12-03',14000,9),row('2026-12-04')]};
 await page.route('**/rest/v1/rpc/nagame_read_market_closes?*',r=>r.fulfill({status:response.status,json:response.rows}));
 await page.evaluate(rows=>{
  window.MarketArchive.replaceAll(rows);
  localStorage.setItem('nagame-market-sync-deleted-v1',JSON.stringify(['2026-12-04']));
 },[row('2026-11-30'),row('2026-12-02'),row('2026-12-03')]);
 await page.locator('#showTradesBtn').click();await page.locator('#marketHistoryBtn').click();
 const details=page.locator('#marketHistoryOverlay details').filter({hasText:'日付ごとの同期状況'});
 await details.locator('summary').click();
 const input=details.locator('input[type="date"]'),status=details.getByRole('status');
 const expectStatus=async(date,message)=>{await input.fill(date);await status.filter({hasText:message}).waitFor({timeout:4000});};
 await expectStatus('2026-12-05','休場日');
 await expectStatus('2026-12-03','未設定');
 await page.getByRole('button',{name:'自動同期の設定'}).click();
 await page.getByRole('textbox',{name:'本人専用の同期コード'}).fill('x'.repeat(43));
 await expectStatus('2026-12-03','端末の値を保持（差異あり）');
 await expectStatus('2026-12-02','一致');
 await expectStatus('2026-12-01','新規保存');
 await expectStatus('2026-12-04','端末で除外');
 await expectStatus('2026-11-30','原因未確認（クラウドに対象日の終値なし）。 端末の記録は保持');
 await expectStatus('2026-11-27','原因未確認（クラウドに対象日の終値なし）。 この端末にも記録がありません');
 const stored=await page.evaluate(()=>window.MarketArchive.getAll());
 assert.equal(stored.find(x=>x.date==='2026-12-03').nikkeiChange,8);
 assert.equal(stored.some(x=>x.date==='2026-12-04'),false);
 response={status:503,rows:[]};await page.getByRole('button',{name:'今すぐ株価を同期'}).click();
 await expectStatus('2026-12-03','クラウドの終値を読み取れません');
 assert.deepEqual(await page.evaluate(()=>window.MarketArchive.getAll()),stored);
});

test('unconfigured stock diary date opens setup in place, pulls closes and preserves the saved diary',async t=>{
 const page=await visit(t);
 const rows=[{date:'2026-12-04',nikkei:59354.99,nikkeiChange:-657.34,topix:3870.89,topixChange:-22.35,growth250:675.77,growth250Change:-8.84}];
 let calls=0;
 await page.route('**/rest/v1/rpc/nagame_read_market_closes?*',r=>{calls++;return r.fulfill({status:200,json:rows})});
 await page.locator('#showRecordsBtn').click();
 await page.locator('button[data-date="2026-12-04"]').click();
 const diary=page.locator('#recordOverlay');
 await diary.locator('#recordTitle').fill('日記の下書き');
 await diary.locator('#recordBody').fill('編集中');
 await diary.locator('#recordComposeBack').click();
 assert.equal(await diary.getByRole('button',{name:'自動同期を設定'}).count(),0);
 await diary.locator('#saveRecordBtn').click();
 const sheet=await marketDay(page,'2026-12-04');
 const setup=sheet.getByRole('button',{name:'自動同期を設定'});
 await setup.click();
 const code=sheet.getByRole('textbox',{name:'本人専用の同期コード'});
 await code.waitFor({state:'visible'});
 assert.equal(await code.evaluate(el=>el===document.activeElement),true);
 assert.equal(calls,0,'Opening settings must not attempt a sync');
 await code.fill('too-short');
 assert.equal(calls,0,'An incomplete code must not be sent');
 await code.fill('x'.repeat(43));
 await sheet.locator('#marketDailyValues').filter({hasText:'59,354.99'}).waitFor();
 assert.equal(await code.isVisible(),false);
 assert.equal(await sheet.getByRole('button',{name:'今すぐ株価を同期'}).count(),1);
 assert.equal(await page.locator('#recordOverlay').isVisible(),false);
 assert.ok(calls>=1);
 await sheet.locator('.close-btn').click();
 await page.locator('#marketHistoryBtn').click();
 await page.getByRole('button',{name:'自動同期の設定'}).click();
 await page.locator('#marketHistoryOverlay').getByRole('textbox',{name:'本人専用の同期コード'}).waitFor();
 await page.locator('#marketHistoryCloseBtn').click();
 await page.locator('#showRecordsBtn').click();
 await page.locator('button[data-date="2026-12-04"]').click();
 await page.locator('#existingRecords .record-item').filter({hasText:'日記の下書き'}).click();
 assert.equal(await page.locator('#recordReadBody').innerText(),'編集中');
});

test('release date sheet uses only the legacy RPC, including after retry',async t=>{
 const page=await visit(t),date='2026-12-04';
 await page.clock.setFixedTime(new Date('2026-12-04T06:29:00Z'));
 let rows=[],reads=0;
 const rpcPaths=new Set();
 page.on('request',r=>{const path=new URL(r.url()).pathname;if(path.includes('/rpc/'))rpcPaths.add(path)});
 await page.route('**/rpc/nagame_read_market_closes?*',r=>{reads++;return r.fulfill({json:rows})});
 const sheet=await marketDay(page,date);
 await sheet.getByRole('button',{name:'自動同期を設定'}).click();
 await sheet.getByRole('textbox',{name:'本人専用の同期コード'}).fill('x'.repeat(43));
 const exact=text=>sheet.getByText(text,{exact:true}).waitFor();
 await exact('終値確定前：この日はまだ確認できません。');
 await page.clock.setFixedTime(new Date('2026-12-04T06:30:00Z'));
 await sheet.getByRole('button',{name:'今すぐ株価を同期'}).click();
 await exact('原因未確認（クラウドに対象日の終値なし）。 この端末にも記録がありません。');
 rows=[{date,nikkei:100,nikkeiChange:1,topix:200,topixChange:2,growth250:300,growth250Change:3}];
 const sync=sheet.getByRole('button',{name:'今すぐ株価を同期'});
 await sync.click();await exact('クラウド保存済み。新規保存：この端末に登録しました。');
 await sync.click();await exact('クラウド保存済み。一致：この端末に反映されています。');
 assert.ok(reads>=3);assert.deepEqual([...rpcPaths],['/rest/v1/rpc/nagame_read_market_closes']);
});

const recoveryDate='2026-12-04';
const recoveryRow={date:recoveryDate,nikkei:101,nikkeiChange:1,topix:102,topixChange:2,growth250:103,growth250Change:-1};
async function recoverySheet(t,initialMode,{worker=false}={}){
 const {context,page}=await makePage(browser,site.url,{serviceWorkers:worker?'allow':'block'});
 t.after(()=>context.close());
 await page.addInitScript(({initialMode,row})=>{
  const nativeFetch=window.fetch.bind(window);
  const mock=window.mockMarket={mode:initialMode,calls:0,row};
  window.fetch=async(input,options)=>{
   const url=new URL(input,location.href);
   if(url.origin===location.origin)return nativeFetch(input,options);
   if(url.pathname!=='/rest/v1/rpc/nagame_read_market_closes'||options?.method!=='POST')throw Error('Unexpected external request');
   mock.calls++;
   const mode=mock.mode;
   if(mode==='offline')throw TypeError('fixture offline');
   if(mode==='hold'){
    await new Promise((resolve,reject)=>{
     mock.release=resolve;
     options.signal.addEventListener('abort',()=>reject(new DOMException('fixture timeout','AbortError')),{once:true});
    });
   }
   const rows=mode==='empty'?[]:mode==='partial'?[{...row,topix:null}]:[row];
   return new Response(JSON.stringify(rows));
  };
 },{initialMode,row:recoveryRow});
 await page.goto(site.url);
 if(worker){
  await page.evaluate(()=>navigator.serviceWorker.ready);
  await page.waitForFunction(()=>!!navigator.serviceWorker.controller);
 }
 const sheet=await marketDay(page,recoveryDate);
 await sheet.getByRole('button',{name:'自動同期を設定'}).click();
 await sheet.getByRole('textbox',{name:'本人専用の同期コード'}).fill('x'.repeat(43));
 return {page,sheet,sync:sheet.getByRole('button',{name:'今すぐ株価を同期'})};
}

test('online after a failed read recovers immediately in the service-worker controlled sheet',async t=>{
 const {page,sheet}=await recoverySheet(t,'offline',{worker:true});
 await sheet.getByText(/クラウドの終値を読み取れません/).waitFor();
 await page.evaluate(()=>{mockMarket.mode='ok';window.dispatchEvent(new Event('online'))});
 await sheet.getByText(/クラウド保存済み。新規保存/).waitFor({timeout:2500});
 assert.equal(await page.evaluate(()=>mockMarket.calls),2);
});

test('concurrent daily sync and resume share one read',async t=>{
 const {page,sheet}=await recoverySheet(t,'hold');
 await page.waitForFunction(()=>!!mockMarket.release);
 await page.evaluate(()=>{
  const button=[...document.querySelectorAll('#marketDayOverlay button')].find(el=>el.textContent==='今すぐ株価を同期');
  button.click();button.click();window.dispatchEvent(new Event('pageshow'));
  mockMarket.mode='ok';mockMarket.release();
 });
 await sheet.getByText(/クラウド保存済み/).waitFor();
 assert.equal(await page.evaluate(()=>mockMarket.calls),1);
});

test('timed-out read unlocks manual retry; invalid and empty reads preserve saved closes',async t=>{
 const {page,sheet,sync}=await recoverySheet(t,'hold');
 await sheet.getByText(/クラウドの終値を読み取れません/).waitFor({timeout:17000});
 await page.evaluate(()=>{mockMarket.mode='ok'});
 await sync.click();await sheet.getByText(/クラウド保存済み。新規保存/).waitFor();
 const snapshot=()=>page.evaluate(()=>window.MarketArchive.getAll());
 const saved=await snapshot();
 for(const [mode,text] of [['partial',/クラウドの終値を読み取れません/],['empty',/端末の記録は保持/]]){
  await page.evaluate(mode=>{mockMarket.mode=mode},mode);await sync.click();
  await sheet.getByText(text).waitFor();assert.deepEqual(await snapshot(),saved);
 }
});

test('resume retries a failed device write without claiming that the cloud write failed',async t=>{
 const {page,sheet}=await recoverySheet(t,'hold');
 await page.waitForFunction(()=>!!mockMarket.release);
 await page.evaluate(()=>{
  const set=Storage.prototype.setItem;
  Storage.prototype.setItem=function(key,value){
   if(key==='nagame-market-closes-v1'){Storage.prototype.setItem=set;throw new DOMException('fixture quota','QuotaExceededError')}
   return set.call(this,key,value);
  };
  mockMarket.mode='ok';mockMarket.release();
 });
 await sheet.getByText('クラウド保存済み。端末への保存を確認できません。',{exact:true}).waitFor();
 assert.deepEqual(await page.evaluate(()=>window.MarketArchive.getAll()),[]);
 await page.evaluate(()=>window.dispatchEvent(new Event('focus')));
 await sheet.getByText(/クラウド保存済み。新規保存/).waitFor({timeout:2500});
 assert.equal(await page.evaluate(()=>mockMarket.calls),2);
});

test('changing the sync setting in another tab discards its predecessor’s delayed response',async t=>{
 const {page,sheet}=await recoverySheet(t,'hold');
 await page.waitForFunction(()=>!!mockMarket.release);
 const other=await page.context().newPage();
 await other.goto(site.url+'manifest.webmanifest');
 await page.evaluate(()=>{
  mockMarket.mode='empty';
  window.addEventListener('storage',()=>mockMarket.release(),{once:true});
 });
 await other.evaluate(()=>localStorage.setItem('nagame-market-sync-code-v1','y'.repeat(43)));
 await sheet.getByText(/原因未確認（クラウドに対象日の終値なし）/).waitFor({timeout:3500});
 assert.equal(await page.evaluate(()=>mockMarket.calls),2);
 assert.deepEqual(await page.evaluate(()=>window.MarketArchive.getAll()),[]);
});

