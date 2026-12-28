// India feed quality and Ray -> RUTHLESS handoff regression tests.
// Every report, link and time below is a TEST-ONLY fixture. None of it is evidence.
// Upstream hosts are stubbed, the clock is mocked and storage is in memory.
//
// Names starting with QA- guard the findings in docs/india-feed-qa.md.
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { strToU8, zipSync } from 'fflate';
import { createApp } from '../server/app.ts';
import { createIncidentProvider } from '../server/incidents.ts';
import { createUpdates } from '../server/updates.ts';
import { openDatabase } from '../server/database.ts';
import { createProviderKeys } from '../server/provider-keys.ts';
import { createRuthlessBatch, sourceRecord } from '../shared/ruthless.ts';
import type { IncidentFeed } from '../shared/incidents.ts';
import type { ExcludedEntries, SourceUpdate, UpdatesFeed } from '../shared/updates.ts';

const minute = 60_000, hour = 60 * minute;
const NOW = Date.parse('2026-12-28T10:07:00Z');
const RBI = 'www.rbi.org.in', SEBI = 'www.sebi.gov.in', HINDU = 'www.thehindu.com', EXPRESS = 'indianexpress.com';
const GDELT = 'data.gdeltproject.org', RELAY = 'intelmap.watch';

type Handler = (url: URL, init?: RequestInit) => Response | Promise<Response>;
type Upstream = Record<string, Handler>;
type RuthlessFeed = {
  format: string; scope: string; omitted: number;
  records: Awaited<ReturnType<typeof sourceRecord>>[];
  links: { key: string; id: string; primary: boolean }[];
  news: { status: string; retrievedAt: string | null; latestBatch: string | null; error?: string; reports: Record<string, unknown>[] };
  sources: { id: string; name: string; status: string; retrievedAt: string | null; error?: string; count: number; held?: number; excluded?: ExcludedEntries }[];
};

type Item = { title?: string; link: string; date?: string; summary?: string; byline?: string };
const xml = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const rss = (...items: Item[]) => new Response('<rss xmlns:dc="http://purl.org/dc/elements/1.1/"><channel>' + items.map(item =>
  `<item><title>${xml(item.title ?? 'Test fixture headline')}</title><link>${xml(item.link)}</link>` +
  `<description>${xml(item.summary ?? '')}</description>` +
  (item.byline === undefined ? '' : `<dc:creator>${xml(item.byline)}</dc:creator>`) +
  (item.date === undefined ? '' : `<pubDate>${item.date}</pubDate>`) + '</item>').join('') + '</channel></rss>');

const rbiItem: Item = { title: 'Test fixture: RBI auction result', link: 'https://www.rbi.org.in/scripts/fixture.aspx?prid=1', date: 'Mon, 28 Dec 2026 14:30:00' };
const sebiItem: Item = { title: 'Test fixture: SEBI circular', link: 'https://www.sebi.gov.in/legal/circulars/dec-2026/fixture_1.html', date: '28 Dec, 2026 +0530' };
const hinduItem: Item = { title: 'Test fixture: national report', link: 'https://www.thehindu.com/news/national/fixture/article1.ece', date: 'Mon, 28 Dec 2026 14:00:00 +0530', summary: 'Test fixture summary.' };
const expressItem: Item = { title: 'Test fixture: India report', link: 'https://indianexpress.com/article/india/fixture-1/', date: 'Mon, 28 Dec 2026 13:00:00 +0530' };

type Lead = { id: string; tag: string; url: string; place?: string; type?: string };
const digits = (time: number) => new Date(time).toISOString().slice(0, 19).replace(/\D/g, '');
function gdeltRow(lead: Lead, stamp: string) {
  const cells = Array<string>(61).fill('');
  Object.assign(cells, { 0: lead.id, 1: stamp.slice(0, 8), 26: '141', 28: '14', 51: lead.type ?? '4',
    52: lead.place ?? 'Test fixture place', 53: lead.tag, 56: '19.07', 57: '72.87', 59: stamp, 60: lead.url });
  return cells.join('\t');
}
// `batches` runs from the newest 15-minute archive backwards.
const gdelt = (batches: Lead[][], translated = true): Handler => url => {
  const latest = Math.floor(Date.now() / (15 * minute)) * 15 * minute;
  const file = url.pathname.split('/').at(-1)!;
  if (file.includes('translation') && !translated) return new Response(null, { status: 503 });
  if (file === 'lastupdate.txt') return new Response('1 x ' + digits(latest) + '.export.CSV.zip');
  if (file === 'lastupdate-translation.txt') return new Response('1 x ' + digits(latest) + '.translation.export.CSV.zip');
  const stamp = file.slice(0, 14);
  const leads = file.includes('translation') ? [] : batches.find((_, i) => digits(latest - i * 15 * minute) === stamp) ?? [];
  return new Response(Buffer.from(zipSync({ [file.slice(0, -4)]: strToU8(leads.map(lead => gdeltRow(lead, stamp)).join('\n')) })));
};
const relay = (...features: unknown[]): Handler => () =>
  Response.json({ type: 'FeatureCollection', generatedAt: new Date().toISOString(), features });
const down = (status = 503): Handler => () => new Response(null, { status });
const timeout: Handler = () => { throw new DOMException('The operation was aborted due to timeout', 'TimeoutError'); };

const healthy = (): Upstream => ({
  [RBI]: () => rss(rbiItem), [SEBI]: () => rss(sebiItem), [HINDU]: () => rss(hinduItem), [EXPRESS]: () => rss(expressItem),
  [GDELT]: gdelt([[{ id: '1', tag: 'IN', url: 'https://news.example.org/fixture' }]]), [RELAY]: relay(),
});
const stub = (upstream: Upstream): typeof fetch => async (input, init) => {
  const url = new URL(String(input));
  const handler = upstream[url.hostname];
  if (!handler) throw Error('Unexpected network request in a unit test: ' + url.href);
  return handler(url, init);
};
function clock(t: TestContext, now = NOW) {
  t.mock.timers.enable({ apis: ['Date'], now });
  return (time: number) => t.mock.timers.setTime(time);
}
async function serve(t: TestContext, upstream: Upstream) {
  const { app, db, closeProviders } = createApp(':memory:', stub(upstream), { providerKeys: createProviderKeys('.local/absent-test-keys.json', {}) });
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>(resolve => server.on('listening', resolve));
  t.after(async () => {
    server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
    closeProviders(); db.close();
  });
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  return async <T>(path: string): Promise<T> => {
    const response = await fetch(`http://127.0.0.1:${address.port}${path}`);
    assert.equal(response.status, 200, path);
    return await response.json() as T;
  };
}
function publisherFeed(t: TestContext, upstream: Upstream) {
  const db = openDatabase(':memory:');
  t.after(() => db.close());
  return { db, read: createUpdates(db, stub(upstream)) };
}
const status = (feed: UpdatesFeed, id: string) => feed.sources.find(source => source.id === id)!;
const from = (feed: UpdatesFeed, id: string) => feed.records.filter(record => record.publisherId === id);

// ---- India scope and source labels ----

test('Only exact IN location tags reach the India endpoints, whatever the publisher or place name says', async t => {
  clock(t);
  const get = await serve(t, { ...healthy(), [GDELT]: gdelt([[
    { id: '1', tag: 'IN', url: 'https://overseas.example.org/india-event' },
    { id: '2', tag: 'PK', url: 'https://www.thehindu.com/news/international/fixture.ece' },
    { id: '3', tag: '', url: 'https://indianexpress.com/article/fixture/', place: 'Mumbai, Maharashtra, India' },
    { id: '4', tag: 'IND', url: 'https://news.example.org/iso3' },
    { id: '5', tag: 'in', url: 'https://news.example.org/lowercase' },
    { id: '6', tag: 'UK', url: 'https://news.example.org/uk', place: 'Little India, London' },
  ], [{ id: '7', tag: 'IN', url: 'https://www.thehindu.com/news/national/fixture.ece' }]]) });
  const incidents = await get<IncidentFeed>('/api/incidents');
  const { news } = await get<RuthlessFeed>('/api/ruthless/feed');
  assert.deepEqual(incidents.reports.map(report => report.id).sort(), ['gdelt:1', 'gdelt:7']);
  assert.deepEqual(news.reports.map(report => report.id).sort(), ['gdelt:1', 'gdelt:7']);
  assert.equal(incidents.status, 'OK');
});

test('Untagged maritime reports are not classified as Indian, even beside the Indian coast', async t => {
  clock(t);
  const get = await serve(t, { ...healthy(), [RELAY]: relay({
    type: 'Feature', id: 'recaap-0123456789abcdef', geometry: { type: 'Point', coordinates: [72.8, 18.9] },
    properties: { provider: 'ReCAAP ISC', date: '2026-12-28', incidentType: 'Test fixture', area: 'Off Mumbai, India',
      reference: 'TEST-ONLY', sourceUrl: 'https://portal.recaap.org/OpenMap' },
  }) });
  const incidents = await get<IncidentFeed>('/api/incidents');
  const feed = await get<RuthlessFeed>('/api/ruthless/feed');
  assert.equal(incidents.maritime?.status, 'OK');
  assert.deepEqual(incidents.reports.map(report => report.id), ['gdelt:1']);
  assert.ok(!JSON.stringify(feed).includes('recaap'));
});

test('Official and newsroom labels follow the publisher and stay attached to the right record', async t => {
  clock(t);
  const get = await serve(t, healthy());
  const updates = await get<UpdatesFeed>('/api/updates');
  const feed = await get<RuthlessFeed>('/api/ruthless/feed');
  const expected = {
    rbi: ['Reserve Bank of India', true], sebi: ['SEBI · regulatory updates', true],
    'the-hindu': ['The Hindu · National', false], 'indian-express': ['The Indian Express · India', false],
  };
  assert.deepEqual(Object.fromEntries(updates.records.map(row => [row.publisherId, [row.publisher, row.primary]])), expected);
  assert.deepEqual(Object.fromEntries(feed.records.map(row =>
    [row.originGroup, [row.publisher, feed.links.find(link => link.key === row.externalRecordId)?.primary]])), expected);
  for (const row of feed.records) {
    const link = feed.links.find(item => item.key === row.externalRecordId)!;
    assert.equal(updates.records.find(record => record.id === link.id)?.url, row.url);
  }
});

test('Location-tagged leads stay apart from publisher records and never claim confirmation or an event time', async t => {
  clock(t);
  const get = await serve(t, { ...healthy(), [GDELT]: gdelt([[
    { id: '1', tag: 'IN', url: hinduItem.link }, { id: '2', tag: 'IN', url: 'https://news.example.org/country', type: '1', place: 'India' },
  ]]) });
  const incidents = await get<IncidentFeed>('/api/incidents');
  const feed = await get<RuthlessFeed>('/api/ruthless/feed');
  assert.equal(feed.records.length, 4);
  assert.ok(feed.records.every(row => row.externalRecordId.startsWith('ray-')));
  assert.ok(feed.news.reports.every(row => String(row.id).startsWith('gdelt:')));
  // The article's index time is known. Its event time is not, beyond GDELT's day guess.
  for (const lead of incidents.reports) {
    assert.equal(lead.occurredAt, undefined);
    assert.match(lead.eventDay, /^\d{4}-\d{2}-\d{2}$/);
    assert.equal(lead.indexedAt, '2026-12-28T10:00:00.000Z');
  }
  for (const lead of [...incidents.reports, ...feed.news.reports])
    assert.ok(Object.keys(lead).every(key => !/verif|confirm|primary|official|corrobor|originGroup/i.test(key)));
  assert.equal(incidents.reports.find(lead => lead.id === 'gdelt:2')?.precision, 'area');
});

// ---- Freshness and upstream failure ----

test('A failed refresh keeps the cached report, its original age and the visible error, across a restart', async t => {
  const setTime = clock(t);
  const upstream = healthy();
  const { db, read } = publisherFeed(t, upstream);
  const first = await read();
  const captured = new Date(NOW).toISOString();
  assert.ok(first.sources.every(source => source.status === 'OK' && source.retrievedAt === captured));

  upstream[RBI] = down(503);
  setTime(NOW + 20 * minute);
  const later = await read();
  assert.equal(status(later, 'rbi').status, 'STALE');
  assert.match(status(later, 'rbi').error ?? '', /503/);
  assert.equal(status(later, 'rbi').retrievedAt, captured);
  assert.deepEqual(from(later, 'rbi'), from(first, 'rbi'));
  assert.equal(from(later, 'rbi')[0].retrievedAt, captured);
  // The Hindu refreshed. SEBI is inside its one-hour interval and still reports its real age.
  assert.equal(status(later, 'the-hindu').retrievedAt, new Date(NOW + 20 * minute).toISOString());
  assert.equal(status(later, 'sebi').retrievedAt, captured);
  assert.equal(later.retrievedAt, new Date(NOW + 20 * minute).toISOString());

  const restarted = await createUpdates(db, stub(upstream))();
  assert.equal(status(restarted, 'rbi').status, 'STALE');
  assert.equal(from(restarted, 'rbi')[0].retrievedAt, captured);
});

test('A timed-out publisher is visibly offline while the others still deliver', async t => {
  clock(t);
  let init: RequestInit | undefined;
  const { read } = publisherFeed(t, { ...healthy(), [SEBI]: (url, options) => { init = options; return timeout(url); } });
  const feed = await read();
  const { status: state, error, retrievedAt, count } = status(feed, 'sebi');
  assert.deepEqual({ state, retrievedAt, count }, { state: 'OFFLINE', retrievedAt: null, count: 0 });
  assert.match(error ?? '', /timeout/);
  assert.deepEqual(feed.records.map(row => row.publisherId).sort(), ['indian-express', 'rbi', 'the-hindu']);
  assert.ok(init?.signal instanceof AbortSignal);
  assert.equal(init.redirect, 'error');
});

test('Malformed, hostile or interrupted responses never replace a good capture', async t => {
  const broken: Record<string, () => Response> = {
    truncated: () => new Response('<rss><channel><item><title>Cut off'),
    doctype: () => new Response('<!DOCTYPE rss [<!ENTITY x "y">]><rss><channel/></rss>'),
    oversized: () => new Response('<rss>' + ' '.repeat(2_000_001) + '</rss>'),
    interrupted: () => new Response(new ReadableStream({ start: stream => stream.error(Error('connection reset')) })),
  };
  const setTime = clock(t);
  for (const [name, respond] of Object.entries(broken)) {
    setTime(NOW);
    const upstream = healthy();
    const { read } = publisherFeed(t, upstream);
    const first = await read();
    upstream[HINDU] = respond;
    setTime(NOW + 20 * minute);
    const later = await read();
    assert.equal(status(later, 'the-hindu').status, 'STALE', name);
    assert.ok(status(later, 'the-hindu').error, name);
    assert.deepEqual(from(later, 'the-hindu'), from(first, 'the-hindu'), name);

    const cold = await publisherFeed(t, upstream).read();
    assert.equal(status(cold, 'the-hindu').status, 'OFFLINE', name);
    assert.equal(from(cold, 'the-hindu').length, 0, name);
  }
});

test('Reports without a readable publication date are left out instead of borrowing the capture time', async t => {
  clock(t);
  const { read } = publisherFeed(t, { ...healthy(),
    [RBI]: () => rss({ ...rbiItem, date: 'Thu, 31 Dec 2026 25:99' }, { ...rbiItem, link: rbiItem.link + '2', date: '31 Feb 2026 10:00:00' }),
    [SEBI]: () => rss({ ...sebiItem, date: '30 Feb, 2026 +0530' }, sebiItem),
    [HINDU]: () => rss({ ...hinduItem, date: undefined }),
    [EXPRESS]: () => rss({ ...expressItem, date: 'yesterday' }, { ...expressItem, date: '' }),
  });
  assert.deepEqual((await read()).records.map(row => row.publisherId), ['sebi']);
});

test('Date-only and unzoned official times keep that uncertainty through the RUTHLESS feed', async t => {
  clock(t);
  const get = await serve(t, healthy());
  const { records } = await get<RuthlessFeed>('/api/ruthless/feed');
  const by = (group: string) => records.find(row => row.originGroup === group)!;
  for (const [group, stamp] of [['rbi', rbiItem.date], ['sebi', sebiItem.date]] as const) {
    assert.equal(by(group).reportedAt, '2026-12-28');
    assert.ok(by(group).accessNote.includes('Date only · Feed stamp ' + stamp));
    assert.ok(!by(group).accessNote.includes('T00:00:00'), 'The internal midnight placeholder must not look like a time');
  }
  assert.ok(by('the-hindu').accessNote.includes('Published · 2026-12-28T08:30:00.000Z'));
  assert.ok(records.every(row => row.accessNote.endsWith('Retrieved 2026-12-28T10:07:00.000Z.')));
});

test('An unavailable incident index leaves publisher records usable and reports no leads as offline', async t => {
  clock(t);
  const get = await serve(t, { ...healthy(), [GDELT]: timeout, [RELAY]: down() });
  const feed = await get<RuthlessFeed>('/api/ruthless/feed');
  assert.equal(feed.records.length, 4);
  assert.deepEqual({ ...feed.news, error: undefined }, { status: 'OFFLINE', retrievedAt: null, latestBatch: null, reports: [], error: undefined });
  const incidents = await get<IncidentFeed>('/api/incidents');
  assert.equal(incidents.status, 'OFFLINE');
  assert.equal(incidents.retrievedAt, null);
  assert.equal(incidents.maritime?.status, 'OFFLINE');
  assert.match(incidents.error ?? '', /could not be retrieved/);
});

test('Losing the translated index is reported as partial coverage, not as a healthy feed', async t => {
  clock(t);
  const get = await serve(t, { ...healthy(), [GDELT]: gdelt([[{ id: '1', tag: 'IN', url: 'https://news.example.org/fixture' }]], false) });
  const incidents = await get<IncidentFeed>('/api/incidents');
  assert.equal(incidents.status, 'PARTIAL');
  assert.match(incidents.error ?? '', /unavailable/);
  assert.equal(incidents.reports.length, 1);
  assert.equal((await get<RuthlessFeed>('/api/ruthless/feed')).news.status, 'PARTIAL');
});

// ---- Export integrity ----

test('The RUTHLESS feed keeps the exact headline, canonical link and ID when the same report is fetched again', async t => {
  const setTime = clock(t);
  const title = 'Test fixture: “₹500 crore” scheme — मंत्रालय update';
  const get = await serve(t, { ...healthy(), [HINDU]: () => rss({ ...hinduItem, title, link: hinduItem.link + '?utm_source=rss&page=2&at_medium=feed#top' }) });
  const read = async () => (await get<RuthlessFeed>('/api/ruthless/feed')).records.find(row => row.originGroup === 'the-hindu')!;
  const first = await read();
  assert.equal(first.excerpt, title);
  assert.equal(first.title, title);
  assert.equal(first.url, hinduItem.link + '?page=2');
  assert.equal(first.publisher, 'The Hindu · National');
  assert.equal(first.recordedAt, '2026-12-28');

  setTime(NOW + 24 * hour);
  const again = await read();
  assert.equal(again.recordedAt, '2026-12-29', 'The report was captured again');
  assert.equal(again.externalRecordId, first.externalRecordId);
});

const fixture: SourceUpdate = {
  id: 'test-only', title: 'Test fixture headline', summary: 'Test fixture summary with a second sentence.',
  url: 'https://www.thehindu.com/news/national/fixture/article1.ece', publishedAt: '2026-12-28T08:30:00.000Z', timeKind: 'published',
  publisher: 'The Hindu · National', publisherId: 'the-hindu', category: 'world', primary: false, retrievedAt: '2026-12-28T10:07:00.000Z',
};
const headline = (change: Partial<SourceUpdate> = {}) => { const record = { ...fixture, ...change }; return { record, excerpt: record.title }; };

test('A changed headline, date, link or publisher creates a new passage ID; an unrelated summary edit does not', async () => {
  const id = async (change: Partial<SourceUpdate> = {}) => (await sourceRecord(headline(change))).externalRecordId;
  const original = await id();
  assert.match(original, /^ray-[a-f0-9]{40}$/);
  assert.equal(await id({ summary: 'Test fixture summary, revised.' }), original);
  const changed = await Promise.all([
    id({ title: 'Test fixture headline, corrected' }), id({ publishedAt: '2026-12-28T09:00:00.000Z' }), id({ timeKind: 'updated' }),
    id({ url: fixture.url.replace('article1', 'article2') }), id({ publisherId: 'indian-express' }),
  ]);
  assert.equal(new Set([original, ...changed]).size, 6);
});

test('Excerpts must be a verbatim part of one displayed field', async () => {
  const quote = await sourceRecord({ record: fixture, excerpt: '  second sentence \n' });
  assert.equal(quote.excerpt, 'second sentence');
  assert.match(quote.locator, /summary$/);
  assert.match((await sourceRecord(headline())).locator, /headline$/);
  for (const excerpt of ['', '   ', 'test fixture headline', 'Test fixture … sentence.', fixture.title + ' ' + fixture.summary])
    await assert.rejects(sourceRecord({ record: fixture, excerpt }), /exact passage/, JSON.stringify(excerpt));
});

test('A batch holds one to six acknowledged passages in exactly the RUTHLESS v2 shape', async () => {
  const passages = Array.from({ length: 7 }, (_, i) => headline({ url: fixture.url + '?item=' + i }));
  for (const count of [0, 7]) await assert.rejects(createRuthlessBatch(passages.slice(0, count), true), /one to six/);
  for (const count of [1, 6]) {
    await assert.rejects(createRuthlessBatch(passages.slice(0, count), false), /reuse/);
    assert.equal((await createRuthlessBatch(passages.slice(0, count), true)).records.length, count);
  }
  const batch = await createRuthlessBatch(passages.slice(0, 1), true);
  // RUTHLESS rejects any missing or additional field, so this list is the published v2 contract.
  assert.deepEqual(Object.keys(batch).sort(), ['format', 'label', 'permissionNote', 'records', 'sourceSystem', 'version']);
  assert.deepEqual(Object.keys(batch.records[0]).sort(), ['accessNote', 'assessmentId', 'excerpt', 'externalRecordId', 'language',
    'locator', 'originBasis', 'originGroup', 'originNote', 'publisher', 'recordedAt', 'reportedAt', 'revisionNote', 'supersedesExternalRecordId', 'synthetic', 'title', 'url']);
});

test('The same passage captured twice is a duplicate; two passages from one report are not', async () => {
  await assert.rejects(createRuthlessBatch([headline(), headline({ retrievedAt: '2026-12-29T01:00:00.000Z' })], true), /duplicate/);
  const { records } = await createRuthlessBatch([headline(), { record: fixture, excerpt: 'second sentence' }], true);
  assert.equal(new Set(records.map(row => row.externalRecordId)).size, 2);
  assert.equal(new Set(records.map(row => row.originGroup)).size, 1, 'One publisher is one source group');
});

test('Reports the exporter refuses are counted as omitted, never dropped without a trace', async t => {
  // 23:57 UTC is 05:27 the next day in India, so today's RBI date is ahead of the UTC capture date.
  clock(t, Date.parse('2026-12-28T23:57:00Z'));
  const get = await serve(t, { ...healthy(), [RBI]: () => rss({ ...rbiItem, date: 'Tue, 29 Dec 2026 05:00:00' }) });
  const updates = await get<UpdatesFeed>('/api/updates');
  const feed = await get<RuthlessFeed>('/api/ruthless/feed');
  assert.equal(updates.records.length, 4);
  assert.equal(feed.records.length + feed.omitted, updates.records.length);
  assert.equal(feed.links.length, feed.records.length);
});

// ---- Findings from docs/india-feed-qa.md ----

test('QA-01 a busy world index does not push India leads out of the India feed', async t => {
  clock(t);
  const world = Array.from({ length: 400 }, (_, i) => ({ id: String(1000 + i), tag: 'US', url: 'https://news.example.org/world-' + i }));
  const get = await serve(t, { ...healthy(), [GDELT]: gdelt([world, [{ id: '1', tag: 'IN', url: 'https://news.example.org/india' }]]) });
  const incidents = await get<IncidentFeed>('/api/incidents');
  assert.equal(incidents.status, 'OK');
  assert.deepEqual(incidents.reports.map(report => report.id), ['gdelt:1']);
});

test('QA-02 a block page served with HTTP 200 does not erase cached reports or look healthy', async t => {
  const setTime = clock(t);
  const upstream = healthy();
  const { read } = publisherFeed(t, upstream);
  assert.equal(from(await read(), 'rbi').length, 1);
  upstream[RBI] = () => new Response('<html><head><title>Request rejected</title></head><body>Access denied</body></html>');
  setTime(NOW + 20 * minute);
  const later = await read();
  assert.deepEqual([status(later, 'rbi').status, from(later, 'rbi').length], ['STALE', 1]);
});

test('QA-03 a feed whose every item becomes unreadable is not reported as healthy and empty', async t => {
  const setTime = clock(t);
  const upstream = healthy();
  const { read } = publisherFeed(t, upstream);
  assert.equal(from(await read(), 'rbi').length, 1);
  upstream[RBI] = () => rss({ ...rbiItem, date: '28/12/2026 14:30' });
  setTime(NOW + 20 * minute);
  const rbi = status(await read(), 'rbi');
  assert.ok(rbi.status !== 'OK' || rbi.error, 'Expected a visible warning, received ' + JSON.stringify(rbi));
});

test('QA-04 a GDELT outage is offline for India even when the maritime relay answers', async t => {
  clock(t);
  const get = await serve(t, { ...healthy(), [GDELT]: down() });
  const incidents = await get<IncidentFeed>('/api/incidents');
  assert.equal(incidents.reports.length, 0);
  assert.equal((await get<RuthlessFeed>('/api/ruthless/feed')).news.status, 'OFFLINE');
  assert.equal(incidents.status, 'OFFLINE');
});

test('QA-06 official releases dated today in India survive the hours before UTC reaches that date', async t => {
  clock(t, Date.parse('2026-12-28T20:00:00Z')); // 01:30 on 29 December in India
  const get = await serve(t, { ...healthy(),
    [RBI]: () => rss({ ...rbiItem, date: 'Tue, 29 Dec 2026 00:45:00' }), [SEBI]: () => rss({ ...sebiItem, date: '29 Dec, 2026 +0530' }) });
  const feed = await get<RuthlessFeed>('/api/ruthless/feed');
  assert.deepEqual(feed.records.map(row => row.originGroup).sort(), ['indian-express', 'rbi', 'sebi', 'the-hindu']);
  // RUTHLESS refuses a record captured before its own report date.
  for (const row of feed.records.filter(row => row.originBasis === 'Issuing authority'))
    assert.deepEqual([row.reportedAt, row.recordedAt], ['2026-12-29', '2026-12-29']);
});

test('QA-07 the RUTHLESS feed says why a publisher or the incident index failed', async t => {
  clock(t);
  const get = await serve(t, { ...healthy(), [RBI]: down(503), [GDELT]: down() });
  const feed = await get<RuthlessFeed>('/api/ruthless/feed');
  assert.equal(feed.sources.find(source => source.id === 'rbi')?.status, 'OFFLINE');
  assert.match(feed.sources.find(source => source.id === 'rbi')?.error ?? '', /503/);
  assert.match(feed.news.error ?? '', /could not be retrieved/);
});

test('QA-08 the RUTHLESS feed separates a whole-country tag from a place match', async t => {
  clock(t);
  const get = await serve(t, { ...healthy(), [GDELT]: gdelt([[
    { id: '1', tag: 'IN', url: 'https://news.example.org/country', type: '1', place: 'India' },
    { id: '2', tag: 'IN', url: 'https://news.example.org/city', type: '4', place: 'Mumbai, Maharashtra, India' },
  ]]) });
  const { news } = await get<RuthlessFeed>('/api/ruthless/feed');
  assert.deepEqual(Object.fromEntries(news.reports.map(row => [row.id, row.precision])), { 'gdelt:1': 'area', 'gdelt:2': 'place' });
});

test('QA-09 an index outage keeps the last leads with their original batch time', async t => {
  const setTime = clock(t);
  const upstream = healthy();
  const read = createIncidentProvider(stub(upstream));
  const first = await read();
  assert.equal(first.reports.length, 1);
  upstream[GDELT] = down();
  setTime(NOW + 10 * minute);
  const later = await read();
  assert.notEqual(later.status, 'OK');
  assert.ok(later.error);
  assert.deepEqual([later.reports.length, later.latestBatch], [1, first.latestBatch]);
});

test('QA-10 comparison signs in a headline are quoted exactly', async t => {
  clock(t);
  const title = 'Test fixture: CPI <4% while growth >6%';
  const { read } = publisherFeed(t, { ...healthy(), [RBI]: () => rss({ ...rbiItem, title }) });
  assert.equal(from(await read(), 'rbi')[0].title, title);
});

test('QA-05 a report counts as sourced only from what its feed states', async t => {
  clock(t);
  const wire = 'Test fixture: port reopens after storm';
  const get = await serve(t, { ...healthy(),
    [HINDU]: () => rss({ ...hinduItem, title: wire, byline: 'PTI' }),
    [EXPRESS]: () => rss({ ...expressItem, title: wire, byline: 'Press Trust of India' },
      { ...expressItem, link: 'https://indianexpress.com/article/india/fixture-2/', byline: 'Fixture Reporter' },
      { ...expressItem, link: 'https://indianexpress.com/article/india/fixture-3/', byline: '' },
      // "Ani" is a given name here, not the agency.
      { ...expressItem, link: 'https://indianexpress.com/article/india/fixture-4/', byline: 'Ani Fixture' }) });
  const feed = await get<RuthlessFeed>('/api/ruthless/feed');
  const origin = Object.fromEntries(feed.records.map(row => [new URL(row.url).pathname.split('/').filter(Boolean).at(-1), [row.originBasis, row.originGroup]]));
  assert.deepEqual(origin['article1.ece'], ['Stated credit', 'pti']);
  assert.deepEqual(origin['fixture-1'], ['Stated credit', 'pti']);
  for (const name of ['fixture-2', 'fixture-3', 'fixture-4']) assert.deepEqual(origin[name], ['Not established', 'indian-express']);
  assert.deepEqual(origin['fixture.aspx'], ['Issuing authority', 'rbi']);
  // Both publishers keep their own name and link whatever the origin is.
  assert.deepEqual(feed.records.filter(row => row.title === wire).map(row => row.publisher).sort(), ['The Hindu · National', 'The Indian Express · India']);
  assert.match(feed.records.find(row => row.url.includes('fixture-2'))!.originNote, /Fixture Reporter/);
  assert.match(feed.records.find(row => row.url.includes('fixture-3'))!.originNote, /names no author/);
});

test('QA-11 HTML entities in summaries become characters without touching tags or comparisons', async t => {
  clock(t);
  const { read } = publisherFeed(t, { ...healthy(), [RBI]: () => rss({ ...rbiItem, title: 'R&D <b>notice</b>: a < b',
    summary: '<p>Rate&nbsp;5&#37; &ldquo;held&rdquo;</p><!-- note --> &unknown; &#x20b9;100' }) });
  const [record] = from(await read(), 'rbi');
  assert.equal(record.title, 'R&D notice : a < b');
  assert.equal(record.summary, 'Rate 5% “held” &unknown; ₹100');
});

test('QA-12 every excluded entry has a reason, and a long feed is kept past the old limit', async t => {
  clock(t);
  const many = Array.from({ length: 210 }, (_, i) => ({ ...expressItem, link: 'https://indianexpress.com/article/india/fixture-' + i + '/' }));
  const { read } = publisherFeed(t, { ...healthy(), [EXPRESS]: () => rss(...many, many[0], { ...expressItem, date: 'Mon, 07 Dec 2026 13:00:00 +0530' },
    { ...expressItem, date: 'not a date' }), [SEBI]: () => rss(sebiItem, { ...sebiItem, link: 'https://www.sebi.gov.in/enforcement/orders/fixture.html' }) });
  const feed = await read(), source = status(feed, 'indian-express');
  assert.equal(from(feed, 'indian-express').length, 200);
  assert.deepEqual(source.excluded, { outsideWindow: 1, unreadable: 1, notCovered: 0, duplicate: 1, overLimit: 10 });
  assert.equal(source.skipped, 13);
  assert.equal(status(feed, 'sebi').excluded?.notCovered, 1);
});

test('QA-13 the cause of a failure stays visible during the retry pause', async t => {
  const setTime = clock(t);
  const { read } = publisherFeed(t, { ...healthy(), [HINDU]: down(503) });
  await read();
  setTime(NOW + 30_000);
  assert.match(status(await read(), 'the-hindu').error ?? '', /503/);
});

test('QA-14 after two days without a publisher its last capture is still shown as stale', async t => {
  const setTime = clock(t);
  const upstream = healthy();
  const { read } = publisherFeed(t, upstream);
  await read();
  upstream[HINDU] = down(503);
  setTime(NOW + 48 * hour);
  const feed = await read(), source = status(feed, 'the-hindu');
  assert.deepEqual([source.status, source.retrievedAt, from(feed, 'the-hindu').length], ['STALE', new Date(NOW).toISOString(), 1]);
  setTime(NOW + 15 * 24 * hour);
  assert.deepEqual([from(await read(), 'the-hindu').length], [0], 'Nothing outlives the 14-day window');
});

test('QA-15 a newsroom time without a zone is kept as a date, not read in the local zone', async t => {
  clock(t);
  const { read } = publisherFeed(t, { ...healthy(), [HINDU]: () => rss({ ...hinduItem, date: 'Mon, 28 Dec 2026 09:00:00' }) });
  const [record] = from(await read(), 'the-hindu');
  assert.equal(record.publisherDate, '2026-12-28');
  assert.match(record.timestampNote ?? '', /time zone is not supplied/);
});

test('QA-16 a changed headline links to the earlier wording, through later captures too', async t => {
  const setTime = clock(t);
  const upstream = healthy();
  const get = await serve(t, upstream);
  const hindu = async () => (await get<RuthlessFeed>('/api/ruthless/feed')).records.find(row => row.originGroup === 'the-hindu')!;
  const first = await hindu();
  assert.equal(first.supersedesExternalRecordId, '');
  upstream[HINDU] = () => rss({ ...hinduItem, title: 'Test fixture: corrected national report' });
  setTime(NOW + 20 * minute);
  const corrected = await hindu();
  assert.equal(corrected.supersedesExternalRecordId, first.externalRecordId);
  assert.match(corrected.revisionNote, /changed this headline.*2026-12-28T10:07:00.000Z/);
  setTime(NOW + 40 * minute);
  assert.deepEqual([(await hindu()).supersedesExternalRecordId, (await hindu()).externalRecordId], [first.externalRecordId, corrected.externalRecordId]);
});

test('reports a publisher drops from a rolling feed stay for the window with their own capture time', async t => {
  const setTime = clock(t);
  const upstream = healthy();
  const { read } = publisherFeed(t, upstream);
  await read();
  const later = { ...hinduItem, title: 'Test fixture: later report', link: 'https://www.thehindu.com/news/national/fixture/article2.ece' };
  upstream[HINDU] = () => rss(later);
  setTime(NOW + 13 * hour);
  const feed = await read();
  const held = from(feed, 'the-hindu').find(record => record.title === hinduItem.title)!;
  assert.equal(from(feed, 'the-hindu').length, 2);
  assert.equal(held.retrievedAt, new Date(NOW).toISOString());
  assert.deepEqual([status(feed, 'the-hindu').count, status(feed, 'the-hindu').held], [2, 1]);
  setTime(NOW + 14 * 24 * hour);
  assert.ok(!from(await read(), 'the-hindu').some(record => record.title === hinduItem.title));
});
