import { useCallback, useEffect, useRef, useState } from 'react';
import { ExternalLink, Radio, RefreshCw } from 'lucide-react';
import { incidentCategories, incidentTitle, type IncidentCategory, type IncidentFeed, type IncidentReport } from '../../shared/incidents';
import { RisingReports } from './RisingReports';

type Region = 'india';
export type IncidentFilters = {category:IncidentCategory|'all';region:Region};
export const initialIncidentFilters:IncidentFilters={category:'all',region:'india'};
const emptyFeed:IncidentFeed={status:'OFFLINE',latestBatch:null,retrievedAt:null,reports:[]};

export function useIncidents() {
  const [feed,setFeed]=useState(emptyFeed);
  const [loading,setLoading]=useState(true);
  const active=useRef<AbortController|null>(null);
  const refresh=useCallback(async()=>{
    if (active.current) return;
    const controller=new AbortController();
    active.current=controller;
    setLoading(true);
    try {
      const response=await fetch('/api/incidents',{signal:AbortSignal.any([controller.signal,AbortSignal.timeout(22000)])});
      if (!response.ok) throw Error('Report feed unavailable');
      const result:IncidentFeed=await response.json();
      if (!controller.signal.aborted) setFeed(result);
    } catch {
      if (!controller.signal.aborted) setFeed({...emptyFeed,error:'The report feed could not be reached.'});
    } finally {
      if (active.current===controller) active.current=null;
      if (!controller.signal.aborted) setLoading(false);
    }
  },[]);
  useEffect(()=>{
    void refresh();
    const timer=setInterval(()=>{if (!document.hidden) void refresh();},120_000);
    return()=>{clearInterval(timer);active.current?.abort();active.current=null;};
  },[refresh]);
  return {feed,loading,refresh};
}

export function matchesIncident(report:IncidentReport, filters:IncidentFilters) {
  if (filters.category!=='all'&&report.category!==filters.category) return false;
  return report.countryCode==='IN';
}

const utc=(value:string)=>value.replace('T',' ').slice(0,16)+' UTC';

export function IncidentDesk({reports,feed,loading,filters,onFilter,onSelect,onRefresh,selectedId}:{
  reports:IncidentReport[];feed:IncidentFeed;loading:boolean;filters:IncidentFilters;
  onFilter:(filters:IncidentFilters)=>void;onSelect:(report:IncidentReport)=>void;onRefresh:()=>void;selectedId?:string;
}) {
  const [limit,setLimit]=useState(40);
  const [view,setView]=useState<'published'|'review'>('review');
  const visible=reports.filter(report=>(report.category==='maritime')===(view==='published'));
  const list=useRef<HTMLDivElement>(null);
  function filter(value:IncidentFilters) {
    setLimit(40);
    if (list.current) list.current.scrollTop=0;
    onFilter(value);
  }
  return <div className="incident-desk">
    <div className="incident-views" role="group" aria-label="Report list">
      <button aria-pressed={view==='published'} onClick={()=>{setView('published');setLimit(40);}}>Published reports</button>
      <button aria-pressed={view==='review'} onClick={()=>{setView('review');setLimit(40);}}>News review</button>
    </div>
    <div className="incident-controls">
      <span>India</span>
      <label>Category<select aria-label="Incident category" value={filters.category} onChange={e=>filter({...filters,category:e.target.value as IncidentFilters['category']})}>
        <option value="all">All categories</option>
        {Object.entries(incidentCategories).map(([id,value])=><option key={id} value={id}>{value.label}</option>)}
      </select></label>
    </div>
    <div className="incident-status">
      <div><strong>{visible.length} {view==='published'?'published reports':'unverified links'}</strong>
        <small>{view==='published'?(feed.maritime?.retrievedAt?'ReCAAP relay · '+utc(feed.maritime.retrievedAt):'No relay timestamp'):feed.latestBatch?'Latest index · '+utc(feed.latestBatch):loading?'Checking GDELT…':'No recent index available'}</small></div>
      <button aria-label="Check incident feed" title="Check incident feed" disabled={loading} onClick={onRefresh}><RefreshCw size={16}/></button>
    </div>
    <p className="incident-note">{view==='published'?'ReCAAP maritime reports. Open the original source to check the details.':'GDELT found these links automatically. Region and category filters use rough guesses. Read the article and check the location, time and facts before citing it.'}</p>
    {view==='review'&&feed.error&&<p className="incident-note incident-source-error" role="status">{feed.error}</p>}
    {feed.maritime?.status==='OFFLINE'&&<p className="incident-note incident-source-error" role="status">ReCAAP relay unavailable.</p>}
    <div className="incident-list" ref={list}>
      {view==='review'&&<RisingReports/>}
      {visible.slice(0,limit).map(report=>{
        const category=incidentCategories[report.category];
        const published=report.category==='maritime';
        return <article key={report.id} className={selectedId===report.id?'is-selected':undefined}>
          <button onClick={()=>onSelect(report)} aria-pressed={selectedId===report.id} aria-label={'Inspect '+(published?incidentTitle(report):'news link from '+report.publisher)}>
            <span className="incident-type" style={{color:published?category.color:undefined}}><Radio size={13}/>{published?category.label:'Needs review'}</span>
            <strong>{published?report.code:report.publisher}</strong>
            <small>{published?report.eventDay+' · '+report.place:utc(report.indexedAt)+' · indexed'}</small>
          </button>
          <a href={report.sourceUrl} target="_blank" rel="noreferrer" aria-label={'Original report from '+report.publisher}><ExternalLink size={15}/></a>
        </article>;
      })}
      {!visible.length&&!loading&&<p className="incident-note">No matches in this view. Try another category.</p>}
      {visible.length>limit&&<button className="incident-more" onClick={()=>setLimit(old=>old+40)}>Show more reports</button>}
    </div>
    <details className="incident-sources"><summary>Original maritime sources</summary>
      <a href="https://www.ukmto.org/recent-incidents" target="_blank" rel="noreferrer">UKMTO recent ship incidents ↗</a>
      <a href="https://www.maritime.dot.gov/msci-advisories" target="_blank" rel="noreferrer">U.S. Maritime advisories ↗</a>
      <a href="https://portal.recaap.org/OpenMap" target="_blank" rel="noreferrer">ReCAAP incident map ↗</a>
    </details>
  </div>;
}

export function IncidentDetails({report,onBrief}:{report:IncidentReport;onBrief:()=>void}) {
  const maritime=report.category==='maritime';
  if(!maritime)return <div className="incident-detail">
    <span className="freshness-tag">NEWS LINK NEEDS REVIEW</span>
    <dl className="detail-list">
      <div><dt>Publisher</dt><dd>{report.publisher}</dd></div>
      <div><dt>Indexed by GDELT</dt><dd>{utc(report.indexedAt)}</dd></div>
    </dl>
    <p className="context-caveat">Read the original article to check what happened and where. Only published maritime reports from this desk appear on the globe.</p>
    <a className="text-action" href={report.sourceUrl} target="_blank" rel="noreferrer">Open original article <ExternalLink size={14}/></a>
  </div>;
  return <div className="incident-detail">
    <span className="freshness-tag">PUBLISHED MARITIME REPORT</span>
    <dl className="detail-list">
      <div><dt>Topic</dt><dd>{report.code}</dd></div>
      <div><dt>Publisher</dt><dd>{report.publisher}</dd></div>
      <div><dt>Reported time</dt><dd>{report.occurredAt?utc(report.occurredAt):report.eventDay+' · time unknown'}</dd></div>
      <div><dt>Relay snapshot</dt><dd>{utc(report.indexedAt)}</dd></div>
      <div><dt>Location</dt><dd>{report.precision==='reported'?'Source position':report.precision==='area'?'Regional center':'Approximate place'}</dd></div>
    </dl>
    <p className="context-caveat">ReCAAP ISC data via IntelMap. Check the reference on the official incident map.</p>
    <a className="text-action" href={report.sourceUrl} target="_blank" rel="noreferrer">Open ReCAAP incident map <ExternalLink size={14}/></a>
    <button className="secondary-action" onClick={onBrief}>Use source in research brief</button>
  </div>;
}
