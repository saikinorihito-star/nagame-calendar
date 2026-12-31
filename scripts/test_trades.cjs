// Run from the repository root with Playwright and Chromium installed: node scripts/test_trades.cjs
const {chromium,webkit}=require('playwright');
const assert=require('node:assert/strict'),fs=require('fs');
(async()=>{
const browser=process.env.TEST_WEBKIT?await webkit.launch({executablePath:webkit.executablePath()}):await chromium.launch({executablePath:process.env.CHROMIUM_PATH||undefined});
const ctx=await browser.newContext({viewport:{width:393,height:852},isMobile:true,hasTouch:true,serviceWorkers:'block',timezoneId:'Asia/Tokyo'});
const p=await ctx.newPage();await p.clock.setFixedTime(new Date('2026-12-31T03:00:00Z'));p.setDefaultTimeout(10000);let errors=[];
p.on('pageerror',e=>{errors.push(e.message);console.log('ERROR',e.message)});p.on('dialog',async d=>{console.log(d.message());await d.accept()});
const l=s=>p.locator(s), click=s=>l(s).click(),fill=(s,t)=>l(s).fill(t),txt=s=>l(s).innerText();
const read=()=>p.evaluate(()=>JSON.parse(localStorage.getItem('nagame-trades-v1'))?.trades||[]);
const submit='#tradeDialog .save-btn';
await p.route("**/*",r=>{const url=new URL(r.request().url());if(url.hostname!=="127.0.0.1")return r.abort(); const path=url.pathname==="/"?"index.html":"."+url.pathname;return fs.existsSync(path)?r.fulfill({path}):r.fulfill({status:404,body:""});});
await p.goto('http://127.0.0.1:8135');
await p.evaluate(()=>{localStorage.setItem('nagame-calendar-records-v1',JSON.stringify({version:1,records:[{id:'old',title:'普通の日記',date:'2026-12-31',body:'本文',color:'blue'}]}))});
await p.reload();await click('#showTradesBtn');await click('#quickAddBtn');
// Mimic the visible height when a software keyboard is shown.
for(const width of [320,393,402,1280]){
 await p.setViewportSize({width,height:340});
 for(const selector of ['#tradeDate','#tradeCode','#tradeName','input[value=buy]','#tradePrice','#tradeShares','#tradeSign','#tradeProfit']){
   await l(selector).focus();
   await p.waitForTimeout(260);
   const rect=await l(selector).boundingBox(),box=await l('#tradeForm').boundingBox();
   assert(Math.abs(rect.y+rect.height/2-box.y-box.height/2)<=3,selector+' center at '+width+': '+JSON.stringify({rect,box}));
   assert(await l('#tradeForm').evaluate(f=>f.scrollLeft===0));
 }
 await l('#tradeCode').focus();await p.setViewportSize({width,height:280});await p.waitForTimeout(260);
 const rect=await l('#tradeCode').boundingBox(),box=await l('#tradeForm').boundingBox();
 assert(Math.abs(rect.y+rect.height/2-box.y-box.height/2)<=3);
}
await p.setViewportSize({width:393,height:852});
await l('#tradeReason').focus();
await click('#tradeCancel');
assert(!await l('#tradeForm').evaluate(f=>f.classList.contains('field-centering')));
console.log('field centering ok');

await l('#tradeReason').tap();
assert.equal(await txt('#tradeHeading'),'売買理由');
await fill('#tradeReason','未入力の欄があっても文章を保持');
await click(submit);
assert(await l('#tradeCode').isVisible());assert.equal((await read()).length,0);
assert.equal(await l('#tradeReason').inputValue(),'未入力の欄があっても文章を保持');
await fill('#tradeDate','2026-12-31');await fill('#tradeCode','７２０３');await p.waitForFunction(()=>document.querySelector('#tradeName').value==='トヨタ自動車');
await click('input[value=buy]');assert(await l('input[value=buy]').isChecked());await fill('#tradePrice','２，５００');await fill('#tradeShares','１００');
assert.equal(await txt('#tradeTotal'),'250,000円');
await fill('#tradePrice','１２３．４５');await fill('#tradeShares','3');
assert.equal(await txt('#tradeTotal'),'370.35円');
await fill('#tradeShares','0');assert.equal(await txt('#tradeTotal'),'—');
await fill('#tradePrice','2500');await fill('#tradeShares','100');await fill('#tradeReason','決算の見直し\nためし, "内容"');

assert.equal(await txt('#tradeHeading'),'売買理由');
assert(!await l('#tradeShares').isVisible());
await click('#tradeCancel');
assert.equal(await txt('#tradeTotal'),'250,000円');
assert.equal(await l('#tradeReason').inputValue(),'決算の見直し\nためし, "内容"');
assert.equal((await read()).length,0);
await l('#tradeReason').tap();
await click(submit);assert.equal((await read())[0].profit,null);assert.equal((await read())[0].amount,250000);
assert.equal((await read())[0].price,2500);assert.equal((await read())[0].shares,100);
await l('.trade-row').first().click();assert.equal(await txt('#tradeTotal'),'250,000円');await click('#tradeCancel');
await l('.trade-preview').first().tap();
assert.equal(await txt('#tradeHeading'),'売買理由');
await click('#tradeCancel');await click('#tradeCancel');
console.log('new ok');
async function save(date,c,profit,sign,reason){
 await click('#quickAddBtn');await fill('#tradeDate',date);await fill('#tradeCode',c);
 assert((await l('#tradeName').inputValue()).length>0);await click('input[value=sell]');assert(await l('input[value=sell]').isChecked());await fill('#tradePrice','3700');await fill('#tradeShares','100');
 await l('#tradeSign').selectOption(sign);await fill('#tradeProfit',profit);await fill('#tradeReason',reason);await click(submit);
}
await save('2026-12-31','7203','120000','1','利益確定');await save('2026-11-10','２８５ａ','35000','-1','損切り');await save('2025-03-07','5803','0','1','決算');
assert.equal((await read()).length,4);assert.equal((await read())[2].code,'285A');assert.equal((await read())[2].profit,-35000);
assert((await txt('#tradeSummary')).includes('85,000円'));assert((await txt('#tradeSummary')).includes('引分 1件'));
assert.equal(await l('.trade-group-row').count(),3);

await l('#tradePeriod').selectOption('2026-12');assert.equal(await l('.trade-row').count(),2);await l('#tradeSideFilter').selectOption('sell');assert.equal(await l('.trade-row').count(),1);
await l('#tradePeriod').selectOption('');await l('#tradeSideFilter').selectOption('');await fill('#tradeQuery','損切り');assert.equal(await l('.trade-row').count(),1);
await fill('#tradeQuery','７２０３');assert.equal(await l('.trade-row').count(),2);
const download=async s=>{const [d]=await Promise.all([p.waitForEvent('download'),click(s)]);return fs.readFileSync(await d.path(),'utf8')};
const csv=await download('#tradeCSV');assert(csv.includes('トヨタ自動車')&&csv.includes('""内容""')&&!csv.includes('285A'));
await fill('#tradeQuery','');await click('#calendarViewBtn');
assert.equal(await l('[data-date="2026-12-31"] .record-pill').count(),2);
await click('[data-date="2026-12-31"]');assert.equal(await l('#tradeDayList button').count(),3);
await l('#tradeDayList button').nth(1).click();await fill('#tradeReason','更新');await click(submit);assert.equal((await read()).length,4);
await click('#titleViewBtn');await l('.trade-row').first().click();await click('#tradeDelete');assert.equal((await read()).length,3);
await p.reload();await click('#showTradesBtn');assert.equal(await l('.trade-row').count(),3);
console.log('filter CSV calendar edit delete reload ok');
await click('#settingsBtn');const backup=JSON.parse(await download('#exportBtn'));assert.equal(backup.version,4);assert.equal(backup.trades.length,3);assert.equal(backup.records[0].title,'普通の日記');
async function restore(data){
 await l('#importFile').setInputFiles({name:'backup.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(data))});
 await p.waitForTimeout(250);
}
await restore({...backup,version:3,trades:undefined});assert.equal((await read()).length,3);
await click('#settingsBtn');
await p.evaluate(()=>{const old=Storage.prototype.setItem;Storage.prototype.setItem=function(k,v){if(k==='nagame-trades-v1')throw new DOMException('full','QuotaExceededError');return old.apply(this,arguments)};window.release=()=>Storage.prototype.setItem=old;});
await restore({...backup,records:[],trades:[]});
assert.equal((await read()).length,3);assert.equal(await p.evaluate(()=>JSON.parse(localStorage.getItem('nagame-calendar-records-v1')).records[0].title),'普通の日記');
await p.evaluate(()=>window.release());
await restore({...backup,trades:[{bad:1}]});assert.equal((await read()).length,3);assert(await l('#settingsOverlay').isVisible());
await restore({...backup,trades:[]});assert.equal((await read()).length,0);
await click('#settingsBtn');await restore(backup);assert.equal((await read()).length,3);
await click('#showRecordsBtn');assert.equal(await l('[data-date="2026-12-31"] .record-pill').first().textContent(),'普通の日記');
console.log('backup ok');
await click('#settingsBtn');
const legacy=structuredClone(backup);for(const t of legacy.trades){delete t.price;delete t.shares;}
await restore(legacy);await click('#showTradesBtn');await l('.trade-row').first().click();
assert(await l('#tradeLegacy').isVisible());assert.equal(await l('#tradePrice').inputValue(),'');
const prev=await txt('#tradeTotal');await fill('#tradeReason','旧記録');await click(submit);
await l('.trade-row').first().click();assert.equal(await txt('#tradeTotal'),prev);
await fill('#tradePrice','100.1');await fill('#tradeShares','3');await click(submit);
await p.reload();await click('#showTradesBtn');assert((await read()).some(r=>r.amount===300.3));
await click('#showTradesBtn');await click('#quickAddBtn');await fill('#tradeCode','999Z');await fill('#tradeName','手入力');await click('input[value=buy]');assert(await l('input[value=buy]').isChecked());await fill('#tradeShares','100');await fill('#tradePrice','-1');await click(submit);assert(await l('#tradeError').isVisible());await fill('#tradePrice','500');
await p.evaluate(()=>localStorage.setItem('nagame-trades-v1','{"version":1,"trades":[]}'));
await click(submit);assert(await l('#tradeError').isVisible());assert.equal((await read()).length,0);assert.equal(await l('#tradePrice').inputValue(),'500');
for(const width of [320,393,402,1280]){
 await p.setViewportSize({width,height:820});await p.waitForTimeout(120);
 const form=l('#tradeForm');
 assert(await form.evaluate(f=>{
   f.scrollLeft=100;
   return f.scrollLeft===0 && f.scrollWidth<=f.clientWidth+1 &&
     Array.from(f.querySelectorAll('input,textarea,select')).every(item=>{
       const b=item.getBoundingClientRect(),box=f.getBoundingClientRect();
       return b.left>=box.left-1 && b.right<=box.right+1;
     });
 }));
 await l('#tradeReason').tap();
 assert.equal(await txt('#tradeHeading'),'売買理由');
 assert((await l('#tradeReason').boundingBox()).height>700);
 await fill('#tradeReason','日本語と長文の確認'.repeat(120));
 await p.setViewportSize({width,height:340});await p.waitForTimeout(120);await l('#tradeReason').focus();
 await p.waitForTimeout(100);
 console.log('layout',width,await l('#tradeDialog').boundingBox(),await l('#tradeReason').boundingBox());
 assert(await l('#tradeForm').evaluate(e=>e.scrollWidth<=e.clientWidth+1));
 assert((await l(submit).boundingBox()).y>=0);
 const rect=await l('#tradeReason').boundingBox();
 assert(rect.height>=240 && rect.y+rect.height<=341);
 await click('#tradeCancel');assert.equal(await l('#tradeReason').inputValue(),'日本語と長文の確認'.repeat(120));
}
assert.deepEqual(errors,[]);console.log('PASS');await browser.close();
})().catch(e=>{console.error(e);process.exit(1)});
