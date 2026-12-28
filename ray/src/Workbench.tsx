import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { PencilRuler, Globe2, Search, Video, Satellite, Radio, Plane, Ship, Leaf, FolderSearch, Library, Sparkles, Bookmark, Settings, PanelLeftClose, PanelLeftOpen, PanelRightOpen, Pin, X, Clock3, Command, Bell, RotateCcw, ChevronDown, ChevronUp, Crosshair, ExternalLink, FilePenLine, Moon, Layers, List } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { Globe, type MapView } from './Globe';
import {cameraPoseSchema,freeMapModeSchema,type CameraPose} from '../shared/viewpoint';
import { Comparison } from './Comparison';
import { CameraExplorer } from './workbench/CameraExplorer';
import { EventExplorer } from './workbench/EventExplorer';
import { IncidentDesk, IncidentDetails, initialIncidentFilters, matchesIncident, useIncidents } from './workbench/IncidentDesk';
import { incidentCategories, type IncidentReport } from '../shared/incidents';
import { AppFullscreenButton, Dialog, EmptyState, FullscreenButton, Recover, ResizeHandle } from './workbench/Chrome';
import { distanceKm, englishLocation, freshness, locationSchema, parseCoordinates, type Feed, type Location, type Observation } from '../shared/model';
import type { EvidenceReference } from '../shared/investigation';
import type { PublicCamera } from '../shared/camera';
import type { TrafficKind, TrafficRecord } from '../shared/tracking';
import { TrafficExplorer, TrafficDetails } from './workbench/TrafficExplorer';
import { ProviderConnections, useConnections } from './workbench/ProviderConnections';
import { UpdateAlertToast } from './workbench/UpdateWatches';
import { GlobalUpdates, useGlobalUpdates } from './workbench/GlobalUpdates';
import { publisherTimestampLabel, type SourceUpdate } from '../shared/updates';
import type { Brief } from '../shared/brief';
import { airlineCode, useAirlineDirectory } from './workbench/AirlineDirectory';
import { useWorldAviation } from './workbench/useWorldAviation';
import { useWorldMaritime } from './workbench/useWorldMaritime';
import { Analyst } from './workbench/Analyst';
import { ResearchBackup } from './workbench/ResearchBackup';
import type { ImageryMetadata } from '../shared/imagery';
import { CategoryRail } from './workbench/CategoryRail';
import { MapToolbar } from './workbench/MapToolbar';
import { useWeatherLayer } from './workbench/WeatherLayer';
import { CommandPalette } from './workbench/CommandPalette';
import { useAnnotations } from './workbench/useAnnotations';
import { RoadConditionsPanel, useRoadConditions } from './workbench/RoadConditions';
import { finlandRoadView } from '../shared/road-conditions';
import { errorText } from './error-text';
const MapTools=lazy(()=>import('./workbench/MapTools').then(module=>({default:module.MapTools})));
const BriefComposer=lazy(()=>import('./workbench/BriefComposer').then(module=>({default:module.BriefComposer})));
const InvestigationWorkspace=lazy(()=>import('./Investigations').then(module=>({default:module.Investigations})));
type Layout={expanded:boolean;inspector:boolean;drawer:string|null;leftWidth:number;rightWidth:number;pinned:boolean;timeline:boolean;events:boolean};
const defaultLayout:Layout={expanded:false,inspector:true,drawer:null,leftWidth:320,rightWidth:280,pinned:false,timeline:false,events:false};
const home:Location={name:'India',lat:21.5,lon:79.0,source:'Orbital viewpoint · WGS84'};
const emptyFeed:Feed={status:'OFFLINE',source:'USGS',observations:[],retrievedAt:null,generatedAt:null,cached:false};
const modules:{name:string;icon:LucideIcon;key:string}[]=[{name:'Globe Explorer',icon:Globe2,key:'globe'},{name:'Map Tools',icon:PencilRuler,key:'maptools'},{name:'Public Cameras',icon:Video,key:'cameras'},{name:'Satellite Imagery',icon:Satellite,key:'imagery'},{name:'Global Events',icon:Radio,key:'events'},{name:'Global Updates',icon:Radio,key:'updates'},{name:'Incident Reports',icon:Radio,key:'reports'},{name:'Aviation',icon:Plane,key:'aviation'},{name:'Maritime',icon:Ship,key:'maritime'},{name:'Environment',icon:Leaf,key:'environment'},{name:'Investigations',icon:FolderSearch,key:'investigations'},{name:'Evidence Library',icon:Library,key:'evidence'},{name:'AI Analyst',icon:Sparkles,key:'ai'},{name:'Research Briefs',icon:FilePenLine,key:'briefs'},{name:'Saved Locations',icon:Bookmark,key:'saved'}];
async function api<T>(url:string,options?:RequestInit):Promise<T>{const r=await fetch(url,{...options,headers:{'Content-Type':'application/json',...options?.headers},signal:options?.signal||AbortSignal.timeout(20000)});if(!r.ok){const data=await r.json().catch(()=>({})) as {error?:string};throw Error(data.error||`Request failed (${r.status})`);}return r.status===204?undefined as T:r.json() as Promise<T>;}
function storedLocation(){try{const value=locationSchema.safeParse(JSON.parse(localStorage.getItem('omnis.location')||'null'));return value.success?englishLocation(value.data):home;}catch{return home;}}
function storedLayout():Layout{try{const value=JSON.parse(localStorage.getItem('omnis.v2.layout')||'{}') as Partial<Layout>;const desktop=typeof window==='undefined'||window.innerWidth>=1100;return {...defaultLayout,...value,inspector:typeof value.inspector==='boolean'?value.inspector:desktop,leftWidth:Math.max(280,Math.min(520,Number(value.leftWidth)||320)),rightWidth:Math.max(280,Math.min(520,Number(value.rightWidth)||280))};}catch{return {...defaultLayout,inspector:typeof window==='undefined'||window.innerWidth>=1100};}}
function storedCamera():CameraPose|undefined{try{const value=cameraPoseSchema.safeParse(JSON.parse(localStorage.getItem('omnis.camera.v1')||'null'));return value.success?value.data:undefined;}catch{return undefined;}}
function storedMapStyle(){try{const value=JSON.parse(localStorage.getItem('omnis.map.style.v1')||'{}'),mode=freeMapModeSchema.safeParse(value.mode);return {mode:mode.success?mode.data:'Satellite',terrain:value.terrain===true,buildings:value.buildings===true};}catch{return {mode:'Satellite',terrain:false,buildings:false};}}
function storedNightOps(){try{return localStorage.getItem('omnis.nightops.v1')==='true';}catch{return false;}}
function Clock(){const [now,setNow]=useState(new Date());useEffect(()=>{const timer=setInterval(()=>setNow(new Date()),1000);return()=>clearInterval(timer);},[]);return <span className="command-clock"><small>UTC</small>{now.toISOString().slice(11,19)}</span>;}
function utc(iso:string|null|undefined){return iso&&Number.isFinite(Date.parse(iso))?new Date(iso).toLocaleString('en-GB',{timeZone:'UTC'})+' UTC':'Unavailable';}
function istShort(iso:string|null|undefined){return iso&&Number.isFinite(Date.parse(iso))?new Date(iso).toLocaleString('en-IN',{timeZone:'Asia/Kolkata',day:'2-digit',month:'short',hour:'2-digit',minute:'2-digit',hour12:false})+' IST':'—';}
function istClock(iso:string|null|undefined){return iso&&Number.isFinite(Date.parse(iso))?new Date(iso).toLocaleString('en-IN',{timeZone:'Asia/Kolkata',hour:'2-digit',minute:'2-digit',hour12:false})+' IST':'—';}
function updateDateText(record:SourceUpdate){return record.publisherDate?record.publisherDate+' · Date only':istShort(record.publishedAt);}

type ActivityItem={key:string;at:number;stamp:string;role:string;roleClass:string;publisher:string;text:string;kind:'update'|'incident'|'event';update?:SourceUpdate;incident?:IncidentReport;event?:Observation};

export function Workbench(){
 const connections=useConnections();
 const [initialPose]=useState(storedCamera),[initialStyle]=useState(storedMapStyle);
 const [nightOps,setNightOps]=useState(storedNightOps);
 const weatherLayer=useWeatherLayer();
 const globalUpdates=useGlobalUpdates();
 const annotationTools=useAnnotations();
 const setDrawing=annotationTools.setDrawing;
 const incidentFeed=useIncidents();
 const [incidentFilters,setIncidentFilters]=useState(initialIncidentFilters);
 const [showIncidents,setShowIncidents]=useState(localStorage.getItem('omnis.incidents.visible')!=='false');
 const [selectedIncident,setSelectedIncident]=useState<IncidentReport|null>(null);
 const [selectedUpdate,setSelectedUpdate]=useState<SourceUpdate|null>(null);
 const [briefIncident,setBriefIncident]=useState<IncidentReport|null>(null);
 const [startingDraft,setStartingDraft]=useState<Brief|undefined>();
 const [focusedReport,setFocusedReport]=useState<SourceUpdate|undefined>();
 const [queueTab,setQueueTab]=useState<'updates'|'leads'|'maritime'>('updates');
 const [leftDrawerOpen,setLeftDrawerOpen]=useState(false),drawerToggle=useRef<HTMLButtonElement>(null);
 function closeDrawer(){setLeftDrawerOpen(false);drawerToggle.current?.focus();}
 const [activityCollapsed,setActivityCollapsed]=useState(false);
 const filteredIncidents=useMemo(()=>incidentFeed.feed.reports.filter(report=>matchesIncident(report,incidentFilters)),[incidentFeed.feed.reports,incidentFilters]);
 useEffect(()=>{localStorage.setItem('omnis.incidents.visible',String(showIncidents));},[showIncidents]);
 const mapIncidents=useMemo(()=>filteredIncidents.filter(report=>report.category==='maritime'),[filteredIncidents]);
 const leadIncidents=useMemo(()=>filteredIncidents.filter(report=>report.category!=='maritime'),[filteredIncidents]);
 const [location,setLocation]=useState<Location>(storedLocation);const [layout,setLayout]=useState<Layout>(storedLayout);const [feed,setFeed]=useState<Feed>(emptyFeed);const [imagery,setImagery]=useState<ImageryMetadata>({status:'OFFLINE'});const [loading,setLoading]=useState(true);const [query,setQuery]=useState('');const [results,setResults]=useState<Location[]>([]);const [searching,setSearching]=useState(false);const [error,setError]=useState('');const [notice,setNotice]=useState('');const [dialog,setDialog]=useState<string|null>(null);const [bookmarks,setBookmarks]=useState<Location[]>([]);const [active,setActive]=useState('globe');const [mode,setMode]=useState(initialStyle.mode);const [showMap,setShowMap]=useState(localStorage.getItem('omnis.map.visible')!=='false');const [showEvents,setShowEvents]=useState(localStorage.getItem('omnis.events.visible')!=='false');const [layers,setLayers]=useState(false);const [hours,setHours]=useState(24);const [command,setCommand]=useState({name:'',seq:0});const [selectedEvent,setSelectedEvent]=useState<Observation|null>(null);const [inspectorTab,setInspectorTab]=useState('Details');const [context,setContext]=useState<{x:number;y:number}|null>(null);
 const prevModeRef=useRef<string>(initialStyle.mode==='Night'?'Satellite':initialStyle.mode);
 useEffect(()=>{if(nightOps)document.documentElement.dataset.night='true';else delete document.documentElement.dataset.night;try{localStorage.setItem('omnis.nightops.v1',String(nightOps));}catch{/* Ignore storage failure. */}},[nightOps]);
 function toggleNightOps(){setNightOps(old=>{const next=!old;if(next){if(mode!=='Night')prevModeRef.current=mode;setMode('Night');}else{setMode(prevModeRef.current&&prevModeRef.current!=='Night'?prevModeRef.current:'Satellite');}return next;});}
 const [cameraResearch,setCameraResearch]=useState<{reference:EvidenceReference;location:Location}|null>(null);
 const [terrainEnabled,setTerrainEnabled]=useState(initialStyle.terrain);
 const [buildingsEnabled,setBuildingsEnabled]=useState(initialStyle.buildings);
 const [ultraDetail,setUltraDetail]=useState(true);
 const [roadTraffic,setRoadTraffic]=useState(false);
 const [publicRoadTraffic,setPublicRoadTraffic]=useState(false);
 const [ruthlessUrl,setRuthlessUrl]=useState<string|null>(null);
 const [pilotUrl,setPilotUrl]=useState<string|null>(null);
 useEffect(()=>{void fetch('/api/command-center').then(response=>response.json()).then(value=>{setRuthlessUrl(value.ruthless);setPilotUrl(value.pilot);}).catch(()=>{/* The link stays hidden. */});},[]);
 const [roadStationId,setRoadStationId]=useState<number|null>(null);
 const roadConditions=useRoadConditions(publicRoadTraffic&&mode!=='Google 3D');
 const [mapView,setMapView]=useState<MapView|null>(null);
 const handleMapView=useCallback((value:MapView|null)=>{setMapView(value);if(value)try{localStorage.setItem('omnis.camera.v1',JSON.stringify(value.camera));}catch{/* Continue drawing if local storage is unavailable. */}},[]);
 useEffect(()=>{localStorage.setItem('omnis.map.style.v1',JSON.stringify({mode:freeMapModeSchema.safeParse(mode).success?mode:'Satellite',terrain:terrainEnabled,buildings:buildingsEnabled}));},[mode,terrainEnabled,buildingsEnabled]);
 function changeMapMode(next:string){if(next==='Google 3D'&&!connections.configured('google')){setDialog('Map connections');return;}setMode(next);}
 const [trafficScope,setTrafficScope]=useState<'world'|'nearby'>('world');
 const [cameraMarkers,setCameraMarkers]=useState<PublicCamera[]>([]),[focusedCamera,setFocusedCamera]=useState<PublicCamera|null>(null);
 const [environmentFeed,setEnvironmentFeed]=useState<Feed>({...emptyFeed,source:'NASA EONET'}),[environmentRequested,setEnvironmentRequested]=useState(true),[environmentLoading,setEnvironmentLoading]=useState(false),[eventKind,setEventKind]=useState<'all'|'earthquake'|'environment'>('earthquake');
 const [showNaturalEvents,setShowNaturalEvents]=useState(localStorage.getItem('omnis.natural.visible')!=='false'),[showCameras,setShowCameras]=useState(localStorage.getItem('omnis.cameras.visible')!=='false');
 const [showAircraft,setShowAircraft]=useState(true),[showVessels,setShowVessels]=useState(true);
 const worldAviation=useWorldAviation(showAircraft);
 const [maritimeScope,setMaritimeScope]=useState<'world'|'nearby'>('world');
 const aisStreamConfigured=connections.configured('aisstream');
 const worldMaritime=useWorldMaritime(showVessels,aisStreamConfigured);
 const vesselStatus=worldMaritime.feed?.status==='OK'||worldMaritime.feed?.status==='PARTIAL'
  ?worldMaritime.feed.sources?.some(source=>source.provider==='AISStream'&&source.status==='OK')?'Public AIS + AISStream':'Regional public AIS'
  :worldMaritime.loading?'Checking AIS sources':worldMaritime.error||worldMaritime.feed?.status==='OFFLINE'?'AIS unavailable':'Regional public AIS';
 const [hiddenAircraft,setHiddenAircraft]=useState<Set<string>>(()=>new Set());
 function toggleAircraft(id:string){setHiddenAircraft(previous=>{const next=new Set(previous);if(next.has(id))next.delete(id);else next.add(id);return next;});}
 const [trafficTime,setTrafficTime]=useState(Date.now());
 useEffect(()=>{const timer=setInterval(()=>{if(!document.hidden)setTrafficTime(Date.now());},15000);return()=>clearInterval(timer);},[]);
 const [trafficRecords,setTrafficRecords]=useState<Record<TrafficKind,TrafficRecord[]>>({aircraft:[],vessel:[]}),[selectedTraffic,setSelectedTraffic]=useState<TrafficRecord|null>(null),[trafficLocation,setTrafficLocation]=useState<Location>(storedLocation);
 const [selectedAirline,setSelectedAirline]=useState('');
 const [onlyAirlineOnGlobe,setOnlyAirlineOnGlobe]=useState(false);
 const airlineDirectory=useAirlineDirectory(layout.drawer==='aviation'||selectedTraffic?.kind==='aircraft');
 const selectAirline=(code:string)=>{setSelectedAirline(code);if(!code)setOnlyAirlineOnGlobe(false);};
 const onTrafficRecords=useCallback((kind:TrafficKind,records:TrafficRecord[])=>setTrafficRecords(old=>({...old,[kind]:records})),[]);
 const visibleTraffic=useMemo(()=>{
  const latest=new Map<string,TrafficRecord>();
  for(const record of [...(worldAviation.feed?.records??[]),...(worldMaritime.feed?.records??[]),...trafficRecords.aircraft,...trafficRecords.vessel]){
   if(trafficTime-Date.parse(record.observedAt)>=(record.kind==='aircraft'?120000:300000))continue;
   const old=latest.get(record.id);
   if(!old||old.observedAt<record.observedAt)latest.set(record.id,record);
  }
  return [...latest.values()];
 },[worldAviation.feed,worldMaritime.feed,trafficRecords,trafficTime]);
 const renderedTraffic=useMemo(()=>visibleTraffic.filter(r=>r.kind==='aircraft'?showAircraft&&!hiddenAircraft.has(r.id)&&(!onlyAirlineOnGlobe||airlineCode(r)===selectedAirline):showVessels),[visibleTraffic,showAircraft,showVessels,hiddenAircraft,onlyAirlineOnGlobe,selectedAirline]);
 const surface=useRef<HTMLElement>(null);const imagerySurface=useRef<HTMLDivElement>(null);const input=useRef<HTMLInputElement>(null);const abort=useRef<AbortController|null>(null);
 const patchLayout=useCallback((value:Partial<Layout>)=>setLayout(old=>({...old,...value})),[]);
 const selectLocation=useCallback((value:Location,keepTrafficQuery=false)=>{value=englishLocation(value);if(value.viewpoint){setMode(value.viewpoint.mode);setTerrainEnabled(value.viewpoint.terrain);setBuildingsEnabled(value.viewpoint.buildings);}setLocation(value);localStorage.setItem('omnis.location',JSON.stringify(value));setResults([]);setQuery('');setSelectedEvent(null);setSelectedTraffic(null);setSelectedIncident(null);setSelectedUpdate(null);if(!keepTrafficQuery){setTrafficLocation(value);setTrafficRecords({aircraft:[],vessel:[]});}setFocusedCamera(null);setCameraMarkers([]);setLayout(old=>({...old,inspector:old.drawer==='cameras'&&!old.pinned?false:true}));setLeftDrawerOpen(false);},[]);
 const exploreAircraft=useCallback((center:Location|null)=>{
  if(!center){setNotice('Center the view on Earth to search here.');return;}
  setActive('aviation');
  setTrafficLocation(center);
  setTrafficScope('nearby');
  setShowAircraft(true);
  setLayout(previous=>({...previous,drawer:'aviation',events:false,inspector:previous.pinned?previous.inspector:false}));
 },[]);
 const selectTraffic=useCallback((record:TrafficRecord)=>{selectLocation({name:record.name,lat:record.lat,lon:record.lon,source:record.provider},true);setSelectedTraffic(record);setInspectorTab('Details');},[selectLocation]);
 const selectEvent=useCallback((event:Observation)=>{selectLocation({name:event.title,lat:event.lat,lon:event.lon,source:event.provider||'USGS'});setSelectedEvent(event);setInspectorTab('Details');},[selectLocation]);
 const selectIncident=useCallback((report:IncidentReport)=>{
  if(report.category==='maritime')selectLocation({name:report.place,lat:report.lat,lon:report.lon,source:report.publisher,id:report.id});
  setSelectedTraffic(null);setSelectedEvent(null);setSelectedUpdate(null);
  setSelectedIncident(report);setInspectorTab('Details');patchLayout({inspector:true});setLeftDrawerOpen(false);
 },[patchLayout,selectLocation]);
 const selectUpdate=useCallback((record:SourceUpdate)=>{
  setSelectedTraffic(null);setSelectedEvent(null);setSelectedIncident(null);
  setSelectedUpdate(record);setInspectorTab('Details');patchLayout({inspector:true});setLeftDrawerOpen(false);
 },[patchLayout]);
 const [handoff,setHandoff]=useState(()=>window.location.hash.match(/^#review=(gdelt:\d+|[a-f0-9]{24})$/)?.[1]);
 useEffect(()=>{
  if(!handoff)return;
  if(handoff.startsWith('gdelt:')){
   if(incidentFeed.loading)return;
   const report=incidentFeed.feed.reports.find(item=>item.id===handoff&&item.countryCode==='IN');
   if(report)selectIncident(report);
   else setNotice('This indexed lead is no longer available. Check the original link in RUTHLESS.');
  }else{
   if(globalUpdates.loading)return;
   const report=globalUpdates.feed?.records.find(item=>item.id===handoff);
   if(report){setFocusedReport(report);setSelectedUpdate(report);setDialog('Global Updates');}
   else setNotice('This report is no longer available. Check the original link in RUTHLESS.');
  }
  setHandoff(undefined);
  window.history.replaceState(null,'',window.location.pathname+window.location.search);
 },[handoff,globalUpdates.loading,globalUpdates.feed,incidentFeed.loading,incidentFeed.feed,selectIncident]);
 const loadEnvironment=useCallback(async()=>{setEnvironmentLoading(true);try{setEnvironmentFeed(await api<Feed>('/api/environment'));}catch(e){setEnvironmentFeed({...emptyFeed,source:'NASA EONET',error:errorText(e)});}finally{setEnvironmentLoading(false);}},[]);
 useEffect(()=>{if(!environmentRequested)return;void loadEnvironment();const timer=setInterval(()=>{if(!document.hidden)void loadEnvironment();},300000);return()=>clearInterval(timer);},[environmentRequested,loadEnvironment]);
 useEffect(()=>{localStorage.setItem('omnis.natural.visible',String(showNaturalEvents));localStorage.setItem('omnis.cameras.visible',String(showCameras));},[showNaturalEvents,showCameras]);
 const allObservations=useMemo(()=>[...feed.observations,...environmentFeed.observations],[feed.observations,environmentFeed.observations]);
 const refresh=useCallback(async()=>{setLoading(true);try{setFeed(await api<Feed>('/api/events'));}catch(e){setFeed({...emptyFeed,error:errorText(e)});}finally{setLoading(false);}},[]);
 useEffect(()=>{void refresh();void api<ImageryMetadata>('/api/imagery').then(setImagery).catch(e=>setImagery({status:'OFFLINE',error:errorText(e)}));void api<Location[]>('/api/bookmarks').then(items=>setBookmarks(items.map(englishLocation))).catch(e=>setError(errorText(e)));const timer=setInterval(()=>{if(!document.hidden)void refresh();},60000);return()=>{clearInterval(timer);abort.current?.abort();};},[refresh]);
 useEffect(()=>{localStorage.setItem('omnis.v2.layout',JSON.stringify(layout));},[layout]);
 useEffect(()=>{localStorage.setItem('omnis.map.visible',String(showMap));localStorage.setItem('omnis.events.visible',String(showEvents));},[showMap,showEvents]);
 useEffect(()=>{if(!notice)return;const timer=setTimeout(()=>setNotice(''),4500);return()=>clearTimeout(timer);},[notice]);
 useEffect(()=>{function key(e:KeyboardEvent){if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='k'){e.preventDefault();setDialog('Command palette');}if(e.key==='Escape'){setContext(null);setResults([]);setLayers(false);setLeftDrawerOpen(false);setDrawing(null);setCommand(old=>({name:'cancel-measure',seq:old.seq+1}));}if(e.key==='/'&&!(e.target instanceof HTMLInputElement)&&!(e.target instanceof HTMLTextAreaElement)){e.preventDefault();input.current?.focus();}}window.addEventListener('keydown',key);return()=>window.removeEventListener('keydown',key);},[setDrawing]);
 async function search(e:React.FormEvent){e.preventDefault();abort.current?.abort();const controller=new AbortController();abort.current=controller;setSearching(true);setError('');try{if(mode==='Google 3D'&&!parseCoordinates(query))throw Error('Use latitude, longitude in Google 3D. Switch to Satellite for place-name search.');const data=await api<{results:Location[]}>(`/api/search?q=${encodeURIComponent(query)}`,{signal:controller.signal});const values=data.results.map(englishLocation);if(values.length===1)selectLocation(values[0]);else if(values.length)setResults(values);else setError('No location found. Try a city, address or latitude, longitude.');}catch(e){if(!controller.signal.aborted)setError(errorText(e));}finally{if(!controller.signal.aborted)setSearching(false);}}
 const savingView=useRef(false);
 async function save(){if(savingView.current)return;if(!mapView){setNotice('Center Earth before saving a map view.');return;}savingView.current=true;try{const viewMode=freeMapModeSchema.safeParse(mode);const value:Location={name:(distanceKm(location,mapView)<10?location.name+' · view':mapView.lat.toFixed(4)+', '+mapView.lon.toFixed(4)+' · view').slice(0,500),lat:mapView.lat,lon:mapView.lon,source:'User-saved map view · WGS84',viewpoint:{camera:mapView.camera,mode:viewMode.success?viewMode.data:'Satellite',terrain:terrainEnabled,buildings:buildingsEnabled}};const result=await api<Location>('/api/bookmarks',{method:'POST',body:JSON.stringify(value)});setBookmarks(old=>[result,...old]);setNotice('Viewpoint saved locally.');}catch(e){setError(errorText(e));}finally{
  // A double click is one save.
  setTimeout(()=>{savingView.current=false;},800);
 }}
 function navigate(key:string){setActive(key);setContext(null);setDrawing(null);setLeftDrawerOpen(false);if(key==='maptools'){setCommand(old=>({name:'cancel-measure',seq:old.seq+1}));patchLayout({drawer:layout.drawer==='maptools'?null:'maptools',events:false,inspector:layout.pinned?layout.inspector:false});return;}if(key==='updates'){setFocusedReport(undefined);globalUpdates.markRead();setDialog('Global Updates');return;}if(key==='reports'){patchLayout({drawer:layout.drawer==='reports'?null:'reports',events:false});return;}if(key==='globe'){patchLayout({drawer:null,events:false});return;}if(key==='briefs'){setBriefIncident(null);setStartingDraft(undefined);}if(key==='events'){setEventKind('all');setEnvironmentRequested(true);patchLayout({events:!layout.events,drawer:null});return;}if(key==='environment'){setEventKind('environment');setEnvironmentRequested(true);setShowNaturalEvents(true);patchLayout({events:true,drawer:null});return;}if(key==='cameras'){patchLayout({drawer:layout.drawer==='cameras'?null:'cameras',inspector:layout.pinned?layout.inspector:false});return;}if(key==='aviation'||key==='maritime'){setTrafficLocation(location);if(key==='aviation')setTrafficScope('world');patchLayout({drawer:layout.drawer===key?null:key,inspector:layout.pinned?layout.inspector:false,events:false});return;}if(key==='imagery'){patchLayout({drawer:layout.drawer==='imagery'?null:'imagery',inspector:false,events:false});return;}if(['briefs','saved','investigations','evidence','ai','aviation','maritime','environment'].includes(key))setDialog(modules.find(m=>m.key===key)?.name||key);}
 const mapObservations=useMemo(()=>allObservations.filter(event=>event.kind==='environment'||Date.now()-Date.parse(event.observedAt)<=hours*3600000),[allObservations,hours]);
 const mapSelect=useCallback((value:Location)=>{if(value.id?.startsWith('recaap-')){const report=mapIncidents.find(item=>item.id===value.id);if(report)selectIncident(report);return;}if(value.id?.startsWith('traffic:')){const record=visibleTraffic.find(item=>'traffic:'+item.id===value.id);if(record){selectTraffic(record);return;}}if(value.id?.startsWith('camera:')){const camera=cameraMarkers.find(item=>'camera:'+item.id===value.id);if(camera){setFocusedCamera({...camera});patchLayout({drawer:'cameras',inspector:false});setActive('cameras');return;}}const event=allObservations.find(item=>item.id===value.id||(item.title===value.name&&item.lat===value.lat&&item.lon===value.lon));if(event)selectEvent(event);else selectLocation(value);},[allObservations,cameraMarkers,mapIncidents,patchLayout,selectEvent,selectIncident,selectLocation,selectTraffic,visibleTraffic]);
 const doCommand=(name:string)=>{if(name==='measure')setDrawing(null);setCommand(old=>({name,seq:old.seq+1}));};
 const nearEvents=feed.observations.filter(event=>distanceKm(location,event)<1000);const isImagery=layout.drawer==='imagery';
 const closeDialog=useCallback(()=>{setDialog(null);setCameraResearch(null);setBriefIncident(null);setFocusedReport(undefined);setStartingDraft(undefined);},[]);

 const pubSources=globalUpdates.feed?.sources??[];
 const pubOk=pubSources.filter(s=>s.status==='OK').length;
 const pubState=!globalUpdates.feed?(globalUpdates.loading?'CHECKING':globalUpdates.error?'OFFLINE':'UNAVAILABLE'):pubOk===pubSources.length&&pubSources.length>0?'OK':pubOk>0?'PARTIAL':pubSources.some(s=>s.status==='STALE')?'STALE':'OFFLINE';
 const pubClass=pubState==='OK'?'is-ok':pubState==='PARTIAL'||pubState==='STALE'||pubState==='CHECKING'?'is-amber':'is-err';
 const latestCapture=globalUpdates.feed?.retrievedAt??feed.retrievedAt;
 const gdeltState=incidentFeed.loading&&!incidentFeed.feed.retrievedAt?'CHECKING':incidentFeed.feed.status;
 const gdeltClass=gdeltState==='OK'?'is-ok':gdeltState==='PARTIAL'||gdeltState==='CHECKING'?'is-amber':'is-err';

 const selectedUpdateSource=selectedUpdate?globalUpdates.feed?.sources.find(s=>s.id===selectedUpdate.publisherId):undefined;
 const activityItems=useMemo<ActivityItem[]>(()=>{
  const out:ActivityItem[]=[];
  for(const record of (globalUpdates.feed?.records??[]).slice(0,8)){
   out.push({key:'u:'+record.id,at:Date.parse(record.publishedAt)||0,stamp:updateDateText(record),role:record.primary?'OFFICIAL':'NEWSROOM',roleClass:record.primary?'is-official':'is-press',publisher:record.publisher,text:record.title,kind:'update',update:record});
  }
  for(const report of filteredIncidents.slice(0,6)){
   const mar=report.category==='maritime';
   out.push({key:'i:'+report.id,at:Date.parse(report.indexedAt)||0,stamp:istShort(report.indexedAt),role:mar?'MARITIME':'LEAD',roleClass:mar?'is-maritime':'is-lead',publisher:report.publisher,text:mar?`${report.code} · ${report.place}`:`${report.place} · Unverified indexed lead`,kind:'incident',incident:report});
  }
  for(const obs of feed.observations.filter(e=>Date.now()-Date.parse(e.observedAt)<=hours*3600000).slice(0,4)){
   out.push({key:'e:'+obs.id,at:Date.parse(obs.observedAt)||0,stamp:istShort(obs.observedAt),role:'USGS',roleClass:'is-usgs',publisher:'USGS',text:`M${obs.magnitude?.toFixed(1)??'?'} · ${obs.title}`,kind:'event',event:obs});
  }
  return out.sort((a,b)=>b.at-a.at).slice(0,12);
 },[globalUpdates.feed?.records,filteredIncidents,feed.observations,hours]);

 const selectionLabel=selectedUpdate?(selectedUpdate.primary?'OFFICIAL': 'NEWSROOM'):selectedIncident?(selectedIncident.category==='maritime'?'MARITIME':'LEAD'):selectedEvent?'USGS':selectedTraffic?selectedTraffic.kind.toUpperCase():'LOCATION';
 const inspectorKind=selectedTraffic?'TRAFFIC INSPECTOR':selectedUpdate?'SOURCE REPORT INSPECTOR':selectedIncident?'REPORT INSPECTOR':selectedEvent?'EVENT INSPECTOR':'LOCATION INTELLIGENCE';
 const inspectorHeading=selectedTraffic?(selectedTraffic.kind==='aircraft'?'Aircraft report':'Vessel report'):selectedUpdate?selectedUpdate.publisher:selectedIncident?(selectedIncident.category==='maritime'?selectedIncident.code:'Indexed lead'):selectedEvent?(selectedEvent.kind==='environment'?'Natural event':'Earthquake observation'):location.name.split(',')[0];

 return <div className={`workbench hud-console ${layout.expanded?'rail-expanded':''} ${leftDrawerOpen?'left-open':''} ${layout.inspector&&!isImagery?'inspector-open':''}`}>
  <header className="top-command hud-ribbon">
   <div className="hud-cell hud-brand-cell">
    <a className="wordmark" href="#" onClick={e=>{e.preventDefault();navigate('globe');}} aria-label="OMNIS Globe Explorer"><Globe2 size={18}/><span><strong>OMNIS</strong><small>INDIA DESK</small></span></a>
   </div>
   <button ref={drawerToggle} className="hud-mobile-toggle" type="button" aria-label="Toggle queue and layers" aria-expanded={leftDrawerOpen} onClick={()=>setLeftDrawerOpen(old=>!old)}><List size={15}/><span>Queue</span></button>
   <div className="hud-cell hud-cell-meta">
    <span className="hud-label">CAPTURE IST</span>
    <span className="hud-val">{istClock(latestCapture)}</span>
   </div>
   <button type="button" className={`hud-cell hud-badge-btn ${pubClass}`} onClick={()=>{setFocusedReport(undefined);globalUpdates.markRead();setDialog('Global Updates');}} title="Open Global Updates publisher desk">
    <span className="hud-label">PUBLISHERS</span>
    <span className="hud-val"><i className="hud-sq"/>{pubSources.length?`${pubState} ${pubOk}/${pubSources.length}`:pubState}</span>
   </button>
   <button type="button" className={`hud-cell hud-badge-btn ${gdeltClass}`} onClick={()=>{setQueueTab('leads');if(window.innerWidth<1100)setLeftDrawerOpen(true);}} title="Focus India news leads queue">
    <span className="hud-label">NEWS INDEX</span>
    <span className="hud-val"><i className="hud-sq"/>GDELT {gdeltState} · {leadIncidents.length}</span>
   </button>
   <button type="button" className="command-source hud-cell hud-badge-btn" onClick={()=>setDialog('Source status')}>
    <i className={feed.status==='OK'?'online':''}/>
    <span>{loading?'Refreshing sources':feed.status==='OK'?'USGS connected':'Source unavailable'}<small>USGS · NASA · public cameras</small></span>
   </button>
   <div className="hud-cell hud-cell-selection hud-optional">
    <span className="hud-label">SELECTION</span>
    <span className="hud-val">{selectionLabel}</span>
   </div>
   <form className="location-search" onSubmit={search}>
    <Search size={14}/>
    <input ref={input} value={query} onChange={e=>setQuery(e.target.value)} placeholder={mode==='Google 3D'?'Lat, lon for Google 3D':'Search place or lat, lon…'} aria-label="Search locations" autoComplete="off"/>
    <button type="submit" aria-label="Submit location search" disabled={searching||query.trim().length<2}>{searching?'…':<kbd>/</kbd>}</button>
    {results.length>0&&<div className="location-results">{results.map((result,i)=><button type="button" key={i} onClick={()=>selectLocation(result)}><Crosshair size={14}/><span>{result.name}<small>{result.lat.toFixed(4)}°, {result.lon.toFixed(4)}°</small></span></button>)}</div>}
   </form>
   <div className="hud-keys">
    <button type="button" className="hud-night-btn" aria-pressed={nightOps} title="Toggle Night Ops phosphor display and Night globe lighting" onClick={toggleNightOps}><Moon size={13}/><span>Night Ops</span></button>
    <button type="button" title="Notifications" aria-label="Notifications" onClick={()=>{globalUpdates.markRead();setDialog('Global Updates');}}><Bell size={15}/>{globalUpdates.unread>0&&<span className="notification-count">{globalUpdates.unread>99?'99+':globalUpdates.unread}</span>}</button>
    <button type="button" title="Command palette (Ctrl K)" aria-label="Command palette" onClick={()=>setDialog('Command palette')}><Command size={15}/></button>
    <button type="button" title="Settings" aria-label="Settings" onClick={()=>setDialog('Settings')}><Settings size={15}/></button>
    <AppFullscreenButton/>
    <button type="button" className="hud-insp-btn" title="Show or hide the inspector" aria-label="Inspector panel" aria-pressed={layout.inspector} onClick={()=>patchLayout({inspector:!layout.inspector})}><PanelRightOpen size={15}/></button>
   </div>
  </header>

  <main className="work-area hud-body" ref={surface} style={{'--tool-width':`${layout.leftWidth}px`,'--inspector-width':`${layout.rightWidth}px`} as React.CSSProperties}>
   <aside className="hud-left-rail" aria-label="India operations queue and layers" onKeyDown={e=>{if(e.key==='Escape'&&leftDrawerOpen){e.stopPropagation();closeDrawer();}}}>
    <div className="hud-rail-close-bar">
     <span><Layers size={13}/> INDIA DESK · QUEUE &amp; LAYERS</span>
     <button type="button" aria-label="Close queue drawer" onClick={closeDrawer}><X size={15}/></button>
    </div>
    <nav className="navigation-rail hud-modules" aria-label="Main navigation">
     <div className="hud-head">
      <span>MODULES</span>
      <div className="hud-head-actions">
       <button className="rail-toggle" title={layout.expanded?'Collapse navigation':'Expand navigation'} aria-label="Toggle navigation" onClick={()=>patchLayout({expanded:!layout.expanded})}>{layout.expanded?<PanelLeftClose size={13}/>:<PanelLeftOpen size={13}/>}</button>
       <button title="Reset workspace layout" aria-label="Reset workspace layout" onClick={()=>{setLayout({...defaultLayout,inspector:window.innerWidth>=1100});setActive('globe');}}><RotateCcw size={13}/></button>
      </div>
     </div>
     <div className="rail-modules">{modules.map(({name,icon:Icon,key})=><button className={`${active===key?'selected':''} ${key==='investigations'?'rail-group-start':''}`} title={name} aria-label={name} aria-pressed={active===key} key={key} onClick={()=>navigate(key)}><Icon size={14}/><span>{name}</span></button>)}</div>
     <span className="rail-local">LOCAL</span>
    </nav>

    <CategoryRail vesselStatus={vesselStatus} reports={mapIncidents.length} reportStatus={incidentFeed.loading?'Checking reports':incidentFeed.feed.maritime?.status==='OK'?'ReCAAP maritime':'Relay unavailable'} aircraftStatus={onlyAirlineOnGlobe?'Globe filter · '+selectedAirline:worldAviation.loading?'Checking source':worldAviation.feed?.status==='PARTIAL'?'Some areas unavailable':worldAviation.feed?.status==='OFFLINE'||worldAviation.error?'Source unavailable':'Sampled airspace'} earthquakes={mapObservations.filter(e=>e.kind!=='environment').length} natural={environmentFeed.observations.length} cameras={cameraMarkers.length} aircraft={visibleTraffic.filter(r=>r.kind==='aircraft').length} vessels={visibleTraffic.filter(r=>r.kind==='vessel').length} earthquakeStatus={loading?'Refreshing':feed.status} naturalStatus={environmentLoading?'Refreshing':environmentFeed.status} visible={{reports:showIncidents,earthquakes:showEvents,environment:showNaturalEvents,cameras:showCameras,aviation:showAircraft,maritime:showVessels}} onToggle={key=>{if(key==='reports')setShowIncidents(!showIncidents);if(key==='earthquakes')setShowEvents(!showEvents);if(key==='environment')setShowNaturalEvents(!showNaturalEvents);if(key==='cameras')setShowCameras(!showCameras);if(key==='aviation')setShowAircraft(!showAircraft);if(key==='maritime')setShowVessels(!showVessels);}} onOpen={navigate} onAll={value=>{setShowIncidents(value);setShowEvents(value);setShowNaturalEvents(value);setShowCameras(value);setShowAircraft(value);setShowVessels(value);}}/>

    <section className="hud-queue" aria-label="India feed and incident queue">
     <div className="hud-head">
      <span>INDIA QUEUE</span>
      <span className="hud-dim">{queueTab==='updates'?(globalUpdates.feed?.records.length??0):queueTab==='leads'?leadIncidents.length:mapIncidents.length}</span>
     </div>
     <div className="hud-queue-tabs" role="tablist" aria-label="Queue filter">
      <button role="tab" aria-selected={queueTab==='updates'} onClick={()=>setQueueTab('updates')}>PUB <b>{globalUpdates.feed?.records.length??0}</b></button>
      <button role="tab" aria-selected={queueTab==='leads'} onClick={()=>setQueueTab('leads')}>LEADS <b>{leadIncidents.length}</b></button>
      <button role="tab" aria-selected={queueTab==='maritime'} onClick={()=>setQueueTab('maritime')}>MAR <b>{mapIncidents.length}</b></button>
     </div>
     <div className="hud-queue-scroll">
      {queueTab==='updates'&&(
       globalUpdates.loading&&!globalUpdates.feed?<p className="hud-queue-empty">Reading India publishers…</p>:
       !(globalUpdates.feed?.records.length)?<p className="hud-queue-empty">{globalUpdates.error||'No publisher reports available.'}</p>:
       globalUpdates.feed.records.slice(0,40).map(record=>{
        const isSel=selectedUpdate?.id===record.id;
        return <button key={record.id} type="button" className={`hud-qrow ${isSel?'is-selected':''}`} onClick={()=>selectUpdate(record)} aria-pressed={isSel}>
         <span className="hud-qrow-top"><em className={`hud-tag ${record.primary?'is-official':'is-press'}`}>{record.primary?'OFFICIAL':'NEWSROOM'}</em><small>{record.publisherDate?record.publisherDate:istShort(record.publishedAt)}</small></span>
         <strong>{record.title}</strong>
         <span className="hud-qrow-sub">{record.publisher} · {record.publisherDate?'Date only':'Not plotted'}</span>
        </button>;
       })
      )}
      {queueTab==='leads'&&(
       incidentFeed.loading&&!incidentFeed.feed.reports.length?<p className="hud-queue-empty">Checking GDELT India index…</p>:
       !leadIncidents.length?<p className="hud-queue-empty">{incidentFeed.feed.error||'No unverified India leads.'}</p>:
       leadIncidents.slice(0,40).map(report=>{
        const isSel=selectedIncident?.id===report.id;
        return <button key={report.id} type="button" className={`hud-qrow ${isSel?'is-selected':''}`} onClick={()=>selectIncident(report)} aria-pressed={isSel}>
         <span className="hud-qrow-top"><em className="hud-tag is-lead">LEAD</em><small>{istShort(report.indexedAt)}</small></span>
         <strong>{report.publisher}</strong>
         <span className="hud-qrow-sub">{report.place} · Unverified · Not plotted</span>
        </button>;
       })
      )}
      {queueTab==='maritime'&&(
       incidentFeed.loading&&!mapIncidents.length?<p className="hud-queue-empty">Checking ReCAAP relay…</p>:
       !mapIncidents.length?<p className="hud-queue-empty">{incidentFeed.feed.maritime?.status==='OFFLINE'?'ReCAAP relay unavailable.':'No India maritime reports.'}</p>:
       mapIncidents.slice(0,40).map(report=>{
        const isSel=selectedIncident?.id===report.id;
        return <button key={report.id} type="button" className={`hud-qrow ${isSel?'is-selected':''}`} onClick={()=>selectIncident(report)} aria-pressed={isSel}>
         <span className="hud-qrow-top"><em className="hud-tag is-maritime">{incidentCategories[report.category].label.split(' ')[0]}</em><small>{report.eventDay}</small></span>
         <strong>{report.code}</strong>
         <span className="hud-qrow-sub">{report.place} · {report.precision==='reported'?'Reported pos':report.precision==='area'?'Area centre':'Approx place'}</span>
        </button>;
       })
      )}
     </div>
     <div className="hud-queue-foot">
      <button type="button" onClick={()=>{setFocusedReport(undefined);globalUpdates.markRead();setDialog('Global Updates');}}>Open Updates Desk</button>
      <button type="button" onClick={()=>navigate('reports')}>Full Reports</button>
     </div>
     {ruthlessUrl&&<a className="hud-ruthless-link" href={ruthlessUrl} target="_blank" rel="noreferrer">Review in RUTHLESS ↗</a>}
     {pilotUrl&&<a className="hud-ruthless-link" href={pilotUrl} target="_blank" rel="noreferrer">Open agency pilot ↗</a>}
    </section>
   </aside>

   {(error||notice)&&<div className={`feedback-message ${error?'error':''}`} role={error?'alert':'status'}>{error||notice}<button aria-label="Dismiss message" onClick={()=>{setError('');setNotice('');}}><X size={14}/></button></div>}

   {layout.drawer==='reports'&&<>
    <aside className="tool-browser incident-browser" aria-label="Incident report browser">
     <header><div><small>GLOBAL NEWS MONITOR</small><h1>Incident reports</h1></div>
      <button aria-label="Close incident reports" onClick={()=>patchLayout({drawer:null})}><X size={16}/></button>
     </header>
     <IncidentDesk reports={filteredIncidents} feed={incidentFeed.feed} loading={incidentFeed.loading}
      filters={incidentFilters} onFilter={setIncidentFilters} onSelect={selectIncident} onRefresh={incidentFeed.refresh} selectedId={selectedIncident?.id}/>
    </aside>
    <ResizeHandle side="left" value={layout.leftWidth} onChange={value=>patchLayout({leftWidth:value})}/>
   </>}
   {layout.drawer==='maptools'&&<><aside className={'tool-browser'+(annotationTools.drawing?' is-drawing':'')} aria-label="Map tools panel"><header><h1>Map tools</h1><button aria-label="Close map tools" onClick={()=>{setDrawing(null);patchLayout({drawer:null});}}><X size={16}/></button></header><Recover what="Map tools"><Suspense fallback={<div className="loading-state">Opening map tools…</div>}><MapTools tools={annotationTools} onView={id=>doCommand('annotation:'+id)}/></Suspense></Recover></aside><ResizeHandle side="left" value={layout.leftWidth} onChange={value=>patchLayout({leftWidth:value})}/></>}
   {layout.drawer==='cameras'&&<><aside className="tool-browser"><header><div><small>SOURCE BROWSER</small><h1>Public cameras</h1></div><button aria-label="Close camera browser" onClick={()=>patchLayout({drawer:null})}><X size={16}/></button></header><CameraExplorer location={location} onExplore={selectLocation} onCamerasChange={setCameraMarkers} focusCamera={focusedCamera} onResearch={(reference,cameraLocation)=>{setCameraResearch({reference,location:cameraLocation});setDialog('Investigations');}}/></aside><ResizeHandle side="left" value={layout.leftWidth} onChange={value=>patchLayout({leftWidth:value})}/></>}
   {(layout.drawer==='aviation'||layout.drawer==='maritime')&&<><aside className="tool-browser"><header><div><small>PUBLIC TRAFFIC REPORTS</small><h1>{layout.drawer==='aviation'?'Aviation':'Maritime'}</h1></div><button aria-label="Close traffic browser" onClick={()=>patchLayout({drawer:null})}><X size={16}/></button></header><TrafficExplorer openConnections={()=>setDialog('Map connections')} key={layout.drawer} kind={layout.drawer==='aviation'?'aircraft':'vessel'} location={trafficLocation} onExplore={selectLocation} onSelect={selectTraffic} onRecords={onTrafficRecords} world={layout.drawer==='aviation'?worldAviation:worldMaritime} hiddenAircraft={hiddenAircraft} layerVisible={layout.drawer==='aviation'?showAircraft:showVessels} onToggleLayer={()=>layout.drawer==='aviation'?setShowAircraft(old=>!old):setShowVessels(old=>!old)} now={trafficTime} scope={layout.drawer==='aviation'?trafficScope:maritimeScope} onScopeChange={next=>layout.drawer==='aviation'?setTrafficScope(next):setMaritimeScope(next)} airline={{directory:airlineDirectory,code:selectedAirline,onSelect:selectAirline,onlyOnGlobe:onlyAirlineOnGlobe,onGlobeFilter:setOnlyAirlineOnGlobe}}/></aside><ResizeHandle side="left" value={layout.leftWidth} onChange={value=>patchLayout({leftWidth:value})}/></>}

   <section className={`primary-workspace hud-centre ${activityCollapsed?'is-activity-collapsed':''}`}>
    <div className={`globe-stage hud-stage ${isImagery?'behind-imagery':''}`} onContextMenu={e=>{e.preventDefault();setContext({x:Math.min(e.clientX,window.innerWidth-240),y:Math.min(e.clientY,window.innerHeight-180)});}}>
     <span className="hud-bracket tl" aria-hidden="true"/>
     <span className="hud-bracket tr" aria-hidden="true"/>
     <span className="hud-bracket bl" aria-hidden="true"/>
     <span className="hud-bracket br" aria-hidden="true"/>
     <Globe annotations={annotationTools.records} annotationsVisible={annotationTools.visible} drawing={layout.drawer==='maptools'?annotationTools.drawing:null} onDrawPoint={annotationTools.addPoint} onAnnotationPicked={id=>{setActive('maptools');setDrawing(null);annotationTools.setSelectedId(id);patchLayout({drawer:'maptools',events:false,inspector:layout.pinned?layout.inspector:false});}} initialPose={initialPose} roadTraffic={roadTraffic} roadStations={roadConditions.stations} onRoadStationPicked={setRoadStationId} terrainEnabled={terrainEnabled} buildingsEnabled={buildingsEnabled} ultraDetail={ultraDetail} onExploreAircraft={exploreAircraft} onViewChanged={handleMapView} incidentReports={showIncidents?mapIncidents:undefined} weatherScene={weatherLayer.scene} weatherOpacity={weatherLayer.opacity} traffic={renderedTraffic} selectionMarker={!selectedTraffic} cameras={showCameras?cameraMarkers:undefined} showNaturalEvents={showNaturalEvents&&environmentFeed.observations.length>0} location={location} observations={mapObservations} showEvents={showEvents} showMap={showMap} mode={mode} command={command} onSelect={mapSelect}/>
     <a className="sky-credit" href="https://www.eso.org/public/images/eso0932a/" target="_blank" rel="noreferrer">Milky Way · ESO/S. Brunier</a>
     {publicRoadTraffic&&mode!=='Google 3D'&&<RoadConditionsPanel data={roadConditions} view={mapView} selectedId={roadStationId} onSelect={setRoadStationId} onCoverage={()=>{setRoadStationId(null);selectLocation(finlandRoadView);patchLayout({inspector:false});}}/>}
     <MapToolbar publicRoadTraffic={publicRoadTraffic} togglePublicRoadTraffic={()=>{if(!publicRoadTraffic){setRoadTraffic(false);setRoadStationId(null);}setPublicRoadTraffic(old=>!old);}} roadTraffic={roadTraffic} toggleRoadTraffic={()=>{if(!connections.configured('tomtom'))setDialog('Map connections');else{if(!roadTraffic)setPublicRoadTraffic(false);setRoadTraffic(old=>!old);}}} openConnections={()=>setDialog('Map connections')} terrainEnabled={terrainEnabled} toggleTerrain={()=>setTerrainEnabled(old=>!old)} buildingsEnabled={buildingsEnabled} toggleBuildings={()=>setBuildingsEnabled(old=>!old)} ultraDetail={ultraDetail} toggleUltraDetail={()=>setUltraDetail(old=>!old)} mapView={mapView} weatherLayer={weatherLayer} trafficCount={renderedTraffic.length} location={location} mode={mode} setMode={changeMapMode} inspector={layout.inspector} toggleInspector={()=>patchLayout({inspector:!layout.inspector})} target={surface} command={doCommand} save={()=>void save()} layers={layers} setLayers={setLayers} showMap={showMap} setShowMap={setShowMap} showEvents={showEvents} setShowEvents={setShowEvents} cameraCount={cameraMarkers.length} showCameras={showCameras} setShowCameras={setShowCameras} showNaturalEvents={showNaturalEvents} setShowNaturalEvents={value=>{setShowNaturalEvents(value);if(value)setEnvironmentRequested(true);}}/>
    </div>
    {isImagery&&<div className="imagery-workspace" ref={imagerySurface}><header><div><small>EARTH OBSERVATION</small><h1>Imagery comparison</h1><p>{location.name}</p></div><button onClick={()=>{patchLayout({drawer:null});setActive("globe");setLayers(true);}}>Weather satellite on globe</button><FullscreenButton target={imagerySurface} label="Fullscreen imagery"/><button title="Return to globe" aria-label="Close imagery workspace" onClick={()=>{patchLayout({drawer:null});setActive('globe');}}><X size={18}/></button></header><div className="imagery-workspace-content"><Comparison key={location.lat+','+location.lon} location={location} metadata={imagery} expanded/><details className="imagery-metadata" open><summary>Source metadata</summary><dl><div><dt>Provider</dt><dd>NASA GIBS</dd></div><div><dt>Satellite / sensor</dt><dd>Terra / MODIS</dd></div><div><dt>Visualization resolution</dt><dd>250 metres</dd></div><div><dt>Catalog latest data date</dt><dd>{imagery.latestDate||'Unavailable'}</dd></div><div><dt>Exact acquisition time</dt><dd>Unknown</dd></div><div><dt>Cloud cover</dt><dd>Unknown</dd></div><div><dt>Catalog retrieved</dt><dd>{utc(imagery.retrievedAt||null)}</dd></div></dl><p>These are daily visualizations. A data date does not establish observation time at this location. Blank pixels may indicate missing coverage.</p><a href="https://worldview.earthdata.nasa.gov/" target="_blank" rel="noreferrer">Inspect NASA Worldview ↗</a></details></div></div>}
    {layout.events&&<section className="event-dock"><header><div><Radio size={15}/><h2>Event explorer</h2><span>Public observations</span></div><button aria-label="Close event explorer" onClick={()=>patchLayout({events:false})}><X size={16}/></button></header><EventExplorer observations={allObservations} location={location} hours={hours} onSelect={selectEvent} initialKind={eventKind} environment={environmentRequested?environmentFeed:undefined} environmentLoading={environmentLoading} onEnvironmentRequest={()=>setEnvironmentRequested(true)} onRefresh={()=>{void refresh();if(environmentRequested)void loadEnvironment();}}/></section>}

    <footer className={`temporal-dock hud-activity ${layout.timeline?'expanded':''}`}>
     <div className="temporal-row hud-activity-head">
      <button aria-label="Toggle timeline" aria-expanded={layout.timeline} onClick={()=>{setActivityCollapsed(false);patchLayout({timeline:!layout.timeline});}}><Clock3 size={13}/>Timeline{layout.timeline?<ChevronDown size={12}/>:<ChevronUp size={12}/>}</button>
      <div className="time-ranges">{[6,12,24].map(h=><button className={hours===h?'selected':''} key={h} onClick={()=>setHours(h)}>{h}h</button>)}</div>
      <span className="timeline-context">Activity · IST</span>
      <Clock/>
      <button className="event-toggle incident-toggle" onClick={()=>navigate('reports')} aria-pressed={layout.drawer==='reports'}><Radio size={12}/>Incident reports <b>{incidentFeed.loading?'…':mapIncidents.length}</b></button>
      <button className="event-toggle" onClick={()=>patchLayout({events:!layout.events})}><Radio size={12}/>{layout.events?'Hide':'Show'} event explorer</button>
      <span className="feed-freshness">Feed {freshness(feed.generatedAt)}</span>
      <button type="button" className="hud-strip-collapse" aria-label={activityCollapsed?'Expand activity ledger':'Collapse activity ledger'} aria-expanded={!activityCollapsed} onClick={()=>setActivityCollapsed(old=>!old)}>{activityCollapsed?<ChevronUp size={12}/>:<ChevronDown size={12}/>}</button>
     </div>
     {layout.timeline&&<div className="observation-timeline"><span>{utc(new Date(Date.now()-hours*3600000).toISOString())}</span><div>{feed.observations.filter(e=>Date.now()-Date.parse(e.observedAt)<hours*3600000).map(event=><button key={event.id} title={`${event.title} · ${utc(event.observedAt)}`} aria-label={`Inspect ${event.title}`} style={{left:`${100-(Date.now()-Date.parse(event.observedAt))/(hours*3600000)*100}%`}} onClick={()=>selectEvent(event)}/>)}</div><span>Now</span></div>}
     {!activityCollapsed&&<div className="hud-ledger" role="list" aria-label="Recent source activity ledger">
      {activityItems.length?activityItems.map(item=><button key={item.key} type="button" role="listitem" className="hud-ledger-row" onClick={()=>{if(item.update)selectUpdate(item.update);else if(item.incident)selectIncident(item.incident);else if(item.event)selectEvent(item.event);}}>
       <span className="hud-ledger-time">{item.stamp}</span>
       <em className={`hud-tag ${item.roleClass}`}>{item.role}</em>
       <span className="hud-ledger-pub">{item.publisher}</span>
       <span className="hud-ledger-text">{item.text}</span>
      </button>):<p className="hud-ledger-empty">{loading||globalUpdates.loading?'Loading real source activity…':'No recent source activity available.'}</p>}
     </div>}
    </footer>
   </section>

   {layout.inspector&&!isImagery&&<>
    <ResizeHandle side="right" value={layout.rightWidth} onChange={value=>patchLayout({rightWidth:value})}/>
    <aside className="context-inspector hud-inspector" aria-label="Evidence inspector">
     <header>
      <div><small>{inspectorKind}</small><h1>{inspectorHeading}</h1></div>
      <button aria-label="Pin inspector" aria-pressed={layout.pinned} className={layout.pinned?'active':''} title="Keep inspector open when browsing sources" onClick={()=>patchLayout({pinned:!layout.pinned})}><Pin size={14}/></button>
      <button aria-label="Close inspector" onClick={()=>patchLayout({inspector:false})}><X size={15}/></button>
     </header>
     <div className="inspector-tabs" role="tablist" aria-label="Inspector view">
      {['Details','Provenance','Review'].map(tab=><button role="tab" aria-selected={inspectorTab===tab} key={tab} onClick={()=>setInspectorTab(tab)}>{tab}</button>)}
     </div>
     {inspectorTab==='Details'?<div className="inspector-content">
      {selectedUpdate?<>
       <div className="hud-state-strip">
        <em className={`hud-tag ${selectedUpdate.primary?'is-official':'is-press'}`}>{selectedUpdate.primary?'OFFICIAL RELEASE':'NEWSROOM REPORT'}</em>
        <em className="hud-tag is-pending">REVIEW PENDING</em>
       </div>
       <h2 className="hud-insp-title">{selectedUpdate.title}</h2>
       {selectedUpdate.summary&&selectedUpdate.summary!==selectedUpdate.title&&<p className="hud-insp-summary">{selectedUpdate.summary}</p>}
       <table className="hud-matrix"><tbody>
        <tr><th>Location</th><td>Not plotted on globe (text report)</td></tr>
        <tr><th>Published</th><td>{updateDateText(selectedUpdate)}</td></tr>
        <tr><th>Event time</th><td>Verify in original report</td></tr>
        <tr><th>Captured</th><td>{istShort(selectedUpdate.retrievedAt??selectedUpdateSource?.retrievedAt??globalUpdates.feed?.retrievedAt)}</td></tr>
       </tbody></table>
       <a className="text-action" href={selectedUpdate.url} target="_blank" rel="noreferrer">Open original {selectedUpdate.publisher} <ExternalLink size={13}/></a>
      </>:selectedTraffic?<>
       <div className="selected-location"><Crosshair size={15}/><div><strong>{location.name}</strong><span>{location.lat.toFixed(4)}°, {location.lon.toFixed(4)}° · WGS84</span></div></div>
       <TrafficDetails record={selectedTraffic} hidden={hiddenAircraft.has(selectedTraffic.id)} onToggle={()=>toggleAircraft(selectedTraffic.id)} airlineName={airlineDirectory.catalog?.airlines[airlineCode(selectedTraffic)]?.[0]} onAirline={()=>{selectAirline(airlineCode(selectedTraffic));setActive('aviation');patchLayout({drawer:'aviation',events:false});}}/>
      </>:selectedIncident?<>
       {selectedIncident.category==='maritime'?<div className="selected-location"><Crosshair size={15}/><div><strong>{selectedIncident.place}</strong><span>{selectedIncident.lat.toFixed(4)}°, {selectedIncident.lon.toFixed(4)}° · {selectedIncident.precision==='reported'?'Reported position':selectedIncident.precision==='area'?'Area centre':'Approx place'}</span></div></div>:<p className="hud-unplotted-note">Area / automated location tag only — not plotted on the globe.</p>}
       <IncidentDetails report={selectedIncident} onBrief={()=>{setBriefIncident(selectedIncident);setDialog('Research Briefs');}}/>
      </>:selectedEvent?<>
       <div className="selected-location"><Crosshair size={15}/><div><strong>{location.name}</strong><span>{location.lat.toFixed(4)}°, {location.lon.toFixed(4)}° · WGS84</span></div></div>
       <span className="freshness-tag">{freshness(selectedEvent.observedAt)}</span>
       <dl className="detail-list"><div><dt>{selectedEvent.kind==='environment'?'Category':'Magnitude'}</dt><dd>{selectedEvent.kind==='environment'?selectedEvent.category:selectedEvent.magnitude??'Unknown'}</dd></div><div><dt>Observed</dt><dd>{utc(selectedEvent.observedAt)}</dd></div><div><dt>Provider update</dt><dd>{utc(selectedEvent.updatedAt)}</dd></div><div><dt>Verification</dt><dd>{selectedEvent.verification}</dd></div></dl>
       <a className="text-action" href={selectedEvent.sourceUrl} target="_blank" rel="noreferrer">Inspect original {selectedEvent.provider||'USGS'} record <ExternalLink size={13}/></a>
       {selectedEvent.kind==='environment'&&<><p className="context-caveat">NASA catalog locations and times are approximate. {selectedEvent.timePrecision}</p>{selectedEvent.references?.map(reference=><a className="environment-reference" key={reference.url} href={reference.url} target="_blank" rel="noreferrer">{reference.name} source record ↗</a>)}</>}
      </>:<>
       <div className="selected-location"><Crosshair size={15}/><div><strong>{location.name}</strong><span>{location.lat.toFixed(4)}°, {location.lon.toFixed(4)}° · WGS84</span></div></div>
       <div className="location-metric"><span>Regional earthquake observations</span><strong>{loading?'—':nearEvents.length}<small>within 1,000 km / past day</small></strong></div>
       <p className="context-caveat">Select a row from the India queue or activity ledger to inspect publisher provenance, or click the globe for WGS84 coordinates.</p>
       {nearEvents.length>0&&<><h2>Recent in this region</h2><div className="regional-observations">{nearEvents.slice(0,3).map(event=><button key={event.id} onClick={()=>selectEvent(event)}><b>M{event.magnitude?.toFixed(1)||'?'}</b><span>{event.title}<small>{istShort(event.observedAt)}</small></span></button>)}</div></>}
      </>}
     </div>:inspectorTab==='Provenance'?<div className="inspector-content">
      <h2>Record provenance</h2>
      {selectedUpdate?<table className="hud-matrix"><tbody>
       <tr><th>Publisher</th><td>{selectedUpdate.publisher}</td></tr>
       <tr><th>Source role</th><td>{selectedUpdate.primary?'Official release':'Newsroom reporting'}</td></tr>
       <tr><th>Source health</th><td>{selectedUpdateSource?.status??'UNKNOWN'}</td></tr>
       <tr><th>Verification</th><td>Pending analyst review</td></tr>
       <tr><th>Pub. time</th><td>{publisherTimestampLabel(selectedUpdate)}</td></tr>
       <tr><th>Event time</th><td>Unavailable — verify in article</td></tr>
       <tr><th>Collection</th><td>{istShort(selectedUpdate.retrievedAt??selectedUpdateSource?.retrievedAt??globalUpdates.feed?.retrievedAt)}</td></tr>
       <tr><th>Record ID</th><td className="hud-mono">{selectedUpdate.id}</td></tr>
       <tr><th>Original link</th><td><a href={selectedUpdate.url} target="_blank" rel="noreferrer">Open source ↗</a></td></tr>
      </tbody></table>:selectedIncident?<table className="hud-matrix"><tbody>
       <tr><th>Publisher</th><td>{selectedIncident.publisher}</td></tr>
       <tr><th>Source role</th><td>{selectedIncident.category==='maritime'?'Published maritime report':'Unverified indexed lead'}</td></tr>
       <tr><th>Source health</th><td>{selectedIncident.category==='maritime'?(incidentFeed.feed.maritime?.status??'UNKNOWN'):incidentFeed.feed.status}</td></tr>
       <tr><th>Verification</th><td>{selectedIncident.category==='maritime'?'Check official ReCAAP portal':'Unverified automated link'}</td></tr>
       <tr><th>Pub. / Day</th><td>{selectedIncident.eventDay}</td></tr>
       <tr><th>Event time</th><td>{selectedIncident.occurredAt?utc(selectedIncident.occurredAt):'Unavailable'}</td></tr>
       <tr><th>Index time</th><td>{istShort(selectedIncident.indexedAt)}</td></tr>
       <tr><th>Precision</th><td>{selectedIncident.category==='maritime'?selectedIncident.precision:'Area tag · not plotted'}</td></tr>
       <tr><th>Record ID</th><td className="hud-mono">{selectedIncident.id}</td></tr>
       <tr><th>Original link</th><td><a href={selectedIncident.sourceUrl} target="_blank" rel="noreferrer">Open source ↗</a></td></tr>
      </tbody></table>:selectedEvent?<table className="hud-matrix"><tbody>
       <tr><th>Provider</th><td>{selectedEvent.provider||'USGS'}</td></tr>
       <tr><th>Source role</th><td>Public observation feed</td></tr>
       <tr><th>Source health</th><td>{selectedEvent.kind==='environment'?environmentFeed.status:feed.status}</td></tr>
       <tr><th>Verification</th><td>{selectedEvent.verification}</td></tr>
       <tr><th>Event time</th><td>{utc(selectedEvent.observedAt)}</td></tr>
       <tr><th>Updated</th><td>{utc(selectedEvent.updatedAt)}</td></tr>
       <tr><th>Collection</th><td>{istShort(selectedEvent.kind==='environment'?environmentFeed.retrievedAt:feed.retrievedAt)}</td></tr>
       <tr><th>Original link</th><td><a href={selectedEvent.sourceUrl} target="_blank" rel="noreferrer">Open source ↗</a></td></tr>
      </tbody></table>:<p className="context-caveat">Select a report, incident, or event to compare its source health, role, verification status, and timestamps separately.</p>}
      <h2>Connected sources</h2>
      <SourceList feed={feed} imagery={imagery} environment={environmentRequested?environmentFeed:undefined} updatesFeed={globalUpdates.feed} incidentStatus={incidentFeed.feed.status}/>
     </div>:<div className="inspector-content">
      <h2>Review &amp; handoff</h2>
      {selectedUpdate&&<div className="hud-review-box">
       <p className="context-caveat">Source health, role, and analytical verification remain separate. Compare at least two independent publishers or acknowledge retention terms before exporting to RUTHLESS.</p>
       <button className="primary-action" onClick={()=>{setFocusedReport(selectedUpdate);globalUpdates.markRead();setDialog('Global Updates');}}>Review &amp; Send to RUTHLESS</button>
       <a className="text-action" href={selectedUpdate.url} target="_blank" rel="noreferrer">Read original before citing <ExternalLink size={13}/></a>
      </div>}
      {selectedIncident&&<div className="hud-review-box">
       <p className="context-caveat">{selectedIncident.category==='maritime'?'Confirm coordinates and reference number on the official ReCAAP portal before citing.':'Automated GDELT link — verify place, event time, and facts in the original article.'}</p>
       {selectedIncident.category==='maritime'&&<button className="primary-action" onClick={()=>{setBriefIncident(selectedIncident);setDialog('Research Briefs');}}>Use source in research brief</button>}
       <a className="text-action" href={selectedIncident.sourceUrl} target="_blank" rel="noreferrer">Open original source <ExternalLink size={13}/></a>
      </div>}
      <div className="inspection-actions">
       <button onClick={()=>{setFocusedReport(undefined);globalUpdates.markRead();setDialog('Global Updates');}}><Radio size={15}/><span>Global Updates &amp; Export<small>Compare evidence · Send to RUTHLESS</small></span><ChevronDown size={12}/></button>
       <button onClick={()=>navigate('cameras')}><Video size={15}/><span>Find public cameras<small>Verified provider coverage</small></span><ChevronDown size={12}/></button>
       <button onClick={()=>navigate('imagery')}><Satellite size={15}/><span>Inspect satellite imagery<small>Dates, comparison and provenance</small></span><ChevronDown size={12}/></button>
       <button onClick={()=>navigate('events')}><Radio size={15}/><span>Explore observations<small>Filter and inspect source records</small></span><ChevronDown size={12}/></button>
      </div>
      <button className="primary-action" onClick={()=>void save()}><Bookmark size={14}/>Save viewpoint</button>
      <button className="secondary-action" onClick={()=>setDialog('Investigations')}><FolderSearch size={14}/>Add to investigation</button>
     </div>}
     <footer>LOCAL FIRST · SOURCE ATTRIBUTION RETAINED</footer>
    </aside>
   </>}
  </main>

  {context&&<div className="map-context-menu" role="menu" style={{left:context.x,top:context.y}}><button role="menuitem" onClick={()=>{void save();setContext(null);}}>Save selected viewpoint</button><button role="menuitem" onClick={()=>{patchLayout({inspector:true});setContext(null);}}>Inspect selected location</button><button role="menuitem" onClick={()=>{doCommand('north');setContext(null);}}>Reset north orientation</button><button role="menuitem" onClick={()=>setContext(null)}>Close menu</button></div>}
  <UpdateAlertToast watch={globalUpdates.watch} onReview={report=>{setFocusedReport(report);setSelectedUpdate(report);globalUpdates.markRead();setDialog('Global Updates');}}/>
  {dialog&&<Dialog title={dialog} onClose={closeDialog}>{dialog==='Map connections'?<ProviderConnections connections={connections}/>:dialog==='Global Updates'?<GlobalUpdates updates={globalUpdates} location={location} focusedReport={focusedReport} onDraft={draft=>{setStartingDraft(draft);setBriefIncident(null);setDialog('Research Briefs');}}/>:dialog==='Research Briefs'?<Recover what="Research briefs"><Suspense fallback={<div className="loading-state">Opening research briefs…</div>}><BriefComposer location={location} incident={briefIncident??undefined} startingDraft={startingDraft}/></Suspense></Recover>:dialog==='Investigations'||dialog==='Evidence Library'?<Recover what="Investigations"><Suspense fallback={<div className="loading-state">Opening local investigation workspace…</div>}><InvestigationWorkspace location={cameraResearch?.location||location} cameraReference={cameraResearch?.reference} observations={selectedEvent?.kind==='environment'?[selectedEvent]:feed.observations} retrievedAt={selectedEvent?.kind==='environment'?environmentFeed.retrievedAt:feed.retrievedAt}/></Suspense></Recover>:dialog==='AI Analyst'?<Analyst observations={allObservations}/>:dialog==='Saved Locations'?<div className="saved-browser">{bookmarks.length?bookmarks.map(item=><div key={item.id}><button onClick={()=>{selectLocation(item);setDialog(null);}}><Bookmark size={16}/><span>{item.name}<small>{item.lat.toFixed(4)}°, {item.lon.toFixed(4)}°{item.viewpoint?' · Saved camera view':''}</small></span></button><button aria-label={`Remove ${item.name}`} onClick={()=>void api(`/api/bookmarks/${item.id}`,{method:'DELETE'}).then(()=>setBookmarks(old=>old.filter(v=>v.id!==item.id))).catch(e=>setError(errorText(e)))}><X size={15}/></button></div>):<EmptyState title="No saved viewpoints">Choose a location, then select Save viewpoint.</EmptyState>}</div>:dialog==='Command palette'?<CommandPalette items={modules} onSelect={key=>{setDialog(null);navigate(key);}} onSearch={()=>{setDialog(null);input.current?.focus();}} onReset={()=>{setLayout({...defaultLayout,inspector:window.innerWidth>=1100});setDialog(null);}}/>:dialog==='Settings'?<div className="settings-content"><h2>Workspace</h2><label><input type="checkbox" checked={layout.expanded} onChange={e=>patchLayout({expanded:e.target.checked})}/>Expanded navigation</label><label><input type="checkbox" checked={layout.inspector} onChange={e=>patchLayout({inspector:e.target.checked})}/>Show contextual inspector</label><label><input type="checkbox" checked={nightOps} onChange={toggleNightOps}/>Night Ops phosphor display</label><label><input type="checkbox" checked={showEvents} onChange={e=>setShowEvents(e.target.checked)}/>Earthquake map markers</label><button className="secondary-action" onClick={()=>setLayout({...defaultLayout,inspector:window.innerWidth>=1100})}>Reset layout</button><h2>Provider and usage status</h2><button className="secondary-action" onClick={()=>setDialog('Map connections')}>Map connections</button><SourceList feed={feed} imagery={imagery} environment={environmentRequested?environmentFeed:undefined} updatesFeed={globalUpdates.feed} incidentStatus={incidentFeed.feed.status}/><p>Configure optional AI models and spending limits in AI Analyst. Requests require a securely configured key. Core geocoding and public feeds do not require a paid subscription.</p><ResearchBackup/><h2>Keyboard shortcuts</h2><p>Ctrl K: command palette · /: search · Escape: dismiss dialog or map menus. Panel dividers also support arrow keys.</p></div>:dialog==='Source status'||dialog==='Notifications'?<div className="settings-content"><SourceList feed={feed} imagery={imagery} environment={environmentRequested?environmentFeed:undefined} updatesFeed={globalUpdates.feed} incidentStatus={incidentFeed.feed.status}/>{feed.error?<p role="alert">{feed.error}</p>:<p>No current USGS provider errors.</p>}<button className="secondary-action" onClick={()=>void refresh()}>Refresh observations</button></div>:<EmptyState title={`${dialog} is not configured`}>{dialog==='AI Analyst'?'AI remains optional and disabled until secure credentials and usage controls are configured.':dialog==='Environment'?'The earthquake feed is available in the event explorer. Additional environmental providers are not configured.':'This module requires an authorized provider. No activity is inferred or simulated.'}<div className="empty-actions"><button onClick={()=>{setDialog(null);navigate('events');}}>Explore available observations</button></div></EmptyState>}</Dialog>}
 </div>;
}
function SourceList({feed,imagery,environment,updatesFeed,incidentStatus}:{feed:Feed;imagery:ImageryMetadata;environment?:Feed;updatesFeed?:ReturnType<typeof useGlobalUpdates>['feed'];incidentStatus?:string}){return <dl className="source-list">{updatesFeed&&<div><dt>India publisher feeds</dt><dd>{updatesFeed.sources.filter(s=>s.status==='OK').length}/{updatesFeed.sources.length} OK<small>Captured {istShort(updatesFeed.retrievedAt)}</small></dd></div>}{incidentStatus&&<div><dt>GDELT India leads</dt><dd>{incidentStatus}<small>Automated index · verify originals</small></dd></div>}<div><dt>USGS earthquakes</dt><dd>{feed.status}<small>Retrieved {utc(feed.retrievedAt)}</small></dd></div><div><dt>NASA GIBS</dt><dd>{imagery.status}<small>Catalog data date {imagery.latestDate||'unknown'}</small></dd></div><div><dt>Public cameras</dt><dd>Regional coverage<small>California and Taiwan video · Singapore and New Zealand snapshots</small></dd></div><div><dt>NASA natural events</dt><dd>{environment?.status||'On demand'}<small>Open catalog events · 7 days{environment?.retrievedAt?' · Retrieved '+utc(environment.retrievedAt):''}</small></dd></div><div><dt>Basemap</dt><dd>Esri World Imagery<small>Mosaic / acquisition time unknown</small></dd></div><div><dt>Place search</dt><dd>OpenStreetMap / Nominatim<small>Explicit search · English</small></dd></div><div><dt>Aviation</dt><dd>adsb.lol<small>Recent airline positions · sampled airspace and local search</small></dd></div><div><dt>Maritime</dt><dd>Fintraffic AIS<small>Finnish/Baltic coverage · on demand</small></dd></div><div><dt>AI analyst</dt><dd>Optional<small>Open AI Analyst for credential and usage status</small></dd></div></dl>;}
