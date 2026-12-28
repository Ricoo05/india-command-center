import {originEstablished,originKey} from './origin.mjs';

// What the recorded sources show about a report. No status says a claim is true.
export const VERIFICATION={
  conflict:{label:'Accounts conflict',tone:'bad',meaning:'An analyst recorded contradictory accounts of this event. Resolve them before relying on either.'},
  official:{label:'Official release',tone:'ok',meaning:'The issuing authority published this. It confirms what the authority announced, not every claim inside it.'},
  confirmed:{label:'Matches an official release',tone:'ok',meaning:'An analyst matched this report to a release from the issuing authority by place and time.'},
  separate:{label:'Separate origins agree',tone:'ok',meaning:'An analyst matched this report to others with different stated origins. Those origins can still share one source.'},
  repeated:{label:'Repeated, not corroborated',tone:'wait',meaning:'Matched reports trace to one stated origin, or their origins are not established. Repetition is not confirmation.'},
  single:{label:'One source only',tone:'wait',meaning:'No second report of this event is matched yet.'},
};
export const recordKeyOf=evidence=>evidence.sourceDocumentId?`source_excerpt:${evidence.sourceDocumentId}`:`analyst_statement:${evidence.id}`;

function currentRecords(workspace){
  const replaced=new Set(workspace.documents.map(d=>d.supersedesDocumentId).filter(Boolean));
  return new Map([
    ...workspace.documents.filter(d=>!replaced.has(d.id)).map(d=>[`source_excerpt:${d.id}`,{...d,text:d.excerpt}]),
    ...workspace.evidence.filter(e=>!e.sourceDocumentId).map(e=>[`analyst_statement:${e.id}`,{...e,text:e.statement}]),
  ]);
}
// A review counts only while both sources still say what the analyst read.
const unchanged=(snapshot,row)=>!!row&&['title','publisher','originGroup','url','reportedAt','recordedAt','text'].every(key=>snapshot[key]===row[key]);

export function verificationIndex(workspace){
  const rows=currentRecords(workspace),same=new Map([...rows.keys()].map(key=>[key,new Set()])),reposts=[],conflicts=new Set();
  for(const review of workspace.linkReviews){
    const left=review.snapshot.left,right=review.snapshot.right;
    if(review.conclusion!=='Same event proposed'||!unchanged(left,rows.get(left.recordKey))||!unchanged(right,rows.get(right.recordKey)))continue;
    same.get(left.recordKey).add(right.recordKey);same.get(right.recordKey).add(left.recordKey);
    if(review.reportRelationship==='Repost')reposts.push([left.recordKey,right.recordKey]);
    if(review.reportRelationship==='Contradictory account'){conflicts.add(left.recordKey);conflicts.add(right.recordKey);}
  }
  const index=new Map();
  for(const start of rows.keys()){
    if(index.has(start))continue;
    const group=[start],seen=new Set(group);
    for(const key of group)for(const next of same.get(key))if(!seen.has(next)){seen.add(next);group.push(next);}
    // Reposts and equal origin labels are one source.
    const parent=new Map(group.map(key=>[key,key])),find=key=>parent.get(key)===key?key:find(parent.get(key)),join=(a,b)=>parent.set(find(a),find(b)),byOrigin=new Map();
    for(const key of group){const row=rows.get(key);if(!originEstablished(row))continue;const origin=originKey(row);if(byOrigin.has(origin))join(key,byOrigin.get(origin));else byOrigin.set(origin,key);}
    for(const [a,b] of reposts)if(seen.has(a)&&seen.has(b))join(a,b);
    const origins=new Set(group.filter(key=>originEstablished(rows.get(key))).map(find)).size;
    const issued=group.filter(key=>rows.get(key).originBasis==='Issuing authority'),conflict=group.some(key=>conflicts.has(key)||rows.get(key).claimState==='Disputed');
    for(const key of group){
      const code=conflict?'conflict':issued.includes(key)?'official':issued.length?'confirmed':origins>1?'separate':group.length>1?'repeated':'single';
      index.set(key,{code,...VERIFICATION[code],origins,matched:group.filter(other=>other!==key)});
    }
  }
  return index;
}
// A feed report that is not in the workspace has no analyst match yet.
export const feedVerification=row=>{const code=row.originBasis==='Issuing authority'?'official':'single';return {code,...VERIFICATION[code],origins:originEstablished(row)?1:0,matched:[]};};
export function verificationLine(status){
  const others=status.matched.length;
  return `${status.label}${others?` (${others} matched ${others===1?'report':'reports'}, ${status.origins} stated ${status.origins===1?'origin':'origins'})`:''}. ${status.meaning}`;
}
