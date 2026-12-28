import { useCallback, useEffect, useState } from 'react';
import { ExternalLink, TrendingUp } from 'lucide-react';
import { warningTopics, type EarlyWarningFeed } from '../../shared/early-warning';

const dayLabel=(day:string)=>new Date(day+'T00:00:00Z').toLocaleDateString('en-IN',{timeZone:'UTC',day:'numeric',month:'short'});

// States where unverified protest or violence links are above their usual level.
export function RisingReports() {
  const [feed,setFeed]=useState<EarlyWarningFeed>();
  const [failed,setFailed]=useState(false);
  const read=useCallback(async(path:string,method='GET')=>{
    try {
      const response=await fetch(path,{method,signal:AbortSignal.timeout(10000)});
      if (!response.ok) throw Error();
      setFeed(await response.json());
      setFailed(false);
    } catch { setFailed(true); }
  },[]);
  useEffect(()=>{
    void read('/api/early-warning');
    const timer=setInterval(()=>{if (!document.hidden) void read('/api/early-warning');},feed?.status==='LOADING'?4000:300_000);
    return()=>clearInterval(timer);
  },[read,feed?.status]);
  if (failed&&!feed) return <p className="incident-note" role="status">Rising reports are unavailable.</p>;
  if (!feed) return null;
  const count=feed.warnings.length;
  return <details className="rising-reports" open>
    <summary><TrendingUp size={14}/> Rising reports{feed.status==='READY'&&feed.day?` · ${count} on ${dayLabel(feed.day)}`:''}</summary>
    {feed.status==='EMPTY'&&<>
      <p className="incident-note">Compare each state with its usual level of protest and violence reports. This needs the past month of the public GDELT index, a download of about 170 MB. Later days add about 6 MB each.</p>
      <button className="incident-more" onClick={()=>void read('/api/early-warning/load','POST')}>Load past month</button>
    </>}
    {feed.status==='LOADING'&&<p className="incident-note" role="status">Loading GDELT history: {feed.daysHeld} of {feed.daysNeeded} days ready.</p>}
    {feed.status==='STALE'&&<p className="incident-note" role="status">The newest complete day is {feed.day&&dayLabel(feed.day)}, which is too old for a warning.</p>}
    {feed.status==='READY'&&!count&&<p className="incident-note">No state was above its usual level on this day.</p>}
    {feed.error&&<p className="incident-note incident-source-error" role="status">{feed.error}</p>}
    <ul>{feed.warnings.slice(0,8).map(warning=><li key={warning.state+warning.topic}>
      <strong>{warning.state} · {warningTopics[warning.topic].label}</strong>
      <span>{warning.count} links, usually {Math.round(warning.usual)}</span>
      {warning.links.slice(0,3).map((link,i)=><a key={link} href={link} target="_blank" rel="noreferrer" aria-label={`Source ${i+1} for ${warning.state} ${warningTopics[warning.topic].label.toLowerCase()}`}>Source {i+1} <ExternalLink size={12}/></a>)}
    </li>)}</ul>
    {feed.status==='READY'&&<p className="incident-note">A warning means more unverified links than usual, not a confirmed event or a predicted attack. {feed.evaluation}</p>}
  </details>;
}
