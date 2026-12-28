import { isIP } from 'node:net';
import { unzipSync, strFromU8 } from 'fflate';
import type { IncidentCategory, IncidentFeed, IncidentReport } from '../shared/incidents.ts';

const base = 'https://data.gdeltproject.org/gdeltv2/';
const interval = 15 * 60_000;
const archiveName = /^(\d{14})(\.translation)?\.export\.CSV\.zip$/;
const lookback = 4;
const reportLimit = 400;
// An outage can show the last capture until its newest batch is this old.
const retention = 6 * 60 * 60_000;
// Answer with the held capture when a refresh takes longer than this.
const patience = 3000;

function timeStamp(digits:string) {
  if (!/^\d{14}$/.test(digits)) return NaN;
  const iso = `${digits.slice(0,4)}-${digits.slice(4,6)}-${digits.slice(6,8)}T${digits.slice(8,10)}:${digits.slice(10,12)}:${digits.slice(12)}Z`;
  const time = Date.parse(iso);
  return Number.isFinite(time) && new Date(time).toISOString().slice(0,19) === iso.slice(0,19) ? time : NaN;
}

function category(code:string, root:string):IncidentCategory|undefined {
  if (code==='181') return 'seizure';
  if (code==='191'||code==='176'||code.startsWith('163')||code.startsWith('172')) return 'disruption';
  if (root==='14') return 'protest';
  if (root==='19'||root==='20') return 'conflict';
  if (root==='18'&&!code.startsWith('182')) return 'attack';
}

export function publisherLink(raw:string) {
  if (!raw || raw.length>2000) return;
  try {
    const url = new URL(raw);
    const host = url.hostname.replace(/^www\./,'');
    if (url.protocol!=='https:'||url.port||url.username||url.password||!host.includes('.')||
        isIP(host)||/\.(?:local|localhost|internal|lan)$/.test(host)) return;
    url.hash = '';
    return {sourceUrl:url.href,publisher:host};
  } catch { return; }
}

export function parseIncidentRows(tsv:string, batch:number):IncidentReport[] {
  const reports:IncidentReport[] = [];
  for (const line of tsv.split(/\r?\n/)) {
    const cells = line.split('\t');
    if (cells.length!==61) continue;
    // The 2.0 export inserts ADM2 into each geography group.
    const id=cells[0], day=cells[1], code=cells[26], type=cells[51];
    const group=category(code,cells[28]);
    if (!group||!/^\d+$/.test(id)||!/^[1-5]$/.test(type)) continue;
    const indexed=timeStamp(cells[59]), event=timeStamp(day+'000000');
    if (indexed!==batch||!Number.isFinite(event)||event>indexed||indexed-event>72*60*60_000) continue;
    const lat=Number(cells[56]), lon=Number(cells[57]);
    const place=cells[52].trim();
    if (!place||place.length>220||!cells[56].trim()||!cells[57].trim()||
        !Number.isFinite(lat)||!Number.isFinite(lon)||Math.abs(lat)>90||Math.abs(lon)>180) continue;
    const source=publisherLink(cells[60]);
    if (!source) continue;
    reports.push({
      id:'gdelt:'+id, category:group, place, countryCode:cells[53], lat, lon,
      precision:type==='3'||type==='4'?'place':'area',
      eventDay:new Date(event).toISOString().slice(0,10), indexedAt:new Date(indexed).toISOString(), code,
      ...source,
    });
  }
  return reports;
}

export async function downloadIncidentData(url:string, request:typeof fetch, limit:number, headers?:HeadersInit, timeout=9000) {
  const response = await request(url,{redirect:'error',signal:AbortSignal.timeout(timeout),headers});
  if (!response.ok||!response.body) throw Error(`Incident source returned HTTP ${response.status}`);
  const reader=response.body.getReader();
  const chunks:Uint8Array[]=[];
  let size=0;
  try {
    for (;;) {
      const next=await reader.read();
      if (next.done) return Buffer.concat(chunks,size);
      size+=next.value.byteLength;
      if (size>limit) throw Error('Incident source response exceeded the size limit');
      chunks.push(next.value);
    }
  } finally { await reader.cancel().catch(()=>{}); }
}

export function createIncidentProvider(request:typeof fetch, countryCode?:string) {
  const batches=new Map<string,IncidentReport[]>();
  let inFlight:Promise<IncidentFeed>|undefined;
  let current:IncidentFeed|undefined;
  let usable:IncidentFeed|undefined;
  let nextPoll=0;

  async function readBatch(filename:string) {
    const cachedBatch=batches.get(filename);
    if (cachedBatch) return cachedBatch;
    const matched=archiveName.exec(filename)!;
    const bytes=await downloadIncidentData(base+filename,request,2_000_000);
    const entries=unzipSync(bytes,{filter:entry=>entry.name===filename.slice(0,-4)&&entry.originalSize<=8_000_000});
    const csv=entries[filename.slice(0,-4)];
    if (!csv) throw Error('GDELT batch format changed');
    const text=strFromU8(csv);
    // Rows in an unknown layout are skipped one by one. A batch made only of
    // those is a failed read. It must not look like a quiet one.
    if (text.trim()&&!text.split('\n').some(line=>line.split('\t').length===61)) throw Error('GDELT batch format changed');
    // Scope before caching, deduplication and the result cap. A busy global
    // batch must not evict every local lead before the API sees it.
    const result=parseIncidentRows(text,timeStamp(matched[1]))
      .filter(report=>!countryCode||report.countryCode===countryCode);
    batches.set(filename,result);
    if (batches.size>24) batches.delete(batches.keys().next().value!);
    return result;
  }

  async function stream(translated:boolean) {
    const suffix=translated?'.translation':'';
    const text=(await downloadIncidentData(base+(translated?'lastupdate-translation.txt':'lastupdate.txt'),request,16_000)).toString('utf8');
    const names=text.split(/\s+/).map(value=>value.split('/').at(-1)??'');
    const filename=names.find(name=>archiveName.test(name)&&name.includes('.translation')===translated);
    const match=filename&&archiveName.exec(filename);
    const published=match?timeStamp(match[1]):NaN;
    const now=Date.now();
    if (!Number.isFinite(published)||Math.abs(now-published)>3*60*60_000) throw Error('GDELT did not publish a recent batch');
    // A fast manifest clock should not hide earlier batches or show future times.
    const latest=Math.min(published,Math.floor(now/interval)*interval);
    const files=Array.from({length:lookback},(_,i)=>{
      const stamp=new Date(latest-i*interval).toISOString().slice(0,19).replace(/\D/g,'');
      return stamp+suffix+'.export.CSV.zip';
    });
    const results=await Promise.allSettled(files.map(readBatch));
    const reports=results.flatMap(result=>result.status==='fulfilled'?result.value:[]);
    const available=results.some(result=>result.status==='fulfilled');
    if (!available) throw Error('GDELT batch downloads failed');
    const actualLatest=latest-results.findIndex(result=>result.status==='fulfilled')*interval;
    return {reports,latest:actualLatest,partial:results.some(result=>result.status==='rejected')};
  }

  async function refresh():Promise<IncidentFeed> {
    const results=await Promise.allSettled([stream(false),stream(true)]);
    const feeds=results.flatMap(result=>result.status==='fulfilled'?[result.value]:[]);
    if (!feeds.length) {
      const error='Recent GDELT batches could not be retrieved. Check the provider or try again shortly.';
      return {status:'OFFLINE',retrievedAt:null,latestBatch:null,reports:[],error};
    }
    const ordered=feeds.flatMap(feed=>feed.reports).sort((a,b)=>b.indexedAt.localeCompare(a.indexedAt));
    const ids=new Set<string>(), keys=new Set<string>();
    const unique=ordered.filter(report=>{
      const key=JSON.stringify([report.sourceUrl,report.category,report.lat,report.lon,report.eventDay]);
      if (ids.has(report.id)||keys.has(key)) return false;
      ids.add(report.id);keys.add(key);return true;
    });
    const gaps:string[]=[];
    if (feeds.length!==results.length||feeds.some(feed=>feed.partial)) gaps.push('Some English or translated batches were unavailable.');
    if (unique.length>reportLimit) gaps.push(`Showing the newest ${reportLimit} of ${unique.length} matching leads.`);
    return {
      status:gaps.length?'PARTIAL':'OK',retrievedAt:new Date().toISOString(),
      latestBatch:new Date(Math.max(...feeds.map(feed=>feed.latest))).toISOString(),reports:unique.slice(0,reportLimit),
      ...(gaps.length?{error:gaps.join(' ')}:{}),
    };
  }

  // The held capture keeps its own batch and retrieval times. OFFLINE with those
  // times is a retained view. OFFLINE with null times means nothing is held.
  function retained(status:'PARTIAL'|'OFFLINE', reason:string):IncidentFeed|undefined {
    if (usable&&Date.now()-Date.parse(usable.latestBatch!)>retention) usable=undefined;
    return usable&&{...usable,status,error:[reason,'Showing the last successful capture.',usable.error].filter(Boolean).join(' ')};
  }

  async function update() {
    const live=await refresh();
    const held=retained('OFFLINE',live.error??'');
    if (live.status==='OFFLINE') {
      current=held??live;
      nextPoll=Date.now()+60_000;
      return current;
    }
    // A complete empty capture is news. An empty one with gaps proves nothing,
    // so it is reported but does not displace leads held for an outage.
    if (live.status==='OK'||live.reports.length||!held) usable=live;
    current=live;
    nextPoll=Date.now()+120_000;
    return live;
  }

  return async function incidents():Promise<IncidentFeed> {
    if (current&&Date.now()<nextPoll) return current;
    inFlight??=update().finally(()=>{inFlight=undefined;});
    const held=current?.status==='OFFLINE'
      ?retained('OFFLINE','GDELT is still unavailable.')
      :retained('PARTIAL','GDELT is responding slowly.');
    if (!held) return inFlight;
    let timer:ReturnType<typeof setTimeout>|undefined;
    try {
      return await Promise.race([inFlight,new Promise<IncidentFeed>(resolve=>{timer=setTimeout(()=>resolve(held),patience);})]);
    } finally { clearTimeout(timer); }
  };
}
