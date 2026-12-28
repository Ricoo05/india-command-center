import { z } from 'zod';
import type { Feed, Location } from '../shared/model.ts';
import { parseCoordinates } from '../shared/model.ts';
import type { openDatabase } from './database.ts';
type DB = ReturnType<typeof openDatabase>;
const quakeSchema = z.object({ metadata: z.object({ generated: z.number() }), features: z.array(z.object({ id: z.string(), geometry: z.object({ coordinates: z.tuple([z.number(), z.number(), z.number()]) }), properties: z.object({ title: z.string(), mag: z.number().nullable(), time: z.number(), updated: z.number(), url: z.url(), status: z.string() }) })) });
const searchSchema = z.array(z.object({ display_name: z.string(), lat: z.string(), lon: z.string() }));
const headers = { 'User-Agent': 'OMNIS/0.1 (local personal OSINT research; user-triggered location search)', Accept: 'application/json' };
export function createProviders(db: DB, request: typeof fetch = fetch) {
  let lastGeocode = 0;
  let searchQueue = Promise.resolve();
  let pendingQuakes: Promise<Feed> | undefined;
  let nextQuakeAttempt = 0;
  let lastFeed: Feed | undefined;
  async function getJson(url: string) {
    const response = await request(url, { headers, signal: AbortSignal.timeout(12000), redirect: 'error' });
    if (!response.ok) throw new Error(`Provider returned HTTP ${response.status}.`);
    const body = await response.text();
    if (body.length > 10_000_000) throw new Error('Provider response exceeded size limit.');
    return JSON.parse(body) as unknown;
  }
  async function search(q: string): Promise<Location[]> {
    const coordinate = parseCoordinates(q);
    if (coordinate) return [coordinate];
    const key = `search:en:${q.toLowerCase()}`;
    const cached = db.cached(key) as Location[] | null;
    if (cached) return cached;
    let unlock!: () => void;
    const previous = searchQueue;
    searchQueue = new Promise<void>(resolve => { unlock = resolve; });
    await previous;
    try {
      const secondCache = db.cached(key) as Location[] | null;
      if (secondCache) return secondCache;
      await new Promise(resolve => setTimeout(resolve, Math.max(0, lastGeocode + 1100 - Date.now())));
      lastGeocode = Date.now();
      const base = process.env.GEOCODER_URL || 'https://nominatim.openstreetmap.org/search';
      const url = new URL(base);
      if (url.protocol !== 'https:') throw new Error('Geocoder configuration requires HTTPS.');
      url.search = new URLSearchParams({ q, format: 'jsonv2', limit: '5', 'accept-language':'en' }).toString();
      const data = searchSchema.parse(await getJson(url.href));
      const results = data.map(row => ({ name: row.display_name, lat: Number(row.lat), lon: Number(row.lon), source: 'OpenStreetMap / Nominatim' })).filter(row => Number.isFinite(row.lat) && Math.abs(row.lat) <= 90 && Number.isFinite(row.lon) && Math.abs(row.lon) <= 180);
      db.cache(key, results, 86400);
      return results;
    } finally { unlock(); }
  }
  async function earthquakes(): Promise<Feed> {
    const cached = db.cached('usgs:day') as Feed | null;
    if (cached) return { ...cached, cached: true };
    if (pendingQuakes) return pendingQuakes;
    if (lastFeed && Date.now() < nextQuakeAttempt) return lastFeed;
    pendingQuakes = (async () => {
      try {
        const data = quakeSchema.parse(await getJson('https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/2.5_day.geojson'));
        const feed: Feed = { status: 'OK', source: 'USGS · M2.5+ earthquakes, past day', retrievedAt: new Date().toISOString(), generatedAt: new Date(data.metadata.generated).toISOString(), cached: false, observations: data.features.filter(f => Math.abs(f.geometry.coordinates[1]) <= 90 && Math.abs(f.geometry.coordinates[0]) <= 180).map(f => ({ id: f.id, title: f.properties.title, lat: f.geometry.coordinates[1], lon: f.geometry.coordinates[0], magnitude: f.properties.mag, observedAt: new Date(f.properties.time).toISOString(), updatedAt: new Date(f.properties.updated).toISOString(), sourceUrl: new URL(f.properties.url).protocol === 'https:' ? f.properties.url : 'https://earthquake.usgs.gov/', verification: f.properties.status })) };
        db.cache('usgs:day', feed, 60); lastFeed = feed; return feed;
      } catch (error) {
        nextQuakeAttempt = Date.now() + 60000;
        lastFeed = { status: 'OFFLINE', source: 'USGS', retrievedAt: null, generatedAt: null, observations: [], cached: false, error: error instanceof Error ? error.message : 'Provider unavailable.' };
        return lastFeed;
      } finally { pendingQuakes = undefined; }
    })();
    return pendingQuakes;
  }
  return { search, earthquakes };
}
