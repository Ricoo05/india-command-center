import { useEffect, useMemo, useState } from 'react';
import { ExternalLink } from 'lucide-react';
import type { TrafficRecord } from '../../shared/tracking';

type AirlineDirectory = {
  sourceUrl: string;
  sourceDate: string;
  airlines: Record<string, [name: string, iata?: string]>;
};

const officialSources: Record<string, {label:string;url:string}[]> = {
  AIC: [
    {label:'Air India profile and fleet',url:'https://www.airindia.com/in/en/about-us.html'},
    {label:'Official flight status',url:'https://www.airindia.com/in/en/manage/flight-status.html'},
  ],
  IGO: [
    {label:'IndiGo aircraft and routes',url:'https://www.goindigo.in/travel-information/en/aircraft-and-routes.html'},
    {label:'Official flight status',url:'https://www.goindigo.in/check-flight-status.html'},
  ],
  BAW: [
    {label:'British Airways fleet',url:'https://www.britishairways.com/content/en/gb/information/about-ba/fleet-facts'},
    {label:'Official flight status',url:'https://www.britishairways.com/travel/flightstatus/public/search/'},
  ],
};

export const airlineCode = (record: TrafficRecord) => record.name.slice(0,3);

export function useAirlineDirectory(enabled: boolean) {
  const [catalog,setCatalog]=useState<AirlineDirectory|null>(null);
  const [error,setError]=useState(false);
  useEffect(()=>{
    if(!enabled||catalog)return;
    const abort=new AbortController();
    setError(false);
    fetch('/aviation/airlines.json',{signal:abort.signal}).then(async response=>{
      if(!response.ok)throw Error('Airline directory unavailable');
      const value: AirlineDirectory=await response.json();
      if(!abort.signal.aborted)setCatalog(value);
    }).catch(()=>{if(!abort.signal.aborted)setError(true);});
    return()=>abort.abort();
  },[enabled,catalog]);
  return {catalog,error};
}

export type AirlineSelection = {
  directory: ReturnType<typeof useAirlineDirectory>;
  code: string;
  onSelect: (code:string)=>void;
  onlyOnGlobe: boolean;
  onGlobeFilter: (enabled:boolean)=>void;
};

export function AirlineControls({selection,reports}:{selection:AirlineSelection;reports:TrafficRecord[]}) {
  const {directory:{catalog,error},code,onSelect,onlyOnGlobe,onGlobeFilter}=selection;
  const [query,setQuery]=useState('');
  const observed=useMemo(()=>{
    const counts=new Map<string,number>();
    for(const report of reports){
      const operator=airlineCode(report);
      counts.set(operator,(counts.get(operator)??0)+1);
    }
    return counts;
  },[reports]);
  const text=query.trim().toLowerCase();
  const codes=[...new Set([...Object.keys(catalog?.airlines??{}),...observed.keys(),...(code?[code]:[])])]
    .filter(candidate=>candidate===code||!text||
      [candidate,...(catalog?.airlines[candidate]??[])].some(value=>value?.toLowerCase().includes(text)))
    .sort((a,b)=>a===code?-1:b===code?1:
      (catalog?.airlines[a]?.[0]??a).localeCompare(catalog?.airlines[b]?.[0]??b,'en'));
  const types=new Map<string,number>();
  for(const report of reports){
    if(airlineCode(report)!==code)continue;
    types.set(report.type,(types.get(report.type)??0)+1);
  }
  const airline=catalog?.airlines[code];
  const title=airline?.[0]??code;
  return <section className="airline-controls" aria-label="Airline directory">
    <label>Find an airline
      <input aria-label="Find an airline" placeholder="Name or code" value={query} onChange={e=>setQuery(e.target.value)}/>
    </label>
    <label>Airline
      <select aria-label="Select airline" value={code} onChange={e=>{onSelect(e.target.value);setQuery('');}}>
        <option value="">All airlines</option>
        {codes.map(operator=><option key={operator} value={operator}>
          {catalog?.airlines[operator]?.[0]??'Operator'} ({operator}){observed.has(operator)?' · '+observed.get(operator):''}
        </option>)}
      </select>
    </label>
    {text&&!codes.some(candidate=>candidate!==code)&&!code&&<p>No airline matches that name or code.</p>}
    {error&&<p role="status">Airline names are unavailable. You can still select a reported code.</p>}
    {code&&<div className="airline-profile">
      <h2>{title}</h2>
      <dl className="detail-list">
        <div><dt>ICAO callsign prefix</dt><dd>{code}</dd></div>
        <div><dt>IATA airline code</dt><dd>{airline?.[1]??'Unavailable'}</dd></div>
        <div><dt>Recent aircraft in this view</dt><dd>{observed.get(code)??0}</dd></div>
      </dl>
      {!!types.size&&<ul className="airline-types" aria-label="Observed aircraft types">{[...types].sort((a,b)=>b[1]-a[1]).map(([type,count])=><li key={type}>{type} <b>{count}</b></li>)}</ul>}
      <p>Counts use recent position reports in the selected area. Codeshare, lease and operating details can differ.</p>
      <label className="airline-globe-filter">
        <input type="checkbox" checked={onlyOnGlobe} onChange={e=>onGlobeFilter(e.target.checked)}/>
        Show only this airline on the globe
      </label>
      <div className="airline-sources">
        {officialSources[code]?.map(({label,url})=><a key={url} href={url} target="_blank" rel="noreferrer">{label} <ExternalLink size={12}/></a>)}
        {airline&&catalog&&<a href={catalog.sourceUrl} target="_blank" rel="noreferrer">Airline directory · {catalog.sourceDate.slice(0,10)} <ExternalLink size={12}/></a>}
      </div>
    </div>}
  </section>;
}
