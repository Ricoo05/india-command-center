import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createCameraDiscovery } from '../server/camera-discovery.ts';
import { openDatabase } from '../server/database.ts';
const row=(district:number,image=`https://cwwp2.dot.ca.gov/data/d${district}/cctv/image/test.jpg`)=>({cctv:{index:'1',inService:'true',recordTimestamp:{recordEpoch:'1715124427'},location:{locationName:'Test camera',latitude:district===4?'37.77':'34.05',longitude:district===4?'-122.42':'-118.24'},imageData:{static:{currentImageURL:image}}}});
test('only documented Caltrans HLS hosts and paths are accepted and video-only discovery excludes snapshots',async()=>{const db=openDatabase(':memory:');const source=createCameraDiscovery(db,async url=>{const district=Number(String(url).match(/\/d(\d+)\//)![1]);return Response.json({data:['https://wzmedia.dot.ca.gov/D11/C014.stream/playlist.m3u8','https://attacker.example/D11/test/playlist.m3u8','https://wzmedia.dot.ca.gov/private/admin'].map((video,index)=>{const value=row(district);return {cctv:{...value.cctv,index:String(index),imageData:{...value.cctv.imageData,streamingVideoURL:video}}};})});});try{const result=await source.search(34,-118,true);assert.equal(result.cameras.length,12);assert.ok(result.cameras.every(camera=>camera.videoKind==='hls'));assert.equal((await source.search(34,-118)).cameras.length,36);}finally{db.close();}});
test('California search coalesces and caches all twelve documented directories, keeps provider IDs unique and sorts by distance',async()=>{
 const db=openDatabase(':memory:');let calls=0,active=0,peak=0;
 const source=createCameraDiscovery(db,async url=>{calls++;active++;peak=Math.max(peak,active);await new Promise(resolve=>setTimeout(resolve,2));active--;const district=Number(String(url).match(/\/d(\d+)\//)![1]);return Response.json({data:[row(district)]});});
 try{const results=await Promise.all([source.search(37.77,-122.42),source.search(37.77,-122.42)]);assert.equal(calls,12);assert.ok(peak<=4);assert.equal(results[0].cameras[0].provider,'Caltrans District 4');assert.equal(new Set(results[0].cameras.map(c=>c.id)).size,12);assert.equal(results[0].sources?.length,12);await source.search(34,-118);assert.equal(calls,12);}finally{db.close();}
});
test('Singapore records retain provider image time, source links and English identifiers, rejecting foreign media hosts',async()=>{
 const db=openDatabase(':memory:');const sample={camera_id:'2701',timestamp:'2026-11-03T10:00:00+08:00',location:{latitude:1.4,longitude:103.8},image:'https://images.data.gov.sg/api/traffic-images/2026/11/example.jpg'};
 const source=createCameraDiscovery(db,async()=>Response.json({items:[{cameras:[sample,{...sample,camera_id:'bad',image:'https://attacker.example/track.jpg'}]}]}));
 try{const result=await source.search(1.35,103.82);assert.equal(result.cameras.length,1);assert.equal(result.cameras[0].imageUpdatedAt,'2026-11-03T02:00:00.000Z');assert.equal(result.cameras[0].metadataUpdatedAt,null);assert.match(result.cameras[0].provider!,/Singapore/);assert.equal(result.cameras[0].name,'Singapore traffic camera 2701');assert.equal(result.cameras[0].licenseUrl,'https://data.gov.sg/open-data-licence');}finally{db.close();}
});
test('one failed district leaves available sources visible and repeated errors enter cooldown',async()=>{
 const db=openDatabase(':memory:');let failures=0;
 const source=createCameraDiscovery(db,async url=>{const district=Number(String(url).match(/\/d(\d+)\//)![1]);if(district===7){failures++;throw Error('Test outage');}return Response.json({data:[row(district),row(district,'https://127.0.0.1/private.jpg')]});});
 try{const result=await source.search(34,-118);assert.equal(result.status,'OK');assert.equal(result.cameras.length,11);assert.equal(result.sources?.filter(s=>s.status==='OFFLINE').length,1);assert.match(result.error!,/1 camera source unavailable/);await source.search(34,-118);assert.equal(failures,1);}finally{db.close();}
});
test('camera discovery makes no upstream request outside configured coverage',async()=>{const db=openDatabase(':memory:');let calls=0;const source=createCameraDiscovery(db,async()=>{calls++;throw Error('Unexpected request');});try{const result=await source.search(35.68,51.38);assert.equal(result.status,'NO_COVERAGE');assert.equal(calls,0);}finally{db.close();}});

test('Taiwan discovery accepts only published media hosts and applies the requested radius', async () => {
 const db = openDatabase(':memory:');
 const row = (id: string, lat: number, host = 'cctv-ss02.thb.gov.tw') => `<CCTV>
  <CCTVID>${id}</CCTVID><PositionLat>${lat}</PositionLat><PositionLon>121.7321</PositionLon>
  <VideoStreamURL>https://${host}:443/T62-9K+020</VideoStreamURL>
  <VideoImageURL>https://${host}:443/T62-9K+020/snapshot</VideoImageURL>
  <RoadDirection>W</RoadDirection>
 </CCTV>`;
 const source = createCameraDiscovery(db, async () => new Response(`<CCTVList>
  <UpdateTime>2026-11-07T04:10:25+08:00</UpdateTime><CCTVs>
  ${row('CCTV-1', 25.10529)}${row('CCTV-2', 24.5)}${row('CCTV-3', 25.11, 'evil.example')}
 </CCTVs></CCTVList>`));
 try {
  const result = await source.search(25.10529, 121.7321, true, 50);
  assert.equal(result.status, 'OK');
  assert.equal(result.total, 1);
  assert.equal(result.sources?.[0].count, 2);
  const [camera] = result.cameras;
  assert.equal(camera.name, 'Route 62 · km 9.020 · W');
  assert.equal(camera.videoKind, 'mjpeg');
  assert.equal(camera.videoUrl, 'https://cctv-ss02.thb.gov.tw/T62-9K+020');
  assert.equal(camera.imageUpdatedAt, null);
  assert.equal(camera.metadataUpdatedAt, '2026-11-06T20:10:25.000Z');
 } finally { db.close(); }
});

test('GeoNet deduplicates views, preserves the capture time and excludes stills in stream-only searches', async () => {
 const db = openDatabase(':memory:');
 const feature = {id:'raoulisland',geometry:{type:'Point',coordinates:[-29.267332,-177.907235]},
  properties:{title:'Raoul Island', 'latest-timestamp':' 9:10 am (NZDT) 07 Nov 2026'}};
 const collection = {type:'FeatureCollection',features:[feature]};
 const source = createCameraDiscovery(db, async () => Response.json([collection, collection]));
 try {
  const result = await source.search(-29.267, -177.9, false, 50);
  assert.equal(result.total, 1);
  assert.equal(result.cameras[0].imageUpdatedAt, '2026-11-06T20:10:00.000Z');
  assert.equal((await source.search(-29.267, -177.9, true, 50)).total, 0);
 } finally { db.close(); }
});
