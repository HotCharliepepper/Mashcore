import test from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes,generateKeyPairSync,sign,randomUUID} from 'node:crypto';
import {identity} from '../netlify/owner/identity.mjs';
import {sheets} from '../netlify/owner/google-sheets.mjs';
import {columns,buildReport,keyOf,approved,alfred} from '../netlify/owner/report.mjs';
import {portal} from '../netlify/owner/handler.mjs';
import entry from '../netlify/functions/owner.mjs';

const {publicKey,privateKey}=generateKeyPairSync('rsa',{modulusLength:2048});
const mk=()=>randomBytes(32).toString('hex');
export const origin='https://owner.example.test';
const base={OWNER_ORIGIN:origin,OWNER_COOKIE_KEY:mk(),OWNER_ACCOUNT_KEY:mk(),GOOGLE_CLIENT_ID:mk(),GOOGLE_CLIENT_SECRET:mk(),NAVER_CLIENT_ID:mk(),NAVER_CLIENT_SECRET:mk()};
const enc=v=>Buffer.from(JSON.stringify(v)).toString('base64url');
const json=data=>new Response(JSON.stringify(data));
function provider(overrides={}){
 let nonce,sub='demo-user';
 async function stub(url,options){
  if(url.endsWith('/certs'))return json({keys:[{...publicKey.export({format:'jwk'}),use:'sig',alg:'RS256',kid:'demo'}]});
  if(url.endsWith('/me'))return json({resultcode:'00',response:{id:sub}});
  if(url.includes('naver.com'))return json({access_token:'test'});
  const t=Math.floor(Date.now()/1000);
  assert.ok(options.body.get('code_verifier'));
  const s=enc({alg:'RS256',kid:'demo'})+'.'+enc({iss:'https://accounts.google.com',sub,iat:t,exp:t+300,aud:base.GOOGLE_CLIENT_ID,nonce,...overrides});
  return json({id_token:s+'.'+sign('RSA-SHA256',Buffer.from(s),privateKey).toString('base64url')})
 }
 const auth=identity(base,stub);
 return {auth,setNonce:value=>nonce=value,setSub:value=>sub=value}
}
const day=i=>new Date(Date.UTC(2025,0,i+1)).toISOString().slice(0,10);
function fixture(){
 const t=Object.fromEntries(Object.keys(columns).map(k=>[k,[]]));
 for(const [store,name] of [['sample-a','예시 A'],['sample-b','예시 B']]){
  const id=[store,'week','r1'];
  const row=[...id,'발행',name,day(0),day(55),'가상 데이터','예시 질문'];
  t.발행.push(row);
  for(let i=0;i<56;i++)t.입실.push([...id,day(i),60-i,12000,60-i,23000,0,0,44]);
  row.push(buildReport(row,t).hash)
 }
 return t
}
const target='/owner/api/report/sample-a.week.r1',getCookie=(r,key)=>r.headers.getSetCookie().find(c=>c.startsWith('__Host-mc_'+key+'='))?.split(';')[0];
async function system(providerName='google',overrides={}){
 const t=fixture(),mock=provider(overrides);
 const db={read:async names=>Object.fromEntries(names.map(k=>[k,t[k]])),append:async r=>t.의견.push(r)};
 const go=portal(mock.auth,db);let cookie='',csrf='';
 const req=(url,body,headers={})=>go(new Request(origin+url,{headers:{cookie,origin,'x-owner-csrf':csrf,'content-type':'application/json',...headers},...(body?{method:'POST',body:JSON.stringify(body)}:{})}));
 const start=await req('/owner/auth/'+providerName+'/start');
 assert.equal(start.status,303);const params=new URL(start.headers.get('location')).searchParams;
 if(providerName==='google'){assert.equal(params.get('scope'),'openid');assert.equal(params.get('code_challenge_method'),'S256')}
 assert.equal(params.get('redirect_uri'),origin+'/owner/auth/'+providerName+'/callback');
 mock.setNonce(params.get('nonce'));cookie=getCookie(start,'flow');
 const prefix='/owner/auth/'+providerName+'/callback?code=test&state=';
 const wrong=await req(prefix+'bad');
 assert.equal(wrong.headers.get('location'),'/owner/?failed=1');
 const result=await req(prefix+params.get('state'));
 if(result.headers.get('location')!=='/owner/')return {failed:true};
 assert.match(result.headers.getSetCookie().join(' '),/HttpOnly; Secure; SameSite=Lax/);
 cookie=getCookie(result,'session');const profile=await(await req('/owner/api/me')).json();csrf=profile.csrf;
 const account=profile.code;
 assert.equal(profile.list.length,0);
 assert.match(account,providerName==='google'?/^G-[0-9a-f]{32}$/:/^N-[0-9a-f]{32}$/);
 const grant=[account,'sample-a','활성','의견',''];t.권한.push(grant);
 const write=(text='의견',id=randomUUID(),headers={})=>req(target+'/feedback',{text,id,etag:t.발행[0][9]},headers);
 return {req,t,write,profile,account,grant,db,go,cookie}
}
test('server fails closed without runtime keys',async()=>assert.equal((await entry(new Request(origin+'/owner/'))).status,503));
test('Google and Naver use different identities; no automatic join',async()=>{const a=await system(),b=await system('naver');assert.notEqual(a.account,b.account);assert.equal((await b.req(target)).status,200)});
test('wrong OIDC audience, issuer, nonce, exp and key are denied',async()=>{
 for(const change of [{aud:'other'},{iss:'other'},{nonce:'wrong'},{exp:1}])assert.ok((await system('google',change)).failed);
 const a=await system();assert.equal((await a.req(target,null,{cookie:a.cookie+'xx'})).status,401)
});
test('no data in shell, anonymous denied, every request checks tenant + status',async()=>{
 const a=await system();
 for(const u of ['/owner/','/owner/app.js','/owner/style.css']){
  const r=await a.req(u,null,{cookie:''});assert.equal(r.status,200);assert.doesNotMatch(await r.text(),/sample-a|예시 A|localWalkthrough|demo-user/);assert.match(r.headers.get('cache-control'),/no-store/)
 }
 assert.equal((await a.req(target,null,{cookie:''})).status,401);
 assert.equal((await a.req(target.replace('sample-a','sample-b'))).status,404);
 assert.equal((await a.req(target.replace('sample-a','sample-b')+'/feedback',{})).status,404);
 assert.equal((await a.req(target+'?store=sample-b')).status,404);
 assert.equal((await a.req(target.replace('.r1','.r2'))).status,404);
 const r=await a.req(target);assert.equal(r.status,200);assert.doesNotMatch(await r.text(),/sample-b|예시 B|demo-user|@/);
 for(const status of ['초안','회수']){a.t.발행[0][3]=status;assert.equal((await a.req(target)).status,404);assert.equal((await a.write()).status,404)}
 a.t.발행[0][3]='발행';a.grant[2]='중지';assert.equal((await a.req(target)).status,404);
 a.grant[2]='활성';a.grant[4]='2001-01-01';assert.equal((await a.req(target)).status,404);
 a.grant[4]='';a.t.권한.push([...a.grant]);assert.equal((await a.req(target)).status,404)
});
test('membership and report ambiguity block both routes; source drift requires review',async()=>{
 const a=await system();
 a.t.발행.push([...a.t.발행[0]]);assert.equal((await a.req(target)).status,404);a.t.발행.pop();
 a.t.입실[0][4]++;assert.equal((await a.req(target)).status,409);assert.equal((await a.write()).status,409);
 a.t.입실.shift();assert.equal((await a.req(target)).status,409)
});
test('CSRF, body shape, read-only, and limits; approved reply and partial delivery',async()=>{
 const a=await system();assert.equal((await a.write('a',randomUUID(),{origin:'https://invalid.example'})).status,403);
 assert.equal((await a.write('a',randomUUID(),{'x-owner-csrf':'wrong'})).status,403);
 assert.equal((await a.req(target+'/feedback',{tenant:'a'})).status,400);
 a.grant[3]='열람';assert.equal((await a.write()).status,403);a.grant[3]='의견';
 for(const msg of ['   ','x'.repeat(441),'x'.repeat(5100)])assert.equal((await a.write(msg)).status,400);
 const id=randomUUID();const text='=1+1 <b>메모</b>';
 assert.equal((await a.write(text,id)).status,201);
 assert.equal((await a.write(text,id)).status,200);
 assert.equal((await a.write('new',id)).status,409);assert.equal(a.t.의견.length,1);
 const row=a.t.의견[0];row[8]='작성 중인 답변';
 a.t.의견.push([...row.slice(0,4),'other',row[5],'타인 의견','접수','타인 답변','전달']);
 a.t.의견.push([row[0],'sample-b',...row.slice(2,6),'다른 매장 의견','접수','','보류']);
 let r=await(await a.req(target)).json();
 assert.equal(r.notes.length,1);assert.equal(r.notes[0].reply,'');assert.equal(r.notes[0].text,text);
 row[9]='전달';r=await(await a.req(target)).json();assert.equal(r.notes[0].reply,row[8]);
 a.db.append=async r=>{a.t.의견.push(r);throw Error('lost acknowledgment')};
 assert.equal((await a.write('새 의견')).status,201);
 const logout=await a.req('/owner/api/logout',{});assert.match(logout.headers.getSetCookie()[0],/Max-Age=0/)
});
test('soft rate limit and spreadsheet failures do not report false success',async()=>{
 const a=await system();a.db.append=async()=>{throw Error('down')};assert.equal((await a.write()).status,503);
 const b=await system();for(let i=0;i<5;i++)assert.equal((await b.write()).status,201);
 assert.equal((await b.write()).status,429);
});
test('ALFRED uses complete Sunday weeks and date continuity',()=>{
 const t=fixture(),report=buildReport(t.발행[0],t);
 assert.ok(report.body.falling);assert.equal(alfred(report.body.days).data.rows.length,7);
 assert.equal(keyOf(t.발행[0]),'sample-a.week.r1');assert.equal(approved(t,'no',Date.now()).size,0)
});
test('Sheets batch uses schema checks and literal string values with atomic marker',async()=>{
 const env={OWNER_SHEET_ID:mk(),SHEETS_SERVICE_EMAIL:'robot@sample-project.iam.gserviceaccount.com',SHEETS_PRIVATE_KEY:privateKey.export({type:'pkcs8',format:'pem'})};
 let calls=0,wrong=false;
 const svc=sheets(env,async(url,o)=>{
  if(url.endsWith('/token')){calls++;assert.ok(o.body.get('assertion'));return json({access_token:'temporary',expires_in:3600})}
  assert.equal(o.headers.Authorization,'Bearer temporary');
  if(url.includes('batchGet'))return json({spreadsheetId:env.OWNER_SHEET_ID,valueRanges:[{values:[wrong?['unexpected']:columns.의견]}]});
  if(url.endsWith(':batchUpdate')){
   const batch=JSON.parse(o.body).requests;
   assert.match(batch[0].addNamedRange.namedRange.name,/^DESK_[a-f0-9]+$/);
   assert.equal(batch[1].appendCells.sheetId,79);
   assert.deepEqual(batch[1].appendCells.rows[0].values[7].userEnteredValue,{stringValue:'=1+1'});return json({replies:[{},{}]})
  }
  return json({sheets:[{properties:{title:'의견',sheetId:79}}]})
 });
 assert.deepEqual(await svc.read(['의견']),{의견:[]});
 await svc.append(['id','shop','r','v','k','2025-01-01','=1+1','접수','','보류']);
 wrong=true;await assert.rejects(svc.read(['의견']));assert.equal(calls,1)
})
