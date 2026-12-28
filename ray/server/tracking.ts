import { z } from 'zod';
import { setTimeout as wait } from 'node:timers/promises';
import { AIRCRAFT_SNAPSHOT_MAX_AGE_MS, type TrafficCoverageArea, type TrafficFeed, type TrafficRecord, type TrafficSource } from '../shared/tracking.ts';
import type { openDatabase } from './database.ts';
const position={lat:z.number().finite().min(-90).max(90),lon:z.number().finite().min(-180).max(180)};
const aircraft=z.object({hex:z.string().regex(/^[a-f0-9]{6}$/i),flight:z.string(),lat:position.lat,lon:position.lon,seen_pos:z.number().finite().nonnegative(),dbFlags:z.number().optional(),alt_baro:z.union([z.number(),z.string()]).optional(),gs:z.number().optional(),track:z.number().optional(),t:z.string().optional(),r:z.string().optional()});
const vessel=z.object({mmsi:z.number().int(),shipType:z.number(),name:z.string(),callSign:z.string(),destination:z.string(),timestamp:z.number()});
const vesselPosition=z.object({geometry:z.object({type:z.literal('Point'),coordinates:z.tuple([position.lon,position.lat])}),properties:z.object({mmsi:z.number().int(),timestampExternal:z.number().finite(),sog:z.number(),cog:z.number(),heading:z.number().optional(),navStat:z.number()})});
const norwegianVessel=z.object({
 geometry:z.object({type:z.literal('LineString'),coordinates:z.array(z.unknown()).min(1)}),
 properties:z.object({mmsi:z.number().int().min(100000000).max(999999999),ship_type:z.number().int().min(60).max(89),ship_name:z.string().nullish(),
  date_time_utc:z.string(),speed:z.number(),cog:z.number(),true_heading:z.number(),status:z.number(),imo:z.number().optional(),callsign:z.string().nullish(),destination:z.string().nullish()}),
});
const maritimeCoordinates=z.tuple([position.lon,position.lat]);
const fintrafficUrl='https://meri.digitraffic.fi/api/ais/v1/';
const norwegianAisUrl='https://kystdatahuset.kystverket.no/ws/api/ais/realtime/geojson';
const norwegianLicense='https://data.norge.no/nlod/en/2.0';
// This is a deliberately limited public-airline view. Provider-flagged military
// records and unmatched/private callsigns are omitted rather than classified.
const restrictedAircraftFlags = 1 | 4 | 8; // Military, PIA and LADD in readsb.
const airlinePrefixes=new Set('BAW FIN SAS DLH KLM AFR UAL AAL DAL SWA RYR RUK EZY EJU EZS WZZ WUK WMT THY QTR UAE ETD CPA JAL ANA IGO AIC AIX AKJ SEJ SIA UPS FDX ACA WJA QFA JST ANZ VIR EIN IBE IBB TAP LOT AUA SWR BEL VLG VOE AEE PGT GIA MAS CES CCA CSN KAL AAR EVA CAL THA VOZ JBU ASA FFT NKS SKW ENY RPA TOM TVF BEE LOG EXS TUI TOM TFL BCS GTI CKK FPO CLX BOX CWC ABW KZR SVA FDB GFA OMA JZR KAC MEA MSR ETH RAM KQA SAA TAM GLO AZU AVA CMP LAN LPE ARG AMX VOI VIV PAL CEB HVN VJC AXM XAX TGW SJO SFJ APJ CRK'.split(' '));
const aviationRegions = [
 { name:'Bengaluru', lat:13.2, lon:77.71 }, { name:'Delhi', lat:28.56, lon:77.1 },
 { name:'Mumbai', lat:19.09, lon:72.87 },
 { name:'Frankfurt', lat:50.03, lon:8.57 }, { name:'New York', lat:40.64, lon:-73.78 },
 { name:'Mexico City', lat:19.44, lon:-99.07 },
 { name:'São Paulo', lat:-23.43, lon:-46.47 }, { name:'Johannesburg', lat:-26.13, lon:28.23 },
 { name:'Dubai', lat:25.25, lon:55.36 }, { name:'Singapore', lat:1.36, lon:103.99 },
 { name:'Tokyo', lat:35.55, lon:139.78 },
 { name:'Sydney', lat:-33.94, lon:151.17 },
];
const iso=(value:number)=>Number.isFinite(value)&&value>0&&value<8.64e15?new Date(value).toISOString():null;
function finite(value:number|undefined,max=Infinity){return value!==undefined&&Number.isFinite(value)&&value>=0&&value<max?value:null;}
function recent(value:string,maxAge:number,now=Date.now()){
 const time=Date.parse(value);
 return Number.isFinite(time)&&time>now-maxAge&&time<=now+300000;
}
function newest(records:TrafficRecord[]){
 const byId=new Map<string,TrafficRecord>();
 for(const record of records){const previous=byId.get(record.id);if(!previous||record.observedAt>previous.observedAt)byId.set(record.id,record);}
 return [...byId.values()].sort((a,b)=>b.observedAt.localeCompare(a.observedAt));
}
const navigationStatus:Record<number,string>={0:'Under way using engine',1:'At anchor',5:'Moored'};
class SourceResponseError extends Error {
 constructor(status:number,readonly retryAt:number){super(`Source returned HTTP ${status}`);}
}
function retryTime(value:string|null){
 if(!value)return 0;
 const time=/^\d+$/.test(value)?Date.now()+Number(value)*1000:Date.parse(value);
 return Number.isFinite(time)?time:0;
}
export function createTrafficProviders(db:ReturnType<typeof openDatabase>,request:typeof fetch){
 const pending=new Map<string,Promise<TrafficFeed>>();const failures=new Map<string,{until:number;feed:TrafficFeed}>();
 let worldRequest: Promise<TrafficFeed> | undefined;
 let vesselMetadata: Promise<z.infer<typeof vessel>[]> | undefined;
 async function json(url:string,timeoutMs=12000){const response=await request(url,{signal:AbortSignal.timeout(timeoutMs),redirect:'error',headers:{'User-Agent':'OMNIS-local-research/0.1','Digitraffic-User':'OMNIS-local-research/0.1',Accept:'application/json'}});if(!response.ok)throw new SourceResponseError(response.status,retryTime(response.headers.get('retry-after')));const body=await response.text();if(body.length>12_000_000)throw Error('Source response too large');return JSON.parse(body) as unknown;}
 async function run(key:string,provider:string,sourceUrl:string,licenseUrl:string,coverage:string,operation:()=>Promise<{records:TrafficRecord[];generatedAt:string|null}>,refreshSeconds=30):Promise<TrafficFeed>{
  const cacheKey='traffic:'+key;
  const retainAircraft=provider==='adsb.lol';
  const cached=db.cached(cacheKey) as TrafficFeed|null;
  const capturedAt=cached?.retrievedAt;
  if(cached&&capturedAt&&recent(capturedAt,refreshSeconds*1000))return {...cached,cached:true};
  function withLastAircraftSnapshot(feed:TrafficFeed):TrafficFeed {
   if(!retainAircraft||!cached||!capturedAt||!recent(capturedAt,AIRCRAFT_SNAPSHOT_MAX_AGE_MS))return feed;
   const records=cached.records.filter(record=>recent(record.observedAt,AIRCRAFT_SNAPSHOT_MAX_AGE_MS));
   return records.length ? {...feed,lastAircraftSnapshot:{capturedAt,records}} : feed;
  }
  const failed=failures.get(key);
  if(failed&&failed.until>Date.now())return withLastAircraftSnapshot(failed.feed);
  const running=pending.get(key);if(running)return running;
  const promise=(async()=>{
   try {
    const value=await operation();
    const feed:TrafficFeed={...value,status:'OK',provider,sourceUrl,licenseUrl,coverage,retrievedAt:new Date().toISOString(),cached:false,refreshSeconds};
    db.cache(cacheKey,feed,retainAircraft?AIRCRAFT_SNAPSHOT_MAX_AGE_MS/1000:refreshSeconds);
    failures.delete(key);
    return feed;
   }catch(error){
    const feed:TrafficFeed={status:'OFFLINE',provider,sourceUrl,licenseUrl,coverage,retrievedAt:null,generatedAt:null,records:[],cached:false,refreshSeconds,error:error instanceof Error?error.message:'Provider unavailable'};
    const retryAt=error instanceof SourceResponseError?error.retryAt:0;
    failures.set(key,{until:Math.max(Date.now()+60000,retryAt),feed});
    return withLastAircraftSnapshot(feed);
   }finally{pending.delete(key);}
  })();
  pending.set(key,promise);
  return promise;
 }
 function aviation(lat:number,lon:number,radius=100){
  const sourceUrl=`https://api.adsb.lol/v2/point/${lat.toFixed(4)}/${lon.toFixed(4)}/${radius}`;
  return run('air-v2:'+lat.toFixed(4)+':'+lon.toFixed(4)+':'+radius,'adsb.lol',sourceUrl,'https://www.adsb.lol/docs/privacy-license','Recent airline reports within the search area. Coverage depends on local receivers.',async()=>{
   const data=z.object({now:z.number().finite(),ac:z.array(z.unknown())}).parse(await json(sourceUrl,8000));const records:TrafficRecord[]=[];
   for(const value of data.ac){const parsed=aircraft.safeParse(value);if(!parsed.success)continue;const row=parsed.data,name=row.flight.trim().toUpperCase();if(!/^[A-Z]{3}[0-9][A-Z0-9]{0,4}$/.test(name)||!airlinePrefixes.has(name.slice(0,3))||((row.dbFlags??0)&restrictedAircraftFlags)!==0||row.seen_pos>120)continue;
    const observedAt=iso(data.now-row.seen_pos*1000);if(!observedAt||Date.now()-Date.parse(observedAt)>120000||Date.parse(observedAt)>Date.now()+300000)continue;
    records.push({id:'aircraft:'+row.hex.toLowerCase(),kind:'aircraft',name,lat:row.lat,lon:row.lon,observedAt,provider:'adsb.lol',sourceUrl,speedKnots:finite(row.gs),heading:finite(row.track,360),altitudeFeet:typeof row.alt_baro==='number'&&Number.isFinite(row.alt_baro)?row.alt_baro:null,type:row.t||'Unknown',details:{'Transponder ID':row.hex,'Reported registration':row.r||'Unknown','On ground':row.alt_baro==='ground'?'Yes':'Not established','Position time':'Derived from source poll time and position age','Route':'Not supplied by this source'}});
   }return {records,generatedAt:iso(data.now)};
  });
 }
 async function sampleAviation(): Promise<TrafficFeed> {
  const samples: {area:TrafficCoverageArea;feed:TrafficFeed}[]=[];
  // Space batches so opening the world view does not send all point requests at once.
  const batchSize=3,batchIntervalMs=3000;
  for (let index = 0; index < aviationRegions.length; index += batchSize) {
   const startedAt=Date.now();
   samples.push(...await Promise.all(aviationRegions.slice(index, index + batchSize).map(async region => {
    const radius=250,feed=await aviation(region.lat,region.lon,radius);
    return {area:{...region,radius,status:feed.status,reportCount:feed.records.length,retrievedAt:feed.retrievedAt},feed};
   })));
   if(index+batchSize<aviationRegions.length)await wait(Math.max(0,batchIntervalMs-(Date.now()-startedAt)));
  }
  const missed=samples.filter(({area})=>area.status!=='OK').map(({area})=>area.name);
  const status = missed.length === aviationRegions.length ? 'OFFLINE' : missed.length ? 'PARTIAL' : 'OK';
  const feed: TrafficFeed = {
   status, provider:'adsb.lol', sourceUrl:'https://www.adsb.lol/docs/open-data/api',
   licenseUrl:'https://www.adsb.lol/docs/privacy-license',
   coverage:`Airline reports within 250 nautical miles of ${aviationRegions.length} sampled areas. Open a sample or search nearby airspace. Receivers vary by area.`,
   retrievedAt:status==='OFFLINE'?null:new Date().toISOString(),
   generatedAt:samples.map(({feed})=>feed.generatedAt??'').sort().at(-1)||null,
   records:newest(samples.flatMap(({feed})=>feed.records).filter(record=>recent(record.observedAt,120000))),
   areas:samples.map(({area})=>area),
   cached:false, refreshSeconds:90, error:missed.length?`Unavailable areas: ${missed.sort().join(', ')}`:undefined,
  };
  db.cache('traffic:world-v3',feed,85);
  return feed;
 }
 function aviationWorld() {
  const cached = db.cached('traffic:world-v3') as TrafficFeed | null;
  if (cached) return Promise.resolve({...cached,cached:true,records:cached.records.filter(record=>recent(record.observedAt,120000))});
  worldRequest ??= sampleAviation().finally(()=>{worldRequest=undefined;});
  return worldRequest;
 }
 function fintrafficMetadata(){
  const cached=db.cached('traffic:fintraffic:metadata') as z.infer<typeof vessel>[]|null;
  if(cached)return Promise.resolve(cached);
  vesselMetadata??=json(fintrafficUrl+'vessels').then(raw=>{
   const metadata=z.array(z.unknown()).parse(raw).flatMap(value=>{const parsed=vessel.safeParse(value);return parsed.success?[parsed.data]:[];});
   db.cache('traffic:fintraffic:metadata',metadata,3600);
   return metadata;
  }).finally(()=>{vesselMetadata=undefined;});
  return vesselMetadata;
 }
 function fintraffic(area?:{lat:number;lon:number;radius:number}){
  const query=area?`latitude=${area.lat.toFixed(4)}&longitude=${area.lon.toFixed(4)}&radius=${area.radius}&`:'';
  const sourceUrl=fintrafficUrl+'locations?'+query+'from='+(Date.now()-300000);
  return run('sea-v2:'+query,'Fintraffic Digitraffic',sourceUrl,'https://www.digitraffic.fi/en/terms-of-service/','Fintraffic AIS coverage is mainly Finnish and Baltic waters. Passenger, cargo and tanker reports only; this is not worldwide AIS coverage.',async()=>{
   const [metadata,raw]=await Promise.all([fintrafficMetadata(),json(sourceUrl)]);
   const byMmsi=new Map(metadata.map(value=>[value.mmsi,value]));
   const data=z.object({dataUpdatedTime:z.string(),features:z.array(z.unknown())}).parse(raw);const records:TrafficRecord[]=[];
   for(const value of data.features){const parsed=vesselPosition.safeParse(value);if(!parsed.success)continue;const row=parsed.data,info=byMmsi.get(row.properties.mmsi);if(!info||info.shipType<60||info.shipType>89)continue;
    const observedAt=iso(row.properties.timestampExternal);if(!observedAt||Date.now()-Date.parse(observedAt)>300000||Date.parse(observedAt)>Date.now()+300000)continue;
    const [lon,lat]=row.geometry.coordinates,type=info.shipType>=80?'Tanker':info.shipType>=70?'Cargo':'Passenger';
    records.push({id:'vessel:'+row.properties.mmsi,kind:'vessel',name:info.name.trim()||'Vessel '+info.mmsi,lat,lon,observedAt,provider:'Fintraffic Digitraffic',sourceUrl,speedKnots:finite(row.properties.sog,102.3),heading:finite(row.properties.heading,360)??finite(row.properties.cog,360),altitudeFeet:null,type,details:{MMSI:String(info.mmsi),'Call sign':info.callSign||'Unknown','Reported destination':info.destination||'Unknown','Navigation status':navigationStatus[row.properties.navStat]||'Other / unknown','Metadata updated':iso(info.timestamp)||'Unknown','Position timestamp':'Source location-record time'}});
   }return {records:newest(records).slice(0,area?250:1000),generatedAt:iso(Date.parse(data.dataUpdatedTime))};
  },area?30:60);
 }
 function norway(){
  const sourceUrl=norwegianAisUrl+'?timeStamp='+encodeURIComponent(new Date(Date.now()-300000).toISOString());
  return run('sea:norway','Norwegian Coastal Administration',sourceUrl,norwegianLicense,'Public AIS received around Norway, Svalbard and Jan Mayen.',async()=>{
   const data=z.object({type:z.literal('FeatureCollection'),features:z.array(z.unknown())}).parse(await json(sourceUrl));
   const records:TrafficRecord[]=[];
   const now=Date.now();
   for(const value of data.features){
    const parsed=norwegianVessel.safeParse(value);
    if(!parsed.success)continue;
    const {properties:row,geometry}=parsed.data;
    // The public GeoJSON line ends at the latest position. Only that endpoint is displayed.
    const point=maritimeCoordinates.safeParse(geometry.coordinates.at(-1));
    const timestamp=/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?$/.test(row.date_time_utc)?row.date_time_utc+'Z':row.date_time_utc;
    if(!point.success||!recent(timestamp,300000,now))continue;
    const [lon,lat]=point.data,observedAt=new Date(timestamp).toISOString();
    records.push({id:'vessel:'+row.mmsi,kind:'vessel',name:row.ship_name?.trim()||'Vessel '+row.mmsi,
     lat,lon,observedAt,provider:'Norwegian Coastal Administration',sourceUrl,speedKnots:finite(row.speed,102.3),heading:finite(row.true_heading,360)??finite(row.cog,360),
     altitudeFeet:null,type:row.ship_type>=80?'Tanker':row.ship_type>=70?'Cargo':'Passenger',details:{MMSI:String(row.mmsi),
      'Call sign':row.callsign?.trim()||'Unknown',IMO:row.imo?String(row.imo):'Unknown','Reported destination':row.destination?.trim()||'Unknown',
      'Navigation status':navigationStatus[row.status]||'Other / unknown','Position timestamp':'Provider date_time_utc'}});
   }
   const latest=newest(records);
   return {records:latest.slice(0,2000),generatedAt:latest[0]?.observedAt??null};
  },60);
 }
 async function maritimeOverview(stream:TrafficFeed&{connection:string;receivedCount:number}){
  const regional=await Promise.all([fintraffic(),norway()]);
  const connected=stream.connection!=='not configured';
  const active=connected?[...regional,stream]:regional;
  const sources:TrafficSource[]=[...regional,stream].map(({provider,sourceUrl,licenseUrl,status,records,retrievedAt},index)=>({
   provider,sourceUrl,licenseUrl,status:index===2&&!connected?'NOT_CONNECTED':status,
   reportCount:records.filter(record=>recent(record.observedAt,300000)).length,retrievedAt,
  }));
  const available=active.filter(feed=>feed.status!=='OFFLINE');
  const status=available.length===0?'OFFLINE':active.every(feed=>feed.status==='OK')?'OK':'PARTIAL';
  return {
   ...stream,status,provider:'Commercial AIS overview',sourceUrl:'https://www.digitraffic.fi/en/marine-traffic/',
   licenseUrl:'https://www.digitraffic.fi/en/terms-of-service/',sources,
   coverage:'Public ship reports from Finnish, Baltic and Norwegian waters. Connect AISStream for wider receiver coverage. Passenger, cargo and tanker reports expire after five minutes.',
   records:newest(active.flatMap(feed=>feed.records).filter(record=>recent(record.observedAt,300000))).slice(0,3000),
   retrievedAt:available.map(feed=>feed.retrievedAt??'').sort().at(-1)||null,
   generatedAt:available.map(feed=>feed.generatedAt??'').sort().at(-1)||null,
   error:status==='OK'?undefined:'Some AIS sources could not be reached. Check source coverage.',
   cached:active.every(feed=>feed.cached),refreshSeconds:connected?15:60,
  } satisfies TrafficFeed;
 }
 return {aviation,aviationWorld,maritime:(lat:number,lon:number,radius=200)=>fintraffic({lat,lon,radius}),maritimeOverview};
}
