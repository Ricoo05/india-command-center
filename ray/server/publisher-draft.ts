import {z} from 'zod';
import {briefSchema,postLength,reviewedBrief,type Brief} from '../shared/brief.ts';
import {locationSchema} from '../shared/model.ts';
import {publisherTimestampLabel,type SourceUpdate} from '../shared/updates.ts';
import type {createAnalyst} from './analyst.ts';

export const publisherDraftInput=z.object({
  location:locationSchema,
  sources:z.array(z.object({id:z.string().min(1).max(128),publishedAt:z.iso.datetime()})).min(1).max(4),
});
const question=[
  'Write one concise, retrospective sentence (at most 170 characters) for a draft public news post in simple English.',
  'Use only the supplied publisher headlines and summaries. Choose one event. Use a Reported fact claim with the IDs of the reports that directly support it.',
  'Do not add facts, speculation, links, hashtags, handles, or quotes. Preserve any explicit uncertainty. Publication times do not establish event times.',
  'For conflict or terrorism, use broad public context. Omit live movements, precise positions, target information, weapons instructions, and other operational detail.',
  'If the evidence cannot support a safe retrospective sentence, return no claims.',
].join(' ');

export async function publisherDraft(analyze:ReturnType<typeof createAnalyst>['analyze'],location:Brief['location'],reports:SourceUpdate[]){
  const analysis=await analyze(question,reports.map(report=>({
    id:report.id,title:report.title,summary:report.summary,url:report.url,
    publisher:report.publisher,publisherTime:publisherTimestampLabel(report),observedAt:'',
    retrievedAt:report.retrievedAt??null,verification:'Publisher report pending review',
  })),'');
  const claim=analysis.claims.find(item=>item.classification==='Reported fact');
  if(!claim)throw Error('The selected reports did not support a draft.');
  const text=claim.text.replace(/\s+/g,' ').trim();
  if(!text||postLength(text)>210||/(?:https?:|www\.|[\p{L}\d-]+\.[a-z]{2,}\b|(?:^|\s)@\w|[-+]?\d{1,3}\.\d+\s*[,/]\s*[-+]?\d{1,3}\.\d+|\d{1,3}\s*[°º])/iu.test(text)){
    throw Error('The generated sentence could not be used. Try another report.');
  }
  const sources=reports.filter(report=>claim.sourceIds.includes(report.id));
  if(!sources.length)throw Error('The generated sentence had no source links.');
  const prefix=new Set(sources.map(source=>source.publisherId.startsWith('bbc-')?'bbc':source.publisherId)).size===1?'One publisher reports: ':'Publishers report: ';
  const brief=reviewedBrief(location,prefix+text,'Draft based on the linked publishers’ headlines and summaries. Check the full reports for event time, location and corrections.',sources,'unverified');
  return briefSchema.parse({...brief,origin:'ai'});
}
