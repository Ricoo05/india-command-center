export const incidentCategories = {
  protest: { label:'Protests & strikes', color:'#d3a4ee' },
  conflict: { label:'Armed conflict', color:'#f1a393' },
  attack: { label:'Attacks & violence', color:'#e7ad85' },
  seizure: { label:'Abduction or hijacking', color:'#dd9bc5' },
  disruption: { label:'Sanctions & disruption', color:'#f2cd83' },
  maritime: { label:'Maritime security', color:'#80c7c2' },
} as const;

export type IncidentCategory = keyof typeof incidentCategories;
export type IncidentReport = {
  id:string;
  category:IncidentCategory;
  place:string;
  countryCode:string;
  lat:number;
  lon:number;
  precision:'area'|'place'|'reported';
  eventDay:string;
  indexedAt:string;
  sourceUrl:string;
  publisher:string;
  code:string;
  occurredAt?:string;
};

export type IncidentFeed = {
  status:'OK'|'PARTIAL'|'OFFLINE';
  retrievedAt:string|null;
  latestBatch:string|null;
  reports:IncidentReport[];
  error?:string;
  maritime?:{status:'OK'|'OFFLINE';retrievedAt:string|null};
};

export function incidentTitle(report:IncidentReport) {
  return (report.category==='maritime'?report.code:incidentCategories[report.category].label) + ' · ' + report.place;
}
