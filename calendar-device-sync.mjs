// Transport and key material are provided by the registered device.
const enc=new TextEncoder(), dec=new TextDecoder('utf-8',{fatal:true});
const b64=a=>Bufferless(new Uint8Array(a));
function Bufferless(bytes){
 let out='';for(let i=0;i<bytes.length;i+=8192)out+=String.fromCharCode(...bytes.subarray(i,i+8192));
 return btoa(out);
}
const bytes=s=>Uint8Array.from(atob(s),c=>c.charCodeAt(0));
const digest=async s=>b64(await crypto.subtle.digest('SHA-256',enc.encode(s)));
const aad=(channel,rev)=>enc.encode(JSON.stringify(['calendar-device-v1',channel,rev]));
const limit=384*1024;
function clearsRecords(previous,next){
 const a=JSON.parse(previous),b=JSON.parse(next);
 return Array.isArray(a.events)&&a.events.length>0&&b.events?.length===0;
}
export function connect({key,channel,relay,local,validate,empty,notify}){
 if(!channel||key.extractable||key.algorithm.name!=='AES-GCM'||key.algorithm.length!==256)throw Error('key');
 let busy=false,dirty=false,enabled=true;
 async function step(){
  const uncertain=local.pending();
  const original=validate(local.read()), base=local.base();
  const unchanged=()=>enabled&&local.read()===original&&JSON.stringify(local.base())===JSON.stringify(base);
  const current=await digest(original), packet=await relay.get(channel);
  let rev=0,remote=null;
  if(packet===null){
   if(base||uncertain)return 'missing';
   if(!local.seed)return 'waiting';
  }else{
   rev=packet.rev;
   if(!Number.isSafeInteger(rev)||rev<1||rev>=Number.MAX_SAFE_INTEGER||typeof packet.iv!=='string'||packet.iv.length!==16||typeof packet.body!=='string'||packet.body.length>limit)throw Error();
   if(base&&rev<base.rev)return 'rollback';
   remote=validate(dec.decode(await crypto.subtle.decrypt({name:'AES-GCM',iv:bytes(packet.iv),additionalData:aad(channel,rev)},key,bytes(packet.body))));
   if(base&&rev===base.rev&&await digest(remote)!==base.hash)return 'rollback';
   if(!unchanged())return 'changed';
   if(remote===original){
    if(base?.rev!==rev)local.mark({rev,hash:current});
    local.setPending(false);return 'same';
   }
   if(uncertain)return 'review';
   if(!base){
    if(local.seed||!empty(original)||empty(remote))return 'review';
    if(!local.canApply())return 'editing';
    if(!local.acceptFirst?.(JSON.parse(remote)))return 'review';
    const hash=await digest(remote);
    if(!unchanged())return 'changed';
    if(!local.canApply())return 'editing';
    local.apply(remote);
    if(local.read()!==remote)return 'local-unconfirmed';
    local.mark({rev,hash});return 'received';
   }
   if(rev>base.rev){
    if(current!==base.hash)return 'conflict';
    if(empty(remote)||clearsRecords(original,remote))return 'review';
    const hash=await digest(remote);
    if(!unchanged())return 'changed';
    if(!local.canApply())return 'editing';
    local.apply(remote);
    if(local.read()!==remote)return 'local-unconfirmed';
    local.mark({rev,hash});return 'received';
   }
   if(empty(original)||clearsRecords(remote,original))return 'review';
  }
  const iv=crypto.getRandomValues(new Uint8Array(12));
  const body=b64(await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:aad(channel,rev+1)},key,enc.encode(original)));
  if(body.length>limit)return 'size';
  if(!unchanged())return 'changed';
  const next={rev:rev+1,iv:b64(iv),body};
  local.setPending(true);
  try{
   if(!await relay.append(channel,rev,next))return 'review';
   const saved=await relay.get(channel);
   if(saved?.rev!==next.rev||saved.iv!==next.iv||saved.body!==body)return 'unconfirmed';
  }catch(err){if(err?.message==='limit'){local.setPending(false);return 'limit'}return 'unconfirmed'}
  if(!enabled||JSON.stringify(local.base())!==JSON.stringify(base))return 'review';
  if(local.read()!==original){
   local.mark({rev:next.rev,hash:current});local.setPending(false);dirty=true;return 'changed';
  }
  local.mark({rev:next.rev,hash:current});local.setPending(false);return 'sent';
 }
 async function refresh(){
  if(!enabled)return;
  if(busy){dirty=true;return}
  busy=true;
  try{
   do{
    dirty=false;
    let result;
    try{result=await step()}catch(err){result=err?.message==='not-approved'?'denied':'blocked'}
    if(enabled)notify(result);
    if(!['same','received','sent','changed'].includes(result))break;
   }while(dirty&&enabled)
  }finally{busy=false}
 }
 return {refresh,stop(){enabled=false}};
}
