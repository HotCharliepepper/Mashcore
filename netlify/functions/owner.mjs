import {sheets} from '../owner/google-sheets.mjs';
import {identity} from '../owner/identity.mjs';
import {portal,locked} from '../owner/handler.mjs';

export const config={path:['/owner','/owner/*']};
const names=['OWNER_ENABLED','OWNER_ORIGIN','OWNER_SHEET_ID','SHEETS_SERVICE_EMAIL','SHEETS_PRIVATE_KEY','OWNER_COOKIE_KEY','OWNER_ACCOUNT_KEY','GOOGLE_CLIENT_ID','GOOGLE_CLIENT_SECRET','NAVER_CLIENT_ID','NAVER_CLIENT_SECRET'];
let server;
export default async function handler(req){
 try{
  const env=Object.fromEntries(names.map(k=>[k,Netlify.env.get(k)]));
  if(!names.every(k=>env[k])||env.OWNER_ENABLED!=='true'||new URL(req.url).origin!==env.OWNER_ORIGIN)return locked();
  if(!server)server=portal(identity(env),sheets(env));
  return await server(req)
 }catch{return locked()}
}
