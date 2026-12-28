import {headlineSignals} from './headline-signals.mjs';

// Find headlines from different publishers that may describe one event, even when
// the wording differs. A match is a lead: an analyst compares both originals.
export const EVENT_MATCH_VERSION='event-match-1';
const NUMBERS=new Map('one two three four five six seven eight nine ten eleven twelve'.split(' ').map((word,i)=>[word,String(i+1)]));
const SAME=new Map(Object.entries({
  dead:'killed died dies die death deaths fatal', crash:'accident collision crashes crashed', blast:'explosion explosions blasts exploded',
  shot:'firing gunned gunfire shooting', fire:'blaze gutted fires', snow:'snowfall snowstorm avalanche avalanches snows',
  arrest:'arrested held nabbed detained arrests', flood:'floods flooding flooded', protest:'protests protesters agitation stir',
  attack:'attacked attacks assault', cyberattack:'cyberattacks hacked ransomware', trapped:'stranded',
}).flatMap(([key,words])=>[[key,key],...words.split(' ').map(word=>[word,key])]));
const PLACES=new Map(Object.entries({
  andhra:'kurnool vijayawada visakhapatnam vizag tirupati guntur palnadu amaravati', telangana:'hyderabad warangal medipally kondagattu',
  delhi:'dwarka rohini noida gurugram', punjab:'amritsar ludhiana jalandhar chandigarh', haryana:'gurgaon faridabad hisar',
  kashmir:'srinagar poonch rajouri anantnag baramulla pulwama jammu gulmarg kargil', ladakh:'leh', bengal:'kolkata murshidabad howrah siliguri petrapole',
  assam:'guwahati dibrugarh', manipur:'imphal churachandpur', meghalaya:'shillong jaintia', odisha:'puri bhubaneswar cuttack',
  jharkhand:'ranchi dhanbad jamshedpur', bihar:'patna gaya jamui nawada', chhattisgarh:'raipur bastar korba', rajasthan:'jaipur jodhpur udaipur kota',
  gujarat:'ahmedabad surat vadodara', maharashtra:'mumbai pune nagpur gadchiroli thane', karnataka:'bengaluru bangalore mysuru mangaluru',
  keralam:'kerala kochi kozhikode kasaragod sabarimala ernakulam thiruvananthapuram', tamilnadu:'chennai coimbatore madurai villupuram kallakurichi nilgiris tenkasi',
  uttarpradesh:'lucknow kanpur meerut varanasi prayagraj ayodhya', uttarakhand:'dehradun haridwar', himachal:'shimla manali', goa:'panaji', madhyapradesh:'bhopal indore ujjain gwalior',
}).flatMap(([key,words])=>[[key,key],...words.split(' ').map(word=>[word,key])]));
const STOP=new Set('a an the and or of in on at to for from by with as is are was were be been has have had it its his her their this that than after before over under into near amid says said say live updates update news india indian december day what how why who will would can not no new more also our he she they due day days later'.split(' '));

function features(text){
  const plain=text.normalize('NFKC').toLocaleLowerCase('en-US').replace(/tamil nadu/gu,'tamilnadu').replace(/uttar pradesh|\bu\.p\./gu,'uttarpradesh').replace(/madhya pradesh/gu,'madhyapradesh').replace(/[’']s\b/gu,'');
  const terms=new Set(),places=new Set(),numbers=new Set();
  for(const word of plain.match(/[\p{L}][\p{L}\p{M}]*|\d+/gu)??[]){
    if(PLACES.has(word))places.add(PLACES.get(word));
    if(NUMBERS.has(word)||/^\d{1,3}$/.test(word))numbers.add(NUMBERS.get(word)??word);
    else if(!STOP.has(word)&&word.length>2&&!/^\d+$/.test(word))terms.add(SAME.get(word)??word.replace(/(?<=\p{L}{4})(?:ing|ed|es|s)$/u,''));
  }
  return {terms,places,numbers,codes:new Set(headlineSignals(text).signals.map(signal=>signal.code))};
}
const shared=(left,right)=>[...left].filter(item=>right.has(item));

// Rows need id, text, date (YYYY-MM-DD) and publisher. Returns the best pairs first.
export function possibleSameEvents(rows,{maximumDays=2,minimumScore=7,limit=40}={}){
  const items=rows.map(row=>({row,...features(row.text)})),counts=new Map();
  for(const item of items)for(const term of item.terms)counts.set(term,(counts.get(term)??0)+1);
  const weight=term=>Math.log((1+items.length)/(1+counts.get(term)));
  const pairs=[];
  for(let i=0;i<items.length;i++)for(let j=i+1;j<items.length;j++){
    const left=items[i],right=items[j];
    if(left.row.publisher===right.row.publisher||!left.codes.size&&!right.codes.size||Math.abs(Date.parse(left.row.date)-Date.parse(right.row.date))>maximumDays*864e5)continue;
    const terms=shared(left.terms,right.terms),places=shared(left.places,right.places),numbers=shared(left.numbers,right.numbers);
    // Two shared words without a shared place or number are too weak to show.
    if(terms.length<(places.length||numbers.length?2:3)||left.places.size&&right.places.size&&!places.length)continue;
    const score=terms.reduce((sum,term)=>sum+weight(term),0)+(places.length?1.5:0)+(numbers.length?1:0);
    if(score>=minimumScore)pairs.push({left:left.row,right:right.row,score,reasons:{terms,places,numbers}});
  }
  return pairs.sort((a,b)=>b.score-a.score||a.left.id.localeCompare(b.left.id)).slice(0,limit);
}
