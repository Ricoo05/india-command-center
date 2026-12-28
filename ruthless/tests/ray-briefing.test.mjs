import test from 'node:test';
import assert from 'node:assert/strict';
import {buildRayBriefing} from '../collection/ray-briefing.mjs';
import {formatRayHealth, prepareRayFeed} from '../collection/ray-feed.mjs';

test('India handoff keeps usable evidence and counts rejected rows by reason', () => {
  function passage(index, changes = {}) {
    return {
      externalRecordId:'ray-' + String(index).padStart(40,'0'), assessmentId:'public-safety-research',
      title:'Public bulletin', publisher:'Reserve Bank of India', originGroup:'rbi',
      url:'https://www.rbi.org.in/bulletin/' + index, reportedAt:'2026-11-09', recordedAt:'2026-11-10',
      language:'Unconfirmed', locator:'Ray · normalized publisher feed headline', accessNote:'Public feed.',
      excerpt:'Public bulletin', synthetic:false, supersedesExternalRecordId:'', revisionNote:'', ...changes,
    };
  }
  const [usable, wrongHost, brokenDate, duplicate, missingLink, wrongRole, ambiguousLink, unexpectedField] = [
    passage(1), passage(2, {url:'https://other-rbi.org.in/bulletin'}), passage(3, {recordedAt:'2026-11-08'}),
    passage(4), passage(5), passage(6), passage(7), passage(8, {unexpected:true}),
  ];
  const link = (row, primary = true) => ({key:row.externalRecordId, id:'f'.repeat(24), primary});
  const original = {
    format:'omnis-ray-feed-v1', scope:'india', omitted:2, sources:[{id:'rbi'}, {id:'bbc'}],
    records:[usable, wrongHost, brokenDate, duplicate, duplicate, missingLink, wrongRole, ambiguousLink, unexpectedField],
    links:[link(usable), link(wrongHost), link(brokenDate), link(duplicate), link(wrongRole, false),
      link(ambiguousLink), link(ambiguousLink), link(unexpectedField)],
    news:{status:'OK', reports:[{countryCode:'IN'}]},
  };
  const feed = prepareRayFeed(original);
  assert.deepEqual(feed.records, [{...usable, originBasis:'Issuing authority', originNote:'Official release from the issuing authority.'}]);
  assert.deepEqual(feed.links, [link(usable)]);
  assert.deepEqual(feed.sources, [{id:'rbi'}]);
  assert.equal(feed.omitted, 10);
  assert.deepEqual(feed.handoff, {received:9, accepted:1, omittedByRay:2, rejected:8,
    reasons:{publisher:1, record:2, duplicate:2, link:3}});
  const output = formatRayHealth(feed, buildRayBriefing(feed));
  assert.match(output, /Evidence handoff: 1 of 9 received records accepted/);
  assert.match(output, /omitted by Ray 2 \| rejected by RUTHLESS 8/);
  assert.throws(() => prepareRayFeed({...original, scope:'world'}), /Invalid India feed/);
  assert.throws(() => prepareRayFeed({...original, news:{reports:[{countryCode:'GB'}]}}), /Invalid India feed/);
});

test('source health keeps the last capture and explains stale coverage', () => {
  const feed = {retrievedAt:'2026-11-10T10:30:00.000Z', sources:[
    {id:'rbi',status:'STALE',count:4,skipped:2,retrievedAt:'2026-11-10T08:00:00.000Z',error:'Publisher returned HTTP 503\nRetry later'},
    {id:'sebi',status:'OK',count:0,skipped:0,retrievedAt:'2026-11-10T10:30:00.000Z'},
    {id:'unrecognized',status:'OK',count:99},
  ], news:{status:'OFFLINE',reports:[],error:'Index unavailable'}};
  const output = formatRayHealth(feed, {
    sourceCounts:{official:4,newsroom:0}, indexStatus:'OFFLINE',
  });
  assert.match(output,/rbi \| STALE \| retained 4 \| excluded 2 \| last successful capture 2026-11-10T08:00:00.000Z \| Publisher returned HTTP 503 Retry later/);
  assert.match(output,/sebi \| OK \| retained 0 \| excluded 0/);
  assert.match(output,/news index: OFFLINE \| 0 leads \| last indexed batch unavailable \| Index unavailable/);
  assert.doesNotMatch(output,/unrecognized/);
});

const headline = 'Reserve Bank announces revised digital lending rules';
const record = (number, originGroup, overrides = {}) => ({
  externalRecordId: 'ray-' + String(number).padStart(40, '0'),
  originGroup, publisher: originGroup, url: `https://example.org/${number}`,
  excerpt: headline, reportedAt: '2026-11-06', synthetic: false, ...overrides,
});
function briefing(records, {links = [], sources = []} = {}) {
  return buildRayBriefing({records, links, sources, news:{status:'PARTIAL'}});
}

test('linkage preserves source role, date precision and freshness on each citation', () => {
  const official = record(1, 'rbi');
  const coverage = record(2, 'the-hindu', {reportedAt:'2026-11-08'});
  const result = briefing([official, coverage], {
    links:[
      {key:official.externalRecordId, id:'a'.repeat(24), timeKind:'date', sourceTime:'2026-11-06'},
      {key:coverage.externalRecordId, timeKind:'updated', sourceTime:'2026-11-08T08:04:00.000Z'},
    ],
    sources:[
      {id:'rbi', status:'OK', retrievedAt:'2026-11-10T09:00:00.000Z'},
      {id:'the-hindu', status:'STALE', retrievedAt:'2026-11-08T11:00:00.000Z'},
    ],
  });
  assert.deepEqual(result.sourceCounts, {official:1, newsroom:1});
  assert.equal(result.indexStatus, 'PARTIAL');
  assert.equal(result.totalPairs, 1);
  assert.equal(result.repeatedCoverageLeads[0].daysApart, 2);
  const [news, release] = result.citations;
  assert.equal(news.sourceType, 'newsroom');
  assert.equal(news.feedStatus, 'STALE');
  assert.equal(news.feedRetrievedAt, '2026-11-08T11:00:00.000Z');
  assert.deepEqual(news.sourceTime, {kind:'updated',value:'2026-11-08T08:04:00.000Z'});
  assert.equal(release.sourceType, 'official');
  assert.equal(release.rayReportId, 'a'.repeat(24));
  assert.equal(release.url, official.url);
  assert.deepEqual(release.sourceTime, {kind:'date',value:'2026-11-06'});
});

test('linkage excludes same-publisher, same-URL, distant and unrelated coverage', () => {
  const official = record(1, 'rbi');
  for (const comparison of [
    record(2, 'rbi'),
    record(3, 'the-hindu', {url:official.url}),
    record(4, 'indian-express', {reportedAt:'2026-11-09'}),
    record(5, 'sebi', {excerpt:'Holiday trading calendar for December'}),
  ]) {
    const result = briefing([official, comparison]);
    assert.equal(result.totalPairs, 0);
    assert.equal(result.compared, 2);
  }
});

test('briefing excludes malformed, duplicate and synthetic evidence and bounds comparisons', () => {
  const valid = Array.from({length:810}, (_,i) => record(i + 1, 'the-hindu'));
  const result = briefing([
    ...valid, valid[0], record(811, 'rbi', {synthetic:true}),
    record(812, 'rbi', {reportedAt:'2026-02-30'}), record(813, 'outside-india'),
  ]);
  assert.equal(result.excluded, 4);
  assert.deepEqual(result.sourceCounts, {official:0, newsroom:810});
  assert.equal(result.compared, 800);
  assert.equal(result.totalPairs, 0);
  assert.deepEqual(result.citations, []);
});
