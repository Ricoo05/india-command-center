import { createHash } from 'node:crypto';
import { SaxesParser } from 'saxes';
import { z } from 'zod';
import type { openDatabase } from './database.ts';
import { indiaDay, type ExcludedEntries, type SourceUpdate, type UpdateCategory, type UpdatesFeed, type UpdateSourceStatus } from '../shared/updates.ts';

type FeedSource={
  id:string;name:string;url:string;hosts:string[];category:UpdateCategory;primary:boolean;format?:'who';minimumRefreshSeconds?:number;
  // A rolling feed drops reports by age, so keep captured ones for the display window.
  rolling?:true;
};
const sources:FeedSource[]=[
  {id:'fed',name:'Federal Reserve',url:'https://www.federalreserve.gov/feeds/press_all.xml',hosts:['federalreserve.gov'],category:'economy',primary:true},
  {id:'ecb',name:'European Central Bank',url:'https://www.ecb.europa.eu/rss/press.html',hosts:['ecb.europa.eu'],category:'economy',primary:true},
  {id:'boe',name:'Bank of England',url:'https://www.bankofengland.co.uk/rss/news',hosts:['bankofengland.co.uk'],category:'economy',primary:true},
  {id:'ofsi',name:'UK financial sanctions · OFSI',url:'https://www.gov.uk/government/organisations/office-of-financial-sanctions-implementation.atom',hosts:['gov.uk'],category:'sanctions',primary:true},
  {id:'who',name:'WHO · Disease Outbreak News',url:'https://www.who.int/api/news/diseaseoutbreaknews?%24orderby=PublicationDate%20desc&%24top=20&%24select=Title,PublicationDate,Summary,UrlName',hosts:['who.int'],category:'health',primary:true,format:'who'},
  {id:'un-news',name:'UN News',url:'https://news.un.org/feed/subscribe/en/news/all/rss.xml',hosts:['news.un.org'],category:'world',primary:false},
  {id:'bbc-world',name:'BBC News · World',url:'https://feeds.bbci.co.uk/news/world/rss.xml',hosts:['bbc.com','bbc.co.uk'],category:'world',primary:false},
  {id:'bbc-business',name:'BBC News · Business',url:'https://feeds.bbci.co.uk/news/business/rss.xml',hosts:['bbc.com','bbc.co.uk'],category:'markets',primary:false},
  {id:'rbi',name:'Reserve Bank of India',url:'https://www.rbi.org.in/pressreleases_rss.xml',hosts:['rbi.org.in'],category:'economy',primary:true,rolling:true},
  {id:'sebi',name:'SEBI · regulatory updates',url:'https://www.sebi.gov.in/sebirss.xml',hosts:['sebi.gov.in'],category:'markets',primary:true,minimumRefreshSeconds:3600,rolling:true},
  {id:'the-hindu',name:'The Hindu · National',url:'https://www.thehindu.com/news/national/feeder/default.rss',hosts:['thehindu.com'],category:'world',primary:false,minimumRefreshSeconds:900,rolling:true},
  {id:'indian-express',name:'The Indian Express · India',url:'https://indianexpress.com/section/india/feed/',hosts:['indianexpress.com'],category:'world',primary:false,minimumRefreshSeconds:900,rolling:true},
  {id:'gdacs',name:'Global Disaster Alert and Coordination System (GDACS)',url:'https://www.gdacs.org/contentdata/xml/rss_7d.xml',hosts:['gdacs.org'],category:'hazards',primary:true,minimumRefreshSeconds:360},
];
const maxFeedBytes=2_000_000;
const reportLimit=200;
const displayWindow=14*86400000;
const entities:Record<string,string>={nbsp:' ',amp:'&',lt:'<',gt:'>',quot:'"',apos:"'",lsquo:'‘',rsquo:'’',ldquo:'“',rdquo:'”',ndash:'–',mdash:'—',hellip:'…'};
// Feed fields can hold HTML. Remove tags only: "CPI <4%" is text, not markup.
const clean=(text:string,max:number)=>text.replace(/<!--[\s\S]*?-->|<\/?[a-z][^<>]*>/gi,' ')
  .replace(/&(?:#(\d{1,7})|#x([\da-f]{1,6})|([a-z]{2,8}));/gi,(whole,decimal?:string,hex?:string,name?:string)=>{
    if(name)return entities[name.toLowerCase()]??whole;
    const code=decimal?Number(decimal):parseInt(hex!,16);
    return code>31&&code<=0x10ffff?String.fromCodePoint(code):' ';
  }).replace(/\s+/g,' ').trim().slice(0,max);
function publisherTime(source:FeedSource,timestamp:string){
  // Without a zone the exact time is unknown. Reading it in this computer's zone would invent one.
  const unzoned=timestamp.match(/^(?:[A-Za-z]+,?\s+)?(\d{1,2})\s+([A-Za-z]{3})\s+(\d{4})\s+\d{2}:\d{2}:\d{2}$/);
  const dateOnly=source.id==='sebi'?timestamp.match(/^(\d{1,2})\s+([A-Za-z]{3}),?\s+(\d{4})(?:\s+[+-]\d{4})?$/):null;
  const parts=unzoned||dateOnly;
  if(!parts)return {date:Date.parse(timestamp)};
  const month=['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'].findIndex(value=>value.toLowerCase()===parts[2].toLowerCase());
  const publisherDate=parts[3]+'-'+String(month+1).padStart(2,'0')+'-'+parts[1].padStart(2,'0'),date=Date.parse(publisherDate+'T00:00:00Z');
  if(month<0||!Number.isFinite(date)||new Date(date).toISOString().slice(0,10)!==publisherDate)return {date:NaN};
  return {date,publisherDate,publisherTimestamp:timestamp.slice(0,100),timestampNote:unzoned?'Publisher time zone is not supplied; exact UTC time is unknown.':'Publisher supplies a date without a publication time.'};
}
function makeRecord(source:FeedSource,titleText:string,summary:string,link:string,timestamp:string,timeKind:SourceUpdate['timeKind'],now:number,author=''):SourceUpdate|'outsideWindow'|'unreadable'|'notCovered' {
  try {
    const url=new URL(link.trim()),{date,...timeDetails}=publisherTime(source,timestamp.trim()),title=clean(titleText,400),host=url.hostname.toLowerCase();
    if(source.id==='sebi'&&!/^\/(?:media-and-notifications\/(?:press-releases|circulars)|legal)\//i.test(url.pathname))return 'notCovered';
    if(source.id==='gdacs'){
      if(host!=='www.gdacs.org'||url.pathname!=='/report.aspx'||!/^[A-Z]{2,3}$/.test(url.searchParams.get('eventtype')??'')||!/^\d+$/.test(url.searchParams.get('eventid')??''))return 'unreadable';
      if(url.protocol==='http:'&&!url.port)url.protocol='https:';
    }
    if(!title||url.protocol!=='https:'||url.username||url.password||url.href.length>2000||
      !source.hosts.some(domain=>host===domain||host.endsWith('.'+domain))||!Number.isFinite(date))return 'unreadable';
    // A date without a time is a calendar day in India, which starts before the UTC day.
    const future='publisherDate' in timeDetails?timeDetails.publisherDate!>indiaDay(now):date>now+300000;
    if(future||date<now-displayWindow)return 'outsideWindow';
    const byline=clean(author,150);
    url.hash='';
    for(const key of [...url.searchParams.keys()])if(/^(utm_|at_)/.test(key))url.searchParams.delete(key);
    return {id:createHash('sha256').update(source.id+' '+url.href).digest('hex').slice(0,24),
      title,summary:clean(summary,600),url:url.href,publishedAt:new Date(date).toISOString(),timeKind,
      publisher:source.name,publisherId:source.id,category:source.category,primary:source.primary,...timeDetails,...(byline?{byline}:{})};
  }catch{return 'unreadable';}
}

function parsePublisherFeed(xml:string,source:FeedSource,now=Date.now()) {
  if(xml.length>maxFeedBytes||/<!DOCTYPE/i.test(xml))throw Error('Unsupported publisher feed');
  const parser=new SaxesParser({xmlns:true});
  const records:SourceUpdate[]=[];
  let depth=0,entryDepth=0,field='',fieldDepth=0;
  let items=0,eligible=0,readable=0;
  const excluded:ExcludedEntries={outsideWindow:0,unreadable:0,notCovered:0,duplicate:0,overLimit:0};
  let entry:{title:string;summary:string;url:string;published:string;updated:string;alertLevel:string;byline:string}|null=null;
  parser.on('opentag',tag=>{
    depth++;
    if(depth===1&&!['rss','feed','RDF'].includes(tag.local))throw Error('Publisher did not return an RSS or Atom feed.');
    if((tag.local==='item'||tag.local==='entry')&&!entry){
      entryDepth=depth;entry={title:'',summary:'',url:'',published:'',updated:'',alertLevel:'',byline:''};return;
    }
    if(!entry||depth!==entryDepth+1)return;
    if(tag.local==='link'){
      const href=tag.attributes.href?.value;
      const rel=tag.attributes.rel?.value;
      if(href&&(!rel||rel==='alternate'))entry.url=href;
    }
    const names:Record<string,string>={title:'title',description:'summary',summary:'summary',link:'url',pubDate:'published',published:'published',updated:'updated',creator:'byline'};
    if(source.id==='gdacs'&&tag.uri==='http://www.gdacs.org'){
      field=tag.local==='alertlevel'?'alertLevel':tag.local==='datemodified'?'updated':'';
    }else field=names[tag.local]??'';
    fieldDepth=depth;
  });
  const append=(text:string)=>{
    if(!entry||!field)return;
    const key=field as keyof typeof entry;
    entry[key]=(entry[key]+text).slice(0,5000);
  };
  parser.on('text',append);
  parser.on('cdata',append);
  parser.on('closetag',()=>{
    if(entry&&depth===entryDepth){
      items++;
      if(source.id!=='gdacs'||/^(red|orange)$/i.test(entry.alertLevel.trim())){
        const latest=source.id==='gdacs'&&Date.parse(entry.updated)>Date.parse(entry.published)?entry.updated:entry.published;
        const timestamp=latest||entry.updated;
        eligible++;
        if(Number.isFinite(publisherTime(source,timestamp.trim()).date))readable++;
        const record=makeRecord(source,entry.title,entry.summary,entry.url,timestamp,latest&&latest===entry.published?'published':'updated',now,entry.byline);
        if(typeof record==='string')excluded[record]++;
        else records.push(record);
      }else excluded.notCovered++;
      entry=null;field='';
    }
    if(depth===fieldDepth)field='';
    depth--;
  });
  parser.write(xml).close();
  if(eligible&&!readable)throw Error('Publisher entries have no readable timestamps.');
  const unique=[...new Map(records.sort((a,b)=>a.publishedAt.localeCompare(b.publishedAt)).map(record=>[record.url,record])).values()];
  const retained=unique.sort((a,b)=>b.publishedAt.localeCompare(a.publishedAt)).slice(0,reportLimit);
  excluded.duplicate=records.length-unique.length;
  excluded.overLimit=unique.length-retained.length;
  return {records:retained,skipped:items-retained.length,excluded,items};
}
export function parseUpdates(xml:string,source:FeedSource,now=Date.now()):SourceUpdate[] {
  return parsePublisherFeed(xml,source,now).records;
}

async function readPublisherBody(response:Response) {
  const reader=response.body?.getReader();
  if(!reader)throw Error('Publisher returned an empty response.');
  const decoder=new TextDecoder();
  const chunks:string[]=[];
  let bytes=0;
  try{
    for(;;){
      const {done,value}=await reader.read();
      if(done)break;
      bytes+=value.byteLength;
      if(bytes>maxFeedBytes){
        void reader.cancel().catch(()=>{});
        throw Error('Publisher response too large.');
      }
      chunks.push(decoder.decode(value,{stream:true}));
    }
    chunks.push(decoder.decode());
    return chunks.join('');
  }finally{reader.releaseLock();}
}
function parseOutbreaks(raw:string,source:FeedSource) {
  const data=z.object({value:z.array(z.unknown()).max(100)}).parse(JSON.parse(raw));
  const schema=z.object({Title:z.string(),PublicationDate:z.string(),UrlName:z.string().regex(/^20\d{2}-DON\d+$/i),
    Summary:z.string().nullable().optional(),Overview:z.string().nullable().optional()});
  return data.value.flatMap(value=>{
    const parsed=schema.safeParse(value);
    if(!parsed.success)return [];
    const row=parsed.data;
    const record=makeRecord(source,row.Title,row.Summary||row.Overview||'',
      'https://www.who.int/emergencies/disease-outbreak-news/item/'+row.UrlName,row.PublicationDate,'published',Date.now());
    return typeof record==='string'?[]:[record];
  });
}

type Capture={records:SourceUpdate[];retrievedAt:string;skipped?:number;excluded?:ExcludedEntries;held?:number};
// Add a new capture to the reports already held. A changed headline keeps its earlier wording.
function mergeCapture(fresh:SourceUpdate[],previous:Capture|null,retrievedAt:string,rolling:boolean):Pick<Capture,'records'|'held'> {
  const earlier=new Map((previous?.records??[]).map(record=>[record.id,{...record,retrievedAt:record.retrievedAt??previous!.retrievedAt}]));
  const records=fresh.map(record=>{
    const before=earlier.get(record.id);
    earlier.delete(record.id);
    if(!before)return {...record,retrievedAt};
    const {revises,...wording}=before;
    const change=before.title===record.title?revises:wording;
    return {...record,retrievedAt,...(change?{revises:change}:{})};
  });
  if(!rolling)return {records};
  const held=[...earlier.values()].filter(record=>Date.now()-Date.parse(record.publishedAt)<displayWindow)
    .sort((a,b)=>b.publishedAt.localeCompare(a.publishedAt)).slice(0,Math.max(0,reportLimit-records.length));
  return {records:[...records,...held],held:held.length};
}

export function createUpdates(db:ReturnType<typeof openDatabase>,request:typeof fetch,scope:'india'|'world'='india') {
  const activeSources=sources.filter(source=>scope==='world'||['rbi','sebi','the-hindu','indian-express'].includes(source.id));
  let pending:Promise<UpdatesFeed>|undefined;
  const failures=new Map<string,{until:number;error:string}>();
  async function read(source:FeedSource) {
    const key='publisher-updates:'+source.id+':'+createHash('sha256').update(source.url).digest('hex').slice(0,8);
    const previous=db.cached(key) as Capture|null;
    const status=(state:UpdateSourceStatus['status'],error?:string):UpdateSourceStatus=>({
      id:source.id,name:source.name,url:source.url,status:state,
      count:previous?.records.length??0,retrievedAt:previous?.retrievedAt??null,skipped:previous?.skipped,excluded:previous?.excluded,held:previous?.held,error,
    });
    if(previous&&Date.now()-Date.parse(previous.retrievedAt)<(source.minimumRefreshSeconds??120)*1000)
      return {records:previous.records,source:status('OK')};
    const failed=failures.get(source.id);
    if(failed&&failed.until>Date.now())
      return {records:previous?.records??[],source:status(previous?'STALE':'OFFLINE',failed.error)};
    try{
      const accept=source.format==='who'?'application/json':source.id==='gdacs'?'application/xml':'application/rss+xml, application/atom+xml, text/xml';
      const response=await request(source.url,{signal:AbortSignal.timeout(source.format==='who'?16000:10000),redirect:'error',
        headers:{Accept:accept,'User-Agent':'OMNIS-personal-research-reader/0.1'}});
      if(!response.ok)throw Error('Publisher returned HTTP '+response.status);
      const body=await readPublisherBody(response);
      const parsed=source.format==='who'?{records:parseOutbreaks(body,source),skipped:undefined,excluded:undefined,items:1}:parsePublisherFeed(body,source);
      const retrievedAt=new Date().toISOString();
      const value:Capture={...mergeCapture(parsed.records,previous,retrievedAt,!!source.rolling&&parsed.items>0),skipped:parsed.skipped,excluded:parsed.excluded,retrievedAt};
      db.cache(key,value,displayWindow/1000);
      failures.delete(source.id);
      return {records:value.records,source:{id:source.id,name:source.name,url:source.url,
        status:'OK' as const,count:value.records.length,retrievedAt,skipped:value.skipped,excluded:value.excluded,held:value.held}};
    }catch(error){
      const reason=error instanceof Error?error.message:'Publisher unavailable';
      failures.set(source.id,{until:Date.now()+60000,error:reason});
      return {records:previous?.records??[],source:status(previous?'STALE':'OFFLINE',reason)};
    }
  }
  return function updates():Promise<UpdatesFeed> {
    if(pending)return pending;
    pending=Promise.all(activeSources.map(read)).then(results=>({
      records:[...new Map(results.flatMap(result=>result.records.map(record=>({...record,retrievedAt:record.retrievedAt??result.source.retrievedAt??undefined}))).map(record=>[record.url,record])).values()].filter(record=>Date.now()-Date.parse(record.publishedAt)<displayWindow)
        .sort((a,b)=>b.publishedAt.localeCompare(a.publishedAt)),
      sources:results.map(result=>result.source),retrievedAt:new Date().toISOString(),
    })).finally(()=>{pending=undefined;});
    return pending;
  };
}
