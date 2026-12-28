/* global console, process, fetch, AbortSignal, URL, Buffer */
// Opt-in, read-only check of a Ray server that is already running on this computer.
//   node scripts/check-india-feeds.mjs --live --port 4173
// Sends one GET to 127.0.0.1 and prints counts and times. It prints no headlines, writes no files
// and starts nothing. Ray itself may refresh a publisher whose normal interval has passed.
// Exit codes: 0 healthy, 1 contract failure, 2 upstream degraded, 3 Ray unreachable, 64 usage.
const args = process.argv.slice(2);
const portAt = args.indexOf('--port');
const port = /^\d+$/.test(args[portAt + 1] ?? '') && portAt >= 0 ? Number(args[portAt + 1]) : NaN;
const publishers = {
  rbi: { primary: true, host: 'rbi.org.in' }, sebi: { primary: true, host: 'sebi.gov.in' },
  'the-hindu': { primary: false, host: 'thehindu.com' }, 'indian-express': { primary: false, host: 'indianexpress.com' },
};
const limit = 2_000_000; // The RUTHLESS proxy refuses anything larger.

async function readFeed() {
  // A redirect is reported as an unexpected status. It is never followed.
  const response = await fetch(`http://127.0.0.1:${port}/api/ruthless/feed`, { redirect: 'manual', signal: AbortSignal.timeout(25_000) });
  const chunks = [];
  let size = 0;
  for await (const chunk of response.body ?? []) {
    size += chunk.length;
    if (size > limit) break;
    chunks.push(chunk);
  }
  return { response, size, body: Buffer.concat(chunks).toString('utf8') };
}
const time = value => typeof value === 'string' && Number.isFinite(Date.parse(value)) ? Date.parse(value) : null;
function link(value) {
  try { const url = new URL(value); return url.protocol === 'https:' && !url.username && !url.password ? url : null; } catch { return null; }
}
function age(value, now) {
  if (time(value) === null) return 'capture time unknown';
  const minutes = Math.round((now - time(value)) / 60_000);
  return `captured ${value} (${minutes < 120 ? minutes + ' min' : Math.round(minutes / 60) + ' h'} ago)`;
}

function inspect(feed, now) {
  const contract = [], degraded = [], lines = [];
  const expect = (ok, message) => { if (!ok) contract.push(message); };
  expect(feed?.format === 'omnis-ray-feed-v1' && feed.scope === 'india', 'format or scope is not the India v1 feed');
  if (![feed?.records, feed?.links, feed?.sources, feed?.news?.reports].every(Array.isArray)) {
    expect(false, 'records, links, sources or news.reports is missing');
    return { contract, degraded, lines };
  }
  const { records, links, sources, news } = feed;
  expect(Number.isInteger(feed.omitted) && feed.omitted >= 0, 'omitted is not a count');
  expect(sources.map(source => source.id).sort().join() === Object.keys(publishers).sort().join(), 'the four India publishers are not all listed');
  expect(new Set(records.map(row => row.externalRecordId)).size === records.length, 'duplicate record IDs');
  const byKey = new Map(links.map(item => [item.key, item]));
  expect(links.length === records.length && byKey.size === links.length, 'links and records do not match one to one');
  const broken = {};
  const count = (ok, reason) => { if (!ok) broken[reason] = (broken[reason] ?? 0) + 1; };
  for (const row of records) {
    const known = publishers[row.originGroup], url = link(row.url);
    count(known, 'unexpected publisher');
    count(/^ray-[a-f0-9]{40}$/.test(row.externalRecordId), 'invalid record ID');
    count(url && known && (url.hostname === known.host || url.hostname.endsWith('.' + known.host)), 'link outside the publisher domain');
    count(known && byKey.get(row.externalRecordId)?.primary === known.primary, 'official or newsroom label is wrong or missing');
    count(typeof row.excerpt === 'string' && row.excerpt.trim(), 'empty excerpt');
    count(/^\d{4}-\d{2}-\d{2}$/.test(row.reportedAt) && row.reportedAt <= row.recordedAt, 'report date is later than capture');
  }
  for (const [reason, total] of Object.entries(broken)) contract.push(`${total} record(s): ${reason}`);

  for (const source of sources) {
    const own = records.filter(row => row.originGroup === source.id);
    const latest = own.reduce((best, row) => !best || row.reportedAt > best.reportedAt ? row : best, null);
    const stamp = latest?.accessNote?.match(/redistribution\. (.*)\. Retrieved /)?.[1];
    const state = !['OK', 'STALE', 'OFFLINE'].includes(source.status) ? 'UNKNOWN'
      : source.status === 'OK' && !own.length ? 'UNKNOWN (healthy status, zero reports)' : source.status;
    if (state !== 'OK') degraded.push(`${source.id}: ${state}`);
    lines.push(`${source.id.padEnd(15)} ${state} · ${own.length} reports · latest ${latest ? stamp ?? latest.reportedAt : 'unknown'} · ${age(source.retrievedAt, now)}` +
      (source.error ? ' · ' + source.error : ''));
  }
  const tagged = news.reports.filter(row => row.countryCode === 'IN');
  expect(tagged.length === news.reports.length, `${news.reports.length - tagged.length} lead(s) without an IN tag`);
  expect(news.reports.every(row => link(row.sourceUrl) && /^gdelt:\d+$/.test(row.id)), 'a lead has an invalid ID or link');
  if (news.status !== 'OK') degraded.push('incident index: ' + news.status);
  lines.push(`${'incident index'.padEnd(15)} ${news.status} · ${tagged.length} IN-tagged leads · latest batch ${news.latestBatch ?? 'unknown'} · ${age(news.retrievedAt, now)}`);
  lines.push(`omitted by exporter: ${feed.omitted}`);
  return { contract, degraded, lines };
}

if (!args.includes('--live') || !Number.isInteger(port) || port < 1024 || port > 65535) {
  console.log('Nothing was contacted. Use: node scripts/check-india-feeds.mjs --live --port <port of a running Ray server, 1024-65535>');
  process.exitCode = 64;
} else {
  console.log(`Ray India feed · 127.0.0.1:${port} · checked ${new Date().toISOString()}`);
  let result;
  try { result = await readFeed(); }
  catch (error) {
    console.log(`UNREACHABLE: ${error?.cause?.code ?? error?.name ?? 'request failed'}. This says nothing about the publishers.`);
    process.exitCode = 3;
  }
  if (result) {
    let feed = null;
    if (result.response.ok && result.size <= limit) try { feed = JSON.parse(result.body); } catch { /* Reported as a contract failure below. */ }
    const { contract, degraded, lines } = feed ? inspect(feed, Date.now())
      : { contract: [`HTTP ${result.response.status}, ${result.size > limit ? 'over 2 MB' : 'no readable JSON'}`], degraded: [], lines: [] };
    for (const line of lines) console.log(line);
    console.log(contract.length ? 'CONTRACT FAILURE: ' + contract.join('; ') : 'Contract: OK');
    console.log(degraded.length ? 'UPSTREAM DEGRADED: ' + degraded.join('; ') : lines.length ? 'Upstream: OK' : 'Upstream: not assessed');
    process.exitCode = contract.length ? 1 : degraded.length ? 2 : 0;
  }
}
