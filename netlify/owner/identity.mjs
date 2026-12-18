import {createCipheriv,createDecipheriv,randomBytes,createHash,createHmac,createPublicKey,verify,timingSafeEqual} from 'node:crypto';
import {fetchJson} from './google-sheets.mjs';
import {valid} from './report.mjs';
export const providers=['google','naver'];
export const token=()=>randomBytes(32).toString('base64url');
export const equal=(a,b)=>typeof a==='string'&&typeof b==='string'&&a.length>0&&a.length<1024&&Buffer.byteLength(a)===Buffer.byteLength(b)&&timingSafeEqual(Buffer.from(a),Buffer.from(b));
export function identity(env,fetcher=fetch){
 const origin=env.OWNER_ORIGIN;
 valid(new URL(origin).origin===origin&&origin.startsWith('https://'));
 const required=['OWNER_ACCOUNT_KEY','OWNER_COOKIE_KEY'];
 for(const k of required)valid(/^[0-9a-f]{64}$/.test(env[k]||''));
 valid(env.OWNER_ACCOUNT_KEY!==env.OWNER_COOKIE_KEY);
 const secret=Buffer.from(env.OWNER_COOKIE_KEY,'hex');
 function seal(type,payload,seconds){
  const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',secret,iv);
  cipher.setAAD(Buffer.from(origin+'|'+type));
  const p=Buffer.from(JSON.stringify({...payload,exp:Date.now()+seconds*1000}));
  return Buffer.concat([iv,cipher.update(p),cipher.final(),cipher.getAuthTag()]).toString('base64url')
 }
 function open(type,value){
  try{
   valid(value&&value.length<2200);
   const data=Buffer.from(value,'base64url');
   const cipher=createDecipheriv('aes-256-gcm',secret,data.subarray(0,12));
   cipher.setAAD(Buffer.from(origin+'|'+type));cipher.setAuthTag(data.subarray(-16));
   const p=JSON.parse(Buffer.concat([cipher.update(data.subarray(12,-16)),cipher.final()]).toString('utf8'));
   valid(p.exp>Date.now());return p
  }catch{return null}
 }
 function config(provider){
  valid(providers.includes(provider));
  const prefix=provider.toUpperCase();
  const client_id=env[prefix+'_CLIENT_ID'],client_secret=env[prefix+'_CLIENT_SECRET'];
  valid(!!client_id&&!!client_secret);
  return {client_id,client_secret,redirect_uri:origin+'/owner/auth/'+provider+'/callback'}
 }
 function start(provider){
  const {client_id,redirect_uri}=config(provider),state=token(),nonce=token(),verifier=token();
  const google=provider==='google';
  const url=new URL(google?'https://accounts.google.com/o/oauth2/v2/auth':'https://nid.naver.com/oauth2.0/authorize');
  const params={client_id,redirect_uri,state,response_type:'code'};
  if(google)Object.assign(params,{nonce,prompt:'select_account',scope:'openid',code_challenge_method:'S256',code_challenge:createHash('sha256').update(verifier).digest('base64url')});
  url.search=new URLSearchParams(params).toString();
  return {url:url.toString(),cookie:seal('flow',{provider,state,nonce,verifier},300)}
 }
 async function googleSubject(jwt,client,nonce){
  valid(typeof jwt==='string'&&jwt.length<10000&&jwt.split('.').length===3);
  const [h,p,s]=jwt.split('.'),parse=v=>JSON.parse(Buffer.from(v,'base64url').toString('utf8'));
  const header=parse(h);valid(header.alg==='RS256'&&typeof header.kid==='string');
  const {keys}=await fetchJson(fetcher,'https://www.googleapis.com/oauth2/v3/certs');
  const jwk=keys.find(k=>k.kid===header.kid&&k.kty==='RSA'&&k.use==='sig'&&k.alg==='RS256');
  valid(jwk&&verify('RSA-SHA256',Buffer.from(h+'.'+p),createPublicKey({key:jwk,format:'jwk'}),Buffer.from(s,'base64url')));
  const c=parse(p),now=Math.floor(Date.now()/1000);
  valid(['accounts.google.com','https://accounts.google.com'].includes(c.iss)&&c.aud===client&&(c.azp==null||c.azp===client));
  valid(Number.isInteger(c.exp)&&c.exp>now&&Number.isInteger(c.iat)&&c.iat<=now+60&&c.iat>=now-600&&(!c.nbf||c.nbf<=now+60));
  valid(equal(c.nonce,nonce));return c.sub
 }
 async function finish(provider,q,flow){
  const f=open('flow',flow);
  valid(f&&f.provider===provider&&!q.has('error')&&q.getAll('state').length===1&&equal(f.state,q.get('state'))&&q.getAll('code').length===1);
  const code=q.get('code');valid(code&&code.length<3000);
  const google=provider==='google',cfg=config(provider);
  const body=new URLSearchParams({...cfg,grant_type:'authorization_code',code,...(google?{code_verifier:f.verifier}:{state:f.state})});
  const result=await fetchJson(fetcher,google?'https://oauth2.googleapis.com/token':'https://nid.naver.com/oauth2.0/token',{method:'POST',body});
  let sub;
  if(google)sub=await googleSubject(result.id_token,cfg.client_id,f.nonce);
  else{
   valid(typeof result.access_token==='string'&&result.access_token.length>0);
   const info=await fetchJson(fetcher,'https://openapi.naver.com/v1/nid/me',{headers:{Authorization:'Bearer '+result.access_token}});
   valid(info.resultcode==='00');sub=info.response?.id
  }
  valid(typeof sub==='string'&&sub.length>0&&sub.length<512);
  // Never link different providers by matching an email. Discard OAuth tokens.
  const hash=createHmac('sha256',Buffer.from(env.OWNER_ACCOUNT_KEY,'hex')).update(JSON.stringify([provider,cfg.client_id,sub])).digest('hex').slice(0,32);
  const account=(google?'G-':'N-')+hash;
  return seal('session',{account,provider,csrf:token()},1800)
 }
 return {start,finish,session:v=>open('session',v),origin}
}
