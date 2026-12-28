import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import type { Connections, ProviderId } from '../shared/connections.ts';

const names={google:'GOOGLE_MAPS_API_KEY',tomtom:'TOMTOM_API_KEY',aisstream:'AISSTREAM_API_KEY'} as const;
export type ProviderKeys=ReturnType<typeof createProviderKeys>;
export function createProviderKeys(file=resolve('.local/provider-keys.json'),environment:NodeJS.ProcessEnv=process.env) {
  let saved:Partial<Record<ProviderId,string>>={};
  try {
    const data:unknown=JSON.parse(readFileSync(file,'utf8'));
    if(data&&typeof data==='object')for(const id of Object.keys(names) as ProviderId[]){
      const value=(data as Record<string,unknown>)[id];
      if(typeof value==='string'&&/^[A-Za-z0-9_.-]{16,256}$/.test(value))saved[id]=value;
    }
  }catch{/* Missing or unreadable local credentials are reported as unconfigured. */}
  function get(id:ProviderId){return saved[id]||environment[names[id]]?.trim()||'';}
  return {
    get,
    save(id:ProviderId,value:string){
      if(!/^[A-Za-z0-9_.-]{16,256}$/.test(value))throw Error('Enter a valid provider key.');
      const next={...saved,[id]:value};
      mkdirSync(dirname(file),{recursive:true});
      const temp=file+'.'+crypto.randomUUID()+'.tmp';
      writeFileSync(temp,JSON.stringify(next),{mode:0o600,flag:'wx'});
      renameSync(temp,file);saved=next;
    },
    status():Connections{return {providers:[
      {id:'google',name:'Google 3D imagery',configured:!!get('google'),description:'Photographic 3D surfaces where Google has coverage. Captured imagery, not live video.',setupUrl:'https://developers.google.com/maps/documentation/tile/cloud-setup',billing:'Requires a Google Cloud billing account and the Map Tiles API. Provider charges may apply.'},
      {id:'tomtom',name:'Live road traffic',configured:!!get('tomtom'),description:'TomTom traffic-flow colours over the globe. Coverage and reporting delay vary.',setupUrl:'https://developer.tomtom.com/',billing:'Uses your TomTom account quota. OMNIS limits new traffic tiles to 500 per UTC day.'},
      {id:'aisstream',name:'Global ship stream',configured:!!get('aisstream'),description:'Receiver-based commercial vessel reports. Coverage gaps remain, especially offshore.',setupUrl:'https://aisstream.io/',billing:'Requires an AISStream account key. The service has no delivery guarantee.'},
    ]};},
  };
}
