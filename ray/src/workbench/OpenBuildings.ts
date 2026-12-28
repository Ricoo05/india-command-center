import { VectorTile } from '@mapbox/vector-tile';
import { PbfReader } from 'pbf';
import { Cartographic, WebMercatorTilingScheme } from 'cesium';
import { distanceKm } from '../../shared/model';

type Building = {
  rings: number[][];
  lat: number;
  lon: number;
  height: number;
  base: number;
};

const tileJsonUrl='https://tiles.openfreemap.org/planet';
const tileLevel=14;
const tileCache=new Map<string,Building[]>();
const scheme=new WebMercatorTilingScheme();
let tileTemplate: Promise<string>|undefined;

function getTileTemplate() {
  tileTemplate??=fetch(tileJsonUrl,{signal:AbortSignal.timeout(8000)}).then(async response=>{
    if(!response.ok)throw Error('Building source unavailable');
    const metadata=await response.json();
    const template:unknown=metadata.tiles?.[0];
    if(typeof template!=='string'||!/^https:\/\/tiles\.openfreemap\.org\/planet\/[a-z0-9_]+\/\{z\}\/\{x\}\/\{y\}\.pbf$/i.test(template))
      throw Error('Unexpected building source URL');
    return template;
  }).catch(error=>{tileTemplate=undefined;throw error;});
  return tileTemplate;
}

async function fetchBuildings(template:string,x:number,y:number,signal:AbortSignal) {
  const url=template.replace('{z}',String(tileLevel)).replace('{x}',String(x)).replace('{y}',String(y));
  const saved=tileCache.get(url);
  if(saved)return saved;
  const response=await fetch(url,{signal:AbortSignal.any([signal,AbortSignal.timeout(9000)])});
  if(response.status===404||response.status===204)return [];
  if(!response.ok)throw Error('Building tile unavailable');
  const buffer=await response.arrayBuffer();
  if(buffer.byteLength>5_000_000)throw Error('Building tile too large');
  const tile=new VectorTile(new PbfReader(new Uint8Array(buffer)));
  const layer=tile.layers.building;
  const shapes: Building[]=[];
  for(let i=0;layer&&i<layer.length;i++){
    const feature=layer.feature(i);
    const {render_height:height,render_min_height:base=0,hide_3d:hide}=feature.properties;
    if(feature.type!==3||hide===true||hide===1||typeof height!=='number'||
       !Number.isFinite(height)||height<=0||height>1500||typeof base!=='number'||!Number.isFinite(base)||base<0||base>=height)continue;
    const geometry=feature.toGeoJSON(x,y,tileLevel).geometry;
    if(geometry.type!=='Polygon'&&geometry.type!=='MultiPolygon')continue;
    for(const polygon of geometry.type==='Polygon'?[geometry.coordinates]:geometry.coordinates){
      if(!polygon.length||polygon.length>14||polygon.some(ring=>ring.length<4||ring.length>350))continue;
      const edge=polygon[0].slice(0,-1);
      const lon=edge.reduce((sum,point)=>sum+point[0],0)/edge.length;
      const lat=edge.reduce((sum,point)=>sum+point[1],0)/edge.length;
      const rings=polygon.map(ring=>ring.slice(0,-1).flatMap(point=>point.slice(0,2)));
      if(!Number.isFinite(lat)||!Number.isFinite(lon)||rings.some(ring=>ring.some(value=>!Number.isFinite(value))))continue;
      shapes.push({rings,lat,lon,height,base});
    }
  }
  if(tileCache.size>=24)tileCache.delete(tileCache.keys().next().value!);
  tileCache.set(url,shapes);
  return shapes;
}

export async function buildingsNear(lat:number,lon:number,signal:AbortSignal) {
  const point=scheme.positionToTileXY(Cartographic.fromDegrees(lon,lat),tileLevel);
  if(!point)return {buildings:[],partial:false};
  const template=await getTileTemplate();
  signal.throwIfAborted();
  const n=2**tileLevel;
  const requests:Promise<Building[]>[]=[];
  for(let dx=-1;dx<=1;dx++)for(let dy=-1;dy<=1;dy++){
    const y=point.y+dy;
    if(y>=0&&y<n)requests.push(fetchBuildings(template,(point.x+dx+n)%n,y,signal));
  }
  const results=await Promise.allSettled(requests);
  signal.throwIfAborted();
  if(results.every(result=>result.status==='rejected'))throw Error('Building tiles unavailable');
  const center={lat,lon};
  const keys=new Set<string>();
  const close=results.flatMap(result=>result.status==='fulfilled'?result.value:[]).flatMap(building=>{
    const distance=distanceKm(center,building);
    if(distance>1.2)return [];
    const key=`${building.lat.toFixed(6)},${building.lon.toFixed(6)},${building.height},${building.base}`;
    if(keys.has(key))return [];
    keys.add(key);
    return [{building,distance}];
  });
  return {
    buildings:close.sort((a,b)=>a.distance-b.distance).slice(0,800).map(result=>result.building),
    partial:results.some(result=>result.status==='rejected'),
  };
}
