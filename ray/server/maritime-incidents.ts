import { z } from 'zod';
import { downloadIncidentData } from './incidents.ts';
import type { IncidentReport } from '../shared/incidents.ts';

const source='https://intelmap.watch/api/piracy/';
const geometry=z.object({type:z.literal('Point'),coordinates:z.tuple([z.number().min(-180).max(180),z.number().min(-90).max(90)])});
const row=z.object({
  id:z.string().regex(/^recaap-[a-f0-9]{12,40}$/),geometry,
  properties:z.object({
    provider:z.literal('ReCAAP ISC'),date:z.iso.date(),timestamp:z.iso.datetime({offset:true}).nullish(),
    incidentType:z.string().min(1).max(100),area:z.string().max(160),
    reference:z.string().max(100),sourceUrl:z.literal('https://portal.recaap.org/OpenMap'),
  }),
});
type MaritimeResult={status:'OK'|'OFFLINE';retrievedAt:string|null;reports:IncidentReport[]};

export function createMaritimeIncidents(request:typeof fetch) {
  let cached:MaritimeResult|undefined;
  let nextPoll=0;
  let pending:Promise<MaritimeResult>|undefined;
  async function refresh():Promise<MaritimeResult> {
    try {
      const response=await downloadIncidentData(source,request,1_000_000,{'User-Agent':'OMNIS/0.1 Public incident monitor'});
      const data=z.object({type:z.literal('FeatureCollection'),features:z.array(z.unknown()).max(2000),generatedAt:z.iso.datetime({offset:true})}).parse(JSON.parse(response.toString('utf8')));
      const now=Date.now(), indexed=Date.parse(data.generatedAt);
      if (indexed>now+5*60_000||now-indexed>24*60*60_000) throw Error('Maritime feed is out of date');
      const reports:IncidentReport[]=[];
      const ids=new Set<string>();
      for (const feature of data.features) {
        const parsed=row.safeParse(feature);
        if (!parsed.success) continue;
        const {id,geometry:{coordinates:[lon,lat]},properties}=parsed.data;
        const day=Date.parse(properties.date);
        if (ids.has(id)||day>now||now-day>7*24*60*60_000) continue;
        const occurrence=properties.timestamp?Date.parse(properties.timestamp):NaN;
        ids.add(id);
        reports.push({
          id,category:'maritime',countryCode:'',lat,lon,precision:'reported',
          place:properties.area||'Maritime incident',eventDay:properties.date,
          indexedAt:new Date(indexed).toISOString(),publisher:properties.provider,sourceUrl:properties.sourceUrl,
          code:properties.incidentType+(properties.reference?' · '+properties.reference:''),
          ...(Number.isFinite(occurrence)&&occurrence<=now?{occurredAt:new Date(occurrence).toISOString()}:{}),
        });
      }
      return {status:'OK',retrievedAt:new Date().toISOString(),reports};
    } catch {
      return {status:'OFFLINE',retrievedAt:null,reports:[]};
    }
  }
  return async function maritimeIncidents() {
    if (cached&&Date.now()<nextPoll) return cached;
    if (pending) return pending;
    pending=refresh();
    try {
      cached=await pending;
      nextPoll=Date.now()+(cached.status==='OK'?300_000:600_000);
      return cached;
    } finally {pending=undefined;}
  };
}
