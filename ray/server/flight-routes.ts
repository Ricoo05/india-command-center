import { z } from 'zod';
import type { FlightRoute } from '../shared/tracking.ts';
import type { openDatabase } from './database.ts';

const airport = z.object({
  name: z.string().min(1).max(180),
  icao: z.string().regex(/^[A-Z0-9]{4}$/),
  iata: z.string().regex(/^[A-Z0-9]{3}$/).nullish(),
  location: z.string().max(160).nullish(),
  lat: z.number().finite().min(-90).max(90),
  lon: z.number().finite().min(-180).max(180),
});
const standingRoute = z.object({ callsign: z.string(), _airports: z.array(airport).min(2).max(8) });
export const flightCallsign = /^[A-Z]{3}[0-9][A-Z0-9]{0,4}$/;

export function createFlightRoutes(db: ReturnType<typeof openDatabase>, request: typeof fetch) {
  const pending = new Map<string, Promise<{ route: FlightRoute | null }>>();
  async function read(callsign: string) {
    const sourceUrl = `https://vrs-standing-data.adsb.lol/routes/${callsign.slice(0,2)}/${callsign}.json`;
    const response = await request(sourceUrl,{signal:AbortSignal.timeout(8000),redirect:'error',headers:{Accept:'application/json'}});
    if (response.status===404) return {route:null};
    if (!response.ok) throw Error('Flight route source unavailable');
    const raw = await response.text();
    if (raw.length > 32000) throw Error('Flight route response too large');
    const match = standingRoute.safeParse(JSON.parse(raw));
    if (!match.success || match.data.callsign!==callsign) return {route:null};
    const route: FlightRoute = {
      callsign, sourceUrl,
      airports:match.data._airports.map(value=>({name:value.name,icao:value.icao,iata:value.iata??undefined,city:value.location??'',lat:value.lat,lon:value.lon})),
    };
    return {route};
  }
  return function route(callsign: string) {
    if (!flightCallsign.test(callsign)) throw Error('Invalid airline callsign');
    const key = 'standing-route:'+callsign;
    const cached = db.cached(key) as { route: FlightRoute | null } | null;
    if (cached) return Promise.resolve(cached);
    const active = pending.get(key);
    if (active) return active;
    const work = read(callsign).then(value=>{db.cache(key,value,value.route?1800:300);return value;}).finally(()=>pending.delete(key));
    pending.set(key,work);
    return work;
  };
}
