import { useEffect, useMemo, useState } from 'react';
import { ExternalLink, Gauge } from 'lucide-react';
import { distanceKm } from '../../shared/model';
import { currentRoadStations, fintrafficRoadSource, roadFlow, roadFlowStyles, roadStationEndpoint, type RoadConditionsFeed, type RoadStation } from '../../shared/road-conditions';
import type { MapView } from '../Globe';

export function useRoadConditions(enabled:boolean) {
  const [feed,setFeed]=useState<RoadConditionsFeed|null>(null);
  const [loading,setLoading]=useState(false);
  const [error,setError]=useState('');
  const [now,setNow]=useState(Date.now());
  useEffect(()=>{
    if(!enabled)return;
    const controller=new AbortController();
    let pending=false;
    let timer:number|undefined;
    async function refresh(){
      if(pending||document.hidden||controller.signal.aborted)return;
      window.clearTimeout(timer);
      pending=true;
      setNow(Date.now());
      setLoading(true);
      try{
        const response=await fetch('/api/road-traffic/stations',{signal:AbortSignal.any([controller.signal,AbortSignal.timeout(17000)])});
        if(!response.ok)throw Error();
        const value:RoadConditionsFeed=await response.json();
        if(!controller.signal.aborted){setFeed(value);setError('');}
      }catch{if(!controller.signal.aborted)setError('Road conditions could not be refreshed.');}
      finally{
        pending=false;
        if(!controller.signal.aborted){
          setLoading(false);
          if(!document.hidden)timer=window.setTimeout(refresh,60000);
        }
      }
    }
    function visibility(){
      if(document.hidden)window.clearTimeout(timer);
      else void refresh();
    }
    document.addEventListener('visibilitychange',visibility);
    const expiry=window.setInterval(()=>setNow(Date.now()),15000);
    void refresh();
    return()=>{
      controller.abort();
      window.clearTimeout(timer);
      window.clearInterval(expiry);
      document.removeEventListener('visibilitychange',visibility);
    };
  },[enabled]);
  const stations=useMemo(()=>enabled?currentRoadStations(feed?.stations??[],now):[],[enabled,feed,now]);
  return {feed,stations,loading,error};
}

type PanelProps={
  data:ReturnType<typeof useRoadConditions>;
  view:MapView|null;
  selectedId:number|null;
  onSelect:(id:number|null)=>void;
  onCoverage:()=>void;
};
const time=(stamp:string)=>new Date(stamp).toLocaleTimeString('en-GB',{timeZone:'UTC',hour:'2-digit',minute:'2-digit',second:'2-digit'})+' UTC';

function StationReadings({station}:{station:RoadStation}){
  const flow=roadFlowStyles[roadFlow(station.readings)];
  return <>
    <h3>{station.name}</h3>
    <div className="road-station-flow"><i style={{background:flow.color}}/>{flow.label}</div>
    {station.readings.map(reading=><dl className="road-reading" key={reading.direction}>
      <div><dt>Direction {reading.direction}</dt><dd>{reading.speedKmh} km/h</dd></div>
      {reading.freeFlowPercent!==null&&<div><dt>Of free-flow speed</dt><dd>{reading.freeFlowPercent}%</dd></div>}
      {reading.vehiclesPerHour!==null&&<div><dt>Estimated hourly rate</dt><dd>{reading.vehiclesPerHour.toLocaleString('en-GB')} vehicles</dd></div>}
      <div><dt>Measured</dt><dd>{time(reading.observedAt)}</dd></div>
    </dl>)}
    <a href={roadStationEndpoint+'/'+station.id+'/data'} target="_blank" rel="noreferrer">Original station data <ExternalLink size={11}/></a>
  </>;
}

export function RoadConditionsPanel({data,view,selectedId,onSelect,onCoverage}:PanelProps){
  const {feed,stations,loading,error}=data;
  const selected=stations.find(station=>station.id===selectedId);
  const nearby=useMemo(()=>{
    if(!view)return [];
    return stations.map(station=>({station,km:distanceKm(view,station)})).filter(item=>item.km<=80)
      .sort((a,b)=>a.km-b.km).slice(0,8);
  },[stations,view]);
  const issue=error||feed?.error||(feed?.status==='STALE'?'Source updates are delayed.':'');
  return <aside className="public-road-conditions" aria-label="Road conditions" data-road-stations={stations.length}>
    <header><Gauge size={16}/><h2>Road conditions</h2><span>FINLAND</span></header>
    {selectedId!==null?<><button className="road-back" onClick={()=>onSelect(null)}>Back to map readings</button>
      {selected?<StationReadings station={selected}/>:<p role="status">This station has no recent reading.</p>}
    </>:<>
      <p role="status">{loading&&!feed?'Reading Fintraffic stations…':stations.length?stations.length.toLocaleString('en-GB')+' stations with recent readings':'No recent station readings.'}</p>
      <div className="public-road-key">{Object.values(roadFlowStyles).map(flow=><span key={flow.label}><i style={{background:flow.color}}/>{flow.label}</span>)}</div>
      <p>Five-minute averages at measured points. The color uses the lowest share of free-flow speed.</p>
      {nearby.length?<label>Inspect a nearby station<select aria-label="Inspect a nearby station" value="" onChange={e=>onSelect(Number(e.target.value))}>
        <option value="" disabled>Choose a station</option>
        {nearby.map(({station,km})=><option key={station.id} value={station.id}>{station.name} · {km.toFixed(1)} km</option>)}
      </select></label>:<button className="road-back" onClick={onCoverage}>View Finnish stations</button>}
    </>}
    {issue&&<p role="status" className="road-status">{issue}</p>}
    <footer><a href={fintrafficRoadSource} target="_blank" rel="noreferrer">Fintraffic Digitraffic <ExternalLink size={11}/></a>{feed?.generatedAt&&<span>Feed {time(feed.generatedAt)}</span>}</footer>
  </aside>;
}
