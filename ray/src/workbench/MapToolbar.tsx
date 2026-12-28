import { Bookmark, Building2, CarFront, ChevronDown, Crosshair, Globe2, Layers, Minus, Mountain, Navigation, PanelRightClose, PanelRightOpen, Plane, Plus, Rotate3D, Ruler } from 'lucide-react';
import { FullscreenButton } from './Chrome';
import { shortPlaceName, type Location } from '../../shared/model';
import type { MapView } from '../Globe';
import type { RefObject } from 'react';
import { WeatherLayerControls, type useWeatherLayer } from './WeatherLayer';

type Props = {
  location: Location; mode: string; setMode: (mode: string) => void;
  inspector: boolean; toggleInspector: () => void; target: RefObject<HTMLElement | null>;
  command: (name: string) => void; save: () => void;
  layers: boolean; setLayers: (open: boolean) => void;
  showMap: boolean; setShowMap: (show: boolean) => void;
  showEvents: boolean; setShowEvents: (show: boolean) => void;
  cameraCount?:number;showCameras?:boolean;setShowCameras?:(show:boolean)=>void;
  showNaturalEvents?:boolean;setShowNaturalEvents?:(show:boolean)=>void;
  trafficCount?:number;
  weatherLayer:ReturnType<typeof useWeatherLayer>;
  terrainEnabled:boolean;
  toggleTerrain:()=>void;
  buildingsEnabled:boolean;
  toggleBuildings:()=>void;
  ultraDetail:boolean;
  toggleUltraDetail:()=>void;
  mapView:MapView|null;
  openConnections:()=>void;
  roadTraffic:boolean;
  toggleRoadTraffic:()=>void;
  publicRoadTraffic:boolean;
  togglePublicRoadTraffic:()=>void;
};
const mapModes = {Satellite:'Satellite mosaic. Detail and capture date vary.', 'Google 3D':'Photographic 3D imagery. Requires your Google Map Tiles key; provider billing applies.', Roads:'Street map with roads and labels', Map:'Historical Natural Earth map', Night:'Day and night lighting'};

function googleTraffic(view:MapView) {
  const groundScale=156543.03392*Math.cos(view.lat*Math.PI/180);
  const zoom=Number.isFinite(view.metersPerPixel)&&view.metersPerPixel>0
    ?Math.max(11,Math.min(21,Math.round(Math.log2(groundScale/view.metersPerPixel)))):15;
  const url=new URL('https://www.google.com/maps/@');
  url.search=new URLSearchParams({
    api:'1',map_action:'map',center:view.lat.toFixed(6)+','+view.lon.toFixed(6),
    zoom:String(zoom),basemap:'roadmap',layer:'traffic',
  }).toString();
  return url.href;
}

export function MapToolbar(p: Props) {
  return <>
    <div className="map-toolbar">
      <div className="map-modes" role="group" aria-label="Earth view">
        <span><Globe2 size={14}/>3D EARTH</span>
        {Object.entries(mapModes).map(([mode,title]) => <button key={mode} aria-pressed={p.mode === mode} title={title} onClick={() => p.setMode(mode)}>{mode}</button>)}
      </div>
      <div className="map-view-actions">
        <button className="map-close-up" title="Zoom to local detail" aria-label="Zoom to local detail" onClick={()=>p.command('close-up')}><Crosshair size={16}/><span>Close-up</span></button>
        <button aria-label="Find aircraft here" title="Find aircraft around the center of this view" onClick={()=>p.command('aircraft-here')}><Plane size={16}/></button>
        {p.mapView&&<a className="map-traffic" aria-label="Open Google Maps traffic for this view" title="Open Google's live road traffic at the center of this view" href={googleTraffic(p.mapView)} target="_blank" rel="noreferrer"><CarFront size={16}/><span>Road traffic</span></a>}
        <button aria-label="Live traffic on globe" title="Show current public road measurements in Finland" disabled={p.mode==='Google 3D'} aria-pressed={p.publicRoadTraffic} onClick={p.togglePublicRoadTraffic}><CarFront size={16}/></button>
        <button aria-label="3D terrain" title="Show 3D terrain elevations" disabled={p.mode==='Google 3D'} aria-pressed={p.terrainEnabled} onClick={p.toggleTerrain}><Mountain size={17}/></button>
        <button aria-label="3D buildings" title="Show mapped 3D building shapes at close zoom" disabled={p.mode==='Google 3D'} aria-pressed={p.buildingsEnabled} onClick={p.toggleBuildings}><Building2 size={17}/></button>
        <button aria-label="4K close-up rendering" title="4K rendering after movement stops. This does not increase the source image resolution." aria-pressed={p.ultraDetail} onClick={p.toggleUltraDetail}>4K</button>
        <button aria-label="Map connections" title="Connect imagery, road traffic and ship providers" onClick={p.openConnections}><Layers size={15}/></button>
        <button aria-label="Tilt view" title="Switch between tilted and top-down views" onClick={()=>p.command('tilt')}><Rotate3D size={17}/></button>
        <button aria-label="Toggle inspector" title="Toggle contextual inspector" onClick={p.toggleInspector}>{p.inspector ? <PanelRightClose size={17}/> : <PanelRightOpen size={17}/>}</button>
        <FullscreenButton target={p.target}/>
      </div>
    </div>
    <div className="map-location-label"><small>SELECTED LOCATION</small><strong>{shortPlaceName(p.location.name)}</strong><span>{p.location.lat.toFixed(4)}°, {p.location.lon.toFixed(4)}°</span></div>
    <div className="floating-map-controls">
      <button title="Zoom in" aria-label="Zoom in" onClick={() => p.command('in')}><Plus size={18}/></button>
      <button title="Zoom out" aria-label="Zoom out" onClick={() => p.command('out')}><Minus size={18}/></button><span/>
      <button title="North up" aria-label="North up" onClick={() => p.command('north')}><Navigation size={17}/></button>
      <button title="Home globe view" aria-label="Home globe view" onClick={() => p.command('home')}><Globe2 size={17}/></button>
      <button title="Measure distance between two points" aria-label="Measure distance" onClick={() => p.command('measure')}><Ruler size={17}/></button>
      <button title="Save selected location" aria-label="Save viewpoint" onClick={p.save}><Bookmark size={17}/></button>
    </div>
    <div className="floating-layer-control"><button aria-expanded={p.layers} onClick={() => p.setLayers(!p.layers)}><Layers size={16}/>Layers<ChevronDown size={13}/></button>{p.layers && <div className="layer-popover"><label>Basemap<select aria-label="Basemap mode" value={p.mode} onChange={e => p.setMode(e.target.value)}>{Object.keys(mapModes).map(mode=><option key={mode}>{mode}</option>)}</select></label><label><input type="checkbox" checked={p.showMap} onChange={e => p.setShowMap(e.target.checked)}/>Show basemap</label><label><input type="checkbox" checked={p.showEvents} onChange={e => p.setShowEvents(e.target.checked)}/>USGS earthquakes</label>{p.setShowNaturalEvents&&<label><input type="checkbox" checked={p.showNaturalEvents} onChange={e=>p.setShowNaturalEvents?.(e.target.checked)}/>NASA natural events (7 days)</label>}{p.setShowCameras&&<label><input type="checkbox" checked={p.showCameras} disabled={!p.cameraCount} onChange={e=>p.setShowCameras?.(e.target.checked)}/>Public cameras ({p.cameraCount||0})</label>}<label><input type="checkbox" checked={p.roadTraffic} disabled={p.mode==='Google 3D'} onChange={p.toggleRoadTraffic}/>TomTom traffic flow</label><WeatherLayerControls layer={p.weatherLayer}/><p>Satellite imagery is a mosaic. The Roads base map shows labels. The external traffic link opens Google Maps for the current area.</p></div>}</div>
    <div className="map-marker-legend">{!!p.trafficCount&&<span className="traffic"><i/>Traffic reports · {p.trafficCount}</span>}{!!p.cameraCount&&p.showCameras&&<span><i/>Cameras · {p.cameraCount}</span>}{p.showEvents&&<span className="earthquake"><i/>Earthquakes</span>}{p.showNaturalEvents&&<span className="natural"><i/>Natural events</span>}</div>
  </>;
}
