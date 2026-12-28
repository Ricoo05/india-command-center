import { z } from 'zod';
import type { Feed, Observation } from '../shared/model.ts';
import type { openDatabase } from './database.ts';
const geometry=z.object({type:z.string(),date:z.string(),coordinates:z.unknown()});
const event=z.object({id:z.string(),title:z.string(),link:z.string(),categories:z.array(z.object({id:z.string(),title:z.string()})),sources:z.array(z.object({id:z.string(),url:z.string()})),geometry:z.array(geometry)});
function https(value:string){try{const url=new URL(value);return url.protocol==='https:'&&!url.username&&!url.password;}catch{return false;}}
export function createEnvironmentProvider(db:ReturnType<typeof openDatabase>,request:typeof fetch){
  let pending:Promise<Feed>|undefined,last:Feed|undefined,nextAttempt=0;
  async function events():Promise<Feed>{
    const cached=db.cached('eonet:open:7d:v1') as Feed|null;if(cached)return {...cached,cached:true};
    if(pending)return pending;if(last&&Date.now()<nextAttempt)return last;
    pending=(async()=>{try{
      const response=await request('https://eonet.gsfc.nasa.gov/api/v3/events?status=open&days=7&limit=100',{signal:AbortSignal.timeout(15000),redirect:'error'});
      if(!response.ok)throw Error(`NASA EONET returned HTTP ${response.status}`);
      const text=await response.text();if(text.length>6_000_000)throw Error('Environmental event response too large');
      const data=z.object({events:z.array(z.unknown())}).parse(JSON.parse(text));const observations:Observation[]=[];
      for(const value of data.events){const row=event.safeParse(value);if(!row.success)continue;const item=row.data;
        // Polygon extents are not replaced by an invented central point. Each
        // event uses its newest valid point supplied by the original catalog.
        const points=item.geometry.filter(g=>g.type==='Point'&&Array.isArray(g.coordinates)&&g.coordinates.length>=2&&Number.isFinite(g.coordinates[0])&&Number.isFinite(g.coordinates[1])&&Math.abs(g.coordinates[0])<=180&&Math.abs(g.coordinates[1])<=90&&Number.isFinite(Date.parse(g.date))).sort((a,b)=>Date.parse(b.date)-Date.parse(a.date));
        const latest=points[0];if(!latest)continue;const [lon,lat]=latest.coordinates as number[];
        const references=item.sources.filter(source=>https(source.url)).map(source=>({name:source.id,url:source.url}));
        observations.push({id:'eonet:'+item.id,title:item.title,lat,lon,magnitude:null,observedAt:new Date(latest.date).toISOString(),updatedAt:null,sourceUrl:https(item.link)&&new URL(item.link).hostname==='eonet.gsfc.nasa.gov'?item.link:'https://eonet.gsfc.nasa.gov/',verification:'Curated catalog · approximate location',kind:'environment',provider:'NASA EONET',category:item.categories.map(c=>c.title).join(', ')||'Natural event',timePrecision:'Catalog time; may be date-only (00:00 UTC)',references});
      }
      const feed:Feed={status:'OK',source:'NASA EONET',retrievedAt:new Date().toISOString(),generatedAt:null,cached:false,observations};db.cache('eonet:open:7d:v1',feed,300);last=feed;return feed;
    }catch(error){last={status:'OFFLINE',source:'NASA EONET',retrievedAt:null,generatedAt:null,cached:false,observations:[],error:error instanceof Error?error.message:'NASA EONET unavailable'};nextAttempt=Date.now()+60000;return last;}finally{pending=undefined;}})();return pending;
  }
  return {events};
}
