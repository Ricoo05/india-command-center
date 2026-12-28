import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { get } from 'node:http';
import { parseCoordinates, freshness, distanceKm, shortPlaceName } from '../shared/model.ts';
import { errorText } from '../src/error-text.ts';
import { openDatabase } from '../server/database.ts';
import { createProviders } from '../server/providers.ts';
import { createApp } from '../server/app.ts';

test('coordinates accept whitespace, reject out-of-range and preserve ordering', () => {
  assert.equal(parseCoordinates(' 19.0760, 72.8777 ')?.lat, 19.076);
  assert.equal(parseCoordinates('Tokyo'), null);
  assert.throws(() => parseCoordinates('91, 50'));
  assert.throws(() => parseCoordinates('19, -181'));
  assert.equal(parseCoordinates('-90, 180')?.lon, 180);
});
test('freshness uses observation time and refuses future and invalid times', () => {
  const now = Date.parse('2026-11-03T12:00:00Z');
  assert.equal(freshness(null, now), 'UNKNOWN');
  assert.equal(freshness('invalid', now), 'UNKNOWN');
  assert.equal(freshness('2026-11-04T00:00:00Z', now), 'UNKNOWN');
  assert.equal(freshness('2026-11-03T11:00:00Z', now), 'NEAR-REAL-TIME');
  assert.equal(freshness('2026-11-02T12:00:00Z', now), 'RECENT');
  assert.equal(freshness('2026-10-01T12:00:00Z', now), 'HISTORICAL');
});
test('distance works across the antimeridian', () => {
  const distance = distanceKm({name:'test', source:'test', lat:0, lon:179}, {lat:0,lon:-179});
  assert.ok(distance > 220 && distance < 225);
});
test('bookmarks survive database close and reopen; deletion is scoped', () => {
  const directory = mkdtempSync(join(tmpdir(), 'omnis-test-'));
  try { const path = join(directory, 'test.sqlite'); const db = openDatabase(path); const saved = db.save({name:'Mumbai',lat:19.076,lon:72.8777,source:'test'}); db.close(); const second = openDatabase(path); assert.equal(second.list().length,1); assert.equal(second.list()[0].name,'Mumbai'); second.remove(saved.id); assert.equal(second.list().length,0); second.close(); }
  finally { rmSync(directory, {recursive:true,force:true}); }
});
test('coordinate search is fully offline', async () => {
  const db = openDatabase(':memory:');
  const provider = createProviders(db, async () => {throw new Error('Network must not be called');});
  assert.equal((await provider.search('35, 51'))[0].lat,35); db.close();
});
test('provider outage is honest, coalesced and cooldown protects rate limits', async () => {
  const db = openDatabase(':memory:'); let calls = 0;
  const provider = createProviders(db, async () => {calls++; return new Response('Too many requests',{status:429});});
  const responses = await Promise.all([provider.earthquakes(),provider.earthquakes()]);
  assert.equal(responses[0].status,'OFFLINE'); assert.equal(responses[0].retrievedAt,null); assert.equal(responses[0].observations.length,0);
  await provider.earthquakes(); assert.equal(calls,1); db.close();
});
test('provider contract preserves event, update and retrieval times separately', async () => {
  const db = openDatabase(':memory:');
  const fixture = {metadata:{generated:1793699100000},features:[{id:'test-fixture',geometry:{coordinates:[51,35,10]},properties:{title:'Explicit test fixture',mag:3,time:1793690000000,updated:1793695000000,url:'https://earthquake.usgs.gov/',status:'automatic'}}]};
  const provider = createProviders(db, async () => Response.json(fixture));
  const feed = await provider.earthquakes();
  assert.equal(feed.status,'OK'); assert.notEqual(feed.observations[0].observedAt,feed.observations[0].updatedAt); assert.notEqual(feed.retrievedAt,feed.observations[0].observedAt);
  assert.equal((await provider.earthquakes()).cached,true); db.close();
});
test('API validates input, rejects foreign origins and persists valid records', async () => {
  const {app,db} = createApp(':memory:',async () => {throw new Error('offline fixture');});
  const server = app.listen(0,'127.0.0.1'); await new Promise<void>(resolve => server.on('listening',resolve));
  const address = server.address(); assert.ok(address && typeof address !== 'string');
  const base = `http://127.0.0.1:${address.port}`;
  try {
    assert.equal((await fetch(`${base}/api/health`)).status,200);
    assert.match((await fetch(`${base}/api/health`)).headers.get('Content-Security-Policy')||'',/object-src 'none'/);
    const foreignHostStatus=await new Promise<number|undefined>((resolve,reject)=>{get(`${base}/api/health`,{headers:{Host:'attacker.example'}},response=>{response.resume();resolve(response.statusCode);}).on('error',reject);});assert.equal(foreignHostStatus,403);
    assert.equal((await fetch(`${base}/api/aviation?lat=999&lon=0`)).status,400);
    assert.equal((await fetch(`${base}/api/webcams?lat=1&lon=2&radius=999`)).status,400);
    assert.equal((await fetch(`${base}/api/ai/analyze`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({question:'Summarize source',sourceIds:['source-1']})})).status,409);
    assert.equal((await fetch(`${base}/api/bookmarks`, {method:'POST',headers:{'Content-Type':'application/json',Origin:'https://attacker.example'},body:'{}'})).status,403);
    assert.equal((await fetch(`${base}/api/bookmarks`, {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({name:'bad',lat:999,lon:0,source:'test'})})).status,400);
    const created = await fetch(`${base}/api/bookmarks`, {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({name:'Test',lat:0,lon:0,source:'test'})}); assert.equal(created.status,201);
    const saved = await created.json() as {id:string}; assert.equal((await (await fetch(`${base}/api/bookmarks`)).json() as unknown[]).length,1);
    assert.equal((await fetch(`${base}/api/bookmarks/${saved.id}`,{method:'DELETE'})).status,204);
    const coords = await (await fetch(`${base}/api/search?q=19%2C72`)).json() as {results:{lat:number}[]}; assert.equal(coords.results[0].lat,19);
    const offline = await (await fetch(`${base}/api/events`)).json() as {status:string}; assert.equal(offline.status,'OFFLINE');
  } finally { server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); db.close(); }
});

test('short place names keep both coordinates',()=>{
  assert.equal(shortPlaceName('Delhi, India'),'Delhi');
  assert.equal(shortPlaceName('28.6139, 77.2090'),'28.6139, 77.2090');
  assert.equal(shortPlaceName('-90,180 · view'),'-90,180 · view');
  assert.equal(shortPlaceName('221B, Baker Street'),'221B');
});

test('errors read as sentences, without internal names',()=>{
  assert.equal(errorText(new Error('Save failed')),'Save failed');
  assert.match(errorText(new TypeError('Failed to fetch')),/not responding/);
  assert.match(errorText(new SyntaxError('Unexpected token')),/could not be read/);
  assert.match(errorText(new DOMException('signal timed out','TimeoutError')),/too long/);
});

test('the Open RUTHLESS link follows the pilot when the pilot started Ray, and the desktop app otherwise',async()=>{
 const names=['RUTHLESS_PILOT_PORT','RUTHLESS_RESEARCH_PORT'] as const,before=names.map(name=>process.env[name]);
 const {app,db}=createApp(':memory:',async()=>{throw Error('No external access in test');});const server=app.listen(0,'127.0.0.1');await new Promise<void>(resolve=>server.on('listening',resolve));const address=server.address();assert.ok(address&&typeof address!=='string');
 const link=async(pilot?:string,desktop?:string)=>{for(const [name,value] of [[names[0],pilot],[names[1],desktop]] as const){if(value===undefined)delete process.env[name];else process.env[name]=value;}return (await (await fetch(`http://127.0.0.1:${address.port}/api/command-center`)).json() as {ruthless:string|null}).ruthless;};
 try{
  assert.equal(await link('4291'),'http://pilot.localhost:4291/pilot/');assert.equal(await link('4291','4181'),'http://pilot.localhost:4291/pilot/');
  assert.equal(await link(undefined,'4181'),'http://127.0.0.1:4181/#ray');assert.equal(await link(),null);
  for(const bad of ['80','99999','4291/evil','x'])assert.equal(await link(bad),null);
 }finally{names.forEach((name,index)=>{const value=before[index];if(value===undefined)delete process.env[name];else process.env[name]=value;});server.closeAllConnections();await new Promise<void>(resolve=>server.close(()=>resolve()));db.close();}
});

test('the agency pilot link appears beside the RUTHLESS link only when the desktop app runs a pilot',async()=>{
 const before=process.env.DESKTOP_PILOT_PORT,{app,db}=createApp(':memory:',async()=>{throw Error('No external access in test');});const server=app.listen(0,'127.0.0.1');await new Promise<void>(resolve=>server.on('listening',resolve));const address=server.address();assert.ok(address&&typeof address!=='string');
 try{for(const [value,expected] of [['4291','http://pilot.localhost:4291/pilot/'],['',null],['80',null],['4291/evil',null]] as const){process.env.DESKTOP_PILOT_PORT=value;assert.equal((await (await fetch(`http://127.0.0.1:${address.port}/api/command-center`)).json() as {pilot:string|null}).pilot,expected);}
 }finally{if(before===undefined)delete process.env.DESKTOP_PILOT_PORT;else process.env.DESKTOP_PILOT_PORT=before;server.closeAllConnections();await new Promise<void>(resolve=>server.close(()=>resolve()));db.close();}
});
