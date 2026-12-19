import {current,seed,commit} from './snapshot-store.mjs?v=1216-3-capacity-pinned';

const dialog=document.querySelector('#atomicStartup');
const message=document.querySelector('#atomicStartupMessage');
const retry=document.querySelector('#atomicRetry');
retry.addEventListener('click',()=>location.reload());
dialog.addEventListener('cancel',event=>event.preventDefault());
const stop=()=>{
  message.textContent='保存データを安全に開けません。別画面を閉じて開き直してください。元データの消去や再復元はしないでください。';
  retry.hidden=false;
  if(!dialog.open)dialog.showModal();
};
const defaults=[['off','休み','mint'],['work','仕事','blue'],['shopping','買い物','orange'],['appointment','通院','pink'],['trip','旅行','purple']];
const keys=['nagame-calendar-v1','nagame-calendar-records-v1','nagame-market-closes-v1','nagame-market-sync-deleted-v1'];
const date=value=>{
  if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value))return false;
  const time=new Date(value+'T00:00:00Z');
  return Number.isFinite(+time)&&time.toISOString().slice(0,10)===value;
};
function list(values,limit,valid,key){
  if(!Array.isArray(values)||values.length>limit)throw Error('invalid legacy list');
  const seen=new Set();
  for(const x of values){
    if(!valid(x)||key&&seen.has(x[key]))throw Error('invalid or duplicated legacy entry');
    if(key)seen.add(x[key]);
  }
}
const title=(x,n)=>x&&typeof x.id==='string'&&Boolean(x.id.trim())&&typeof x.title==='string'&&Boolean(x.title.trim())&&x.title.length<=n&&typeof x.color==='string';
function migrate(raw){
  const [a,b,c,s]=raw.map(value=>value===null?undefined:JSON.parse(value));
  const calendar=a===undefined?{events:[],templates:defaults.map(([id,title,color])=>({id:'default-'+id,title,color}))}:a;
  const diary=b===undefined?{version:1,records:[]}:b;
  const market=c===undefined?{version:1,entries:[]}:c;
  const skipped=s===undefined?[]:s;
  if(!calendar||diary?.version!==1||market?.version!==1)throw Error('invalid legacy format');
  list(calendar.events,50000,x=>title(x,80)&&date(x.date)&&(!x.time||typeof x.time==='string'&&/^([01]\d|2[0-3]):[0-5]\d$/.test(x.time)),'id');
  list(calendar.templates,200,x=>title(x,40),'id');
  list(diary.records,50000,x=>title(x,80)&&date(x.date)&&typeof x.body==='string'&&x.body.length<=10000,'id');
  const numeric=x=>typeof x==='number'&&Number.isFinite(x)&&Math.abs(x)<100000000;
  list(market.entries,10000,x=>x&&date(x.date)&&['nikkei','topix','growth250'].every(k=>{
    const v=x[k],c=x[k+'Change'];return (v==null||numeric(v)&&v>0)&&(c==null||numeric(c)&&v!=null&&v-c>0);
  }),'date');
  list(skipped,10000,date);
  return {calendar,diary,market:{...market,skipped}};
}

let saved,busy=false;
try{
  dialog.showModal();
  saved=await current();
  if(!saved){
    const read=()=>keys.map(k=>localStorage.getItem(k));
    const raw=read();const groups=migrate(raw);
    try{saved=await seed(groups);}
    catch(error){if(error.message!=='already-initialized')throw error;saved=await current();}
    // Original keys are not modified. Do not silently continue if an old
    // screen was writing during the initial copy.
    if(read().some((v,i)=>v!==raw[i])){
      const savedGroups=JSON.stringify(saved.groups);
      const latest=read();
      // Only replace a copy that is still identical to the captured legacy data.
      if(saved.rev!==1||savedGroups!==JSON.stringify(groups))throw Error('migration conflict');
      saved=await commit(saved.rev,migrate(latest));
      if(read().some((v,i)=>v!==latest[i]))throw Error('migration conflict');
    }
  }
  if(!saved)throw Error('missing snapshot');
  window.AtomicCalendar=Object.freeze({
    data:key=>structuredClone(saved.groups[key]),
    block:stop,
    guard(fn){return async function(event){
      if(busy||dialog.open){event?.preventDefault?.();return;}
      busy=true;
      try{return await fn.call(this,event);}
      catch(error){stop();console.error(error.name);}
      finally{busy=false;}
    };},
    async write(groups){
      if(dialog.open)throw Error('保存は開始できません');
      try{saved=await commit(saved.rev,groups);}
      catch(error){
        if(error.message==='revision-conflict')throw Error('別の画面で保存されました。開き直して確認してください。');
        throw error;
      }
    },
    async exportLatest(){
      const latest=await current();
      if(!latest)throw Error('保存内容を確認できません');
      const {calendar,diary,market}=latest.groups;
      return {app:'nagame-calendar',version:3,exportedAt:new Date().toISOString(),
        events:calendar.events,templates:calendar.templates,records:diary.records,marketEntries:market.entries};
    }
  });
  // Prevent navigation or a second edit while a mutating UI handler is awaiting storage.
  for(const type of ['click','keydown','input','change','submit']){
    document.addEventListener(type,event=>{
      if(busy&&event.isTrusted){event.preventDefault();event.stopImmediatePropagation();}
    },true);
  }
  const load=path=>new Promise((resolve,reject)=>{
    const script=document.createElement('script');
    script.onload=resolve;script.onerror=reject;script.src=path;document.body.append(script);
  });
  await load('./app.js?v=1216-3-capacity-pinned');
  await load('./market.js?v=1216-3-capacity-pinned');
  if(!window.MarketArchive||document.documentElement.dataset.calendarReady!=='yes')throw Error('initialization failed');
  dialog.close();
  document.documentElement.dataset.atomicBuild='integrated-1216-capacity-pinned';
}catch(error){stop();console.error(error?.name);}
