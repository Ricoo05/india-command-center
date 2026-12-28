export const fintrafficRoadSource = 'https://www.digitraffic.fi/en/road-traffic/lam/';
export const roadStationEndpoint = 'https://tie.digitraffic.fi/api/tms/v1/stations';
export const finlandRoadView = {name:'Finland',lat:63.05,lon:26.23,source:'Fintraffic station coverage'};

export type RoadReading = {
  direction: 1|2;
  speedKmh: number;
  freeFlowPercent: number|null;
  vehiclesPerHour: number|null;
  observedAt: string;
};
export type RoadStation = {
  id: number;
  name: string;
  lat: number;
  lon: number;
  readings: RoadReading[];
};
export type RoadConditionsFeed = {
  status: 'OK'|'STALE'|'OFFLINE';
  stations: RoadStation[];
  generatedAt: string|null;
  retrievedAt: string|null;
  error?: string;
};

export const roadFlowStyles = {
  slow: {label:'Slow', color:'#f48275'},
  below: {label:'Below usual', color:'#efbb62'},
  fluent: {label:'Near free flow', color:'#52d5ab'},
  unknown: {label:'Speed only', color:'#9bb3cd'},
} as const;

export function freshRoadReading(time:string,now=Date.now()){
  const timestamp=Date.parse(time);
  return timestamp>now-10*60_000&&timestamp<=now+60_000;
}

export function currentRoadStations(stations:RoadStation[],now=Date.now()){
  return stations.flatMap(station=>{
    const readings=station.readings.filter(reading=>freshRoadReading(reading.observedAt,now));
    if(!readings.length)return [];
    return [readings.length===station.readings.length?station:{...station,readings}];
  });
}

export function roadFlow(readings:RoadReading[]){
  const ratios=readings.flatMap(reading=>reading.freeFlowPercent===null?[]:[reading.freeFlowPercent]);
  if(!ratios.length)return 'unknown';
  const slowest=Math.min(...ratios);
  return slowest<75?'slow':slowest<90?'below':'fluent';
}
