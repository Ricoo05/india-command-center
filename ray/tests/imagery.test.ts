import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../server/app.ts';
test('NASA metadata is taken from the selected layer and cached; investigations persist validated references',async()=>{
 let calls=0;
 const fixture='<Layer><ows:Identifier>MODIS_Terra_CorrectedReflectance_TrueColor</ows:Identifier><Default>2026-11-02</Default><Value>2000-02-24/2026-11-02/P1D</Value></Layer>';
 const {app,db}=createApp(':memory:',async()=>{calls++;return new Response(fixture);});
 const server=app.listen(0,'127.0.0.1');await new Promise<void>(resolve=>server.on('listening',resolve));const address=server.address();assert.ok(address&&typeof address!=='string');const base=`http://127.0.0.1:${address.port}`;
 try{
  const meta=await(await fetch(base+'/api/imagery')).json() as {latestDate:string};assert.equal(meta.latestDate,'2026-11-02');await fetch(base+'/api/imagery');assert.equal(calls,1);
  const payload={title:'Test investigation',notes:'Unverified analyst note',location:{name:'Test',lat:0,lon:0,source:'test'},evidence:[{title:'Source',url:'https://earthquake.usgs.gov/',observedAt:null,retrievedAt:new Date().toISOString(),verification:'unverified'}]};
  const saved=await fetch(base+'/api/investigations',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)});assert.equal(saved.status,201);assert.equal((await(await fetch(base+'/api/investigations')).json() as unknown[]).length,1);
  payload.evidence[0].url='javascript:alert(1)';assert.equal((await fetch(base+'/api/investigations',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)})).status,400);
 }finally{server.closeAllConnections();await new Promise<void>(resolve=>server.close(()=>resolve()));db.close();}
});
test('missing NASA layer produces unavailable state, not an invented date',async()=>{
 const {app,db}=createApp(':memory:',async()=>new Response('<Layer/>'));const server=app.listen(0,'127.0.0.1');await new Promise<void>(resolve=>server.on('listening',resolve));const address=server.address();assert.ok(address&&typeof address!=='string');
 try{const meta=await(await fetch(`http://127.0.0.1:${address.port}/api/imagery`)).json() as {status:string;latestDate?:string};assert.equal(meta.status,'OFFLINE');assert.equal(meta.latestDate,undefined);}finally{server.closeAllConnections();await new Promise<void>(resolve=>server.close(()=>resolve()));db.close();}
});
