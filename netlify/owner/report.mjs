import {createHash} from 'node:crypto';

export const columns = {
 '발행':['매장 ID','보고서 ID','버전','상태','매장명','시작일','종료일','핵심 해석','현장 질문','검수값'],
 '권한':['계정 연결 코드','매장 ID','상태','역할','만료일'],
 '의견':['의견 ID','매장 ID','보고서 ID','버전','작성 계정 코드','접수 시각 UTC','대표 의견','처리 상태','담당자 답변','답변 공개'],
 '입실':['매장 ID','보고서 ID','버전','입실일','여기어때 건','여기어때 원','NOL 건','NOL 원','NOL 대실 건','NOL 대실 원','여기어때 등록수'],
 '유입':['매장 ID','보고서 ID','버전','시작일','종료일','네이버 유입','검색어 비중 %','검색어'],
 '업무':['매장 ID','보고서 ID','버전','작업 ID','기록일','작업명','공유할 내용']
};
export const tabs=Object.keys(columns);
export const detailTabs=['입실','유입','업무'];
export const id=v=>typeof v==='string'&&/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/.test(v);
export function valid(v){if(!v)throw new Error('invalid document')}
export const iso=v=>typeof v==='string'&&/^20\d\d-\d\d-\d\d$/.test(v)&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString().slice(0,10)===v;
export const keyOf=row=>row.slice(0,3).join('.');
const shift=(day,d)=>new Date(Date.parse(day)+d*86400000).toISOString().slice(0,10);
const weekday=d=>(new Date(d).getUTCDay()+6)%7; // Monday first
const str=(v,n)=>{valid(typeof v==='string'&&v.trim()&&v.length<=n);return v.trim()};
const score=v=>{valid(Number.isSafeInteger(v)&&v>=0&&v<1e11);return v};
const numeric=['h','hv','n','nv','nd','ndv','hr'];
export function sum(rows){
 const agg=Object.fromEntries(numeric.map(k=>[k,rows.reduce((a,r)=>a+r[k],0)]));
 return {...agg, start:rows[0]?.date, end:rows.at(-1)?.date,t:agg.h+agg.n,v:agg.hv+agg.nv}
}
function group(days,start=0){
 const weeks=[];
 for(let i=start;i>=0&&i+7<=days.length;i+=7)weeks.push(sum(days.slice(i,i+7)));
 return weeks
}
// ALFRED R04: keep the separate, complete Sunday–Saturday channel observation.
export function alfred(days){
 const weeks=group(days,days.findIndex(r=>weekday(r.date)===6));
 const rows=weeks.map(w=>({start:w.start,end:w.end,yeogi:w.h,nol:w.n}));
 const last=rows.slice(-3);
 const falling=last.length===3&&['yeogi','nol'].every(k=>last[0][k]>last[1][k]&&last[1][k]>last[2][k]);
 return {data:{format:'ALFRED_VIEW_01',demo:false,rows},last,falling}
}
export function buildReport(meta,tables){
 const [store,report,rev,,name,start,end,summary,question]=meta;
 valid([store,report,rev].every(id)&&iso(start)&&iso(end));
 const matching=tab=>tables[tab].filter(row=>row[0]===store&&row[1]===report&&row[2]===rev);
 const days=matching('입실').map(r=>{
  valid(iso(r[3]));const d={date:r[3]}; numeric.forEach((k,i)=>d[k]=score(r[4+i]));
  valid(d.nd<=d.n&&d.ndv<=d.nv);return d
 }).sort((a,b)=>a.date.localeCompare(b.date));
 valid(days.length>=56&&days.length<=364&&days.length%7===0&&days.at(-1).date===end&&days.every((v,i)=>shift(start,i)===v.date));
 const search=matching('유입').map(r=>{
  const [,,,a,b,num,rate]=r;
  valid(iso(a)&&weekday(a)===0&&shift(a,6)===b&&b<=end&&a>=start);
  valid(rate==null||rate===''||(typeof rate==='number'&&rate>=0&&rate<=100));
  return {a,b,num:score(num),keyword:r[7]?str(r[7],40):'',rate:rate===''||rate==null?null:Math.round(rate*100)/100}
 }).sort((a,b)=>a.a.localeCompare(b.a));
 valid(new Set(search.map(s=>s.a)).size===search.length);
 const tasks=matching('업무').map(r=>{
  valid(iso(r[4])&&r[4]<=end&&id(r[3]));return {id:r[3],date:r[4],title:str(r[5],100),note:str(r[6],500)}
 }).sort((a,b)=>b.date.localeCompare(a.date)||a.id.localeCompare(b.id));
 valid(new Set(tasks.map(t=>t.id)).size===tasks.length);
 const body={key:keyOf(meta),name:str(name,80),rev,start,end,summary:str(summary,600),question:str(question,260),days,search,tasks};
 const hash=createHash('sha256').update(JSON.stringify(body)).digest('hex');
 const old=days.slice(-56,-28),recent=days.slice(-28);
 const byDay=Array.from({length:7},(_,i)=>[old,recent].map(r=>sum(r.filter(d=>weekday(d.date)===i))));
 const {last,falling}=alfred(days);
 return {hash,body:{...body,weeks:group(days),total:sum(days),periods:[sum(old),sum(recent)],byDay,last,falling}};
}
export function approved(tables,acct,now){
 const today=new Date(now+32400000).toISOString().slice(0,10);
 const rows=tables['권한'].filter(r=>r[0]===acct);
 const allowed=new Map();
 for(const [a,store,state,role,expiry] of rows){
  if(a!==acct||!id(store)||state!=='활성'||!['열람','의견'].includes(role))continue;
  if(expiry!==''&&expiry!=null&&(!iso(expiry)||expiry<today))continue;
  if(rows.filter(r=>r[1]===store).length===1)allowed.set(store,role)
 }
 return allowed
}
export function published(tables,allowed){
 const all=tables['발행'];
 return all.filter(r=>allowed.has(r[0])&&r[3]==='발행'&&r.slice(0,3).every(id)&&iso(r[5])&&iso(r[6])&&typeof r[4]==='string'&&r[4].length<=80&&/^[0-9a-f]{64}$/.test(r[9])&&all.filter(v=>keyOf(v)===keyOf(r)).length===1).sort((a,b)=>b[6].localeCompare(a[6]))
}
