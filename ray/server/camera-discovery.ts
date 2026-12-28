import { z } from 'zod';
import { distanceKm } from '../shared/model.ts';
import type { CameraResult, CameraSourceStatus, PublicCamera } from '../shared/camera.ts';
import type { openDatabase } from './database.ts';
import { geonetCatalog, inGeoNetRegion, taiwanCatalog } from './camera-catalogs.ts';

type Database=ReturnType<typeof openDatabase>;
type Catalog={cameras:PublicCamera[];source:CameraSourceStatus};
const position={latitude:z.coerce.number().finite().min(-90).max(90),longitude:z.coerce.number().finite().min(-180).max(180)};
const caltransRow=z.object({cctv:z.object({index:z.union([z.string(),z.number()]),inService:z.union([z.string(),z.boolean()]),recordTimestamp:z.object({recordEpoch:z.union([z.string(),z.number()]).nullable()}).optional(),location:z.object({locationName:z.string(),...position}),imageData:z.object({streamingVideoURL:z.string().optional(),static:z.object({currentImageURL:z.string()})})})});
const singaporeRow=z.object({camera_id:z.union([z.string(),z.number()]),timestamp:z.string(),image:z.string(),location:z.object(position)});
const sources=new WeakMap<Database,ReturnType<typeof createCameraDiscovery>>();
async function readCatalog(response: Response) {
  const limit = 12_000_000;
  const reader = response.body?.getReader();
  if (!reader) throw Error('Camera directory returned no body');
  const decoder = new TextDecoder();
  let bytes = 0;
  let body = '';
  try {
    for (;;) {
      const {value, done} = await reader.read();
      if (done) return body + decoder.decode();
      bytes += value.byteLength;
      if (bytes > limit) throw Error('Camera directory exceeded size limit');
      body += decoder.decode(value, {stream:true});
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
}
function timestamp(value:unknown){const time=typeof value==='string'?Date.parse(value):NaN;return Number.isFinite(time)?new Date(time).toISOString():null;}
function imageAllowed(value:string,provider:'caltrans'|'singapore'){
  try{const url=new URL(value);return !url.username&&!url.password&&url.protocol==='https:'&&(provider==='caltrans'?url.origin==='https://cwwp2.dot.ca.gov'&&/^\/data\/d(?:[1-9]|1[0-2])\/cctv\/image\//.test(url.pathname):url.origin==='https://images.data.gov.sg'&&url.pathname.startsWith('/api/traffic-images/'));}catch{return false;}
}

export function createCameraDiscovery(db:Database,request:typeof fetch){
  const pending=new Map<string,Promise<Catalog>>(),cooldown=new Map<string,{until:number;catalog:Catalog}>();
  async function catalog(id:string,name:string,url:string,ttl:number,normalize:(data:unknown)=>PublicCamera[],parse:(body:string)=>unknown=JSON.parse):Promise<Catalog>{
    const cached=db.cached('camera:v3:'+id) as Catalog|null;if(cached)return cached;
    const failed=cooldown.get(id);if(failed&&failed.until>Date.now())return failed.catalog;
    const running=pending.get(id);if(running)return running;
    const operation=(async()=>{
      try{
        const response=await request(url,{signal:AbortSignal.timeout(10000),redirect:'error'});
        if(!response.ok)throw Error(`${name} returned HTTP ${response.status}`);
        const cameras=normalize(parse(await readCatalog(response)));
        const value:Catalog={cameras,source:{id,name,status:'OK',count:cameras.length,retrievedAt:new Date().toISOString()}};
        db.cache('camera:v3:'+id,value,ttl);cooldown.delete(id);return value;
      }catch(error){const value:Catalog={cameras:[],source:{id,name,status:'OFFLINE',count:0,retrievedAt:null,error:error instanceof Error?error.message:'Provider unavailable'}};cooldown.set(id,{until:Date.now()+60000,catalog:value});return value;}
      finally{pending.delete(id);}
    })();pending.set(id,operation);return operation;
  }
  function california(district:number){
    const name=`Caltrans District ${district}`;
    return catalog('caltrans-d'+district,name,`https://cwwp2.dot.ca.gov/data/d${district}/cctv/cctvStatusD${String(district).padStart(2,'0')}.json`,600,data=>{
      const root=z.object({data:z.array(z.unknown())}).parse(data);const cameras:PublicCamera[]=[];
      for(const row of root.data){const parsed=caltransRow.safeParse(row);if(!parsed.success)continue;const c=parsed.data.cctv;
        if(![true,'true'].includes(c.inService)||!imageAllowed(c.imageData.static.currentImageURL,'caltrans')||!new URL(c.imageData.static.currentImageURL).pathname.startsWith(`/data/d${district}/cctv/image/`))continue;
        const epoch=Number(c.recordTimestamp?.recordEpoch);const updated=epoch>0&&epoch<8_640_000_000_000?new Date(epoch*1000).toISOString():null;
        let videoUrl:string|undefined;try{const url=new URL(c.imageData.streamingVideoURL||'');if(url.origin==='https://wzmedia.dot.ca.gov'&&!url.username&&!url.password&&/^\/D(?:[1-9]|1[0-2])\/[A-Za-z0-9_.()-]+\/playlist\.m3u8$/.test(url.pathname))videoUrl=url.href;}catch{/* No supported public video URL. */}
        cameras.push({id:`caltrans-d${district}:${c.index}`,name:c.location.locationName,lat:c.location.latitude,lon:c.location.longitude,imageUrl:c.imageData.static.currentImageURL,metadataUpdatedAt:updated,imageUpdatedAt:null,provider:name,providerUrl:'https://cwwp2.dot.ca.gov/documentation/cctv/cctv.htm',licenseUrl:'https://dot.ca.gov/conditions-of-use',...(videoUrl?{videoUrl,videoKind:'hls' as const}:{})});
      }return cameras;
    });
  }
  function singapore(){return catalog('singapore-lta','Singapore LTA / data.gov.sg','https://api.data.gov.sg/v1/transport/traffic-images',60,data=>{
    const root=z.object({items:z.array(z.object({cameras:z.array(z.unknown())}))}).parse(data),values=new Map<string,PublicCamera>();
    for(const item of root.items)for(const row of item.cameras){const parsed=singaporeRow.safeParse(row);if(!parsed.success)continue;const c=parsed.data;if(!imageAllowed(c.image,'singapore'))continue;
      const id='sg-lta:'+c.camera_id;values.set(id,{id,name:`Singapore traffic camera ${c.camera_id}`,lat:c.location.latitude,lon:c.location.longitude,imageUrl:c.image,metadataUpdatedAt:null,imageUpdatedAt:timestamp(c.timestamp),provider:'Singapore LTA / data.gov.sg',providerUrl:'https://data.gov.sg/datasets?topics=transport',licenseUrl:'https://data.gov.sg/open-data-licence'});
    }return [...values.values()];
  });}
  function regionalCatalog(source:typeof taiwanCatalog|typeof geonetCatalog){
    return catalog(source.id,source.name,source.url,source.ttl,data=>source.parse(String(data)),body=>body);
  }
  async function search(lat:number,lon:number,videoOnly=false,radius?:number):Promise<CameraResult>{
    let values:Catalog[]=[];
    if(lat>=32&&lat<=42.1&&lon>=-124.6&&lon<=-114){
      // The twelve URLs are listed in Caltrans' camera-feed documentation.
      // Four workers bound simultaneous downloads; each directory is cached.
      let next=1;await Promise.all(Array.from({length:4},async()=>{while(next<=12){const district=next++;values.push(await california(district));}}));
    }else if(lat>=1.1&&lat<=1.55&&lon>=103.55&&lon<=104.15)values=[await singapore()];
    else if(lat>=21.8&&lat<=25.4&&lon>=119.2&&lon<=122.1)values=[await regionalCatalog(taiwanCatalog)];
    else if(inGeoNetRegion(lat,lon))values=[await regionalCatalog(geonetCatalog)];
    else return {status:'NO_COVERAGE',cameras:[],sources:[],total:0,error:'No connected camera provider serves this location. Choose a region from the coverage menu.'};
    const query={lat,lon,name:'Query',source:'User selection'};
    const cameras=values.flatMap(value=>value.cameras)
      .filter(camera=>!videoOnly||!!camera.videoUrl)
      .map(camera=>({camera,distance:distanceKm(query,camera)}))
      .filter(result=>radius===undefined||result.distance<=radius)
      .sort((a,b)=>a.distance-b.distance)
      .map(result=>result.camera);
    const available=values.some(value=>value.source.status==='OK'),failures=values.filter(value=>value.source.status==='OFFLINE');
    return {status:available?'OK':'OFFLINE',cameras:cameras.slice(0,48),total:cameras.length,sources:values.map(value=>value.source).sort((a,b)=>a.name.localeCompare(b.name)),retrievedAt:values.map(v=>v.source.retrievedAt).filter((v):v is string=>!!v).sort().at(-1),...(failures.length?{error:`${failures.length} camera source${failures.length===1?'':'s'} unavailable. ${available?'Available sources are shown.':failures[0].source.error}`}: {})};
  }
  return {search};
}

export function discoverCameras(lat:number,lon:number,db:Database,request:typeof fetch,videoOnly=false,radius?:number){let source=sources.get(db);if(!source){source=createCameraDiscovery(db,request);sources.set(db,source);}return source.search(lat,lon,videoOnly,radius);}
