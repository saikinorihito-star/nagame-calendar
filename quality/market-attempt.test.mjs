import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {randomBytes} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {PGlite} from '@electric-sql/pglite';
import {recordMarketAttempt,matchesSavedClose} from '../integration/record-market-attempt.mjs';
import {launch,serve,makePage,enableOutcomeFixture} from './browser.mjs';

test('worker outcome through private database, read RPC and calendar date sheet',async t=>{
 const db=new PGlite();
 t.after(()=>db.close());
 const day='2025-01-06',owner='00000000-0000-0000-0000-000000000001';
 const other='00000000-0000-0000-0000-000000000002';
 const code=randomBytes(32).toString('base64url'),otherCode=randomBytes(32).toString('base64url');
 await db.exec(`create role anon; create role authenticated; create schema nagame_private;
 create table nagame_private.fixture_reader(digest bytea primary key, active boolean not null);
 create function nagame_private.verified_market_digest(code text) returns bytea language sql stable as $$
 select digest from nagame_private.fixture_reader where active and length(code)=43
 and digest=sha256(convert_to(code,'UTF8')) $$;
 create table fixture_close(day date primary key, payload jsonb);
 create function public.fixture_read_closes(code text) returns setof jsonb language sql as $$
 select payload from fixture_close where nagame_private.verified_market_digest(code) is not null order by day $$;`);
 const enroll=async credential=>db.query("insert into nagame_private.fixture_reader values (sha256(convert_to($1,'UTF8')),true)",[credential]);
 await enroll(code);await enroll(otherCode);
 const closes=async credential=>(await db.query('select public.fixture_read_closes($1) as payload',[credential])).rows.map(x=>x.payload);
 const older={date:'2024-12-30',nikkei:121,nikkeiChange:1,topix:222,topixChange:2,growth250:333,growth250Change:3};
 await db.query('insert into fixture_close values ($1,$2)',[older.date,older]);
 const baseline=await closes(code);
 await db.exec(await readFile(new URL('../integration/market-reader-candidate.sql',import.meta.url),'utf8'));
 const bind=async(credential,id)=>db.query("insert into nagame_private.market_reader_binding values (sha256(convert_to($1,'UTF8')),$2)",[credential,id]);
 await bind(code,owner);await bind(otherCode,other);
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
  const rows=await closes(r.request().postDataJSON().read_code);
  await r.fulfill({json:rows});
 });
 await page.route('**/rpc/nagame_read_market_outcome',async r=>{
  const item=await read(r.request().postDataJSON().read_code);
  await r.fulfill({body:JSON.stringify(item),contentType:'application/json'});
 });
 await page.addInitScript(({day,row,code,older})=>{
  localStorage.setItem('nagame-calendar-v1',JSON.stringify({events:[{id:'e',date:day,title:'fixture'}],templates:[]}));
  localStorage.setItem('nagame-calendar-records-v1',JSON.stringify({version:1,records:[{id:'r',date:day,title:'fixture',body:'fixture'}]}));
  localStorage.setItem('nagame-market-closes-v1',JSON.stringify({version:1,entries:[older,{...row,nikkei:110}]}));
  localStorage.setItem('nagame-market-sync-code-v1',code);
 },{day,row,code,older});
 await enableOutcomeFixture(page,site.url);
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
 const readSaved=async date=>(await db.query('select payload from fixture_close where day=$1',[date])).rows[0]?.payload;
 const attempt=(acquisition,write,expected=row)=>recordMarketAttempt({
  sessionDate:day,begin,finish,acquireAndVerify:async()=>({status:acquisition,row:expected}),insertVerified:write,readSaved
 });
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
 const persist=async()=>db.query('insert into fixture_close values ($1,$2) on conflict do nothing',[day,row]);
 await assert.rejects(attempt('verified_all_three',async()=>{await persist();throw Error('response unavailable')}));
 assert.equal((await read(code)).result,'unknown');
 await check('クラウド保存済み。端末の値を保持');
 const saved=await closes(code);
 assert.deepEqual(saved,[...baseline,row]);
 await attempt('verified_all_three',async()=>{await persist();return {status:'confirmed'}});
 assert.equal((await read(code)).result,'saved');
 const conflict=await attempt('verified_all_three',async()=>{await persist();return {status:'confirmed'}},{...row,topixChange:99});
 assert.equal(conflict.status,'unknown');
 assert.equal((await read(code)).result,'unknown');
 assert.deepEqual(await readSaved(day),row);
 const unavailable=async()=>{throw Error('recorder unavailable')};
 for(const hooks of [{begin:unavailable,finish},{begin,finish:unavailable}]){
  let inserts=0;
  await recordMarketAttempt({...hooks,sessionDate:day,readSaved,acquireAndVerify:async()=>({status:'verified_all_three',row}),
   insertVerified:async()=>{inserts++;await persist();return {status:'confirmed'}}});
  assert.equal(inserts,1);
 }
 assert.equal((await read(code)).result,null);
 assert.equal(await finish(retry,'acquire_failed'),false);
 // Second authorized credential, explicitly bound to the same stable owner.
 const alternate=randomBytes(32).toString('base64url');await enroll(alternate);
 assert.equal(await read(alternate),null);
 await bind(alternate,owner);
 assert.ok(await read(alternate));
 assert.equal(await read(otherCode),null);
 // Revoke only the alternate credential, retaining its mapping to test live revocation.
 await db.query("update nagame_private.fixture_reader set active=false where digest=sha256(convert_to($1,'UTF8'))",[alternate]);
 assert.equal(await read(alternate),null);
 assert.deepEqual(await closes(alternate),[]);
 assert.deepEqual(await closes(code),saved);
 await db.exec(await readFile(new URL('../integration/market-outcome-rollback.sql',import.meta.url),'utf8'));
 assert.equal(await scalar("select to_regprocedure('public.nagame_read_market_outcome(text,date)') as value",[]),null);
 assert.deepEqual(await closes(code),saved);
 assert.deepEqual(await closes(alternate),[]);
 await check('クラウド保存済み。端末の値を保持');
 assert.ok((await snapshot()).every((v,i)=>v===initial[i]),'existing entries and settings preserved after rollback');
 await context.close();
});


test('save confirmation requires the session date and every verified numeric field',()=>{
 const date='2025-01-06';
 const row={date,nikkei:101,nikkeiChange:0,topix:102,topixChange:1,growth250:103,growth250Change:-1};
 assert.equal(matchesSavedClose(date,row,row),true);
 assert.equal(matchesSavedClose(date,row,null),false);
 assert.equal(matchesSavedClose(date,row,{...row,date:'2025-01-07'}),false);
 for(const field of Object.keys(row).filter(key=>key!=='date')){
  assert.equal(matchesSavedClose(date,row,{...row,[field]:row[field]+1}),false);
  assert.equal(matchesSavedClose(date,{...row,[field]:null},{...row,[field]:null}),false);
 }
});
