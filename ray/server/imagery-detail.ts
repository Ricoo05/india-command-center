import type { openDatabase } from './database.ts';
export function createImageryDetail(db:ReturnType<typeof openDatabase>,request:typeof fetch=fetch){
  const pending=new Map<string,Promise<unknown>>();
  return function detail(lat:number,lon:number):Promise<unknown>{
    lat=Math.round(lat*500)/500;lon=Math.round(lon*500)/500;
    const key='imagery-detail:'+lat+':'+lon,cached=db.cached(key);if(cached)return Promise.resolve(cached);
    const running=pending.get(key);if(running)return running;
    if(pending.size>=8)return Promise.resolve({metadata:null,error:'Imagery details are busy. Try again shortly.'});
    const job=(async()=>{
      try{
        const params=new URLSearchParams({f:'json',geometry:lon+','+lat,geometryType:'esriGeometryPoint',sr:'4326',layers:'all:0',tolerance:'1',returnGeometry:'false',imageDisplay:'1440,900,96',mapExtent:[lon-.01,lat-.01,lon+.01,lat+.01].join(',')});
        const url='https://services.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/identify?'+params;
        const response=await request(url,{redirect:'error',signal:AbortSignal.timeout(16000)});
        if(!response.ok)throw Error();
        const text=await response.text();if(text.length>1_000_000)throw Error();
        const data=JSON.parse(text),attributes=data.results?.find((item:{layerName?:string})=>item.layerName==='World Imagery')?.attributes;
        const resolution=Number(attributes?.['RESOLUTION (M)']);if(!Number.isFinite(resolution)||resolution<=0||resolution>100000)throw Error();
        const stamp=attributes['DATE (YYYYMMDD)'],date=typeof stamp==='string'&&/^\d{8}$/.test(stamp)?stamp.slice(0,4)+'-'+stamp.slice(4,6)+'-'+stamp.slice(6):null;
        const result={metadata:{resolution,date:date&&Number.isFinite(Date.parse(date))&&Date.parse(date)<=Date.now()+86400000?date:null,source:typeof attributes.SOURCE==='string'?attributes.SOURCE.slice(0,80):null,url},retrievedAt:new Date().toISOString()};
        db.cache(key,result,600);return result;
      }catch{const result={metadata:null,error:'Source detail unavailable at view center'};db.cache(key,result,30);return result;}
      finally{pending.delete(key);}
    })();pending.set(key,job);return job;
  };
}
