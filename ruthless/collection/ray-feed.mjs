import {createHash} from 'node:crypto';
import {buildRayBriefing, indiaPublishers} from './ray-briefing.mjs';
import {validateSourceBatch} from '../dist/source-import.mjs';
import {validRevision} from '../dist/ray-command.mjs';
import {normalizeSourceDocument} from '../dist/threat-core.mjs';
import {RAY_SYSTEM} from '../dist/origin.mjs';

const recordId = /^ray-[a-f0-9]{40}$/;
const publisherHosts = new Map([
  ['rbi','rbi.org.in'], ['sebi','sebi.gov.in'],
  ['the-hindu','thehindu.com'], ['indian-express','indianexpress.com'],
]);

export function prepareRayFeed(feed) {
  const version = {'omnis-ray-feed-v1':1, 'omnis-ray-feed-v2':2}[feed?.format];
  if (!version || feed.scope !== 'india' ||
      !Array.isArray(feed.records) || !Array.isArray(feed.sources) || !Array.isArray(feed.links) ||
      !Array.isArray(feed.news?.reports) || !feed.news.reports.every(row => row?.countryCode === 'IN') ||
      !Number.isSafeInteger(feed.omitted) || feed.omitted < 0 ||
      !Number.isSafeInteger(feed.omitted + feed.records.length)) {
    throw Error('Invalid India feed.');
  }

  const linkById = new Map();
  for (const link of feed.links) {
    if (typeof link?.key !== 'string' || !recordId.test(link.key)) continue;
    // Two links for one ID leave its provenance ambiguous, even if one looks valid.
    linkById.set(link.key, linkById.has(link.key) ? null : link);
  }
  const idCounts = new Map();
  for (const row of feed.records) {
    if (typeof row?.externalRecordId !== 'string' || !recordId.test(row.externalRecordId)) continue;
    idCounts.set(row.externalRecordId, (idCounts.get(row.externalRecordId) ?? 0) + 1);
  }

  const records = [], links = [];
  const rejected = {publisher:0, record:0, duplicate:0, link:0};
  for (const row of feed.records) {
    const link = linkById.get(row?.externalRecordId);
    // Version 2 names the publisher in the link. The origin can be an agency.
    const publisherId = version === 1 ? row?.originGroup : link?.publisherId;
    if (version === 2 && idCounts.get(row?.externalRecordId) === 1 && !link) { rejected.link++; continue; }
    const domain = publisherHosts.get(publisherId);
    if (!domain) { rejected.publisher++; continue; }
    let checked;
    try {
      if (typeof row.externalRecordId !== 'string' || !recordId.test(row.externalRecordId) ||
          row.synthetic !== false || !validRevision(row)) throw Error();
      [checked] = validateSourceBatch({
        format:'ruthless-source-batch', version, sourceSystem:RAY_SYSTEM,
        label:'Ray India feed', permissionNote:'Analyst acknowledgement required.', records:[row],
      }).records;
      const document = normalizeSourceDocument({...checked, id:'preview'});
      const host = new URL(document.url).hostname;
      if (host !== domain && !host.endsWith('.' + domain)) { rejected.publisher++; continue; }
    } catch {
      rejected.record++;
      continue;
    }
    if (idCounts.get(row.externalRecordId) > 1) { rejected.duplicate++; continue; }
    const official = publisherId === 'rbi' || publisherId === 'sebi';
    if (!link || typeof link.id !== 'string' || !/^[a-f0-9]{24}$/.test(link.id) ||
        link.primary !== official) { rejected.link++; continue; }
    records.push(checked);
    links.push(link);
  }

  const rejectedCount = feed.records.length - records.length;
  return {...feed, records, links, omitted:feed.omitted + rejectedCount,
    sources:feed.sources.filter(source => indiaPublishers.has(source?.id)),
    handoff:{received:feed.records.length, accepted:records.length, omittedByRay:feed.omitted,
      rejected:rejectedCount, reasons:rejected}};
}

export function formatRayHealth(feed, briefing) {
  const timestamp = value => typeof value === 'string' && Number.isFinite(Date.parse(value))
    ? new Date(value).toISOString() : 'unavailable';
  const count = value => Number.isSafeInteger(value) && value >= 0 ? value : 'unavailable';
  const reason = value => typeof value === 'string' && value.trim()
    ? ' | ' + value.replace(/[\x00-\x1f\x7f]/g, ' ').slice(0, 200) : '';
  const sources = feed.sources.flatMap(source => {
    if (!indiaPublishers.has(source?.id)) return [];
    const status = ['OK','STALE','OFFLINE'].includes(source.status) ? source.status : 'UNKNOWN';
    return [`${source.id} | ${status} | retained ${count(source.count)} | excluded ${count(source.skipped)} | last successful capture ${timestamp(source.retrievedAt)}${reason(source.error)}`];
  });
  const handoff = feed.handoff;
  return [
    'INDIA COMMAND — RAY SOURCE HEALTH',
    'Feed snapshot ' + timestamp(feed.retrievedAt),
    '',
    ...sources,
    '',
    `Available in RUTHLESS: ${briefing.sourceCounts.official} official releases, ${briefing.sourceCounts.newsroom} newsroom reports.`,
    ...(handoff ? [
      `Evidence handoff: ${handoff.accepted} of ${handoff.received} received records accepted | omitted by Ray ${handoff.omittedByRay} | rejected by RUTHLESS ${handoff.rejected}`,
      ...(handoff.rejected ? [`Rejections: publisher or domain ${handoff.reasons.publisher} | invalid record ${handoff.reasons.record} | duplicate ID ${handoff.reasons.duplicate} | missing or inconsistent source link ${handoff.reasons.link}`] : []),
    ] : []),
    `India news index: ${briefing.indexStatus} | ${feed.news.reports.length} leads | last indexed batch ${timestamp(feed.news.latestBatch)}${reason(feed.news.error)}`,
    '',
    'Excluded entries can include duplicates, out-of-window items, and unreadable records.',
    'Collection status describes availability. Source claims and indexed leads require analyst review.',
  ].join('\n') + '\n';
}

// Ray names each publisher report by its publisher and address.
export function rayReviewURL(source, port) {
  const url = new URL(source);
  const publisher = [...publisherHosts].find(([, domain]) => url.hostname === domain || url.hostname.endsWith('.'+domain))?.[0];
  if (url.protocol !== 'https:' || !publisher) throw Error('Not an India publisher report.');
  const id = createHash('sha256').update(publisher+' '+url.href).digest('hex').slice(0, 24);
  return `http://127.0.0.1:${port}/#review=${id}`;
}

export async function fetchRayFeed(port) {
  if (!Number.isInteger(port) || port < 1024 || port > 65535) throw Error();
  const response = await fetch(`http://127.0.0.1:${port}/api/ruthless/feed`, {
    redirect:'error', signal: AbortSignal.timeout(21000),
  });
  if (!response.ok || !response.headers.get('content-type')?.startsWith('application/json')) throw Error();
  const chunks = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.length;
    if (size > 2_000_000) throw Error();
    chunks.push(chunk);
  }
  const feed = prepareRayFeed(JSON.parse(Buffer.concat(chunks).toString('utf8')));
  return {feed, briefing:buildRayBriefing(feed)};
}
export const feedReply = ({feed, briefing}, port) => ({records:feed.records, sources:feed.sources, omitted:feed.omitted, port,
  retrievedAt:feed.retrievedAt, links:feed.links, news:feed.news, briefing, handoff:feed.handoff, earlyWarning:feed.earlyWarning});

// Only the public feed is shared. Clients cannot supply a host, path or headers.
export async function rayFeed(req, res, origin) {
  if (req.method === 'GET' && req.url.startsWith('/open-in-ray?')) {
    try {
      const location = rayReviewURL(new URLSearchParams(req.url.slice(13)).get('source'), Number(process.env.RAY_FEED_PORT ?? 4173));
      res.writeHead(302, {Location:location, 'Cache-Control':'no-store'});
      res.end();
    } catch {
      res.writeHead(404, {'Content-Type':'text/plain; charset=utf-8', 'X-Content-Type-Options':'nosniff'});
      res.end('This source is not one of Ray\'s India publishers. Use the source link instead.');
    }
    return true;
  }
  const report = req.url === '/india-source-health';
  if (!report && req.url !== '/api/ray/feed') return false;
  function send(status, data) {
    res.writeHead(status, {'Content-Type':report?'text/plain; charset=utf-8':'application/json', 'Cache-Control':'no-store',
      'X-Content-Type-Options':'nosniff'});
    res.end(report ? (data.error ?? data) : JSON.stringify(data));
    return true;
  }
  if (req.method !== 'GET' || (!report && req.headers['x-ray-feed'] !== '1') ||
      (req.headers.origin && req.headers.origin !== origin)) {
    return send(403, {error:'Local request required.'});
  }
  const port = Number(process.env.RAY_FEED_PORT ?? 4173);
  try {
    const latest = await fetchRayFeed(port);
    return send(200, report ? formatRayHealth(latest.feed, latest.briefing) : feedReply(latest, port));
  } catch {
    return send(503, {error:'Ray is unavailable. Check the Ray server and RAY_FEED_PORT or import a downloaded file.'});
  }
}
