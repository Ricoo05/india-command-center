// Finds states where unverified news links about protest or violence are unusually
// numerous. It compares one complete day with the 28 days before it. A warning says
// that reporting rose. It does not confirm an event or predict an attack.
export const warningTopics = {
  protest:{label:'Protests',roots:['14']},
  violence:{label:'Violence',roots:['18','19','20']},
} as const;
export type WarningTopic = keyof typeof warningTopics;

// FIPS codes used by GDELT for Indian states and union territories.
export const indiaStates:Record<string,string> = {
  IN01:'Andaman and Nicobar Islands',IN02:'Andhra Pradesh',IN03:'Assam',IN05:'Chandigarh',IN06:'Dadra and Nagar Haveli',IN07:'Delhi',
  IN09:'Gujarat',IN10:'Haryana',IN11:'Himachal Pradesh',IN12:'Jammu and Kashmir',IN13:'Kerala',IN14:'Lakshadweep',IN16:'Maharashtra',
  IN17:'Manipur',IN18:'Meghalaya',IN19:'Karnataka',IN20:'Nagaland',IN21:'Odisha',IN22:'Puducherry',IN23:'Punjab',IN24:'Rajasthan',
  IN25:'Tamil Nadu',IN26:'Tripura',IN28:'West Bengal',IN29:'Sikkim',IN30:'Arunachal Pradesh',IN31:'Mizoram',IN33:'Goa',IN34:'Bihar',
  IN35:'Madhya Pradesh',IN36:'Uttar Pradesh',IN37:'Chhattisgarh',IN38:'Jharkhand',IN39:'Uttarakhand',
};

export type WarningDay = {day:string;total:number;counts:Record<string,number>;links?:Record<string,string[]>};
export type Warning = {state:string;topic:WarningTopic;day:string;count:number;usual:number;score:number;links:string[]};
export type EarlyWarningFeed = {
  status:'EMPTY'|'LOADING'|'READY'|'STALE';day:string|null;daysHeld:number;daysNeeded:number;
  warnings:Warning[];evaluation:string;error?:string;
};

export const baselineDays = 28;
export const minimumBaseline = 21;
const minimumScore = 1.5, minimumCount = 5;

// The rule was picked on 18 October to 19 November 2026 and scored on 20 November
// to 23 December: 27 of 99 warnings came before one of the 118 rises. Repeat it with
// scripts/evaluate-early-warning.ts.
export const earlyWarningEvaluation = 'Tested on 34 later days of 2026: about 1 in 4 warnings came before a real rise in reports over the next 3 days (5 times chance), and the rule caught about 1 in 4 rises. No warning does not mean an area is safe.';

const shift = (day:string, days:number) => new Date(Date.parse(day+'T00:00:00Z')+days*864e5).toISOString().slice(0,10);

export function baseline(days:WarningDay[], day:string) {
  const first=shift(day,-baselineDays);
  return days.filter(item=>item.day>=first&&item.day<day&&item.total>0);
}

export function warningsFor(days:WarningDay[], day:string):Warning[] {
  const current=days.find(item=>item.day===day), before=baseline(days,day);
  if (!current?.total||before.length<minimumBaseline) return [];
  const warnings:Warning[]=[];
  for (const [key,count] of Object.entries(current.counts)) {
    const [code,topic]=key.split('|') as [string,WarningTopic];
    if (count<minimumCount||!indiaStates[code]||!warningTopics[topic]) continue;
    // Shares cancel out busy and quiet news days.
    const shares=before.map(item=>(item.counts[key]??0)/item.total);
    const mean=shares.reduce((sum,value)=>sum+value,0)/shares.length;
    const spread=Math.sqrt(shares.reduce((sum,value)=>sum+(value-mean)**2,0)/(shares.length-1))*current.total;
    const usual=mean*current.total, score=(count-usual)/Math.max(Math.sqrt(usual+1),spread);
    if (score>=minimumScore) warnings.push({state:indiaStates[code],topic,day,count,usual:Math.round(usual*10)/10,score:Math.round(score*10)/10,links:current.links?.[key]??[]});
  }
  return warnings.sort((a,b)=>b.score-a.score||a.state.localeCompare(b.state));
}
