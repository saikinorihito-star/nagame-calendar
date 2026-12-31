import assert from 'node:assert/strict';
import {mountCalendarSync} from './calendar-sync-ui.mjs';
import {validateCalendar} from './calendar-sync-data.mjs';
const source={plans:JSON.stringify({events:[{id:'p',date:'2026-12-31',title:'試験',color:'blue',time:''}],templates:[]}),diary:JSON.stringify({version:1,records:[{id:'d',date:'2026-12-31',title:'試験',body:'架空',color:'blue',createdAt:'',updatedAt:''}]}),trades:JSON.stringify({version:1,trades:[{id:'t',date:'2026-12-31',code:'1234',name:'試験',side:'buy',amount:100,profit:null,reason:'架空',createdAt:'',updatedAt:''}]})};
const defaults=[{id:'default',title:'休み',color:'mint'}];
const blank={plans:JSON.stringify({events:[],templates:defaults}),diary:'{"version":1,"records":[]}',trades:'{"version":1,"trades":[]}'};
const packets=new Map(),downloads=new Map(),blobs=new Map();let seq=0;
globalThis.confirm=()=>true;
URL.createObjectURL=b=>{const id='dummy:'+ ++seq;blobs.set(id,b);return id};URL.revokeObjectURL=id=>blobs.delete(id);
globalThis.fetch=async (url,opts)=>{
 assert(url.endsWith('/rpc/calendar_device_exchange_v1'));
 const {ticket,stream,expected,nonce,payload}=JSON.parse(opts.body),k=ticket+':'+stream,v=packets.get(k);
 if(expected===null)return Response.json(v||'empty');
 if(expected!==(v?.rev||0))return Response.json('conflict');
 packets.set(k,{rev:expected+1,iv:nonce,body:payload});return Response.json('stored');
};
function create(data){
 const records=new Map(),storage=new Map(),nodes=new Map(),values={...data},window=new EventTarget();
 const node=id=>{if(!nodes.has(id))nodes.set(id,{hidden:false,disabled:false,textContent:'',value:'',files:[],click(){return this.onclick?.()}});return nodes.get(id)};
 const env={
  indexedDB:{open(){
   const req={};queueMicrotask(()=>{
    req.result={createObjectStore(){},close(){},transaction(){
     let transaction={objectStore(){return {add(v,k){let q={};queueMicrotask(()=>{if(records.has(k)){transaction.onabort?.();return;}records.set(k,v);q.result=k;transaction.oncomplete?.()});return q},get(k){let q={};queueMicrotask(()=>{q.result=records.get(k);transaction.oncomplete?.()});return q}}}};return transaction;
    }};
    req.onsuccess?.();
   });return req;
  }},
  localStorage:{getItem:k=>storage.get(k)??null,setItem:(k,v)=>storage.set(k,v)},
  document:{getElementById:node,body:{append(){}},createElement:()=>({href:'',download:'',click(){downloads.set(this.download,blobs.get(this.href))},remove(){}})},window
 };
 function activate(){Object.assign(globalThis,env)}
 return {activate,node,values,storage,async mount(){activate();await mountCalendarSync({defaults,read:g=>values[g],validate:(raw,g)=>validateCalendar(raw,g,{isRealDate:d=>d==='2026-12-31',tradeValidate(){}}),canApply:()=>true,apply:(g,raw)=>{values[g]=raw}})},async click(id){activate();await node(id).onclick()},async file(id,name){activate();node(id).files=[downloads.get(name)];await node(id).onchange()}};
}
const a=create(source),b=create(blank);await a.mount();await a.click('calendar-prepare');assert(a.node('calendar-sync-code').textContent.length===32);
await a.click('calendar-sync-run');assert.equal(packets.size,3);assert(a.node('calendar-sync-status').textContent.split('送信・再確認済み').length===4);
await a.click('calendar-sync-stop');
await b.mount();await b.click('calendar-card');assert(downloads.has('calendar-device.json'));
await a.click('calendar-sync-run');await a.file('calendar-card-file','calendar-device.json');assert(downloads.has('calendar-invite.json'));
await a.click('calendar-sync-stop');
await b.file('calendar-invite-file','calendar-invite.json');await b.click('calendar-sync-run');assert.deepEqual(b.values,source);
await b.click('calendar-sync-stop');
assert.equal(b.storage.get('nagame-calendar-auto-v1'),'off');
console.log('UI mock: registration, 3 encrypted streams, device file, invitation, all data readback, per-device stop PASS');
process.exit(0);
