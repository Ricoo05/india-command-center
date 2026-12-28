import type { Location } from './model';
export type ImageryMetadata = { status: 'OK' | 'OFFLINE'; latestDate?: string; earliestDate?: string; error?: string; retrievedAt?: string };
// NASA EPSG:4326 / 250m matrix 8: 512px tiles, 1.125 degrees each,
// 320 columns × 160 rows. Positions stay continuous across the date line.
export function imageryTiles(location:Location,date:string,size=1600) {
  const west=location.lon-1.8,east=location.lon+1.8,north=Math.min(90,location.lat+1.8),south=Math.max(-90,location.lat-1.8),span=1.125;
  const tiles:{url:string;x:number;y:number;width:number;height:number}[]=[];
  for(let row=Math.max(0,Math.floor((90-north)/span));row<=Math.min(159,Math.ceil((90-south)/span)-1);row++) {
    for(let col=Math.floor((west+180)/span);col<=Math.ceil((east+180)/span)-1;col++) {
      tiles.push({url:`https://gibs.earthdata.nasa.gov/wmts/epsg4326/best/MODIS_Terra_CorrectedReflectance_TrueColor/default/${date}/250m/8/${row}/${((col%320)+320)%320}.jpg`,x:(col*span-180-west)/(east-west)*size,y:(north-(90-row*span))/(north-south)*size,width:span/(east-west)*size,height:span/(north-south)*size});
    }
  }
  return tiles;
}
export function completedDataDate(latestDate:string,now=new Date()) {
  const completed=new Date(Date.UTC(now.getUTCFullYear(),now.getUTCMonth(),now.getUTCDate())-86400000).toISOString().slice(0,10);
  return latestDate>completed?completed:latestDate;
}
export function latestDataDate(latestDate:string,daysBack:number,now=new Date()) {
  if (!latestDate) return '';
  return new Date(Date.parse(completedDataDate(latestDate,now)+'T00:00:00Z')-daysBack*86400000).toISOString().slice(0,10);
}
export function imageryUrl(location: Location, date: string, size = 600) {
  const span = 1.8;
  const params = new URLSearchParams({ SERVICE:'WMS', REQUEST:'GetMap', VERSION:'1.1.1', LAYERS:'MODIS_Terra_CorrectedReflectance_TrueColor', STYLES:'', FORMAT:'image/jpeg', TRANSPARENT:'false', SRS:'EPSG:4326', BBOX:`${Math.max(-180,location.lon-span)},${Math.max(-90,location.lat-span)},${Math.min(180,location.lon+span)},${Math.min(90,location.lat+span)}`, WIDTH:String(size), HEIGHT:String(size), TIME:date });
  return `https://gibs.earthdata.nasa.gov/wms/epsg4326/best/wms.cgi?${params}`;
}
