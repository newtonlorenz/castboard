import {createHash, randomBytes} from 'node:crypto';
import path from 'node:path';
import fs from 'node:fs/promises';
import {fetchJson} from './providers.js';

const google = {authorize:'https://accounts.google.com/o/oauth2/v2/auth',token:'https://oauth2.googleapis.com/token'};
const spotify = {authorize:'https://accounts.spotify.com/authorize',token:'https://accounts.spotify.com/api/token',publicClient:true,registration:'SPOTIFY'};
const accounts = {
  ga4:{...google, scope:'https://www.googleapis.com/auth/analytics.readonly'},
  pubsub:{...google,scope:'https://www.googleapis.com/auth/pubsub'},
  spotify:{...spotify,scope:'user-read-currently-playing'},
  // Reuse the client registration, but never upgrade the read-only account's grant.
  'spotify-control':{...spotify,scope:'user-read-playback-state user-modify-playback-state playlist-read-private'}
};
const nonce = () => randomBytes(32).toString('base64url');

export function credentials(provider, env=process.env) {
  if (!Object.hasOwn(accounts,provider)) throw new Error('Choose ga4, spotify, spotify-control or pubsub');
  const spec = accounts[provider];
  const prefix = 'CASTBOARD_'+(spec.registration || provider.toUpperCase())+'_';
  const client = env[prefix+'CLIENT_ID'], secret = env[prefix+'CLIENT_SECRET'];
  const root = env.CASTBOARD_ACCOUNT_DIR;
  if (!root || !path.isAbsolute(root) || !client || (!spec.publicClient && !secret)) {
    throw new Error('Configure an absolute private account directory and OAuth client settings');
  }
  const file=path.join(root,provider+'.json');
  const redirect='http://127.0.0.1:49651/callback';
  const exchange=async params=>{
    const body = new URLSearchParams({...params,client_id:client});
    if (!spec.publicClient) body.set('client_secret',secret);
    const response=await fetchJson(spec.token,{method:'POST',redirect:'error',body});
    const granted = new Set(String(response?.scope ?? spec.scope).split(' '));
    if (!response?.access_token || !Number.isFinite(response.expires_in) || response.expires_in<=0 ||
        !spec.scope.split(' ').every(scope => granted.has(scope))) throw new Error('Provider did not grant the requested scope');
    const refresh = response.refresh_token || params.refresh_token;
    if (!refresh) throw new Error('No refresh token returned. Reauthorize with offline access.');
    if (response.refresh_token) {
      await fs.mkdir(root,{recursive:true,mode:0o700});
      const tmp=file+'.'+nonce();
      await fs.writeFile(tmp,JSON.stringify({client,refresh}),{mode:0o600,flag:'wx'});
      await fs.rename(tmp,file);
    }
    return {token:response.access_token,expires:Date.now()+1000*response.expires_in};
  };
  let current, pending;
  return {
    login(){
      const state=nonce(), verifier=nonce();
      const url=new URL(spec.authorize);
      url.search=new URLSearchParams({response_type:'code',client_id:client,redirect_uri:redirect,
        scope:spec.scope,state,code_challenge:createHash('sha256').update(verifier).digest('base64url'),
        code_challenge_method:'S256',...(spec.publicClient?{}:{access_type:'offline',prompt:'consent'})});
      let used=false;
      return {url,redirect,async complete(query){
        if (used || query.get('state')!==state || !query.get('code')) throw new Error('Invalid callback');
        used=true;
        current=await exchange({grant_type:'authorization_code',code:query.get('code'),code_verifier:verifier,redirect_uri:redirect});
      }};
    },
    async access(){
      if (current && current.expires>Date.now()+60000) return current.token;
      if (!pending) pending=(async()=>{
        const saved=JSON.parse(await fs.readFile(file,'utf8'));
        if (saved.client!==client || !saved.refresh) throw new Error('Please reconnect '+provider);
        current=await exchange({grant_type:'refresh_token',refresh_token:saved.refresh});
        return current.token;
      })().finally(()=>{pending=null;});
      return pending;
    },
    invalidate(token){ if (current?.token === token) current = null; },
    async forget(){ current=null; await fs.rm(file,{force:true}); }
  };
}

const clients=new Map();
export function account(provider){
  if (!clients.has(provider)) clients.set(provider,credentials(provider));
  return clients.get(provider);
}
