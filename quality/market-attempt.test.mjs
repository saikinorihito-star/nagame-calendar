import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {randomBytes} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {PGlite} from '@electric-sql/pglite';
import {recordMarketAttempt} from '../integration/record-market-attempt.mjs';
import {launch,serve,makePage} from './browser.mjs';

test('worker outcome through private database, read RPC and calendar date sheet',async t=>{
 const db=new PGlite();
 t.after(()=>db.close());
 const day='2025-01-06',owner='00000000-0000-0000-0000-000000000001';
 const other='00000000-0000-0000-0000-000000000002';
 const code=randomBytes(32).toString('base64url'),otherCode=randomBytes(32).toString('base64url');
 await db.exec(`create role anon; create role authenticated; create schema nagame_private;
 create table nagame_private.fixture_reader(credential text primary key,id uuid);
 create function nagame_private.market_reader(text) returns uuid language sql as $$
 select id from nagame_private.fixture_reader where credential=$1 $$;
 create table fixture_close(day date primary key, payload jsonb);`);
 await db.query('insert into nagame_private.fixture_reader values ($1,$2),($3,$4)',[code,owner,otherCode,other]);
 await db.exec(await readFile(new URL('../integration/market-outcome.sql',import.meta.url),'utf8'));
 const scalar=async(sql,args)=>(await db.query(sql,args)).rows[0].value;
 const begin=()=>scalar('select nagame_private.begin_market_attempt($1,$2) as value',[owner,day]);
 const finish=(id,outcome)=>scalar('select nagame_private.finish_market_attempt($1,$2,$3) as value',[owner,id,outcome]);
 const read=(credential)=>db.transaction(async tx=>{
  await tx.exec('set local role anon');
  return (await tx.query('select public.nagame_read_market_outcome($1,$2) as value',[credential,day])).rows[0].value;
 });
 const row={date:day,nikkei:111,nikkeiChange:1,topix:222,topixChange:2,growth250:333,growth250Change:3};
 const site=await serve(fileURLToPath(new URL('../',import.meta.url)));
 const browser=await launch();t.after(async()=>{await browser.close();await site.close()});
 const {context,page}=await makePage(browser,site.url);
 await page.clock.setFixedTime(new Date(day+'T10:00:00Z'));
 await page.route('**/rpc/nagame_read_market_closes?*',async r=>{
  const rows=(await db.query('select payload from fixture_close')).rows.map(x=>x.payload);
  await r.fulfill({json:rows});
 });
 await page.route('**/rpc/nagame_read_market_outcome',async r=>{
  const item=await read(r.request().postDataJSON().read_code);
  await r.fulfill({body:JSON.stringify(item),contentType:'application/json'});
 });
 await page.addInitScript(({day,row,code})=>{
  localStorage.setItem('nagame-calendar-v1',JSON.stringify({events:[{id:'e',date:day,title:'fixture'}],templates:[]}));
  localStorage.setItem('nagame-calendar-records-v1',JSON.stringify({version:1,records:[{id:'r',date:day,title:'fixture',body:'fixture'}]}));
  localStorage.setItem('nagame-market-closes-v1',JSON.stringify({version:1,entries:[{...row,nikkei:110}]}));
  localStorage.setItem('nagame-market-sync-code-v1',code);
 },{day,row,code});
 await page.goto(site.url);
 const snapshot=()=>page.evaluate(()=>['nagame-calendar-v1','nagame-calendar-records-v1','nagame-market-closes-v1','nagame-market-sync-code-v1'].map(k=>localStorage.getItem(k)));
 const initial=await snapshot();
 await page.locator('#showRecordsBtn').click();
 await page.locator('button[data-date="'+day+'"]').click();
 await page.clock.setFixedTime(new Date(Date.now()+3600000));
 const sheet=page.locator('#recordOverlay'),sync=sheet.getByRole('button',{name:'今すぐ株価を同期'});
 const check=async(message)=>{
  await sync.click();
  await sheet.getByRole('status').filter({hasText:message}).waitFor({timeout:5000});
 };
 const attempt=(acquisition,write)=>recordMarketAttempt({begin,finish,acquireAndVerify:async()=>({status:acquisition}),insertVerified:write});
 await attempt('failed',()=>assert.fail('unexpected insert'));
 await check('取得・検証に失敗');
 const stale=await begin();
 const retry=await begin();
 await finish(stale,'acquire_failed');
 assert.equal((await read(code)).result,null);
 assert.equal(await read(otherCode),null);
 assert.equal(await read('invalid'),null);
 await check('原因未確認');
 await finish(retry,'unknown');
 await check('処理結果が不明');
 await attempt('verified_all_three',async()=>({status:'rejected'}));
 await check('クラウド保存に失敗');
 await assert.rejects(attempt('verified_all_three',async()=>{throw Error('fixture disconnect')}));
 await check('処理結果が不明');
 await attempt('verified_all_three',async()=>{
  await db.query('insert into fixture_close values ($1,$2) on conflict do nothing',[day,row]);
  return {status:'confirmed'};
 });
 assert.equal((await read(code)).result,'saved');
 await check('クラウド保存済み。端末の値を保持');
 assert.equal(await finish(retry,'acquire_failed'),false);
 assert.ok((await snapshot()).every((v,i)=>v===initial[i]),'existing entries and settings preserved');
 await context.close();
});
