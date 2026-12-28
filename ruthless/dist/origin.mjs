// Two publishers can carry one agency story. A report counts towards
// corroboration only when its origin is established.
export const ORIGIN_BASES=['Not established','Issuing authority','Stated credit','Analyst assigned'];
export const RAY_SYSTEM='omnis-ray-v1';
const UNKNOWN=ORIGIN_BASES[0];
export const originKey=row=>row.originGroup.normalize('NFKC').toLocaleLowerCase('en-US').replace(/\s+/gu,' ').trim();
export const originEstablished=row=>row.originBasis!==UNKNOWN;

export function originCounts(rows){
  const groups=[...new Set(rows.filter(originEstablished).map(originKey))];
  // Reports of unknown origin can all share one source, so they add at most one.
  return {groups,unestablished:rows.filter(row=>!originEstablished(row)).length,atLeast:Math.max(groups.length,rows.length?1:0)};
}
export function compareOrigins(left,right){
  if(originKey(left)===originKey(right))return 'Same recorded source group: repetition is not independent corroboration.';
  if(originEstablished(left)&&originEstablished(right))return 'Different recorded group labels: independence remains unverified.';
  return 'Origin not established: separate publishers can carry one agency story.';
}
// Records made before version 9 and batch version 2 named only the publisher.
export function legacyOrigin(sourceSystem,originGroup){
  if(sourceSystem!==RAY_SYSTEM)return {originBasis:'Analyst assigned',originNote:''};
  return ['rbi','sebi'].includes(originGroup)
    ?{originBasis:'Issuing authority',originNote:'Official release from the issuing authority.'}
    :{originBasis:UNKNOWN,originNote:'This import recorded only the publisher.'};
}
