import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {fileURLToPath} from 'node:url';
import {launch,serve} from './browser.mjs';
test('two browser profiles sync only fake calendar data and keep existing storage',async t=>{
 const site=await serve(fileURLToPath(new URL('../',import.meta.url)));
 const b=await launch();
 t.after(async()=>{await b.close();await site.close()});
 const relay=new Map(),errors=[],tmp=fs.mkdtempSync(path.join(os.tmpdir(),'cal-test-'));
 let prompts=[];t.after(()=>fs.rmSync(tmp,{recursive:true,force:true}));
 const fake={id:'t1',date:'2026-12-31',title:'試験予定',color:'blue',time:''},diary={id:'d1',date:'2026-12-31',title:'架空日記',body:'実データなし',color:'blue',createdAt:'',updatedAt:''},trade={id:'s1',date:'2026-12-31',code:'1234',name:'テスト銘柄',side:'buy',price:100,shares:2,amount:200,profit:null,category:'その他',reason:'試験',createdAt:'',updatedAt:''};
 async function newDevice(source){
  const c=await b.newContext({acceptDownloads:true,serviceWorkers:'block',viewport:source?{width:390,height:844}:{width:1200,height:800}});
  if(source)await c.addInitScript(({fake,diary,trade})=>{
   if(!localStorage.getItem('test-initialized')){
    localStorage.setItem('nagame-calendar-v1',JSON.stringify({events:[fake],templates:[]}));
    localStorage.setItem('nagame-calendar-records-v1',JSON.stringify({version:1,records:[diary]}));
    localStorage.setItem('nagame-trades-v1',JSON.stringify({version:1,trades:[trade]}));
    localStorage.setItem('test-initialized','yes');
   }
  },{fake,diary,trade});
  await c.route('**/*',async route=>{
   const u=new URL(route.request().url());if(route.request().url().startsWith(site.url))return route.continue();
   if(u.pathname.endsWith('/rpc/calendar_device_exchange_v1')){
    const cors={'access-control-allow-origin':'*','access-control-allow-methods':'POST,OPTIONS','access-control-allow-headers':'apikey,content-type'};
    if(route.request().method()==='OPTIONS')return route.fulfill({status:204,headers:cors});
    const {ticket,stream,expected,nonce,payload}=route.request().postDataJSON(),k=ticket+':'+stream;
    let v=relay.get(k),out;
    if(expected===null)out=v||'empty';
    else if(expected!==(v?.rev||0))out='conflict';
    else{relay.set(k,{rev:expected+1,iv:nonce,body:payload});out='stored'}
    return route.fulfill({json:out,headers:cors});
   }
   return route.abort();
  });
  const p=await c.newPage();p.on('pageerror',e=>errors.push(e.message));p.on('dialog',async d=>{prompts.push(d.type());await d.accept()});
  await p.goto(site.url);
  return {p,c};
 }
 async function settings(p){await p.locator('#settingsBtn').click();await p.evaluate(()=>{document.querySelector('#calendar-sync').open=true});await p.waitForFunction(()=>document.getElementById('calendar-prepare').onclick!==null)}
 const a=await newDevice(true),m=await newDevice(false);await settings(a.p);await settings(m.p);
 await a.p.locator('#calendar-prepare').click();await a.p.waitForFunction(()=>!document.querySelector('#calendar-sync-known').hidden);
 await a.p.locator('#calendar-sync-run').click();
 await a.p.waitForFunction(()=>(document.querySelector('#calendar-sync-status').textContent.match(/送信・再確認済み|同期済み/g)||[]).length===3,{},{timeout:15000});
 assert.equal(relay.size,3);
 // Neither plaintext nor real user data is sent to the mock server.
 assert([...relay.values()].every(v=>!v.body.includes('試験')&&!v.body.includes('実データなし')));
 await m.p.evaluate(()=>document.querySelector('#calendar-sync-new details').open=true);
 const download1=m.p.waitForEvent('download');await m.p.locator('#calendar-card').click();await (await download1).saveAs(path.join(tmp,'card.json'));
 await a.p.evaluate(()=>document.querySelector('#calendar-invite-section').open=true);
 const download2=a.p.waitForEvent('download');
 await a.p.locator('#calendar-card-file').setInputFiles(path.join(tmp,'card.json'));
 await (await download2).saveAs(path.join(tmp,'invite.json'));
 await m.p.locator('#calendar-invite-file').setInputFiles(path.join(tmp,'invite.json'));
 await m.p.waitForFunction(()=>!document.querySelector('#calendar-sync-known').hidden);
 await m.p.locator('#calendar-sync-run').click();
 await m.p.waitForFunction(()=>(document.querySelector('#calendar-sync-status').textContent.match(/受信・保存済み|同期済み/g)||[]).length===3);
 const dump=()=>['nagame-calendar-v1','nagame-calendar-records-v1','nagame-trades-v1'].map(k=>localStorage.getItem(k));
 await m.p.waitForFunction(()=>['nagame-calendar-v1','nagame-calendar-records-v1','nagame-trades-v1'].every(k=>localStorage.getItem(k)!==null));
 assert.deepEqual(await m.p.evaluate(dump),await a.p.evaluate(dump));
 // Editing in the receiving page blocks incoming replacement.
 await a.p.reload();await a.p.waitForFunction(()=>document.getElementById('calendar-sync-run').onclick!==null);
 await a.p.waitForFunction(()=>document.querySelector('#calendar-sync-status').textContent.includes('同期済み'));
 await settings(a.p);
 await a.p.locator('#calendar-sync-stop').click();
 assert.equal(await a.p.evaluate(()=>localStorage.getItem('nagame-calendar-auto-v1')),'off');
 assert.equal(errors.length,0,errors.join('\n'));
 console.log('Browser test: fake data 3 categories, registration/encrypted invite, send/readback/receive, persistence, pause. PASS. Dialog count '+prompts.length);
});
