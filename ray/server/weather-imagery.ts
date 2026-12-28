import { weatherSatellites, type WeatherSatellite, type WeatherSceneResult } from '../shared/weather-imagery.ts';
import type { openDatabase } from './database.ts';

export function createWeatherImagery(db: ReturnType<typeof openDatabase>, request: typeof fetch) {
  const pending = new Map<WeatherSatellite, Promise<WeatherSceneResult>>();
  return async function latest(satellite: WeatherSatellite): Promise<WeatherSceneResult> {
    const key = 'gibs:weather:' + satellite;
    const cached = db.cached(key) as WeatherSceneResult | null;
    if (cached) return cached;
    const active = pending.get(satellite);
    if (active) return active;
    const operation = (async () => {
      let result: WeatherSceneResult;
      try {
        const now = Date.now();
        const oldest = now - 6 * 60 * 60_000;
        const iso = (time: number) => new Date(time).toISOString().slice(0, 19) + 'Z';
        const layer = weatherSatellites[satellite].layer;
        const url = `https://gibs.earthdata.nasa.gov/wmts/epsg4326/best/1.0.0/${layer}/default/2km/all/${iso(oldest)}--${iso(now)}.xml`;
        const response = await request(url, {signal: AbortSignal.timeout(10000), redirect:'error'});
        if (!response.ok) throw Error('Weather imagery source unavailable');
        const domain = (await response.text()).match(/<Domain>([^<]+)<\/Domain>/)?.[1];
        const times = (domain ?? '').split(',').map(period => {
          const [start, end] = period.split('/');
          const timestamp = end ?? start;
          return /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(timestamp) ? Date.parse(timestamp) : NaN;
        }).filter(time => time >= oldest && time <= now);
        if (!times.length) throw Error('NASA lists no scenes from this satellite in the last six hours');
        result = {scene:{satellite, observedAt:iso(Math.max(...times)), retrievedAt:new Date().toISOString()}};
      } catch (error) {
        result = {error:error instanceof Error ? error.message : 'Weather imagery source unavailable'};
      }
      db.cache(key, result, 'scene' in result ? 120 : 60);
      return result;
    })();
    pending.set(satellite, operation);
    try { return await operation; } finally { pending.delete(satellite); }
  };
}
