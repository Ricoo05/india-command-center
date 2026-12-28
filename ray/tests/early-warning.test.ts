import test from 'node:test';
import assert from 'node:assert/strict';
import { strToU8, zipSync } from 'fflate';
import { openDatabase } from '../server/database.ts';
import { countWarningDay, createEarlyWarning } from '../server/early-warning.ts';
import { baselineDays, warningsFor, type WarningDay } from '../shared/early-warning.ts';

// Fixtures only. No row here is a real report.
const day=(i:number)=>new Date(Date.parse('2026-10-01T00:00:00Z')+i*864e5).toISOString().slice(0,10);
const quiet=(i:number,count=10,total=1000):WarningDay=>({day:day(i),total,counts:{'IN07|protest':count+(i%3)-1}});
const month=Array.from({length:baselineDays},(_,i)=>quiet(i));
function row(url:string,{root='14',country='IN',adm='IN07'}={}) {
  const cells=Array<string>(58).fill('');
  cells[28]=root;cells[51]=country;cells[52]=adm;cells[57]=url;
  return cells.join('\t');
}

test('a state is flagged only when its share of the day rises above its usual level',()=>{
  const today=(count:number,total=1000,links?:Record<string,string[]>)=>[...month,{day:day(28),total,counts:{'IN07|protest':count},links}];
  const [warning,...rest]=warningsFor(today(30,1000,{'IN07|protest':['https://news.example/a']}),day(28));
  assert.equal(rest.length,0);
  assert.deepEqual({...warning,score:undefined},{state:'Delhi',topic:'protest',day:day(28),count:30,usual:10,links:['https://news.example/a'],score:undefined});
  assert.equal(warningsFor(today(10),day(28)).length,0);
  assert.equal(warningsFor(today(30,3000),day(28)).length,0,'three times the news is not a rise');
});

test('short history, tiny counts, unknown states and an unread day give no warning',()=>{
  const spike={day:day(28),total:1000,counts:{'IN07|protest':30}};
  assert.equal(warningsFor([...month.slice(0,20),spike],day(28)).length,0);
  assert.equal(warningsFor([...month.map(item=>({...item,counts:{}})),{...spike,counts:{'IN07|protest':4}}],day(28)).length,0);
  assert.equal(warningsFor([...month,{...spike,counts:{'IN99|protest':30}}],day(28)).length,0);
  assert.equal(warningsFor(month,day(28)).length,0);
});

test('days outside the 28-day window and later days cannot change a warning',()=>{
  const now=warningsFor([...month,quiet(28,30)],day(28));
  const more=warningsFor([{day:'2026-08-01',total:1000,counts:{'IN07|protest':900}},...month,quiet(28,30),quiet(29,900)],day(28));
  assert.deepEqual(more,now);
});

test('a daily export counts each article link once, inside India, by topic',()=>{
  const tsv=[row('https://a.example/1'),row('https://a.example/1'),row('https://a.example/2',{root:'19'}),row('http://a.example/3'),
    row('https://a.example/4',{country:'PK',adm:'PK05'}),row('https://a.example/5',{root:'04'}),'broken\trow'].join('\n');
  const result=countWarningDay(tsv,day(0));
  assert.deepEqual({total:result.total,counts:result.counts},{total:4,counts:{'IN07|protest':2,'IN07|violence':1}});
  assert.deepEqual(result.links?.['IN07|protest'],['https://a.example/1'],'only HTTPS links are offered');
  assert.throws(()=>countWarningDay('one\ttwo\n',day(0)),/format changed/);
});

test('history loads only on request, survives a restart, and a failed day is reported',async()=>{
  const db=openDatabase(':memory:'), asked:string[]=[];
  const broken=new Date(Date.now()-5*864e5).toISOString().slice(0,10).replaceAll('-','');
  const request=(async(input:string|URL|Request)=>{
    const name=String(input).split('/').at(-1)!.replace('.zip','');
    asked.push(name);
    if (name.startsWith(broken)) return new Response('',{status:503});
    return new Response(zipSync({[name]:strToU8(row('https://a.example/'+name))}));
  }) as typeof fetch;
  const engine=createEarlyWarning(db,request);
  assert.equal(engine.feed().status,'EMPTY');
  assert.equal(asked.length,0,'nothing is downloaded before the user asks');
  engine.load();engine.load();
  assert.equal(engine.feed().status,'LOADING');
  while (engine.feed().status==='LOADING') await new Promise(resolve=>setImmediate(resolve));
  for (let i=0;i<200&&asked.length<baselineDays+2;i++) await new Promise(resolve=>setImmediate(resolve));
  await new Promise(resolve=>setTimeout(resolve,20));
  assert.equal(new Set(asked).size,asked.length,'a second request does not repeat the download');
  const loaded=engine.feed();
  assert.equal(loaded.status,'READY');
  assert.equal(loaded.daysHeld,baselineDays+1);
  assert.match(loaded.error??'',/could not be read/);
  assert.equal(createEarlyWarning(db,async()=>{throw Error('offline');}).feed().daysHeld,baselineDays+1);
  db.close();
});
