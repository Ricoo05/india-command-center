import { useCallback, useEffect, useRef, useState } from 'react';
import { Video, RefreshCw, X, Maximize2, GripHorizontal } from 'lucide-react';
import type { Location } from '../../shared/model';
import type { CameraResult, PublicCamera } from '../../shared/camera';
import type { EvidenceReference } from '../../shared/investigation';
import { EmptyState } from './Chrome';
import { LiveCamera } from './LiveCamera';
import { MjpegCamera } from './MjpegCamera';
import { OfficialCameraViewers } from './OfficialCameraViewers';
import { WorldwideCameras } from './WorldwideCameras';
const cameraRegions:Location[]=[
 {name:'Los Angeles, California',lat:34.0522,lon:-118.2437,source:'Caltrans coverage reference'},
 {name:'San Francisco, California',lat:37.7749,lon:-122.4194,source:'Caltrans coverage reference'},
 {name:'San Diego, California',lat:32.7157,lon:-117.1611,source:'Caltrans coverage reference'},
 {name:'Sacramento, California',lat:38.5816,lon:-121.4944,source:'Caltrans coverage reference'},
 {name:'Redding, California',lat:40.5865,lon:-122.3917,source:'Caltrans coverage reference'},
 {name:'Singapore',lat:1.3521,lon:103.8198,source:'LTA coverage reference'},
 {name:'Taipei, Taiwan · video',lat:25.033,lon:121.5654,source:'Taiwan Highway Bureau coverage reference'},
 {name:'Keelung, Taiwan · video',lat:25.10529,lon:121.7321,source:'Taiwan Highway Bureau coverage reference'},
 {name:'Tongariro, New Zealand · snapshots',lat:-39.13,lon:175.64,source:'GeoNet coverage reference'},
];
type ExplorerProps={
 location:Location;
 onExplore:(value:Location)=>void;
 onCamerasChange?:(value:PublicCamera[])=>void;
 focusCamera?:PublicCamera|null;
 onResearch:(reference:EvidenceReference,location:Location)=>void;
};
export function CameraExplorer(props:ExplorerProps){
 const [provider,setProvider]=useState('public');
 useEffect(()=>{if(provider!=='public')props.onCamerasChange?.([]);},[provider,props.onCamerasChange]);
 return <>
  <div className="camera-provider-choice">
   <label>Camera directory
    <select value={provider} onChange={e=>setProvider(e.target.value)}>
     <option value="public">Connected public providers</option>
     <option value="official">Official camera viewers</option>
     <option value="windy">Windy directory · optional</option>
    </select>
   </label>
  </div>
  {provider==='public'?<LocalCameraExplorer {...props} onOfficial={()=>setProvider('official')}/>:provider==='official'?<OfficialCameraViewers onExplore={props.onExplore}/>:<WorldwideCameras location={props.location}/>}
 </>;
}
function LocalCameraExplorer({location,onExplore,onCamerasChange,focusCamera,onResearch,onOfficial}:ExplorerProps&{onOfficial:()=>void}){
 const [data,setData]=useState<CameraResult>({status:'NO_COVERAGE',cameras:[]});
 const [busy,setBusy]=useState(true), [refresh,setRefresh]=useState(0);
 const [selected,setSelected]=useState<PublicCamera[]>([]);
 const [radius,setRadius]=useState(50), [player,setPlayer]=useState(false), [videoOnly,setVideoOnly]=useState(true);

 useEffect(()=>{
  const abort=new AbortController();
  setBusy(true);setSelected([]);setPlayer(false);onCamerasChange?.([]);
  const query=new URLSearchParams({lat:String(location.lat),lon:String(location.lon),radius:String(radius),video:videoOnly?'1':'0'});
  fetch('/api/cameras?'+query,{signal:abort.signal}).then(response=>{
   if(!response.ok)throw Error('Camera search failed. Refresh to try again.');
   return response.json();
  }).then((value:CameraResult)=>{
   if(abort.signal.aborted)return;
   setData(value);onCamerasChange?.(value.cameras);
  }).catch(error=>{
   if(!abort.signal.aborted)setData({status:'OFFLINE',cameras:[],error:String(error.message)});
  }).finally(()=>{if(!abort.signal.aborted)setBusy(false);});
  return()=>abort.abort();
 },[location.lat,location.lon,radius,refresh,onCamerasChange,videoOnly]);

 useEffect(()=>{if(focusCamera){setSelected([focusCamera]);setPlayer(true);}},[focusCamera]);
 const closePlayer=useCallback(()=>setPlayer(false),[]);
 const visible=data.cameras;
 const available=data.sources?.filter(source=>source.status==='OK').length??0;

 return <div className="camera-explorer">
  <div className="source-browser-toolbar">
   <select aria-label="Camera search radius" value={radius} onChange={e=>setRadius(Number(e.target.value))}>
    <option value={50}>Within 50 km</option><option value={100}>Within 100 km</option><option value={250}>Within 250 km</option>
   </select>
   <button title="Refresh camera search" aria-label="Refresh camera search" onClick={()=>setRefresh(v=>v+1)}>
    <RefreshCw size={15} className={busy?'spin':''}/>
   </button>
  </div>
  <div className="camera-coverage">
   <select aria-label="Explore camera coverage" value="" onChange={e=>{
    if(!e.target.value)return;
    const region=cameraRegions[Number(e.target.value)];
    if(region.source.startsWith('GeoNet')||region.source.startsWith('LTA'))setVideoOnly(false);
    onExplore(region);
   }}>
    <option value="">Explore camera coverage…</option>
    {cameraRegions.map((region,index)=><option key={region.name} value={index}>{region.name}</option>)}
   </select>
  </div>
  <label className="camera-live-filter">
   <input type="checkbox" checked={videoOnly} onChange={e=>setVideoOnly(e.target.checked)}/>Video streams only
  </label>
  <p className="source-note">
   {videoOnly?'Playback is checked when you open a stream.':'Video streams and snapshots are labeled separately.'}<br/>
   {!busy&&data.status==='OK'&&<>{data.total??visible.length} source records within {radius} km.</>}
  </p>
  {!busy&&!!data.sources?.length&&<details className="camera-source-status">
   <summary>Source availability · {available} / {data.sources.length} responding</summary>
   {data.sources.map(source=><div key={source.id}>
    <span>{source.name}</span><small>{source.status==='OK'?source.count+' directory records':source.error||'Unavailable'}</small>
   </div>)}
  </details>}
  {!busy&&data.error&&data.status==='OK'&&<p className="source-note" role="status">{data.error}</p>}
  {busy?<div className="loading-state">Checking source coverage…</div>:visible.length?<><div className="camera-selection-toolbar">
   <span>{visible.length} shown · {selected.length} / 4 selected</span>
   <button disabled={!selected.length} onClick={()=>setPlayer(true)}>Open {selected.length>1?'comparison':'viewer'}</button>
  </div>{visible.map(camera=><article className="camera-result" key={camera.id}>
   <button className="camera-thumbnail" aria-label={'Open '+camera.name} onClick={()=>{setSelected([camera]);setPlayer(true);}}>
    <CameraImage camera={camera} compact/>
    <span><Video size={12}/>{camera.videoUrl?'Video available':'Snapshot'}</span>
   </button>
   <div>
    <strong>{camera.name}</strong><small>{camera.lat.toFixed(3)}°, {camera.lon.toFixed(3)}° · {camera.provider||'Caltrans'}</small>
    <label><input type="checkbox" aria-label={'Compare '+camera.name} checked={selected.some(c=>c.id===camera.id)}
      disabled={selected.length>=4&&!selected.some(c=>c.id===camera.id)}
      onChange={e=>setSelected(old=>e.target.checked?[...old,camera].slice(-4):old.filter(c=>c.id!==camera.id))}/>Compare · up to 4 sources</label>
   </div>
  </article>)}</>:<EmptyState title={data.status==='OFFLINE'?'Camera provider unavailable':data.status==='OK'&&videoOnly?'No video streams reported here':'No verified coverage here'}>
   {data.error||(videoOnly?'No stream is listed within this radius. You can also check for snapshots.':'No camera is listed within this radius.')}
   <div className="empty-actions">
    {videoOnly&&data.status==='OK'&&<button onClick={()=>setVideoOnly(false)}>Show available snapshots</button>}
    {data.status==='OK'&&radius<250&&<button onClick={()=>setRadius(250)}>Increase radius to 250 km</button>}
    {data.status==='NO_COVERAGE'&&<button onClick={()=>onExplore(cameraRegions[7])}>Explore Taiwan video streams</button>}
   {data.status==='NO_COVERAGE'&&<button onClick={onOfficial}>Browse official camera viewers</button>}
   </div>
  </EmptyState>}
  {player&&<CameraWindow cameras={selected} retrievedAt={data.retrievedAt} onClose={closePlayer} onResearch={onResearch}/>}
 </div>;
}
function CameraImage({camera,compact=false,version=0}:{camera:PublicCamera;compact?:boolean;version?:number}) {
 const [state,setState]=useState<'loading'|'loaded'|'failed'>('loading'),[received,setReceived]=useState(''),[dimensions,setDimensions]=useState('');
 if(!camera.imageUrl)return <p className="source-note">No snapshot available</p>;
 return <><img src={camera.imageUrl+(version?'?omnis='+version:'')} alt={camera.name} loading={compact?'lazy':'eager'} onLoad={e=>{setState('loaded');setDimensions(e.currentTarget.naturalWidth+' × '+e.currentTarget.naturalHeight);setReceived(new Date().toLocaleTimeString('en-GB',{timeZone:'UTC'})+' UTC');}} onError={()=>setState('failed')}/>{state!=='loaded'&&<span className={'camera-image-state '+(state==='failed'?'error':'')} role="status">{state==='failed'?'Image unavailable':'Connecting to source…'}</span>}{!compact&&<figcaption><div><strong>{camera.name}</strong><small>{camera.lat.toFixed(4)}°, {camera.lon.toFixed(4)}° · {camera.provider||'Caltrans'}<br/>{state==='loaded'?'Received '+received+' · '+dimensions:state==='failed'?'Source image unavailable. Refresh to retry.':'Waiting for image response'}</small></div><span>{state==='loaded'?'STILL IMAGE':state==='failed'?'UNAVAILABLE':'CONNECTING'}<br/>{camera.imageUpdatedAt?(camera.id.startsWith('nz-geonet:')?'Catalog image time: ':'Provider image time: ')+new Date(camera.imageUpdatedAt).toLocaleString('en-GB',{timeZone:'UTC'})+' UTC':'Capture time unknown'}<br/><a href={camera.imageUrl} target="_blank" rel="noreferrer">Original image ↗</a></span></figcaption>}</>;
}
function CameraWindow({cameras,retrievedAt,onClose,onResearch}:{
 cameras:PublicCamera[];
 retrievedAt?:string;
 onClose:()=>void;
 onResearch:ExplorerProps['onResearch'];
}) {
 const [mediaMode,setMediaMode]=useState(cameras.some(camera=>camera.videoUrl)?'video':'snapshot');
 const ref=useRef<HTMLElement>(null),origin=useRef({x:0,y:0,left:0,top:0});
 const [position,setPosition]=useState({left:Math.max(12,(window.innerWidth-800)/2),top:96}),[version,setVersion]=useState(0);
 const bound=useCallback((left:number,top:number)=>{const box=ref.current?.getBoundingClientRect();return {left:Math.max(0,Math.min(Math.max(0,window.innerWidth-(box?.width||800)),left)),top:Math.max(60,Math.min(Math.max(60,window.innerHeight-(box?.height||400)),top))};},[]);
 useEffect(()=>{const previous=document.activeElement as HTMLElement|null;ref.current?.focus();const resize=()=>setPosition(old=>bound(old.left,old.top));window.addEventListener('resize',resize);return()=>{window.removeEventListener('resize',resize);previous?.focus();};},[bound]);
 function addReference(camera:PublicCamera){
  const stream = mediaMode==='video' && camera.videoUrl;
  const url = stream || camera.imageUrl;
  if(!url || !retrievedAt)return;
  const provider = camera.provider || 'Caltrans';
  const observedAt = stream || camera.id.startsWith('nz-geonet:') ? null : camera.imageUpdatedAt ?? null;
  const title = `${camera.name} · ${provider} (${camera.lat.toFixed(4)}, ${camera.lon.toFixed(4)})`;
  onClose();
  onResearch({title,url,observedAt,retrievedAt,verification:'unverified'},
   {name:camera.name,lat:camera.lat,lon:camera.lon,source:provider});
 }
 return <section ref={ref} className="camera-floating" role="dialog" aria-label="Public camera inspection" tabIndex={-1} style={{left:position.left,top:position.top}} onKeyDown={e=>{if(e.key==='Escape'){e.stopPropagation();onClose();}if(e.altKey&&['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(e.key)){e.preventDefault();setPosition(old=>bound(old.left+(e.key==='ArrowLeft'?-16:e.key==='ArrowRight'?16:0),old.top+(e.key==='ArrowUp'?-16:e.key==='ArrowDown'?16:0)));}}}>
 <header title="Drag to move. Alt + arrow keys also move this window." onPointerDown={e=>{if((e.target as HTMLElement).closest('button, select'))return;e.preventDefault();origin.current={x:e.clientX,y:e.clientY,...position};e.currentTarget.setPointerCapture(e.pointerId);}} onPointerMove={e=>{if(e.currentTarget.hasPointerCapture(e.pointerId))setPosition(bound(origin.current.left+e.clientX-origin.current.x,origin.current.top+e.clientY-origin.current.y));}} onPointerUp={e=>{if(e.currentTarget.hasPointerCapture(e.pointerId))e.currentTarget.releasePointerCapture(e.pointerId);}}><GripHorizontal size={16}/><strong>Camera inspection · {cameras.length} source{cameras.length===1?'':'s'}</strong><select aria-label="Camera media mode" value={mediaMode} onChange={e=>setMediaMode(e.target.value)}><option value="video" disabled={!cameras.some(camera=>camera.videoUrl)}>Video streams</option><option value="snapshot">Snapshots</option></select><button aria-label={mediaMode==='video'?'Reconnect camera streams':'Refresh camera images'} onClick={()=>setVersion(Date.now())}><RefreshCw size={16}/></button><button aria-label="Fullscreen camera inspection" onClick={()=>{void ref.current?.requestFullscreen().catch(()=>{});}}><Maximize2 size={16}/></button><button aria-label="Close camera inspection" onClick={onClose}><X size={18}/></button></header>
 <div className={'camera-focus-grid count-'+cameras.length}>{cameras.map(camera=><figure key={camera.id+':'+version}>{mediaMode==='video'&&camera.videoUrl?(camera.videoKind==='mjpeg'?<MjpegCamera camera={camera}/>:<LiveCamera camera={camera}/>):<CameraImage camera={camera} version={version}/>}
 <div className="camera-research-actions">
  <small>{camera.lat.toFixed(4)}°, {camera.lon.toFixed(4)}°</small>
  <button disabled={!retrievedAt||!(camera.imageUrl||(mediaMode==='video'&&camera.videoUrl))} onClick={()=>addReference(camera)}>Add to investigation</button>
 </div>
 </figure>)}</div><footer>Directory retrieved {retrievedAt?new Date(retrievedAt).toLocaleString('en-GB',{timeZone:'UTC'})+' UTC':'unknown'}<br/>Directory and capture times can differ. Provider latency can vary.<br/>{cameras.some(camera=>camera.provider?.includes('Singapore'))&&<p>Contains Singapore Traffic Images from LTA / data.gov.sg, accessed {retrievedAt?.slice(0,10)||'today'}, under the <a href="https://data.gov.sg/open-data-licence" target="_blank" rel="noreferrer">Singapore Open Data Licence v1.0</a>.</p>}{[...new Map(cameras.map(c=>[c.provider||'Caltrans',{name:c.provider||'Caltrans',url:c.providerUrl||'https://cwwp2.dot.ca.gov/documentation/cctv/cctv.htm',license:c.licenseUrl}])).values()].map(provider=><span key={provider.name} className="camera-credit"><a href={provider.url} target="_blank" rel="noreferrer">{provider.name} ↗</a>{provider.license&&provider.license!==provider.url&&<> · <a href={provider.license} target="_blank" rel="noreferrer">Terms ↗</a></>}</span>)}</footer></section>;
}
