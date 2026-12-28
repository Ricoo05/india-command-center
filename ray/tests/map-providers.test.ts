import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type WebSocket from 'ws';
import { createProviderKeys } from '../server/provider-keys.ts';
import { createGoogleTiles } from '../server/google-tiles.ts';
import { createRoadTraffic } from '../server/road-traffic.ts';
import { aisTimestamp, createAisStream } from '../server/ais-stream.ts';
import { openDatabase } from '../server/database.ts';
import { createImageryDetail } from '../server/imagery-detail.ts';

const privateFixture='fixture-private-provider-key';
test('imagery details coalesce, retain native resolution/date and cache the publisher response',async()=>{
  const db=openDatabase(':memory:');let calls=0;
  const detail=createImageryDetail(db,async input=>{calls++;assert.match(String(input),/^https:\/\/services\.arcgisonline\.com\/ArcGIS\/rest\/services\/World_Imagery\/MapServer\/identify\?/);return Response.json({results:[{layerName:'World Imagery',attributes:{'RESOLUTION (M)':'0.34','DATE (YYYYMMDD)':'20250517',SOURCE:'Fixture publisher'}}]});});
  try{const [a,b]=await Promise.all([detail(55.8663,-4.2639),detail(55.8663,-4.2639)]);assert.deepEqual(a,b);assert.equal(calls,1);assert.equal((a as {metadata:{resolution:number}}).metadata.resolution,.34);await detail(55.8663,-4.2639);assert.equal(calls,1);}finally{db.close();}
});
function temporaryKeys(environment:NodeJS.ProcessEnv={}){
  const directory=mkdtempSync(join(tmpdir(),'omnis-provider-test-'));
  const path=join(directory,'keys.json');
  return {keys:createProviderKeys(path,environment),path,close:()=>rmSync(directory,{recursive:true,force:true})};
}
test('provider keys persist locally while status contains no secret values',()=>{
  const fixture=temporaryKeys();try{
    assert.equal(fixture.keys.status().providers[0].configured,false);
    fixture.keys.save('google',privateFixture);
    assert.equal(createProviderKeys(fixture.path,{}).get('google'),privateFixture);
    assert.equal(fixture.keys.status().providers[0].configured,true);
    assert.ok(!JSON.stringify(fixture.keys.status()).includes(privateFixture));
    assert.throws(()=>fixture.keys.save('google','bad\nGOOGLE_MAPS_API_KEY=x'));
  }finally{fixture.close();}
});
test('Google tile proxy rewrites child URLs, retains attribution and never returns the key',async()=>{
  const fixture=temporaryKeys({GOOGLE_MAPS_API_KEY:privateFixture}),db=openDatabase(':memory:');
  const urls:string[]=[];
  const provider=createGoogleTiles(db,fixture.keys,async input=>{
    const url=new URL(String(input));urls.push(url.href);assert.equal(url.searchParams.get('key'),privateFixture);
    if(url.pathname.endsWith('root.json'))return Response.json({asset:{version:'1.1',copyright:'Google Maps; fixture provider'},root:{content:{uri:'./datasets/test/tile.json?session=fixture&key=provider-supplied-key'}}});
    return Response.json({asset:{copyright:'Keep this credit'},root:{content:{uri:'https://tile.googleapis.com/v1/3dtiles/datasets/test/mesh.glb?session=fixture&key=provider-supplied-key'}}});
  });
  try{
    const result=await provider.fetchTile();const text=String(result.body);assert.ok(!text.includes(privateFixture));assert.ok(!text.includes('provider-supplied-key'));
    const root=JSON.parse(text);assert.equal(root.asset.copyright,'Google Maps; fixture provider');
    assert.match(root.root.content.uri,/^\/api\/google\/3d\/tile\/[a-f0-9]{64}$/);
    const child=await provider.fetchTile(root.root.content.uri.split('/').at(-1));assert.match(String(child.body),/Keep this credit/);
    assert.equal(urls.length,2);assert.match(urls[1],/\/v1\/3dtiles\/datasets\/test\/tile.json/);
    await assert.rejects(provider.fetchTile('unissued-token'),/expired/);
  }finally{db.close();fixture.close();}
});
test('Google proxy rejects external child targets and bounds new daily root sessions',async()=>{
  const fixture=temporaryKeys({GOOGLE_MAPS_API_KEY:privateFixture}),db=openDatabase(':memory:');let external=false,calls=0;
  const provider=createGoogleTiles(db,fixture.keys,async()=>{calls++;return Response.json({root:{content:{uri:external?'https://attacker.example/tile.glb':'./datasets/test/mesh.glb'}}});});
  try{
    await provider.fetchTile();external=true;
    await assert.rejects(provider.fetchTile(),/unsupported tile URL/);external=false;
    await provider.fetchTile();await assert.rejects(provider.fetchTile(),/three imagery sessions/);assert.equal(calls,3);
  }finally{db.close();fixture.close();}
});
test('traffic tiles validate coordinates, authenticate with a header and coalesce cached requests',async()=>{
  const fixture=temporaryKeys({TOMTOM_API_KEY:privateFixture}),db=openDatabase(':memory:');let calls=0;
  const image=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l9sAAAAASUVORK5CYII=','base64');
  const provider=createRoadTraffic(db,fixture.keys,async(input,init)=>{calls++;assert.ok(!String(input).includes(privateFixture));assert.equal(new Headers(init?.headers).get('TomTom-Api-Key'),privateFixture);return new Response(image,{headers:{'Content-Type':'image/png','Cache-Control':'max-age=60'}});});
  try{
    await assert.rejects(provider.tile(10,1024,0),/Invalid traffic/);
    const [a,b]=await Promise.all([provider.tile(10,510,320),provider.tile(10,510,320)]);assert.deepEqual(a,b);assert.equal(calls,1);
    await provider.tile(10,510,320);assert.equal(calls,1);assert.equal(provider.status().requestsToday,1);assert.ok(provider.status().receivedAt);
    db.setSetting('tomtom:tiles:'+new Date().toISOString().slice(0,10),500);
    await assert.rejects(provider.tile(10,511,320),/500 traffic/);assert.equal(calls,1);
  }finally{db.close();fixture.close();}
});
class TestSocket extends EventEmitter {
  sent:string[]=[];terminated=false;
  send(value:string){this.sent.push(value);}
  close(){this.emit('close');}
  terminate(){this.terminated=true;}
}
test('AIS stream joins current positions with commercial ship types and preserves provider time',()=>{
  const fixture=temporaryKeys({AISSTREAM_API_KEY:privateFixture});let clock=Date.now(),connections=0;const socket=new TestSocket();
  const stream=createAisStream(fixture.keys,()=>{connections++;return socket as unknown as WebSocket;},()=>clock);
  const mmsi=235123456;
  const metadata=(id:number,type:number)=>socket.emit('message',Buffer.from(JSON.stringify({MessageType:'ShipStaticData',Message:{ShipStaticData:{UserID:id,Valid:true,Name:'FIXTURE CARGO',Type:type,Destination:'REPORTED PORT'}}})));
  const position=(id:number,time:string,speed=12)=>socket.emit('message',Buffer.from(JSON.stringify({MessageType:'PositionReport',MetaData:{MMSI:id,time_utc:time},Message:{PositionReport:{UserID:id,Valid:true,Latitude:55.9,Longitude:-4.3,Sog:speed,Cog:360,TrueHeading:511}}})));
  try{
    assert.equal(stream.snapshot().connection,'connecting');stream.snapshot();assert.equal(connections,1);
    socket.emit('open');const subscription=JSON.parse(socket.sent[0]);assert.equal(subscription.APIKey,privateFixture);assert.deepEqual(subscription.FilterMessageTypes,['PositionReport','ShipStaticData']);
    const time=new Date(clock-2000).toISOString();position(mmsi,time,102.3);assert.equal(stream.snapshot().records.length,0);
    metadata(mmsi,70);metadata(mmsi+1,55);position(mmsi+1,time);metadata(mmsi+2,80);position(mmsi+2,new Date(clock-400000).toISOString());
    const feed=stream.snapshot();assert.equal(feed.records.length,1);assert.equal(feed.records[0].observedAt,time);assert.equal(feed.records[0].speedKnots,null);assert.equal(feed.records[0].heading,null);assert.equal(feed.records[0].details['Reported destination'],'REPORTED PORT');assert.ok(!JSON.stringify(feed).includes(privateFixture));
    clock+=301000;assert.equal(stream.snapshot().records.length,0);
    assert.equal(aisTimestamp('2026-11-09 10:22:33.123456789 +0000 UTC'),'2026-11-09T10:22:33.123Z');assert.equal(aisTimestamp('33'),null);
  }finally{stream.close();fixture.close();}assert.equal(socket.terminated,true);
});
test('unconfigured AIS makes no connection and rejected keys enter cooldown',()=>{
  const missing=temporaryKeys();let calls=0;const socket=new TestSocket();
  const empty=createAisStream(missing.keys,()=>{calls++;return socket as unknown as WebSocket;});
  assert.equal(empty.snapshot().status,'OFFLINE');assert.equal(calls,0);empty.close();missing.close();
  const fixture=temporaryKeys({AISSTREAM_API_KEY:privateFixture});const stream=createAisStream(fixture.keys,()=>{calls++;return socket as unknown as WebSocket;});
  try{stream.snapshot();socket.emit('message',Buffer.from(JSON.stringify({error:'bad credential '+privateFixture})));stream.snapshot();assert.equal(calls,1);assert.ok(!JSON.stringify(stream.snapshot()).includes(privateFixture));}
  finally{stream.close();fixture.close();}
});
