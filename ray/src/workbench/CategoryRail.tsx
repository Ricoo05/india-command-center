import { Video, Plane, Ship, Activity, Leaf, Layers, ArrowUpRight, Radio } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';

type Category={id:string;name:string;icon:LucideIcon;count:number;detail:string;visible:boolean;toggle:()=>void;open:()=>void;color:string};
type Props={earthquakes:number;natural:number;cameras:number;aircraft:number;aircraftStatus:string;vessels:number;vesselStatus:string;reports:number;reportStatus:string;earthquakeStatus:string;naturalStatus:string;visible:Record<string,boolean>;onToggle:(key:string)=>void;onOpen:(key:string)=>void;onAll:(visible:boolean)=>void};
export function CategoryRail(p:Props){
 const categories:Category[]=[
  {id:'reports',name:'Incident reports',icon:Radio,count:p.reports,detail:p.reportStatus,color:'#e5aeae',visible:p.visible.reports,toggle:()=>p.onToggle('reports'),open:()=>p.onOpen('reports')},
  {id:'cameras',name:'Cameras',icon:Video,count:p.cameras,detail:p.cameras?'Loaded nearby sources':'Find public coverage',color:'#77c9d7',visible:p.visible.cameras,toggle:()=>p.onToggle('cameras'),open:()=>p.onOpen('cameras')},
  {id:'aviation',name:'Aviation',icon:Plane,count:p.aircraft,detail:p.aircraftStatus,color:'#84d9ff',visible:p.visible.aviation,toggle:()=>p.onToggle('aviation'),open:()=>p.onOpen('aviation')},
  {id:'maritime',name:'Maritime',icon:Ship,count:p.vessels,detail:p.vesselStatus,color:'#7bbdb0',visible:p.visible.maritime,toggle:()=>p.onToggle('maritime'),open:()=>p.onOpen('maritime')},
  {id:'earthquakes',name:'Earthquakes',icon:Activity,count:p.earthquakes,detail:p.earthquakeStatus==='OK'?'USGS · selected time range':p.earthquakeStatus,color:'#d2aa75',visible:p.visible.earthquakes,toggle:()=>p.onToggle('earthquakes'),open:()=>p.onOpen('events')},
  {id:'environment',name:'Natural events',icon:Leaf,count:p.natural,detail:p.naturalStatus==='OK'?'NASA EONET · 7 days':p.naturalStatus,color:'#99bb86',visible:p.visible.environment,toggle:()=>p.onToggle('environment'),open:()=>p.onOpen('environment')},
 ];
 return <aside className="category-rail" aria-label="Observation layers"><header><Layers size={13}/><span>LAYERS &amp; FILTERS</span></header><div className="category-list">{categories.map(c=><div className="category-row" key={c.id} style={{'--category-color':c.color} as React.CSSProperties}><button className="category-visibility" aria-label={`${c.visible?'Hide':'Show'} ${c.name.toLowerCase()} layer`} aria-pressed={c.visible} onClick={c.toggle} title={`${c.visible?'Hide':'Show'} map markers`}><c.icon size={13}/></button><button className="category-open" onClick={c.open} aria-label={`Explore ${c.name.toLowerCase()}`}><span>{c.name}<small>{c.detail}</small></span><b>{c.count.toLocaleString('en-GB')}</b></button></div>)}</div><footer><button onClick={()=>p.onAll(true)}>Show all</button><button onClick={()=>p.onAll(false)}>Hide all</button></footer><a href="https://www.usgs.gov/programs/earthquake-hazards" target="_blank" rel="noreferrer">Coverage varies by source <ArrowUpRight size={11}/></a></aside>;
}
