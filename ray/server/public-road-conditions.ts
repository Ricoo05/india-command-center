import { z } from 'zod';
import { currentRoadStations, freshRoadReading, roadStationEndpoint, type RoadConditionsFeed, type RoadReading, type RoadStation } from '../shared/road-conditions.ts';

const timestamp=z.iso.datetime({offset:true});
const sensor=z.object({id:z.number().int(),stationId:z.number().int(),value:z.number().finite(),measuredTime:timestamp});
const stationMetadata=z.object({
  geometry:z.object({type:z.literal('Point'),coordinates:z.tuple([z.number().min(-180).max(180),z.number().min(-90).max(90)]).rest(z.number())}),
  properties:z.object({id:z.number().int().positive(),name:z.string().trim().max(160),collectionStatus:z.literal('GATHERING')}),
});
const directionSensors=[
  {direction:1,speed:5122,ratio:5158,volume:5116},
  {direction:2,speed:5125,ratio:5161,volume:5119},
] as const;
const sensorIds=new Set<number>(directionSensors.flatMap(ids=>[ids.speed,ids.ratio,ids.volume]));

export function createPublicRoadConditions(request:typeof fetch=fetch){
  let catalog:{stations:Map<number,Omit<RoadStation,'readings'>>;expires:number}|undefined;
  let last:RoadConditionsFeed|undefined;
  let nextRequestAt=0;
  let pending:Promise<RoadConditionsFeed>|undefined;

  async function fetchJson(url:string):Promise<unknown>{
    const response=await request(url,{
      headers:{Accept:'application/json','Digitraffic-User':'OMNIS-local-research/0.1'},
      signal:AbortSignal.timeout(12000),redirect:'error',
    });
    if(!response.ok)throw Error('Fintraffic returned HTTP '+response.status+'.');
    if(Number(response.headers.get('content-length'))>5_000_000)throw Error('Fintraffic response exceeds the size limit.');
    const body=await response.text();
    if(body.length>5_000_000)throw Error('Fintraffic response exceeds the size limit.');
    return JSON.parse(body);
  }

  async function loadCatalog(){
    if(catalog&&catalog.expires>Date.now())return catalog.stations;
    const data=z.object({type:z.literal('FeatureCollection'),features:z.array(z.unknown()).max(1500)}).parse(await fetchJson(roadStationEndpoint));
    const stations=new Map<number,Omit<RoadStation,'readings'>>();
    for(const feature of data.features){
      const parsed=stationMetadata.safeParse(feature);
      if(!parsed.success)continue;
      const {properties:{id,name},geometry:{coordinates:[lon,lat]}}=parsed.data;
      stations.set(id,{id,name:name.replace(/_/g,' ')||'Station '+id,lat,lon});
    }
    if(!stations.size)throw Error('Fintraffic station locations are unavailable.');
    catalog={stations,expires:Date.now()+60*60_000};
    return stations;
  }

  async function refresh():Promise<RoadConditionsFeed>{
    const [locations,raw]=await Promise.all([loadCatalog(),fetchJson(roadStationEndpoint+'/data')]);
    const data=z.object({dataUpdatedTime:timestamp,stations:z.array(z.unknown()).max(1500)}).parse(raw);
    const rowSchema=z.object({id:z.number().int().positive(),sensorValues:z.array(z.unknown()).max(160)});
    const stations=new Map<number,RoadStation>();
    const now=Date.now();
    for(const value of data.stations){
      const row=rowSchema.safeParse(value);
      if(!row.success)continue;
      const location=locations.get(row.data.id);
      if(!location)continue;
      const sensors=new Map<number,z.infer<typeof sensor>>();
      for(const rawSensor of row.data.sensorValues){
        const parsed=sensor.safeParse(rawSensor);
        if(!parsed.success)continue;
        const reading=parsed.data;
        if(!sensorIds.has(reading.id)||reading.stationId!==location.id||!freshRoadReading(reading.measuredTime,now))continue;
        const previous=sensors.get(reading.id);
        if(!previous||Date.parse(reading.measuredTime)>Date.parse(previous.measuredTime))sensors.set(reading.id,reading);
      }
      const readings:RoadReading[]=[];
      for(const ids of directionSensors){
        const speed=sensors.get(ids.speed);
        if(!speed||speed.value<=0||speed.value>250)continue;
        const measured=Date.parse(speed.measuredTime);
        const related=(id:number,max:number)=>{
          const sample=sensors.get(id);
          return sample&&sample.value>=0&&sample.value<=max&&Math.abs(Date.parse(sample.measuredTime)-measured)<=60000?sample.value:null;
        };
        readings.push({
          direction:ids.direction,speedKmh:speed.value,freeFlowPercent:related(ids.ratio,400),
          vehiclesPerHour:related(ids.volume,30000),observedAt:new Date(measured).toISOString(),
        });
      }
      if(readings.length)stations.set(location.id,{...location,readings});
    }
    return {
      status:freshRoadReading(data.dataUpdatedTime,now)?'OK':'STALE',
      stations:[...stations.values()],generatedAt:data.dataUpdatedTime,retrievedAt:new Date(now).toISOString(),
    };
  }

  return function conditions():Promise<RoadConditionsFeed>{
    if(pending)return pending;
    if(last&&Date.now()<nextRequestAt)return Promise.resolve({...last,stations:currentRoadStations(last.stations)});
    pending=refresh().catch((error:unknown):RoadConditionsFeed=>({
      status:last?.retrievedAt?'STALE':'OFFLINE',stations:currentRoadStations(last?.stations??[]),
      generatedAt:last?.generatedAt??null,retrievedAt:last?.retrievedAt??null,
      error:error instanceof Error&&error.message.startsWith('Fintraffic')?error.message:'Fintraffic could not be refreshed.',
    })).then(feed=>{
      last=feed;
      nextRequestAt=Date.now()+60000;
      return feed;
    }).finally(()=>{pending=undefined;});
    return pending;
  };
}
