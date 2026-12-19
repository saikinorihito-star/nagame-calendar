// Isolated implementation. Never activates itself and never writes legacy localStorage.
const DB='nagame-isolated-atomic-restore-v1';
const STORE='generations', ACTIVE='snapshot';
const GROUPS=Object.freeze(['calendar','diary','market']);
const own=(o,k)=>Object.prototype.hasOwnProperty.call(o,k);
const object=o=>o!==null&&typeof o==='object'&&!Array.isArray(o);
function valid(k,v){
 if(!object(v))return false;
 if(k==='calendar')return Array.isArray(v.events)&&Array.isArray(v.templates);
 if(k==='diary')return v.version===1&&Array.isArray(v.records);
 return k==='market'&&v.version===1&&Array.isArray(v.entries);
}
function validateGroups(input,all){
 if(!object(input))throw new Error('invalid-groups');
 const keys=Object.keys(input);
 if(!keys.length||(all&&keys.length!==GROUPS.length)||keys.some(k=>!GROUPS.includes(k)||!valid(k,input[k])))
  throw new Error('invalid-groups');
}
function safeChanges(input,all){
 validateGroups(input,all);
 return structuredClone(input);
}
function verify(existing){
 if(!object(existing)||!Number.isSafeInteger(existing.rev)||existing.rev<1)
  throw new Error('invalid-snapshot');
 // IndexedDB get already returns a detached structured clone.
 validateGroups(existing.groups,true);
 return existing;
}
function connect(){
 return new Promise((resolve,reject)=>{
  const r=indexedDB.open(DB,1);
  let blocked=false;
  r.onupgradeneeded=()=>r.result.createObjectStore(STORE);
  r.onblocked=()=>{blocked=true;reject(new Error('database-blocked'));};
  r.onsuccess=()=>{if(blocked){r.result.close();return;}r.result.onversionchange=()=>r.result.close();resolve(r.result);};
  r.onerror=()=>reject(r.error??new Error('database-open-failed'));
 });
}
export async function current(){
 const db=await connect();
 try{
  return await new Promise((resolve,reject)=>{
    const t=db.transaction(STORE,'readonly');let snapshot;
    const q=t.objectStore(STORE).get(ACTIVE);
    q.onsuccess=()=>{snapshot=q.result;};
    t.onabort=()=>reject(t.error??new Error('read-aborted'));
    t.oncomplete=()=>{
     try{resolve(snapshot===undefined?null:verify(snapshot));}
     catch(e){reject(e);}
    };
  });
 }finally{db.close();}
}
async function change(expected, supplied, init, initialPresence){
 const changes=safeChanges(supplied,init);
 if(!init&&(!Number.isSafeInteger(expected)||expected<1))throw new Error('invalid-revision');
 const db=await connect();
 try{
  return await new Promise((resolve,reject)=>{
   const t=db.transaction(STORE,'readwrite',{durability:'strict'});
   let output, reason;
   t.onabort=()=>reject(reason??t.error??new Error('save-aborted'));
   t.oncomplete=()=>resolve(output);
   const stop=error=>{reason=error;try{t.abort();}catch{reject(error);}};
   if(t.durability!=='strict'){stop(new Error('strict-unavailable'));return;}
   const s=t.objectStore(STORE);
   const r=s.get(ACTIVE);
   r.onsuccess=()=>{
    try{
     if(init&&r.result!==undefined)throw new Error('already-initialized');
     const previous=init?null:verify(r.result);
     if(!init&&own(previous,'migrationPending'))throw new Error('migration-pending');
     if(!init&&previous.rev!==expected)throw new Error('revision-conflict');
     if(!init&&previous.rev===Number.MAX_SAFE_INTEGER)throw new Error('revision-overflow');
     const groups=Object.fromEntries(GROUPS.map(k=>[k,own(changes,k)?changes[k]:previous.groups[k]]));
     output={rev:init?1:previous.rev+1,groups};
     if(init)output.migrationPending=initialPresence;
     // One whole record replaces all three groups atomically; no second storage API
     // and no compensating write. Resolve only on transaction completion.
     s.put(output,ACTIVE);
    }catch(e){stop(e);}
   };
  });
 }finally{db.close();}
}
export const seedPending=(groups,presence)=>{
 if(!Array.isArray(presence)||presence.length!==4||!presence.every(x=>typeof x==='boolean'))
  throw new Error('invalid-migration-marker');
 return change(null,groups,true,[...presence]);
};
export async function finishMigration(capture){
 const db=await connect();
 try{
  return await new Promise((resolve,reject)=>{
   const t=db.transaction(STORE,'readwrite',{durability:'strict'});
   let output,reason;
   t.onabort=()=>reject(reason??t.error??new Error('migration-aborted'));
   t.oncomplete=()=>resolve(output);
   const stop=error=>{reason=error;try{t.abort();}catch{reject(error);}};
   if(t.durability!=='strict'){stop(new Error('strict-unavailable'));return;}
   const store=t.objectStore(STORE), request=store.get(ACTIVE);
   request.onsuccess=()=>{
    try{
     const previous=verify(request.result);
     if(!own(previous,'migrationPending')){output=previous;return;}
     const mask=previous.migrationPending;
     if(previous.rev!==1||!Array.isArray(mask)||mask.length!==4||!mask.every(x=>typeof x==='boolean'))
      throw new Error('invalid-migration-marker');
     // Capture the latest legacy snapshot synchronously in this transaction.
     // Pending is never exposed to the user as a successfully migrated state.
     const {groups,presence}=capture();
     if(mask.some((had,i)=>had&&!presence[i]))throw new Error('legacy-source-missing');
     output={rev:2,groups:safeChanges(groups,true)};
     store.put(output,ACTIVE);
    }catch(e){stop(e);}
   };
  });
 }finally{db.close();}
}
export const commit=(expected,changes)=>change(expected,changes,false);
