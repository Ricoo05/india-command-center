import { useCallback, useEffect, useRef, useState } from 'react';
import { Globe2, Search, Video, Satellite, Radio, Plane, Ship, Flame, FolderSearch, Library, Sparkles, Bookmark, Settings, ChevronLeft, ChevronRight, Crosshair, Layers, Plus, Minus, Maximize2, ExternalLink, RefreshCw, X, Menu, Clock3, Navigation, Activity, ShieldCheck, Trash2, ChevronDown } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { Globe } from './Globe';
import { Investigations } from './Investigations';
import { CameraRail } from './CameraRail';
import { Comparison } from './Comparison';
import { imageryUrl, completedDataDate, type ImageryMetadata } from '../shared/imagery';
import { distanceKm, locationSchema, englishLocation, type Feed, type Location } from '../shared/model';

const initialLocation: Location = { name: 'Tehran, Iran', lat: 35.6892, lon: 51.389, source: 'Initial reference viewpoint · WGS84' };
const emptyFeed: Feed = { status: 'OFFLINE', source: 'USGS', observations: [], retrievedAt: null, generatedAt: null, cached: false };
const modules: { label: string; icon: LucideIcon; available?: boolean; detail?: string }[] = [
  { label: 'Global Explorer', icon: Globe2, available: true }, { label: 'Location Intelligence', icon: Crosshair, available: true },
  { label: 'Live Cameras', icon: Video, available:true, detail: 'Caltrans District 7 public traffic cameras are configured for Los Angeles / Ventura. Use Explore Caltrans camera coverage in the camera panel to inspect refreshed stills. Coverage is unavailable in other regions, including Tehran. Still images are not continuous live video.' },
  { label: 'Satellite Imagery', icon: Satellite, available:true, detail: 'NASA GIBS capabilities were reachable during the audit. Date-aware observations, acquisition metadata and comparison are the next imagery milestone. The globe currently uses a historical Natural Earth map.' },
  { label: 'Events & News', icon: Radio, available: true },
  { label: 'Aviation', icon: Plane, detail: 'No aviation connector is enabled. OpenSky authentication, current access terms and coverage require validation. No aircraft positions are displayed.' },
  { label: 'Maritime', icon: Ship, detail: 'No AIS provider is enabled. An authorized provider and its current access terms must be configured before vessel positions can be displayed.' },
  { label: 'Natural Disasters', icon: Flame, available: true },
  { label: 'OSINT Investigations', icon: FolderSearch, available:true, detail: 'Investigation folders, evidence records, notes and report exports are planned for the investigation milestone. Saved locations already persist locally.' },
  { label: 'Evidence Library', icon: Library, available:true, detail: 'Evidence retention and provenance storage are not implemented yet. You can inspect original USGS source records directly from the event list.' },
  { label: 'AI Analyst', icon: Sparkles, detail: 'Disabled. No OpenAI requests are made and no API credits are used by this application. Secure optional integration and usage controls are a later milestone.' },
  { label: 'Saved Locations', icon: Bookmark, available: true }, { label: 'Settings', icon: Settings, available: true },
];
async function api<T>(url: string, options?: RequestInit): Promise<T> {
  const response = await fetch(url, { ...options, headers: { 'Content-Type': 'application/json', ...options?.headers }, signal: options?.signal ?? AbortSignal.timeout(18000) });
  if (!response.ok) { const data = await response.json().catch(() => ({})) as {error?: string}; throw new Error(data.error || `Request failed (${response.status}).`); }
  return response.status === 204 ? undefined as T : response.json() as Promise<T>;
}
function utc(iso: string | null) { return iso ? new Date(iso).toLocaleString('en-GB', { timeZone: 'UTC', hour12: false }) + ' UTC' : 'Not yet retrieved'; }
function PanelTitle({ icon: Icon, children, trailing }: {icon: LucideIcon; children: React.ReactNode; trailing?: React.ReactNode}) { return <div className="panel-title"><Icon size={15}/><h2>{children}</h2>{trailing}</div>; }
function Status({children, warning = false}: {children: React.ReactNode; warning?: boolean}) {return <span className={`status ${warning ? 'warning' : ''}`}><i/>{children}</span>;}

export function App() {
  const [location, setLocation] = useState<Location>(() => { try { const parsed = locationSchema.safeParse(JSON.parse(localStorage.getItem('omnis.location') || 'null')); return parsed.success && !/[^\u0020-\u024f\u2000-\u206f°−]/u.test(parsed.data.name) ? parsed.data : initialLocation; } catch { return initialLocation; } });
  const [imagery, setImagery] = useState<ImageryMetadata>({status:'OFFLINE'});
  const [mode,setMode] = useState('Satellite');
  const [intelTab,setIntelTab] = useState('Overview');
  const [hours,setHours] = useState(24);
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<Location[]>([]);
  const [searching, setSearching] = useState(false);
  const [feed, setFeed] = useState<Feed>(emptyFeed);
  const [loading, setLoading] = useState(true);
  const [bookmarks, setBookmarks] = useState<Location[]>([]);
  const [active, setActive] = useState('Global Explorer');
  const [dialog, setDialog] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [collapsed, setCollapsed] = useState(localStorage.getItem('omnis.collapsed') === 'true');
  const [showEvents, setShowEvents] = useState(true);
  const [showMap, setShowMap] = useState(true);
  const [nearbyOnly, setNearbyOnly] = useState(false);
  const [layers, setLayers] = useState(false);
  const [clock, setClock] = useState(new Date());
  const [command, setCommand] = useState({name: '', seq: 0});
  const [health, setHealth] = useState(false);
  const [saving, setSaving] = useState(false);
  const searchInput = useRef<HTMLInputElement>(null);
  const searchAbort = useRef<AbortController | null>(null);
  const globe = useRef<HTMLDivElement>(null);
  const selectLocation = useCallback((value: Location) => { value = englishLocation(value); setLocation(value); setResults([]); setQuery(''); setActive('Location Intelligence'); localStorage.setItem('omnis.location', JSON.stringify(value)); }, []);
  const refresh = useCallback(async () => {
    setLoading(true);
    try { setFeed(await api<Feed>('/api/events')); } catch (err) { setFeed({...emptyFeed, error: err instanceof Error ? err.message : 'Data service unavailable.'}); }
    finally { setLoading(false); }
  }, []);
  useEffect(() => {
    void refresh();
    api<ImageryMetadata>('/api/imagery').then(setImagery).catch(()=>setImagery({status:'OFFLINE',error:'NASA catalog unavailable'}));
    api<Location[]>('/api/bookmarks').then(items=>setBookmarks(items.map(englishLocation))).catch(err => setError(String(err)));
    api('/api/health').then(() => setHealth(true)).catch(() => setHealth(false));
    const update = setInterval(() => setClock(new Date()), 1000);
    const poll = setInterval(() => { if (!document.hidden) void refresh(); }, 60000);
    const key = (event: KeyboardEvent) => { if ((event.ctrlKey || event.metaKey) && event.key === 'k') { event.preventDefault(); searchInput.current?.focus(); } if (event.key === 'Escape') { setDialog(null); setResults([]); setLayers(false); } };
    window.addEventListener('keydown', key);
    return () => { clearInterval(update); clearInterval(poll); window.removeEventListener('keydown', key); searchAbort.current?.abort(); };
  }, [refresh]);
  useEffect(() => { if (!notice) return; const timer = setTimeout(() => setNotice(''), 4000); return () => clearTimeout(timer); }, [notice]);
  async function search(event: React.FormEvent) {
    event.preventDefault(); searchAbort.current?.abort();
    const abort = new AbortController(); searchAbort.current = abort;
    setSearching(true); setError(''); setResults([]);
    try { const data = await api<{results: Location[]}>(`/api/search?q=${encodeURIComponent(query)}`, {signal: abort.signal}); if (data.results.length === 1) selectLocation(data.results[0]); else if (data.results.length) setResults(data.results); else setError('No matching locations. Try a more specific name or decimal coordinates.'); }
    catch (err) { if (!abort.signal.aborted) setError(err instanceof Error ? err.message : 'Location search failed.'); }
    finally { if (!abort.signal.aborted) setSearching(false); }
  }
  async function save() {
    setSaving(true);
    try { const result = await api<Location>('/api/bookmarks', {method: 'POST', body: JSON.stringify(location)}); setBookmarks(previous => [result, ...previous]); setNotice('Location saved to the local database.'); }
    catch (err) { setError(err instanceof Error ? err.message : 'Save failed.'); }
    finally { setSaving(false); }
  }
  function navigate(label: string) {
    setActive(label);
    if (['Global Explorer', 'Location Intelligence', 'Events & News', 'Natural Disasters'].includes(label)) { if (label === 'Global Explorer') setCommand(previous => ({name: 'home', seq: previous.seq + 1})); if (label === 'Natural Disasters' || label === 'Events & News') document.getElementById('events')?.focus(); return; }
    setDialog(label);
  }
  const nearEvents = feed.observations.filter(event => distanceKm(location, event) < 1000);
  const events = (nearbyOnly ? nearEvents : feed.observations).filter(event=>Date.now()-Date.parse(event.observedAt)<=hours*3600000);
  const title = location.name.split(',')[0];
  const doCommand = (name: string) => setCommand(previous => ({name, seq: previous.seq + 1}));
  return <div className={`app ${collapsed ? 'nav-collapsed' : ''}`}>
    <header className="command-bar">
      <div className="brand"><div className="brand-globe"><Globe2 size={34}/></div><div><strong>OMNIS</strong><span>GLOBAL OSINT INTELLIGENCE COMMAND CENTER</span></div></div>
      <div className="utc"><span>UTC <b>{clock.toISOString().slice(11,19)}</b></span><small>{clock.toLocaleDateString('en-GB', {timeZone: 'UTC', day: '2-digit', month: 'short', year: 'numeric'})}</small></div>
      <form className="search" onSubmit={search}><Search size={18}/><input ref={searchInput} aria-label="Search locations" value={query} onChange={event => setQuery(event.target.value)} placeholder={location.name} autoComplete="off"/><button type="submit" disabled={searching || query.trim().length < 2}>{searching ? <RefreshCw size={15} className="spin"/> : <kbd>↵</kbd>}</button>{results.length > 0 && <div className="search-results">{results.map((result, index) => <button type="button" key={index} onClick={() => selectLocation(result)}><Crosshair size={15}/><span>{result.name}<small>{result.lat.toFixed(4)}, {result.lon.toFixed(4)}</small></span></button>)}</div>}</form>
      <button className="header-stat" onClick={() => setDialog('Settings')}><Status warning={feed.status !== 'OK'}>Data sources</Status><small>{feed.status === 'OK' ? 'USGS connected' : loading ? 'Checking connection' : 'USGS unavailable'}</small></button>
      <div className="header-stat health"><Activity size={22}/><div><span>Local system</span><small>{health ? 'API & database ready' : 'Connecting'}</small></div></div>
      <button className="icon-button" title="Settings" aria-label="Settings" onClick={() => setDialog('Settings')}><Settings size={19}/></button>
    </header>
    <aside className="navigation"><button className="collapse" aria-label="Toggle navigation" onClick={() => {setCollapsed(!collapsed); localStorage.setItem('omnis.collapsed', String(!collapsed));}}>{collapsed ? <Menu size={18}/> : <><span>WORKSPACE</span><ChevronLeft size={15}/></>}</button><nav>{modules.map(({label, icon: Icon, available}) => <button key={label} title={label} className={active === label ? 'selected' : ''} onClick={() => navigate(label)}><Icon size={18}/><span>{label}</span>{!available && <span className="module-pending" title="Not connected">○</span>}</button>)}</nav><div className="nav-footer"><ShieldCheck size={15}/><span>LOCAL FIRST<small>Foundation · v0.1.0</small></span></div></aside>
    <main className="workspace">
      {(error || notice) && <div className={`toast ${error ? 'error' : ''}`} role={error ? 'alert' : 'status'}>{error || notice}<button aria-label="Dismiss message" onClick={() => {setError('');setNotice('');}}><X size={14}/></button></div>}
      <section className="source-rail">
        <article className="panel camera-panel"><PanelTitle icon={Video} >Public Cameras</PanelTitle><CameraRail location={location} onExplore={selectLocation}/></article>
        <article className="panel imagery-panel"><PanelTitle icon={Satellite}>Satellite Imagery</PanelTitle><div className="sat-summary">{imagery.latestDate?<img src={imageryUrl(location,completedDataDate(imagery.latestDate),256)} alt="NASA MODIS daily visualization" />:<Satellite size={55}/>}<dl><div><dt>Source</dt><dd>NASA MODIS Terra</dd></div><div><dt>Data date</dt><dd>{imagery.latestDate?completedDataDate(imagery.latestDate):'Unavailable'}</dd></div><div><dt>Resolution</dt><dd>250 m visualization</dd></div><div><dt>Cloud cover</dt><dd>Unknown</dd></div></dl></div><button className="panel-link" onClick={()=>setDialog('Satellite Imagery')}>View Imagery & Compare <ChevronRight size={14}/></button></article><article className="panel saved-mini"><PanelTitle icon={Bookmark} trailing={<span className="count">{bookmarks.length}</span>}>Saved Locations</PanelTitle>{bookmarks.length ? bookmarks.slice(0,3).map(item => <button key={item.id} className="bookmark-row" onClick={() => selectLocation(item)}><Crosshair size={13}/><span>{item.name.split(',').slice(0,2).join(',')}</span><ChevronRight size={13}/></button>) : <p className="subtle padded">Save a viewpoint to return to it later.</p>}<button className="panel-link" onClick={() => setDialog('Saved Locations')}>Open collection <ChevronRight size={14}/></button></article>
      </section>
      <section className="globe-panel panel" ref={globe}>
        <div className="map-toolbar"><span className="map-mode"><Globe2 size={14}/>3D Globe</span>{['Satellite','Map','Night'].map(name=><button key={name} className={mode===name?'mode active':'mode'} onClick={()=>setMode(name)}>{name}</button>)}<button className="mode" onClick={()=>setDialog('Terrain & sensors')}>Terrain / sensors</button><button onClick={() => setLayers(!layers)} className={layers ? 'active' : ''}><Layers size={14}/>Layers<ChevronDown size={12}/></button>{layers && <div className="layer-menu"><label><input type="checkbox" checked={showMap} onChange={e => setShowMap(e.target.checked)}/>Historical basemap</label><label><input type="checkbox" checked={showEvents} onChange={e => setShowEvents(e.target.checked)}/>USGS earthquakes</label><small>Changes apply to the globe immediately.</small></div>}</div>
        <Globe location={location} observations={feed.observations} showEvents={showEvents} showMap={showMap} mode={mode} command={command} onSelect={selectLocation}/>
        <div className="map-provenance">ESRI WORLD IMAGERY · MOSAIC / ACQUISITION TIME UNKNOWN</div>
        <div className="map-controls"><button title="Reset to global view" aria-label="Reset to global view" onClick={() => doCommand('home')}><Globe2 size={17}/></button><button title="North up" aria-label="North up" onClick={() => doCommand('north')}><Navigation size={17}/></button><button title="Fullscreen globe" aria-label="Fullscreen globe" onClick={() => { const promise = document.fullscreenElement ? document.exitFullscreen() : globe.current?.requestFullscreen(); promise?.catch(() => setError('Fullscreen is unavailable in this browser.')); }}><Maximize2 size={16}/></button></div>
        <div className="zoom-controls"><button aria-label="Zoom in" onClick={() => doCommand('in')}><Plus size={19}/></button><button aria-label="Zoom out" onClick={() => doCommand('out')}><Minus size={19}/></button></div>
        <div className="globe-help">DRAG TO ROTATE <span>·</span> SCROLL TO ZOOM <span>·</span> CTRL + DRAG TO TILT</div>
      </section>
      <aside className="intelligence panel"><PanelTitle icon={Crosshair} trailing={<button className="icon-button" aria-label="Save selected location" onClick={() => void save()} disabled={saving}><Bookmark size={15}/></button>}>Location Intelligence</PanelTitle><div className="intel-location-line"><strong>{location.name}</strong><small>WGS84: {location.lat.toFixed(4)}°, {location.lon.toFixed(4)}° · Elevation unavailable</small></div><div className="intel-tabs">{['Overview','Cameras','Imagery','Events','Aviation','Maritime','Environment'].map(tab=><button className={intelTab===tab?'tab-selected':''} key={tab} onClick={()=>{setIntelTab(tab);if(tab==='Cameras')setDialog('Live Cameras');if(tab==='Aviation'||tab==='Maritime')setDialog(tab);if(tab==='Imagery')setDialog('Satellite Imagery');if(tab==='Events'||tab==='Environment')document.getElementById('events')?.focus();}}> {tab}</button>)}</div><div className="quick-summary">{imagery.latestDate?<img src={imageryUrl(location,completedDataDate(imagery.latestDate),256)} alt="Selected region NASA daily imagery"/>:<div className="summary-map"><Globe2 size={45}/></div>}<section><h3>Quick Summary</h3><dl><div><dt>Location</dt><dd>{title}</dd></div><div><dt>Coordinates</dt><dd>{location.lat.toFixed(3)}, {location.lon.toFixed(3)}</dd></div><div><dt>Source</dt><dd>{location.source}</dd></div><div><dt>Earthquakes</dt><dd>{nearEvents.length} within 1,000 km</dd></div><div><dt>Imagery date</dt><dd>{imagery.latestDate?completedDataDate(imagery.latestDate):'Unknown'}</dd></div></dl></section></div><section className="intel-section"><h3>Regional activity <small>Within 1,000 km</small></h3>{loading ? <p className="subtle">Retrieving USGS observations…</p> : feed.status !== 'OK' ? <p className="subtle">USGS is unavailable. Regional activity cannot be assessed.</p> : nearEvents.length ? nearEvents.slice(0,3).map(event => <a className="regional-event" href={event.sourceUrl} target="_blank" rel="noreferrer" key={event.id}><Activity size={14}/><span>{event.title}<small>{utc(event.observedAt)}</small></span><ExternalLink size={12}/></a>) : <p className="subtle">No M2.5+ earthquakes in this radius in the current USGS feed. This does not assess other hazards.</p>}</section>
        <section className="comparison-panel"><PanelTitle icon={Satellite} trailing={<button className="icon-button" aria-label="Expand imagery comparison" onClick={()=>setDialog('Satellite Imagery')}><Maximize2 size={13}/></button>}>Imagery Comparison</PanelTitle><Comparison location={location} metadata={imagery}/></section></aside>
      <section className="bottom-deck">
        <article className="panel event-panel" id="events" tabIndex={-1}><PanelTitle icon={Radio} trailing={<button className="icon-button" aria-label="Refresh events" disabled={loading} onClick={() => void refresh()}><RefreshCw size={14} className={loading ? 'spin' : ''}/></button>}>Events & Observations <span className="count">{feed.observations.length}</span></PanelTitle><div className="event-filters"><button className={!nearbyOnly ? 'active' : ''} onClick={() => setNearbyOnly(false)}>Global earthquakes</button><button className={nearbyOnly ? 'active' : ''} onClick={() => setNearbyOnly(true)}>Within 1,000 km</button><span>USGS · M2.5+</span></div><div className="event-list">{events.map(event => <div className="event-row" key={event.id}><span className="magnitude">{event.magnitude?.toFixed(1) ?? '—'}</span><button onClick={() => selectLocation({name: event.title, lat: event.lat, lon: event.lon, source: 'USGS'})}><strong>{event.title}</strong><small>{utc(event.observedAt)} · {event.verification}</small></button><a aria-label={`Original source for ${event.title}`} href={event.sourceUrl} target="_blank" rel="noreferrer"><ExternalLink size={13}/></a></div>)}{!events.length && <p className="subtle padded">{loading ? 'Retrieving observations…' : feed.error || 'No matching observations in this feed.'}</p>}</div></article>
        {[{name:'Aviation',icon:Plane,cols:['Flight','Type','Altitude','Speed'],detail:'An authorized flight-data provider is required.'},{name:'Maritime',icon:Ship,cols:['Vessel','Type','Status','Location'],detail:'No authorized AIS provider connected.'}].map(({name,icon,cols,detail})=><article className="panel traffic-panel" key={name}><PanelTitle icon={icon}>{name} <span className="count">0</span></PanelTitle><div className="traffic-columns">{cols.map(col=><span key={col}>{col}</span>)}</div><div className="traffic-empty"><Radio size={19}/><strong>Source not connected</strong><small>{detail}</small></div><button className="panel-link" onClick={()=>setDialog(name)}>Configure source <ChevronRight size={12}/></button></article>)}<article className="panel hazard-panel"><PanelTitle icon={Flame}>Environment & Hazards</PanelTitle><dl><div><dt>Weather</dt><dd>Not connected</dd></div><div><dt>Air quality (AQI)</dt><dd>Not connected</dd></div><div><dt>Wildfire</dt><dd>Not assessed</dd></div><div><dt>Earthquakes (24h)</dt><dd>{nearEvents.length} within 1,000 km</dd></div><div><dt>USGS feed</dt><dd><Status warning={feed.status!=='OK'}>{loading?'Checking':feed.status}</Status></dd></div></dl><small className="footnote">Updated {utc(feed.generatedAt)} · <button onClick={()=>setDialog('Settings')}>Source details</button></small></article></section>
    </main>
    <footer className="timeline"><Clock3 size={15}/><strong>Timeline</strong>{[6,12,24].map(h=><button className={hours===h?'time-chip active':'time-chip'} key={h} onClick={()=>setHours(h)}>{h}h</button>)}<div className="time-line"><span>{utc(new Date(Date.now()-hours*3600000).toISOString())}</span><i>{feed.observations.map(event=><b key={event.id} title={event.title+' · '+utc(event.observedAt)} style={{left:`${Math.max(0,Math.min(100,100-(Date.now()-Date.parse(event.observedAt))/(hours*3600000)*100))}%`}}/>)}</i><span>Now / UTC</span></div><Status warning={feed.status!=='OK'}>{feed.status==='OK'?'Connected':'Offline'}</Status></footer>
    {dialog && <div className="dialog-backdrop" onMouseDown={event => {if (event.target === event.currentTarget) setDialog(null);}}><section className="dialog" role="dialog" aria-modal="true" aria-labelledby="dialog-title"><header><h2 id="dialog-title">{dialog}</h2><button autoFocus aria-label="Close dialog" onClick={() => setDialog(null)}><X size={19}/></button></header>
      {dialog === 'OSINT Investigations' || dialog === 'Evidence Library' ? <Investigations location={location} observations={events} retrievedAt={feed.retrievedAt}/> : dialog === 'Satellite Imagery' ? <div className="imagery-dialog"><Comparison location={location} metadata={imagery} expanded/><p>Daily visualization, not live video. <a href="https://worldview.earthdata.nasa.gov/" target="_blank" rel="noreferrer">Open NASA Worldview ↗</a></p></div> : dialog === 'Saved Locations' ? <div className="bookmark-list">{bookmarks.length ? bookmarks.map(item => <div key={item.id}><button onClick={() => {selectLocation(item);setDialog(null);}}><Bookmark size={18}/><span>{item.name}<small>{item.lat.toFixed(4)}, {item.lon.toFixed(4)}</small></span></button><button aria-label={`Delete ${item.name}`} onClick={() => { void api(`/api/bookmarks/${item.id}`, {method:'DELETE'}).then(() => setBookmarks(previous => previous.filter(b => b.id !== item.id))).catch(err => setError(String(err))); }}><Trash2 size={16}/></button></div>) : <p>No saved locations yet. Select a place and choose “Save this location”.</p>}</div>
      : dialog === 'Settings' ? <div className="settings-body"><span className="eyebrow">LOCAL WORKSTATION / MILESTONE 1</span><h3>Provider & cost status</h3><p>The core runs locally without a paid API. This foundation has no enabled usage-billed integrations.</p><dl><div><dt>Natural Earth II</dt><dd>Bundled fallback · historical map</dd></div><div><dt>OpenStreetMap search</dt><dd>Public · explicit searches only</dd></div><div><dt>USGS earthquakes</dt><dd>Public · {feed.status}</dd></div><div><dt>OpenAI</dt><dd>Disabled · no requests</dd></div><div><dt>SQLite storage</dt><dd>Local bookmarks and cache</dd></div></dl><h3>Display layers</h3><label><input type="checkbox" checked={showMap} onChange={event => setShowMap(event.target.checked)}/>Satellite basemap visibility</label><label><input type="checkbox" checked={showEvents} onChange={event => setShowEvents(event.target.checked)}/>Earthquake markers</label><h3>Keyboard & navigation</h3><p>Ctrl K: focus search · Escape: close panels<br/>Drag: rotate · Scroll: zoom · Ctrl + drag: tilt</p><p className="subtle">Geocoding attribution: <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">© OpenStreetMap contributors, ODbL</a>. Searches are submitted to Nominatim only when you press Enter.</p></div>
      : <div className="module-info"><span className="eyebrow">NOT AVAILABLE IN THIS MILESTONE</span><p>{modules.find(module => module.label === dialog)?.detail || (dialog === 'Terrain & sensors' ? 'The current globe uses a WGS84 ellipsoid. Terrain elevation and infrared observations require separately verified providers.' : 'No source configured.')}</p><button className="primary" onClick={() => {setDialog(null);setActive('Global Explorer');}}>Return to globe</button></div>}
    </section></div>}
  </div>;
}
