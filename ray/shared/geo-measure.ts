import geodesic from 'geographiclib-geodesic';
import type { Geometry } from './annotations';
export function geometryMeasure(geometry:Geometry){
  if(geometry.type==='Point')return {length:0,area:null};
  const rings=geometry.type==='Polygon'?geometry.coordinates:[geometry.coordinates];
  const parts=rings.map(points=>{const shape=geodesic.Geodesic.WGS84.Polygon(geometry.type==='LineString');for(const [lon,lat] of points)shape.AddPoint(lat,lon);const value=shape.Compute(false,true);return {length:value.perimeter,area:Math.abs(value.area??0)};});
  return {length:parts.reduce((sum,value)=>sum+value.length,0),area:geometry.type==='Polygon'?Math.max(0,parts[0].area-parts.slice(1).reduce((sum,value)=>sum+value.area,0)):null};
}
export function measureText(geometry:Geometry){const value=geometryMeasure(geometry);const distance=value.length<1000?value.length.toLocaleString('en-GB',{maximumFractionDigits:1})+' m':(value.length/1000).toLocaleString('en-GB',{maximumFractionDigits:2})+' km';return value.area===null?(geometry.type==='Point'?'Point':distance+' line length'):(value.area<1e6?value.area.toLocaleString('en-GB',{maximumFractionDigits:0})+' m²':(value.area/1e6).toLocaleString('en-GB',{maximumFractionDigits:3})+' km²')+' · '+distance+' perimeter';}
