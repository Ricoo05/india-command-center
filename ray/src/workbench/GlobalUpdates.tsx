import { useEffect, useState } from 'react';
import { ExternalLink, RefreshCw } from 'lucide-react';
import type { Location } from '../../shared/model';
import { matchesReportingTopic, publisherTimestampLabel, updateCategories, type SourceUpdate, type ExcludedEntries, type UpdatesFeed, type UpdateSourceStatus } from '../../shared/updates';
import { UpdateWatchControls, useUpdateWatches } from './UpdateWatches';
import { reviewedBrief, type Brief } from '../../shared/brief';
import type { AiStatus } from '../../shared/analyst';
import { sourceOrigin } from '../../shared/ruthless';
import { RuthlessExport } from './RuthlessExport';

export function useGlobalUpdates() {
  const [feed,setFeed]=useState<UpdatesFeed|null>(null);
  const [loading,setLoading]=useState(true);
  const [error,setError]=useState('');
  const [refresh,setRefresh]=useState(0);
  const watch=useUpdateWatches(feed);
  useEffect(()=>{
    const controller=new AbortController();
    async function load() {
      setLoading(true);
      try {
        const response=await fetch('/api/updates',{signal:AbortSignal.any([controller.signal,AbortSignal.timeout(20000)])});
        if(!response.ok)throw Error('Updates could not be reached');
        const next:UpdatesFeed=await response.json();
        if(!controller.signal.aborted){setFeed(next);setError('');}
      }catch{if(!controller.signal.aborted)setError('Publisher updates could not be refreshed.');}
      finally{if(!controller.signal.aborted)setLoading(false);}
    }
    void load();
    const timer=setInterval(()=>void load(),120000);
    return()=>{clearInterval(timer);controller.abort();};
  },[refresh]);
  return {feed,loading,error,unread:watch.unread,markRead:watch.markRead,watch,refresh:()=>setRefresh(old=>old+1)};
}

type Props={updates:ReturnType<typeof useGlobalUpdates>;location:Location;focusedReport?:SourceUpdate;onDraft:(brief:Brief)=>void};
const time=(value:string)=>new Date(value).toLocaleString('en-GB',{timeZone:'UTC',dateStyle:'medium',timeStyle:'short'})+' UTC';
const updateTime=(record:SourceUpdate)=>record.publisherDate?new Date(record.publisherDate+'T12:00:00Z').toLocaleDateString('en-GB',{timeZone:'UTC',dateStyle:'medium'})+' · date only':time(record.publishedAt);

const excludedLabels:Record<keyof ExcludedEntries,string>={outsideWindow:'older than 14 days',unreadable:'unreadable',notCovered:'outside coverage',duplicate:'duplicate',overLimit:'over the limit'};
function coverage(source:UpdateSourceStatus) {
  const parts=[source.count+' reports'];
  if(source.held)parts.push(source.held+' kept from earlier captures');
  for(const [key,label] of Object.entries(excludedLabels)){const count=source.excluded?.[key as keyof ExcludedEntries];if(count)parts.push(count+' '+label);}
  return parts.join(' · ');
}

export function GlobalUpdates({updates,location,focusedReport,onDraft}:Props) {
  const [category,setCategory]=useState('all');
  const [query,setQuery]=useState('');
  const [hours,setHours]=useState(focusedReport?336:72);
  const [publisher,setPublisher]=useState('all');
  const [sourceFocus,setSourceFocus]=useState('all');
  const [primaryOnly,setPrimaryOnly]=useState(false);
  const [selected,setSelected]=useState<SourceUpdate[]>(focusedReport?[focusedReport]:[]);
  const [focus,setFocus]=useState(focusedReport);
  const [claim,setClaim]=useState('');
  const [eventTime,setEventTime]=useState('');
  const [uncertainty,setUncertainty]=useState('');
  const [saving,setSaving]=useState(false);
  const [creating,setCreating]=useState(false);
  const [generating,setGenerating]=useState(false);
  const [ai,setAi]=useState<Pick<AiStatus,'enabled'|'keyConfigured'>|null>(null);
  const [savedReview,setSavedReview]=useState<{signature:string;draft:Brief}|null>(null);
  const [message,setMessage]=useState('');
  const [limit,setLimit]=useState(50);
  const feed=updates.feed;
  useEffect(()=>{
    const controller=new AbortController();
    void fetch('/api/ai/status',{signal:controller.signal}).then(async response=>{
      if(response.ok&&!controller.signal.aborted)setAi(await response.json());
    }).catch(()=>{});
    return()=>controller.abort();
  },[]);
  const term=query.trim().toLowerCase();
  const matches=(feed?.records??[]).filter(record=>Date.now()-Date.parse(record.publishedAt)<=hours*3600000&&
    (!primaryOnly||record.primary)&&(sourceFocus==='all'||sourceFocus==='india'&&['rbi','sebi'].includes(record.publisherId))&&
    (publisher==='all'||record.publisherId===publisher)&&
    (category==='conflict'||category==='unrest'||category==='terrorism'?matchesReportingTopic(record,category):category==='all'||record.category===category)&&
    (!term||(record.title+' '+record.summary+' '+record.publisher).toLowerCase().includes(term)));
  const focused=focus&&(feed?.records.find(item=>item.id===focus.id&&item.publishedAt>focus.publishedAt)??focus);
  const records=focused?[focused,...matches.filter(item=>item.id!==focused.id)]:matches;
  const origins=selected.map(sourceOrigin);
  const independent=new Set(origins.map(origin=>origin.group)).size;
  const unestablished=origins.filter(origin=>origin.basis==='Not established').length;
  const revisedSelection=selected.some(item=>feed?.records.some(current=>current.id===item.id&&current.publishedAt>item.publishedAt));
  const incidentTime=eventTime.trim();
  const signature=JSON.stringify([claim,incidentTime,uncertainty,selected.map(item=>[item.id,item.publishedAt,item.url])]);
  const draft=savedReview?.signature===signature?savedReview.draft:null;
  const aiSources=selected.length?selected:focused?[focused]:[];
  const aiAvailable=!!ai?.enabled&&!!ai.keyConfigured;
  async function saveReview() {
    setSaving(true);setMessage('');
    try {
      const response=await fetch('/api/investigations',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({
        title:claim.trim().slice(0,200),topic:'Global source review',
        notes:claim.trim()+(incidentTime?'\n\nIncident or update time: '+incidentTime:'')+'\n\nPublisher timestamps\n'+selected.map(record=>record.publisher+' · '+updateTime(record)+(record.publisherTimestamp?' · Feed stamp: '+record.publisherTimestamp:'')+' · Origin: '+sourceOrigin(record).basis+' · '+record.url).join('\n'),
        uncertainty:uncertainty.trim()+'\nThe map viewpoint is a research reference. Event location is unknown.'+(incidentTime?'':' Incident or update time is unknown.'),
        location,evidence:selected.map(record=>({title:record.title,url:record.url,
          observedAt:null,retrievedAt:record.retrievedAt??new Date().toISOString(),
          publisher:record.publisher,publisherTime:publisherTimestampLabel(record),
          verification:'reviewed',contradiction:false})),
      })});
      if(!response.ok)throw Error('Evidence review could not be saved.');
      setSavedReview({signature,draft:{...reviewedBrief(location,claim,uncertainty,selected),eventTime:incidentTime,id:crypto.randomUUID()}});
      setMessage('Saved to Investigations with the source links and review notes.');
    }catch(error){setMessage(error instanceof Error?error.message:'Save failed.');}
    finally{setSaving(false);}
  }
  async function createDraft(){
    if(!draft||revisedSelection)return;
    setCreating(true);setMessage('');
    try{
      const response=await fetch('/api/briefs',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(draft)});
      if(!response.ok)throw Error('The X draft could not be saved. Your evidence review is available in Investigations.');
      onDraft(await response.json());
    }catch(error){setMessage(error instanceof Error?error.message:'The X draft could not be saved.');}
    finally{setCreating(false);}
  }
  async function generateDraft(){
    if(!aiAvailable||!aiSources.length||aiSources.length>4||revisedSelection)return;
    setGenerating(true);setMessage('');
    try{
      const response=await fetch('/api/ai/publisher-draft',{
        method:'POST',headers:{'Content-Type':'application/json'},signal:AbortSignal.timeout(65000),
        body:JSON.stringify({location,sources:aiSources.map(({id,publishedAt})=>({id,publishedAt}))}),
      });
      const value=await response.json();
      if(!response.ok)throw Error(value.error||'AI draft could not be generated.');
      onDraft(value);
    }catch(error){setMessage(error instanceof Error?error.message:'AI draft could not be generated.');}
    finally{setGenerating(false);}
  }
  return <div className="updates-desk">
    <div className="updates-toolbar">
      <input aria-label="Search global updates" value={query} onChange={e=>{setQuery(e.target.value);setLimit(50);}} placeholder="Search a country, company or topic"/>
      <select aria-label="Global update category" value={category} onChange={e=>{setCategory(e.target.value);setLimit(50);}}>
        <option value="all">All topics</option>
        <option value="conflict">Conflict reports</option>
        <option value="unrest">Protests and unrest</option>
        <option value="terrorism">Insurgency and terrorism</option>
        {Object.entries(updateCategories).map(([key,label])=><option key={key} value={key}>{label}</option>)}
      </select>
      <select aria-label="Update time range" value={hours} onChange={e=>{setHours(Number(e.target.value));setLimit(50);}}>
        <option value={24}>Past 24 hours</option><option value={72}>Past 3 days</option><option value={336}>Past 14 days</option>
      </select>
      <select aria-label="Update publisher" value={publisher} onChange={e=>{setPublisher(e.target.value);setLimit(50);}}>
        <option value="all">All publishers</option>{feed?.sources.map(source=><option key={source.id} value={source.id}>{source.name}</option>)}
      </select>
      <button title="Refresh global updates" aria-label="Refresh global updates" disabled={updates.loading} onClick={updates.refresh}><RefreshCw size={16} className={updates.loading?'spin':''}/></button>
    </div>
    <div className="updates-focus" role="group" aria-label="Priority source focus">{[['all','India desk'],['india','India institutions']].map(([value,label])=><button key={value} aria-pressed={sourceFocus===value} onClick={()=>{setSourceFocus(value);setPublisher('all');setLimit(50);}}>{label}</button>)}<label><input type="checkbox" checked={primaryOnly} onChange={e=>setPrimaryOnly(e.target.checked)}/>Primary institutions only</label></div>
    <p className="updates-context">Checks run every two minutes while OMNIS is open. Publisher refresh intervals apply. Conflict and unrest filters match terms in publisher headlines and summaries. Coverage includes Indian institutional releases and national press feeds.</p>
    <UpdateWatchControls watch={updates.watch}/>
    {updates.error&&<p role="status" className="updates-context">{updates.error}</p>}
    <details className="updates-sources"><summary>{feed?`Publisher status · ${feed.sources.filter(source=>source.status==='OK').length} / ${feed.sources.length} responding`:'Checking publisher status'}</summary>
      <div className="updates-sources-grid">{feed?.sources.map(source=><div key={source.id} className={`updates-source-row ${source.status==='OK'?(source.retrievedAt?'is-ok':'is-stale'):'is-error'}`}><a href={source.url} target="_blank" rel="noreferrer">{source.name}</a><span className="updates-source-status">{source.status}{source.error?' · '+source.error:''}</span><small>{source.retrievedAt?'Retrieved '+time(source.retrievedAt)+' · '+coverage(source):'No successful retrieval'}</small></div>)}</div>
    </details>
    <div className="updates-columns">
      <div className="updates-list" aria-label="Publisher updates">
        {focus&&<div className="update-focus"><strong>Focused report</strong><button className="secondary-action" onClick={()=>setFocus(undefined)}>Clear focus</button></div>}
        {updates.loading&&!feed?<p className="updates-context">Reading publishers…</p>:!records.length?<p className="updates-context">No updates match these filters.</p>:records.slice(0,limit).map(record=><article key={record.id} className={selected.some(item=>item.id===record.id)?'is-selected':undefined}>
          <div className="update-meta"><span>{record.publisher}</span><time className="updates-timestamp" dateTime={record.publisherDate??record.publishedAt}>{record.timeKind==='updated'?'Updated · ':''}{updateTime(record)}</time></div>
          {record.timestampNote&&<small className="update-type updates-meta-note">{record.timestampNote} {record.publisherTimestamp?'Feed stamp: '+record.publisherTimestamp:''}</small>}
          <h3>{record.title}</h3>
          {!!record.summary&&<p>{record.summary}</p>}
          <div className="update-actions"><a href={record.url} target="_blank" rel="noreferrer">Read original <ExternalLink size={12}/></a>
            <label><input type="checkbox" checked={selected.some(item=>item.id===record.id)} disabled={selected.length>=6&&!selected.some(item=>item.id===record.id)}
              onChange={e=>setSelected(old=>e.target.checked?[...old,{...record,retrievedAt:record.retrievedAt??feed?.sources.find(source=>source.id===record.publisherId)?.retrievedAt??feed?.retrievedAt}]:old.filter(item=>item.id!==record.id))}/>Compare evidence</label>
          </div>
          <small className={`update-type${record.primary?' updates-badge-primary':''}`}>{record.primary?'Primary institution announcement':'Publisher report'} · Independent review pending</small>
        </article>)}
        {records.length>limit&&<button className="secondary-action" onClick={()=>setLimit(old=>old+50)}>Show more updates</button>}
      </div>
      <section className="updates-review" aria-label="Compare source evidence">
        <h3>Evidence review</h3>
        {!!selected.length && <RuthlessExport records={selected} revised={revisedSelection}
          key={JSON.stringify(selected.map(item=>[item.id,item.publishedAt]))}/>}
        <p>Read the original reports and check that they support the same claim. Select at least two independent publishers to save a comparison.</p>
        <label>Claim supported by the sources<textarea aria-label="Claim supported by the sources" value={claim} onChange={e=>setClaim(e.target.value)} rows={3} maxLength={4000}/></label>
        <label>Incident or update time<input value={eventTime} onChange={e=>setEventTime(e.target.value)} maxLength={100} aria-describedby="incident-time-help" placeholder="2026-11-11 17:00 UTC"/></label>
        <p id="incident-time-help">Enter the time the sources give for the incident or a new development. Include the time zone when known. Leave blank if unknown.</p>
        <label>Uncertainty or conflicting details<textarea aria-label="Source review uncertainty" value={uncertainty} onChange={e=>setUncertainty(e.target.value)} rows={3} maxLength={3500}/></label>
        <div className="compared-sources">{selected.map(record=><article key={record.id}><strong>{record.publisher}</strong><a href={record.url} target="_blank" rel="noreferrer">{record.title} <ExternalLink size={11}/></a><small>{updateTime(record)} · Origin: {sourceOrigin(record).note}</small></article>)}</div>
        <p className="updates-count-line">{independent} publisher {independent===1?'group':'groups'} selected. {unestablished?`The origin of ${unestablished} ${unestablished===1?'report':'reports'} is not established. Open the originals and check for agency credits.`:'Reports that credit the same agency count once.'}</p>
        {revisedSelection&&<p className="updates-revised-warning" role="status">A selected report has a newer timestamp. Read the latest version, then remove and reselect it.</p>}
        <div className="update-review-actions">
          <button className="primary-action" onClick={()=>void saveReview()} disabled={saving||creating||generating||!!draft||revisedSelection||independent<2||claim.trim().length<20||!uncertainty.trim()}>{saving?'Saving…':'Save evidence review'}</button>
          {draft&&<button className="secondary-action" disabled={saving||creating||generating||revisedSelection} onClick={()=>void createDraft()}>{creating?'Creating draft…':'Create X draft'}</button>}
          <button className="secondary-action" disabled={!aiAvailable||saving||creating||generating||revisedSelection||!aiSources.length||aiSources.length>4} onClick={()=>void generateDraft()}>{generating?'Drafting from sources…':'Draft with AI'}</button>
        </div>
        <p>{!aiAvailable?'AI drafts require an OpenAI key and enabled AI settings.':'AI uses the focused report or up to four selected reports. Review the original sources before publishing.'}</p>
        {message&&<p role="status">{message}</p>}
      </section>
    </div>
  </div>;
}
