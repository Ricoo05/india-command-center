import { createHash } from 'node:crypto';
import type { openDatabase } from './database.ts';
import type { ProviderKeys } from './provider-keys.ts';

type TileReply={body:Uint8Array|string;contentType:string;cacheControl:string};
export class MapProviderError extends Error {
  constructor(message:string,readonly status=502){super(message);}
}
const root='https://tile.googleapis.com/v1/3dtiles/root.json';
export function createGoogleTiles(db:ReturnType<typeof openDatabase>,keys:ProviderKeys,request:typeof fetch=fetch) {
  const targets=new Map<string,{url:string;expires:number}>();
  const pending=new Map<string,Promise<TileReply>>();
  let active=0;
  let cooldown=0;
  function mapUrl(input:string,base:string) {
    if(input.startsWith('data:'))return input;
    const url=new URL(input,base);
    if(url.origin!=='https://tile.googleapis.com'||!url.pathname.startsWith('/v1/3dtiles/')||url.username||url.password)
      throw new MapProviderError('The imagery provider returned an unsupported tile URL.');
    url.searchParams.delete('key');
    const value=url.href,token=createHash('sha256').update(value).digest('hex');
    if(targets.size>=50000){
      const now=Date.now();for(const [key,target] of targets)if(target.expires<now)targets.delete(key);
      if(targets.size>=50000)throw new MapProviderError('This imagery session reached its tile limit. Switch views to start again.',429);
    }
    targets.set(token,{url:value,expires:Date.now()+3*3600000});
    return '/api/google/3d/tile/'+token;
  }
  function rewrite(value:unknown,base:string,depth=0):unknown {
    if(depth>64)throw new MapProviderError('The imagery tile hierarchy is too deep.');
    if(Array.isArray(value))return value.map(item=>rewrite(item,base,depth+1));
    if(!value||typeof value!=='object')return value;
    return Object.fromEntries(Object.entries(value).map(([key,item])=>[
      key,(key==='uri'||key==='url')&&typeof item==='string'?mapUrl(item,base):rewrite(item,base,depth+1),
    ]));
  }
  async function load(url:string,isRoot:boolean):Promise<TileReply> {
    const key=keys.get('google');
    if(!key)throw new MapProviderError('Connect a Google Maps Tile API key in Map connections.',409);
    if(cooldown>Date.now())throw new MapProviderError('Google imagery is cooling down after a provider error. Try again in a minute.',429);
    if(active>=12)throw new MapProviderError('Imagery is busy. Pause movement while tiles finish loading.',429);
    if(isRoot){
      const day=new Date().toISOString().slice(0,10),counter='google:root-attempts:'+day;
      const count=Number(db.setting(counter)||0);
      if(count>=3)throw new MapProviderError('The local Google limit of three imagery sessions per UTC day has been reached.',429);
      db.setSetting(counter,count+1);
    }
    active++;
    try {
      const upstream=new URL(url);upstream.searchParams.set('key',key);
      const response=await request(upstream,{redirect:'error',signal:AbortSignal.timeout(20000)});
      if(!response.ok){if([401,403,429].includes(response.status))cooldown=Date.now()+60000;throw new MapProviderError(response.status===403?'Google rejected access. Check the key, Map Tiles API, billing and key restrictions.':'Google imagery returned HTTP '+response.status+'.');}
      if(Number(response.headers.get('content-length'))>32_000_000)throw new MapProviderError('The imagery tile exceeded the size limit.');
      const reader=response.body?.getReader();if(!reader)throw new MapProviderError('The imagery tile was empty.');
      const chunks:Uint8Array[]=[];let size=0;
      while(true){const {value,done}=await reader.read();if(done)break;size+=value.byteLength;if(size>32_000_000){await reader.cancel();throw new MapProviderError('The imagery tile exceeded the size limit.');}chunks.push(value);}
      const body=Buffer.concat(chunks),json=isRoot||response.headers.get('content-type')?.includes('json')||body[0]===123;
      return {body:json?JSON.stringify(rewrite(JSON.parse(body.toString('utf8')),url)):body,
        contentType:json?'application/json':'model/gltf-binary',cacheControl:response.headers.get('cache-control')||'no-store'};
    }catch(error){if(error instanceof MapProviderError)throw error;throw new MapProviderError('Google imagery could not be reached.');}
    finally{active--;}
  }
  function fetchTile(token?:string):Promise<TileReply> {
    const target=token?targets.get(token):{url:root,expires:Infinity};
    if(!target||target.expires<Date.now())return Promise.reject(new MapProviderError('The imagery session expired. Switch to Satellite and back to Google 3D.',410));
    const id=token??'root';const running=pending.get(id);if(running)return running;
    const promise=load(target.url,!token).finally(()=>pending.delete(id));pending.set(id,promise);return promise;
  }
  return {fetchTile};
}
