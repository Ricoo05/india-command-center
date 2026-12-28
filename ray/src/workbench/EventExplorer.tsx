import { useEffect, useRef, useState } from 'react';
import { Search, ExternalLink, Leaf, RefreshCw } from 'lucide-react';
import type { Feed, Location, Observation } from '../../shared/model';
import { distanceKm } from '../../shared/model';
import { EmptyState } from './Chrome';
type Kind='all'|'earthquake'|'environment';
export function EventExplorer({observations,location,hours,onSelect,initialKind='earthquake',environment,environmentLoading=false,onEnvironmentRequest,onRefresh}:{observations:Observation[];location:Location;hours:number;onSelect:(event:Observation)=>void;initialKind?:Kind;environment?:Feed;environmentLoading?:boolean;onEnvironmentRequest?:()=>void;onRefresh?:()=>void}) {
 const [query,setQuery]=useState(''),[regional,setRegional]=useState(false),[magnitude,setMagnitude]=useState(0),[offset,setOffset]=useState(0),[kind,setKind]=useState<Kind>(initialKind),[category,setCategory]=useState('all');
 const scroll=useRef<HTMLDivElement>(null);
 function reset(){setOffset(0);if(scroll.current)scroll.current.scrollTop=0;}
 useEffect(()=>{setKind(initialKind);setCategory('all');setMagnitude(0);setOffset(0);if(scroll.current)scroll.current.scrollTop=0;},[initialKind]);
 const categories=[...new Set(observations.map(e=>e.category||'Earthquakes'))].sort();
 const records=observations.filter(e=>{
  const isEnvironment=e.kind==='environment',age=Date.now()-Date.parse(e.observedAt);
  return age>=-300000&&age<=(isEnvironment?168:hours)*3600000&&(kind==='all'||(kind==='environment')===isEnvironment)&&e.title.toLowerCase().includes(query.toLowerCase())&&(!regional||distanceKm(location,e)<1000)&&(category==='all'||(e.category||'Earthquakes')===category)&&(magnitude===0||(!isEnvironment&&(e.magnitude??0)>=magnitude));
 }).sort((a,b)=>Date.parse(b.observedAt)-Date.parse(a.observedAt));
 const start=Math.min(Math.max(0,records.length-1),Math.max(0,Math.floor(offset/76)-2)),visible=records.slice(start,start+12);
 return <div className="event-explorer">
  <div className="explorer-filters"><label className="filter-search"><Search size={15}/><input aria-label="Search event observations" placeholder="Search observations" value={query} onChange={e=>{setQuery(e.target.value);reset();}}/></label>
   <select aria-label="Event source filter" value={kind} onChange={e=>{const value=e.target.value as Kind;setKind(value);setCategory('all');setMagnitude(0);reset();if(value!=='earthquake')onEnvironmentRequest?.();}}><option value="all">All sources</option><option value="earthquake">USGS earthquakes</option><option value="environment">NASA natural events</option></select>
   <select aria-label="Event category filter" value={category} onChange={e=>{setCategory(e.target.value);reset();}}><option value="all">All categories</option>{categories.map(value=><option key={value}>{value}</option>)}</select>
   <select aria-label="Geographic event filter" value={String(regional)} onChange={e=>{setRegional(e.target.value==='true');reset();}}><option value="false">Worldwide</option><option value="true">Within 1,000 km</option></select>
   <select aria-label="Earthquake magnitude filter" value={magnitude} disabled={kind==='environment'} onChange={e=>{setMagnitude(Number(e.target.value));reset();}}><option value={0}>All magnitudes</option><option value={4}>M4+</option><option value={5}>M5+</option></select>
   {onRefresh&&<button aria-label="Refresh event sources" title="Refresh event sources" onClick={onRefresh}><RefreshCw size={15}/></button>}
  </div>
  <div className="explorer-count">{records.length} observations · USGS: past {hours} hours available · NASA EONET: open events from past 7 days{environmentLoading?' · Reading NASA catalog…':environment?.status==='OFFLINE'&&kind!=='earthquake'?' · NASA source unavailable':''}</div>
  {environment?.error&&kind!=='earthquake'&&<p className="event-source-error" role="status">{environment.error} · Available sources remain selectable.</p>}
  <div ref={scroll} className="virtual-events" onScroll={e=>setOffset(e.currentTarget.scrollTop)}>{records.length?<div style={{height:records.length*76,position:'relative'}}>{visible.map((event,index)=><div className="observation-row" style={{position:'absolute',top:(start+index)*76,left:0,right:0}} key={event.id}><span className={'event-magnitude '+(event.kind==='environment'?'natural-event':'')}>{event.kind==='environment'?<Leaf size={16}/>:event.magnitude?.toFixed(1)||'—'}</span><button onClick={()=>onSelect(event)}><strong>{event.title}</strong><small>{event.provider||'USGS'} · {event.category||'Earthquake'} · {new Date(event.observedAt).toLocaleString('en-GB',{timeZone:'UTC'})} UTC</small></button><a title="Inspect original source" aria-label={'Original source for '+event.title} href={event.sourceUrl} target="_blank" rel="noreferrer"><ExternalLink size={15}/></a></div>)}</div>:environmentLoading&&kind!=='earthquake'?<div className="loading-state" role="status">Reading NASA's natural-event catalog…</div>:<EmptyState title="No matching observations">Change the source, category, geographic, time or magnitude filter. Earthquake times cover the past day; NASA locations are approximate catalog reports.</EmptyState>}</div>
 </div>;
}
