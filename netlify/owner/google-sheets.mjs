import {createPrivateKey,sign,createHash} from 'node:crypto';
import {columns,valid} from './report.mjs';

const json64=o=>Buffer.from(JSON.stringify(o)).toString('base64url');
export async function fetchJson(fetcher,url,opts={}){
 const res=await fetcher(url,{...opts,signal:AbortSignal.timeout(8500),redirect:'error'});
 if(!res.ok)throw Error('service unavailable');
 const data=await res.json();valid(data&&typeof data==='object');return data
}
// Only this server-side service identity can talk to the configured document.
export function sheets(env,fetcher=fetch){
 const doc=env.OWNER_SHEET_ID, service=env.SHEETS_SERVICE_EMAIL;
 valid(/^[A-Za-z0-9_-]{20,150}$/.test(doc||'')&&/^[a-z0-9.-]+@[a-z0-9-]+\.iam\.gserviceaccount\.com$/.test(service||''));
 const key=createPrivateKey(env.SHEETS_PRIVATE_KEY.replaceAll('\\n','\n'));
 valid(key.asymmetricKeyType==='rsa'&&key.asymmetricKeyDetails.modulusLength>=2048);
 const root='https://sheets.googleapis.com/v4/spreadsheets/'+doc;
 let expires=0,token,feedbackId;
 async function bearer(){
  const ts=Math.floor(Date.now()/1000);
  if(ts<expires-90&&token)return token;
  const aud='https://oauth2.googleapis.com/token';
  const raw=json64({alg:'RS256',typ:'JWT'})+'.'+json64({iss:service,scope:'https://www.googleapis.com/auth/spreadsheets',aud,iat:ts,exp:ts+3500});
  const assertion=raw+'.'+sign('RSA-SHA256',Buffer.from(raw),key).toString('base64url');
  const result=await fetchJson(fetcher,aud,{method:'POST',body:new URLSearchParams({grant_type:'urn:ietf:params:oauth:grant-type:jwt-bearer',assertion})});
  valid(!!result.access_token);token=result.access_token;expires=ts+Math.min(3500,Number(result.expires_in)||0);return token
 }
 async function call(url,data){
  const auth=await bearer();
  return fetchJson(fetcher,root+url,{method:data?'POST':'GET',headers:{Authorization:'Bearer '+auth,'Content-Type':'application/json'},body:data?JSON.stringify(data):undefined})
 }
 async function read(names){
  const query=new URLSearchParams({valueRenderOption:'UNFORMATTED_VALUE',majorDimension:'ROWS'});
  for(const name of names){
   valid(Object.hasOwn(columns,name));
   query.append('ranges',"'"+name+"'!B5:"+String.fromCharCode(65+columns[name].length))
  }
  const response=await call('/values:batchGet?'+query);
  valid(response.spreadsheetId===doc&&response.valueRanges.length===names.length);
  return Object.fromEntries(names.map((name,i)=>{
   const [head,...rows]=response.valueRanges[i].values;
   valid(JSON.stringify(head)===JSON.stringify(columns[name]));
   return [name,rows.filter(row=>row.some(x=>x!=null&&x!==''))]
  }))
 }
 async function append(row){
  valid(row.length===columns['의견'].length&&row.every(x=>typeof x==='string'));
  if(feedbackId==null){
   const data=await call('?fields=sheets(properties(sheetId,title))');
   feedbackId=data.sheets.find(s=>s.properties.title==='의견')?.properties.sheetId;
   valid(Number.isInteger(feedbackId))
  }
  // A named range is a unique idempotency marker. Both requests commit together or neither.
  const marker='DESK_'+createHash('sha256').update(row[0]).digest('hex');
  const range={sheetId:feedbackId,startRowIndex:4,endRowIndex:5,startColumnIndex:1,endColumnIndex:2};
  const values=[{},...row.map(stringValue=>({userEnteredValue:{stringValue}}))];
  const batch=await call(':batchUpdate',{requests:[
   {addNamedRange:{namedRange:{name:marker,range}}},
   {appendCells:{sheetId:feedbackId,rows:[{values}],fields:'userEnteredValue'}}
  ]});
  valid(batch.replies?.length===2)
 }
 return {read,append}
}
