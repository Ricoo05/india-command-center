import { useRef, useState } from 'react';
import type { Location } from '../shared/model';
import { latestDataDate, type ImageryMetadata } from '../shared/imagery';
import { TiledImagery } from './workbench/TiledImagery';
export function Comparison({location,metadata,expanded=false}: {location:Location;metadata:ImageryMetadata;expanded?:boolean}) {
  const latest = metadata.latestDate || '';
  const maxDate=latest>new Date().toISOString().slice(0,10)?new Date().toISOString().slice(0,10):latest;
  const [before,setBefore] = useState('2025-06-20');
  const [after,setAfter] = useState('');
  const [daysBack,setDaysBack] = useState(0);
  const [split,setSplit] = useState(50);
  const [failed,setFailed] = useState(false);
  const [zoom,setZoom]=useState(1);
  const [pan,setPan]=useState({x:0,y:0});
  const [comparisonMode,setComparisonMode]=useState('Swipe');
  const drag=useRef({x:0,y:0,panX:0,panY:0});
  const [loaded,setLoaded]=useState<string[]>([]);
  const [blank,setBlank]=useState<string[]>([]);
  const [revision,setRevision]=useState(0);
  const [framing,setFraming]=useState<'cover'|'contain'>('cover');
  function imageLoaded(date:string,isBlank:boolean,failures:number){setLoaded(old=>old.includes(date)?old:[...old,date]);if(isBlank&&!failures)setBlank(old=>old.includes(date)?old:[...old,date]);if(failures)setFailed(true);
    // NASA can list a day before its pictures reach this place. Try the days before it.
    if(isBlank&&!failures&&!after&&date===selectedAfter&&daysBack<7)setDaysBack(daysBack+1);
  }
  const selectedAfter = after || latestDataDate(latest,daysBack);
  if (metadata.status !== 'OK' || !latest) return <p className="padded subtle">{metadata.error || 'Reading NASA imagery catalog…'}</p>;
  return <div className={`comparison ${expanded?'expanded':''}`}>
    <div className="comparison-dates"><label>Before<input aria-label="Before imagery date" type="date" value={before} min={metadata.earliestDate} max={maxDate} onChange={e=>{setBefore(e.target.value);setFailed(false);}}/></label><label>After<input aria-label="After imagery date" type="date" value={selectedAfter} min={metadata.earliestDate} max={maxDate} onChange={e=>{setAfter(e.target.value);setFailed(false);}}/></label></div>
    <div className="comparison-tools"><select aria-label="Imagery comparison mode" value={comparisonMode} onChange={e=>setComparisonMode(e.target.value)}><option>Swipe</option><option>Blend</option></select><select aria-label="Imagery framing" value={framing} onChange={e=>{setFraming(e.target.value as 'cover'|'contain');setPan({x:0,y:0});}}><option value="cover">Fill view</option><option value="contain">Fit image</option></select><button aria-label="Zoom imagery out" disabled={zoom<=1} onClick={()=>{setZoom(v=>Math.max(1,v-.5));setPan({x:0,y:0});}}>−</button><span>{zoom.toFixed(1)}×</span><button aria-label="Zoom imagery in" disabled={zoom>=4} onClick={()=>setZoom(v=>Math.min(4,v+.5))}>+</button><button onClick={()=>{setZoom(1);setPan({x:0,y:0});}}>Reset view</button><button onClick={()=>{setFailed(false);setLoaded([]);setBlank([]);setRevision(v=>v+1);}}>Refresh imagery</button><label>{comparisonMode==='Swipe'?'Divider':'Before opacity'}<input aria-label="Imagery comparison divider" type="range" min="0" max="100" value={split} onChange={e=>setSplit(Number(e.target.value))}/></label></div>
    <div className="comparison-image" style={{cursor:zoom>1?'grab':'default'}} onPointerDown={e=>{if(zoom<=1)return;drag.current={x:e.clientX,y:e.clientY,panX:pan.x,panY:pan.y};e.currentTarget.setPointerCapture(e.pointerId);}} onPointerMove={e=>{if(!e.currentTarget.hasPointerCapture(e.pointerId))return;const maxX=e.currentTarget.clientWidth*(zoom-1)/2,maxY=e.currentTarget.clientHeight*(zoom-1)/2;setPan({x:Math.max(-maxX,Math.min(maxX,drag.current.panX+e.clientX-drag.current.x)),y:Math.max(-maxY,Math.min(maxY,drag.current.panY+e.clientY-drag.current.y))});}} onPointerUp={e=>{if(e.currentTarget.hasPointerCapture(e.pointerId))e.currentTarget.releasePointerCapture(e.pointerId);}}><div className="imagery-layer"><TiledImagery style={{objectFit:framing,transform:`translate(${pan.x}px,${pan.y}px) scale(${zoom})`}} key={selectedAfter+':'+revision} location={location} date={selectedAfter} onComplete={imageLoaded}/></div><div className="imagery-layer before-image" style={comparisonMode==='Swipe'?{clipPath:`inset(0 ${100-split}% 0 0)`}:{opacity:split/100}}><TiledImagery style={{objectFit:framing,transform:`translate(${pan.x}px,${pan.y}px) scale(${zoom})`}} key={before+':'+revision} location={location} date={before} onComplete={imageLoaded}/></div><span className="imagery-date-label before">{before} · Before</span><span className="imagery-date-label after">{selectedAfter} · After</span>{comparisonMode==='Swipe'&&<span className="divider" role="slider" tabIndex={0} aria-label="Swipe imagery divider" aria-valuemin={0} aria-valuemax={100} aria-valuenow={split} style={{left:`${split}%`}} onKeyDown={e=>{if(e.key==='ArrowLeft'||e.key==='ArrowRight'){e.preventDefault();setSplit(v=>Math.max(0,Math.min(100,v+(e.key==='ArrowRight'?2:-2))));}}} onPointerDown={e=>{e.stopPropagation();e.currentTarget.setPointerCapture(e.pointerId);}} onPointerMove={e=>{if(e.currentTarget.hasPointerCapture(e.pointerId)){e.stopPropagation();const box=e.currentTarget.parentElement!.getBoundingClientRect();setSplit(Math.max(0,Math.min(100,(e.clientX-box.left)/box.width*100)));}}} onPointerUp={e=>{e.stopPropagation();if(e.currentTarget.hasPointerCapture(e.pointerId))e.currentTarget.releasePointerCapture(e.pointerId);}}>‹ ›</span>}{(!loaded.includes(before)||!loaded.includes(selectedAfter))&&!failed&&<span className="imagery-loading">Loading source observations…</span>}{(blank.includes(before)||blank.includes(selectedAfter))&&<span className="image-failure">No visible pixels returned for {blank.includes(before)?before:selectedAfter}. Select another date.</span>}{failed&&<span className="image-failure">Some imagery tiles are unavailable. Refresh or select another date.</span>}</div>
    <p className="comparison-credit">NASA GIBS · MODIS Terra · 250 m daily visualization<br/>Data dates shown; exact acquisition time and cloud cover unknown. Blank pixels can mean no coverage.</p>
  </div>;
}
