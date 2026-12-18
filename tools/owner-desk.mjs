/**
 * Offline operator utility. Never imported by the deployed function.
 * Read only. No issuance, membership change or credential export.
 */
import {createHash} from 'node:crypto';
import {writeFileSync,readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {sheets} from '../netlify/owner/google-sheets.mjs';
import {buildReport,alfred,keyOf,id,detailTabs,valid} from '../netlify/owner/report.mjs';

const sha=text=>createHash('sha256').update(text).digest('hex').slice(0,24);
function entry(source,day,title,fact,ref){
 valid(day&&fact&&fact.length<=450);
 const fields='title date org ref fact why alt change mode basis question ours theirs person due limit follow proof next phase remaining agreed delivery review again reactDate reaction lesson measure pre preRep post postRep'.split(' ');
 const v=Object.fromEntries(fields.map(k=>[k,'']));
 Object.assign(v,{title:[...title].slice(0,48).join('').slice(0,55),date:day,org:'MASHCORE',ref,fact,mode:'미확인',phase:'제안 전 초안',again:'아직 모름'});
 return {id:sha(source),version:1,recorded:day,demo:false,location:{role:'team',stage:0,fork:false},v}
}
export function deskExport(body,comments){
 const rows=body.tasks.map(t=>entry(body.key+'|task|'+t.id,t.date,t.title,t.note,body.key+' / '+t.id));
 for(const r of comments.filter(r=>r.slice(1,4).join('.')===body.key)){
  valid(/^[0-9a-f]{32}$/.test(r[0])&&typeof r[6]==='string');
  const day=new Date(Date.parse(r[5])+32400000).toISOString().slice(0,10);
  rows.push(entry(body.key+'|note|'+r[0],day,'대표 의견 · '+body.name,r[6],body.key+' / '+r[0].slice(0,10)))
 }
 valid(rows.length>0&&rows.length<=500&&new Set(rows.map(r=>r.id)).size===rows.length);
 return {schema:'desk-decisions.1',entries:rows}
}
export function run(data,key,mode){
 const matches=data.발행.filter(r=>keyOf(r)===key);valid(matches.length===1);
 const m=matches[0],{body,hash}=buildReport(m,data);
 if(mode==='review')return {report:key,state:m[3],verified:m[9]===hash,sha256:hash,days:body.days.length,bookings:body.total.t,sales:body.total.v,work:body.tasks.length,naver:body.search.length,question:body.question};
 valid(m[9]===hash);
 if(mode==='desk')return deskExport(body,data.의견);
 // This configured label is the existing ALFRED R04 lodging adapter. Restrict to the configured store.
 valid(mode==='alfred'&&process.env.ALFRED_STORE_ID===m[0]&&id(process.env.ALFRED_LODGING_KIND));
 return {...alfred(body.days).data,kind:process.env.ALFRED_LODGING_KIND}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
 try{
  const [mode,key,dest]=process.argv.slice(2);
  valid(['review','desk','alfred'].includes(mode)&&key?.split('.').length===3&&key.split('.').every(id));
  const tabs=['발행',...detailTabs,...(mode==='desk'?['의견']:[])];
  const data=process.env.OWNER_LOCAL_SNAPSHOT?JSON.parse(readFileSync(process.env.OWNER_LOCAL_SNAPSHOT,'utf8')):await sheets(process.env).read(tabs);
  const result=run(data,key,mode);
  if(mode==='review')console.log(JSON.stringify(result,null,2));
  else{
   valid(dest&&dest.endsWith('.json')&&!resolve(dest).startsWith(resolve('.')+'/')&&!resolve(dest).startsWith(resolve('.')+'\\'));
   writeFileSync(dest,JSON.stringify(result,null,2),{flag:'wx',mode:0o600});
   console.log('완료 · '+(result.entries||result.rows).length+'건')
  }
 }catch{console.error('권한, 자료 형식, 검수값, 매장 ID와 비공개 저장 위치를 확인하세요. 기존 파일은 덮어쓰지 않습니다.');process.exitCode=1}
}
