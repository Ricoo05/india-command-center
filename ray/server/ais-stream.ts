import WebSocket, { type RawData } from 'ws';
import { z } from 'zod';
import type { TrafficFeed, TrafficRecord } from '../shared/tracking.ts';
import type { ProviderKeys } from './provider-keys.ts';

const identity=z.number().int().min(100000000).max(999999999);
const staticData=z.object({UserID:identity,Valid:z.literal(true),Type:z.number().int(),Name:z.string().max(100),CallSign:z.string().max(50).optional(),Destination:z.string().max(200).optional(),ImoNumber:z.number().int().optional()});
const position=z.object({UserID:identity,Valid:z.literal(true),Latitude:z.number().finite().min(-90).max(90),Longitude:z.number().finite().min(-180).max(180),Sog:z.number().finite(),Cog:z.number().finite(),TrueHeading:z.number().finite().optional(),NavigationalStatus:z.number().int().optional()});
type Static=z.infer<typeof staticData>&{received:number};
type Position=z.infer<typeof position>&{observedAt:string;receivedAt:string};
export function aisTimestamp(input:unknown):string|null {
  if(typeof input!=='string')return null;
  const utc=input.match(/^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2})(?:\.(\d+))?(?:Z| \+0000 UTC)$/);
  if(!utc)return null;
  const parsed=Date.parse(utc[1]+'T'+utc[2]+'.'+(utc[3]||'0').padEnd(3,'0').slice(0,3)+'Z');
  return Number.isFinite(parsed)?new Date(parsed).toISOString():null;
}
const number=(value:number|undefined,limit:number)=>value!==undefined&&value>=0&&value<limit?value:null;
export function createAisStream(keys:ProviderKeys,connect=(url:string)=>new WebSocket(url,{perMessageDeflate:true,maxPayload:128000,handshakeTimeout:10000}),now:()=>number=Date.now) {
  const metadata=new Map<number,Static>(),positions=new Map<number,Position>();
  let socket:WebSocket|null=null,reconnect:ReturnType<typeof setTimeout>|undefined,watch:ReturnType<typeof setInterval>|undefined;
  let leaseUntil=0,retryAfter=0,lastMessageAt:string|null=null,state='idle',issue='',attempt=0;
  function clean(){
    for(const [id,row] of positions)if(now()-Date.parse(row.observedAt)>300000)positions.delete(id);
    for(const [id,row] of metadata)if(now()-row.received>86400000)metadata.delete(id);
  }
  function stop(){
    leaseUntil=0;clearTimeout(reconnect);clearInterval(watch);reconnect=undefined;watch=undefined;
    const current=socket;socket=null;current?.removeAllListeners();current?.on('error',()=>{});current?.terminate();state='idle';
  }
  function schedule(){
    if(reconnect||now()>=leaseUntil||!keys.get('aisstream'))return;
    const delay=Math.max(retryAfter-now(),Math.min(60000,1000*2**Math.min(attempt++,6))+Math.floor(Math.random()*1000));
    reconnect=setTimeout(()=>{reconnect=undefined;start();},delay);reconnect.unref();
  }
  function ingest(raw:RawData){
    const bytes=Buffer.isBuffer(raw)?raw:raw instanceof ArrayBuffer?Buffer.from(raw):Buffer.concat(raw);
    if(bytes.byteLength>128000)return;
    try {
      const packet=JSON.parse(bytes.toString('utf8'));
      if(packet.error){issue='AISStream rejected the subscription. Check account access and key.';retryAfter=now()+60000;socket?.close();return;}
      state='connected';attempt=0;issue='';
      if(packet.MessageType==='SubscriptionConfirmation')return;
      if(packet.MessageType==='ShipStaticData'){
        const parsed=staticData.safeParse(packet.Message?.ShipStaticData);if(!parsed.success)return;
        if(metadata.size>=30000&&!metadata.has(parsed.data.UserID))metadata.delete(metadata.keys().next().value!);
        metadata.set(parsed.data.UserID,{...parsed.data,received:now()});return;
      }
      if(packet.MessageType!=='PositionReport')return;
      const parsed=position.safeParse(packet.Message?.PositionReport);
      const observedAt=aisTimestamp(packet.MetaData?.time_utc);
      if(!parsed.success||!observedAt||now()-Date.parse(observedAt)>300000||Date.parse(observedAt)>now()+30000)return;
      if(packet.MetaData?.MMSI!==parsed.data.UserID)return;
      const previous=positions.get(parsed.data.UserID);
      if(previous&&previous.observedAt>observedAt)return;
      if(positions.size>=15000&&!previous)positions.delete(positions.keys().next().value!);
      positions.set(parsed.data.UserID,{...parsed.data,observedAt,receivedAt:new Date(now()).toISOString()});lastMessageAt=observedAt;
    }catch{/* Reject malformed frames without exposing upstream payloads or credentials. */}
  }
  function start(){
    if(socket||reconnect||now()<retryAfter||now()>=leaseUntil||!keys.get('aisstream'))return;
    state='connecting';
    try{
      const current=connect('wss://stream.aisstream.io/v0/stream');socket=current;
      current.on('open',()=>{
        if(socket!==current)return;
        current.send(JSON.stringify({APIKey:keys.get('aisstream'),BoundingBoxes:[[[-90,-180],[90,180]]],FilterMessageTypes:['PositionReport','ShipStaticData']}));
      });
      current.on('message',ingest);
      current.on('error',()=>{issue='The AISStream connection failed. Reconnecting with backoff.';});
      current.on('close',()=>{if(socket===current){socket=null;state='reconnecting';schedule();}});
    }catch{socket=null;state='reconnecting';issue='AISStream could not be reached.';schedule();}
    if(!watch){watch=setInterval(()=>{clean();if(now()>=leaseUntil)stop();},15000);watch.unref();}
  }
  function snapshot():TrafficFeed&{connection:string;receivedCount:number} {
    const configured=!!keys.get('aisstream');
    if(configured){leaseUntil=now()+60000;start();}
    clean();const records:TrafficRecord[]=[];
    for(const [mmsi,row] of positions){
      const info=metadata.get(mmsi);if(!info||info.Type<60||info.Type>89)continue;
      records.push({id:'vessel:'+mmsi,kind:'vessel',name:info.Name.trim()||'Vessel '+mmsi,lat:row.Latitude,lon:row.Longitude,
        observedAt:row.observedAt,provider:'AISStream',sourceUrl:'https://aisstream.io/',speedKnots:number(row.Sog,102.3),heading:number(row.TrueHeading,360)??number(row.Cog,360),altitudeFeet:null,type:info.Type>=80?'Tanker':info.Type>=70?'Cargo':'Passenger',
        details:{MMSI:String(mmsi),'Call sign':info.CallSign?.trim()||'Unknown','Reported destination':info.Destination?.trim()||'Unknown',
          IMO:info.ImoNumber?String(info.ImoNumber):'Unknown','Received locally':row.receivedAt,'Position timestamp':'Provider message time; vessel UTC-second field is not a full timestamp','Navigation status':({0:'Under way using engine',1:'At anchor',5:'Moored'} as Record<number,string>)[row.NavigationalStatus??-1]||'Other / unknown'}});
    }
    records.sort((a,b)=>b.observedAt.localeCompare(a.observedAt));
    return {status:!configured?'OFFLINE':state==='connected'?'OK':'PARTIAL',connection:configured?state:'not configured',receivedCount:records.length,records:records.slice(0,2000),
      provider:'AISStream',sourceUrl:'https://aisstream.io/',licenseUrl:'https://aisstream.io/documentation',
      coverage:'Commercial vessel reports received since this stream connected. Receiver coverage has gaps, especially offshore. Up to 2,000 most recent eligible reports are displayed; positions expire after five minutes. Ship type must be received before a vessel can appear.',
      generatedAt:lastMessageAt,retrievedAt:configured?new Date(now()).toISOString():null,cached:false,refreshSeconds:15,
      error:!configured?'Connect an AISStream key in Map connections.':issue||undefined};
  }
  return {snapshot,close:stop};
}
