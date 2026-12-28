import { z } from 'zod';
import twitterText from 'twitter-text';
import { isHttpsUrl, locationSchema } from './model.ts';
import { publisherTimestampLabel, type SourceUpdate } from './updates.ts';

export const verificationStates=['unverified','reviewed','corroborated','confirmed','disputed','outdated'] as const;
const source=z.object({
 title:z.string().max(500),url:z.url().max(2000).refine(isHttpsUrl),verification:z.enum(verificationStates),observedAt:z.string().max(100),
 publisher:z.string().max(150).optional(),publisherTime:z.string().max(240).optional(),retrievedAt:z.iso.datetime().optional(),
});
export const briefSchema=z.object({
 title:z.string().trim().min(1).max(200),location:locationSchema,eventTime:z.string().max(100),uncertainty:z.string().max(4000),
 limit:z.number().int().min(1).max(25000),
 posts:z.array(z.object({text:z.string().max(5000),classification:z.enum(['Reported observation','Analysis','Hypothesis']),sources:z.array(source).max(20)})).min(1).max(20),
 checklist:z.object({originalSources:z.boolean(),timeAndPlace:z.boolean(),uncertainty:z.boolean(),mediaRights:z.boolean()}),
 contextOnly:z.boolean().optional(),
 origin:z.literal('ai').optional(),
});
// Work in progress may still have a blank title or source link. Recover it rather than losing it.
const unfinished=z.string().max(100000);
export const draftSchema=briefSchema.extend({
 title:unfinished,eventTime:unfinished,uncertainty:unfinished,limit:briefSchema.shape.limit.catch(280),
 posts:z.array(z.object({...briefSchema.shape.posts.element.shape,text:unfinished,sources:z.array(source.extend({title:unfinished,url:unfinished,observedAt:unfinished}))})).min(1),
});
export type Brief=z.infer<typeof briefSchema>&{id?:string;updatedAt?:string};
export function postLength(text:string){return twitterText.parseTweet(text).weightedLength;}
export function blankBrief(location:Brief['location']):Brief{return {title:'Untitled research brief',location,eventTime:'',uncertainty:'',limit:280,posts:[{text:'',classification:'Reported observation',sources:[]}],checklist:{originalSources:false,timeAndPlace:false,uncertainty:false,mediaRights:false}};}
export function reviewedBrief(location:Brief['location'],claim:string,uncertainty:string,selected:SourceUpdate[],verification:'reviewed'|'unverified'='reviewed'):Brief{
 const draft=blankBrief(location);
 const sources=[...new Map(selected.map(item=>[item.url,item])).values()].map(item=>({
  title:item.title,url:item.url,verification,observedAt:'',
  publisher:item.publisher,
  publisherTime:publisherTimestampLabel(item),
  retrievedAt:item.retrievedAt,
 }));
 const text=claim.trim(),missingLinks=sources.filter(item=>!text.includes(item.url));
 const withLinks=missingLinks.length?text+'\n\n'+missingLinks.map(item=>item.url).join('\n'):text;
 const fits=withLinks.length<=5000&&postLength(withLinks)<=draft.limit;
 const posts:Brief['posts']=fits
  ?[{text:withLinks,classification:'Reported observation',sources}]
  :[{text,classification:'Reported observation',sources}];
 if(!fits){
  for(let index=0;index<missingLinks.length;index+=2){
   const references=missingLinks.slice(index,index+2);
   posts.push({text:'Sources\n'+references.map(item=>item.url).join('\n'),classification:'Reported observation',sources:references});
  }
 }
 return {...draft,title:text.slice(0,200),contextOnly:true,uncertainty:uncertainty.trim(),posts};
}
export function briefReport(record:Brief,exportedAt=new Date().toISOString()){
 return `# OMNIS Research Brief — ${record.title}\n\nExported: ${exportedAt}\n${record.contextOnly?'Research viewpoint':'Location'}: ${record.location.name} (${record.location.lat}, ${record.location.lon})\nEvent date/time: ${record.eventTime||'Not recorded'}\nUncertainty: ${record.uncertainty||'Not recorded'}\n\n${record.origin==='ai'?'AI-assisted draft.':'Human-authored draft.'} Verification labels are analyst assessments, not independent verification.\n\n${record.posts.map((post,i)=>`## Post ${i+1} — ${post.classification}\n\n${post.text}\n\nWeighted length: ${postLength(post.text)} / ${record.limit}\n\nSources for this post:\n${post.sources.length?post.sources.map(s=>`- ${s.title||s.url}\n  ${s.url}\n  Verification: ${s.verification.toUpperCase()}\n  Observation time: ${s.observedAt||'Unknown'}${s.publisher?'\n  Publisher: '+s.publisher:''}${s.publisherTime?'\n  Publisher timestamp: '+s.publisherTime:''}${s.retrievedAt?'\n  Retrieved: '+s.retrievedAt:''}`).join('\n'):'- No sources attached.'}`).join('\n\n')}\n\n## Review checklist\n${Object.entries(record.checklist).map(([key,value])=>`- [${value?'x':' '}] ${key}`).join('\n')}\n\nPublishing is manual. Attached source links do not grant rights to reproduce their media.\n`;
}
