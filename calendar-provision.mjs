const endpoint="https://kqkcmfmchrrapglabwwr.supabase.co",publicKey="sb_publishable_HHoS-1l2FSMJFh6-pXrLOA_UToQluHE";
const hex=b=>Array.from(new Uint8Array(b),n=>n.toString(16).padStart(2,'0')).join('');
const algo={name:'AES-GCM',length:256};
const wrap=(raw,pub)=>crypto.subtle.wrapKey('raw',raw,pub,'RSA-OAEP');
const unwrap=(cipher,pair,exportable)=>crypto.subtle.unwrapKey('raw',cipher,pair.privateKey,'RSA-OAEP',algo,exportable,['encrypt','decrypt']);
export async function issue(pub){
 const create=()=>crypto.subtle.generateKey(algo,true,['encrypt','decrypt']);
 return {auth:await wrap(await create(),pub),content:await wrap(await create(),pub)};
}
export async function invite(record,pair,destination){
 return {auth:await wrap(await unwrap(record.auth,pair,true),destination),content:await wrap(await unwrap(record.content,pair,true),destination)};
}
export async function credentials(record,pair){
 const ticket=hex(await crypto.subtle.exportKey('raw',await unwrap(record.auth,pair,true)));
 const key=await unwrap(record.content,pair,false);
 const channel=hex(await crypto.subtle.digest('SHA-256',new TextEncoder().encode('nagame-calendar-v1:'+ticket))).slice(0,32);
 async function rpc(stream,expected=null,nonce=null,payload=null){
  const ctl=new AbortController(),timeout=setTimeout(()=>ctl.abort(),15000);
  try{
   const response=await fetch(endpoint+'/rest/v1/rpc/calendar_device_exchange_v1',{
    method:'POST',cache:'no-store',redirect:'error',credentials:'omit',referrerPolicy:'no-referrer',
    signal:ctl.signal,headers:{apikey:publicKey,'Content-Type':'application/json'},
    body:JSON.stringify({ticket,stream,expected,nonce,payload})
   });
   if(!response.ok)throw Error();
   const v=await response.json();
   if(v==='denied')throw Error('not-approved');
   if(v==='limit')throw Error('limit');
   return v;
  }finally{clearTimeout(timeout)}
 }
 return {channel,key,relay(stream){
 if(!['plans','diary','trades'].includes(stream))throw Error('stream');
 return {
  async get(){const v=await rpc(stream);if(v==='empty')return null;if(!v||typeof v!=='object')throw Error();return v},
  async append(_,rev,p){return await rpc(stream,rev,p.iv,p.body)==='stored'}
 }} };
}
