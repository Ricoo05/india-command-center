import { unzipSync, strFromU8 } from 'fflate';
import type { openDatabase } from './database.ts';
import { downloadIncidentData, publisherLink } from './incidents.ts';
import { baselineDays, earlyWarningEvaluation, indiaStates, minimumBaseline, warningsFor, warningTopics, type EarlyWarningFeed, type WarningDay } from '../shared/early-warning.ts';

const setting = 'early-warning-v1';
const dayName = (time:number) => new Date(time).toISOString().slice(0,10);
const topicOf = (root:string) => Object.entries(warningTopics).find(([,topic])=>(topic.roots as readonly string[]).includes(root))?.[0];

// One daily GDELT export, reduced to counts of distinct article links.
export function countWarningDay(tsv:string, day:string):WarningDay {
  const every=new Set<string>(), found=new Map<string,Set<string>>();
  let readable=false;
  for (const line of tsv.split('\n')) {
    const cells=line.split('\t');
    if (cells.length!==58) continue;
    readable=true;
    if (cells[51]!=='IN') continue;
    const url=cells[57].trim();
    every.add(url);
    const topic=topicOf(cells[28]);
    if (!topic||!indiaStates[cells[52]]) continue;
    const key=cells[52]+'|'+topic;
    found.set(key,(found.get(key)??new Set()).add(url));
  }
  if (!readable) throw Error('GDELT daily format changed');
  const links=Object.fromEntries([...found].map(([key,urls])=>[key,[...urls].flatMap(url=>publisherLink(url)?.sourceUrl??[]).slice(0,5)]));
  return {day,total:every.size,counts:Object.fromEntries([...found].map(([key,urls])=>[key,urls.size])),links};
}

export async function readWarningDay(day:string, request:typeof fetch) {
  const name=day.replaceAll('-','')+'.export.CSV';
  const bytes=await downloadIncidentData(`https://data.gdeltproject.org/events/${name}.zip`,request,25_000_000,undefined,90_000);
  const csv=unzipSync(bytes,{filter:entry=>entry.name===name&&entry.originalSize<=250_000_000})[name];
  if (!csv) throw Error('GDELT daily format changed');
  return countWarningDay(strFromU8(csv),day);
}

export function createEarlyWarning(db:ReturnType<typeof openDatabase>, request:typeof fetch) {
  let days=(db.setting(setting) as WarningDay[]|null)??[];
  let loading:Promise<void>|undefined, error:string|undefined, retryAt=0;
  // Yesterday's file appears during the following morning, so it may be absent.
  const wanted=()=>Array.from({length:baselineDays+2},(_,i)=>dayName(Date.now()-(i+1)*864e5));
  const missing=()=>wanted().filter(day=>!days.some(item=>item.day===day));

  async function fill() {
    const list=missing(), yesterday=dayName(Date.now()-864e5);
    error=undefined;
    async function worker() {
      for (let day=list.shift();day;day=list.shift()) {
        try {
          const read=await readWarningDay(day,request), first=wanted().at(-1)!;
          days=[...days,read].filter(item=>item.day>=first).sort((a,b)=>a.day.localeCompare(b.day));
          // Only the newest day is shown, so older days keep counts alone.
          days=days.map((item,i)=>i===days.length-1?item:{day:item.day,total:item.total,counts:item.counts});
          db.setSetting(setting,days);
        } catch { if (day!==yesterday) error='Some GDELT days could not be read.'; }
      }
    }
    await Promise.all([worker(),worker()]);
    retryAt=Date.now()+60*60_000;
  }
  function load() { loading??=fill().finally(()=>{loading=undefined;}); }

  function feed():EarlyWarningFeed {
    // The first load is large and starts only when the user asks for it.
    if (days.length>=minimumBaseline&&missing().length&&Date.now()>=retryAt) load();
    const day=days.at(-1)?.day??null, ready=days.length>minimumBaseline;
    const stale=!!day&&day<dayName(Date.now()-3*864e5);
    return {
      status:!ready?loading?'LOADING':'EMPTY':stale?'STALE':'READY',day,daysHeld:days.length,daysNeeded:minimumBaseline+1,
      warnings:ready&&!stale?warningsFor(days,day!):[],evaluation:earlyWarningEvaluation,...(error?{error}:{}),
    };
  }
  return {feed,load};
}
