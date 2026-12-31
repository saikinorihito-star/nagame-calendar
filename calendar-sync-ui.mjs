import {issue,invite,credentials} from './calendar-provision.mjs';
import {connect} from './calendar-device-sync.mjs';
import {emptyCalendar} from './calendar-sync-data.mjs';
const rsa={name:'RSA-OAEP',hash:'SHA-256'},groups=['plans','diary','trades'];
const labels={plans:'予定・登録ボタン',diary:'日記',trades:'株日記'};
const b64=b=>{let s='',a=new Uint8Array(b);for(let i=0;i<a.length;i+=8192)s+=String.fromCharCode(...a.subarray(i,i+8192));return btoa(s)};
const un64=x=>{if(typeof x!=='string'||x.length>2048)throw Error();return Uint8Array.from(atob(x),c=>c.charCodeAt(0))};
const fingerprint=async raw=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',raw)).slice(0,8),n=>n.toString(16).padStart(2,'0')).join('').match(/.{4}/g).join(' ');
function idb(key,value){
 return new Promise((ok,fail)=>{
  const req=indexedDB.open('nagame-calendar-device-v1',1);
  req.onupgradeneeded=()=>req.result.createObjectStore('keys');
  req.onerror=req.onblocked=()=>fail(Error());
  req.onsuccess=()=>{
   const db=req.result,tx=db.transaction('keys',value?'readwrite':'readonly'),s=tx.objectStore('keys');
   const q=value?s.add(value,key):s.get(key);
   tx.oncomplete=()=>{db.close();ok(q.result)};
   tx.onabort=()=>{db.close();fail(Error())};
  };
 });
}
async function device(create){
 let pair=await idb('pair');
 if(!pair&&create){
  await idb('pair',await crypto.subtle.generateKey({...rsa,modulusLength:3072,publicExponent:new Uint8Array([1,0,1])},false,['wrapKey','unwrapKey']));
  pair=await idb('pair');
 }
 if(!pair||pair.privateKey.extractable)throw Error();
 const raw=await crypto.subtle.exportKey('spki',pair.publicKey);
 return {pair,raw,number:await fingerprint(raw)};
}
function download(name,data){
 const a=document.createElement('a'),url=URL.createObjectURL(new Blob([JSON.stringify(data)],{type:'application/json'}));
 a.href=url;a.download=name+'.json';document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),60000);
}
async function loadFile(input){
 const f=input.files[0];if(!f||f.size>4096)throw Error();return JSON.parse(await f.text());
}
const flag='nagame-calendar-auto-v1';
export async function mountCalendarSync(app){
 const $=id=>document.getElementById(id),status=$('calendar-sync-status');
 let sessions=[],results={},info,record,identity,starting=false,timer;
 const read=group=>app.validate(app.read(group),group);
 const empty=(raw,group)=>emptyCalendar(JSON.parse(raw),group,app.defaults);
 const explain={waiting:'元の端末からの保存待ち',same:'同期済み',sent:'送信・再確認済み',received:'受信・保存済み',editing:'入力画面を閉じると再確認します',conflict:'両端末で変更あり・停止',review:'内容の違い・全件削除・送信未確認のため停止',missing:'保存版が見つかりません',rollback:'保存版の不整合・停止',blocked:'通信・保存・データの検査で停止',unconfirmed:'送信結果を確認できません',changed:'変更を再確認します',size:'1版の容量上限を超えています',limit:'保存容量上限・停止',denied:'登録IDの承認待ち','local-unconfirmed':'端末保存の確認ができません'};
 function failure(){status.textContent='処理できませんでした。元のデータ・控えを残してください。'}
 function render(){
  status.textContent=groups.map(g=>labels[g]+'　'+(explain[results[g]]||'確認中')).join(' / ');
  $('calendar-invite-section').hidden=!groups.every(g=>['same','sent','received'].includes(results[g]));
 }
 async function show(){
  record=await idb('session');if(!record)return;
  identity=await device(false);
  info=await credentials(record,identity.pair);
  $('calendar-sync-code').textContent=info.channel;
  $('calendar-sync-new').hidden=true;$('calendar-sync-known').hidden=false;
  $('calendar-approval').hidden=!record.seed;
  status.textContent='この画面の同期は停止中です。';
 }
 function refresh(){
  if(!sessions.length)return;
  clearTimeout(timer);
  timer=setTimeout(()=>sessions.forEach(s=>s.refresh()),180);
 }
 function stop(){
  clearTimeout(timer);sessions.forEach(s=>s.stop());sessions=[];
  localStorage.setItem(flag,'off');
  if(localStorage.getItem(flag)!=='off')throw Error();
  $('calendar-sync-stop').hidden=true;$('calendar-sync-run').textContent='同期を開始';
  $('calendar-invite-section').hidden=true;
  status.textContent='この画面の同期を停止しました。端末・保存先の記録は残っています。';
 }
 async function start(){
  if(starting)return;if(sessions.length){refresh();return}
  starting=true;
  try{
   if(!info)throw Error();
   const active=localStorage.getItem(flag)===info.channel;
   if(!active&&!confirm('予定・日記・株日記を端末で暗号化し、Supabaseの本人用保存先へ保存します。終値履歴は対象外です。元の端末の控えを保存しましたか？'))return;
   groups.forEach(read);
   localStorage.setItem(flag,info.channel);
   if(localStorage.getItem(flag)!==info.channel)throw Error();
   results={};render();
   $('calendar-sync-stop').hidden=false;$('calendar-sync-run').textContent='今すぐ確認';
   // Stream-specific revision, AEAD context and backup. A write failure in one cannot erase another.
   for(const group of groups){
    const prefix='nagame-calendar-sync-v1:'+info.channel+':'+group;
    const get=k=>localStorage.getItem(prefix+k);
    function set(k,value){
     const raw=JSON.stringify(value);localStorage.setItem(prefix+k,raw);
     if(get(k)!==raw)throw Error('state');
    }
    const session=connect({key:info.key,channel:info.channel+':'+group,relay:info.relay(group),
     empty:raw=>empty(raw,group),validate:raw=>app.validate(raw,group),
     notify(result){results[group]=result;render()},
     local:{
      seed:record.seed,
      read(){if(localStorage.getItem(flag)!==info.channel)throw Error();return read(group)},
      canApply:()=>localStorage.getItem(flag)===info.channel&&app.canApply(),
      acceptFirst:()=>confirm(labels[group]+'を、この画面の空のデータへ取り込みますか？'),
      apply:raw=>app.apply(group,raw),
      pending:()=>get(':pending')!==null&&get(':pending')!=='false',
      setPending:v=>set(':pending',v),
      base(){
       const raw=get(':base');if(raw===null)return null;
       const b=JSON.parse(raw);
       if(!Number.isSafeInteger(b.rev)||b.rev<1||typeof b.hash!=='string'||b.hash.length!==44)throw Error('state');
       return b;
      },mark:b=>set(':base',b)
     }
    });
    sessions.push(session);
   }
   // Run each stream once. Subsequent edits and focus events are coalesced.
   for(const session of sessions)await session.refresh();
  }catch{sessions.forEach(s=>s.stop());sessions=[];failure()}finally{starting=false}
 }
 function task(id,fn){
  $(id).onclick=async function(){if(this.disabled)return;this.disabled=true;try{await fn()}catch{failure()}finally{this.disabled=false}};
 }
 task('calendar-prepare',async()=>{
  // Must be the existing data-bearing installation, never an empty dashboard copy.
  if(groups.every(g=>empty(read(g),g))){status.textContent='以前のデータが見えるホーム画面から始めてください。';return;}
  if(!confirm('元のホーム画面とバックアップを残したまま、登録IDを作りますか？ この操作ではデータを送信しません。'))return;
  const {pair}=await device(true);await idb('session',{...await issue(pair.publicKey),seed:true});await show();
 });
 task('calendar-card',async()=>{
  const d=await device(true);
  $('calendar-card-number').textContent='照合番号　'+d.number;
  download('calendar-device',{type:'calendar-device-v1',pub:b64(d.raw)});
  status.textContent='登録ファイルを元の端末へ渡してください。';
 });
 task('calendar-sync-backup',()=>{
  const before={};
  for(const group of groups){
   const raw=localStorage.getItem('nagame-calendar-sync-before-v1:'+group);
   if(raw!==null){const copy=JSON.parse(raw);if(copy.version!==1||!(copy.raw===null||typeof copy.raw==='string'))throw Error();before[group]=copy.raw;}
  }
  if(!Object.keys(before).length){status.textContent='同期で置き換えた記録はまだありません。';return;}
  download('calendar-sync-before',{type:'calendar-sync-before-v1',before});
  status.textContent='同期直前の控えです。元のバックアップと一緒に保管してください。通常の復元ファイルとは別形式です。';
 });
 task('calendar-sync-run',start);
 task('calendar-sync-stop',stop);
 task('calendar-pick-card',()=>{$('calendar-card-file').value='';$('calendar-card-file').click()});
 $('calendar-card-file').onchange=async()=>{
  try{
   const p=await loadFile($('calendar-card-file'));if(p.type!=='calendar-device-v1')throw Error();
   const raw=un64(p.pub),key=await crypto.subtle.importKey('spki',raw,rsa,false,['wrapKey']);
   if(key.algorithm.modulusLength!==3072)throw Error();
   const number=await fingerprint(raw);
   if(!confirm('相手の照合番号と一致しますか？\n'+number+'\n自分の端末の番号と比較してください。'))return;
   const wrapped=await invite(record,identity.pair,key);
   download('calendar-invite',{type:'calendar-invite-v1',number,auth:b64(wrapped.auth),content:b64(wrapped.content)});
   status.textContent='招待ファイルを相手の端末のカレンダーで開いてください。';
  }catch{failure()}
 };
 task('calendar-join',()=>{$('calendar-invite-file').value='';$('calendar-invite-file').click()});
 $('calendar-invite-file').onchange=async()=>{
  try{
   const p=await loadFile($('calendar-invite-file')),d=await device(false);
   if(p.type!=='calendar-invite-v1'||p.number!==d.number)throw Error();
   const rec={seed:false,auth:un64(p.auth),content:un64(p.content)};
   const c=await credentials(rec,d.pair);
   if(!confirm('元の端末の登録IDと一致しますか？\n'+c.channel))return;
   await idb('session',rec);await show();
  }catch{failure()}
 };
 for(const event of ['pageshow','focus','online','calendar-personal-saved','calendar-editor-closed'])window.addEventListener(event,refresh);
 try{await show();if(info&&localStorage.getItem(flag)===info.channel)await start()}catch{failure()}
}
