import { useEffect, useRef, useState } from 'react';
import { Bell, X } from 'lucide-react';
import { matchesWatch, watchTerms } from '../../shared/update-watches';
import { matchesReportingTopic, type SourceUpdate, type UpdatesFeed } from '../../shared/updates';
function savedIds():string[]|null{try{const value=JSON.parse(localStorage.getItem('omnis.updates.readIds')||'null');return Array.isArray(value)?value.filter(item=>typeof item==='string').slice(-5000):null;}catch{return null;}}
export function useUpdateWatches(feed:UpdatesFeed|null){
  const [topics,setTopics]=useState(()=>localStorage.getItem('omnis.updates.topics')??'sanctions, oil, outbreak, earthquake, India');
  const [enabled,setEnabled]=useState(()=>localStorage.getItem('omnis.updates.watchEnabled')!=='false');
  const [watchConflict,setWatchConflict]=useState(()=>localStorage.getItem('omnis.updates.watchConflict')!=='false');
  const [readIds,setReadIds]=useState<string[]|null>(savedIds);
  const [alerts,setAlerts]=useState<SourceUpdate[]>([]);
  const previous=useRef<Map<string,string>|null>(null);
  const preferences=useRef({topics,enabled,watchConflict,readIds});preferences.current={topics,enabled,watchConflict,readIds};
  useEffect(()=>{localStorage.setItem('omnis.updates.topics',topics);localStorage.setItem('omnis.updates.watchEnabled',String(enabled));localStorage.setItem('omnis.updates.watchConflict',String(watchConflict));},[topics,enabled,watchConflict]);
  useEffect(()=>{if(readIds)localStorage.setItem('omnis.updates.readIds',JSON.stringify(readIds));},[readIds]);
  useEffect(()=>{
    if(!feed)return;
    const current=new Map(feed.records.map(record=>[record.id,record.publishedAt])),prefs=preferences.current;
    if(!previous.current){
      if(prefs.readIds===null){
        const legacy=localStorage.getItem('omnis.updates.seen'),cutoff=legacy&&Number.isFinite(Date.parse(legacy))?legacy:'9999';
        setReadIds(feed.records.filter(record=>record.publishedAt<=cutoff).map(record=>record.id));
      }
      previous.current=current;return;
    }
    const terms=watchTerms(prefs.topics);
    const seen=previous.current;
    const incoming=feed.records.filter(record=>{
      const prior=seen.get(record.id);
      const newReport=prior?record.timeKind==='updated'&&record.publishedAt>prior:!prefs.readIds?.includes(record.id);
      return newReport&&Date.now()-Date.parse(record.publishedAt)<86400000&&
        (matchesWatch(record,terms)||prefs.watchConflict&&(matchesReportingTopic(record,'conflict')||matchesReportingTopic(record,'unrest')||matchesReportingTopic(record,'terrorism')));
    });
    for(const [id,time] of current){
      if(time>(seen.get(id)??'')){seen.delete(id);seen.set(id,time);}
    }
    while(seen.size>5000)seen.delete(seen.keys().next().value!);
    if(prefs.enabled&&incoming.length)setAlerts(old=>[...new Map([...incoming,...old].map(record=>[record.id,record])).values()].slice(0,5));
  },[feed]);
  function markRead(){setReadIds(old=>[...new Set([...(old??[]),...(feed?.records??[]).map(record=>record.id)])].slice(-5000));setAlerts([]);localStorage.setItem('omnis.updates.seen',new Date().toISOString());}
  const known=new Set(readIds??[]);
  const unread=readIds===null?0:new Set([...(feed?.records.filter(record=>!known.has(record.id)).map(record=>record.id)??[]),...alerts.map(record=>record.id)]).size;
  return {topics,setTopics,enabled,setEnabled,watchConflict,setWatchConflict,alerts,dismiss:()=>setAlerts([]),markRead,unread};
}
export function UpdateWatchControls({watch}:{watch:ReturnType<typeof useUpdateWatches>}){
  return <section className="update-watch-controls" aria-label="Source update alerts"><label>Watch topics<input aria-label="Watch topics" value={watch.topics} maxLength={700} onChange={e=>watch.setTopics(e.target.value)} placeholder="oil, sanctions, earthquake"/></label><label><input type="checkbox" checked={watch.enabled} onChange={e=>watch.setEnabled(e.target.checked)}/>Show new matching reports while OMNIS is open</label><label><input type="checkbox" disabled={!watch.enabled} checked={watch.watchConflict} onChange={e=>watch.setWatchConflict(e.target.checked)}/>Include conflict, unrest, insurgency and terrorism</label><p>Separate whole words or phrases with commas. Alerts use publisher titles and summaries and remain pending review.</p></section>;
}
export function UpdateAlertToast({watch,onReview}:{watch:ReturnType<typeof useUpdateWatches>;onReview:(report:SourceUpdate)=>void}){
  if(!watch.alerts.length)return null;
  return <aside className="update-alert-toast" aria-label="New matching source reports" aria-live="polite"><header><Bell size={15}/><strong>New matching source reports</strong><button aria-label="Dismiss source alerts" onClick={watch.dismiss}><X size={15}/></button></header>{watch.alerts.slice(0,3).map(record=><a key={record.id} href={record.url} target="_blank" rel="noreferrer"><small>{record.publisher}{record.timeKind==='updated'?' · Updated':''} · Review pending</small>{record.title}</a>)}<button className="secondary-action" onClick={()=>onReview(watch.alerts[0])}>Review source evidence</button></aside>;
}
