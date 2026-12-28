// Score the rising-reports rule on past days. A rise means that the next three days
// together had at least 1.5 times the usual number of links, and six more than usual.
//   node --import tsx scripts/evaluate-early-warning.ts <folder> <first day> <last day>
// The folder keeps one small count file per day. Missing days are read from GDELT.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { readWarningDay } from '../server/early-warning.ts';
import { baseline, indiaStates, minimumBaseline, warningsFor, warningTopics, type WarningDay } from '../shared/early-warning.ts';

const [folder,first,last]=process.argv.slice(2);
if (!folder||!/^\d{4}-\d\d-\d\d$/.test(first??'')||!/^\d{4}-\d\d-\d\d$/.test(last??'')) throw Error('Give a folder, a first day and a last day.');
const list:string[]=[];
for (let time=Date.parse(first+'T00:00:00Z');time<=Date.parse(last+'T00:00:00Z');time+=864e5) list.push(new Date(time).toISOString().slice(0,10));
await mkdir(folder,{recursive:true});
const days:WarningDay[]=[], queue=[...list];
await Promise.all(Array.from({length:4},async()=>{
  for (let day=queue.shift();day;day=queue.shift()) {
    const file=join(folder,day+'.json');
    let item:WarningDay|undefined=await readFile(file,'utf8').then(JSON.parse).catch(()=>undefined);
    if (!item) { item=await readWarningDay(day,fetch); await writeFile(file,JSON.stringify(item)); }
    days.push(item);
  }
}));
days.sort((a,b)=>a.day.localeCompare(b.day));

const keys=Object.keys(indiaStates).flatMap(code=>Object.keys(warningTopics).map(topic=>code+'|'+topic));
const usable=days.filter((item,i)=>baseline(days,item.day).length>=minimumBaseline&&i+3<days.length);
function score(part:WarningDay[]) {
  let warnings=0,correct=0,rises=0,cells=0;
  for (const item of part) {
    const at=days.indexOf(item), next=days.slice(at+1,at+4), before=baseline(days,item.day);
    const warned=new Set(warningsFor(days,item.day).map(warning=>warning.state+'|'+warning.topic));
    for (const key of keys) {
      const share=before.reduce((sum,past)=>sum+(past.counts[key]??0)/past.total,0)/before.length;
      const usual=next.reduce((sum,day)=>sum+share*day.total,0), seen=next.reduce((sum,day)=>sum+(day.counts[key]??0),0);
      const rise=seen>=1.5*usual&&seen-usual>=6, [code,topic]=key.split('|'), alert=warned.has(indiaStates[code]+'|'+topic);
      cells++; rises+=+rise; warnings+=+alert; correct+=+(alert&&rise);
    }
  }
  return {from:part[0].day,to:part.at(-1)!.day,days:part.length,warnings,perDay:+(warnings/part.length).toFixed(1),followedByRise:correct,
    precision:+(correct/warnings).toFixed(2),rises,found:+(correct/rises).toFixed(2),chance:+(rises/cells).toFixed(3)};
}
const half=Math.floor(usable.length/2);
console.log(JSON.stringify({pickedOn:score(usable.slice(0,half)),testedOn:score(usable.slice(half))},null,2));
