import test from 'node:test';
import assert from 'node:assert/strict';
import {connect} from './calendar-device-sync.mjs';
import {validateCalendar,emptyCalendar,preserveBefore} from './calendar-sync-data.mjs';
import {issue,invite,credentials} from './calendar-provision.mjs';
const js=x=>JSON.stringify(x), blank=js({version:1,records:[]});
const entry=(id='a',body='架空の日記')=>({id,date:'2026-12-31',title:'試験',body,color:'blue',createdAt:'',updatedAt:''});
const diary=(...records)=>js({version:1,records});
const valid=raw=>validateCalendar(raw,'diary',{isRealDate:d=>d==='2026-12-31'});
const key=await crypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt']);
function setup(initial,seed,remote,channel='sample:diary'){
 let value=initial,base=null,pending=false,result,can=true,accept=true,failWrite=false;
 const session=connect({key,channel,relay:remote,validate:valid,empty:raw=>emptyCalendar(JSON.parse(raw),'diary',[]),notify:r=>result=r,local:{
  seed,read:()=>value,base:()=>base,mark:v=>base=v,pending:()=>pending,setPending:v=>pending=v,canApply:()=>can,acceptFirst:()=>accept,apply:r=>{if(failWrite)throw Error();value=r}
 }});
 return {run:async()=>{await session.refresh();return result},set:v=>value=v,get:()=>value,block:()=>can=false,allow:()=>can=true,deny:()=>accept=false,fail:()=>failWrite=true,stop:()=>session.stop(),base:()=>base};
}
function relay(){
 let v=null,writes=0,lose=false;
 return {get:async()=>v,append:async(_,rev,p)=>{if((v?.rev||0)!==rev)return false;v=p;writes++;if(lose)throw Error();return true},rev:()=>v?.rev||0,writes:()=>writes,lose:()=>lose=true,replace:x=>v=x};
}
test('two devices: initial send and receive, edits in both directions',async()=>{
 const r=relay(),a=setup(diary(entry()),true,r),b=setup(blank,false,r);
 assert.equal(await a.run(),'sent');assert.equal(await b.run(),'received');
 assert.equal(b.get(),a.get());a.set(diary(entry(),entry('b')));assert.equal(await a.run(),'sent');assert.equal(await b.run(),'received');
 b.set(diary(entry('a','更新')));assert.equal(await b.run(),'sent');assert.equal(await a.run(),'received');assert.equal(a.get(),b.get());
});
test('independent streams reject ciphertext replay',async()=>{
 const r=relay(),a=setup(diary(entry()),true,r),b=setup(blank,false,r,'sample:trades');
 await a.run();assert.equal(await b.run(),'blocked');assert.equal(b.get(),blank);
});
test('new receiving device with existing different records refuses overwrite',async()=>{
 const r=relay(),a=setup(diary(entry()),true,r),b=setup(diary(entry('b')),false,r);
 await a.run();assert.equal(await b.run(),'review');assert.equal(b.get(),diary(entry('b')));assert.equal(r.rev(),1);
});
test('draft open: no incoming write, retry after close',async()=>{
 const r=relay(),a=setup(diary(entry()),true,r),b=setup(blank,false,r);
 await a.run();b.block();assert.equal(await b.run(),'editing');assert.equal(b.get(),blank);
 b.allow();assert.equal(await b.run(),'received');
 a.set(diary(entry('a','new')));await a.run();b.block();assert.equal(await b.run(),'editing');assert.equal(b.get(),diary(entry()));
 b.allow();assert.equal(await b.run(),'received');
});
test('cancel initial receive',async()=>{const r=relay(),a=setup(diary(entry()),true,r),b=setup(blank,false,r);await a.run();b.deny();assert.equal(await b.run(),'review');assert.equal(b.get(),blank)});
test('both devices change: stop and preserve both',async()=>{
 const r=relay(),a=setup(diary(entry()),true,r),b=setup(blank,false,r);
 await a.run();await b.run();a.set(diary(entry('a','first')));b.set(diary(entry('a','second')));await a.run();
 assert.equal(await b.run(),'conflict');assert.equal(b.get(),diary(entry('a','second')));assert.equal(r.rev(),2);
});
test('accidental clear blocked',async()=>{const r=relay(),a=setup(diary(entry()),true,r);await a.run();a.set(blank);assert.equal(await a.run(),'review');assert.equal(r.rev(),1)});
test('empty original can establish baseline and later add',async()=>{const r=relay(),a=setup(blank,true,r),b=setup(blank,false,r);assert.equal(await a.run(),'sent');assert.equal(await b.run(),'same');b.set(diary(entry()));assert.equal(await b.run(),'sent');assert.equal(await a.run(),'received')});
test('interrupted write readback, no repeat',async()=>{const r=relay(),a=setup(diary(entry()),true,r);r.lose();assert.equal(await a.run(),'unconfirmed');assert.equal(await a.run(),'same');assert.equal(r.writes(),1)});
test('failed local apply retains prior data',async()=>{const r=relay(),a=setup(diary(entry()),true,r),b=setup(blank,false,r);await a.run();b.fail();assert.equal(await b.run(),'blocked');assert.equal(b.get(),blank);assert.equal(b.base(),null)});
test('backup must verify before replacement',()=>{assert.throws(()=>preserveBefore({setItem(){},getItem(){return null}},'backup','old'));let value;preserveBefore({setItem(k,v){value=v},getItem(){return value}},'backup','old');assert.equal(JSON.parse(value).raw,'old')});
test('invalid/duplicate/foreign data rejected',()=>{for(const raw of [diary(entry(),entry()),diary({...entry(),body:null}),diary({...entry(),unexpected:'x'}),js({version:1,records:[],marketEntries:[1]}),'{'])assert.throws(()=>valid(raw));assert.equal(valid(diary(entry())),diary(entry()))});
test('plans and trading data validated separately, default plans empty',()=>{const opts={isRealDate:d=>d==='2026-12-31',tradeValidate:list=>{if(list.some(t=>!t.code))throw Error()}};const plans={events:[],templates:[{id:'d',title:'試験',color:'blue'}]};assert.equal(validateCalendar(js(plans),'plans',opts),js(plans));assert(emptyCalendar(plans,'plans',plans.templates));assert.throws(()=>validateCalendar(js({...plans,events:[{...plans.templates[0],date:'bad',time:''}]}),'plans',opts));assert.throws(()=>validateCalendar(js({version:1,trades:[{id:'x',secret:'no'}]}),'trades',opts));});
test('recipient invite retains nonextractable key and wrong recipient cannot unwrap',async()=>{
 const create=()=>crypto.subtle.generateKey({name:'RSA-OAEP',hash:'SHA-256',modulusLength:3072,publicExponent:new Uint8Array([1,0,1])},false,['wrapKey','unwrapKey']);
 const [a,b,c]=await Promise.all([create(),create(),create()]);const origin=await issue(a.publicKey),offer=await invite(origin,a,b.publicKey);
 const first=await credentials(origin,a),second=await credentials(offer,b);
 assert.equal(first.channel,second.channel);assert(!first.key.extractable);assert(!second.key.extractable);
 await assert.rejects(credentials(offer,c));
});
