export type TrafficKind='aircraft'|'vessel';
export type TrafficRecord={id:string;kind:TrafficKind;name:string;lat:number;lon:number;observedAt:string;provider:string;sourceUrl:string;speedKnots:number|null;heading:number|null;altitudeFeet:number|null;type:string;details:Record<string,string>};
export type TrafficStatus='OK'|'PARTIAL'|'OFFLINE';
export type TrafficCoverageArea={name:string;lat:number;lon:number;radius:number;status:TrafficStatus;reportCount:number;retrievedAt:string|null};
export type TrafficSource={provider:string;sourceUrl:string;licenseUrl:string;status:TrafficStatus|'NOT_CONNECTED';reportCount:number;retrievedAt:string|null};
export type TrafficFeed={status:TrafficStatus;provider:string;sourceUrl:string;licenseUrl:string;retrievedAt:string|null;generatedAt:string|null;records:TrafficRecord[];error?:string;cached:boolean;coverage:string;refreshSeconds:number;areas?:TrafficCoverageArea[];sources?:TrafficSource[]};
export type FlightAirport = { name: string; icao: string; iata?: string; city: string; lat: number; lon: number };
export type FlightRoute = { callsign: string; airports: FlightAirport[]; sourceUrl: string };
