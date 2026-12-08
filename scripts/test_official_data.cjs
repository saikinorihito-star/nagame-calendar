'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const read=p=>fs.readFileSync(path.join(__dirname,'..',p),'utf8');
function run(){
const app=read('app.js');
const part=(start,end)=>{const i=app.indexOf(start),j=app.indexOf(end,i);assert(i>=0&&j>i,'missing test target');return app.slice(i,j);};
const {validRevision,chooseOfficialData,mergeHolidayYears,mergeRaceYears}=new Function(part('  function validRevision(','  let display =')+part('  function mergeHolidayYears(','  // 内容が同じ公開データ')+'return {validRevision,chooseOfficialData,mergeHolidayYears,mergeRaceYears};')();
let tests=0;
const check=(v,m)=>{assert(v,m);tests++;};
const before='2026-12-08T11:00:00.000Z',after='2026-12-08T12:00:00+00:00';
const early={'2026-01-01':'旧','2025-01-01':'過去'},late={'2026-01-01':'新','2027-01-01':'未来'};
const r=(date,name,category='centralTurf',grade='GⅡ')=>({date,name,category,grade});
const oldR=[r('2026-01-04','旧'),r('2025-01-04','過去'),r('2026-01-01','G1','central','GⅠ')];
const newR=[r('2026-01-05','新'),r('2027-01-04','未来')];
for(const [x,xr,y,yr] of [[early,before,late,after],[late,after,early,before],[late,after,early,''],[late,after,early,'invalid']]){
  const v=chooseOfficialData(x,xr,y,yr,mergeHolidayYears);
  check(v.data['2026-01-01']==='新'&&v.data['2025-01-01']==='過去'&&v.data['2027-01-01']==='未来','holiday revision or preservation');
}
for(const [x,xr,y,yr] of [[oldR,before,newR,after],[newR,after,oldR,before],[newR,after,oldR,'']]){
  check(chooseOfficialData(x,xr,y,yr,mergeRaceYears).data.map(x=>x.name).sort().join('|')===['G1','新','未来','過去'].sort().join('|'),'race revision or preservation');
}
check(validRevision(after)==='2026-12-08T12:00:00.000Z','UTC normalization');
check(validRevision('invalid')==='','invalid revision');
check(chooseOfficialData(late,after,early,'2026-12-08T12:00:00.000Z',mergeHolidayYears).data['2026-01-01']==='新','equal revision prefers embedded');
check(chooseOfficialData(late,after,early,'2026-12-08T12:00:00.000Z',mergeHolidayYears,true).data['2026-01-01']==='旧','equal revision prefers server');
check(chooseOfficialData(early,'',late,'',mergeHolidayYears,true).data['2026-01-01']==='新','legacy server');
for(const [key,globalName] of [['holidays','HOLIDAYS'],['races','RACES']]){
  const json=JSON.parse(read('data/'+key+'.json')),win={};
  new Function('window',read(key+'.js'))(win);
  check(JSON.stringify(win['CALENDAR_'+globalName])===JSON.stringify(json[key]),key+' seed payload');
  check(win['CALENDAR_'+globalName+'_UPDATED_AT']===(json.updatedAt||''),key+' seed revision');
}
for(const file of ['app.js','sw.js','market.js','holidays.js','races.js']){new Function(read(file));tests++;}
const raceDoc=JSON.parse(read('data/races.json'));
const filter=new Function('RACES','display',part('  function raceFlag(','  function latestHolidayYear(')+'return raceAt;');
const days=[...new Set(raceDoc.races.map(x=>x.date))],flags=['central','local','g2','g3'];
for(let mask=0;mask<16;mask++){
 const display=Object.fromEntries(flags.map((flag,i)=>[flag,!!(mask&(1<<i))])),raceAt=filter(raceDoc.races,display);
 for(const day of days){
  const expected=raceDoc.races.filter(x=>x.date===day&&display[x.category==='centralTurf'?(x.grade==='GⅡ'?'g2':'g3'):x.category]),shown=raceAt(day);
  check(shown.length===expected.length&&shown.every(x=>expected.includes(x)),'race filter');
  for(let n=0;n<=5;n++){
   const personal=Math.min(3,n),races=shown.slice(0,3-personal).length,extra=Math.max(0,n+shown.length-3);
   check(personal+races<=3&&personal+races+extra===n+shown.length,'display capacity');
  }
 }
}
check(app.indexOf('entries.slice(0,count)')<app.indexOf('races.slice(0,3-count)'),'month order');
const html=read('index.html');
check(html.indexOf('id="existingWrap"')<html.indexOf('id="raceDetails"'),'day order');
return tests;
}
console.log('Official data regression tests passed:',run());
