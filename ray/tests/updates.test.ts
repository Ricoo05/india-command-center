import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseUpdates, createUpdates } from '../server/updates.ts';
import { openDatabase } from '../server/database.ts';
import { matchesReportingTopic } from '../shared/updates.ts';
test('India command requests only the two domestic institutions and two national newsrooms by default',async()=>{
  const db=openDatabase(':memory:');
  const urls:string[]=[];
  try{
    const feed=await createUpdates(db,async input=>{
      urls.push(new URL(String(input)).hostname);
      return new Response('<rss><channel/></rss>');
    })();
    assert.deepEqual(feed.sources.map(s=>s.id).sort(),['indian-express','rbi','sebi','the-hindu']);
    assert.deepEqual(urls.sort(),['indianexpress.com','www.rbi.org.in','www.sebi.gov.in','www.thehindu.com']);
  }finally{db.close();}
});

test('publisher refresh failures keep the last usable capture and a valid empty feed replaces it',async({mock})=>{
  const db=openDatabase(':memory:');
  const start=Date.parse('2026-10-02T12:00:00Z');
  mock.timers.enable({apis:['Date'],now:start});
  const item=(stamp:string)=>'<item><title>Rate decision</title><link>https://www.rbi.org.in/release</link><pubDate>'+stamp+'</pubDate></item>';
  const rss=(items='')=>'<rss><channel>'+items+'</channel></rss>';
  let body=rss(item(new Date(start).toUTCString())+item('unreadable'));
  const updates=createUpdates(db,async input=>new Response(String(input).includes('rbi.org.in')?body:rss()));
  async function read(){
    const feed=await updates();
    return {source:feed.sources.find(source=>source.id==='rbi'),records:feed.records};
  }
  try{
    const first=await read();
    assert.equal(first.source?.status,'OK');
    assert.equal(first.source?.skipped,1);
    assert.equal(first.records.length,1);
    for(const [bad,message] of [
      ['<html><body>Access denied</body></html>',/did not return/],
      [rss(item('invalid')), /no readable timestamps/],
      ['é'.repeat(1_000_001), /too large/],
    ] as const){
      mock.timers.tick(121000);
      body=bad;
      const result=await read();
      assert.equal(result.source?.status,'STALE');
      assert.match(result.source?.error??'',message);
      assert.equal(result.source?.retrievedAt,first.source?.retrievedAt);
      assert.deepEqual(result.records,first.records);
    }
    mock.timers.tick(121000);
    body=rss();
    const empty=await read();
    assert.equal(empty.source?.status,'OK');
    assert.equal(empty.source?.skipped,0);
    assert.deepEqual(empty.records,[]);
  }finally{db.close();}
});

test('an HTTP 200 challenge without a saved feed is offline',async()=>{
  const db=openDatabase(':memory:');
  try{
    const feed=await createUpdates(db,async()=>new Response('<html><body>Access denied</body></html>'))();
    assert.ok(feed.sources.every(source=>source.status==='OFFLINE'&&source.retrievedAt===null));
    assert.deepEqual(feed.records,[]);
  }finally{db.close();}
});

const source={id:'official',name:'Official institution',url:'https://example.org/feed',hosts:['example.org'],category:'economy' as const,primary:true};
test('publisher feeds preserve original times and exclude foreign links and future dates',()=>{
  const now=Date.now(),date=new Date(now-50000).toUTCString();
  const xml=`<rss><channel>
    <item><title>Rate announcement</title><link>https://example.org/releases/rates?utm_source=feed</link><description><![CDATA[<p>Source statement.</p>]]></description><pubDate>${date}</pubDate></item>
    <item><title>Foreign link</title><link>https://example.org.evil.test/post</link><pubDate>${date}</pubDate></item>
    <item><title>Future record</title><link>https://example.org/future</link><pubDate>${new Date(now+86400000).toUTCString()}</pubDate></item>
  </channel></rss>`;
  const records=parseUpdates(xml,source,now);
  assert.equal(records.length,1);
  assert.equal(records[0].url,'https://example.org/releases/rates');
  assert.equal(records[0].summary,'Source statement.');
  assert.equal(records[0].timeKind,'published');
  assert.equal(records[0].publishedAt,new Date(date).toISOString());
  assert.throws(()=>parseUpdates('<!DOCTYPE rss><rss/>',source),/Unsupported/);
});
test('Atom update time is labeled separately from original publication time',()=>{
  const now=Date.now(),date=new Date(now-10000).toISOString();
  const atom=`<feed xmlns="http://www.w3.org/2005/Atom"><entry><title>Sanctions update</title><link rel="alternate" href="https://example.org/sanctions"/><updated>${date}</updated><summary>Official text</summary></entry></feed>`;
  const [record]=parseUpdates(atom,source,now);
  assert.equal(record.url,'https://example.org/sanctions');
  assert.equal(record.timeKind,'updated');
  assert.equal(record.publishedAt,date);
});
test('publisher requests coalesce and one failed source preserves available updates',async()=>{
  const db=openDatabase(':memory:');let calls=0;
  const provider=createUpdates(db,async input=>{
    calls++;
    const url=String(input),host=new URL(url).hostname;
    if(host==='www.who.int')return new Response(null,{status:503});
    const target=host==='feeds.bbci.co.uk'?'https://www.bbc.com/news/'+(url.includes('business')?'business':'world')+'/test':host==='www.sebi.gov.in'?'https://www.sebi.gov.in/legal/circulars/test.html':'https://'+host+'/release';
    return new Response(`<rss><channel><item><title>Published source</title><link>${target}</link><pubDate>${new Date().toUTCString()}</pubDate></item></channel></rss>`);
  },'world');
  try{
    const [feed,same]=await Promise.all([provider(),provider()]);
    assert.equal(feed,same);assert.equal(calls,13);
    assert.equal(feed.sources.find(item=>item.id==='who')?.status,'OFFLINE');
    assert.equal(feed.records.length,11);
    await provider();assert.equal(calls,13);
  }finally{db.close();}
});
test('GDACS accepts official high-impact alert links and keeps the publisher update time',()=>{
  const now=Date.now(),published=new Date(now-3600000).toUTCString(),updated=new Date(now-300000).toUTCString();
  const xml=`<rss xmlns:gdacs="http://www.gdacs.org"><channel>${['Orange','Green','Red'].map((level,i)=>`<item>
  <title>${level} flood alert</title><pubDate>${published}</pubDate><gdacs:datemodified>${updated}</gdacs:datemodified><gdacs:alertlevel>${level}</gdacs:alertlevel>
  <link>http://${i===2?'gdacs.org.example.net':'www.gdacs.org'}/report.aspx?eventtype=FL&amp;eventid=${i+1}</link></item>`).join('')}</channel></rss>`;
  const records=parseUpdates(xml,{...source,id:'gdacs',hosts:['gdacs.org'],category:'hazards'},now);
  assert.equal(records.length,1);
  assert.equal(records[0].url,'https://www.gdacs.org/report.aspx?eventtype=FL&eventid=1');
  assert.equal(records[0].timeKind,'updated');
  assert.equal(records[0].publishedAt,new Date(updated).toISOString());
});
test('conflict and protest filters match publisher reporting without treating trade war as combat',()=>{
  const record={id:'fixture',publisherId:'bbc-world',publisher:'BBC News',primary:false,category:'world' as const,summary:'',url:'https://www.bbc.com/news/fixture',publishedAt:new Date().toISOString(),timeKind:'published' as const};
  assert.equal(matchesReportingTopic({...record,title:'Ceasefire talks resume'},'conflict'),true);
  assert.equal(matchesReportingTopic({...record,title:'Trade war rattles markets'},'conflict'),false);
  assert.equal(matchesReportingTopic({...record,title:'Protesters rally in the capital'},'unrest'),true);
});
test('WHO outbreak records use the documented API and preserve their original source links',async()=>{
  const db=openDatabase(':memory:');
  const date=new Date(Date.now()-60000).toISOString();
  const updates=createUpdates(db,async input=>String(input).includes('/api/news/diseaseoutbreaknews')
    ?Response.json({value:[
      {Title:'Explicit outbreak fixture',PublicationDate:date,UrlName:'2026-DON999',Summary:'Fixture summary'},
      {Title:'Invalid source path',PublicationDate:date,UrlName:'https://evil.test'},
    ]}):new Response('<rss><channel/></rss>'),'world');
  try{
    const feed=await updates();
    const records=feed.records.filter(record=>record.publisherId==='who');
    assert.equal(records.length,1);
    assert.equal(records[0].publishedAt,date);
    assert.equal(records[0].url,'https://www.who.int/emergencies/disease-outbreak-news/item/2026-DON999');
  }finally{db.close();}
});
