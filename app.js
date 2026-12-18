(()=>{
'use strict';
const $=id=>document.getElementById(id), DB='jp-stock-intel-local-v2', VERSION=4;
let db, allRows=[], stocks=[], rankings=[], deferredInstall=null;
const num=v=>{if(v===undefined||v===null||v==='')return null;let s=String(v).trim().replace(/[￥円,％%倍\s株]/g,'');if(!s||/^[—―－-]+$/.test(s))return null;const paren=/^\(.*\)$/.test(s);if(paren)s='-'+s.slice(1,-1);const n=Number(s);return Number.isFinite(n)?n:null};
const fmt=(v,d=1)=>v==null?'—':Number(v).toLocaleString('ja-JP',{maximumFractionDigits:d});
const yen=v=>v==null?'—':fmt(v,2)+'円';
function openDB(){return new Promise((resolve,reject)=>{const req=indexedDB.open(DB,VERSION);req.onupgradeneeded=()=>{const d=req.result;if(!d.objectStoreNames.contains('stocks'))d.createObjectStore('stocks',{keyPath:'code'});if(!d.objectStoreNames.contains('supplements'))d.createObjectStore('supplements',{keyPath:'id'});if(!d.objectStoreNames.contains('settings'))d.createObjectStore('settings',{keyPath:'id'});if(!d.objectStoreNames.contains('syncMeta'))d.createObjectStore('syncMeta',{keyPath:'id'});if(!d.objectStoreNames.contains('importLog'))d.createObjectStore('importLog',{keyPath:'id'});if(!d.objectStoreNames.contains('prices')){const s=d.createObjectStore('prices',{keyPath:'id'});s.createIndex('code','code',{unique:false});s.createIndex('date','date',{unique:false})}};req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error)})}
function tx(store,mode='readonly'){return db.transaction(store,mode).objectStore(store)}
function reqP(r){return new Promise((res,rej)=>{r.onsuccess=()=>res(r.result);r.onerror=()=>rej(r.error)})}
async function getAll(store){return reqP(tx(store).getAll())}
async function getOne(store,id){return reqP(tx(store).get(id))}
async function putOne(store,item){return new Promise((resolve,reject)=>{const t=db.transaction(store,'readwrite');t.objectStore(store).put(item);t.oncomplete=resolve;t.onerror=()=>reject(t.error)})}
async function putMany(store,items){if(!items.length)return;return new Promise((resolve,reject)=>{const t=db.transaction(store,'readwrite'),s=t.objectStore(store);items.forEach(x=>s.put(x));t.oncomplete=resolve;t.onerror=()=>reject(t.error)})}
async function parseCSV(file){let text=await file.text();if(text.includes('\uFFFD')){try{text=await file.arrayBuffer().then(b=>new TextDecoder('shift_jis').decode(b))}catch{}}text=text.replace(/^\uFEFF/,'');const first=text.split(/\r?\n/,1)[0]||'';const delim=(first.match(/\t/g)||[]).length>(first.match(/,/g)||[]).length?'\t':',';const rows=[];let row=[],field='',quoted=false;for(let i=0;i<text.length;i++){const c=text[i];if(quoted){if(c==='"'&&text[i+1]==='"'){field+='"';i++}else if(c==='"')quoted=false;else field+=c}else if(c==='"')quoted=true;else if(c===delim){row.push(field);field=''}else if(c==='\n'){row.push(field);if(row.some(x=>x.trim()!==''))rows.push(row);row=[];field=''}else if(c!=='\r')field+=c}row.push(field);if(row.some(x=>x.trim()!==''))rows.push(row);if(rows.length<2)throw Error('CSVにデータ行がありません');const headers=rows.shift().map(h=>h.trim().toLowerCase().replace(/[\s　]/g,''));return rows.map(r=>Object.fromEntries(headers.map((h,i)=>[h,(r[i]??'').trim()]))) }
function headerKey(v){return String(v??'').replace(/^\uFEFF/,'').toLowerCase().normalize('NFKC').replace(/[\s　_%％()（）_\-・.]/g,'')}
function pick(o,names){for(const n of names){const k=headerKey(n);for(const [key,value] of Object.entries(o)){if(headerKey(key)===k&&value!=='')return value}}return ''}
function normalizeCode(v){let s=String(v||'').trim().replace(/\.0$/,'').replace(/[\s　]/g,'');if(/^\d{1,4}$/.test(s))s=s.padStart(4,'0');return s}
function normalizeDate(v){let s=String(v||'').trim().replace(/\.0$/,'');if(/^\d{8}$/.test(s))return `${s.slice(0,4)}-${s.slice(4,6)}-${s.slice(6,8)}`;if(/^\d{5}$/.test(s)){const d=new Date(Date.UTC(1899,11,30)+Number(s)*86400000);return d.toISOString().slice(0,10)}s=s.replace(/[年月]/g,'-').replace(/[日]/g,'').replace(/[/.]/g,'-');const m=s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);return m?`${m[1]}-${m[2].padStart(2,'0')}-${m[3].padStart(2,'0')}`:s}
async function importMaster(file,withMeta=false){const raw=await parseCSV(file),items=raw.map(o=>({code:normalizeCode(pick(o,['code','銘柄コード','コード','local_code','issuecode','証券コード'])),name:pick(o,['name','銘柄名','会社名','company_name','銘柄名称','issue_name']),market:pick(o,['market','市場・商品区分','市場','市場区分','市場名','marketsegment']),sector:pick(o,['sector','33業種区分','業種','業種名','33業種','業種分類','17業種区分']),sector33:pick(o,['33業種区分','33業種']),sector17:pick(o,['17業種区分','17業種']),scale:pick(o,['規模区分','規模コード']),listingDate:normalizeDate(pick(o,['上場日','上場年月日','listingdate'])),asOfDate:normalizeDate(pick(o,['日付','基準日','asofdate']))})).filter(x=>x.code);if(!items.length)throw Error('銘柄コード列を認識できません。CSVの見出しを確認してください。');await putMany('stocks',items);const latestDate=items.reduce((m,x)=>[x.asOfDate,x.listingDate].filter(Boolean).reduce((a,b)=>a>b?a:b,m),'');return withMeta?{count:items.length,latestDate}:items.length}
async function importPrices(file,withMeta=false){const raw=await parseCSV(file),items=[];for(const o of raw){const date=normalizeDate(pick(o,['date','日付','年月日','取引日','tradingdate'])),code=normalizeCode(pick(o,['code','銘柄コード','コード','local_code','issuecode','証券コード'])),close=num(pick(o,['close','終値','調整後終値','終値(円)','closeprice']));if(!date||!code||close==null||close<=0)continue;const open=num(pick(o,['open','始値'])),high=num(pick(o,['high','高値'])),low=num(pick(o,['low','安値']));items.push({id:code+'_'+date,code,date,open,high,low,close,volume:num(pick(o,['volume','出来高','売買高','tradingvolume'])),value:num(pick(o,['value','売買代金','売買代金(千円)','turnovervalue']))})}if(!items.length)throw Error('有効な株価行がありません。日付・銘柄コード・終値の列を確認してください。');for(let i=0;i<items.length;i+=2500)await putMany('prices',items.slice(i,i+2500));const latestDate=items.reduce((m,x)=>x.date>m?x.date:m,'');return withMeta?{count:items.length,latestDate}:items.length}
function cleanHeader(s){return String(s||'').toLowerCase().replace(/[\s　_\-]/g,'')}
function importSupplementKind(head){
 const normalized=cleanHeader(head);const has=(...a)=>a.some(x=>normalized.includes(cleanHeader(x)));
 if(has('title','開示タイトル','開示内容','documenttitle','disclosuretitle','ニュースタイトル'))return 'disclosure';
 if(has('信用買残','信用買残高','信用売残','信用売残高','信用倍率','creditbuy','creditbalance','marginbuy','marginratio','creditratio','空売り比率','short_ratio','shortsellingratio','foreignnetbuy','海外投資家買越','net_buy','foreign_net_buy','margin_change'))return 'flow';
 if(has('売上高','営業利益','eps','roe','per','pbr','配当利回り','revenue','operatingprofit','dividendyield'))return 'fundamental';
 return null;
}
async function importSupplement(file,forcedKind=null){
 const raw=await parseCSV(file); if(!raw.length)throw Error('補助データに行がありません');
 const head=Object.keys(raw[0]).join(' '),kind=forcedKind||importSupplementKind(head);if(!kind)throw Error('財務・需給・開示データの列名を判別できません');
 const items=[];
 for(const o of raw){
  const code=normalizeCode(pick(o,['code','銘柄コード','証券コード','コード','local_code']));
  const date=normalizeDate(pick(o,['date','日付','基準日','開示日','年月日','申込日','申込年月日','公表日','期間末日','期末日']))||new Date().toISOString().slice(0,10);
  if(kind==='disclosure'){
   const title=pick(o,['title','開示タイトル','開示内容','documenttitle','disclosuretitle','ニュースタイトル','件名']);
   if(!title)continue;items.push({id:`disclosure_${code||'market'}_${date}_${items.length}`,type:kind,code,date,title,url:pick(o,['url','リンク','開示URL','documenturl']),category:pick(o,['category','区分','開示分類'])});continue;
  }
  if(!code)continue;
  const aliases={revenue:['revenue','売上高','売上収益','売上高（百万円）'],revenue_growth:['revenue_growth','売上高成長率','売上高前年比','売上高増減率'],operating_profit:['operating_profit','営業利益','営業利益（百万円）'],operating_profit_growth:['operating_profit_growth','営業利益成長率','営業利益前年比'],eps:['eps','1株利益','一株利益','1株当たり利益','1株当たり当期純利益'],eps_growth:['eps_growth','eps成長率','eps前年比'],roe:['roe','自己資本利益率'],operating_margin:['operating_margin','営業利益率'],per:['per','株価収益率'],pbr:['pbr','株価純資産倍率'],dividend_yield:['dividend_yield','配当利回り','予想配当利回り'],credit_buy:['credit_buy','信用買残','信用買残高','信用買い残','信用買い残高','買残高'],credit_sell:['credit_sell','信用売残','信用売残高','信用売り残','信用売り残高','売残高'],credit_ratio:['credit_ratio','信用倍率'],short_ratio:['short_ratio','空売り比率','空売り残高比率'],net_buy:['net_buy','差引売買','ネット買越','純買越'],foreign_net_buy:['foreign_net_buy','海外投資家買越','外国人買越'],margin_change:['margin_change','信用買残増減','信用残増減率']};
  const periodType=pick(o,['period_type','期間区分','会計期間区分','通期・四半期','四半期区分'])||'';
  const fiscalPeriod=pick(o,['fiscal_period','決算期','会計期間','対象期間','決算年月','期末日'])||'';
  const unit=pick(o,['unit','単位','金額単位'])||'';
  const rec={id:`${kind}_${code}_${date}_${periodType}_${fiscalPeriod}`.replace(/\s/g,''),type:kind,code,date,period_type:periodType,fiscal_period:fiscalPeriod,unit};let found=0;
  for(const [key,names] of Object.entries(aliases)){const v=num(pick(o,names));if(v!=null){rec[key]=v;found++}}
  if(found)items.push(rec);
 }
 if(!items.length)throw Error('有効な補助データ行がありません。銘柄コード・対応列名を確認してください');
 for(let i=0;i<items.length;i+=2000)await putMany('supplements',items.slice(i,i+2000));const latestDate=items.reduce((m,x)=>x.date>m?x.date:m,'');return {kind,count:items.length,latestDate};
}
function latestByCode(items){const m=new Map();for(const x of items){const old=m.get(x.code);const richness=o=>Object.values(o||{}).filter(v=>v!==null&&v!==undefined&&v!=='').length;if(!old||x.date>old.date||(x.date===old.date&&richness(x)>=richness(old)))m.set(x.code,x)}return m}
function calcFundamental(x){let pts=0,avail=0,why=[];const add=(v,w,fn,label)=>{if(v==null)return;pts+=fn(v)*w;avail+=w;why.push(`${label} ${fmt(v)}${label.includes('利回り')||label.includes('成長')||label==='ROE'||label==='営業利益率'?'%':''}`)};
 add(x.roe,4,v=>clamp(v/20,0,1),'ROE');add(x.revenue_growth,2,v=>clamp((v+10)/30,0,1),'売上成長');add(x.operating_profit_growth,3,v=>clamp((v+20)/50,0,1),'営業利益成長');add(x.eps_growth,2,v=>clamp((v+20)/50,0,1),'EPS成長');add(x.operating_margin,2,v=>clamp(v/20,0,1),'営業利益率');add(x.dividend_yield,1,v=>clamp(v/4,0,1),'配当利回り');add(x.per,0.5,v=>v>0?clamp((40-v)/30,0,1):0,'PER');add(x.pbr,0.5,v=>v>0?clamp((3-v)/2.5,0,1):0,'PBR');return avail?{score:pts,available:avail,reason:why,date:x.date}:null}
function calcFlow(x){let pts=0,avail=0,why=[];const add=(v,w,fn,label)=>{if(v==null)return;pts+=fn(v)*w;avail+=w;why.push(`${label} ${fmt(v)}`)};add(x.net_buy,3.5,v=>v>0?1:v<0?0.2:0.5,'ネット買越');add(x.foreign_net_buy,2.5,v=>v>0?1:v<0?0.2:0.5,'海外投資家買越');add(x.short_ratio,2,v=>clamp(1-v/20,0,1),'空売り比率');add(x.margin_change,1,v=>clamp(0.5-v/20,0,1),'信用残増減');if(x.credit_ratio!=null){const r=x.credit_ratio;add(r,1,v=>v<1?0.9:v<3?0.7:v<5?0.4:0.15,'信用倍率')}return avail?{score:pts,available:avail,reason:why,date:x.date}:null}
function avg(a){return a.length?a.reduce((s,x)=>s+x,0)/a.length:null}
function clamp(x,a,b){return Math.max(a,Math.min(b,x))}
function scoreStock(stock,rows,fund=null,flow=null,disclosures=[]){
 const p=rows;if(!p.length)return null;
 const c=p.map(x=>x.close),last=p[p.length-1],prev=p.length>1?p[p.length-2]:null;
 const sma=n=>c.length>=n?avg(c.slice(-n)):null,s5=sma(5),s20=sma(20),s50=sma(50),s200=sma(200);
 const roc=n=>c.length>n?(last.close/c[c.length-1-n]-1)*100:null,r1=prev?(last.close/prev.close-1)*100:null,r20=roc(20),r60=roc(60);
 const v=p.slice(-21,-1).map(x=>x.volume).filter(x=>x!=null),vavg=avg(v),vr=p.length>=21&&v.length>=15&&last.volume!=null&&vavg?last.volume/vavg:null;
 const valueAvg=avg(p.slice(-20).map(x=>x.value).filter(x=>x!=null));
 let trend=0,trendAvailable=0;
 if(s20!=null){trendAvailable+=9;if(last.close>s20)trend+=9}
 if(s50!=null){trendAvailable+=8;if(s20!=null&&s20>s50)trend+=8}
 if(s200!=null){trendAvailable+=8;if(s50!=null&&s50>s200)trend+=8}
 let momentum=0;if(r20!=null)momentum=clamp(7.5+r20*.45+(r60==null?0:r60*.12),0,15);
 let volumeScore=0;if(vr!=null){volumeScore=clamp(10+(vr-1)*7,0,20);if(valueAvg!=null&&valueAvg<10000000)volumeScore=Math.min(volumeScore,12)}
 let returns=0;if(r20!=null)returns=clamp(7.5+(r1==null?0:r1*.55)+r20*.18,0,15);
 const tail=p.slice(-21),daily=tail.slice(1).map((x,i)=>tail[i].close>0?x.close/tail[i].close-1:0),vol=daily.length>=20?Math.sqrt(avg(daily.map(x=>x*x)))*Math.sqrt(250)*100:null;
 let risk=0;if(vol!=null)risk=clamp(10-vol*.12,0,10);
 const technicalRaw=trend+momentum+volumeScore+returns+risk,technicalAvailable=trendAvailable+(r20!=null?15:0)+(vr!=null?20:0)+(r20!=null?15:0)+(vol!=null?10:0);
 const fundamental=fund?calcFundamental(fund):null,supply=flow?calcFlow(flow):null;
 const earned=technicalRaw+(fundamental?.score||0)+(supply?.score||0),available=technicalAvailable+(fundamental?.available||0)+(supply?.available||0);
 if(available<=0)return null;
 const rawScore=Math.round(earned/available*100),historyDays=p.length,historyFactor=clamp(historyDays/200,0,1);
 const score=Math.round(rawScore*(0.55+0.45*historyFactor)),coverage=Math.round(available/110*100);
 const confidence=Math.round((historyFactor*0.6+coverage/100*0.4)*100),confidenceLabel=confidence>=80?'高':confidence>=55?'中':'低';
 const reasons=[];if(s20!=null)reasons.push(last.close>s20?'株価が20日線より上':'株価が20日線より下');if(s50!=null&&s20!=null)reasons.push(s20>s50?'20日線が50日線より上':'短期線が50日線より下');if(vr!=null)reasons.push(`出来高 ${vr.toFixed(2)}倍`);if(r20!=null)reasons.push(`20日リターン ${r20.toFixed(1)}%`);
 const quality=historyDays>=200?'高（200日以上）':historyDays>=60?'中（60〜199日）':historyDays>=20?'限定（20〜59日）':'低（20日未満）';
 return {...stock,...calcSignals(p,c,vavg,vr),score,rawScore,confidence,confidenceLabel,technicalScore:technicalAvailable?Math.round(technicalRaw/technicalAvailable*100):null,coverage,fundamental,supply,disclosures:disclosures.slice(0,3),raw:Math.round(earned*10)/10,historyDays,quality,close:last.close,date:last.date,change_pct:r1==null?null:Math.round(r1*100)/100,rsi:calcRSI(c),volume_ratio:vr==null?null:Math.round(vr*100)/100,sma5:s5,sma20:s20,sma50:s50,sma200:s200,roc20:r20,roc60:r60,volatility:vol==null?null:Math.round(vol*10)/10,trend:Math.round(trend*10)/10,momentum:Math.round(momentum*10)/10,volume_score:Math.round(volumeScore*10)/10,returns_score:Math.round(returns*10)/10,risk_score:Math.round(risk*10)/10,reasons,history:p.slice(-90)}
}
function calcSignals(p,c,vavg,vr){
 // v7.1: 「状態」ではなく「イベント」を検出する売買シグナル（stockcheck_all.pyと同じ考え方）
 const n=c.length,signals=[],warnings=[],r2=x=>x==null||!isFinite(x)?null:Math.round(x*100)/100;
 const smaAt=(k,end)=>end-k+1>=0?avg(c.slice(end-k+1,end+1)):null;
 const ma25=n>=25?smaAt(25,n-1):null;
 for(let k=0;k<3&&n-1-k>=25;k++){const e=n-1-k,m1=smaAt(25,e),m0=smaAt(25,e-1);if(c[e]>m1&&c[e-1]<=m0){signals.push(k===0?'25日線上抜け':`25日線上抜け(${k}日前)`);break}}
 let nearHigh=null;
 if(n>=120){const prior=p.slice(-251,-1),high=Math.max(...prior.map(x=>x.high!=null?x.high:x.close));if(high>0){nearHigh=(c[n-1]/high-1)*100;if(c[n-1]>high)signals.push(prior.length>=240?'52週高値更新':`${prior.length}日高値更新`)}}
 if(vr!=null&&vr>=2)signals.push('出来高急増');
 const thin=vavg!=null?vavg<50000:null;
 let splitSuspect=false;for(let i=Math.max(1,n-60);i<n;i++){if(c[i-1]>0&&Math.abs(c[i]/c[i-1]-1)>=0.4){splitSuspect=true;break}}
 if(splitSuspect)warnings.push('分割等の疑い');
 if(thin)warnings.push('薄商い');
 return {signals,signalCount:signals.length,warnings,thin,splitSuspect,ma25dev:ma25?r2((c[n-1]/ma25-1)*100):null,nearHigh:r2(nearHigh)};
}
function calcRSI(c){if(c.length<15)return null;let gain=0,loss=0;for(let i=c.length-14;i<c.length;i++){const d=c[i]-c[i-1];if(d>0)gain+=d;else loss-=d}if(loss===0)return 100;return Math.round(100-100/(1+gain/14/(loss/14)))}

function daysOld(date){
 if(!date||!/^\d{4}-\d{2}-\d{2}$/.test(date))return null;
 const d=new Date(date+'T00:00:00'),today=new Date();today.setHours(0,0,0,0);
 return Math.max(0,Math.floor((today-d)/86400000));
}
function renderDataHealth(rows,supplements){
 const priceDate=rows.reduce((m,x)=>x.date>m?x.date:m,'');
 const getDate=type=>supplements.filter(x=>x.type===type).reduce((m,x)=>x.date>m?x.date:m,'');
 const fundDate=getDate('fundamental'),flowDate=getDate('flow'),disclosureDate=getDate('disclosure');
 const specs=[
  {name:'株価（日足）',date:priceDate,limit:5,detail:rows.length.toLocaleString()+'行'},
  {name:'財務データ',date:fundDate,limit:120,detail:supplements.filter(x=>x.type==='fundamental').length.toLocaleString()+'件'},
  {name:'需給データ',date:flowDate,limit:14,detail:supplements.filter(x=>x.type==='flow').length.toLocaleString()+'件'},
  {name:'適時開示',date:disclosureDate,limit:14,detail:supplements.filter(x=>x.type==='disclosure').length.toLocaleString()+'件'}
 ];
 $('dataHealth').innerHTML=specs.map(x=>{
  const age=daysOld(x.date),cls=!x.date?'health-bad':age<=x.limit?'health-good':'health-warn';
  const status=!x.date?'未取得':age===0?'本日付':age<=x.limit?`${age}日前・目安内`:`${age}日前・更新確認`;
  return `<div class="health-item"><b>${esc(x.name)} <span class="${cls}">${status}</span></b><div>最新日：${esc(x.date||'—')} · ${x.detail}</div></div>`;
 }).join('');
}

function longGrowth(rows){
 const valid=(rows||[]).filter(r=>r.period_type&&r.unit&&r.fiscal_period&&(/通期|年次|annual/i.test(r.period_type)||/年度|年\d{1,2}月期|\d{4}年\d{1,2}月期/.test(r.fiscal_period)));
 const groups=new Map();for(const r of valid){const k=r.period_type+'|'+r.unit;if(!groups.has(k))groups.set(k,[]);groups.get(k).push(r)}let best=null;
 for(const arr of groups.values()){arr.sort((x,y)=>x.date.localeCompare(y.date));const d=[];for(const r of arr){if(d.at(-1)?.fiscal_period===r.fiscal_period)d[d.length-1]=r;else d.push(r)}if(d.length<3)continue;const q=d.slice(-5),f=q[0],l=q.at(-1),fy=v=>{const m=String(v.fiscal_period||'').match(/(19|20)\d{2}/);return m?Number(m[0]):null},n=fy(l)-fy(f);if(!Number.isFinite(n)||n<=0)continue;
 const cagr=k=>f[k]>0&&l[k]>0?((l[k]/f[k])**(1/n)-1)*100:null;const rev=cagr('revenue'),op=cagr('operating_profit'),eps=cagr('eps'),vals=[rev,op,eps].filter(v=>v!=null);if(!vals.length)continue;
 const candidate={score:Math.round(avg(vals.map(v=>clamp((v+10)/30,0,1)*100))),period:f.period_type,unit:f.unit,count:q.length,from:f.fiscal_period,to:l.fiscal_period,revenueCagr:rev,operatingProfitCagr:op,epsCagr:eps,revenueUp:q.slice(1).filter((r,i)=>r.revenue!=null&&q[i].revenue!=null&&r.revenue>q[i].revenue).length,operatingProfitUp:q.slice(1).filter((r,i)=>r.operating_profit!=null&&q[i].operating_profit!=null&&r.operating_profit>q[i].operating_profit).length};if(!best||candidate.count>best.count)best=candidate;
 }return best;
}
function earningsReaction(events,prices){const out=[];for(const e of (events||[]).filter(d=>/決算|業績|修正|予想|earnings|financial/i.test((d.title||'')+' '+(d.category||''))).slice(0,10)){const i=prices.findIndex(p=>p.date>=e.date);if(i<0)continue;const base=i>0?prices[i-1]:prices[i],at=n=>i+n<prices.length?prices[i+n]:null,pct=b=>base&&b&&base.close>0?Math.round((b.close/base.close-1)*10000)/100:null;out.push({date:e.date,title:e.title,day:pct(at(0)),d5:pct(at(5)),d20:pct(at(20)),url:e.url})}return out}
function growthPanel(x){const g=x.longGrowth;if(!g)return '<h3>長期成長性評価（v3.5）</h3><p class="note">同じ期間区分・単位の業績が3期以上ないため未評価です。</p>';const rows=[['成長性スコア',g.score+' / 100'],['対象期間',g.from+' → '+g.to],['売上CAGR',g.revenueCagr==null?'未評価':fmt(g.revenueCagr,1)+'%'],['営業利益CAGR',g.operatingProfitCagr==null?'未評価':fmt(g.operatingProfitCagr,1)+'%'],['EPS CAGR',g.epsCagr==null?'未評価':fmt(g.epsCagr,1)+'%'],['増収期数',g.revenueUp+' / '+(g.count-1)],['営業増益期数',g.operatingProfitUp+' / '+(g.count-1)]];return '<h3>長期成長性評価（v3.5）</h3><div class="detail-grid">'+rows.map(m=>'<div class="metric"><small>'+m[0]+'</small><b>'+esc(m[1])+'</b></div>').join('')+'</div><p class="note">同じ期間区分・単位の3期以上を対象にした参考評価。比較できない値は除外しています。</p>'}
function earningsPanel(x){const a=x.earningsReaction||[];if(!a.length)return '';return '<h3>決算発表前後の株価反応（v3.4）</h3><div class="table-wrap"><table class="financial-table"><thead><tr><th>発表日</th><th>開示</th><th>初日</th><th>5営業日</th><th>20営業日</th></tr></thead><tbody>'+a.map(e=>'<tr><td>'+esc(e.date)+'</td><td>'+esc(e.title)+'</td><td>'+(e.day==null?'—':fmt(e.day,2)+'%')+'</td><td>'+(e.d5==null?'—':fmt(e.d5,2)+'%')+'</td><td>'+(e.d20==null?'—':fmt(e.d20,2)+'%')+'</td></tr>').join('')+'</tbody></table></div><p class="note">開示日と取引日を照合したイベント集計です。市場全体の値動きを調整しておらず、決算の因果効果を示しません。</p>'}
function renderSectorAnalysis(){const m=new Map();for(const x of rankings){const k=x.sector33||x.sector||'業種未分類';if(!m.has(k))m.set(k,{name:k,n:0,score:0,changes:[],up:0,vol:[]});const a=m.get(k);a.n++;a.score+=x.score;if(x.change_pct!=null){a.changes.push(x.change_pct);if(x.change_pct>0)a.up++}if(x.volume_ratio!=null)a.vol.push(x.volume_ratio)}const rows=[...m.values()].map(a=>({...a,avgScore:a.score/a.n,avgChange:avg(a.changes),breadth:a.changes.length?100*a.up/a.changes.length:null,avgVol:avg(a.vol)})).sort((a,b)=>(b.avgChange??-999)-(a.avgChange??-999));const el=$('sectorAnalysis');if(!el)return;el.innerHTML=rows.length?'<p class="note">取込済み株価のある銘柄のみ。資金流入の直接測定ではなく、騰落・出来高比による代理指標です。</p><div class="table-wrap"><table class="financial-table"><thead><tr><th>業種</th><th>銘柄数</th><th>平均前日比</th><th>上昇率</th><th>平均スコア</th><th>出来高比</th></tr></thead><tbody>'+rows.map(a=>'<tr><td>'+esc(a.name)+'</td><td>'+a.n+'</td><td>'+(a.avgChange==null?'—':fmt(a.avgChange,2)+'%')+'</td><td>'+(a.breadth==null?'—':fmt(a.breadth,1)+'%')+'</td><td>'+fmt(a.avgScore,1)+'</td><td>'+(a.avgVol==null?'—':fmt(a.avgVol,2)+'倍')+'</td></tr>').join('')+'</tbody></table></div>':'<p class="note">業種データがありません。銘柄一覧に33業種区分を含めてください。</p>'}
function detectMarketAnomalies(){
 const hits=[];
 const histories=new Map();for(const p of allRows){let a=histories.get(p.code);if(!a){a=[];histories.set(p.code,a)}a.push(p)}
 for(const x of rankings){
  if(x.splitSuspect){hits.push({x,tags:['株式分割・権利落ち等の疑い（価格が未調整の可能性があるため他の検出は除外）'],severity:0});continue}const tags=[],a=histories.get(x.code)||[];const recent=a.slice(-22);let z=null,baseline=null;
  if(recent.length>=12){const rs=[];for(let i=1;i<recent.length;i++){const p=recent[i-1],q=recent[i];if(p.close>0)rs.push((q.close/p.close-1)*100)}if(rs.length>=10){const m=avg(rs),sd=Math.sqrt(avg(rs.map(v=>(v-m)**2))||0);baseline=sd;if(sd>0&&x.change_pct!=null)z=(x.change_pct-m)/sd}}
  if(x.change_pct!=null&&Math.abs(x.change_pct)>=5)tags.push(`日次変動 ${x.change_pct>0?'+':''}${fmt(x.change_pct,2)}%`);
  if(z!=null&&Math.abs(z)>=2.5)tags.push(`個別通常変動比 ${fmt(z,1)}σ`);
  if(x.volume_ratio!=null&&x.volume_ratio>=2)tags.push(`出来高 ${fmt(x.volume_ratio,2)}倍`);
  if(x.rsi!=null&&x.rsi>=80)tags.push(`RSI ${x.rsi}（過熱目安）`);else if(x.rsi!=null&&x.rsi<=20)tags.push(`RSI ${x.rsi}（売られ過ぎ目安）`);
  if(x.roc20!=null&&Math.abs(x.roc20)>=20)tags.push(`20日変化 ${x.roc20>0?'+':''}${fmt(x.roc20,1)}%`);
  if(tags.length)hits.push({x,tags,severity:(Math.abs(z||0)>=3?3:0)+(x.volume_ratio>=3?2:0)+(Math.abs(x.change_pct||0)>=8?1:0)});
 }
 hits.sort((a,b)=>b.severity-a.severity||Math.abs(b.x.change_pct||0)-Math.abs(a.x.change_pct||0));const el=$('anomalyPanel');if(!el)return;
 el.innerHTML=hits.length?'<p class="note">個別銘柄の直近最大21日リターン分布も比較します。σは正規分布を仮定した確率ではなく、過去データ内の相対的な乖離目安です。</p><div class="table-wrap"><table class="financial-table"><thead><tr><th>銘柄</th><th>日次</th><th>出来高比</th><th>検出内容</th></tr></thead><tbody>'+hits.slice(0,50).map(h=>`<tr><td>${esc(h.x.name||h.x.code)} (${esc(h.x.code)})</td><td>${h.x.change_pct==null?'—':fmt(h.x.change_pct,2)+'%'}</td><td>${h.x.volume_ratio==null?'—':fmt(h.x.volume_ratio,2)+'倍'}</td><td>${h.tags.map(esc).join(' / ')}</td></tr>`).join('')+'</tbody></table></div><p class="note">検出 ${hits.length.toLocaleString()}銘柄。履歴が少ない銘柄は個別通常変動比を未評価にします。</p>':'<p class="note">現在のデータでは設定した検出条件に該当する銘柄はありません。</p>';
}
function benchmarkPanel(){const el=$('benchmarkPanel');if(!el)return;const code=normalizeCode($('benchmarkCode')?.value||'1306');const map=new Map();for(const p of allRows.filter(x=>x.code===code).sort((a,b)=>a.date.localeCompare(b.date)))map.set(p.date,p.close);if(map.size<21){el.innerHTML=`<p class="note">ベンチマーク ${esc(code)} の株価履歴が不足しています。TOPIX連動ETF等のコードを指定して、比較用株価CSVを取り込んでください。</p>`;return}
 const out=[];for(const x of rankings){const h=x.history||[];if(h.length<21)continue;const first=h[h.length-21],last=h[h.length-1],b0=map.get(first.date),b1=map.get(last.date);if(!(b0>0&&b1>0&&first.close>0))continue;const stock=(last.close/first.close-1)*100,bench=(b1/b0-1)*100;out.push({x,stock,bench,relative:stock-bench})}out.sort((a,b)=>b.relative-a.relative);el.innerHTML=out.length?`<p class="note">比較対象：${esc(code)}。両方の株価日付が一致する銘柄だけを集計。配当・分配金・指数とのトラッキング差は未調整です。</p><div class="detail-grid"><div class="metric"><small>比較可能銘柄</small><b>${out.length.toLocaleString()}</b></div><div class="metric"><small>平均相対リターン</small><b>${fmt(avg(out.map(x=>x.relative)),2)}%</b></div><div class="metric"><small>ベンチマーク20日リターン</small><b>${fmt((map.get([...map.keys()].at(-1))/map.get([...map.keys()].at(-21))-1)*100,2)}%</b></div></div><div class="table-wrap"><table class="financial-table"><thead><tr><th>銘柄</th><th>銘柄20日</th><th>比較対象</th><th>超過リターン</th></tr></thead><tbody>${out.slice(0,30).map(a=>`<tr><td>${esc(a.x.name||a.x.code)} (${esc(a.x.code)})</td><td>${fmt(a.stock,2)}%</td><td>${fmt(a.bench,2)}%</td><td>${fmt(a.relative,2)}pt</td></tr>`).join('')}</tbody></table></div>`:'<p class="note">同じ日付の比較データがありません。</p>';
}
function getWatchlist(){try{return new Set(JSON.parse(localStorage.getItem('jpsi-watchlist-v45')||'[]').map(String))}catch{return new Set()}}
function renderWatchlist(){const el=$('watchlistPanel');if(!el)return;const set=getWatchlist(),items=[...set].map(c=>rankings.find(x=>x.code===c)).filter(Boolean);el.innerHTML=items.length?'<div class="table-wrap"><table class="financial-table"><thead><tr><th>銘柄</th><th>スコア</th><th>前日比</th><th>操作</th></tr></thead><tbody>'+items.map(x=>`<tr><td>${esc(x.name||x.code)} (${esc(x.code)})</td><td>${x.score}</td><td>${x.change_pct==null?'—':fmt(x.change_pct,2)+'%'}</td><td><button class="secondary watch-open" data-code="${esc(x.code)}">詳細</button> <button class="secondary watch-remove" data-code="${esc(x.code)}">解除</button></td></tr>`).join('')+'</tbody></table></div>':'<p class="note">銘柄詳細の「監視リストに追加」から登録できます。</p>';el.querySelectorAll('.watch-open').forEach(b=>b.onclick=()=>detail(b.dataset.code));el.querySelectorAll('.watch-remove').forEach(b=>b.onclick=()=>{const s=getWatchlist();s.delete(b.dataset.code);localStorage.setItem('jpsi-watchlist-v45',JSON.stringify([...s]));renderWatchlist()})}
function addWatch(code){const s=getWatchlist();s.add(code);localStorage.setItem('jpsi-watchlist-v45',JSON.stringify([...s]));renderWatchlist();}
const PORTFOLIO_KEY='jpsi-portfolio-v50';
function getPortfolio(){try{const a=JSON.parse(localStorage.getItem(PORTFOLIO_KEY)||'[]');return Array.isArray(a)?a:[]}catch{return []}}
function savePortfolio(items){localStorage.setItem(PORTFOLIO_KEY,JSON.stringify(items));renderPortfolio()}
function addPortfolioHolding(){
 const code=normalizeCode($('portfolioCode').value),shares=num($('portfolioShares').value),avgCost=num($('portfolioCost').value);
 if(!code||!Number.isFinite(shares)||shares<=0||!Number.isFinite(avgCost)||avgCost<=0){setStatus('銘柄コード・保有株数・平均取得単価を正しく入力してください。');return}
 const items=getPortfolio(),old=items.findIndex(x=>x.code===code),item={code,shares,avgCost,updatedAt:new Date().toISOString()};
 if(old>=0)items[old]=item;else items.push(item);
 savePortfolio(items);$('portfolioCode').value='';$('portfolioShares').value='';$('portfolioCost').value='';setStatus(`${code} の保有情報を保存しました。既存銘柄の場合は数量・平均取得単価を更新しました。`)
}
function renderPortfolio(){
 const el=$('portfolioPanel');if(!el)return;const holdings=getPortfolio();
 const rows=holdings.map(h=>{const x=rankings.find(r=>r.code===h.code),price=x?.close??null,cost=h.shares*h.avgCost,value=price==null?null:h.shares*price,pnl=value==null?null:value-cost,ret=pnl==null||cost<=0?null:pnl/cost*100;return {...h,x,price,cost,value,pnl,ret}});
 const known=rows.filter(x=>x.value!=null),totalCost=rows.reduce((a,x)=>a+x.cost,0),totalValue=known.reduce((a,x)=>a+x.value,0),totalPnl=known.reduce((a,x)=>a+x.pnl,0),top=totalValue?Math.max(...known.map(x=>x.value))/totalValue*100:null;
 const sectorMap=new Map();for(const r of known){const k=r.x?.sector||'業種未分類';sectorMap.set(k,(sectorMap.get(k)||0)+r.value)}
 const sectors=[...sectorMap.entries()].sort((a,b)=>b[1]-a[1]).slice(0,6);
 const summary=`<div class="detail-grid"><div class="metric"><small>評価額（株価取得済み）</small><b>${yen(totalValue)}</b></div><div class="metric"><small>取得総額</small><b>${yen(totalCost)}</b></div><div class="metric"><small>含み損益（概算）</small><b class="${totalPnl>=0?'green':'red'}">${totalPnl>=0?'+':''}${yen(totalPnl)}</b></div><div class="metric"><small>含み損益率（評価済み分）</small><b class="${totalPnl>=0?'green':'red'}">${totalCost?fmt(totalPnl/Math.max(totalCost,1)*100,2)+'%':'—'}</b></div><div class="metric"><small>最大銘柄集中度</small><b>${top==null?'—':fmt(top,1)+'%'}</b></div><div class="metric"><small>株価未取得</small><b>${rows.length-known.length}銘柄</b></div></div>`;
 const table=rows.length?`<div class="table-wrap"><table class="financial-table"><thead><tr><th>銘柄</th><th>株数</th><th>取得単価</th><th>現在値</th><th>評価額</th><th>損益</th><th>操作</th></tr></thead><tbody>${rows.map(r=>`<tr><td>${esc(r.x?.name||r.code)} (${esc(r.code)})</td><td>${fmt(r.shares,0)}</td><td>${yen(r.avgCost)}</td><td>${yen(r.price)}</td><td>${yen(r.value)}</td><td>${r.pnl==null?'未評価':`<span class="${r.pnl>=0?'green':'red'}">${r.pnl>=0?'+':''}${yen(r.pnl)} (${fmt(r.ret,2)}%)</span>`}</td><td><button class="secondary portfolio-edit" data-code="${esc(r.code)}">編集</button> <button class="secondary portfolio-remove" data-code="${esc(r.code)}">削除</button></td></tr>`).join('')}</tbody></table></div>`:'<p class="note">保有銘柄はまだ登録されていません。銘柄コード・株数・平均取得単価を入力してください。</p>';
 const sectorHtml=sectors.length?`<h3>業種別構成（評価額ベース）</h3>${sectors.map(([name,val])=>`<div class="portfolio-sector"><span>${esc(name)}</span><b>${fmt(val/totalValue*100,1)}%</b><i><em style="width:${val/totalValue*100}%"></em></i></div>`).join('')}`:'';
 const caution='<p class="note">評価額は最新取込終値×保有株数の概算です。手数料・税金・配当・為替・信用取引・取得日の違いは反映しません。株価未取得銘柄は合計評価額・損益から除外します。これは口座残高や証券会社データとの同期ではありません。</p>';
 el.innerHTML=(rows.length?summary:'')+table+sectorHtml+caution;
 el.querySelectorAll('.portfolio-remove').forEach(b=>b.onclick=()=>{savePortfolio(getPortfolio().filter(x=>x.code!==b.dataset.code));setStatus(`${b.dataset.code} を保有リストから削除しました。`)});
 el.querySelectorAll('.portfolio-edit').forEach(b=>b.onclick=()=>{const h=getPortfolio().find(x=>x.code===b.dataset.code);if(!h)return;$('portfolioCode').value=h.code;$('portfolioShares').value=h.shares;$('portfolioCost').value=h.avgCost;$('portfolioCode').focus()});
}
function exportPortfolio(){const holdings=getPortfolio();if(!holdings.length){setStatus('出力する保有銘柄がありません。');return}const lines=['code,name,shares,average_cost,latest_close,market_value,unrealized_pnl,return_pct,sector',...holdings.map(h=>{const x=rankings.find(r=>r.code===h.code),v=x?.close==null?null:h.shares*x.close,p=v==null?null:v-h.shares*h.avgCost;return [h.code,x?.name||'',h.shares,h.avgCost,x?.close??'',v??'',p??'',p==null?'':p/(h.shares*h.avgCost)*100,x?.sector||''].map(v=>`"${String(v??'').replace(/"/g,'""')}"`).join(',')})];download('jp-stock-intel-portfolio.csv','\uFEFF'+lines.join('\r\n'),'text/csv;charset=utf-8');setStatus(`保有銘柄 ${holdings.length}件をCSV出力しました。`)}


const SIGNAL_LEDGER_KEY='jpsi-signal-ledger-v60';
function getSignalLedger(){try{const v=JSON.parse(localStorage.getItem(SIGNAL_LEDGER_KEY)||'[]');return Array.isArray(v)?v:[]}catch{return []}}
function saveSignalLedger(v){localStorage.setItem(SIGNAL_LEDGER_KEY,JSON.stringify(v))}
function updateSignalLedger(byCode){
 const ledger=getSignalLedger();
 // Resolve only prices dated AFTER the signal. The signal-day close is the reference price.
 for(const s of ledger){const bars=(byCode.get(s.code)||[]).filter(p=>p.date>s.date);if(bars.length>=5&&s.return5==null)s.return5=(bars[4].close/s.baseClose-1)*100;if(bars.length>=20&&s.return20==null)s.return20=(bars[19].close/s.baseClose-1)*100;}
 const seen=new Set(ledger.map(s=>s.code+'_'+s.date));
 const candidates=rankings.filter(x=>x.score>=75&&x.confidence>=40&&x.coverage>=35&&x.close>0&&x.date).slice(0,30);
 for(const x of candidates){const key=x.code+'_'+x.date;if(seen.has(key))continue;ledger.push({id:key,code:x.code,name:x.name||x.code,sector:x.sector||'',date:x.date,baseClose:x.close,score:x.score,confidence:x.confidence,coverage:x.coverage,return5:null,return20:null,createdAt:new Date().toISOString()});seen.add(key)}
 ledger.sort((a,b)=>a.date.localeCompare(b.date)||a.code.localeCompare(b.code));
 // Keep recent history while retaining all records still awaiting the 20-session result.
 let trimmed=ledger;if(ledger.length>3000){const pending=ledger.filter(x=>x.return20==null),done=ledger.filter(x=>x.return20!=null).slice(-Math.max(0,3000-pending.length));trimmed=[...done,...pending].sort((a,b)=>a.date.localeCompare(b.date))}
 saveSignalLedger(trimmed);return trimmed;
}
function renderSignalTracker(){
 const el=$('signalTrackerPanel');if(!el)return;const rows=getSignalLedger().slice().sort((a,b)=>b.date.localeCompare(a.date));
 const done5=rows.filter(x=>x.return5!=null),done20=rows.filter(x=>x.return20!=null),mean=a=>a.length?avg(a.map(x=>x)):null,win=a=>a.length?a.filter(x=>x>0).length/a.length*100:null;
 const summary=`<div class="detail-grid"><div class="metric"><small>記録シグナル</small><b>${rows.length.toLocaleString()}</b></div><div class="metric"><small>5営業日後・検証済み</small><b>${done5.length.toLocaleString()}</b></div><div class="metric"><small>5営業日後 平均リターン</small><b>${mean(done5.map(x=>x.return5))==null?'—':fmt(mean(done5.map(x=>x.return5)),2)+'%'}</b></div><div class="metric"><small>5営業日後 プラス率</small><b>${win(done5.map(x=>x.return5))==null?'—':fmt(win(done5.map(x=>x.return5)),1)+'%'}</b></div><div class="metric"><small>20営業日後・検証済み</small><b>${done20.length.toLocaleString()}</b></div><div class="metric"><small>20営業日後 平均 / プラス率</small><b>${mean(done20.map(x=>x.return20))==null?'—':fmt(mean(done20.map(x=>x.return20)),2)+'% / '+fmt(win(done20.map(x=>x.return20)),1)+'%'}</b></div></div>`;
 const table=rows.length?`<div class="table-wrap"><table class="financial-table"><thead><tr><th>記録日</th><th>銘柄</th><th>スコア</th><th>基準終値</th><th>5営業日後</th><th>20営業日後</th></tr></thead><tbody>${rows.slice(0,40).map(x=>`<tr><td>${esc(x.date)}</td><td>${esc(x.name)} (${esc(x.code)})</td><td>${x.score}</td><td>${yen(x.baseClose)}</td><td>${x.return5==null?'未到達':`${fmt(x.return5,2)}%`}</td><td>${x.return20==null?'未到達':`${fmt(x.return20,2)}%`}</td></tr>`).join('')}</tbody></table></div>`:'<p class="note">まだ追跡記録がありません。スコア75点以上・信頼度40%以上・カバー率35%以上の銘柄を、分析更新時に最大30銘柄ずつ記録します。</p>';
 el.innerHTML=summary+table+`<p class="note">これはv6.0導入後に記録したシグナルの前向き追跡です。過去のスコアを再現したバックテストではありません。5/20営業日後はシグナル日の次の取引日から数え、後日CSV株価を取り込むと結果を更新します。配当・手数料・税金・市場比較・売買可能性は未調整です。サンプル数が少ない間は成績を一般化できません。</p>`;
}
function exportSignalTracker(){const rows=getSignalLedger();if(!rows.length){setStatus('出力できるシグナル追跡記録がありません。');return}const cols=['date','code','name','sector','score','confidence','coverage','baseClose','return5','return20'];const csv='\uFEFF'+[cols.join(','),...rows.map(r=>cols.map(k=>`"${String(r[k]??'').replace(/"/g,'""')}"`).join(','))].join('\r\n');download('jp-stock-intel-signal-tracker.csv',csv,'text/csv;charset=utf-8');setStatus(`シグナル追跡 ${rows.length}件をCSV出力しました。`)}

const MODEL_LEDGER_KEY='jpsi-model-lab-v70';
function getModelLedger(){try{const a=JSON.parse(localStorage.getItem(MODEL_LEDGER_KEY)||'[]');return Array.isArray(a)?a:[]}catch{return []}}
function saveModelLedger(a){localStorage.setItem(MODEL_LEDGER_KEY,JSON.stringify(a))}
function modelScores(x){
 const out=[],historyFactor=0.55+0.45*Math.min(1,(x.historyDays||0)/200),adjust=v=>Math.round(v*historyFactor);
 if(Number.isFinite(x.score))out.push({id:'composite',name:'総合スコア',score:x.score});
 const trendMax=(x.sma20!=null?9:0)+(x.sma50!=null&&x.sma20!=null?8:0)+(x.sma200!=null&&x.sma50!=null?8:0);
 if(trendMax>0)out.push({id:'trend',name:'トレンド重視',score:adjust((x.trend||0)/trendMax*100)});
 let mNum=0,mDen=0;if(x.roc20!=null){mNum+=(x.momentum||0)+(x.returns_score||0);mDen+=30}if(x.volume_ratio!=null){mNum+=(x.volume_score||0);mDen+=20}if(mDen>=20)out.push({id:'momentum',name:'モメンタム重視',score:adjust(mNum/mDen*100)});
 let qNum=0,qDen=0;if(trendMax){qNum+=(x.trend||0);qDen+=trendMax}if(x.volatility!=null){qNum+=(x.risk_score||0);qDen+=10}if(x.fundamental?.available>0){qNum+=x.fundamental.score;qDen+=x.fundamental.available}if(qDen>=20)out.push({id:'quality',name:'財務・安定性重視',score:adjust(qNum/qDen*100)});
 const valid=out.filter(v=>Number.isFinite(v.score)).map(v=>v.score).sort((a,b)=>a-b);if(valid.length>=2){const mid=valid.length%2?valid[(valid.length-1)/2]:(valid[valid.length/2-1]+valid[valid.length/2])/2;out.push({id:'consensus',name:'合意モデル（中央値）',score:adjust(mid)})}
 return out;
}
function updateModelLab(byCode){
 const ledger=getModelLedger();
 for(const r of ledger){const bars=(byCode.get(r.code)||[]).filter(p=>p.date>r.date);if(bars.length>=5&&r.return5==null)r.return5=(bars[4].close/r.baseClose-1)*100;if(bars.length>=20&&r.return20==null)r.return20=(bars[19].close/r.baseClose-1)*100}
 const seen=new Set(ledger.map(r=>r.model+'_'+r.code+'_'+r.date));
 const eligible=rankings.filter(x=>x.close>0&&x.date&&x.confidence>=35&&x.coverage>=25);
 const ids=['composite','trend','momentum','quality','consensus'];
 for(const id of ids){const candidates=eligible.map(x=>({x,m:modelScores(x).find(z=>z.id===id)})).filter(z=>z.m&&z.m.score>=65).sort((a,b)=>b.m.score-a.m.score).slice(0,20);
  for(const {x,m} of candidates){const key=id+'_'+x.code+'_'+x.date;if(seen.has(key))continue;ledger.push({id:key,model:id,modelName:m.name,code:x.code,name:x.name||x.code,sector:x.sector||'',date:x.date,baseClose:x.close,modelScore:m.score,confidence:x.confidence,coverage:x.coverage,return5:null,return20:null});seen.add(key)}
 }
 ledger.sort((a,b)=>a.date.localeCompare(b.date)||a.model.localeCompare(b.model)||a.code.localeCompare(b.code));
 if(ledger.length>10000){const pending=ledger.filter(x=>x.return20==null),done=ledger.filter(x=>x.return20!=null).slice(-Math.max(0,10000-pending.length));saveModelLedger([...done,...pending].sort((a,b)=>a.date.localeCompare(b.date)))}else saveModelLedger(ledger);
 return ledger;
}
function renderModelLab(){
 const el=$('modelLabPanel');if(!el)return;const rows=getModelLedger(),ids=['composite','trend','momentum','quality','consensus'];
 const groups=ids.map(id=>{const a=rows.filter(x=>x.model===id),d5=a.filter(x=>x.return5!=null),d20=a.filter(x=>x.return20!=null),mean=k=>{const v=k.map(x=>x);return v.length?avg(v):null},win=k=>k.length?k.filter(x=>x>0).length/k.length*100:null;return {id,name:a[0]?.modelName||({composite:'総合スコア',trend:'トレンド重視',momentum:'モメンタム重視',quality:'財務・安定性重視',consensus:'合意モデル（中央値）'}[id]),n:a.length,n5:d5.length,n20:d20.length,m5:mean(d5.map(x=>x.return5)),w5:win(d5.map(x=>x.return5)),m20:mean(d20.map(x=>x.return20)),w20:win(d20.map(x=>x.return20))}});
 const fmtPct=v=>v==null?'—':fmt(v,2)+'%';
 const table=groups.map(g=>`<tr><td>${esc(g.name)}</td><td>${g.n}</td><td>${g.n5}</td><td>${fmtPct(g.m5)}</td><td>${fmtPct(g.w5)}</td><td>${g.n20}</td><td>${fmtPct(g.m20)}</td><td>${fmtPct(g.w20)}</td></tr>`).join('');
 el.innerHTML=`<div class="table-wrap"><table class="financial-table"><thead><tr><th>モデル</th><th>記録数</th><th>5日完了</th><th>5日平均</th><th>5日プラス率</th><th>20日完了</th><th>20日平均</th><th>20日プラス率</th></tr></thead><tbody>${table}</tbody></table></div><p class="note">各モデルはルールベースの比較実験です。条件はスコア65以上・信頼度35%以上・カバー率25%以上、各モデル上位20銘柄／分析日。中央値モデルは利用可能なモデルスコアの中央値です。将来の株価CSVを取り込むと5・20営業日後の成績を更新します。モデル間で記録数や対象銘柄が異なるため、単純な勝率だけで優劣を断定しないでください。</p><p class="note">現在の記録：${rows.length.toLocaleString()}件。データ不足のモデルは未評価です。成績は手数料・配当・市場比較・売買可能性を調整していません。</p>`;
}
function exportModelLab(){const rows=getModelLedger();if(!rows.length){setStatus('モデル比較の記録がありません。');return}const cols=['model','modelName','date','code','name','sector','modelScore','confidence','coverage','baseClose','return5','return20'];const csv='\uFEFF'+[cols.join(','),...rows.map(r=>cols.map(k=>`"${String(r[k]??'').replace(/"/g,'""')}"`).join(','))].join('\r\n');download('jp-stock-intel-model-lab.csv',csv,'text/csv;charset=utf-8');setStatus(`モデル比較 ${rows.length.toLocaleString()}件をCSV出力しました。`)}

function renderPortfolioRisk(){
 const el=$('portfolioRiskPanel');if(!el)return;const holdings=getPortfolio();if(!holdings.length){el.innerHTML='<p class="note">保有銘柄を登録すると、リスク目安を表示します。</p>';return}
 const rows=holdings.map(h=>{const x=rankings.find(r=>r.code===h.code),value=x?.close!=null?h.shares*x.close:null;return {...h,x,value}}),known=rows.filter(x=>x.value!=null&&x.value>0),total=known.reduce((a,x)=>a+x.value,0);
 if(!total){el.innerHTML='<p class="note">評価可能な株価がありません。株価CSVを取り込んでください。</p>';return}
 const weightedVol=known.filter(x=>x.x?.volatility!=null).reduce((a,x)=>a+x.value*x.x.volatility,0),volWeight=known.filter(x=>x.x?.volatility!=null).reduce((a,x)=>a+x.value,0),sector=new Map();for(const r of known){const k=r.x?.sector||'業種未分類';sector.set(k,(sector.get(k)||0)+r.value)}
 const sectorShares=[...sector.values()].map(v=>v/total),hhi=sectorShares.reduce((a,v)=>a+v*v,0),largestSector=Math.max(...sector.values())/total*100,largestHolding=Math.max(...known.map(x=>x.value))/total*100;
 const metric=(label,value)=>`<div class="metric"><small>${label}</small><b>${value}</b></div>`;
 el.innerHTML=`<div class="detail-grid">${metric('評価可能な保有銘柄',known.length+' / '+rows.length)}${metric('加重平均・年率変動率の目安',volWeight?fmt(weightedVol/volWeight,1)+'%':'未評価')}${metric('最大銘柄比率',fmt(largestHolding,1)+'%')}${metric('最大業種比率',fmt(largestSector,1)+'%')}${metric('業種集中度（HHI）',fmt(hhi,3))}${metric('株価データ未取得',String(rows.length-known.length)+'銘柄')}</div><p class="note">変動率は個別銘柄の過去データから算出した年率換算値を評価額比で単純加重した参考値です。銘柄間の相関・共分散を計算していないため、ポートフォリオ全体の標準偏差や最大損失ではありません。HHIは業種構成比の二乗和で、業種集中の目安です。</p>`;
}

function exportReport(){const rows=rankings.map(x=>({code:x.code,name:x.name,market:x.market,sector:x.sector,date:x.date,score:x.score,confidence:x.confidence,coverage:x.coverage,close:x.close,change_pct:x.change_pct,roc20:x.roc20,volatility:x.volatility,signals:(x.signals||[]).join(' / '),signal_count:x.signalCount??0,ma25_dev_pct:x.ma25dev??'',near_high_pct:x.nearHigh??'',thin_volume:x.thin??'',split_suspect:x.splitSuspect??'',long_growth_score:x.longGrowth?.score??'',revenue_cagr:x.longGrowth?.revenueCagr??'',operating_profit_cagr:x.longGrowth?.operatingProfitCagr??'',eps_cagr:x.longGrowth?.epsCagr??'',watchlist:getWatchlist().has(x.code)}));if(!rows.length){setStatus('出力できる分析データがありません。');return}const cols=Object.keys(rows[0]),csv='\uFEFF'+[cols.join(','),...rows.map(r=>cols.map(k=>`"${String(r[k]??'').replace(/"/g,'""')}"`).join(','))].join('\r\n');download('jp-stock-intel-analysis-report.csv',csv,'text/csv;charset=utf-8');setStatus(`分析レポートをCSV出力しました（${rows.length.toLocaleString()}銘柄）。`)}

function runHistoricalTest(){
 const fee=Math.max(0,Number($('tradeCost')?.value||0.15)),stop=Math.max(0,Number($('stopLoss')?.value||5)),take=Math.max(0,Number($('takeProfit')?.value||10));let trades=0,wins=0,sum=0,grossWin=0,grossLoss=0,daysHeld=0,stopCount=0,takeCount=0;const histories=new Map();for(const p of allRows){let a=histories.get(p.code);if(!a){a=[];histories.set(p.code,a)}a.push(p)}
 for(const a of histories.values()){a.sort((x,y)=>x.date.localeCompare(y.date));let next=20;for(let i=20;i<a.length-1;i++){if(i<next)continue;const close=a[i].close,prev=a[i-20].close;if(!(close>0&&prev>0))continue;const avg20=avg(a.slice(i-19,i+1).map(z=>z.close)),momentum=(close/prev-1)*100;if(close<=avg20||momentum<5)continue;let exit=a[Math.min(i+20,a.length-1)],reason='期間終了';for(let j=i+1;j<=Math.min(i+20,a.length-1);j++){const r=(a[j].close/close-1)*100;if(stop>0&&r<=-stop){exit=a[j];reason='損切り';stopCount++;break}if(take>0&&r>=take){exit=a[j];reason='利確';takeCount++;break}}const gross=(exit.close/close-1)*100,net=gross-fee;trades++;sum+=net;daysHeld+=a.indexOf(exit)-i;if(net>0){wins++;grossWin+=net}else grossLoss+=Math.abs(net);next=a.indexOf(exit)+1}}
 const el=$('backtestPanel');if(!el)return;if(!trades){el.innerHTML='<p class="note">検証に必要な履歴が不足しています。各銘柄で少なくとも41営業日程度の株価データを取り込んでください。</p>';return}const avgNet=sum/trades,profitFactor=grossLoss?grossWin/grossLoss:null;el.innerHTML=`<div class="detail-grid"><div class="metric"><small>完了トレード</small><b>${trades.toLocaleString()}</b></div><div class="metric"><small>平均損益（概算コスト控除後）</small><b>${fmt(avgNet,2)}%</b></div><div class="metric"><small>勝率</small><b>${fmt(wins/trades*100,1)}%</b></div><div class="metric"><small>プロフィットファクター</small><b>${profitFactor==null?'—':fmt(profitFactor,2)}</b></div><div class="metric"><small>平均保有営業日</small><b>${fmt(daysHeld/trades,1)}</b></div><div class="metric"><small>損切り / 利確</small><b>${stopCount} / ${takeCount}</b></div></div><p class="note">設定：往復コスト ${fmt(fee,2)}%・損切り ${stop?'-'+fmt(stop,1)+'%':'無効'}・利確 ${take?'+'+fmt(take,1)+'%':'無効'}。終値ベースでシグナル成立後の翌営業日以降を判定し、最大20営業日保有。1銘柄につきポジション重複を避けます。</p><p class="note">簡易検証です。日中の高値・安値を使わず終値のみで出口判定し、売買単位・流動性・配当・税金・銘柄入替・上場廃止・生存者バイアス・ベンチマークは未調整。コストは入力値の概算で、実際の約定を再現しません。</p>`;
}

async function refresh(){
 const started=performance.now();stocks=await getAll('stocks');allRows=await getAll('prices');const supplements=await getAll('supplements');
 const fundamentalRows=supplements.filter(x=>x.type==='fundamental'),fundamentalHistoryByCode=new Map();for(const f of fundamentalRows){let a=fundamentalHistoryByCode.get(f.code);if(!a){a=[];fundamentalHistoryByCode.set(f.code,a)}a.push(f)}for(const a of fundamentalHistoryByCode.values())a.sort((x,y)=>x.date.localeCompare(y.date)||String(x.fiscal_period||'').localeCompare(String(y.fiscal_period||'')));
 const fundamentals=latestByCode(fundamentalRows),flows=latestByCode(supplements.filter(x=>x.type==='flow'));
 const disclosuresByCode=new Map();for(const d of supplements){if(d.type!=='disclosure')continue;const k=d.code||'market';if(!disclosuresByCode.has(k))disclosuresByCode.set(k,[]);disclosuresByCode.get(k).push(d)}for(const a of disclosuresByCode.values())a.sort((x,y)=>y.date.localeCompare(x.date));
 renderDataHealth(allRows,supplements);await renderImportLog();const latest=allRows.reduce((m,x)=>x.date>m?x.date:m,'');
 $('stocks').textContent=stocks.length.toLocaleString();$('bars').textContent=allRows.length.toLocaleString();$('latest').textContent=latest||'—';
 // Sort each code's history exactly once. The scoring routine can then reuse the ordered array.
 const byCode=new Map();for(const bar of allRows){let a=byCode.get(bar.code);if(!a){a=[];byCode.set(bar.code,a)}a.push(bar)}
 for(const a of byCode.values())a.sort((x,y)=>x.date.localeCompare(y.date));
 rankings=[];for(let i=0;i<stocks.length;i++){const st=stocks[i],r=scoreStock(st,byCode.get(st.code)||[],fundamentals.get(st.code),flows.get(st.code),disclosuresByCode.get(st.code)||[]);if(r){r.fundamentalHistory=fundamentalHistoryByCode.get(st.code)||[];r.longGrowth=longGrowth(r.fundamentalHistory);r.earningsReaction=earningsReaction(disclosuresByCode.get(st.code)||[],byCode.get(st.code)||[]);rankings.push(r);}if(i&&i%300===0){$('status').textContent=`全銘柄を分析中… ${i.toLocaleString()} / ${stocks.length.toLocaleString()}`;await new Promise(r=>setTimeout(r,0))}}
 rankings.sort((a,b)=>b.score-a.score);updateSignalLedger(byCode);updateModelLab(byCode);const coverage=stocks.length?Math.round(rankings.length/stocks.length*100):0;const enriched=rankings.filter(x=>x.fundamental||x.supply).length;
 $('coverage').textContent=`株価データあり ${rankings.length.toLocaleString()}銘柄（銘柄一覧比 ${coverage}%） · 財務/需給データあり ${enriched.toLocaleString()}銘柄`;
 render();renderSectorAnalysis();detectMarketAnomalies();runHistoricalTest();benchmarkPanel();renderWatchlist();renderPortfolio();renderSignalTracker();renderModelLab();renderPortfolioRisk();const elapsed=((performance.now()-started)/1000).toFixed(2);if(stocks.length)$('status').textContent=`分析完了：${rankings.length.toLocaleString()}銘柄／株価 ${allRows.length.toLocaleString()}行 · ${elapsed}秒。データ最終日 ${latest||'—'}`;
}
function esc(s){return String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))}
function sigHtml(x){const b=(x.signals||[]).map(s=>`<span class="chip sig">${esc(s)}</span>`).join(''),w=(x.warnings||[]).map(s=>`<span class="chip warn">${esc(s)}</span>`).join(''),m=[];if(x.ma25dev!=null)m.push(`25日線乖離 ${x.ma25dev>0?'+':''}${x.ma25dev}%`);if(x.nearHigh!=null)m.push(`高値比 ${x.nearHigh}%`);return(b||w||m.length)?`<div class="signals">${b}${w}<span class="muted">${esc(m.join(' · '))}</span></div>`:''}
function render(){const q=$('query').value.trim().toLowerCase(),min=Number($('minScore').value),market=$('market').value,sigMin=Number($('signalFilter')?.value||0),noThin=!!$('excludeThin')?.checked,sortBy=$('sortBy')?.value||'score';let list=rankings.filter(x=>x.score>=min&&(x.signalCount||0)>=sigMin&&!(noThin&&x.thin)&&(!market||x.market.includes(market))&&(!q||[x.code,x.name,x.sector].join(' ').toLowerCase().includes(q)));const SORTS={signals:(a,b)=>(b.signalCount||0)-(a.signalCount||0)||b.score-a.score,volume:(a,b)=>(b.volume_ratio??-1)-(a.volume_ratio??-1),nearHigh:(a,b)=>(b.nearHigh??-999)-(a.nearHigh??-999),change:(a,b)=>(b.change_pct??-999)-(a.change_pct??-999)};if(SORTS[sortBy])list=[...list].sort(SORTS[sortBy]);$('ranking').innerHTML=list.length?list.slice(0,300).map((x,i)=>`<button class="stock" data-code="${esc(x.code)}"><div class="stock-main"><div class="stock-name">${i+1}. ${esc(x.name||'銘柄')} <span class="muted">${esc(x.code)}</span></div><div class="muted">${esc(x.market)} ${esc(x.sector)} · ${esc(x.date)} · 履歴${x.historyDays}日 · 信頼度${x.confidenceLabel}(${x.confidence}%) · カバー率${x.coverage}%</div><div class="bar"><i style="width:${x.score}%"></i></div>${sigHtml(x)}<div class="reasons">${x.reasons.map(esc).join(' / ')}</div></div><div class="score ${x.change_pct>=0?'green':'red'}">${x.score}<small>100点 · ${x.change_pct==null?'—':(x.change_pct>=0?'+':'')+x.change_pct+'%'}</small></div></button>`).join(''):'<div class="empty">該当銘柄がありません。銘柄一覧と株価データを取り込んでください。</div>';document.querySelectorAll('.stock').forEach(b=>b.addEventListener('click',()=>detail(b.dataset.code)))}
function chart(history){if(!history||history.length<2)return '<p class="note">チャート表示には複数日のデータが必要です。</p>';const vals=history.map(x=>x.close),min=Math.min(...vals),max=Math.max(...vals),range=max-min||1,pts=vals.map((v,i)=>`${(i/(vals.length-1))*320},${90-((v-min)/range)*78}`).join(' ');return `<svg viewBox="0 0 320 100" role="img" aria-label="株価推移"><polyline points="${pts}" fill="none" stroke="#57d6b2" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/><text x="2" y="99" fill="#8fa5bf" font-size="8">${esc(history[0].date)}</text><text x="318" y="99" fill="#8fa5bf" font-size="8" text-anchor="end">${esc(history.at(-1).date)}</text></svg>`}
function financialHistoryTable(rows){
 const data=(rows||[]).slice(-12).reverse();if(!data.length)return '<p class="note">財務時系列データは未取込です。</p>';
 const cell=(v)=>v==null?'—':fmt(v,2);
 return `<h3>業績推移（最大12レコード）</h3><p class="note">期間区分・単位は取込元の表記をそのまま表示します。通期と四半期、百万円と円など、異なる期間・単位の数値を混ぜて成長率を計算しません。</p><div class="table-wrap"><table class="financial-table"><thead><tr><th>基準日</th><th>期間</th><th>単位</th><th>売上高</th><th>営業利益</th><th>EPS</th><th>ROE</th><th>営業利益率</th></tr></thead><tbody>${data.map(r=>`<tr><td>${esc(r.date)}</td><td>${esc(r.period_type||r.fiscal_period||'不明')}</td><td>${esc(r.unit||'—')}</td><td>${cell(r.revenue)}</td><td>${cell(r.operating_profit)}</td><td>${cell(r.eps)}</td><td>${r.roe==null?'—':cell(r.roe)+'%'}</td><td>${r.operating_margin==null?'—':cell(r.operating_margin)+'%'}</td></tr>`).join('')}</tbody></table></div>`;
}
function detail(code){const x=rankings.find(a=>a.code===code);if(!x)return;$('detailBody').innerHTML=`<h2>${esc(x.name)} <span class="muted">(${esc(code)})</span></h2><p class="muted">${esc(x.market)} ${esc(x.sector)} · 評価日 ${esc(x.date)}</p><p><button class="secondary" id="watchToggle">${getWatchlist().has(x.code)?"監視リスト登録済み":"監視リストに追加"}</button></p><div class="hero-score"><b>${x.score}</b><span>/ 100<br>履歴補正後スコア · 補正前${x.rawScore}点<br>信頼度${x.confidenceLabel}(${x.confidence}%) · カバー率${x.coverage}%</span></div>${chart(x.history)}<div class="detail-grid">${[['終値',yen(x.close)],['前日比',x.change_pct==null?'—':(x.change_pct>=0?'+':'')+x.change_pct+'%'],['RSI(14)',fmt(x.rsi)],['出来高比',x.volume_ratio==null?'—':x.volume_ratio+'倍'],['5日移動平均',yen(x.sma5)],['20日移動平均',yen(x.sma20)],['50日移動平均',yen(x.sma50)],['200日移動平均',yen(x.sma200)],['20日リターン',x.roc20==null?'—':fmt(x.roc20)+'%'],['年率換算変動率',x.volatility==null?'—':fmt(x.volatility)+'%']].map(m=>`<div class="metric"><small>${m[0]}</small><b>${m[1]}</b></div>`).join('')}</div><h3>スコア内訳（データ取得済み項目で加重評価）</h3><div class="detail-grid">${[['トレンド',x.trend+'/25'],['モメンタム',x.momentum+'/15'],['出来高',x.volume_score+'/20'],['リターン',x.returns_score+'/15'],['リスク',x.risk_score+'/10'],['財務評価',x.fundamental?fmt(x.fundamental.score)+' / '+fmt(x.fundamental.available):'未評価'],['需給評価',x.supply?fmt(x.supply.score)+' / '+fmt(x.supply.available):'未評価']].map(m=>`<div class="metric"><small>${m[0]}</small><b>${m[1]}</b></div>`).join('')}</div>${x.fundamental?`<h3>財務データ（${esc(x.fundamental.date)}）</h3><p class="note">${x.fundamental.reason.map(esc).join(' / ')}</p>`:'<h3>財務データ</h3><p class="note">未取込</p>'}${growthPanel(x)}${financialHistoryTable(x.fundamentalHistory)}${earningsPanel(x)}${x.supply?`<h3>需給データ（${esc(x.supply.date)}）</h3><p class="note">${x.supply.reason.map(esc).join(' / ')}</p>`:'<h3>需給データ</h3><p class="note">未取込</p>'}${x.disclosures?.length?`<h3>最近の開示情報</h3>${x.disclosures.map(d=>`<div class="reason">${esc(d.date)} · ${esc(d.title)} ${d.url?`<a href="${esc(d.url)}" target="_blank" rel="noopener">開く</a>`:''}</div>`).join('')}`:''}<h3>データ品質</h3><p class="note">${esc(x.quality)}。履歴日数に応じてランキング用スコアを補正しています。信頼度は履歴日数と評価カバー率から算出したアプリ内目安です。</p><h3>検出理由</h3>${x.reasons.map(r=>`<div class="reason">${esc(r)}</div>`).join('')}<p class="note">本スコアは取込済みデータに基づく機械的な参考指標です。未取込の財務・需給・開示項目は評価に含みません。評価カバー率と各データの日付を確認してください。</p>`;$('detail').classList.remove('hidden');const wb=$('watchToggle');if(wb)wb.onclick=()=>{addWatch(x.code);wb.textContent='監視リスト登録済み'}}
function setStatus(s){$('status').textContent=s}
async function recordImportLog(entry){
 try{const importedAt=new Date().toISOString(),id=`${Date.now()}_${Math.random().toString(36).slice(2,8)}`;await putOne('importLog',{id,importedAt,sourceFile:entry.sourceFile||'—',kind:entry.kind||'不明',count:entry.count||0,dataDate:entry.dataDate||'',status:entry.status||'success',detail:entry.detail||''});await renderImportLog()}catch(e){console.warn('import log error',e)}
}
async function renderImportLog(){
 try{const rows=(await getAll('importLog')).sort((a,b)=>b.importedAt.localeCompare(a.importedAt)).slice(0,15);$('importHistory').innerHTML=rows.length?rows.map(x=>`<div class="history-row"><b class="${x.status==='success'?'history-ok':'history-fail'}">${x.status==='success'?'成功':'失敗'}</b><span>${esc(x.sourceFile)}</span><small>${esc(x.kind)} · ${Number(x.count||0).toLocaleString()}件 · 対象日 ${esc(x.dataDate||'—')} · ${esc(new Date(x.importedAt).toLocaleString('ja-JP'))}${x.detail?` · ${esc(x.detail)}`:''}</small></div>`).join(''):'<div class="note">まだ取込履歴がありません。</div>'}catch{$('importHistory').textContent='取込履歴を読み込めません。'}
}

async function inspectCsvFile(file){
 const raw=await parseCSV(file),head=Object.keys(raw[0]||{}).join(' '),isPrice=/(date|日付|年月日|取引日|tradingdate)/i.test(head.replace(/[\s　]/g,''))&&/(close|終値)/i.test(head.replace(/[\s　]/g,'')),isMaster=/(code|銘柄コード|証券コード|コード)/i.test(head)&&/(name|銘柄名|銘柄名称|会社名)/i.test(head);
 const kind=isPrice?'株価':isMaster?'銘柄一覧':({fundamental:'財務',flow:'需給',disclosure:'開示'}[importSupplementKind(head)]||'判別不能');
 const keys=new Set(),dates=[],codes=new Set();let valid=0,duplicate=0;
 for(const o of raw){const code=normalizeCode(pick(o,['code','銘柄コード','証券コード','コード','local_code']));const date=normalizeDate(pick(o,['date','日付','年月日','取引日','基準日','決算期','開示日','公表日']));let ok=false,key='';
  if(kind==='株価'){const close=num(pick(o,['close','終値','調整後終値','終値(円)','closeprice']));ok=!!(code&&date&&close!=null&&close>0);key=code+'_'+date}
  else if(kind==='銘柄一覧'){ok=!!code;key=code}
  else if(kind==='財務'||kind==='需給'){ok=!!code;key=code+'_'+date}
  else if(kind==='開示'){ok=!!pick(o,['title','開示タイトル','開示内容','documenttitle','disclosuretitle','ニュースタイトル','件名']);key=(code||'market')+'_'+date+'_'+pick(o,['title','開示タイトル','件名'])}
  if(ok){valid++;if(key&&keys.has(key))duplicate++;if(key)keys.add(key);if(code)codes.add(code);if(date)dates.push(date)}
 }
 dates.sort();return {name:file.name,size:file.size,rows:raw.length,kind,valid,invalid:raw.length-valid,duplicate,codes:codes.size,minDate:dates[0]||'',maxDate:dates.at(-1)||'',headers:Object.keys(raw[0]||{}).slice(0,18)};
}
async function previewCsvFiles(fileList){const files=[...fileList].filter(f=>/\.(csv|txt)$/i.test(f.name));if(!files.length)throw Error('CSV/TXTファイルを選択してください');const out=[];for(let i=0;i<files.length;i++){setStatus(`事前チェック中 ${i+1}/${files.length}：${files[i].name}`);try{out.push(await inspectCsvFile(files[i]))}catch(e){out.push({name:files[i].name,error:e.message,size:files[i].size})}await new Promise(r=>setTimeout(r,0))}
 $('csvPreflight').innerHTML=out.map(x=>`<article class="preflight-card"><b>${esc(x.name)}</b>${x.error?`<p class="history-fail">チェック失敗：${esc(x.error)}</p>`:`<div class="preflight-stats"><span>種類：<b>${esc(x.kind)}</b></span><span>行数：<b>${x.rows.toLocaleString()}</b></span><span>有効候補：<b>${x.valid.toLocaleString()}</b></span><span>除外候補：<b>${x.invalid.toLocaleString()}</b></span><span>重複候補：<b>${x.duplicate.toLocaleString()}</b></span><span>銘柄数：<b>${x.codes.toLocaleString()}</b></span><span>対象日：<b>${esc(x.minDate||'—')} ～ ${esc(x.maxDate||'—')}</b></span></div><small>見出し：${esc(x.headers.join(' / '))}</small>${x.kind==='判別不能'?'<p class="history-fail">この形式は自動取込できない可能性があります。CSV見出しを確認してください。</p>':''}<p class="note">${(x.size/1024).toFixed(1)} KB · このチェックではデータベースを変更していません。</p>`}</article>`).join('');setStatus(`事前チェック完了：${out.length}ファイル。内容を確認してから通常の一括取込を実行してください。`)}

async function importAuto(file){
 try{
  let text=await file.text();if(text.includes('\uFFFD')){try{text=await file.arrayBuffer().then(b=>new TextDecoder('shift_jis').decode(b))}catch{}}
  const head=(text.split(/\r?\n/,1)[0]||'').toLowerCase().replace(/[\s　]/g,'');let result;
  const isPrice=/(date|日付|年月日|取引日|tradingdate)/i.test(head)&&/(close|終値)/i.test(head);
  const isMaster=/(code|銘柄コード|証券コード|コード)/i.test(head)&&/(name|銘柄名|銘柄名称|会社名)/i.test(head);
  if(isPrice){const r=await importPrices(file,true);result={kind:'株価',...r}}
  else if(isMaster){const r=await importMaster(file,true);result={kind:'銘柄一覧',...r}}
  else{const supplement=importSupplementKind(head);if(!supplement)throw Error('列名から種類を判別できません');const r=await importSupplement(file,supplement);result={kind:supplement==='fundamental'?'財務':supplement==='flow'?'需給':'開示',count:r.count,latestDate:r.latestDate}}
  await recordImportLog({sourceFile:file.name,kind:result.kind,count:result.count,dataDate:result.latestDate,status:'success'});return result;
 }catch(e){await recordImportLog({sourceFile:file.name,kind:'判別/取込',status:'failed',detail:e.message});throw e}
}

async function importBatch(fileList){
  const files=[...fileList].filter(f=>/\.(csv|txt)$/i.test(f.name));
  if(!files.length)throw Error('CSV/TXTファイルが見つかりません');
  let total=0,ok=0;const report=[];
  for(let i=0;i<files.length;i++){
    $('status').textContent=`一括取込中 ${i+1}/${files.length}：${files[i].name}`;
    try{const r=await importAuto(files[i]);total+=r.count;ok++;report.push(`✓ ${files[i].name}：${r.kind} ${r.count.toLocaleString()}件`)}
    catch(e){report.push(`× ${files[i].name}：${e.message}`)}
    await new Promise(r=>setTimeout(r,0));
  }
  await refresh();alertNewScores();
  setStatus(`取込完了：${ok}/${files.length}ファイル、合計 ${total.toLocaleString()}件\n`+report.join('\n'));
}

async function walkCsvFiles(dir,prefix=''){
 const found=[];
 for await(const [name,handle] of dir.entries()){
  const rel=prefix?`${prefix}/${name}`:name;
  if(handle.kind==='file'&&/\.(csv|txt)$/i.test(name))found.push({handle,rel});
  else if(handle.kind==='directory')found.push(...await walkCsvFiles(handle,rel));
 }
 return found;
}
async function chooseSyncFolder(){
 if(!('showDirectoryPicker' in window)){setStatus('このブラウザはフォルダ同期に未対応です。従来の「複数CSV選択」をご利用ください。');return}
 try{
  const handle=await window.showDirectoryPicker({mode:'read'});
  await putOne('settings',{id:'syncFolder',handle,name:handle.name||'選択フォルダ'});
  $('syncFolderName').textContent=`登録済み：${handle.name||'CSVフォルダ'}`;
  setStatus('CSVフォルダを登録しました。次回から「差分同期」で更新ファイルだけを取り込めます。');
 }catch(e){if(e.name!=='AbortError')setStatus('フォルダ登録エラー：'+e.message)}
}
async function syncSavedFolder(){
 if(!('showDirectoryPicker' in window)){setStatus('このブラウザはフォルダ同期に未対応です。複数CSV選択をご利用ください。');return}
 const saved=await getOne('settings','syncFolder');
 if(!saved?.handle){await chooseSyncFolder();return}
 try{
  let permission=await saved.handle.queryPermission({mode:'read'});
  if(permission!=='granted')permission=await saved.handle.requestPermission({mode:'read'});
  if(permission!=='granted'){setStatus('フォルダの読み取り許可がありません。フォルダを再登録してください。');return}
  const files=await walkCsvFiles(saved.handle);
  if(!files.length){setStatus('登録フォルダ内にCSV/TXTファイルがありません。');return}
  let changed=0,skipped=0,total=0,failed=0;const messages=[];
  for(let i=0;i<files.length;i++){
   const {handle,rel}=files[i];
   try{
    const file=await handle.getFile(),id=rel,old=await getOne('syncMeta',id);
    if(old&&old.lastModified===file.lastModified&&old.size===file.size){skipped++;continue}
    $('status').textContent=`差分同期中 ${i+1}/${files.length}：${rel}`;
    const result=await importAuto(file);
    await putOne('syncMeta',{id,lastModified:file.lastModified,size:file.size,kind:result.kind,count:result.count,syncedAt:new Date().toISOString()});
    changed++;total+=result.count;messages.push(`✓ ${rel}：${result.kind} ${result.count.toLocaleString()}件`);
   }catch(e){failed++;messages.push(`× ${rel}：${e.message}`)}
   await new Promise(r=>setTimeout(r,0));
  }
  await refresh();alertNewScores();
  const stamp=new Date().toLocaleString('ja-JP');
  await putOne('settings',{...saved,id:'syncFolder',lastSync:stamp});
  $('lastSync').textContent=`最終同期：${stamp}`;
  setStatus(`差分同期完了：更新 ${changed}ファイル／変更なし ${skipped}ファイル／失敗 ${failed}ファイル、取込 ${total.toLocaleString()}件\n${messages.join('\n')}`);
 }catch(e){setStatus('同期エラー：'+e.message+'。フォルダを再登録すると解決する場合があります。')}
}
async function restoreSyncFolderLabel(){
 try{const saved=await getOne('settings','syncFolder');if(saved?.handle){$('syncFolderName').textContent=`登録済み：${saved.name||saved.handle.name||'CSVフォルダ'}`;if(saved.lastSync)$('lastSync').textContent=`最終同期：${saved.lastSync}`}}catch{}
}
function alertNewScores(){if(!('Notification'in window)||Notification.permission!=='granted')return;const threshold=Number($('alertScore').value),key='jp-stock-intel-alerted-v45',seen=JSON.parse(localStorage.getItem(key)||'{}'),fresh=rankings.filter(x=>x.score>=threshold&&x.date&&seen[x.code]!==x.date);fresh.slice(0,8).forEach(x=>new Notification(`JP Stock Intel: ${x.name||x.code}`,{body:`総合スコア ${x.score}点 · ${x.date} · 終値 ${yen(x.close)}`}));fresh.forEach(x=>seen[x.code]=x.date);localStorage.setItem(key,JSON.stringify(seen))}

// v7.2 Yahoo Finance chart importer. Runs in the browser; no Python/backend/API key.
let yahooAbort=false;
function yahooSymbol(code){const c=normalizeCode(code);return /^\d{4}$/.test(c)?c+'.T':c}
function yahooWatchCodes(){
 const list=[];
 try{for(const x of JSON.parse(localStorage.getItem('jpsi-watchlist-v45')||'[]'))if(x.code)list.push(normalizeCode(x.code))}catch{}
 try{for(const x of JSON.parse(localStorage.getItem(PORTFOLIO_KEY)||'[]'))if(x.code)list.push(normalizeCode(x.code))}catch{}
 return [...new Set(list)].filter(Boolean)
}
async function fetchYahooChart(code,range){
 const symbol=yahooSymbol(code),url='https://query1.finance.yahoo.com/v8/finance/chart/'+encodeURIComponent(symbol)+'?range='+encodeURIComponent(range)+'&interval=1d&events=div%2Csplits';
 // Yahoo's chart endpoint does not provide browser CORS headers. Route through a
 // public CORS relay for static-hosted iPhone PWA use; the relay is not an official Yahoo service.
 const requestUrl='https://proxy.cors.dev/'+url;
 let last;
 for(let attempt=0;attempt<3;attempt++){
  try{
   const response=await fetch(requestUrl,{method:'GET',mode:'cors',cache:'no-store',headers:{'Accept':'application/json'}});
   if(!response.ok){
    const proxyError=response.headers.get('X-Cors-Error');
    throw Error(proxyError?('中継サービス: '+proxyError):('HTTP '+response.status));
   }
   const json=await response.json(),root=json?.chart?.result?.[0];
   if(json?.chart?.error)throw Error(json.chart.error.description||'Yahoo Finance API error');
   if(!root)throw Error('データなし');
   const q=root.indicators?.quote?.[0],adj=root.indicators?.adjclose?.[0]?.adjclose||[],ts=root.timestamp||[];
   const rows=[];
   for(let i=0;i<ts.length;i++){
    const close=q?.close?.[i];if(close==null||!Number.isFinite(close))continue;
    const date=new Date(ts[i]*1000).toISOString().slice(0,10);
    rows.push({id:normalizeCode(code)+'_'+date,code:normalizeCode(code),date,open:q.open?.[i]??null,high:q.high?.[i]??null,low:q.low?.[i]??null,close,volume:q.volume?.[i]??null,adj_close:adj[i]??null,source:'Yahoo Finance'});
   }
   if(!rows.length)throw Error('有効な日足データなし');
   return rows;
  }catch(e){last=e;if(attempt<2)await new Promise(r=>setTimeout(r,900*(attempt+1)))}
 }
 throw new Error((last&&last.message?last.message+'。':'')+'Yahoo Financeデータをブラウザから取得できませんでした。通信・中継サービス制限・銘柄コードを確認してください。');
}
async function runYahooImport(){
 yahooAbort=false;
 const range=$('yahooRange').value,scope=$('yahooScope').value;
 let codes=[];
 if(scope==='manual')codes=$('yahooCodes').value.split(/[,\s、，;；]+/).map(normalizeCode).filter(Boolean);
 else if(scope==='watch')codes=yahooWatchCodes();
 else codes=(await getAll('stocks')).map(x=>normalizeCode(x.code)).filter(Boolean);
 codes=[...new Set(codes)];
 if(!codes.length){setStatus(scope==='all'?'先に銘柄一覧CSVを取り込んでください。':'対象銘柄がありません。銘柄コードを指定するか、監視・保有銘柄を登録してください。');return}
 if(codes.length>5000){setStatus('対象が多すぎます。銘柄一覧を確認してください。');return}
 const stats=$('yahooStats');let done=0,failed=0,bars=0,latest='',errors=[];
 $('yahooFetch').disabled=true;
 stats.innerHTML=`<div class="health-item"><b>準備中</b>${codes.length.toLocaleString()}銘柄 · ${range}</div>`;
 try{
  // Sequential requests are intentionally conservative to reduce rate-limit risk.
  for(let i=0;i<codes.length;i++){
   if(yahooAbort)break;
   const code=codes[i];
   try{
    const rows=await fetchYahooChart(code,range);
    for(let j=0;j<rows.length;j+=1000)await putMany('prices',rows.slice(j,j+1000));
    done++;bars+=rows.length;const d=rows[rows.length-1].date;if(d>latest)latest=d;
   }catch(e){failed++;if(errors.length<12)errors.push(code+': '+(e.message||'取得失敗'))}
   stats.innerHTML=`<div class="health-item"><b>進捗</b>${(i+1).toLocaleString()} / ${codes.length.toLocaleString()}銘柄</div><div class="health-item"><b>成功</b>${done.toLocaleString()}銘柄・${bars.toLocaleString()}行</div><div class="health-item"><b>失敗</b>${failed.toLocaleString()}銘柄</div><div class="health-item"><b>最新データ日</b>${latest||'—'}</div>`;
   setStatus(`Yahoo Finance取得中：${i+1}/${codes.length}（成功 ${done}・失敗 ${failed}）。この画面を開いたままにしてください。`);
   if(i<codes.length-1)await new Promise(r=>setTimeout(r,450));
  }
  await recordImportLog({sourceFile:'Yahoo Finance',kind:'株価自動取得',count:bars,dataDate:latest,status:failed?'partial':'success'});
  await refresh();alertNewScores();
  stats.innerHTML+=`<div class="health-item"><b>${yahooAbort?'停止しました':'取得完了'}</b>${done}銘柄成功 / ${failed}銘柄失敗</div>`;
  setStatus(`Yahoo Finance取得${yahooAbort?'停止':'完了'}：成功 ${done}銘柄、失敗 ${failed}銘柄、保存 ${bars.toLocaleString()}行。最新日 ${latest||'—'}。${errors.length?'\\n失敗例：'+errors.join(' / '):''}`);
 }catch(e){setStatus('Yahoo Finance取得エラー：'+e.message)}
 finally{$('yahooFetch').disabled=false}
}
$('yahooFetch').onclick=runYahooImport;
$('yahooStop').onclick=()=>{yahooAbort=true;setStatus('停止要求を受け付けました。処理中の銘柄が終わり次第停止します。')};

$('preflightFiles').addEventListener('change',async e=>{try{await previewCsvFiles(e.target.files)}catch(err){setStatus('事前チェックエラー：'+err.message)}e.target.value=''});$('healthRefresh').onclick=async()=>{await refresh();setStatus('データ鮮度診断を更新しました。')};$('chooseSyncFolder').onclick=chooseSyncFolder;$('syncFolderNow').onclick=syncSavedFolder;
$('autoFiles').addEventListener('change',async e=>{try{await importBatch(e.target.files)}catch(err){setStatus('一括取込エラー：'+err.message)}e.target.value=''});
$('folderFiles').addEventListener('change',async e=>{try{await importBatch(e.target.files)}catch(err){setStatus('フォルダ取込エラー：'+err.message)}e.target.value=''});
$('masterFile').addEventListener('change',async e=>{try{let n=0;for(const f of e.target.files){const r=await importMaster(f,true);n+=r.count;await recordImportLog({sourceFile:f.name,kind:'銘柄一覧',count:r.count,dataDate:r.latestDate,status:'success'})}setStatus(`銘柄一覧を合計 ${n.toLocaleString()} 件取り込みました。`);await refresh()}catch(err){setStatus('取込エラー: '+err.message)}e.target.value=''});
$('priceFile').addEventListener('change',async e=>{try{let n=0;for(const f of e.target.files){const r=await importPrices(f,true);n+=r.count;await recordImportLog({sourceFile:f.name,kind:'株価',count:r.count,dataDate:r.latestDate,status:'success'})}setStatus(`株価データを合計 ${n.toLocaleString()} 行取り込みました。重複日付は銘柄コード＋日付で上書きされます。`);await refresh();alertNewScores()}catch(err){setStatus('取込エラー: '+err.message)}e.target.value=''});
$('masterTemplate').onclick=()=>download('master-template.csv','code,name,market,sector\n7203,トヨタ自動車,プライム,輸送用機器\n','text/csv;charset=utf-8');
$('priceTemplate').onclick=()=>download('prices-template.csv','date,code,open,high,low,close,volume,value\n2026-12-14,7203,3200,3250,3180,3230,12000000,38760000000\n','text/csv;charset=utf-8');$('fundTemplate').onclick=()=>download('fundamentals-template.csv','date,code,period_type,fiscal_period,unit,revenue,operating_profit,eps,roe,operating_margin,revenue_growth,operating_profit_growth,eps_growth,per,pbr,dividend_yield\n2026-12-14,7203,通期,2026年3月期,百万円,4800000,520000,210,11,10.8,8,12,10,12,1.2,2.8\n','text/csv;charset=utf-8');$('flowTemplate').onclick=()=>download('supply-template.csv','date,code,net_buy,foreign_net_buy,short_ratio,credit_ratio,margin_change\n2026-12-14,7203,1200000,500000,3.2,1.4,-2.1\n','text/csv;charset=utf-8');$('disclosureTemplate').onclick=()=>download('disclosures-template.csv','date,code,title,url,category\n2026-12-14,7203,決算短信サンプル,https://example.com,決算\n','text/csv;charset=utf-8');
$('portfolioAdd').onclick=addPortfolioHolding;$('portfolioExport').onclick=exportPortfolio;$('signalExport').onclick=exportSignalTracker;$('modelLabExport').onclick=exportModelLab;$('benchmarkCode').addEventListener('change',benchmarkPanel);$('tradeCost').addEventListener('change',runHistoricalTest);$('stopLoss').addEventListener('change',runHistoricalTest);$('takeProfit').addEventListener('change',runHistoricalTest);$('reportExport').onclick=exportReport;$('query').addEventListener('input',render);$('minScore').addEventListener('change',render);$('market').addEventListener('change',render);['signalFilter','sortBy','excludeThin'].forEach(id=>$(id)?.addEventListener('change',render));$('reload').onclick=()=>refresh().catch(e=>setStatus(e.message));$('allowNotify').onclick=async()=>{if(!('Notification'in window)){alert('このブラウザは通知に対応していません');return}const p=await Notification.requestPermission();setStatus(p==='granted'?'端末通知を許可しました。次回のCSV取込から条件に合う銘柄を通知します。':'通知は許可されませんでした。')};$('close').onclick=()=>$('detail').classList.add('hidden');$('detail').onclick=e=>{if(e.target.id==='detail')$('detail').classList.add('hidden')};
$('exportBtn').onclick=async()=>{const data={app:'JP Stock Intel Free',version:70,exported_at:new Date().toISOString(),stocks:await getAll('stocks'),prices:await getAll('prices'),supplements:await getAll('supplements'),importLog:await getAll('importLog'),watchlist:[...getWatchlist()],portfolio:getPortfolio(),signalLedger:getSignalLedger(),modelLedger:getModelLedger()};download('jp-stock-intel-backup.json',JSON.stringify(data),'application/json');setStatus('バックアップを書き出しました。')};
$('backupFile').onchange=async e=>{try{const f=e.target.files[0];if(!f)return;const d=JSON.parse(await f.text());if(!Array.isArray(d.stocks)||!Array.isArray(d.prices))throw Error('バックアップ形式が違います');await putMany('stocks',d.stocks);if(Array.isArray(d.supplements))await putMany('supplements',d.supplements);if(Array.isArray(d.importLog))await putMany('importLog',d.importLog);if(Array.isArray(d.watchlist))localStorage.setItem('jpsi-watchlist-v45',JSON.stringify(d.watchlist));if(Array.isArray(d.portfolio))localStorage.setItem(PORTFOLIO_KEY,JSON.stringify(d.portfolio));if(Array.isArray(d.signalLedger))saveSignalLedger(d.signalLedger);if(Array.isArray(d.modelLedger))saveModelLedger(d.modelLedger);for(let i=0;i<d.prices.length;i+=1500)await putMany('prices',d.prices.slice(i,i+1500));await refresh();setStatus('バックアップを復元しました。')}catch(err){setStatus('復元エラー: '+err.message)}e.target.value=''};
$('clearBtn').onclick=async()=>{if(!confirm('この端末に保存された銘柄・株価・財務・監視・保有・追跡データをすべて削除します。事前にバックアップしてください。よろしいですか？'))return;await new Promise((res,rej)=>{const names=['stocks','prices','supplements','importLog','settings','syncMeta'];const t=db.transaction(names,'readwrite');names.forEach(n=>t.objectStore(n).clear());t.oncomplete=res;t.onerror=()=>rej(t.error)});[PORTFOLIO_KEY,SIGNAL_LEDGER_KEY,MODEL_LEDGER_KEY,'jpsi-watchlist-v45','jp-stock-intel-alerted-v45'].forEach(k=>localStorage.removeItem(k));await refresh();setStatus('この端末の全データを削除しました。')};
function download(name,content,type){const a=document.createElement('a'),url=URL.createObjectURL(new Blob([content],{type}));a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000)}
window.addEventListener('beforeinstallprompt',e=>{e.preventDefault();deferredInstall=e;$('installBtn').hidden=false});$('installBtn').onclick=async()=>{if(deferredInstall){deferredInstall.prompt();await deferredInstall.userChoice;deferredInstall=null;$('installBtn').hidden=true}else alert('iPhoneはSafariの共有メニューから「ホーム画面に追加」を選択してください。')};
(async()=>{try{db=await openDB();await restoreSyncFolderLabel();if('serviceWorker'in navigator)navigator.serviceWorker.register('./sw.js').catch(()=>{});await refresh()}catch(e){setStatus('初期化エラー: '+e.message)}})();
})();
