// Explicit schema; do not transfer official data, display settings, or other storage keys.
const exact=(v,keys)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).every(k=>keys.includes(k));
const str=(s,max)=>typeof s==='string'&&s.trim().length>0&&s.length<=max;
const colors=['blue','mint','orange','pink','purple','gray','red','gold','cyan'];
function ids(list,fn){
 if(!Array.isArray(list)||list.length>50000)throw Error('invalid-list');
 const seen=new Set();
 for(const x of list){
  if(!fn(x)||!str(x.id,200)||seen.has(x.id))throw Error('invalid-record');
  seen.add(x.id);
 }
}
export function validateCalendar(raw,stream,{isRealDate,tradeValidate}){
 const v=JSON.parse(raw);
 if(stream==='plans'){
  if(!exact(v,['events','templates'])||!Array.isArray(v.templates)||v.templates.length>200)throw Error('invalid-plans');
  ids(v.events,x=>exact(x,['id','date','title','color','time'])&&str(x.title,80)&&x.title===x.title.trim()&&isRealDate(x.date)&&colors.includes(x.color)&&typeof x.time==='string'&&(!x.time||/^([01]\d|2[0-3]):[0-5]\d$/.test(x.time)));
  ids(v.templates,x=>exact(x,['id','title','color'])&&str(x.title,40)&&x.title===x.title.trim()&&colors.includes(x.color));
 }else if(stream==='diary'){
  if(!exact(v,['version','records'])||v.version!==1)throw Error('invalid-diary');
  ids(v.records,x=>exact(x,['id','date','title','body','color','createdAt','updatedAt'])&&str(x.title,80)&&x.title===x.title.trim()&&isRealDate(x.date)&&typeof x.body==='string'&&x.body.length<=10000&&colors.includes(x.color)&&typeof x.createdAt==='string'&&typeof x.updatedAt==='string');
 }else if(stream==='trades'){
  if(!exact(v,['version','trades'])||v.version!==1)throw Error('invalid-trades');
  ids(v.trades,x=>exact(x,['id','date','code','name','side','price','shares','amount','profit','reason','category','createdAt','updatedAt']));
  tradeValidate(v.trades);
 }else throw Error('unknown-stream');
 // Require the same JSON representation on independent reread.
 if(JSON.stringify(v)!==raw)throw Error('noncanonical');
 return raw;
}
export function preserveBefore(storage,key,raw){
 const copy=JSON.stringify({version:1,raw});
 storage.setItem(key,copy);
 if(storage.getItem(key)!==copy)throw Error('backup-failed');
}
export function emptyCalendar(v,stream,defaults){
 if(stream==='plans')return !v.events.length&&JSON.stringify(v.templates)===JSON.stringify(defaults);
 return stream==='diary'?!v.records.length:!v.trades.length;
}
