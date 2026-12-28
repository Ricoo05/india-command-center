import { SaxesParser } from 'saxes';
import { z } from 'zod';
import type { PublicCamera } from '../shared/camera.ts';

export const taiwanCatalog = {
  id: 'taiwan-thb',
  name: 'Taiwan Highway Bureau',
  url: 'https://cctv-maintain.thb.gov.tw/opendataCCTVs.xml',
  ttl: 3600,
  parse: parseTaiwan,
};

export const geonetCatalog = {
  id: 'nz-geonet',
  name: 'GeoNet / Earth Sciences New Zealand',
  url: 'https://images.geonet.org.nz/volcano/cameras/all.json',
  ttl: 300,
  parse: parseGeoNet,
};

const taiwanSource = 'https://thbapp.thb.gov.tw/opendata/';
const geonetSource = 'https://www.geonet.org.nz/data/types/camera';
const geonetPolicy = 'https://www.geonet.org.nz/policy';
const latitude = z.number().min(-90).max(90);
const longitude = z.number().min(-180).max(180);
const taiwanFields = new Set(['CCTVID', 'PositionLat', 'PositionLon', 'VideoStreamURL', 'VideoImageURL', 'RoadDirection']);
const taiwanRow = z.object({
  CCTVID: z.string().regex(/^CCTV-[\w-]{1,80}$/),
  PositionLat: z.string().trim().min(1).transform(Number).pipe(latitude),
  PositionLon: z.string().trim().min(1).transform(Number).pipe(longitude),
  VideoStreamURL: z.string(),
  VideoImageURL: z.string().optional(),
  RoadDirection: z.string().optional(),
});

export function isoTime(value: string | undefined) {
  const time = value ? Date.parse(value) : NaN;
  return Number.isFinite(time) ? new Date(time).toISOString() : null;
}

function parseTaiwan(xml: string): PublicCamera[] {
  const parser = new SaxesParser();
  const stack: string[] = [];
  const cameras = new Map<string, PublicCamera>();
  let row: Record<string, string> | undefined;
  let updatedAt: string | undefined;
  let validRoot = false;
  parser.on('doctype', () => { throw new Error('Unexpected camera catalog declaration'); });
  parser.on('opentag', ({name}) => {
    stack.push(name);
    if (stack.length === 1) validRoot = name === 'CCTVList';
    if (validRoot && stack.length === 3 && stack[1] === 'CCTVs' && name === 'CCTV') row = {};
  });
  parser.on('text', text => {
    const tag = stack.at(-1)!;
    if (row && stack.length === 4 && taiwanFields.has(tag)) row[tag] = (row[tag] ?? '') + text;
    if (validRoot && stack.length === 2 && tag === 'UpdateTime') updatedAt = text.trim();
  });
  parser.on('closetag', () => {
    if (row && stack.length === 3) {
      const camera = taiwanCamera(row);
      if (camera) cameras.set(camera.id, camera);
      row = undefined;
    }
    stack.pop();
  });
  parser.write(xml).close();
  if (!validRoot) throw new Error('Unexpected Taiwan camera catalog format');
  const metadataUpdatedAt = isoTime(updatedAt);
  return [...cameras.values()].map(camera => ({...camera, metadataUpdatedAt}));
}

function taiwanCamera(row: Record<string, string>): PublicCamera | undefined {
  const parsed = taiwanRow.safeParse(row);
  if (!parsed.success) return;
  const data = parsed.data;
  if (data.PositionLat < 21.8 || data.PositionLat > 25.4 || data.PositionLon < 119.2 || data.PositionLon > 122.1) return;
  const stream = /^https:\/\/cctv-ss0[1-8]\.thb\.gov\.tw(?::443)?\/([A-Za-z0-9+_.-]{1,80})$/.exec(data.VideoStreamURL);
  if (!stream || stream[1] === '.' || stream[1] === '..') return;
  const url = new URL(stream[0]);
  const road = /^T(\d+[A-Za-z]?)-(\d+)K\+(\d+)$/.exec(stream[1]);
  const direction = /^[NSEW]$/.test(data.RoadDirection ?? '') ? ' · ' + data.RoadDirection : '';
  const name = road
    ? `Route ${road[1]} · km ${road[2]}.${road[3].padStart(3, '0')}${direction}`
    : `Highway camera ${data.CCTVID}`;
  const snapshot = url.href + '/snapshot';
  return {
    id: 'taiwan-thb:' + data.CCTVID, name, lat: data.PositionLat, lon: data.PositionLon,
    imageUrl: data.VideoImageURL === stream[0] + '/snapshot' || data.VideoImageURL === snapshot ? snapshot : '',
    metadataUpdatedAt: null, imageUpdatedAt: null, videoUrl: url.href, videoKind: 'mjpeg',
    provider: taiwanCatalog.name, providerUrl: taiwanSource, licenseUrl: taiwanSource,
  };
}

const geonetFeature = z.object({
  id: z.string().regex(/^[a-z0-9]{1,50}$/),
  geometry: z.object({type: z.literal('Point'), coordinates: z.tuple([latitude, longitude])}),
  properties: z.object({title: z.string().min(1).max(150), 'latest-timestamp': z.string().optional()}),
});

function parseGeoNet(body: string): PublicCamera[] {
  const root = z.array(z.object({type: z.literal('FeatureCollection'), features: z.array(z.unknown())})).parse(JSON.parse(body));
  const cameras = new Map<string, PublicCamera>();
  for (const collection of root) {
    for (const item of collection.features) {
      const parsed = geonetFeature.safeParse(item);
      if (!parsed.success) continue;
      const {id, geometry, properties} = parsed.data;
      // GeoNet's camera feed supplies latitude first, including Raoul Island west of the date line.
      const [lat, lon] = geometry.coordinates;
      if (!inGeoNetRegion(lat, lon)) continue;
      cameras.set(id, {
        id: 'nz-geonet:' + id, name: properties.title, lat, lon,
        imageUrl: `https://images.geonet.org.nz/volcano/cameras/latest/m-${id}.jpg`,
        metadataUpdatedAt: null, imageUpdatedAt: geonetTime(properties['latest-timestamp']),
        provider: geonetCatalog.name, providerUrl: geonetSource, licenseUrl: geonetPolicy,
      });
    }
  }
  return [...cameras.values()];
}

export function inGeoNetRegion(lat: number, lon: number) {
  return (lat >= -48 && lat <= -33 && lon >= 165 && lon <= 180)
    || (lat >= -33 && lat <= -27 && lon >= -180 && lon <= -175);
}

function geonetTime(label?: string) {
  const match = /^\s*(\d{1,2}):(\d{2}) (am|pm) \((NZDT|NZST)\) (\d{2}) ([A-Z][a-z]{2}) (\d{4})\s*$/.exec(label ?? '');
  if (!match) return null;
  const [, hour, minute, half, zone, day, month, year] = match;
  const hours = Number(hour);
  if (hours < 1 || hours > 12 || Number(minute) > 59) return null;
  const time = (hours % 12 + (half === 'pm' ? 12 : 0)).toString().padStart(2, '0');
  return isoTime(`${day} ${month} ${year} ${time}:${minute}:00 GMT+${zone === 'NZDT' ? '1300' : '1200'}`);
}
