import {test} from 'node:test';
import assert from 'node:assert/strict';
import {blankBrief,briefReport,briefSchema,draftSchema,postLength,reviewedBrief} from '../shared/brief.ts';
import {investigationSchema} from '../shared/investigation.ts';
import {isHttpsUrl} from '../shared/model.ts';
import type {SourceUpdate} from '../shared/updates.ts';
import {backupSchema} from '../shared/backup.ts';
import {createApp} from '../server/app.ts';
import {openDatabase} from '../server/database.ts';
const location={name:'Test location',lat:0,lon:0,source:'Explicit test fixture'};
test('X character weights handle URLs, composed emoji and Unicode normalization',()=>{
 assert.equal(postLength('https://example.com/long-path-for-research'),23);
 assert.equal(postLength('👨‍👩‍👧‍👦'),2);assert.equal(postLength('東京'),4);
 assert.equal(postLength('cafe\u0301'),4);assert.equal(postLength('a'.repeat(281)),281);
});
test('reviewed claims preserve author text, source publication precision and links in copyable posts',()=>{
 const first:SourceUpdate={id:'first',title:'Official fixture',summary:'',url:'https://example.com/first',publisher:'Official fixture',publisherId:'first',
  category:'world',primary:true,publishedAt:'2026-11-11T00:00:00.000Z',timeKind:'published',publisherDate:'2026-11-11'};
 const second={...first,id:'second',title:'Second fixture',url:'https://example.org/second',publisher:'Independent fixture',publisherId:'second',
  publisherDate:undefined,retrievedAt:'2026-11-11T12:00:00.000Z'};
 const short=reviewedBrief(location,'A short statement by the reviewer.','Event time unconfirmed.',[first,second]);
 assert.equal(short.posts.length,1);
 assert.match(short.posts[0].text,/https:\/\/example\.org\/second/);
 assert.equal(short.eventTime,'');
 assert.equal(short.posts[0].sources[0].observedAt,'');
 assert.equal(short.posts[0].sources[0].verification,'reviewed');
 assert.match(briefReport(short),/Publisher timestamp: 2026-11-11 · Date only/);
 assert.match(briefReport(short),/Research viewpoint: Test location/);
 assert.match(briefReport(short),/Retrieved: 2026-11-11T12:00:00.000Z/);
 const claim='a'.repeat(270),long=reviewedBrief(location,claim,'Event time unconfirmed.',[first,second]);
 assert.equal(long.posts[0].text,claim);
 assert.equal(long.posts[1].text,'Sources\nhttps://example.com/first\nhttps://example.org/second');
 assert.ok(briefSchema.safeParse(long).success);
 assert.ok(long.posts.every(post=>postLength(post.text)<=long.limit));
});
test('brief export retains per-claim evidence, uncertainty and manual verification; unsafe links are rejected',()=>{
 const record=blankBrief(location);record.posts[0]={text:'A reported observation.',classification:'Analysis',sources:[{title:'Original source',url:'https://example.com/report',verification:'disputed',observedAt:'Unknown'}]};record.uncertainty='Two sources disagree.';
 assert.ok(briefSchema.safeParse(record).success);const report=briefReport(record);assert.match(report,/DISPUTED/);assert.match(report,/Two sources disagree/);assert.match(report,/Analysis/);
 record.posts[0].sources[0].url='javascript:alert(1)';assert.equal(briefSchema.safeParse(record).success,false);
});
test('new backups restore drafts without replacing existing research; old backups remain valid',()=>{
 const db=openDatabase(':memory:');try{db.saveBrief(blankBrief(location));const old=backupSchema.parse({format:'omnis-research-backup',version:1,createdAt:new Date().toISOString(),bookmarks:[],investigations:[]});assert.equal(old.briefs.length,0);db.restore({...old,briefs:[blankBrief(location)]});assert.equal(db.briefs().length,2);assert.notEqual(db.briefs()[0].id,db.briefs()[1].id);}finally{db.close();}
});
test('brief API validates, persists updates, rejects foreign origins and includes drafts in backups',async()=>{
 const {app,db}=createApp(':memory:',async()=>{throw Error('No external access in test');});const server=app.listen(0,'127.0.0.1');await new Promise<void>(resolve=>server.on('listening',resolve));const address=server.address();assert.ok(address&&typeof address!=='string');const base=`http://127.0.0.1:${address.port}`;
 try{const body=blankBrief(location);const request=(value:unknown,origin?:string)=>fetch(base+'/api/briefs',{method:'POST',headers:{'Content-Type':'application/json',...(origin?{Origin:origin}:{})},body:JSON.stringify(value)});
 assert.equal((await request({})).status,400);assert.equal((await request(body,'https://foreign.example')).status,403);
 const saved=await (await request(body)).json() as {id:string};assert.ok(saved.id);await request({...body,id:saved.id,title:'Revised fixture'});
 const records=await (await fetch(base+'/api/briefs')).json() as {title:string}[];assert.equal(records.length,1);assert.equal(records[0].title,'Revised fixture');
 const backup=backupSchema.parse(await (await fetch(base+'/api/backup')).json());assert.equal(backup.briefs.length,1);
 }finally{server.closeAllConnections();await new Promise<void>(resolve=>server.close(()=>resolve()));db.close();}
});

test('a blank source link is refused without an exception, and an unfinished draft can be recovered',()=>{
  const draft=blankBrief({name:'Delhi',lat:28.6,lon:77.2,source:'test'});
  const source={title:'',url:'',verification:'unverified' as const,observedAt:''};
  const unfinished={...draft,title:'',limit:null,posts:[{...draft.posts[0],text:'Work in progress',sources:[source]}]};
  assert.equal(briefSchema.safeParse(unfinished).success,false);
  const recovered=draftSchema.parse(unfinished);
  assert.equal(recovered.posts[0].text,'Work in progress');assert.equal(recovered.limit,280);
  for(const url of ['','x','http://example.org','javascript:alert(1)'])assert.equal(isHttpsUrl(url),false);
  assert.equal(isHttpsUrl('https://example.org/a'),true);
  const investigation={title:'t',notes:'',location:draft.location,evidence:[{title:'e',url:'',observedAt:null,retrievedAt:'2026-01-01T00:00:00Z',verification:'unverified'}]};
  assert.equal(investigationSchema.safeParse(investigation).success,false);
});
