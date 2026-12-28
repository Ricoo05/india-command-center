import { z } from 'zod';
import { viewpointSchema } from './viewpoint.ts';
export const locationSchema = z.object({ name: z.string().trim().min(1).max(500), lat: z.number().finite().min(-90).max(90), lon: z.number().finite().min(-180).max(180), source: z.string().max(200), id: z.string().max(100).optional(),viewpoint:viewpointSchema.optional() });
// Zod still runs a later check on a value that is not a URL, so this must not throw.
export const isHttpsUrl = (value: string) => { try { return new URL(value).protocol === 'https:'; } catch { return false; } };
export type Location = z.infer<typeof locationSchema>;
// "Delhi, India" becomes "Delhi". A place found by coordinates keeps both numbers.
export const shortPlaceName = (name: string) => /^[-+]?\d+(\.\d+)?\s*,\s*[-+]?\d/.test(name) ? name : name.split(',')[0];
export function englishLocation(value:Location):Location { return /[^\u0020-\u024f\u2000-\u206f°−]/u.test(value.name) ? {...value,name:`Location ${value.lat.toFixed(4)}, ${value.lon.toFixed(4)}`} : value; }
export type Observation = { id: string; title: string; lat: number; lon: number; magnitude: number | null; observedAt: string; updatedAt: string|null; sourceUrl: string; verification: string; kind?:'earthquake'|'environment'; category?:string; provider?:string; timePrecision?:string; references?:{name:string;url:string}[] };
export type Feed = { status: 'OK' | 'OFFLINE'; source: string; retrievedAt: string | null; generatedAt: string | null; error?: string; observations: Observation[]; cached: boolean };
export function parseCoordinates(input: string): Location | null {
  const match = input.trim().match(/^(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)$/);
  if (!match) return null;
  const value = locationSchema.safeParse({ name: input.trim(), lat: Number(match[1]), lon: Number(match[2]), source: 'User coordinates · WGS84' });
  if (!value.success) throw new Error('Latitude must be −90…90 and longitude −180…180.');
  return value.data;
}
export function freshness(iso: string | null, now = Date.now(), thresholdHours = 3): 'UNKNOWN' | 'NEAR-REAL-TIME' | 'RECENT' | 'HISTORICAL' {
  if (!iso) return 'UNKNOWN';
  const age = now - Date.parse(iso);
  if (!Number.isFinite(age) || age < -300000) return 'UNKNOWN';
  if (age <= thresholdHours * 3600000) return 'NEAR-REAL-TIME';
  return age < 7 * 86400000 ? 'RECENT' : 'HISTORICAL';
}
export function distanceKm<T extends Pick<Location,'lat'|'lon'>>(a: T, b: {lat:number; lon:number}) {
  const r = Math.PI / 180;
  const h = Math.sin((b.lat - a.lat) * r / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin((b.lon - a.lon) * r / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.sqrt(Math.min(1, h)));
}
