import type { openDatabase } from './database.ts';
import type { ProviderKeys } from './provider-keys.ts';
import { MapProviderError } from './google-tiles.ts';

export function createRoadTraffic(db:ReturnType<typeof openDatabase>,keys:ProviderKeys,request:typeof fetch=fetch) {
  const cache=new Map<string,{body:Uint8Array;expires:number}>();
  const pending=new Map<string,Promise<Uint8Array>>();
  let receivedAt:string|null=null,error='',cooldown=0;
  const counter=()=> 'tomtom:tiles:'+new Date().toISOString().slice(0,10);
  function status(){return {configured:!!keys.get('tomtom'),receivedAt,error,requestsToday:Number(db.setting(counter())||0),dailyLimit:500,refreshSeconds:120};}
  async function tile(z:number,x:number,y:number):Promise<Uint8Array> {
    if(!Number.isInteger(z)||z<0||z>22||![x,y].every(value=>Number.isInteger(value)&&value>=0&&value<2**z))throw new MapProviderError('Invalid traffic tile coordinates.',400);
    if(!keys.get('tomtom'))throw new MapProviderError('Connect a TomTom key in Map connections.',409);
    const id=[z,x,y].join('/'),saved=cache.get(id);
    if(saved&&saved.expires>Date.now())return saved.body;
    const running=pending.get(id);if(running)return running;
    if(cooldown>Date.now())throw new MapProviderError(error||'Traffic provider is cooling down.',429);
    const count=Number(db.setting(counter())||0);
    if(count>=500)throw new MapProviderError('The local limit of 500 traffic tile requests per UTC day has been reached.',429);
    if(pending.size>=12)throw new MapProviderError('Traffic tiles are busy. Try again shortly.',429);
    db.setSetting(counter(),count+1);
    const promise=(async()=>{
      try {
        const url='https://api.tomtom.com/maps/orbis/traffic/flow/raster/tile/'+id+'?apiVersion=2&style=light&tileSize=512';
        const response=await request(url,{headers:{'TomTom-Api-Key':keys.get('tomtom'),Accept:'image/png'},redirect:'error',signal:AbortSignal.timeout(12000)});
        if(!response.ok){if([401,403,429].includes(response.status))cooldown=Date.now()+120000;throw Error('TomTom traffic returned HTTP '+response.status+'. Check provider access and quota.');}
        if(!response.headers.get('content-type')?.startsWith('image/png'))throw Error('The traffic provider returned an unexpected format.');
        if(Number(response.headers.get('content-length'))>2_000_000)throw Error('Traffic tile is too large.');
        const body=new Uint8Array(await response.arrayBuffer());
        if(body.length>2_000_000||body.length<24||!Buffer.from(body.subarray(0,8)).equals(Buffer.from([137,80,78,71,13,10,26,10])))throw Error('The traffic provider returned an invalid image.');
        if(cache.size>=96)cache.delete(cache.keys().next().value!);
        const directive=response.headers.get('cache-control')||'';
        const maxAge=directive.match(/max-age=(\d+)/)?.[1];
        if(!directive.includes('no-store')&&Number(maxAge)>0)cache.set(id,{body,expires:Date.now()+Math.min(120,Number(maxAge))*1000});
        receivedAt=new Date().toISOString();error='';return body;
      }catch{error='Traffic could not be refreshed. Check the provider key, API access and quota.';throw new MapProviderError(error);}
      finally{pending.delete(id);}
    })();pending.set(id,promise);return promise;
  }
  return {status,tile};
}
