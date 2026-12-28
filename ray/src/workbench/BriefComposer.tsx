import { useEffect, useState } from 'react';
import { Plus, Copy, Download, ExternalLink, FilePenLine, Save, X, ArrowUp, ArrowDown } from 'lucide-react';
import { blankBrief, briefReport, briefSchema, draftSchema, postLength, verificationStates, type Brief } from '../../shared/brief';
import type { Location } from '../../shared/model';
import type { Investigation } from '../../shared/investigation';
import { incidentTitle, type IncidentReport } from '../../shared/incidents';
import { downloadReport } from './report';

const workingDraftKey='omnis.brief.working';
const savedDraftKey=(id:string)=>workingDraftKey+'.'+id;
function recoverDraft(key:string,fallback:Brief){
 try{
  const value=JSON.parse(localStorage.getItem(key)||'null');
  const parsed=draftSchema.safeParse(value);
  if(!parsed.success||fallback.id&&value.id!==fallback.id)return fallback;
  return {...parsed.data,id:typeof value.id==='string'?value.id:undefined};
 }catch{return fallback;}
}
export function BriefComposer({location,incident,startingDraft}:{location:Location;incident?:IncidentReport;startingDraft?:Brief}){
 const [recoveryKey,setRecoveryKey]=useState(()=>startingDraft?.id?savedDraftKey(startingDraft.id):workingDraftKey);
 const [record,setRecord]=useState<Brief>(()=>recoverDraft(recoveryKey,startingDraft??blankBrief(location)));
 const [records,setRecords]=useState<Brief[]>([]),[investigations,setInvestigations]=useState<Investigation[]>([]),[message,setMessage]=useState(''),[busy,setBusy]=useState(false),[dirty,setDirty]=useState(false);
 useEffect(()=>{const controller=new AbortController();void Promise.all(['/api/briefs','/api/investigations'].map(async url=>{const response=await fetch(url,{signal:controller.signal});if(!response.ok)throw Error('Saved research could not be loaded.');return response.json();})).then(([briefs,research])=>{setRecords(briefs);setInvestigations(research);}).catch(error=>{if(!controller.signal.aborted)setMessage(errorText(error));});return()=>controller.abort();},[]);
 useEffect(()=>{try{localStorage.setItem(recoveryKey,JSON.stringify(record));}catch{setMessage('Browser recovery storage is full. Use Save draft to retain this brief in the local database.');}},[record,recoveryKey]);
 function openSaved(found:Brief){
  if(!found.id)return;
  const key=savedDraftKey(found.id);
  setRecoveryKey(key);
  setRecord(recoverDraft(key,found));
  setDirty(false);
 }
 function change(patch:Partial<Brief>){setRecord(old=>({...old,...patch}));setDirty(true);}
 function post(index:number,patch:Partial<Brief['posts'][number]>){change({posts:record.posts.map((item,i)=>i===index?{...item,...patch}:item)});}
 async function save(){setBusy(true);setMessage('');try{const response=await fetch('/api/briefs',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(record)});const value=await response.json();if(!response.ok)throw Error(value.error||'Draft could not be saved.');setRecord(value);setRecords(old=>[value,...old.filter(item=>item.id!==value.id)]);setDirty(false);setMessage('Draft saved locally and included in research backups.');}catch(error){setMessage(errorText(error));}finally{setBusy(false);}}
 async function copy(text:string){try{await navigator.clipboard.writeText(text);setMessage('Copied. Review the sources and uncertainty before publishing manually.');}catch{setMessage('Clipboard permission was unavailable. Select the preview text or export the brief.');}}
 function reorder(index:number,direction:number){const posts=[...record.posts];[posts[index],posts[index+direction]]=[posts[index+direction],posts[index]];change({posts});}
 const alreadyAttached=!!incident&&record.posts[0].sources.some(source=>source.url===incident.sourceUrl);
 function attachIncident(){
  if (!incident||alreadyAttached||record.posts[0].sources.length>=20) return;
  post(0,{sources:[...record.posts[0].sources,{
   title:incidentTitle(incident),url:incident.sourceUrl,observedAt:incident.occurredAt??'',verification:'unverified',
  }]});
  setMessage('Report link added to post 1. Check the original source before writing a claim.');
 }
 const checked=Object.values(record.checklist).filter(Boolean).length;
 const aiReviewPending=record.origin==='ai'&&!(record.checklist.originalSources&&record.checklist.timeAndPlace&&record.checklist.uncertainty);
 return <div className="brief-composer"><div className="brief-toolbar"><FilePenLine size={22}/><div><strong>Research brief</strong><small>{record.origin==='ai'?'AI-assisted draft · review before publishing':'Write, verify, then publish manually'}</small></div><span>{dirty?'Unsaved changes':'Local draft'}</span><button onClick={()=>{setRecoveryKey(workingDraftKey);setRecord(blankBrief(location));setDirty(true);setMessage('New draft. Previously saved drafts remain available.');}}><Plus size={15}/>New</button></div>{incident&&<div className="brief-report-source">
  <a href={incident.sourceUrl} target="_blank" rel="noreferrer">{incidentTitle(incident)} ↗</a>
  <button disabled={alreadyAttached||record.posts[0].sources.length>=20} onClick={attachIncident}>{alreadyAttached?'Attached to post 1':'Attach unverified source to post 1'}</button>
 </div>}
 <div className="brief-columns"><section className="brief-editor" aria-label="Research brief editor"><label>Saved drafts<select value={record.id||''} onChange={e=>{const found=records.find(item=>item.id===e.target.value);if(found)openSaved(found);}}><option value="">Working draft</option>{records.map(item=><option key={item.id} value={item.id}>{item.title}</option>)}</select></label><label>Brief title<input value={record.title} maxLength={200} onChange={e=>change({title:e.target.value})}/></label><div className="brief-meta"><label>Event date and time (include time zone)<input placeholder="2026-11-06 14:00 UTC" value={record.eventTime} onChange={e=>change({eventTime:e.target.value})}/></label><label>Post character limit<input type="number" min={1} max={25000} value={record.limit} onChange={e=>{const value=Number(e.target.value);if(Number.isInteger(value)&&value>=1&&value<=25000)change({limit:value});}}/></label></div><p className="brief-location">{record.contextOnly?'Research viewpoint · ':''}{record.location.name} · {record.location.lat.toFixed(4)}°, {record.location.lon.toFixed(4)}° <button onClick={()=>change({location,contextOnly:false})}>{record.contextOnly?'Use selected place as event location':'Use selected place'}</button></p><label>What is uncertain?<textarea rows={2} value={record.uncertainty} maxLength={4000} onChange={e=>change({uncertainty:e.target.value})} placeholder="Record gaps, conflicting sources and geographic uncertainty."/></label>
 {record.posts.map((item,index)=><article className="brief-post-editor" key={index}><header><strong>Post {index+1}</strong><span className={postLength(item.text)>record.limit?'over-limit':''}>{postLength(item.text)} / {record.limit}</span><button aria-label={`Move post ${index+1} up`} disabled={index===0} onClick={()=>reorder(index,-1)}><ArrowUp size={14}/></button><button aria-label={`Move post ${index+1} down`} disabled={index===record.posts.length-1} onClick={()=>reorder(index,1)}><ArrowDown size={14}/></button><button aria-label={`Remove post ${index+1}`} disabled={record.posts.length===1} onClick={()=>change({posts:record.posts.filter((_,i)=>i!==index)})}><X size={14}/></button></header><label className="sr-only" htmlFor={`post-${index}`}>Post {index+1} text</label><textarea id={`post-${index}`} rows={5} maxLength={5000} value={item.text} onChange={e=>post(index,{text:e.target.value})} placeholder="Write a clear, sourced observation. Separate what the source reports from your interpretation."/><label>Claim type<select value={item.classification} onChange={e=>post(index,{classification:e.target.value as typeof item.classification})}><option>Reported observation</option><option>Analysis</option><option>Hypothesis</option></select></label><details><summary>Sources for this post ({item.sources.length})</summary><label>Import investigation references<select defaultValue="" onChange={e=>{const investigation=investigations.find(inv=>inv.id===e.target.value);if(investigation)post(index,{sources:[...item.sources,...investigation.evidence.filter(ref=>!item.sources.some(s=>s.url===ref.url)).map(ref=>({title:ref.title,url:ref.url,observedAt:ref.observedAt||'',publisher:ref.publisher,publisherTime:ref.publisherTime,retrievedAt:ref.retrievedAt,verification:verificationStates.includes(ref.verification as typeof verificationStates[number])?ref.verification as typeof verificationStates[number]:'unverified' as const}))].slice(0,20)});e.target.value='';}}><option value="">Choose an investigation</option>{investigations.map(inv=><option key={inv.id} value={inv.id}>{inv.title}</option>)}</select></label>{item.sources.map((source,j)=><div className="brief-source" key={j}>{source.publisherTime&&<p className="brief-source-time">{source.publisher} · {source.publisherTime}</p>}<label>Source title<input value={source.title} onChange={e=>post(index,{sources:item.sources.map((s,k)=>k===j?{...s,title:e.target.value}:s)})}/></label><label>Original HTTPS URL<input type="url" value={source.url} onChange={e=>post(index,{sources:item.sources.map((s,k)=>k===j?{...s,url:e.target.value}:s)})}/></label><label>Source observation time<input value={source.observedAt} onChange={e=>post(index,{sources:item.sources.map((s,k)=>k===j?{...s,observedAt:e.target.value}:s)})}/></label><label>Analyst verification<select value={source.verification} onChange={e=>post(index,{sources:item.sources.map((s,k)=>k===j?{...s,verification:e.target.value as typeof s.verification}:s)})}>{verificationStates.map(state=><option key={state} value={state}>{state.toUpperCase()}</option>)}</select></label><button onClick={()=>post(index,{sources:item.sources.filter((_,k)=>k!==j)})}>Remove source</button></div>)}<button disabled={item.sources.length>=20} onClick={()=>post(index,{sources:[...item.sources,{title:'',url:'',observedAt:'',verification:'unverified'}]})}><Plus size={14}/>Add source</button></details></article>)}<button className="secondary-action" disabled={record.posts.length>=20} onClick={()=>change({posts:[...record.posts,{text:'',classification:'Reported observation',sources:[]}]})}><Plus size={15}/>Add post to thread</button></section>
 <aside className="brief-review" aria-label="Post preview and review"><h3>Publication preview</h3>{aiReviewPending&&<p>Review the original sources, event time and place, and uncertainty to enable copying or opening the draft in X.</p>}<p>Copy or open the preview text in X. Add source links to the post text to include them.</p>{record.posts.map((item, i) => {
  const length = postLength(item.text);
  const canCopy = !aiReviewPending && !!item.text.trim() && length <= record.limit;
  const canOpenInX = canCopy && length <= 280;
  return <article className="brief-preview" key={i}>
    <header><span>OMNIS RESEARCH</span><small>{i + 1} / {record.posts.length}</small></header>
    <p>{item.text || 'Your post will appear here.'}</p>
    <footer>
      <span>{item.classification} · {item.sources.length} sources</span>
      <div className="brief-preview-actions">
        <button disabled={!canCopy} onClick={() => void copy(item.text)} aria-label={`Copy post ${i + 1}`}><Copy size={14}/>Copy</button>
        {canOpenInX && <a
          href={`https://x.com/intent/tweet?${new URLSearchParams({ text: item.text })}`}
          target="_blank" rel="noopener noreferrer" aria-label={`Open post ${i + 1} in X`}
        ><ExternalLink size={14}/>Open in X</a>}
      </div>
    </footer>
    {!item.sources.length && <small className="brief-warning">No source attached to this post.</small>}
  </article>;
})}<div className="brief-checklist"><h3>Before publishing <span>{checked}/4</span></h3>{([['originalSources','I checked the original sources'],['timeAndPlace','I checked the event time and location'],['uncertainty','I stated uncertainty and separated inference'],['mediaRights','I checked rights for any attached media']] as const).map(([key,label])=><label key={key}><input type="checkbox" checked={record.checklist[key]} onChange={e=>change({checklist:{...record.checklist,[key]:e.target.checked}})}/>{label}</label>)}<p>These are your review notes. OMNIS does not independently verify a claim because a box is checked.</p></div><a href="https://x.com/compose/post" target="_blank" rel="noreferrer" className="secondary-action"><ExternalLink size={15}/>Open X manually</a><p className="brief-count-note">Default: 280 weighted characters. URLs count as 23; Unicode follows twitter-text. <a href="https://docs.x.com/fundamentals/counting-characters" target="_blank" rel="noreferrer">Counting rules</a></p></aside></div><footer className="brief-footer"><button className="primary-action" disabled={busy||!briefSchema.safeParse(record).success} onClick={()=>void save()}><Save size={15}/>{busy?'Saving…':'Save draft'}</button><button className="secondary-action" onClick={()=>downloadReport('omnis-research-brief.md',briefReport(record))}><Download size={15}/>Export research brief</button><span role="status">{message}</span></footer></div>;
}

import { errorText } from '../error-text';
