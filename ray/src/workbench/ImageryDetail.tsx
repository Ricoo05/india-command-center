import { useEffect, useState } from 'react';

type Metadata = {resolution:number;date:string|null;source:string|null;url:string};
const service='https://services.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer';
const cache=new Map<string,Metadata|null>();

function imageryUrl(lat:number,lon:number) {
  const params=new URLSearchParams({
    f:'json',geometry:lon+','+lat,geometryType:'esriGeometryPoint',sr:'4326',
    layers:'all:0',tolerance:'1',returnGeometry:'false',imageDisplay:'1440,900,96',
    mapExtent:[lon-.01,lat-.01,lon+.01,lat+.01].join(','),
  });
  return service+'/identify?'+params;
}

export function ImageryDetail({lat,lon,onResolution}:{lat:number;lon:number;onResolution?:(value:number|null)=>void}) {
  const key=imageryUrl(lat,lon);
  const [result,setResult]=useState<{key:string;metadata:Metadata|null}|null>(null);
  useEffect(()=>{onResolution?.(result?.key===key?result.metadata?.resolution??null:null);},[result,key,onResolution]);
  useEffect(()=>()=>onResolution?.(null),[onResolution]);
  useEffect(()=>{
    const abort=new AbortController();
    const cached=cache.get(key);
    if(cached!==undefined){setResult({key,metadata:cached});return;}
    fetch('/api/imagery/detail?'+new URLSearchParams({lat:String(lat),lon:String(lon)}),{signal:AbortSignal.any([abort.signal,AbortSignal.timeout(20000)])}).then(async response=>{
      if(!response.ok)throw Error('Imagery metadata unavailable');
      const {metadata}=await response.json() as {metadata:Metadata|null};
      if(abort.signal.aborted)return;
      if(cache.size>=24)cache.delete(cache.keys().next().value!);
      cache.set(key,metadata);
      setResult({key,metadata});
    }).catch(()=>{if(!abort.signal.aborted)setResult({key,metadata:null});});
    return()=>abort.abort();
  },[key,lat,lon]);
  if(result?.key!==key)return null;
  const detail=result.metadata;
  if(!detail)return <span>Source detail unavailable at view center</span>;
  const resolution=detail.resolution<1
    ?Math.round(detail.resolution*100)+' cm per source pixel'
    :detail.resolution+' m per source pixel';
  return <a className="native-imagery-credit" href={detail.url} target="_blank" rel="noreferrer"
    title="Provider metadata at the view center. Nearby mosaic tiles can differ.">
    {resolution}{detail.date?' · '+detail.date:''}{detail.source?' · '+detail.source:''}
  </a>;
}
