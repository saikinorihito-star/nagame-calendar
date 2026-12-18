import {mkdir,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {launch,makePage,serve} from './browser.mjs';

const [baseDir,headDir,outDir='/tmp/nagame-startup']=process.argv.slice(2);
if(!baseDir||!headDir)throw Error('Usage: node quality/startup.mjs BASE_DIR HEAD_DIR [OUTPUT_DIR]');
const median=xs=>[...xs].sort((a,b)=>a-b)[Math.floor(xs.length/2)];
const profiles=[{label:'モバイル幅 390×844',phone:true},{label:'デスクトップ幅 1280×800',phone:false}];
const baseline=await serve(baseDir);
let candidate,browser;
try{
 candidate=await serve(headDir);
 browser=await launch();
 const cases=[];
 async function sample(site,phone){
  const {context,page}=await makePage(browser,site.url,{phone,fixedDate:false});
  try{
   await page.goto(site.url,{waitUntil:'domcontentloaded'});
   // The integrated app opens its store before binding UI handlers; measure actual readiness.
   if(await page.locator('#atomicStartup').count())await page.locator('html[data-atomic-build]').waitFor();
   await page.locator('#quickAddBtn').click();
   await page.locator('#eventTitle').waitFor({state:'visible'});
   return await page.evaluate(()=>{
    const nav=performance.getEntriesByType('navigation')[0];
    return {interactiveMs:performance.now(),domContentLoadedMs:nav?.domContentLoadedEventEnd??null};
   });
  }finally{await context.close()}
 }
 for(const p of profiles){
  await sample(baseline,p.phone);await sample(candidate,p.phone);
  const before=[],after=[];
  for(let i=0;i<5;i++){
   const order=i%2?[[candidate,after],[baseline,before]]:[[baseline,before],[candidate,after]];
   for(const [site,rows] of order)rows.push(await sample(site,p.phone));
  }
  cases.push({profile:p.label,before,after});
 }
 const r={schemaVersion:1,kind:'calendar-browser-startup',browser:browser.version(),platform:process.platform,node:process.version,
  baseRevision:process.env.BASE_SHA??null,candidateRevision:process.env.GITHUB_SHA??null,
  measuredAt:new Date().toISOString(),cases};
 await mkdir(outDir,{recursive:true});
 await writeFile(join(outDir,'timings.json'),JSON.stringify(r,null,2)+'\n');
 const summary=['# カレンダー：起動から最初の操作まで','',
  '新規ブラウザプロファイルで、起動から「今日に追加」で予定入力欄が表示されるまで。各5回。実機やホーム画面からの起動時間ではありません。','',
  '| 条件 | 変更前 中央値 (ms) | 変更後 中央値 (ms) |','|---|---:|---:|',
  ...cases.map(c=>'| '+c.profile+' | '+median(c.before.map(x=>x.interactiveMs)).toFixed(1)+' | '+median(c.after.map(x=>x.interactiveMs)).toFixed(1)+' |'),''].join('\n');
 await writeFile(join(outDir,'summary.md'),summary);console.log(summary);
}finally{await browser?.close();await candidate?.close();await baseline.close()}
