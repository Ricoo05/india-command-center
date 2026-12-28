import { useEffect, useState } from 'react';
import { ExternalLink } from 'lucide-react';
import { distanceKm } from '../../shared/model';
import type { FlightAirport, FlightRoute, TrafficRecord } from '../../shared/tracking';

function estimate(record: TrafficRecord, route: FlightRoute) {
  if(route.airports.length!==2||!record.speedKnots||record.speedKnots<120||
    record.altitudeFeet===null||record.altitudeFeet<1500||
    Date.now()-Date.parse(record.observedAt)>120000)return null;
  const [from,to]=route.airports;
  const remaining=distanceKm(record,to);
  if(distanceKm(from,record)+remaining>distanceKm(from,to)+250)return null;
  const hours=remaining/(record.speedKnots*1.852);
  if(hours>15)return null;
  const timestamp=Date.parse(record.observedAt)+hours*3600000;
  return timestamp>Date.now()?new Date(timestamp):null;
}

const airportLabel = (airport:FlightAirport) => `${airport.name} (${airport.iata||airport.icao})${airport.city?', '+airport.city:''}`;

export function FlightRouteDetails({record}:{record:TrafficRecord}) {
  const [result,setResult]=useState<{callsign:string;route:FlightRoute|null;offline:boolean}|null>(null);
  useEffect(()=>{
    const controller=new AbortController();
    fetch('/api/aviation/route?callsign='+encodeURIComponent(record.name),{
      signal:AbortSignal.any([controller.signal,AbortSignal.timeout(10000)]),
    }).then(async response=>{
      if(!response.ok)throw Error('Route source unavailable');
      const {route}:{route:FlightRoute|null}=await response.json();
      if(!controller.signal.aborted)setResult({callsign:record.name,route,offline:false});
    }).catch(()=>{if(!controller.signal.aborted)setResult({callsign:record.name,route:null,offline:true});});
    return()=>controller.abort();
  },[record.name]);
  const current=result?.callsign===record.name?result:null;
  const route=current?.route;
  const arrival=route?estimate(record,route):null;
  return <section className="flight-route" aria-label="Flight route">
    <h2>Flight route</h2>
    {!current?<p role="status">Checking route by callsign…</p>:current.offline?
      <p role="status">Route source unavailable. Destination and arrival time are unknown.</p>:!route?
      <p role="status">No route match. Destination and arrival time are unknown.</p>:<>
      <dl className="detail-list">
        <div><dt>Likely departure</dt><dd>{airportLabel(route.airports[0])}</dd></div>
        {route.airports.length>2&&<div><dt>Listed stops</dt><dd>{route.airports.slice(1,-1).map(a=>a.iata||a.icao).join(', ')}</dd></div>}
        <div><dt>Likely destination</dt><dd>{airportLabel(route.airports[route.airports.length-1])}</dd></div>
        <div><dt>Estimated arrival</dt><dd>{arrival?arrival.toLocaleString('en-GB',{timeZone:'UTC',dateStyle:'medium',timeStyle:'short'})+' UTC':'Unknown'}</dd></div>
      </dl>
      <p>Route matched by callsign. The active route may differ. Arrival is estimated from the last position and speed when possible. Scheduled and actual arrival times are unavailable.</p>
      <a className="text-action" href={route.sourceUrl} target="_blank" rel="noreferrer">Virtual Radar Server route <ExternalLink size={12}/></a>
    </>}
  </section>;
}
