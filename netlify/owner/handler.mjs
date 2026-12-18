import {createHash} from 'node:crypto';
import {approved,published,keyOf,buildReport,detailTabs} from './report.mjs';
import {equal} from './identity.mjs';
import {html,css,js} from './assets.mjs';

const base={
 'Cache-Control':'private, no-store, max-age=0','CDN-Cache-Control':'no-store','Netlify-CDN-Cache-Control':'no-store',
 'Vary':'Cookie','X-Robots-Tag':'noindex, nofollow, noarchive','Referrer-Policy':'no-referrer',
 'X-Frame-Options':'DENY','X-Content-Type-Options':'nosniff','Cross-Origin-Resource-Policy':'same-origin',
 'Permissions-Policy':'camera=(), microphone=(), geolocation=()',
 'Content-Security-Policy':"default-src 'none'; script-src 'self'; connect-src 'self'; style-src 'self'; font-src 'self'; img-src 'self' data:; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'"
};
function send(status,body,type='application/json',opts={}){
 const h=new Headers({...base,'Content-Type':type+'; charset=utf-8'});
 if(opts.location)h.set('Location',opts.location);
 for(const c of opts.cookies||[])h.append('Set-Cookie',c);
 return new Response(type==='application/json'?JSON.stringify(body):body,{status,headers:h})
}
const cookie=(k,v,ttl)=>'__Host-mc_'+k+'='+v+'; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age='+ttl;
const clear=k=>cookie(k,'',0);
const bounce=(location,cookies=[])=>send(303,'','text/plain',{location,cookies});
function readCookie(req,k){
 const values=(req.headers.get('cookie')||'').split(';').map(s=>s.trim()).filter(s=>s.startsWith('__Host-mc_'+k+'='));
 return values.length===1?values[0].split('=')[1]:null
}
async function input(req){
 if(!/^application\/json(?:;|$)/i.test(req.headers.get('content-type')||'')||Number(req.headers.get('content-length'))>5000||!req.body)return null;
 const stream=req.body.getReader(),bytes=[];let size=0;
 while(true){const {done,value}=await stream.read();if(done)break;size+=value.length;if(size>5000){await stream.cancel();return null}bytes.push(value)}
 try{return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(bytes)))}catch{return null}
}
const error=(status,code)=>send(status,{error:code});
const absent=()=>error(404,'unavailable');
function own(row,key,account){return row[4]===account&&row.slice(1,4).join('.')===key}
function message(r){
 const status=['접수','확인 중','답변 완료','보류'].includes(r[7])?r[7]:'접수';
 const reply=r[9]==='전달'&&typeof r[8]==='string'?r[8].trim().slice(0,1500):'';
 return {at:r[5],text:String(r[6]),status:reply?'답변 완료':status==='답변 완료'?'확인 중':status,reply}
}
export function portal(auth,db){
 return async function handle(req){
  try{
   const url=new URL(req.url),method=req.method,p=url.pathname;
   if(url.origin!==auth.origin)return absent();
   if(method==='GET'){
    if(p==='/owner')return bounce('/owner/');
    if(p==='/owner/')return send(200,html,'text/html');
    if(p==='/owner/style.css')return send(200,css,'text/css');
    if(p==='/owner/app.js')return send(200,js,'text/javascript');
    const a=p.match(/^\/owner\/auth\/(google|naver)\/(start|callback)$/);
    if(a){
     if(a[2]==='start'){
      if(req.headers.get('Sec-Fetch-Site')==='cross-site')return absent();
      const flow=auth.start(a[1]);
      return bounce(flow.url,[cookie('flow',flow.cookie,300),clear('session')])
     }
     try{
      const session=await auth.finish(a[1],url.searchParams,readCookie(req,'flow'));
      return bounce('/owner/',[clear('flow'),cookie('session',session,1800)])
     }catch{return bounce('/owner/?failed=1',[clear('flow'),clear('session')])}
    }
   }
   if(!p.startsWith('/owner/api/')||url.search)return absent();
   const session=auth.session(readCookie(req,'session'));
   if(!session)return error(401,'login');
   const {account,provider,csrf}=session;
   const post=method==='POST';
   if(post&&(!equal(req.headers.get('origin'),auth.origin)||!equal(req.headers.get('X-Owner-CSRF'),csrf)))return error(403,'origin');
   if(post&&p==='/owner/api/logout')return send(200,{ok:true},'application/json',{cookies:[clear('session'),clear('flow')]});
   if(!['GET','POST'].includes(method))return absent();
   const me=p==='/owner/api/me'&&!post;
   const match=p.match(/^\/owner\/api\/report\/([A-Za-z0-9_-]{1,64}\.[A-Za-z0-9_-]{1,64}\.[A-Za-z0-9_-]{1,64})(\/feedback)?$/);
   if(!me&&(!match||post!==!!match[2]))return absent();
   const main=['권한','발행'];
   const gate=await db.read(main);
   const grants=approved(gate,account,Date.now()),docs=published(gate,grants);
   if(me)return send(200,{provider,csrf,expires:session.exp,...(!grants.size?{code:account}:{}),list:docs.map(r=>({key:keyOf(r),name:r[4],start:r[5],end:r[6],version:r[2]}))});
   const key=match[1];
   if(!docs.some(r=>keyOf(r)===key))return absent();
   // Read the grant, publication and content together again. No client-provided sheet coordinates.
   const data=await db.read([...main,...detailTabs,'의견']);
   const fresh=approved(data,account,Date.now()),meta=published(data,fresh).find(r=>keyOf(r)===key);
   if(!meta||session.exp<=Date.now())return absent();
   let doc;
   try{doc=buildReport(meta,data)}catch{return error(409,'review')}
   if(doc.hash!==meta[9])return error(409,'review');
   const canWrite=fresh.get(meta[0])==='의견',all=data['의견'],mine=all.filter(r=>own(r,key,account));
   if(!post)return send(200,{report:doc.body,etag:doc.hash,canWrite,notes:mine.map(message).reverse()});
   if(!canWrite)return error(403,'read_only');
   const payload=await input(req);
   if(!payload||Object.keys(payload).sort().join(',')!=='etag,id,text'||typeof payload.text!=='string'||typeof payload.id!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(payload.id))return error(400,'invalid');
   if(payload.etag!==doc.hash)return error(409,'review');
   const text=payload.text.normalize('NFC').replace(/\r\n?/g,'\n').trim();
   if(!text||text.length>440||!text.isWellFormed()||/[\x00-\x09\x0b-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/.test(text))return error(400,'invalid');
   const id=createHash('sha256').update(JSON.stringify([account,key,payload.id])).digest('hex').slice(0,32);
   const existing=mine.find(r=>r[0]===id);
   if(existing)return existing[6]===text?send(200,{saved:message(existing)}):error(409,'duplicate');
   if(all.filter(r=>r[4]===account&&Date.parse(r[5])>Date.now()-60000).length>=5)return error(429,'wait');
   const row=[id,...meta.slice(0,3),account,new Date().toISOString(),text,'접수','','보류'];
   try{await db.append(row)}catch{
    const result=await db.read(['의견']);
    if(!result['의견'].some(r=>r[0]===id&&own(r,key,account)&&r[6]===text))return error(503,'retry')
   }
   return send(201,{saved:message(row)})
  }catch{return error(503,'retry')}
 }
}
export const locked=()=>send(503,'<!doctype html><html lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>매장 리포트</title><h1>매장 리포트 연결 준비 중</h1><p>지금은 로그인할 수 없습니다. 잠시 뒤에 다시 확인해 주세요.</p><a href="/">MASHCORE로 돌아가기</a></html>','text/html');
