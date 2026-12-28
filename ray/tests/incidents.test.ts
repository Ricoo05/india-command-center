import {test} from 'node:test';
import assert from 'node:assert/strict';
import {zipSync,strToU8} from 'fflate';
import {createIncidentProvider,parseIncidentRows} from '../server/incidents.ts';
import {createMaritimeIncidents} from '../server/maritime-incidents.ts';
import {incidentSnapshot} from '../server/incident-snapshot.ts';

function eventRow(id:string,stamp:string,code:string,url:string,lat='55.86') {
  const cells=Array<string>(61).fill('');
  Object.assign(cells,{0:id,1:stamp.slice(0,8),26:code,28:code.slice(0,2),
    51:'4',52:'Glasgow, Scotland, United Kingdom',53:'UK',56:lat,57:'-4.26',59:stamp,60:url});
  return cells.join('\t');
}

test('GDELT keeps index time separate and does not turn a broad seizure code into a verified hijacking',()=>{
  const stamp='20261106120000';
  const rows=[
    eventRow('1',stamp,'181','https://news.example.org/report'),
    eventRow('2',stamp,'143','https://127.0.0.1/report'),
    eventRow('3',stamp,'194','https://news.example.org/invalid',''),
    eventRow('4','20261106114500','194','https://news.example.org/wrong-batch'),
  ];
  const reports=parseIncidentRows(rows.join('\n'),Date.parse('2026-11-06T12:00:00Z'));
  assert.equal(reports.length,1);
  assert.equal(reports[0].category,'seizure');
  assert.equal(reports[0].eventDay,'2026-11-06');
  assert.equal(reports[0].indexedAt,'2026-11-06T12:00:00.000Z');
  assert.equal(reports[0].occurredAt,undefined);
});

test('GDELT keeps available archives visible when translated archives fail and shares concurrent requests',async()=>{
  const now=Math.floor(Date.now()/(15*60_000))*15*60_000;
  const stamp=new Date(now).toISOString().slice(0,19).replace(/\D/g,'');
  const ahead=new Date(now+15*60_000).toISOString().slice(0,19).replace(/\D/g,'');
  const name=stamp+'.export.CSV';
  const archive=zipSync({[name]:strToU8(eventRow('1',stamp,'141','https://news.example.org/report'))});
  let calls=0;
  const provider=createIncidentProvider(async input=>{
    calls++;
    const url=new URL(String(input));
    assert.equal(url.origin,'https://data.gdeltproject.org');
    if (url.pathname.endsWith('/lastupdate.txt'))return new Response('10 test http://data.gdeltproject.org/gdeltv2/'+ahead+'.export.CSV.zip');
    if (url.pathname.endsWith('/'+name+'.zip'))return new Response(Buffer.from(archive));
    return new Response(null,{status:404});
  });
  const [a,b]=await Promise.all([provider(),provider()]);
  assert.deepEqual(a,b);
  assert.equal(a.status,'PARTIAL');
  assert.equal(a.reports.length,1);
  assert.equal(calls,6);
  assert.deepEqual(await provider(),a);
  assert.equal(calls,6);
});

test('maritime relay preserves reported occurrence time and official ReCAAP provenance',async()=>{
  const generatedAt=new Date().toISOString();
  const time=new Date(Date.now()-2*3600_000).toISOString();
  const row={type:'Feature',id:'recaap-682a215b049eec80',geometry:{type:'Point',coordinates:[103.49,1.13]},
    properties:{provider:'ReCAAP ISC',date:time.slice(0,10),timestamp:time,incidentType:'Robbery/Theft',
      area:'Straits of Malacca & Singapore',reference:'IC-test',sourceUrl:'https://portal.recaap.org/OpenMap'}};
  const provider=createMaritimeIncidents(async()=>Response.json({generatedAt,type:'FeatureCollection',features:[row,row]}));
  const result=await provider();
  assert.equal(result.status,'OK');
  assert.equal(result.reports.length,1);
  assert.equal(result.reports[0].occurredAt,time);
  assert.equal(result.reports[0].indexedAt,generatedAt);
  assert.equal(result.reports[0].precision,'reported');
});

test('the India index filters country before applying its report limit',async()=>{
  const now=Math.floor(Date.now()/(15*60_000))*15*60_000;
  const stamp=new Date(now).toISOString().slice(0,19).replace(/\D/g,'');
  const name=stamp+'.export.CSV';
  const global=Array.from({length:401},(_,i)=>
    eventRow(String(i+1),stamp,'141',`https://news.example.org/report-${i}`));
  const india=eventRow('402',stamp,'141','https://news.example.org/india','18.52')
    .replace('Glasgow, Scotland, United Kingdom\tUK','Pune, India\tIN')
    .replace('\t-4.26\t','\t73.86\t');
  const archive=zipSync({[name]:strToU8([...global,india].join('\n'))});
  const provider=createIncidentProvider(async input=>{
    const url=new URL(String(input));
    if (url.pathname.endsWith('/lastupdate.txt'))return new Response('10 test http://data.gdeltproject.org/gdeltv2/'+name+'.zip');
    if (url.pathname.endsWith('/'+name+'.zip'))return new Response(Buffer.from(archive));
    return new Response(null,{status:404});
  },'IN');
  const result=await provider();
  assert.deepEqual(result.reports.map(({id,countryCode})=>({id,countryCode})),[
    {id:'gdelt:402',countryCode:'IN'},
  ]);
});

test('a slow incident index leaves the publisher handoff available',async()=>{
  const cached={status:'OK' as const,retrievedAt:null,latestBatch:null,reports:[]};
  assert.deepEqual(await incidentSnapshot(async()=>cached),cached);
  assert.equal(await incidentSnapshot(async()=>{throw Error('upstream');}),null);

  let rejectIndex:(reason:Error)=>void=()=>{};
  const pending=new Promise<never>((_resolve,reject)=>{rejectIndex=reject;});
  assert.equal(await incidentSnapshot(()=>pending,1),undefined);
  rejectIndex(Error('late upstream failure'));
});

// A stand-in for GDELT. Batches run from the newest 15-minute archive backwards.
// Every row, link and time is a test fixture. Reassign the fields between reads.
type FakeRow={id:string;tag?:string;url?:string;lat?:string};
const batchClock=Date.parse('2026-12-28T10:07:00Z'), minute=60_000, hour=60*minute;
function fakeGdelt() {
  const state={
    english:[] as FakeRow[][], translated:[] as FakeRow[][], calls:0,
    fail:(_file:string):boolean=>false, layout:(row:string)=>row, wait:undefined as Promise<void>|undefined,
  };
  const digits=(time:number)=>new Date(time).toISOString().slice(0,19).replace(/\D/g,'');
  const request:typeof fetch=async input=>{
    state.calls++;
    const latest=Math.floor(Date.now()/(15*minute))*15*minute;
    const file=new URL(String(input)).pathname.split('/').at(-1)!;
    const translated=file.includes('translation');
    await state.wait;
    if (state.fail(file)) return new Response(null,{status:503});
    if (file.startsWith('lastupdate')) return new Response('1 x '+digits(latest)+(translated?'.translation':'')+'.export.CSV.zip');
    const stamp=file.slice(0,14);
    const rows=(translated?state.translated:state.english).find((_,i)=>digits(latest-i*15*minute)===stamp)??[];
    const csv=rows.map(row=>state.layout(eventRow(row.id,stamp,'141',row.url??'https://news.example.org/'+row.id,row.lat??'18.52')
      .replace('Glasgow, Scotland, United Kingdom\tUK','Test fixture place\t'+(row.tag??'IN')))).join('\n');
    return new Response(Buffer.from(zipSync({[file.slice(0,-4)]:strToU8(csv)})));
  };
  return {state,request};
}
const ids=(feed:{reports:{id:string}[]})=>feed.reports.map(report=>report.id).sort();

test('an outage keeps the last India view with its original times, and recovery replaces it',async({mock})=>{
  mock.timers.enable({apis:['Date'],now:batchClock});
  const {state,request}=fakeGdelt();
  state.english=[[{id:'1'}]];
  const read=createIncidentProvider(request,'IN');
  const live=await read();
  assert.equal(live.status,'OK');

  state.fail=()=>true;
  mock.timers.setTime(batchClock+20*minute);
  const [a,b,c]=await Promise.all([read(),read(),read()]);
  assert.equal(a.status,'OFFLINE');
  assert.deepEqual(a.reports,live.reports);
  assert.equal(a.latestBatch,'2026-12-28T10:00:00.000Z');
  assert.equal(a.retrievedAt,'2026-12-28T10:07:00.000Z');
  assert.match(a.error??'',/could not be retrieved.*Showing the last successful capture/);
  assert.deepEqual([b,c],[a,a]);
  // Two manifests for the outage, shared by all three callers and by the next read.
  const calls=state.calls;
  await read();
  assert.equal(state.calls,calls);

  state.fail=()=>false;
  state.english=[[{id:'2'}]];
  mock.timers.setTime(batchClock+22*minute);
  const recovered=await read();
  assert.equal(recovered.status,'OK');
  assert.equal(recovered.error,undefined);
  assert.equal(recovered.latestBatch,'2026-12-28T10:15:00.000Z');
  assert.equal(recovered.retrievedAt,'2026-12-28T10:29:00.000Z');
  assert.ok(ids(recovered).includes('gdelt:2'));
});

test('a cold outage has no times, and a held view expires six hours after its batch',async({mock})=>{
  mock.timers.enable({apis:['Date'],now:batchClock});
  const {state,request}=fakeGdelt();
  state.fail=()=>true;
  const cold=await createIncidentProvider(request,'IN')();
  assert.deepEqual([cold.status,cold.retrievedAt,cold.latestBatch,cold.reports.length],['OFFLINE',null,null,0]);
  assert.doesNotMatch(cold.error??'',/last successful capture/);

  state.fail=()=>false;
  state.english=[[{id:'1'}]];
  const read=createIncidentProvider(request,'IN');
  const batch=Date.parse((await read()).latestBatch!);
  state.fail=()=>true;
  mock.timers.setTime(batch+6*hour);
  assert.equal((await read()).reports.length,1);
  mock.timers.setTime(batch+6*hour+minute+1);
  assert.deepEqual(await read(),cold);
});

test('a complete quiet capture replaces old leads and stays quiet through an outage',async({mock})=>{
  mock.timers.enable({apis:['Date'],now:batchClock});
  const {state,request}=fakeGdelt();
  state.english=[[{id:'1'}]];
  const read=createIncidentProvider(request,'IN');
  assert.equal((await read()).reports.length,1);
  // Two hours later the lookback holds only batches without Indian leads.
  state.english=[[{id:'2',tag:'US'}]];
  mock.timers.setTime(batchClock+2*hour);
  const quiet=await read();
  assert.deepEqual([quiet.status,quiet.reports.length,quiet.error],['OK',0,undefined]);
  state.fail=()=>true;
  mock.timers.setTime(batchClock+2*hour+10*minute);
  const outage=await read();
  assert.deepEqual([outage.status,outage.reports.length,outage.latestBatch],['OFFLINE',0,quiet.latestBatch]);
});

test('an empty capture with gaps is reported without discarding the held leads',async({mock})=>{
  mock.timers.enable({apis:['Date'],now:batchClock});
  const {state,request}=fakeGdelt();
  state.translated=[[{id:'1'}]];
  const read=createIncidentProvider(request,'IN');
  const live=await read();
  // English is quiet and the translated stream fails, so silence is not evidence of quiet.
  state.fail=file=>file.includes('translation');
  mock.timers.setTime(batchClock+2*hour);
  const gap=await read();
  assert.deepEqual([gap.status,gap.reports.length],['PARTIAL',0]);
  assert.match(gap.error??'',/translated batches were unavailable/);
  state.fail=()=>true;
  mock.timers.setTime(batchClock+2*hour+10*minute);
  const outage=await read();
  assert.deepEqual([outage.status,ids(outage),outage.latestBatch],['OFFLINE',['gdelt:1'],live.latestBatch]);
});

test('either language stream can carry the view alone, and a later outage keeps that newer view',async({mock})=>{
  for (const [failed,expected] of [['translation','gdelt:1'],['english','gdelt:2']] as const) {
    mock.timers.reset();
    mock.timers.enable({apis:['Date'],now:batchClock});
    const {state,request}=fakeGdelt();
    state.english=[[{id:'1'}]];state.translated=[[{id:'2',lat:'19.07'}]];
    const read=createIncidentProvider(request,'IN');
    assert.deepEqual(ids(await read()),['gdelt:1','gdelt:2']);
    state.fail=file=>file.includes('translation')===(failed==='translation');
    mock.timers.setTime(batchClock+2*hour);
    const partial=await read();
    assert.equal(partial.status,'PARTIAL',failed);
    assert.deepEqual(ids(partial),[expected]);
    state.fail=()=>true;
    mock.timers.setTime(batchClock+2*hour+10*minute);
    const outage=await read();
    assert.deepEqual([outage.status,ids(outage),outage.retrievedAt],['OFFLINE',[expected],partial.retrievedAt]);
    assert.match(outage.error??'',/last successful capture\. Some English or translated/);
  }
});

test('an unknown archive layout is a failed read, not a quiet batch',async({mock})=>{
  mock.timers.enable({apis:['Date'],now:batchClock});
  const {state,request}=fakeGdelt();
  state.english=Array.from({length:4},(_,i)=>[{id:String(i+1)}]);
  state.translated=Array.from({length:4},(_,i)=>[{id:String(i+11),lat:'19.07'}]);
  const read=createIncidentProvider(request,'IN');
  const live=await read();
  state.layout=row=>row+'\tnew column';
  mock.timers.setTime(batchClock+2*hour);
  const changed=await read();
  assert.equal(changed.status,'OFFLINE');
  assert.deepEqual(changed.reports,live.reports);
});

test('a hanging refresh answers from the held view in three seconds, then settles in the background',{timeout:10_000},async({mock})=>{
  mock.timers.enable({apis:['Date','setTimeout'],now:batchClock});
  const {state,request}=fakeGdelt();
  state.english=[[{id:'1'}]];
  const read=createIncidentProvider(request,'IN');
  const live=await read();
  let release=()=>{};
  state.wait=new Promise(resolve=>{release=resolve;});
  mock.timers.setTime(batchClock+10*minute);
  const waiting=Promise.all([read(),read()]);
  mock.timers.tick(3000);
  const [slow,same]=await waiting;
  assert.deepEqual(slow,same);
  assert.deepEqual([slow.status,slow.reports,slow.retrievedAt],['PARTIAL',live.reports,live.retrievedAt]);
  assert.match(slow.error??'',/responding slowly.*last successful capture/);

  state.fail=()=>true;
  const settled=read();
  release();
  assert.equal((await settled).status,'OFFLINE');
  assert.deepEqual(ids(await read()),['gdelt:1']);
});

test('India leads survive world volume, and leads beyond the limit are counted',async({mock})=>{
  mock.timers.enable({apis:['Date'],now:batchClock});
  const {state,request}=fakeGdelt();
  const rows=(count:number,tag:string,from:number)=>Array.from({length:count},(_,i)=>({id:String(from+i),tag}));
  state.english=[rows(900,'US',10_000),rows(40,'IN',1)];
  const busy=await createIncidentProvider(request,'IN')();
  assert.deepEqual([busy.status,busy.reports.length,busy.error],['OK',40,undefined]);

  state.english=[rows(250,'IN',1),rows(250,'IN',1000)];
  const full=await createIncidentProvider(request,'IN')();
  assert.deepEqual([full.status,full.reports.length],['PARTIAL',400]);
  assert.equal(full.error,'Showing the newest 400 of 500 matching leads.');
  assert.equal(full.reports.filter(report=>report.indexedAt==='2026-12-28T10:00:00.000Z').length,250);
  // Exactly at the limit nothing is missing, so nothing is reported.
  state.english=[rows(400,'IN',1)];
  assert.equal((await createIncidentProvider(request,'IN')()).status,'OK');
});

test('repeat links across languages and batches collapse, but separate places and countries do not',async({mock})=>{
  mock.timers.enable({apis:['Date'],now:batchClock});
  const {state,request}=fakeGdelt();
  const url='https://news.example.org/hindi-report';
  state.english=[[{id:'1',url:'https://news.example.org/english'}],[{id:'2',url:'https://news.example.org/english#update'}]];
  state.translated=[[{id:'3',url},{id:'4',url,tag:'PK'}],[{id:'5',url},{id:'6',url,lat:'28.61'}],[{id:'1',url:'https://news.example.org/english'}]];
  const feed=await createIncidentProvider(request,'IN')();
  assert.deepEqual(ids(feed),['gdelt:1','gdelt:3','gdelt:6']);
  assert.equal(new Set(feed.reports.map(report=>report.sourceUrl)).size,2);
  assert.ok(feed.reports.every(report=>report.countryCode==='IN'));
});
