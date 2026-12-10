import test,{before,after} from 'node:test';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {launch,makePage,serve,enableOutcomeFixture} from './browser.mjs';

let site,browser;
before(async()=>{site=await serve(fileURLToPath(new URL('../',import.meta.url)));browser=await launch()});
after(async()=>{await browser?.close();await site?.close()});
async function visit(t,outcomeFixture=false){
 const {context,page}=await makePage(browser,site.url);
 t.after(()=>context.close());
 if(outcomeFixture)await enableOutcomeFixture(page,site.url);
 await page.goto(site.url,{waitUntil:'domcontentloaded'});
 return page;
}
const day=page=>page.locator('button[data-date="2026-12-05"]');
const raceLabels=page=>day(page).locator('.race-pill').allTextContents();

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
  await page.locator('#showRecordsBtn').click();await page.locator('#marketPasteBtn').click();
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
 await page.locator('#showRecordsBtn').click();await page.locator('#marketHistoryBtn').click();
 assert.equal(await rows.count(),1);assert.match(await rows.first().innerText(),/15,000\.25/);
});

test('mocked cloud sync distinguishes empty, successful and failed reads without overwriting records',async t=>{
 const page=await visit(t);
 let response={status:200,rows:[]};
 const row=(date,nikkei)=>({date,nikkei,nikkeiChange:8,topix:1200,topixChange:1,growth250:500,growth250Change:-1});
 await page.route('**/rest/v1/rpc/nagame_read_market_closes?*',r=>r.fulfill({status:response.status,json:response.rows}));
 await page.locator('#showRecordsBtn').click();await page.locator('#marketHistoryBtn').click();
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
 const page=await visit(t,true);
 const row=(date,nikkei=14000,nikkeiChange=8)=>({date,nikkei,nikkeiChange,topix:1200,topixChange:1,growth250:500,growth250Change:-1});
 let response={status:200,rows:[row('2026-12-01'),row('2026-12-02'),row('2026-12-03',14000,9),row('2026-12-04')]};
 await page.route('**/rest/v1/rpc/nagame_read_market_closes?*',r=>r.fulfill({status:response.status,json:response.rows}));
 await page.route('**/rpc/nagame_read_market_outcome',route=>{
  const date=route.request().postDataJSON().session_date;
  const item=date==='2026-11-25'?{stage:'acquire_or_validate',result:'failed'}:
    {stage:'cloud_insert',result:'rejected',verified_all_three:date==='2026-11-26'};
  return route.fulfill({json:{date,finished_at:date+'T16:00:00+09:00',...item}});
 });
 await page.evaluate(rows=>{
  window.MarketArchive.replaceAll(rows);
  localStorage.setItem('nagame-market-sync-deleted-v1',JSON.stringify(['2026-12-04']));
 },[row('2026-11-30'),row('2026-12-02'),row('2026-12-03')]);
 await page.locator('#showRecordsBtn').click();await page.locator('#marketHistoryBtn').click();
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
 await expectStatus('2026-11-30','原因未確認。 端末の記録は保持');
 await expectStatus('2026-11-27','原因未確認。 この端末にも記録がありません');
 await expectStatus('2026-11-25','終値の取得・検証に失敗');
 await expectStatus('2026-11-26','クラウド保存に失敗');
 const stored=await page.evaluate(()=>window.MarketArchive.getAll());
 assert.equal(stored.find(x=>x.date==='2026-12-03').nikkeiChange,8);
 assert.equal(stored.some(x=>x.date==='2026-12-04'),false);
 response={status:503,rows:[]};await page.getByRole('button',{name:'今すぐ株価を同期'}).click();
 await expectStatus('2026-12-03','クラウドの終値を読み取れません');
 assert.deepEqual(await page.evaluate(()=>window.MarketArchive.getAll()),stored);
});

test('unconfigured date opens setup in place, then pulls closes and preserves the diary draft',async t=>{
 const page=await visit(t);
 const rows=[{date:'2026-12-04',nikkei:59354.99,nikkeiChange:-657.34,topix:3870.89,topixChange:-22.35,growth250:675.77,growth250Change:-8.84}];
 let calls=0;
 await page.route('**/rest/v1/rpc/nagame_read_market_closes?*',r=>{calls++;return r.fulfill({status:200,json:rows})});
 await page.locator('#showRecordsBtn').click();
 await page.locator('button[data-date="2026-12-04"]').click();
 const sheet=page.locator('#recordOverlay');
 await sheet.locator('#recordTitle').fill('日記の下書き');
 await sheet.locator('#recordBody').fill('編集中');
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
 await sheet.getByRole('status').filter({hasText:'クラウド保存済み'}).waitFor();
 assert.equal(await code.isVisible(),false);
 assert.equal(await sheet.getByRole('button',{name:'今すぐ株価を同期'}).count(),1);
 assert.equal(await sheet.locator('#recordTitle').inputValue(),'日記の下書き');
 assert.equal(await sheet.locator('#recordBody').inputValue(),'編集中');
 assert.ok(calls>=1);
 await sheet.locator('.close-btn').click();
 await page.locator('#marketHistoryBtn').click();
 await page.getByRole('button',{name:'自動同期の設定'}).click();
 await page.locator('#marketHistoryOverlay').getByRole('textbox',{name:'本人専用の同期コード'}).waitFor();
});

test('date sheet diagnoses a missing close across the JST close boundary',async t=>{
 const page=await visit(t,true);
 await page.clock.setFixedTime(new Date('2026-12-04T06:29:00Z'));
 await page.route('**/rpc/nagame_read_market_closes?*',r=>r.fulfill({json:[]}));
 let reason=null;
 await page.route('**/rpc/nagame_read_market_outcome',r=>r.fulfill({body:JSON.stringify(reason),contentType:'application/json'}));
 await page.locator('#showRecordsBtn').click();
 await page.locator('button[data-date="2026-12-04"]').click();
 const sheet=page.locator('#recordOverlay');
 await sheet.getByRole('button',{name:'自動同期を設定'}).click();
 await sheet.getByRole('textbox',{name:'本人専用の同期コード'}).fill('x'.repeat(43));
 const status=text=>sheet.getByRole('status').filter({hasText:text}).waitFor();
 await status('終値確定前');
 await page.clock.setFixedTime(new Date('2026-12-04T06:30:00Z'));
 const sync=sheet.getByRole('button',{name:'今すぐ株価を同期'});
 await sync.click();await status('原因未確認');
 reason={date:'2026-12-04',finished_at:'2026-12-04T15:30:00+09:00',stage:'cloud_insert',result:'rejected',verified_all_three:true};
 await sync.click();await status('クラウド保存に失敗');
});

test('release date sheet uses only the legacy RPC, including after retry',async t=>{
 const page=await visit(t),date='2026-12-04';
 let rows=[],reads=0,attemptReads=0;
 await page.route('**/rpc/nagame_read_market_outcome',r=>{attemptReads++;return r.abort()});
 await page.route('**/rpc/nagame_read_market_closes?*',r=>{reads++;return r.fulfill({json:rows})});
 await page.locator('#showRecordsBtn').click();
 await page.locator('button[data-date="'+date+'"]').click();
 const sheet=page.locator('#recordOverlay');
 await sheet.getByRole('button',{name:'自動同期を設定'}).click();
 await sheet.getByRole('textbox',{name:'本人専用の同期コード'}).fill('x'.repeat(43));
 const exact=text=>sheet.getByText(text,{exact:true}).waitFor();
 await exact('原因未確認（クラウドに対象日の終値なし）。 この端末にも記録がありません。');
 rows=[{date,nikkei:100,nikkeiChange:1,topix:200,topixChange:2,growth250:300,growth250Change:3}];
 const sync=sheet.getByRole('button',{name:'今すぐ株価を同期'});
 await sync.click();await exact('クラウド保存済み。新規保存：この端末に登録しました。');
 await sync.click();await exact('クラウド保存済み。一致：この端末に反映されています。');
 assert.ok(reads>=3);assert.equal(attemptReads,0);
});
