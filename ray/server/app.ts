import express from 'express';
import { locationSchema } from '../shared/model.ts';
import { openDatabase } from './database.ts';
import { createProviders } from './providers.ts';
import { investigationSchema } from '../shared/investigation.ts';
import { discoverCameras } from './camera-discovery.ts';
import { createEnvironmentProvider } from './environment.ts';
import { createTrafficProviders } from './tracking.ts';
import { createFlightRoutes, flightCallsign } from './flight-routes.ts';
import { createAnalyst } from './analyst.ts';
import { publisherDraft, publisherDraftInput } from './publisher-draft.ts';
import { analystInput, aiSettingsSchema } from '../shared/analyst.ts';
import { backupSchema } from '../shared/backup.ts';
import { briefSchema } from '../shared/brief.ts';
import { createWebcamDirectory } from './webcams.ts';
import { isWeatherSatellite } from '../shared/weather-imagery.ts';
import { createWeatherImagery } from './weather-imagery.ts';
import { createIncidentProvider } from './incidents.ts';
import { createEarlyWarning } from './early-warning.ts';
import { incidentSnapshot } from './incident-snapshot.ts';
import { createMaritimeIncidents } from './maritime-incidents.ts';
import { createUpdates } from './updates.ts';
import { headlineRecord } from '../shared/ruthless.ts';
import { createProviderKeys, type ProviderKeys } from './provider-keys.ts';
import { createGoogleTiles, MapProviderError } from './google-tiles.ts';
import { createRoadTraffic } from './road-traffic.ts';
import { createPublicRoadConditions } from './public-road-conditions.ts';
import { createAisStream } from './ais-stream.ts';
import { createImageryDetail } from './imagery-detail.ts';
import { annotationInputSchema, annotationSchema, parseAnnotationGeoJSON } from '../shared/annotations.ts';
export function createApp(databasePath = 'data/omnis.sqlite', request: typeof fetch = fetch,configuration:{providerKeys?:ProviderKeys}={}) {
  const app = express();
  const db = openDatabase(databasePath);
  const providers = createProviders(db, request);
  const environment=createEnvironmentProvider(db,request);
  const traffic=createTrafficProviders(db,request);
  const flightRoute=createFlightRoutes(db,request);
  const analyst=createAnalyst(db);
  const webcamDirectory=createWebcamDirectory(request);
  const weatherImagery=createWeatherImagery(db,request);
  const incidents=createIncidentProvider(request,'IN');
  const earlyWarning=createEarlyWarning(db,request);
  const maritimeIncidents=createMaritimeIncidents(request);
  const updates=createUpdates(db,request);
  const providerKeys=configuration.providerKeys??createProviderKeys();
  const googleTiles=createGoogleTiles(db,providerKeys,request);
  const roadTraffic=createRoadTraffic(db,providerKeys,request);
  const publicRoadConditions=createPublicRoadConditions(request);
  const aisStream=createAisStream(providerKeys);
  const imageryDetail=createImageryDetail(db,request);
  app.disable('x-powered-by');
  app.use((req, res, next) => {
    if (!['127.0.0.1', 'localhost', '[::1]'].includes(req.hostname)) return void res.status(403).json({ error: 'OMNIS accepts local hosts only.' });
    const origin = req.get('origin');
    if (origin && origin !== `http://${req.get('host')}`) return void res.status(403).json({ error: 'Cross-origin requests are not permitted.' });
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Permissions-Policy','camera=(), microphone=(), geolocation=()');
    // Cesium Widgets bundles Knockout's global-object eval; Cesium also uses WebAssembly.
    // Script URLs remain same-origin and external records are rendered as text.
    if(!process.argv.includes('--dev')){
      const taiwanMedia = Array.from({length:8}, (_, i) => `https://cctv-ss0${i+1}.thb.gov.tw`).join(' ');
      res.setHeader('Content-Security-Policy',`default-src 'self'; script-src 'self' 'unsafe-eval'; style-src 'self' 'unsafe-inline'; worker-src 'self' blob:; img-src 'self' data: blob: https://*.arcgisonline.com https://cwwp2.dot.ca.gov https://images.data.gov.sg https://images-webcams.windy.com https://gibs.earthdata.nasa.gov https://images.geonet.org.nz https://s3.amazonaws.com/elevation-tiles-prod/terrarium/ ${taiwanMedia}; connect-src 'self' https://*.arcgisonline.com https://gibs.earthdata.nasa.gov https://wzmedia.dot.ca.gov https://s3.amazonaws.com/elevation-tiles-prod/terrarium/ https://tiles.openfreemap.org/planet https://tiles.openfreemap.org/planet/; media-src 'self' blob: https://wzmedia.dot.ca.gov; frame-src https://webcams.windy.com https://www.windy.com https://windy.com; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'`);
    }
    if(req.path.startsWith('/api/'))res.setHeader('Cache-Control','no-store');
    next();
  });
  app.use(express.json({ limit: '512kb' }));
  app.get('/api/connections',(_req,res)=>res.json(providerKeys.status()));
  app.get('/api/road-traffic/status',(_req,res)=>res.json(roadTraffic.status()));
  app.get('/api/road-traffic/stations',async(_req,res)=>{
    res.setHeader('Cache-Control','no-store');
    res.json(await publicRoadConditions());
  });
  app.get('/api/road-traffic/tiles/:z/:x/:y',async(req,res)=>{
    try{const tile=await roadTraffic.tile(Number(req.params.z),Number(req.params.x),Number(req.params.y));res.setHeader('Content-Type','image/png');res.setHeader('Cache-Control','no-store');res.send(Buffer.from(tile));}
    catch(error){res.status(error instanceof MapProviderError?error.status:502).json({error:error instanceof MapProviderError?error.message:'Road traffic unavailable.'});}
  });
  app.put('/api/connections/:provider',(req,res)=>{
    const id=req.params.provider;
    if(id!=='google'&&id!=='tomtom'&&id!=='aisstream')return void res.status(400).json({error:'Choose a supported provider.'});
    const key=req.body?.key;
    if(typeof key!=='string'||!/^[A-Za-z0-9_.-]{16,256}$/.test(key.trim()))return void res.status(400).json({error:'Enter a valid provider key.'});
    try{providerKeys.save(id,key.trim());if(id==='aisstream')aisStream.close();res.json({saved:true});}
    catch{res.status(500).json({error:'The key could not be saved locally.'});}
  });
  app.get(['/api/google/3d/root','/api/google/3d/tile/:token'],async(req,res)=>{
    const token=typeof req.params.token==='string'?req.params.token:undefined;
    if(token!==undefined&&!/^[a-f0-9]{64}$/.test(token))return void res.status(400).json({error:'Invalid imagery tile.'});
    try{const tile=await googleTiles.fetchTile(token);res.setHeader('Content-Type',tile.contentType);res.setHeader('Cache-Control',tile.cacheControl);res.send(typeof tile.body==='string'?tile.body:Buffer.from(tile.body));}
    catch(error){res.status(error instanceof MapProviderError?error.status:502).json({error:error instanceof MapProviderError?error.message:'Google imagery unavailable.'});}
  });
  let searchWindow = Date.now(); let searchCount = 0;
  app.get('/api/health', (_req, res) => res.json({ status: 'OK', database: 'OK', version: '0.1.0', aiEnabled: analyst.status().enabled&&analyst.status().keyConfigured }));
  app.get('/api/ai/status',(_req,res)=>res.json(analyst.status()));
  app.post('/api/ai/publisher-draft',async(req,res)=>{
    const input=publisherDraftInput.safeParse(req.body);
    if(!input.success)return void res.status(400).json({error:'Choose up to four current publisher reports.'});
    const status=analyst.status();
    if(!status.enabled||!status.keyConfigured)return void res.status(409).json({error:'AI drafts require enabled AI settings and a securely configured OpenAI key.'});
    try{
      const feed=await updates();
      const records=input.data.sources.map(source=>feed.records.find(record=>record.id===source.id&&record.publishedAt===source.publishedAt));
      if(records.some(record=>!record)||new Set(input.data.sources.map(source=>source.id)).size!==records.length){
        return void res.status(409).json({error:'A selected report changed or left the feed. Refresh and select it again.'});
      }
      const draft=await publisherDraft(analyst.analyze,input.data.location,records.filter(record=>record!==undefined));
      res.status(201).json({...draft,...db.saveBrief(draft)});
    }catch(error){
      res.status(502).json({error:error instanceof Error?error.message:'AI draft unavailable.'});
    }
  });
  app.put('/api/ai/settings',(req,res)=>{const value=aiSettingsSchema.safeParse(req.body);if(!value.success)return void res.status(400).json({error:'Invalid AI usage settings.'});res.json(analyst.configure(value.data));});
  app.post('/api/ai/analyze',async(req,res)=>{const value=analystInput.safeParse(req.body);if(!value.success)return void res.status(400).json({error:'A question and 1–20 selected source IDs are required.'});if(!analyst.status().enabled||!analyst.status().keyConfigured)return void res.status(409).json({error:'AI requires an enabled usage setting and a securely configured API key.'});try{const feeds=await Promise.all([providers.earthquakes(),environment.events()]);const sources=feeds.flatMap(feed=>feed.observations.map(event=>({id:event.id,title:event.title,url:event.sourceUrl,observedAt:event.observedAt,retrievedAt:feed.retrievedAt,verification:event.verification,lat:event.lat,lon:event.lon,category:event.category,magnitude:event.magnitude}))).filter(source=>value.data.sourceIds.includes(source.id));if(sources.length!==new Set(value.data.sourceIds).size)return void res.status(409).json({error:'Some selected sources are no longer in the current feeds. Refresh and select again.'});res.json(await analyst.analyze(value.data.question,sources,value.data.notes));}catch(error){res.status(502).json({error:error instanceof Error?error.message:'Analysis unavailable.'});}});
  app.get('/api/search', async (req, res) => {
    const q = String(req.query.q ?? '').trim();
    if (q.length < 2 || q.length > 200) return void res.status(400).json({ error: 'Enter 2–200 characters or latitude, longitude.' });
    if (Date.now() - searchWindow > 60000) { searchCount = 0; searchWindow = Date.now(); }
    if (++searchCount > 20) return void res.status(429).json({ error: 'Search limit reached. Try again in a minute.' });
    try { res.json({ results: await providers.search(q) }); }
    catch (error) { res.status(502).json({ error: error instanceof Error ? error.message : 'Search unavailable. Coordinate search works offline.' }); }
  });
  app.get('/api/events', async (_req, res) => res.json(await providers.earthquakes()));
  app.get('/api/updates',async(_req,res)=>res.json(await updates()));
  app.get('/api/ruthless/feed', async (_req, res) => {
    const [feed,news] = await Promise.all([updates(),incidentSnapshot(incidents)]);
    const rows = await Promise.allSettled(feed.records.map(record =>
      headlineRecord(record)));
    const records = rows.flatMap(row => row.status === 'fulfilled' ? [row.value] : []);
    res.json({
      format: 'omnis-ray-feed-v2', scope:'india', records, omitted: rows.length - records.length,
      retrievedAt:feed.retrievedAt,
      links: rows.flatMap((row,i)=>row.status==='fulfilled'?[{
        key:row.value.externalRecordId, id:feed.records[i].id, publisherId:feed.records[i].publisherId, primary:feed.records[i].primary,
        timeKind:feed.records[i].publisherDate?'date':feed.records[i].timeKind,
        sourceTime:feed.records[i].publisherDate??feed.records[i].publishedAt,
      }]:[]),
      news: {
        status:news?.status??(news===undefined?'PENDING':'OFFLINE'), retrievedAt:news?.retrievedAt??null, latestBatch:news?.latestBatch??null, error:news?.error,
        reports:(news?.reports??[]).filter(report=>report.countryCode==='IN')
          .map(({id,place,eventDay,indexedAt,publisher,sourceUrl,countryCode,precision})=>
            ({id,place,eventDay,indexedAt,publisher,sourceUrl,countryCode,precision})),
      },
      earlyWarning:earlyWarning.feed(),
      sources: feed.sources.map(({id, name, status, retrievedAt, count, held, skipped, excluded, error}) => ({id, name, status, retrievedAt, count, held, skipped, excluded, error})),
    });
  });
  app.get('/api/environment',async(_req,res)=>res.json(await environment.events()));
  // The combined launcher sets this port when it also starts RUTHLESS.
  app.get('/api/command-center',(_req,res)=>{
    const pilotPort=Number(process.env.RUTHLESS_PILOT_PORT);
    const port=Number(process.env.RUTHLESS_RESEARCH_PORT);
    const pilot=Number.isInteger(pilotPort)&&pilotPort>=1024&&pilotPort<=65535;
    // The desktop app links to its own review screen and to the pilot it runs beside it.
    const beside=Number(process.env.DESKTOP_PILOT_PORT);
    res.json({pilot:Number.isInteger(beside)&&beside>=1024&&beside<=65535?`http://pilot.localhost:${beside}/pilot/`:null,ruthless:pilot?`http://pilot.localhost:${pilotPort}/pilot/`:Number.isInteger(port)&&port>=1024&&port<=65535?`http://127.0.0.1:${port}/#ray`:null});
  });
  app.get('/api/early-warning',(_req,res)=>res.json(earlyWarning.feed()));
  app.post('/api/early-warning/load',(_req,res)=>{earlyWarning.load();res.status(202).json(earlyWarning.feed());});
  app.get('/api/incidents',async(_req,res)=>{
    const [news,{reports,...maritime}]=await Promise.all([incidents(),maritimeIncidents()]);
    // The maritime relay does not tag countries, so it cannot stand in for the India index.
    res.json({...news,maritime,reports:[...news.reports,...reports].filter(report=>report.countryCode==='IN')});
  });
  app.get('/api/aviation/world',async(_req,res)=>res.json(await traffic.aviationWorld()));
  app.get('/api/maritime/world',async(_req,res)=>res.json(await traffic.maritimeOverview(aisStream.snapshot())));
  app.get('/api/aviation/route',async(req,res)=>{
    const callsign=typeof req.query.callsign==='string'?req.query.callsign.trim().toUpperCase():'';
    if(!flightCallsign.test(callsign))return void res.status(400).json({error:'Enter a valid airline callsign.'});
    try { res.json(await flightRoute(callsign)); }
    catch { res.status(502).json({error:'Flight route source unavailable.'}); }
  });
  for(const [path,provider] of [['aviation',traffic.aviation],['maritime',traffic.maritime]] as const)app.get('/api/'+path,async(req,res)=>{const lat=Number(req.query.lat),lon=Number(req.query.lon),radius=Number(req.query.radius||(path==='aviation'?100:200));if(req.query.lat===undefined||req.query.lon===undefined||!Number.isFinite(lat)||!Number.isFinite(lon)||Math.abs(lat)>90||Math.abs(lon)>180||!Number.isInteger(radius)||radius<10||radius>250)return void res.status(400).json({error:'Valid coordinates and a whole-number radius from 10 to 250 are required.'});res.json(await provider(lat,lon,radius));});
  app.get('/api/cameras', async (req, res) => {
    const {lat: latitude, lon: longitude, radius: searchRadius} = req.query;
    const lat = Number(latitude), lon = Number(longitude);
    const radius = searchRadius === undefined ? undefined : Number(searchRadius);
    if (typeof latitude !== 'string' || !latitude.trim() || typeof longitude !== 'string' || !longitude.trim() ||
        !Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) {
      return void res.status(400).json({error:'Invalid coordinates'});
    }
    if (radius !== undefined && (typeof searchRadius !== 'string' || !Number.isFinite(radius) || radius < 1 || radius > 250)) {
      return void res.status(400).json({error:'Choose a radius from 1 to 250 km'});
    }
    res.json(await discoverCameras(lat, lon, db, request, req.query.video === '1', radius));
  });
  app.get('/api/webcams',async(req,res)=>{const lat=Number(req.query.lat),lon=Number(req.query.lon),radius=Number(req.query.radius||50);if(req.query.lat===undefined||req.query.lon===undefined||!Number.isFinite(lat)||!Number.isFinite(lon)||Math.abs(lat)>90||Math.abs(lon)>180||!Number.isFinite(radius)||radius<1||radius>250)return void res.status(400).json({error:'Valid coordinates and a radius up to 250 km are required.'});res.json(await webcamDirectory.search(lat,lon,radius));});
  app.get('/api/imagery', async (_req, res) => {
    const cached = db.cached('gibs:metadata');
    if (cached) return void res.json(cached);
    try {
      const response = await request('https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/wmts.cgi?SERVICE=WMTS&REQUEST=GetCapabilities', {signal:AbortSignal.timeout(15000),redirect:'error'});
      if (!response.ok) throw new Error(`NASA catalog returned ${response.status}`);
      const xml = await response.text();
      if (xml.length > 12_000_000) throw new Error('Catalog too large');
      const identifier = '<ows:Identifier>MODIS_Terra_CorrectedReflectance_TrueColor</ows:Identifier>';
      const index = xml.indexOf(identifier);
      if (index < 0) throw new Error('MODIS layer unavailable in current catalog');
      const layer = xml.slice(index,xml.indexOf('</Layer>',index));
      const latestDate = layer.match(/<Default>(\d{4}-\d{2}-\d{2})<\/Default>/)?.[1];
      const earliestDate = layer.match(/<Value>(\d{4}-\d{2}-\d{2})/)?.[1];
      if (!latestDate) throw new Error('NASA data date unavailable');
      const result = {status:'OK',latestDate,earliestDate,retrievedAt:new Date().toISOString()};
      db.cache('gibs:metadata',result,3600); res.json(result);
    } catch (error) { res.json({status:'OFFLINE',error:error instanceof Error?error.message:'NASA unavailable'}); }
  });
  app.get('/api/imagery/detail',async(req,res)=>{
    const lat=Number(req.query.lat),lon=Number(req.query.lon);
    if(typeof req.query.lat!=='string'||typeof req.query.lon!=='string'||!Number.isFinite(lat)||!Number.isFinite(lon)||Math.abs(lat)>90||Math.abs(lon)>180)return void res.status(400).json({error:'Valid imagery coordinates are required.'});
    res.json(await imageryDetail(lat,lon));
  });
  app.get('/api/imagery/weather', async (req, res) => {
    const satellite = req.query.satellite;
    if (!isWeatherSatellite(satellite)) return void res.status(400).json({error:'Choose a supported weather satellite'});
    res.json(await weatherImagery(satellite));
  });
  app.get('/api/bookmarks', (_req, res) => res.json(db.list()));
  app.get('/api/annotations',(_req,res)=>res.json(db.annotations()));
  app.post('/api/annotations',(req,res)=>{
    const value=annotationInputSchema.safeParse(req.body),id=annotationSchema.shape.id.safeParse(req.body?.id);
    if(!value.success||!id.success)return void res.status(400).json({error:'Check the annotation title, WGS84 coordinates and HTTPS source link.'});
    try{res.status(201).json(db.saveAnnotation(value.data,id.data));}catch(error){res.status(400).json({error:error instanceof Error?error.message:'Annotation could not be saved.'});}
  });
  app.post('/api/annotations/import',(req,res)=>{
    try{const values=parseAnnotationGeoJSON(req.body);res.status(201).json({created:db.importAnnotations(values).length});}
    catch{res.status(400).json({error:'Use up to 100 two-dimensional WGS84 Point, LineString or Polygon features with at most 5,000 coordinates. Check closed polygon rings and workspace limits.'});}
  });
  app.delete('/api/annotations/:id',(req,res)=>{const id=annotationSchema.shape.id.safeParse(req.params.id);if(!id.success||!id.data)return void res.status(400).json({error:'Invalid annotation ID.'});db.removeAnnotation(id.data);res.status(204).end();});
  app.get('/api/backup',(_req,res)=>{res.setHeader('Cache-Control','no-store');res.json({format:'omnis-research-backup',version:1,createdAt:new Date().toISOString(),bookmarks:db.list(),investigations:db.investigations(),briefs:db.briefs(),annotations:db.annotations()});});
  app.get('/api/briefs',(_req,res)=>res.json(db.briefs()));
  app.post('/api/briefs',(req,res)=>{const value=briefSchema.safeParse(req.body);if(!value.success)return void res.status(400).json({error:'Check the title, post limits and HTTPS source links.'});const id=typeof req.body.id==='string'&&/^[a-f0-9-]{36}$/.test(req.body.id)?req.body.id:undefined;res.status(201).json({...value.data,...db.saveBrief(value.data,id)});});
  app.post('/api/restore',(req,res)=>{const value=backupSchema.safeParse(req.body);if(!value.success)return void res.status(400).json({error:'This is not a valid OMNIS research backup.'});res.status(201).json(db.restore(value.data));});
  app.get('/api/investigations',(_req,res)=>res.json(db.investigations()));
  app.post('/api/investigations',(req,res)=>{const value=investigationSchema.safeParse(req.body);if(!value.success)return void res.status(400).json({error:'Invalid investigation. Use HTTPS source URLs and a title.'});const id=typeof req.body.id==='string'&&/^[a-f0-9-]{36}$/.test(req.body.id)?req.body.id:undefined;res.status(201).json({...value.data,...db.saveInvestigation(value.data,id)});});
  app.post('/api/bookmarks', (req, res) => {
    const value = locationSchema.safeParse(req.body);
    if (!value.success) return void res.status(400).json({ error: 'A name and valid WGS84 coordinates are required.' });
    res.status(201).json(db.save(value.data));
  });
  app.delete('/api/bookmarks/:id', (req, res) => { db.remove(String(req.params.id)); res.status(204).end(); });
  app.use('/api', (_req, res) => res.status(404).json({ error: 'Unknown API endpoint.' }));
  app.use((error: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {const tooLarge=typeof error==='object'&&error!==null&&'type' in error&&error.type==='entity.too.large';res.status(tooLarge?413:error instanceof SyntaxError?400:500).json({error:tooLarge?'Request exceeds the 512 KB local import limit.':error instanceof SyntaxError?'Invalid JSON.':'Local operation failed.'});});
  return { app, db, closeProviders:()=>aisStream.close() };
}
