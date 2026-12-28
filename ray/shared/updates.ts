export const updateCategories={
  economy:'Economy & policy',
  sanctions:'Sanctions',
  health:'Public health',
  world:'World reporting',
  markets:'Business & markets',
  hazards:'Disaster alerts',
} as const;
export type UpdateCategory=keyof typeof updateCategories;
export type SourceUpdate={
  id:string;title:string;summary:string;url:string;publishedAt:string;timeKind:'published'|'updated';
  publisher:string;publisherId:string;category:UpdateCategory;primary:boolean;
  publisherDate?:string;publisherTimestamp?:string;timestampNote?:string;
  // The author or agency exactly as the publisher's feed names it.
  byline?:string;
  // The last capture in which this report was still in the publisher's feed.
  retrievedAt?:string;
  // The previous wording, when the publisher changed the headline at the same address.
  revises?:Omit<SourceUpdate,'revises'>;
};
// Why entries in the latest capture are not shown.
export type ExcludedEntries={outsideWindow:number;unreadable:number;notCovered:number;duplicate:number;overLimit:number};
export type UpdateSourceStatus={
  id:string;name:string;url:string;status:'OK'|'STALE'|'OFFLINE';
  retrievedAt:string|null;count:number;error?:string;skipped?:number;
  excluded?:ExcludedEntries;
  // Reports kept from earlier captures after the publisher's feed dropped them.
  held?:number;
};
export type UpdatesFeed={
  records:SourceUpdate[];sources:UpdateSourceStatus[];retrievedAt:string;
};

// India has one time zone, UTC+05:30, with no daylight saving.
export const indiaDay=(time:number)=>new Date(time+19_800_000).toISOString().slice(0,10);

export function publisherTimestampLabel(item:SourceUpdate){
  return item.publisherDate
    ?`${item.publisherDate} · Date only${item.publisherTimestamp?' · Feed stamp '+item.publisherTimestamp:''}`
    :`${item.timeKind==='updated'?'Updated':'Published'} · ${item.publishedAt}`;
}

export function matchesReportingTopic(record:SourceUpdate,topic:'conflict'|'unrest'|'terrorism') {
  if(record.category!=='world')return false;
  const text=(record.title+' '+record.summary).toLowerCase();
  if(topic==='unrest')return /\b(protests?|protesters|riots?|rioting|civil unrest|anti-government demonstrations?|mass demonstrations?)\b/.test(text);
  if(topic==='terrorism')return /\b(terroris(?:m|ts?|t attacks?)|insurgen(?:cy|cies|ts?)|armed militant groups?)\b/.test(text);
  return /\b(armed conflict|warfare|ceasefires?|airstrikes?|air strikes?|missile attacks?|military offensives?|invasions?|insurgenc(?:y|ies)|battlefield|front lines?|troops)\b/.test(text)||
    /\bwar\b/.test(text.replace(/\b(?:trade|price|culture|turf|bidding|custody) wars?\b|\bwar (?:on drugs|on poverty|of words)\b/g,''));
}
