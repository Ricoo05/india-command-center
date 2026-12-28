import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase } from '../server/database.ts';
import { createTrafficProviders } from '../server/tracking.ts';
import { createFlightRoutes } from '../server/flight-routes.ts';
test('airline positions preserve report times, omit flagged and stale records and coalesce requests',async()=>{
 const db=openDatabase(':memory:');let calls=0;const now=Date.now();const row={hex:'abcdef',flight:'BAW123 ',lat:51.5,lon:-.4,seen_pos:2,gs:250,track:91,alt_baro:12000,t:'A320'};
 const source=createTrafficProviders(db,async()=>{calls++;return Response.json({now,ac:[row,{...row,hex:'abcdea',dbFlags:1},{...row,hex:'abcdeb',flight:'PRIVATE'},{...row,hex:'abcdec',seen_pos:121},{...row,hex:'abcded',lat:100}]});});
 try{const [feed]=await Promise.all([source.aviation(51,-.4),source.aviation(51,-.4)]);assert.equal(calls,1);assert.equal(feed.records.length,1);assert.equal(feed.records[0].observedAt,new Date(now-2000).toISOString());assert.equal(feed.records[0].altitudeFeet,12000);assert.equal(feed.records[0].details.Route,'Not supplied by this source');assert.equal((await source.aviation(51,-.4)).cached,true);}finally{db.close();}
});
test('old aircraft source poll time cannot turn old positions into recent reports',async()=>{const db=openDatabase(':memory:');const source=createTrafficProviders(db,async()=>Response.json({now:Date.now()-300000,ac:[{hex:'abcdef',flight:'BAW123',lat:51,lon:0,seen_pos:0}]}));try{assert.equal((await source.aviation(51,0)).records.length,0);}finally{db.close();}});
test('AIS uses timestampExternal rather than UTC-second field and excludes sentinel values and unsupported ship types',async()=>{
 const db=openDatabase(':memory:');const now=Date.now();const meta=(mmsi:number,shipType:number)=>({mmsi,shipType,name:'TEST SHIP',callSign:'TEST',destination:'REPORTED',timestamp:now-10000});const point=(mmsi:number,time=now)=>({geometry:{type:'Point',coordinates:[24.9,60.1]},properties:{mmsi,timestamp:42,timestampExternal:time,sog:102.3,cog:360,heading:511,navStat:5}});
 const source=createTrafficProviders(db,async url=>Response.json(String(url).endsWith('/vessels')?[meta(1,70),meta(2,30),meta(3,80)]:{dataUpdatedTime:new Date(now).toISOString(),features:[point(1),point(2),point(3,now-400000)]}));
 try{const feed=await source.maritime(60,25);assert.equal(feed.records.length,1);const ship=feed.records[0];assert.equal(ship.observedAt,new Date(now).toISOString());assert.equal(ship.speedKnots,null);assert.equal(ship.heading,null);assert.equal(ship.type,'Cargo');assert.match(feed.coverage,/not worldwide/);}finally{db.close();}
});
test('traffic outages are isolated and repeated requests enter cooldown',async()=>{const db=openDatabase(':memory:');let calls=0;const source=createTrafficProviders(db,async()=>{calls++;return new Response('Rate limited',{status:429});});try{const result=await source.aviation(0,0);assert.equal(result.status,'OFFLINE');assert.equal(result.records.length,0);assert.equal(result.retrievedAt,null);await source.aviation(0,0);assert.equal(calls,1);}finally{db.close();}});
test('aircraft timeouts preserve a bounded historical snapshot for the exact search',async({mock})=>{
 const now=Date.now();
 mock.timers.enable({apis:['Date'],now});
 const db=openDatabase(':memory:');
 let available=true;
 const aircraft={hex:'abcdef',flight:'BAW123',lat:51.47,lon:-.45,seen_pos:0,alt_baro:9000};
 const source=createTrafficProviders(db,async()=>{
  if(!available)throw new DOMException('Source request timed out','TimeoutError');
  return Response.json({now:Date.now(),ac:[aircraft]});
 });
 try{
  const first=await source.aviation(51.47,-.45,100);
  assert.equal(first.records.length,1);
  available=false;
  mock.timers.setTime(now+31_000);
  const degraded=await source.aviation(51.47,-.45,100);
  assert.equal(degraded.status,'OFFLINE');
  assert.deepEqual(degraded.records,[]);
  assert.equal(degraded.retrievedAt,null);
  assert.deepEqual(degraded.lastAircraftSnapshot,{capturedAt:first.retrievedAt,records:first.records});
  assert.deepEqual((await source.aviation(51.47,-.45,100)).lastAircraftSnapshot,degraded.lastAircraftSnapshot);
  assert.equal((await source.aviation(51.47,-.45,50)).lastAircraftSnapshot,undefined);
  available=true;
  mock.timers.setTime(now+92_000);
  const recovered=await source.aviation(51.47,-.45,100);
  assert.equal(recovered.status,'OK');
  assert.equal(recovered.lastAircraftSnapshot,undefined);
  assert.notEqual(recovered.records[0].observedAt,first.records[0].observedAt);
  available=false;
  mock.timers.setTime(now+692_001);
  assert.equal((await source.aviation(51.47,-.45,100)).lastAircraftSnapshot,undefined);
 }finally{db.close();}
});
test('world aviation samples documented search circles, deduplicates aircraft and reports failed areas',async()=>{
 const db=openDatabase(':memory:');const calls:string[]=[];const now=Date.now();
 const source=createTrafficProviders(db,async input=>{
  const url=String(input);calls.push(url);
  if(url.includes('/13.2000/'))return new Response(null,{status:503});
  return Response.json({now,ac:[{hex:url.includes('/35.5500/')?'ABCDEF':'abcdef',flight:'BAW123',lat:51,lon:0,seen_pos:0},{hex:'abcdea',flight:'BAW124',lat:51,lon:0,seen_pos:0,dbFlags:8}]});
 });
 try{
  const [feed,shared]=await Promise.all([source.aviationWorld(),source.aviationWorld()]);
  assert.equal(feed,shared);
  assert.equal(calls.length,12);
  assert.ok(calls.every(url=>url.endsWith('/250')));
  assert.equal(feed.records.length,1);
  assert.equal(feed.status,'PARTIAL');
  assert.match(feed.error??'',/Bengaluru/);
  assert.deepEqual(feed.areas?.filter(area=>area.status!=='OK').map(area=>area.name),['Bengaluru']);
  assert.equal(feed.areas?.find(area=>area.name==='Tokyo')?.reportCount,1);
  assert.equal((await source.aviationWorld()).cached,true);
 }finally{db.close();}
});
test('ship overview merges open AIS by position time and stays usable without a stream key',async()=>{
 const db=openDatabase(':memory:');
 const now=Date.now(),mmsi=258123456;
 const utc=(time:number)=>new Date(time).toISOString();
 const norwegian=(time:number,ship_type=70,id=mmsi,coordinates=[[7.1,63.1],[7.2,63.2]])=>({
  geometry:{type:'LineString',coordinates},properties:{mmsi:id,ship_type,ship_name:'Norwegian test ship',
   date_time_utc:utc(time).slice(0,-1),speed:8,cog:90,true_heading:511,status:0,imo:12345,description:'Fixture'},
 });
 let calls=0;
 const source=createTrafficProviders(db,async input=>{
  calls++;
  const url=String(input);
  if(url.includes('kystverket'))return Response.json({type:'FeatureCollection',features:[
   norwegian(now-1000),norwegian(now-1000,35,258123457),norwegian(now-301000,70,258123458),norwegian(now-1000,80,258123459,[]),
  ]});
  if(url.endsWith('/vessels'))return Response.json([{mmsi,shipType:70,name:'Fintraffic test ship',callSign:'TEST',destination:'TEST',timestamp:now-10000}]);
  return Response.json({dataUpdatedTime:utc(now),features:[{geometry:{type:'Point',coordinates:[7.0,63.0]},properties:{mmsi,timestampExternal:now-2000,sog:8,cog:90,navStat:0}}]});
 });
 try{
  const stream={status:'OFFLINE' as const,connection:'not configured',receivedCount:0,records:[],provider:'AISStream',sourceUrl:'https://aisstream.io/',licenseUrl:'https://aisstream.io/documentation',coverage:'Optional',generatedAt:null,retrievedAt:null,cached:false,refreshSeconds:15};
  const [feed]=await Promise.all([source.maritimeOverview(stream),source.maritimeOverview(stream)]);
  assert.equal(calls,3);
  assert.equal(feed.status,'OK');
  assert.equal(feed.sources.find(value=>value.provider==='AISStream')?.status,'NOT_CONNECTED');
  assert.equal(feed.refreshSeconds,60);
  assert.equal(feed.records.length,1);
  assert.equal(feed.records[0].name,'Norwegian test ship');
  assert.equal(feed.records[0].observedAt,utc(now-1000));
  assert.deepEqual([feed.records[0].lon,feed.records[0].lat,feed.records[0].heading],[7.2,63.2,90]);
 }finally{db.close();}
});
test('ship overview continues to show Fintraffic reports when Norwegian AIS fails',async()=>{
 const db=openDatabase(':memory:');
 const now=Date.now(),time=new Date(now).toISOString(),mmsi=230123456;
 const source=createTrafficProviders(db,async input=>{
  const url=String(input);
  if(url.includes('kystverket'))return new Response(null,{status:503});
  if(url.endsWith('/vessels'))return Response.json([{mmsi,shipType:80,name:'Test tanker',callSign:'TEST',destination:'TEST',timestamp:now}]);
  return Response.json({dataUpdatedTime:time,features:[{geometry:{type:'Point',coordinates:[24,60]},properties:{mmsi,timestampExternal:now,sog:4,cog:90,navStat:0}}]});
 });
 try{
  const feed=await source.maritimeOverview({status:'OFFLINE',connection:'not configured',receivedCount:0,records:[],provider:'AISStream',sourceUrl:'https://aisstream.io/',licenseUrl:'https://aisstream.io/documentation',coverage:'Optional',generatedAt:null,retrievedAt:null,cached:false,refreshSeconds:15});
  assert.equal(feed.status,'PARTIAL');
  assert.equal(feed.records[0].type,'Tanker');
  assert.equal(feed.sources.find(value=>value.provider==='Norwegian Coastal Administration')?.status,'OFFLINE');
 }finally{db.close();}
});
test('standing routes reject invalid callsigns, validate the match, and coalesce lookups',async()=>{
 const db=openDatabase(':memory:');const calls:string[]=[];
 const lookup=createFlightRoutes(db,async input=>{
  const url=String(input);calls.push(url);
  return Response.json({callsign:'BAW117',_airports:[
   {name:'Heathrow',icao:'EGLL',iata:'LHR',location:'London',lat:51.47,lon:-.46},
   {name:'Kennedy International',icao:'KJFK',iata:'JFK',location:'New York',lat:40.64,lon:-73.78},
  ]});
 });
 try{
  assert.throws(()=>lookup('../foo'),/Invalid airline callsign/);
  const [first,second]=await Promise.all([lookup('BAW117'),lookup('BAW117')]);
  assert.equal(first,second);
  assert.equal(calls.length,1);
  assert.equal(first.route?.airports[1].city,'New York');
  assert.match(calls[0],/\/BA\/BAW117\.json$/);
  assert.equal((await lookup('BAW118')).route,null);
 }finally{db.close();}
});
