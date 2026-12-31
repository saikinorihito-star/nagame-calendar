'use strict';
// The calendar owns navigation and backup transactions. Trading data never enters market sync.
window.createTradeDiary=function({dateKey,isRealDate,makeId,notify,refresh}){
  const el=id=>document.getElementById(id);
  const form=el('tradeForm'),dialog=el('tradeDialog'),code=el('tradeCode'),name=el('tradeName');
  const period=el('tradePeriod'),query=el('tradeQuery'),filter=el('tradeSideFilter');
  const key='nagame-trades-v1';
  const validCode=c=>typeof c==='string'&&/^[0-9][0-9A-Z][0-9][0-9A-Z][0-9]?$/.test(c);
  const normalize=s=>s.normalize('NFKC').trim().toUpperCase();
  const side=t=>t.side==='buy'?'買い':'売り';
  const yen=n=>n.toLocaleString('ja-JP')+'円';
  const signed=n=>n===null?'未確定':(n>0?'＋':'')+yen(n);
  const byDate=(a,b)=>b.date.localeCompare(a.date)||b.createdAt.localeCompare(a.createdAt);
  const limit=99999999999;
  const money=n=>Number.isSafeInteger(n)&&Math.abs(n)<=limit;
  // 0.01円を単位に掛け算し、小数の誤差を避ける。
  function total(price,shares){
    const units=Math.round(price*100);
    if(!Number.isFinite(price)||price<=0||units/100!==price||!money(shares)||shares<=0||
       !Number.isSafeInteger(units*shares)||units*shares>limit*100)return null;
    return units*shares/100;
  }
  function validAmount(t){
    if(t.price===undefined&&t.shares===undefined)return money(t.amount)&&t.amount>0;
    return typeof t.amount==='number'&&total(t.price,t.shares)===t.amount;
  }
  function pricing(){
    const p=normalize(el('tradePrice').value),q=normalize(el('tradeShares').value);
    if(!p&&!q&&current&&current.price===undefined)return {amount:current.amount};
    if(!/^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d{1,2})?$/.test(p)||Number(p.replaceAll(',',''))<=0)
      throw Error('単価は0円より大きい金額を小数第2位までで入力してください。');
    if(!/^(?:\d+|\d{1,3}(?:,\d{3})+)$/.test(q)||Number(q.replaceAll(',',''))<=0)
      throw Error('株数は1株以上の整数で入力してください。');
    const price=Number(p.replaceAll(',','')),shares=Number(q.replaceAll(',',''));
    const amount=total(price,shares);
    if(amount===null)throw Error('合計金額または株数が上限を超えています。');
    return {price,shares,amount};
  }
  function updateTotal(){
    const out=el('tradeTotal');
    try{
      const result=pricing();
      out.value=yen(result.amount);
      el('tradeLegacy').classList.toggle('hidden',result.price!==undefined);
    }catch{
      out.value='—';
      el('tradeLegacy').classList.add('hidden');
    }
  }
  for(const id of ['tradePrice','tradeShares'])el(id).addEventListener('input',updateTotal);
  const category=el('tradeCategory');
  const categories=['決算','押し目買い','上放れ','材料・ニュース','業績・割安','配当・優待','利益確定','損切り','資金調整','その他'];
  for(const label of categories)category.add(new Option(label,label));
  function validate(list){
    const ids=new Set();
    if(!Array.isArray(list)||list.length>50000)throw Error('株日記の件数が不正です');
    for(const t of list){
      if(!t||typeof t.id!=='string'||!t.id||ids.has(t.id)||!isRealDate(t.date)||t.date<'1900-01-01'||
        (t.category!==undefined&&t.category!==''&&!categories.includes(t.category))||!validCode(t.code)||typeof t.name!=='string'||!t.name.trim()||t.name.length>160||
        !['buy','sell'].includes(t.side)||!validAmount(t)||
        !(t.profit===null||money(t.profit))||typeof t.reason!=='string'||t.reason.length>10000||
        typeof t.createdAt!=='string'||typeof t.updatedAt!=='string')throw Error('株日記に不正なデータがあります');
      ids.add(t.id);
    }
  }
  let rows=[],raw;
  try{
    const text=localStorage.getItem(key);
    const data=text===null?{version:1,trades:[]}:JSON.parse(text);
    if(data.version!==1)throw Error();
    validate(data.trades);
    raw=text;rows=data.trades;
  }catch{alert('株日記を読み込めないため、上書きを停止しました。');}
  function requireCurrent(){
    if(raw===undefined||localStorage.getItem(key)!==raw)throw Error('株日記に別画面の変更か読み込みエラーがあります。再読み込みしてください。');
  }
  function replace(list){
    validate(list);
    requireCurrent();
    const text=JSON.stringify({version:1,trades:list});
    localStorage.setItem(key,text);
    if(localStorage.getItem(key)!==text)throw Error('株日記の保存を確認できません');
    raw=text;rows=list;
    queueMicrotask(()=>window.dispatchEvent(new Event('calendar-personal-saved')));
  }
  const node=(tag,cls,text)=>{
    const n=document.createElement(tag);n.className=cls;n.textContent=text;return n;
  };
  let symbols=null,loading=null,manual=false,previousCode='';
  function loadNames(){
    if(symbols||loading)return;
    loading=fetch('./data/symbols.json').then(r=>{
      if(!r.ok)throw Error();
      return r.json();
    }).then(data=>{
      if(!data.names||!data.names['7203']||typeof data.asOf!=='string')throw Error();
      symbols=data;
    }).catch(()=>{}).finally(()=>{
      loading=null;
      if(dialog.open)lookup();
    });
  }
  function lookup(){
    const c=normalize(code.value);
    if(c!==previousCode){
      previousCode=c;manual=false;name.value='';
    }
    const info=el('tradeLookup');
    const matched=validCode(c)&&symbols?.names[c];
    const saved=validCode(c)&&!matched&&rows.filter(t=>t.code===c).sort(byDate)[0]?.name;
    if(!manual)name.value=matched||saved||'';
    info.textContent=matched?'東証上場銘柄一覧（'+symbols.asOf.replaceAll('-','/')+'）':
      saved?'過去の記録から入力しました':!c?'全角・英字に対応。銘柄名は修正できます。':
      !validCode(c)?'日本株の銘柄コードを入力してください。':
      loading?'銘柄を確認中…':'銘柄名を手入力してください。';
  }
  code.addEventListener('input',e=>{if(!e.isComposing)lookup();});
  code.addEventListener('compositionend',lookup);
  code.addEventListener('blur',()=>{code.value=normalize(code.value);lookup();});
  name.addEventListener('input',()=>{manual=true;});
  let current=null,dirty=false;
  const error=el('tradeError');
  function message(text){
    error.textContent=text;error.classList.toggle('hidden',!text);
  }
  const centerable='input:not([type="hidden"]),select';
  let centeredField=null,centerFrame=0,blurTimer=0,settleTimer=0,pointerTimer=0;
  let pointerActive=false;
  function centerField(){
    if(centerFrame)return;
    centerFrame=requestAnimationFrame(()=>{
      centerFrame=0;
      if(!dialog.open||!centeredField||pointerActive||dialog.classList.contains('reason-open'))return;
      const target=centeredField.type==='radio'?centeredField.closest('.trade-side'):centeredField;
      if(!target||!target.getClientRects().length||form.clientHeight<1)return;
      form.classList.add('field-centering');
      form.style.setProperty('--trade-center-space',Math.ceil(form.clientHeight/2)+'px');
      const box=form.getBoundingClientRect(),field=target.getBoundingClientRect();
      form.scrollTop+=field.top+field.height/2-box.top-box.height/2;
      form.scrollLeft=0;
    });
  }
  function clearCenter(){
    clearTimeout(blurTimer);clearTimeout(settleTimer);clearTimeout(pointerTimer);pointerActive=false;
    // Remove the extra scroll space without jumping to another field.
    const before=form.querySelector('#tradeDate').getBoundingClientRect().top;
    centeredField=null;
    form.classList.remove('field-centering');
    form.style.removeProperty('--trade-center-space');
    if(dialog.open&&!dialog.classList.contains('reason-open')){
      const after=form.querySelector('#tradeDate').getBoundingClientRect().top;
      form.scrollTop+=after-before;
    }
  }
  // During a tap, wait until activation completes. Moving a radio or select
  // between pointerdown and click can prevent its native action in WebKit.
  dialog.addEventListener('pointerdown',()=>{
    pointerActive=true;clearTimeout(pointerTimer);clearTimeout(settleTimer);
  },true);
  const finishPointer=()=>{
    clearTimeout(pointerTimer);
    pointerTimer=setTimeout(()=>{pointerActive=false;centerField();},120);
  };
  dialog.addEventListener('pointerup',finishPointer,true);
  dialog.addEventListener('pointercancel',()=>{
    pointerActive=false;clearTimeout(pointerTimer);clearTimeout(settleTimer);
  },true);
  dialog.addEventListener('click',()=>{
    pointerActive=false;clearTimeout(pointerTimer);
  },true);
  function selectCenter(field){
    if(!dialog.open||!field.matches(centerable)||dialog.classList.contains('reason-open'))return;
    clearTimeout(blurTimer);
    centeredField=field;
    centerField();
    // Safari can finish its automatic focus scroll after the first frame.
    clearTimeout(settleTimer);
    settleTimer=setTimeout(centerField,180);
  }
  form.addEventListener('focusin',e=>selectCenter(e.target));
  form.addEventListener('click',e=>selectCenter(e.target));
  form.addEventListener('focusout',e=>{
    if(e.target!==centeredField)return;
    clearTimeout(blurTimer);
    blurTimer=setTimeout(()=>{
      if(!pointerActive&&(!form.contains(document.activeElement)||!document.activeElement.matches(centerable)))clearCenter();
    },180);
  });
  // Once the user scrolls or starts typing, avoid a pending focus adjustment.
  form.addEventListener('touchmove',()=>clearTimeout(settleTimer),{passive:true});
  form.addEventListener('input',()=>clearTimeout(settleTimer));
  dialog.addEventListener('close',clearCenter);
  function resize(){
    if(!dialog.open)return;
    const v=window.visualViewport;
    dialog.style.height=Math.round(v?.height||innerHeight)+'px';
    dialog.style.top=Math.round(v?.offsetTop||0)+'px';
    centerField();
  }
  window.visualViewport?.addEventListener('resize',resize);
  window.visualViewport?.addEventListener('scroll',resize);
  window.addEventListener('resize',resize);
  const reason=el('tradeReason'),heading=el('tradeHeading');
  let scrollBeforeReason=0;
  function expandReason(){
    if(!dialog.open||dialog.classList.contains('reason-open'))return;
    clearCenter();
    scrollBeforeReason=form.scrollTop;
    dialog.classList.add('reason-open');
    heading.textContent='売買理由';
    message('');
    form.scrollTop=0;
    resize();
  }
  function collapseReason(){
    if(!dialog.classList.contains('reason-open'))return false;
    reason.blur();
    dialog.classList.remove('reason-open');
    heading.textContent=current?'売買を編集':'売買を記録';
    form.scrollTop=scrollBeforeReason;
    return true;
  }
  reason.addEventListener('focus',expandReason);
  // 必須項目に不備があるときはブラウザがフォーカスする前にフォームを戻す。
  form.addEventListener('invalid',collapseReason,true);
  form.addEventListener('scroll',()=>{
    if(form.scrollLeft!==0)form.scrollLeft=0;
  },{passive:true});
  const mayDiscard=()=>!dirty||confirm('入力した変更を破棄しますか？');
  function open(date,t=null){
    if(dialog.open&&!mayDiscard())return;
    clearCenter();
    current=t;form.reset();message('');dirty=false;
    el('tradeHeading').textContent=t?'売買を編集':'売買を記録';
    el('tradeDate').value=date;
    code.value=previousCode=t?.code||'';
    name.value=t?.name||'';manual=!!t;
    form.elements.side.value=t?.side||'';
    el('tradePrice').value=t?.price??'';
    el('tradeShares').value=t?.shares??'';
    updateTotal();
    el('tradeSign').value=t?.profit<0?'-1':'1';
    el('tradeProfit').value=t?.profit==null?'':Math.abs(t.profit);
    category.value=t?.category||'';
    el('tradeReason').value=t?.reason||'';
    el('tradeDelete').classList.toggle('hidden',!t);
    const day=el('tradeDayList'),same=rows.filter(x=>x.date===date).sort(byDate);
    day.replaceChildren();day.classList.toggle('hidden',!same.length);
    if(same.length){
      for(const item of [null,...same]){
        const b=node('button','ghost-btn',item?side(item)+' '+item.code+' '+yen(item.amount):'＋ 新規');
        b.type='button';b.setAttribute('aria-pressed',String(item===t));
        b.onclick=()=>{if(item!==current)open(date,item);};
        day.append(b);
      }
    }
    if(!dialog.open)dialog.showModal();
    resize();form.scrollTop=0;form.scrollLeft=0;loadNames();lookup();
  }
  el('tradeDate').addEventListener('change',()=>el('tradeDayList').classList.add('hidden'));
  form.addEventListener('input',()=>{dirty=true;message('');});
  dialog.addEventListener('cancel',e=>{if(collapseReason()||!mayDiscard())e.preventDefault();});
  el('tradeCancel').onclick=()=>{if(!collapseReason()&&mayDiscard())dialog.close();};
  function save(next,text){
    try{replace(next);}catch(e){message('保存できません。'+(e.name==='QuotaExceededError'?'端末の空き容量を確認してください。':e.message));return;}
    dialog.close();dirty=false;refresh();notify(text);
  }
  function profitNumber(){
    const s=normalize(el('tradeProfit').value).replace(/−/g,'-');
    if(!s)return null;
    const digits=s.replace(/^[+-]/,'');
    const value=Number(digits.replaceAll(',',''));
    if(!/^(?:[0-9]+|[0-9]{1,3}(?:,[0-9]{3})+)$/.test(digits)||!money(value))
      throw Error('収支は0〜99,999,999,999円の整数で入力してください。');
    return value*(s.startsWith('-')?-1:s.startsWith('+')?1:Number(el('tradeSign').value));
  }
  el('tradeProfit').addEventListener('input',e=>{
    const s=normalize(e.target.value);
    if(/^[−-]/.test(s))el('tradeSign').value='-1';
    if(s.startsWith('+'))el('tradeSign').value='1';
  });
  el('tradeSign').addEventListener('change',()=>{
    const field=el('tradeProfit');field.value=normalize(field.value).replace(/^[+−-]/,'');
  });
  form.onsubmit=e=>{
    e.preventDefault();
    collapseReason();
    const c=normalize(code.value),now=new Date().toISOString();
    if(!validCode(c)){message('銘柄コードを確認してください。');code.focus();return;}
    if(!name.value.trim()){message('銘柄名を入力してください。');name.focus();return;}
    try{
      const t={id:current?.id||makeId(),date:el('tradeDate').value,code:c,name:name.value.trim(),
        side:form.elements.side.value,...pricing(),profit:profitNumber(),
        category:category.value,reason:el('tradeReason').value,createdAt:current?.createdAt||now,updatedAt:now};
      save(current?rows.map(r=>r===current?t:r):[...rows,t],current?'売買を更新しました':'売買を保存しました');
    }catch(err){message(err.message);}
  };
  el('tradeDelete').onclick=()=>{
    if(current&&confirm(current.date+' '+current.name+' の'+side(current)+'を削除しますか？'))
      save(rows.filter(t=>t!==current),'売買を削除しました');
  };
  let filtered=[],shown=0;
  function render(){
    loadNames();
    const selected=period.value;
    period.replaceChildren(new Option('全期間',''));
    const months=[...new Set(rows.map(t=>t.date.slice(0,7)))].sort().reverse();
    let year='';
    for(const m of months){
      if(m.slice(0,4)!==year){
        year=m.slice(0,4);period.add(new Option(year+'年',year));
      }
      period.add(new Option(year+'年'+Number(m.slice(5))+'月',m));
    }
    period.value=selected;
    if(period.selectedIndex<0)period.selectedIndex=0;
    analyze();
  }
  function sumAmounts(list){
    const units=list.reduce((sum,t)=>sum+BigInt(Math.round(t.amount*100)),0n);
    const fraction=String(units%100n).padStart(2,'0').replace(/0+$/,'');
    return (units/100n).toLocaleString('ja-JP')+(fraction?'.'+fraction:'')+'円';
  }
  const rate=(w,l)=>w+l?(100*w/(w+l)).toFixed(1)+'%':'—';
  const selections=new Map();
  function groupTrades(list,keyFor){
    const groups=new Map();
    for(const t of list){
      const key=keyFor(t);
      if(!groups.has(key))groups.set(key,{key,name:t.name,total:0,w:0,l:0,n:0,pending:0});
      const g=groups.get(key);
      if(t.profit===null){g.pending++;continue;}
      g.n++;g.total+=t.profit;
      if(t.profit>0)g.w++;else if(t.profit<0)g.l++;
    }
    return [...groups.values()];
  }
  function breakdown(box,label,modes,getRows,chart=false,rank=false){
    const section=node('details','trade-groups','');
    section.append(node('summary','',label));
    const state=selections.get(label)||{mode:0,open:false};
    selections.set(label,state);
    section.open=state.open;
    section.ontoggle=()=>{if(section.isConnected)state.open=section.open;};
    const tabs=node('div','analysis-tabs',''),body=node('div','analysis-body','');
    function paint(){
      for(const [i,btn] of [...tabs.children].entries())btn.setAttribute('aria-pressed',String(i===state.mode));
      const data=getRows(state.mode);
      body.replaceChildren();
      if(!data.length)body.append(node('p','',chart?'確定収支がありません。':'該当する銘柄がありません。'));
      const peak=data.reduce((m,g)=>Math.max(m,Math.abs(g.total)),1);
      for(const [i,g] of data.entries()){
        const row=node('div','analysis-row','');
        const title=rank?(i+1)+'位　'+g.key+' '+g.name:g.key;
        row.append(node('span','',title),node('b',g.total<0?'trade-negative':g.total>0?'trade-positive':'',g.n?signed(g.total):'未確定'));
        if(chart){
          const track=node('div','analysis-track',''),bar=node('div','','');
          bar.style.width=Math.abs(g.total)/peak*50+'%';
          bar.className=g.total<0?'down':'up';
          track.append(bar);row.append(track);
        }else row.append(node('small','',g.w+'勝 '+g.l+'敗 '+(g.n-g.w-g.l)+'分　勝率 '+rate(g.w,g.l)+(g.pending?'　未確定 '+g.pending+'件':'')));
        body.append(row);
      }
    }
    modes.forEach((mode,i)=>{
      const btn=node('button','',mode);btn.type='button';
      btn.onclick=()=>{state.mode=i;paint();};tabs.append(btn);
    });
    if(modes.length)section.append(tabs);
    section.append(body);box.append(section);paint();
  }
  function analyze(){
    const q=normalize(query.value);
    filtered=rows.filter(t=>t.date.startsWith(period.value)&&(!filter.value||filter.value===t.side)&&
      (validCode(q)?t.code===q:!q||[t.code,t.name,t.reason,t.category||'未分類'].some(s=>normalize(s).includes(q)))).sort(byDate);
    const closed=filtered.filter(t=>t.profit!==null);
    const sum=closed.reduce((s,t)=>s+t.profit,0);
    const win=closed.filter(t=>t.profit>0).length,loss=closed.filter(t=>t.profit<0).length;
    const box=el('tradeSummary');
    box.replaceChildren(node('span','','確定収支'),node('strong',sum<0?'trade-negative':sum>0?'trade-positive':'',closed.length?signed(sum):'—'),
      node('span','trade-count',filtered.length+'件中 '+closed.length+'件が確定'));
    const stats=node('div','trade-stats','');
    for(const s of ['buy','sell']){
      const list=filtered.filter(t=>t.side===s);
      const cell=node('div','',s==='buy'?'買い':'売り');
      cell.append(node('b','',sumAmounts(list)));
      stats.append(cell);
    }
    stats.append(node('div','trade-breakdown',win+'勝 '+loss+'敗　引分 '+(closed.length-win-loss)+'件　未確定 '+(filtered.length-closed.length)+'件'));
    box.append(stats);
    const avg=positive=>{
      const list=closed.filter(t=>positive?t.profit>0:t.profit<0);
      return list.length?signed((positive?1:-1)*Math.round(list.reduce((v,t)=>v+Math.abs(t.profit),0)/list.length)): '—';
    };
    for(const [label,value] of [['勝率',rate(win,loss)],['平均利益',avg(true)],['平均損失',avg(false)]]){
      const cell=node('div',label==='勝率'?'trade-breakdown':'',label);
      cell.append(node('b',value.startsWith('＋')?'trade-positive':value.startsWith('-')?'trade-negative':'',value));stats.append(cell);
    }
    stats.append(node('small','trade-breakdown','勝率は勝ち数 ÷ 勝敗がついた件数。平均は利益・損失ごとに円単位で四捨五入。'));
    if(filtered.length){
      breakdown(box,'収支グラフ',['月別','年別'],mode=>groupTrades(closed,t=>t.date.slice(0,mode?4:7)).sort((a,b)=>b.key.localeCompare(a.key)),true);
      breakdown(box,'売買理由別の成績',[],()=>groupTrades(filtered,t=>t.category||'未分類').sort((a,b)=>b.total-a.total));
      breakdown(box,'銘柄別ランキング',['利益','損失','全銘柄'],mode=>groupTrades(filtered,t=>t.code).filter(g=>mode===2||(mode===0?g.total>0:g.total<0)).sort((a,b)=>mode===1?a.total-b.total:b.total-a.total),false,true);
    }
    el('tradeCSV').disabled=!filtered.length;
    const container=el('tradeRows');container.replaceChildren();shown=0;
    if(!filtered.length)container.append(node('p','trade-empty',rows.length?'条件に合う売買はありません。':'「＋ 売買を記録」から最初の取引を入力できます。'));
    more();
  }
  function more(){
    const container=el('tradeRows');
    for(const t of filtered.slice(shown,shown+40)){
      const b=node('button','trade-row','');b.type='button';
      const top=node('span','trade-row-top','');
      top.append(node('span','trade-'+t.side,side(t)),node('span','',t.date.replaceAll('-','/')),
        node('span','',t.code),node('b',t.profit<0?'trade-negative':t.profit>0?'trade-positive':'',signed(t.profit)));
      const mid=node('span','trade-row-mid','');
      mid.append(node('strong','',t.name),node('span','',yen(t.amount)));
      b.append(top,mid);
      if(t.price!==undefined)b.append(node('span','trade-unit',yen(t.price)+' × '+t.shares.toLocaleString('ja-JP')+'株'));
      if(t.category)b.append(node('span','trade-unit',t.category));
      if(t.reason)b.append(node('span','trade-preview',t.reason));
      b.onclick=e=>{
        open(t.date,t);
        if(e.target.closest('.trade-preview'))reason.focus({preventScroll:true});
      };
      container.append(b);shown++;
    }
    el('tradeMore').classList.toggle('hidden',shown>=filtered.length);
  }
  el('tradeMore').onclick=more;
  period.onchange=filter.onchange=query.oninput=analyze;
  el('tradeCSV').onclick=()=>{
    try{requireCurrent();}catch(e){notify(e.message);return;}
    const quote=v=>{
      if(v===null)return '';
      if(typeof v==='number')return String(v);
      const s=/^[\s\u0000-\u001f]*[=+@-]/.test(v)?"'"+v:v;
      return '"'+s.replaceAll('"','""')+'"';
    };
    const csv=['売買日,銘柄コード,銘柄名,売買区分,単価（円）,株数（株）,売買金額（円）,確定収支（円）,売買理由,分類',
      ...filtered.map(t=>[t.date,t.code,t.name,side(t),t.price??null,t.shares??null,t.amount,t.profit,t.reason,t.category||'未分類'].map(quote).join(','))].join('\r\n');
    const url=URL.createObjectURL(new Blob(['\uFEFF',csv],{type:'text/csv;charset=utf-8'}));
    const a=document.createElement('a');a.href=url;a.download='株日記-'+dateKey(new Date())+'.csv';
    document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),60000);
  };
  dialog.addEventListener('close',()=>window.dispatchEvent(new Event('calendar-editor-closed')));
  return {render,open,validate,replace,requireCurrent,all:()=>rows,
    month:mk=>rows.filter(t=>t.date.startsWith(mk+'-')).map(t=>({...t,title:side(t)[0]+t.code,color:t.side==='buy'?'blue':'orange'}))};
};

