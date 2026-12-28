import { useEffect, useState } from 'react';
import { Plane, Ship, RefreshCw, ExternalLink } from 'lucide-react';
import type { Location } from '../../shared/model';
import { AIRCRAFT_SNAPSHOT_MAX_AGE_MS, type TrafficFeed, type TrafficKind, type TrafficRecord } from '../../shared/tracking';
import type { useWorldAviation } from './useWorldAviation';
import { EmptyState } from './Chrome';
import { AircraftPreview } from './AircraftPreview';
import { FlightRouteDetails } from './FlightRouteDetails';
import { airlineCode, AirlineControls, type AirlineSelection } from './AirlineDirectory';

type ExplorerProps = {
  kind: TrafficKind;
  location: Location;
  onExplore: (location: Location) => void;
  onSelect: (record: TrafficRecord) => void;
  onRecords: (kind: TrafficKind, records: TrafficRecord[]) => void;
  world: ReturnType<typeof useWorldAviation>;
  hiddenAircraft: ReadonlySet<string>;
  layerVisible: boolean;
  onToggleLayer: () => void;
  now: number;
  airline: AirlineSelection;
  scope: 'world'|'nearby';
  onScopeChange: (scope:'world'|'nearby')=>void;
  openConnections:()=>void;
};

const utcTime = (time: string) => new Date(time).toLocaleTimeString('en-GB',{timeZone:'UTC'})+' UTC';
function matchesFilter(record:TrafficRecord,airline:AirlineSelection['code'],term:string){
  return (!airline||airlineCode(record)===airline)&&(record.name+' '+record.type).toLowerCase().includes(term);
}

export function TrafficExplorer({kind,location,onExplore,onSelect,onRecords,world,hiddenAircraft,layerVisible,onToggleLayer,now,airline,scope,onScopeChange,openConnections}:ExplorerProps){
  const aircraft=kind==='aircraft';
  const [nearby,setNearby]=useState<{url:string;feed:TrafficFeed}|null>(null);
  const [loading,setLoading]=useState(false);
  const [error,setError]=useState('');
  const [refresh,setRefresh]=useState(0);
  const [radius,setRadius]=useState(aircraft?100:200);
  const [query,setQuery]=useState('');
  const [automatic,setAutomatic]=useState(true);
  const [limit,setLimit]=useState(45);
  const nearbyUrl='/api/'+(aircraft?'aviation':'maritime')+'?lat='+location.lat+'&lon='+location.lon+'&radius='+radius;

  useEffect(()=>{
    if(scope!=='nearby')return;
    const abort=new AbortController();
    setLoading(true);
    fetch(nearbyUrl,{signal:AbortSignal.any([abort.signal,AbortSignal.timeout(17000)])}).then(async response=>{
      if(!response.ok)throw Error('Source request failed');
      return response.json() as Promise<TrafficFeed>;
    }).then(value=>{
      if(abort.signal.aborted)return;
      setNearby({url:nearbyUrl,feed:value});
      setError('');
      onRecords(kind,value.records);
    }).catch(()=>{
      if(!abort.signal.aborted)setError('The nearby source could not be reached.');
    }).finally(()=>{if(!abort.signal.aborted)setLoading(false);});
    return()=>abort.abort();
  },[kind,nearbyUrl,onRecords,refresh,scope]);

  useEffect(()=>{
    if(!automatic||scope!=='nearby')return;
    const timer=setInterval(()=>{if(!document.hidden)setRefresh(value=>value+1);},30000);
    return()=>clearInterval(timer);
  },[automatic,scope]);

  const globe=scope==='world';
  const feed=globe?world.feed:nearby?.url===nearbyUrl?nearby.feed:null;
  const busy=globe?world.loading:loading;
  const issue=(globe?world.error:error)||feed?.error;
  const term=query.trim().toLowerCase();
  const currentReports=(feed?.records??[]).filter(record=>now-Date.parse(record.observedAt)<(aircraft?120000:300000));
  const records=currentReports.filter(record=>matchesFilter(record,aircraft?airline.code:'',term));
  const snapshot=aircraft&&!globe&&feed?.status==='OFFLINE'?feed.lastAircraftSnapshot:undefined;
  const lastReports=(snapshot?.records??[]).filter(record=>now-Date.parse(record.observedAt)<AIRCRAFT_SNAPSHOT_MAX_AGE_MS
    &&matchesFilter(record,airline.code,term));
  const showingSnapshot=!!snapshot&&lastReports.length>0;
  const displayRecords=showingSnapshot?lastReports:records;
  const quickLocations=aircraft?[
    {name:'London Heathrow area',lat:51.47,lon:-.45,label:'Explore Heathrow airspace'},
    {name:'Bengaluru, India',lat:13.2,lon:77.71,label:'Explore Bengaluru airspace'},
    {name:'New Delhi, India',lat:28.56,lon:77.1,label:'Explore Delhi airspace'},
    {name:'Mumbai, India',lat:19.09,lon:72.87,label:'Explore Mumbai airspace'},
  ]:[{name:'Helsinki, Finland',lat:60.1699,lon:24.9384,label:'Explore Helsinki waters'}];

  return <div className="traffic-explorer">
    <div className="traffic-scope" role="group" aria-label={aircraft?'Aviation coverage':'Maritime coverage'}>
      <button aria-pressed={globe} onClick={()=>{onScopeChange('world');setLimit(45);}}>{aircraft?'World sample':'Ship overview'}</button>
      <button aria-pressed={!globe} onClick={()=>{onScopeChange('nearby');setLimit(45);}}>Nearby</button>
      <button aria-pressed={layerVisible} onClick={onToggleLayer}>{layerVisible?'Hide '+(aircraft?'aircraft':'vessel')+' layer':'Show '+(aircraft?'aircraft':'vessel')+' layer'}</button>
    </div>
    {!aircraft&&globe&&<button className="secondary-action" onClick={openConnections}>Connect AISStream</button>}
    {aircraft&&<AirlineControls selection={airline} reports={currentReports}/>}
    {!globe&&<>
      <div className="traffic-toolbar">
        <select aria-label="Traffic search radius" value={radius} onChange={e=>setRadius(Number(e.target.value))}>
          {[50,100,200,250].map(value=><option key={value} value={value}>{value} {aircraft?'nautical miles':'km'}</option>)}
        </select>
        <button aria-label="Refresh traffic reports" title="Refresh traffic reports" onClick={()=>setRefresh(value=>value+1)}><RefreshCw size={15} className={busy?'spin':''}/></button>
      </div>
      <label className="traffic-auto"><input type="checkbox" checked={automatic} onChange={e=>setAutomatic(e.target.checked)}/>Refresh every 30 seconds while visible</label>
    </>}
    <p className="source-note">{!globe&&<><strong>{location.name}</strong> · {location.lat.toFixed(4)}°, {location.lon.toFixed(4)}°<br/></>}{feed?.coverage||(aircraft?'Airline reports depend on local receivers.':globe?'Checking public ship reports from Finnish, Baltic and Norwegian waters.':'Fintraffic AIS covers mainly Finnish and Baltic waters.')}</p>
    {globe&&feed?.areas&&<details className="traffic-coverage">
      <summary>{feed.areas.filter(area=>area.status==='OK').length} / {feed.areas.length} sample areas responding</summary>
      {feed.areas.map(area=><button key={area.name} onClick={()=>{
        setRadius(area.radius);setLimit(45);onScopeChange('nearby');onExplore({name:area.name+' airspace',lat:area.lat,lon:area.lon,source:'Aviation sample area'});
      }}><strong>{area.name}</strong><span>{area.status==='OK'?area.reportCount+' reports at last check':'Unavailable'}</span></button>)}
    </details>}
    {globe&&feed?.sources&&<details className="traffic-coverage" open>
      <summary>Vessel sources</summary>
      {feed.sources.map(source=><div key={source.provider}>
        <a href={source.licenseUrl} target="_blank" rel="noreferrer">{source.provider} <ExternalLink size={11}/></a>
        <small>{source.status==='NOT_CONNECTED'?'Optional connection':source.status==='OK'?source.reportCount+' recent reports':source.status==='PARTIAL'?'Connecting or recovering':'Unavailable'}</small>
      </div>)}
    </details>}
    <div className="traffic-quick">{quickLocations.map(({name,lat,lon,label})=><button key={name} onClick={()=>{
      onScopeChange('nearby');setLimit(45);onExplore({name,lat,lon,source:aircraft?'Aviation reference viewpoint':'Fintraffic coverage reference'});
    }}>{label}</button>)}</div>
    <input className="traffic-search" aria-label="Search traffic reports" placeholder={aircraft?'Filter airline callsigns':'Filter vessels'} value={query} onChange={e=>{setQuery(e.target.value);setLimit(45);}}/>
    <div className="traffic-status" role="status">
      {busy?'Reading source reports…':issue&&(!feed||feed.status==='OFFLINE')?'Source unavailable':records.length+' recent reports'}
      {feed?.retrievedAt&&<small>Retrieved {utcTime(feed.retrievedAt)}</small>}
    </div>
    {issue&&<p className="source-note">{issue}</p>}
    {showingSnapshot&&<p className="traffic-snapshot-note" role="note">Showing the last aircraft snapshot for this search, captured {utcTime(snapshot.capturedAt)}. These positions are historical and are hidden from the live map.</p>}
    {busy&&!feed?<div className="loading-state">Connecting to provider…</div>:!displayRecords.length?
      <EmptyState title={aircraft&&(feed?.status==='OFFLINE'||(!feed&&issue))?'Aircraft reports unavailable':globe&&!layerVisible?'Traffic layer is hidden':'No matching recent reports'}>{aircraft&&(feed?.status==='OFFLINE'||(!feed&&issue))?'The globe and news desk are still available. Refresh this search to check the source again.':globe?aircraft?'Check the layer or search nearby airspace.':'Check vessel sources and filters. Receiver coverage varies by area.':'Try a different location, radius or filter.'}</EmptyState>:
      <div className="traffic-records">{displayRecords.slice(0,limit).map(record=><button className="traffic-record" key={record.id} onClick={()=>onSelect(record)}>
        {aircraft?<Plane size={17}/>:<Ship size={17}/>}
        <span><strong>{record.name}</strong><small>{record.type} · {record.speedKnots===null?'Speed unknown':record.speedKnots.toFixed(1)+' knots'}</small>
          <small>{utcTime(record.observedAt)}{showingSnapshot?' · Historical':hiddenAircraft.has(record.id)?' · Hidden on map':''}</small></span>
      </button>)}{displayRecords.length>limit&&<button className="secondary-action" onClick={()=>setLimit(old=>old+45)}>Show more reports</button>}</div>}
    {feed&&!feed.sources&&<footer><a href={feed.sourceUrl} target="_blank" rel="noreferrer">{feed.provider} <ExternalLink size={11}/></a><br/>
      <a href={feed.licenseUrl} target="_blank" rel="noreferrer">{aircraft?'ODbL 1.0 attribution':feed.provider==='AISStream'?'Provider documentation':'CC BY 4.0 attribution'}</a> · Reported positions
    </footer>}
  </div>;
}

export function TrafficDetails({record,hidden,onToggle,airlineName,onAirline}:{record:TrafficRecord;hidden:boolean;onToggle:()=>void;airlineName?:string;onAirline:()=>void}){
  const aircraft=record.kind==='aircraft';
  return <>
    <span className="freshness-tag">SELECTED SOURCE REPORT</span>
    {aircraft&&<>
      <button className="secondary-action" onClick={onAirline}>View airline · {airlineName??airlineCode(record)}</button>
      <button className="secondary-action" aria-pressed={hidden} onClick={onToggle}>{hidden?'Show this aircraft on map':'Hide this aircraft from map'}</button>
      <FlightRouteDetails record={record}/>
      <AircraftPreview key={record.id} type={record.type}/>
    </>}
    <dl className="detail-list">
      <div><dt>Provider</dt><dd>{record.provider}</dd></div>
      <div><dt>Reported position</dt><dd>{record.lat.toFixed(4)}°, {record.lon.toFixed(4)}°</dd></div>
      <div><dt>Report time</dt><dd>{new Date(record.observedAt).toLocaleString('en-GB',{timeZone:'UTC'})} UTC</dd></div>
      <div><dt>Type</dt><dd>{record.type}</dd></div>
      <div><dt>Speed</dt><dd>{record.speedKnots===null?'Unknown':record.speedKnots.toFixed(1)+' knots'}</dd></div>
      <div><dt>Heading</dt><dd>{record.heading===null?'Unknown':record.heading.toFixed(0)+'°'}</dd></div>
      {aircraft&&<div><dt>Altitude</dt><dd>{record.altitudeFeet===null?'Unknown':record.altitudeFeet.toLocaleString('en-GB')+' feet'}</dd></div>}
      {Object.entries(record.details).filter(([name])=>!aircraft||name!=='Route').map(([name,value])=><div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}
    </dl>
    <p className="context-caveat">This view preserves the selected report. Select a newer position to update it.</p>
    <a className="text-action" href={record.sourceUrl} target="_blank" rel="noreferrer">Open position source <ExternalLink size={14}/></a>
  </>;
}
