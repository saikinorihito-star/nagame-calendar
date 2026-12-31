'use strict';
(() => {
  // 個人用の終値履歴。手動入力と本人専用の検証済み終値同期を保存する。
  const STORAGE_KEY='nagame-market-closes-v1';
  const METRICS=[
    {id:'nikkei',name:'日経平均',close:'marketNikkeiClose',delta:'marketNikkeiDelta'},
    {id:'topix',name:'TOPIX',close:'marketTopixClose',delta:'marketTopixDelta'},
    {id:'growth250',name:'グロース250',close:'marketGrowthClose',delta:'marketGrowthDelta'}
  ];
  const el=id=>document.getElementById(id);
  const numeric=x=>typeof x==='number'&&Number.isFinite(x)&&Math.abs(x)<100000000;
  const realDate=s=>{
    if(typeof s!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(s))return false;
    const [y,m,d]=s.split('-').map(Number),v=new Date(y,m-1,d);
    return v.getFullYear()===y&&v.getMonth()===m-1&&v.getDate()===d;
  };
  const isTradingDate=s=>{
    if(!realDate(s))return false;
    const [y,m,d]=s.split('-').map(Number),date=new Date(y,m-1,d);
    if(date.getDay()===0||date.getDay()===6)return false;
    if(m===12&&d===31||m===1&&d<=3)return false;
    return !(window.CALENDAR_HOLIDAYS||{})[s];
  };
  const japaneseDate=s=>{
    const [y,m,d]=s.split('-').map(Number);
    return y+'年'+m+'月'+d+'日';
  };
  function cleanRow(row){
    if(!row||!realDate(row.date))throw Error('日付が正しくありません');
    if(!isTradingDate(row.date))throw Error('休場日には指数の終値を登録できません');
    const record={date:row.date};
    for(const m of METRICS){
      const close=row[m.id],change=row[m.id+'Change'];
      if(close!==null&&close!==undefined&&(!numeric(close)||close<=0))throw Error(m.name+'の終値を確認してください');
      if(change!==null&&change!==undefined&&!numeric(change))throw Error(m.name+'の前日比を確認してください');
      if(change!==null&&change!==undefined&&(close===null||close===undefined))throw Error(m.name+'の前日比には終値が必要です');
      record[m.id]=close===undefined?null:close;
      record[m.id+'Change']=change===undefined?null:change;
      if(record[m.id]!==null&&record[m.id+'Change']!==null&&record[m.id]-record[m.id+'Change']<=0)
        throw Error(m.name+'の前日比が終値と矛盾しています');
    }
    return record;
  }
  let loadError='',marketRaw;
  function requireCurrent(){
    if(loadError||marketRaw===undefined||localStorage.getItem(STORAGE_KEY)!==marketRaw)
      throw Error('終値履歴を確認できません。再読み込みしてください。');
  }
  const records=new Map();
  try{
    const source=localStorage.getItem(STORAGE_KEY);
    if(source!==null){
      const parsed=JSON.parse(source);
      if(parsed.version!==1||!Array.isArray(parsed.entries))throw Error('終値データの形式が異なります');
      if(parsed.entries.length>10000)throw Error('終値データの件数が多すぎます');
      for(const row of parsed.entries){
        const valid=cleanRow(row);
        if(records.has(valid.date))throw Error('終値の日付が重複しています');
        records.set(valid.date,valid);
      }
    }
    marketRaw=source;
  }catch(err){loadError='保存済み終値データを読み取れません：'+err.message;console.error(err);}
  const snapshot=()=>[...records.values()].sort((a,b)=>a.date.localeCompare(b.date)).map(r=>({...r}));
  function persist(next){
    if(loadError)throw Error(loadError+'。バックアップを確認してください');
    const value=JSON.stringify({version:1,entries:[...next.values()].sort((a,b)=>a.date.localeCompare(b.date))});
    requireCurrent();
    localStorage.setItem(STORAGE_KEY,value);
    if(localStorage.getItem(STORAGE_KEY)!==value)throw Error('終値の保存結果を確認できません');
    marketRaw=value;
    records.clear();
    for(const [key,value] of next)records.set(key,value);
  }
  const indexFormat=new Intl.NumberFormat('ja-JP',{minimumFractionDigits:2,maximumFractionDigits:2});
  const displayValue=x=>x===null||x===undefined?'—':indexFormat.format(x);
  function previousOpenDay(date){
    const [y,m,d]=date.split('-').map(Number);
    const current=new Date(y,m-1,d);
    const holidays=window.CALENDAR_HOLIDAYS||{};
    for(let n=0;n<11;n++){
      current.setDate(current.getDate()-1);
      const dow=current.getDay(),year=current.getFullYear(),month=current.getMonth()+1,day=current.getDate();
      const candidate=[year,String(month).padStart(2,'0'),String(day).padStart(2,'0')].join('-');
      if(dow===0||dow===6||holidays[candidate]||month===12&&day===31||month===1&&day<=3)continue;
      return candidate;
    }
    return null;
  }
  function deltaFor(row,metric){
    if(row[metric.id]===null)return {diff:null,source:''};
    if(row[metric.id+'Change']!==null)return {diff:row[metric.id+'Change'],source:'入力した前日比'};
    const prevDate=previousOpenDay(row.date);
    const prev=prevDate&&records.get(prevDate);
    if(prev&&prev[metric.id]!==null)return {diff:Number((row[metric.id]-prev[metric.id]).toFixed(2)),source:'保存済み前営業日との差（参考）'};
    return {diff:null,source:''};
  }
  function changeNode(diff,close,source){
    const v=document.createElement('div');v.className='market-value-change';
    if(diff===null){
      v.textContent='前日比 —';
    }else{
      const prior=close-diff;
      const pct=prior>0?(diff/prior*100):null;
      v.classList.add(diff>0?'positive':diff<0?'negative':'neutral');
      const amount=document.createElement('span');amount.className='market-change-amount';
      amount.textContent='前日比 '+(diff>0?'+':'')+indexFormat.format(diff);
      v.append(amount);
      if(pct!==null){
        const rate=document.createElement('span');rate.className='market-change-rate';
        rate.textContent=' ('+(pct>0?'+':'')+pct.toFixed(2)+'%)';v.append(rate);
      }
      if(source.startsWith('保存済み'))v.append(' ※');
      v.title=source;
      v.setAttribute('aria-label',source+' '+v.textContent);
    }
    return v;
  }
  function cards(row){
    const grid=document.createElement('div');grid.className='market-daily-values';
    for(const metric of METRICS){
      const card=document.createElement('div');card.className='market-value-card';
      const title=document.createElement('div');title.className='market-value-name';title.textContent=metric.name;
      const value=document.createElement('div');value.className='market-value-number';
      value.textContent=displayValue(row?row[metric.id]:null);
      card.append(title,value);
      const {diff,source}=row?deltaFor(row,metric):{diff:null,source:''};
      card.append(changeNode(diff,row?row[metric.id]:null,source));
      grid.append(card);
    }
    return grid;
  }
  let chosenDate='',initialValues='';
  const editing=()=>!el('marketForm').classList.contains('hidden');
  const draft=()=>JSON.stringify(Array.from(el('marketForm').querySelectorAll('input'),field=>[field.value,field.validity.badInput]));
  const discard=()=>!editing()||draft()===initialValues||confirm('保存していない株価指数の変更を破棄しますか？');
  const inputValue=v=>v===null||v===undefined?'':String(v);
  function showForDate(date){
    if(!realDate(date))return;
    chosenDate=date;
    el('marketDayDate').value=date;
    el('marketForm').classList.add('hidden');
    el('marketDailyValues').replaceChildren(cards(records.get(date)));
    const existing=records.get(date);
    const isOpen=isTradingDate(date);
    el('marketDateStatus').textContent=loadError||(!isOpen
      ?'この日は取引所の休場日です。終値の新規登録はできません。'
      :existing?'登録済み・'+japaneseDate(date)+'（前日比が未入力の場合は、保存済み前営業日から計算できるときだけ参考表示）'
        :'この日の指数値は未登録です。終値を入力・保存できます。');
    el('marketEditBtn').disabled=!!loadError||!isOpen;
    el('marketDeleteBtn').classList.toggle('hidden',!existing);
  }
  const blankOrNumber=(text,label,positive=false)=>{
    const s=text.trim();
    if(!s)return null;
    const v=Number(s);
    if(!Number.isFinite(v)||Math.abs(v)>=100000000||(positive&&v<=0))throw Error(label+'の数値を確認してください');
    return Math.round(v*100)/100;
  };
  el('marketEditBtn').addEventListener('click',()=>{
    if(editing()||!chosenDate||loadError||!isTradingDate(chosenDate))return;
    const row=records.get(chosenDate)||{};
    for(const metric of METRICS){
      el(metric.close).value=inputValue(row[metric.id]);
      el(metric.delta).value=inputValue(row[metric.id+'Change']);
    }
    initialValues=draft();
    el('marketForm').classList.remove('hidden');
  });
  el('marketCancelBtn').addEventListener('click',()=>{if(discard())showForDate(chosenDate);});
  el('marketForm').addEventListener('submit',event=>{
    event.preventDefault();
    if(!chosenDate||loadError)return;
    try{
      const row={date:chosenDate};
      for(const metric of METRICS){
        row[metric.id]=blankOrNumber(el(metric.close).value,metric.name+'の終値',true);
        row[metric.id+'Change']=blankOrNumber(el(metric.delta).value,metric.name+'の前日比');
      }
      const clean=cleanRow(row);
      if(METRICS.every(metric=>clean[metric.id]===null))throw Error('少なくとも1つの指数の終値を入力してください');
      const next=new Map(records);
      next.set(chosenDate,clean);
      persist(next);
      showForDate(chosenDate);
    }catch(err){window.alert('保存できません：'+err.message);}
  });
  el('marketDeleteBtn').addEventListener('click',()=>{
    if(!chosenDate||loadError||!records.has(chosenDate))return;
    if(!window.confirm(japaneseDate(chosenDate)+'の3指数データを削除しますか？（日記と予定は消えません）'))return;
    try{rememberDeleted(chosenDate);const next=new Map(records);next.delete(chosenDate);persist(next);showForDate(chosenDate);}
    catch(err){window.alert('削除できません：'+err.message);}
  });
  function history(){
    const list=el('marketHistoryList');list.replaceChildren();
    if(loadError){const block=document.createElement('p');block.className='market-history-empty';block.textContent=loadError;list.append(block);return;}
    const dates=[...records.keys()].sort().reverse();
    if(!dates.length){
      const empty=document.createElement('p');empty.className='market-history-empty';
      empty.textContent='終値はまだ登録されていません。株日記の「株価指数」から日付を選び、終値を入力してください。';
      list.append(empty);return;
    }
    for(const date of dates){
      const button=document.createElement('button');button.type='button';button.className='market-history-entry';
      const head=document.createElement('div');head.className='market-history-date';
      head.textContent=japaneseDate(date)+'　詳細・編集 ›';
      button.append(head,cards(records.get(date)));
      button.addEventListener('click',()=>{
        closeHistory();
        openDayOverlay(date);
      });
      list.append(button);
    }
  }
  function openHistory(){
    if(syncConfig.parentNode!==syncPanel){
      syncPanel.insertBefore(syncConfig,diagnostic);
      syncConfig.classList.add('hidden');
    }
    history();renderSyncDiagnostic();
    el('marketHistoryOverlay').classList.remove('hidden');
    document.body.style.overflow='hidden';
  }
  function closeHistory(){
    el('marketHistoryOverlay').classList.add('hidden');
    document.body.style.overflow='';
  }
  el('marketHistoryBtn').addEventListener('click',openHistory);
  el('marketHistoryCloseBtn').addEventListener('click',closeHistory);
  document.querySelectorAll('[data-market-close]').forEach(node=>node.addEventListener('click',closeHistory));
  document.addEventListener('keydown',event=>{
    if(event.key!=='Escape'||event.isComposing||event.keyCode===229)return;
    if(!el('marketDayOverlay').classList.contains('hidden'))closeDayOverlay();
    else if(!el('marketHistoryOverlay').classList.contains('hidden'))closeHistory();
  });
  function parseCsv(text){
    const lines=text.replace(/^\uFEFF/,'').replace(/\r\n?/g,'\n').trim().split('\n');
    if(lines.length<2)throw Error('CSVのデータ行がありません');
    if(lines.length>10001)throw Error('CSVの行数が多すぎます');
    function split(line){
      let token='',quoted=false,columns=[];
      for(let i=0;i<line.length;i++){
        const c=line[i];
        if(c==='"'){
          if(quoted&&line[i+1]==='"'){token+='"';i++;}
          else quoted=!quoted;
        }else if(c===','&&!quoted){columns.push(token.trim());token='';}
        else token+=c;
      }
      if(quoted)throw Error('CSVの引用符を確認してください');
      columns.push(token.trim());
      return columns;
    }
    const header=split(lines[0]);
    const names=['date','nikkei','nikkeiChange','topix','topixChange','growth250','growth250Change'];
    if(new Set(header).size!==header.length||!['date','nikkei','topix','growth250'].every(h=>header.includes(h)))throw Error('CSVの見出しを確認してください');
    const result=[];
    for(let i=1;i<lines.length;i++){
      if(!lines[i].trim())continue;
      const values=split(lines[i]);
      if(values.length!==header.length)throw Error((i+1)+'行目の列数が異なります');
      const o=Object.fromEntries(header.map((h,j)=>[h,values[j]]));
      const row={date:o.date};
      for(const metric of METRICS){
        const raw=o[metric.id],delta=o[metric.id+'Change'];
        row[metric.id]=raw===undefined||raw===''?null:blankOrNumber(raw,metric.name+'の終値',true);
        row[metric.id+'Change']=delta===undefined||delta===''?null:blankOrNumber(delta,metric.name+'の前日比');
      }
      const clean=cleanRow(row);
      if(METRICS.every(m=>clean[m.id]===null))throw Error((i+1)+'行目に終値がありません');
      result.push(clean);
    }
    if(!result.length)throw Error('登録できる日付がありません');
    const dates=result.map(x=>x.date);
    if(new Set(dates).size!==dates.length)throw Error('CSVの同じ日付が重複しています');
    return result;
  }
  // iPhoneではユーザーがコピーしたCSVを一度の操作で端末内に取り込める。
  // Clipboard APIはボタン操作時だけ読み込み、外部送信せず保存する。
  function importClipboardCsv(raw){
    if(loadError)throw Error(loadError);
    if(typeof raw!=='string'||raw.length>2000000)throw Error('コピーしたデータの形式または長さを確認してください');
    const text=raw.trim().replace(/^\u0060{3}(?:csv|text)?\s*\n/i,'').replace(/\n\u0060{3}\s*$/,'');
    const rows=parseCsv(text);
    const incoming=rows.filter(row=>{
      const old=records.get(row.date);
      return !old||METRICS.some(m=>old[m.id]!==row[m.id]||old[m.id+'Change']!==row[m.id+'Change']);
    });
    if(!incoming.length){window.alert('すべて登録済みです。更新は不要です。');return 0;}
    const overwritten=incoming.filter(row=>records.has(row.date)).length;
    // 入力済みの終値を変える場合のみ、上書き前に確認する。
    if(overwritten&&!window.confirm(overwritten+'営業日分の保存済み終値を上書きします。よろしいですか？'))return 0;
    const next=new Map(records);
    incoming.forEach(row=>next.set(row.date,row));
    persist(next);
    if(chosenDate&&!editing())showForDate(chosenDate);
    history();
    window.alert(incoming.length+'営業日分の終値を保存しました。');
    return incoming.length;
  }
  function showPasteFallback(){
    openHistory();
    el('marketPasteFallback').classList.remove('hidden');
    el('marketPasteStatus').textContent='ペーストすると自動で保存します。自動で保存されない場合は下のボタンを押してください。';
    // テキスト欄の操作による通常の「ペースト」は、iOS内蔵ブラウザでも利用しやすい。
    // フォーカスを当てるだけでクリップボードを自動取得することはしない。
    el('marketPasteText').focus();
  }
  function clearPasteAfterSuccess(imported){
    if(!imported)return;
    el('marketPasteText').value='';
    el('marketPasteFallback').classList.add('hidden');
    el('marketPasteStatus').textContent='保存しました。';
  }
  // iPhone / iPad のブラウザでは navigator.clipboard.readText() が
  // OSの「ペースト」確認を表示した後でも拒否されることがある。
  // そのため権限APIを呼ばず、最初から通常の貼り付け欄を開く。
  const iosClipboard=()=>/iPhone|iPad|iPod/i.test(navigator.userAgent||'')||
    (/Macintosh/i.test(navigator.userAgent||'')&&navigator.maxTouchPoints>1);
  el('marketPasteBtn').addEventListener('click',async()=>{
    if(iosClipboard()||!navigator.clipboard?.readText){showPasteFallback();return;}
    let text;
    try{text=await navigator.clipboard.readText();}
    catch(err){showPasteFallback();return;}
    try{importClipboardCsv(text);}
    catch(err){showPasteFallback();el('marketPasteStatus').textContent='コピーした内容を確認して、2行のCSVをペーストしてください。';}
  });
  // iOSの「ペースト」で入力された2行CSVは、保存ボタンを押す前に自動で取り込む。
  // 不完全な入力や手入力途中のテキストでは保存しない。
  el('marketPasteText').addEventListener('input',()=>{
    const raw=el('marketPasteText').value.trim();
    const text=raw.replace(/^\u0060{3}(?:csv|text)?\s*\n/i,'').replace(/\n\u0060{3}\s*$/,'');
    const looksComplete=/^date,nikkei,nikkeiChange,topix,topixChange,growth250,growth250Change\s*\r?\n\d{4}-\d{2}-\d{2},/.test(text);
    if(!looksComplete)return;
    try{
      // parseCsv が列数・数字・営業日を確認してから、変更時のみ persist する。
      const imported=importClipboardCsv(raw);
      clearPasteAfterSuccess(imported);
    }catch(err){
      el('marketPasteStatus').textContent='CSVの内容を確認してください：'+err.message;
    }
  });
  el('marketPasteApplyBtn').addEventListener('click',()=>{
    try{
      const imported=importClipboardCsv(el('marketPasteText').value);
      clearPasteAfterSuccess(imported);
    }catch(err){window.alert('取り込めません：'+err.message);}
  });
  el('marketImportBtn').addEventListener('click',()=>el('marketImportFile').click());
  el('marketImportFile').addEventListener('change',async event=>{
    const file=event.target.files?.[0];
    if(!file)return;
    try{
      if(loadError)throw Error(loadError);
      if(file.size>2000000)throw Error('CSVは2MB以下にしてください');
      const rows=parseCsv(await file.text());
      const overwritten=rows.filter(r=>records.has(r.date)).length;
      if(!window.confirm(rows.length+'営業日分を取り込みます（既存の日付 '+overwritten+'件は上書き）。続行しますか？'))return;
      const next=new Map(records);
      rows.forEach(r=>next.set(r.date,r));
      persist(next);
      history();
      window.alert(rows.length+'営業日分の終値を保存しました');
    }catch(err){window.alert('CSVを読み込めません：'+err.message);}
    finally{event.target.value='';}
  });
  // 旧バックアップからの復元では終値データを変更しない。
  function validateAll(entries){
    if(!Array.isArray(entries)||entries.length>10000)throw Error('指数履歴の件数を確認してください');
    const next=new Map();
    for(const item of entries){
      const row=cleanRow(item);
      if(next.has(row.date))throw Error('指数履歴の日付が重複しています');
      next.set(row.date,row);
    }
    return next;
  }
  function replaceAll(entries){
    const next=validateAll(entries);
    persist(next);
    if(chosenDate&&!editing())showForDate(chosenDate);
    return true;
  }

  // Read-only personal market archive. No secret or market data in the public repository.
  const SYNC_CODE_KEY='nagame-market-sync-code-v1';
  const SYNC_SKIP_KEY='nagame-market-sync-deleted-v1';
  const SYNC_URL='https://kqkcmfmchrrapglabwwr.supabase.co/rest/v1/rpc/nagame_read_market_closes';
  const SYNC_PUBLIC_KEY='sb_publishable_HHoS-1l2FSMJFh6-pXrLOA_UToQluHE';
  const syncCodeValid=s=>typeof s==='string'&&/^[A-Za-z0-9_-]{43}$/.test(s);
  const readSyncCode=()=>{try{return localStorage.getItem(SYNC_CODE_KEY)||'';}catch{return '';}};
  function readSkipped(){
    const raw=localStorage.getItem(SYNC_SKIP_KEY);
    if(!raw)return new Set();
    const arr=JSON.parse(raw);
    if(!Array.isArray(arr)||arr.length>10000||arr.some(d=>!realDate(d)))throw Error('同期除外履歴を読み取れません');
    return new Set(arr);
  }
  function rememberDeleted(date){
    const skip=readSkipped();skip.add(date);
    localStorage.setItem(SYNC_SKIP_KEY,JSON.stringify([...skip]));
  }
  function currentJst(){
    const jst=new Date(Date.now()+9*3600000).toISOString();
    return {date:jst.slice(0,10),time:jst.slice(11,16)};
  }
  function validateSyncRows(rows){
    if(!Array.isArray(rows)||rows.length>10000)throw Error('同期データの形式が異なります');
    const now=currentJst(), dates=new Set(), result=[];
    for(const raw of rows){
      const row=cleanRow(raw);
      if(row.date>now.date||row.date===now.date&&now.time<'15:30')throw Error('確定前の日付が含まれています');
      if(dates.has(row.date)||METRICS.some(m=>!numeric(row[m.id])||!numeric(row[m.id+'Change'])))throw Error('同期データが不完全です');
      dates.add(row.date);result.push(row);
    }
    return result;
  }
  // Reload the latest local snapshot before merging; existing dates always win.
  function mergeSyncRows(rawRows){
    if(loadError)throw Error(loadError);
    const rows=validateSyncRows(rawRows), skip=readSkipped();
    requireCurrent();
    const disk=marketRaw;
    let next=new Map(records);
    if(disk){
      const parsed=JSON.parse(disk);
      if(parsed.version!==1)throw Error('終値データの形式が異なります');
      next=validateAll(parsed.entries);
    }
    const addedDates=new Set();
    for(const row of rows){
      if(!next.has(row.date)&&!skip.has(row.date)){next.set(row.date,row);addedDates.add(row.date);}
    }
    if(addedDates.size)persist(next);
    else if(disk){records.clear();for(const [key,value] of next)records.set(key,value);}
    if(chosenDate&&el('marketForm').classList.contains('hidden'))showForDate(chosenDate);
    if(!el('marketHistoryOverlay').classList.contains('hidden'))history();
    return addedDates;
  }
  // Configuration stays on this device; only the read-only code is sent via HTTPS POST.
  const syncPanel=document.createElement('div');
  syncPanel.className='market-clipboard-help';
  const syncTitle=document.createElement('div');syncTitle.className='section-heading';syncTitle.textContent='株価の自動取り込み';
  const syncStatus=document.createElement('p');syncStatus.className='market-hint';syncStatus.setAttribute('role','status');
  const syncInput=document.createElement('input');syncInput.type='text';syncInput.autocomplete='off';syncInput.autocapitalize='none';syncInput.spellcheck=false;syncInput.setAttribute('autocorrect','off');syncInput.setAttribute('enterkeyhint','done');
  syncInput.className='record-body-input';syncInput.placeholder='本人専用の同期コードを貼り付け';syncInput.setAttribute('aria-label','本人専用の同期コード');Object.assign(syncInput.style,{fontSize:'16px',minHeight:'48px',height:'48px',maxHeight:'48px',width:'100%',boxSizing:'border-box'});
  const syncConfig=document.createElement('form');syncConfig.className='hidden';syncConfig.noValidate=true;
  const makeSyncButton=label=>{const b=document.createElement('button');b.type='button';b.className='secondary-btn market-import-btn';b.textContent=label;return b;};
  const syncSet=makeSyncButton('同期コードを登録'),syncNow=makeSyncButton('今すぐ株価を同期'),syncForget=makeSyncButton('自動同期を解除'),syncToggle=makeSyncButton('自動同期の設定');
  syncSet.type='submit';syncSet.style.minHeight='48px';
  const syncHint=document.createElement('p');syncHint.className='market-hint';syncHint.textContent='コードを貼り付けるだけで登録・同期します。自動で始まらない場合は登録ボタンを押してください。';
  const syncFeedback=document.createElement('p');syncFeedback.className='market-hint';syncFeedback.setAttribute('role','status');syncFeedback.setAttribute('aria-live','polite');
  syncConfig.append(syncHint,syncInput,syncSet,syncFeedback,syncForget);
  const diagnostic=document.createElement('details');
  const diagnosticTitle=document.createElement('summary');diagnosticTitle.textContent='日付ごとの同期状況';
  const dateLabel=document.createElement('label');dateLabel.textContent='確認する日付';
  const diagnosticDate=document.createElement('input');diagnosticDate.type='date';diagnosticDate.className='time-input';
  diagnosticDate.style.display='block';diagnosticDate.style.minHeight='44px';diagnosticDate.style.fontSize='16px';
  dateLabel.append(diagnosticDate);
  const diagnosis=document.createElement('p');diagnosis.className='market-hint';
  diagnosis.setAttribute('role','status');diagnosis.setAttribute('aria-live','polite');
  const lastChecked=document.createElement('p');lastChecked.className='market-hint';
  diagnostic.append(diagnosticTitle,dateLabel,diagnosis,lastChecked);
  syncPanel.append(syncTitle,syncStatus,syncNow,syncToggle,syncConfig,diagnostic);
  let lastDiagnostic=null;
  function recentFinishedSession(){
    const now=currentJst();
    return now.time>='15:30'&&isTradingDate(now.date)?now.date:previousOpenDay(now.date);
  }
  function renderSyncDiagnostic(){
    if(!diagnostic.open)return;
    const date=diagnosticDate.value, now=currentJst();
    diagnosticDate.max=now.date;
    lastChecked.textContent=lastDiagnostic?.at?'最終確認（日本時間）：'+lastDiagnostic.at:'';
    diagnosis.textContent=dateDiagnosis(date);
  }
  function dateDiagnosis(date){
    const now=currentJst();
    if(!realDate(date))return '確認する日付を選んでください。';
    if(!isTradingDate(date))return '休場日：終値の登録はありません。';
    if(date>now.date||(date===now.date&&now.time<'15:30'))return '終値確定前：この日はまだ確認できません。';
    if(!syncCodeValid(readSyncCode()))return '未設定：この端末の自動取り込みは設定されていません。';
    if(syncRunning&&!lastDiagnostic)return 'クラウドを確認中です。';
    if(!lastDiagnostic)return '未確認：「今すぐ株価を同期」で、この日付を確認できます。';
    if(lastDiagnostic.error)return lastDiagnostic.error;
    if(lastDiagnostic.deviceError&&lastDiagnostic.rows.has(date))return 'クラウド保存済み。端末への保存を確認できません。';
    try{
      const raw=localStorage.getItem(STORAGE_KEY),stored=raw?JSON.parse(raw):null;
      if(stored&&stored.version!==1)throw Error('端末の保存形式が異なります');
      const local=stored?validateAll(stored.entries).get(date):null;
      const cloud=lastDiagnostic.rows.get(date);
      const skipped=!local&&readSkipped().has(date);
      if(!cloud){
        return '原因未確認（クラウドに対象日の終値なし）。 '+(local?'端末の記録は保持しています。':skipped?'端末で除外しています。':'この端末にも記録がありません。');
      }
      const saved='クラウド保存済み。';
      if(skipped)return saved+'端末で除外：削除済みのため、自動登録しません。';
      if(!local)return saved+'端末に未保存です。';
      if(METRICS.some(m=>local[m.id]!==cloud[m.id]||local[m.id+'Change']!==cloud[m.id+'Change']))
        return saved+'端末の値を保持（差異あり）。';
      return saved+(lastDiagnostic.added.has(date)?'新規保存：この端末に登録しました。':'一致：この端末に反映されています。');
    }catch{return '端末の記録を確認できません。上書きはしていません。';}
  }
  diagnostic.addEventListener('toggle',()=>{if(diagnostic.open){diagnosticDate.value ||= recentFinishedSession();renderSyncDiagnostic();}});
  diagnosticDate.addEventListener('input',renderSyncDiagnostic);
  window.addEventListener('storage',e=>{if(e.key===STORAGE_KEY||e.key===SYNC_SKIP_KEY)renderSyncDiagnostic();});

  el('marketHistoryList').before(syncPanel);
  syncStatus.textContent=readSyncCode()?'自動同期を設定済み。起動時に確認します。':'未設定：本人専用の同期コードを登録してください。';
  function showSyncSetup(anchor=null){
    if(anchor)anchor.after(syncConfig);
    else if(syncConfig.parentNode!==syncPanel)syncPanel.insertBefore(syncConfig,diagnostic);
    syncConfig.classList.remove('hidden');
    syncInput.focus({preventScroll:true});
    syncInput.scrollIntoView({block:'nearest'});
  }
  syncToggle.addEventListener('click',()=>{
    if(syncConfig.parentNode===syncPanel&&!syncConfig.classList.contains('hidden'))syncConfig.classList.add('hidden');
    else showSyncSetup();
  });
  let syncRunning=false,lastSyncAttempt=0,syncGeneration=0;
  async function fetchSyncRows(code){
    const all=[];let after='1900-01-01';
    for(let page=0;page<21;page++){
      const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),12000);
      let rows;
      try{
        const response=await fetch(SYNC_URL+'?limit=500',{
          method:'POST',headers:{apikey:SYNC_PUBLIC_KEY,'Content-Type':'application/json'},
          body:JSON.stringify({read_code:code,after_date:after}),
          cache:'no-store',credentials:'omit',signal:controller.signal
        });
        if(!response.ok)throw Error(response.status===401||response.status===403?'同期コードを確認してください':'同期サーバーに接続できません');
        rows=await response.json();
      }finally{clearTimeout(timer);}
      if(!Array.isArray(rows)||rows.length>500)throw Error('同期サーバーの応答形式が異なります');
      const valid=validateSyncRows(rows);
      if(valid.some((r,i)=>r.date<after||i>0&&r.date<=valid[i-1].date))throw Error('同期の日付順が異なります');
      all.push(...valid);
      if(all.length>10000)throw Error('同期件数が多すぎます');
      if(rows.length<500)return all;
      const next=new Date(valid[valid.length-1].date+'T00:00:00Z');next.setUTCDate(next.getUTCDate()+1);after=next.toISOString().slice(0,10);
    }
    throw Error('同期件数が多すぎます');
  }
  async function syncMarket(force=false){
    const code=readSyncCode();
    if(!syncCodeValid(code)){syncStatus.textContent='未設定：本人専用の同期コードを登録してください。';return;}
    if(syncRunning)return;
    if(!force&&Date.now()-lastSyncAttempt<300000)return;
    if(loadError){syncStatus.textContent=loadError;return;}
    syncRunning=true;lastSyncAttempt=Date.now();const generation=syncGeneration;
    syncStatus.textContent='検証済みの終値を確認中…';syncNow.disabled=true;
    lastDiagnostic=null;renderSyncDiagnostic();refreshDailyStatus();
    let cloudSnapshot;
    const stamp=()=>{const {date,time}=currentJst();return date+' '+time;};
    try{
      const rows=await fetchSyncRows(code);
      if(generation!==syncGeneration||code!==readSyncCode())return;
      cloudSnapshot={at:stamp(),rows:new Map(rows.map(row=>[row.date,row])),added:new Set()};
      const added=mergeSyncRows(rows);
      cloudSnapshot.added=added;lastDiagnostic=cloudSnapshot;
      syncStatus.textContent=added.size?added.size+'営業日分を自動登録しました。':'同期完了：新しい未登録データはありません。';
    }catch(err){if(generation===syncGeneration&&code===readSyncCode()){
      lastDiagnostic=cloudSnapshot?{...cloudSnapshot,deviceError:true}:{at:stamp(),error:'原因未確認：クラウドの終値を読み取れませんでした。'};
      syncStatus.textContent='同期できませんでした。既存の記録は保持しています。'+err.message;
    }}
    finally{syncRunning=false;syncNow.disabled=false;renderSyncDiagnostic();refreshDailyStatus();if(generation!==syncGeneration&&readSyncCode())void syncMarket(true);}
  }
  function registerSyncCode(showError=false){
    const code=syncInput.value.replace(/\s/g,'');
    if(!syncCodeValid(code)){
      if(showError){syncFeedback.textContent='43文字の同期コードを確認してください。';syncStatus.textContent='同期コードの形式を確認してください。';}
      return false;
    }
    try{
      localStorage.setItem(SYNC_CODE_KEY,code);syncGeneration++;lastDiagnostic=null;renderSyncDiagnostic();
      syncInput.value='';syncFeedback.textContent='';syncInput.blur();syncConfig.classList.add('hidden');
      syncStatus.textContent='同期コードを登録しました。検証済みの終値を確認します。';refreshDailyStatus();
      void syncMarket(true);return true;
    }catch(err){syncFeedback.textContent='設定を保存できませんでした。';syncStatus.textContent=syncFeedback.textContent;return false;}
  }
  syncConfig.addEventListener('submit',event=>{event.preventDefault();registerSyncCode(true);});
  syncInput.addEventListener('input',()=>{syncFeedback.textContent='';registerSyncCode(false);});
  syncInput.addEventListener('change',()=>{if(syncInput.value)registerSyncCode(false);});
  syncForget.addEventListener('click',()=>{
    try{localStorage.removeItem(SYNC_CODE_KEY);syncGeneration++;lastDiagnostic=null;renderSyncDiagnostic();syncInput.value='';syncFeedback.textContent='';syncStatus.textContent='自動同期を解除しました。登録済みの終値は残ります。';refreshDailyStatus();}
    catch(err){syncStatus.textContent='設定を解除できませんでした。';}
  });
  syncNow.addEventListener('click',()=>{if(!syncCodeValid(readSyncCode()))showSyncSetup();else void syncMarket(true);});
  function resumeSync(){
    return syncMarket(Boolean(lastDiagnostic?.error||lastDiagnostic?.deviceError));
  }
  document.addEventListener('visibilitychange',()=>{if(!document.hidden)void resumeSync();});
  window.addEventListener('online',resumeSync);
  window.addEventListener('storage',event=>{
    if(event.storageArea!==localStorage||(event.key!==SYNC_CODE_KEY&&event.key!==null))return;
    syncGeneration++;lastDiagnostic=null;
    syncStatus.textContent=readSyncCode()?'同期設定が変更されました。':'未設定：本人専用の同期コードを登録してください。';
    renderSyncDiagnostic();refreshDailyStatus();
    if(readSyncCode())void syncMarket(true);
  });
  setInterval(()=>{if(!document.hidden&&readSyncCode())syncMarket();},300000);
  if(readSyncCode())setTimeout(()=>syncMarket(),0);

  const dailySyncButton=makeSyncButton('今すぐ株価を同期');
  const dailySyncStatus=document.createElement('p');dailySyncStatus.className='market-hint';dailySyncStatus.setAttribute('role','status');
  el('marketDailyValues').before(dailySyncButton,dailySyncStatus);
  function refreshDailyStatus(){
    dailySyncButton.textContent=syncCodeValid(readSyncCode())?'今すぐ株価を同期':'自動同期を設定';
    dailySyncStatus.textContent=chosenDate?dateDiagnosis(chosenDate):syncStatus.textContent;
  }
  refreshDailyStatus();
  dailySyncButton.addEventListener('click',async()=>{
    if(!syncCodeValid(readSyncCode())){showSyncSetup(dailySyncStatus);return;}
    await syncMarket(true);refreshDailyStatus();
  });
  const openMarketDate=date=>{
    showForDate(date);
    refreshDailyStatus();
    if(realDate(date)&&isTradingDate(date)&&readSyncCode()){
      void syncMarket(!records.has(date)&&!syncRunning&&Date.now()-lastSyncAttempt>15000).finally(refreshDailyStatus);
    }
  };
  function openDayOverlay(date){
    if(!realDate(date))return;
    openMarketDate(date);
    el('marketDayOverlay').classList.remove('hidden');
    document.body.style.overflow='hidden';
    el('marketDayOverlay').querySelector('.market-history-body').scrollTop=0;
  }
  function closeDayOverlay(){
    if(!discard())return;
    el('marketForm').classList.add('hidden');
    el('marketDayOverlay').classList.add('hidden');
    document.body.style.overflow='';
  }
  el('marketDayBtn').addEventListener('click',()=>openDayOverlay(recentFinishedSession()));
  document.querySelectorAll('[data-market-day-close]').forEach(node=>node.addEventListener('click',closeDayOverlay));
  el('marketDayDate').addEventListener('change',()=>{
    const date=el('marketDayDate').value;
    if(date===chosenDate)return;
    if(realDate(date)&&discard())openMarketDate(date);
    else el('marketDayDate').value=chosenDate;
  });
  window.addEventListener('pageshow',()=>{void syncMarket(true).finally(refreshDailyStatus);});
  window.addEventListener('focus',()=>{void resumeSync().finally(refreshDailyStatus);});
  window.MarketArchive={requireCurrent,showForDate:openMarketDate,getAll:snapshot,replaceAll,validateAll};
})();