// Every report below is a TEST-ONLY fixture. None of it is evidence.
import test from 'node:test';
import assert from 'node:assert/strict';
import {buildRayBriefing} from '../collection/ray-briefing.mjs';
import {prepareRayFeed, rayFeed, rayReviewURL} from '../collection/ray-feed.mjs';
import {detectWarnings} from '../dist/detection-core.mjs';
import {parseRayBatch, stageRay} from '../dist/ray-command.mjs';
import {compareReports} from '../dist/report-links.mjs';
import {scanSignals} from '../dist/signals-core.mjs';
import {demoWorkspace, evidenceSummary, exportAssessment, incorporateDocument, parseWorkspace, reviewOrigin,
  serializeWorkspace, updateAssessment, validateWorkspace} from '../dist/threat-core.mjs';
import {warningReview} from '../dist/warning-core.mjs';

const at = '2026-12-28', assessmentId = 'training-crossborder';
const headline = 'Test fixture: bomb threat reported at rail station';
const recordId = number => 'ray-' + String(number).padStart(40, '0');
const passage = (number, publisher, changes = {}) => ({
  externalRecordId:recordId(number), assessmentId, title:headline, publisher,
  originGroup:'the-hindu', originBasis:'Not established', originNote:'The feed names no author or agency.',
  url:`https://www.thehindu.com/fixture/${number}`, reportedAt:at, recordedAt:at, language:'Unconfirmed',
  locator:'Ray · normalized publisher feed headline', accessNote:'Public feed. Retrieved 2026-12-28T04:00:00.000Z.',
  excerpt:`${headline} (${number})`, synthetic:false, supersedesExternalRecordId:'', revisionNote:'', ...changes,
});
const express = {originGroup:'indian-express', url:'https://indianexpress.com/fixture/2'};
const batch = (records, version = 2) => parseRayBatch(JSON.stringify({format:'ruthless-source-batch', version,
  sourceSystem:'omnis-ray-v1', label:'Test fixture', permissionNote:'Test fixture.', records}));
let batches = 0;
const stage = (workspace, records, version, day = at) => stageRay(workspace, batch(records, version), assessmentId, {
  batchId:'batch-' + ++batches, idForRecord:row => 'doc-' + Number(row.externalRecordId.slice(4)), at:day, accessAcknowledged:true});
const triage = workspace => scanSignals(workspace, {terms:'bomb', from:at, to:at, minGroups:2}).cases[0];
const detect = workspace => detectWarnings(workspace, {knownBy:at}).cases.find(item => item.assessmentId === assessmentId);
const credit = {originBasis:'Stated credit', originNote:'The article credits this agency.'};
const doc = (workspace, id) => workspace.documents.find(item => item.id === id);

test('one agency story from two publishers keeps both citations and counts once', () => {
  const pti = {...credit, originGroup:'pti'};
  const {workspace} = stage(demoWorkspace(), [passage(1, 'The Hindu', pti), passage(2, 'The Indian Express', {...express, ...pti})]);
  assert.deepEqual(workspace.documents.map(item => [item.publisher, new URL(item.url).hostname]),
    [['The Hindu', 'www.thehindu.com'], ['The Indian Express', 'indianexpress.com']]);
  const result = triage(workspace);
  assert.deepEqual([result.recordCount, result.sourceGroupCount, result.thresholdMet], [2, 1, false]);
  assert.equal(detect(workspace).warning, false);
  assert.equal(detect(workspace).originReviewNeeded, false);
  assert.match(compareReports(workspace, {from:at, to:at}).pairs[0].originComparison, /not independent/);
});

test('reports of unknown origin stay visible and never add up to corroboration', () => {
  const {workspace} = stage(demoWorkspace(), [passage(1, 'The Hindu'), passage(2, 'The Indian Express', express)]);
  const result = triage(workspace), found = detect(workspace);
  assert.deepEqual([result.recordCount, result.sourceGroupCount, result.unestablishedCount, result.thresholdMet], [2, 0, 2, false]);
  assert.equal(scanSignals(workspace, {terms:'bomb', from:at, to:at, minGroups:1}).cases[0].thresholdMet, true);
  assert.deepEqual([found.state, found.originReviewNeeded, found.unestablishedCount], ['Watch', true, 2]);
  assert.match(found.reason, /no established origin/);
  assert.match(compareReports(workspace, {from:at, to:at}).pairs[0].originComparison, /Origin not established/);
  const rules = warningReview(workspace, {from:at, to:at}).cases[0].rules;
  assert.equal(rules.find(rule => rule.code === 'unknown-origin').count, 2);
  // One known source plus any number of unknown ones is still one known source.
  assert.equal(triage(reviewOrigin(workspace, {kind:'document', id:'doc-1'}, {...credit, originGroup:'pti'}, at)).thresholdMet, false);
});

test('an analyst origin review updates the evidence, reopens the assessment and is recorded', () => {
  let {workspace} = stage(demoWorkspace(), [passage(1, 'The Hindu'), passage(2, 'The Indian Express', express)]);
  for (const id of ['doc-1', 'doc-2']) workspace = incorporateDocument(workspace, id, {id:id.replace('doc', 'ev'), statement:'A threat was reported.',
    claimState:'Reported', relation:'Supports', reviewNote:'Read the original.', accessAcknowledged:true}, at);
  assert.deepEqual([evidenceSummary(workspace, assessmentId).sourceGroups, evidenceSummary(workspace, assessmentId).unestablishedOrigin], [0, 2]);
  workspace = updateAssessment(workspace, assessmentId, {asOf:at, judgment:'A report exists.', gaps:'Cause unknown.', reviewNote:'Reviewed.',
    confidence:'Low', status:'Reviewed', citedEvidence:['ev-1', 'ev-2']}, at);
  assert.match(exportAssessment(workspace, assessmentId), /Origin not established: ev-1, ev-2/);
  workspace = reviewOrigin(workspace, {kind:'document', id:'doc-1'}, {...credit, originGroup:'PTI'}, at);
  workspace = reviewOrigin(workspace, {kind:'document', id:'doc-2'}, {originGroup:'indian-express', originBasis:'Analyst assigned', originNote:'Staff reporter at the scene.'}, at);
  assert.equal(workspace.assessments.find(item => item.id === assessmentId).status, 'Needs review');
  assert.deepEqual(workspace.evidence.filter(item => item.sourceDocumentId).map(item => item.originGroup), ['PTI', 'indian-express']);
  assert.match(workspace.history.at(-1).note, /Not established \(indian-express\) → Analyst assigned/);
  assert.equal(detect(workspace).state, 'Warning candidate');
  assert.equal(evidenceSummary(workspace, assessmentId).sourceGroups, 2);
  const brief = exportAssessment(workspace, assessmentId);
  assert.match(brief, /Origin: Stated credit — The article credits this agency\./);
  assert.match(brief, new RegExp('Import record: omnis-ray-v1 / ' + recordId(1)));
  assert.deepEqual(parseWorkspace(serializeWorkspace(workspace)), workspace);
  for (const key of ['originBasis', 'originNote']) {
    const forged = structuredClone(workspace);
    forged.evidence.find(item => item.id === 'ev-1')[key] = 'Issuing authority';
    assert.throws(() => validateWorkspace(forged), /must match its source document/);
  }
  assert.throws(() => reviewOrigin(workspace, {kind:'document', id:'doc-1'}, {...credit, originGroup:'pti', originNote:' '}, at), /Origin note/);
  assert.throws(() => reviewOrigin(workspace, {kind:'evidence', id:'ev-1'}, {...credit, originGroup:'pti'}, at), /Unknown source record/);
});

test('repeat imports add nothing and keep the reviewed origin, including records from older files', () => {
  const legacy = ({originBasis, originNote, ...row}) => row;
  let {workspace} = stage(demoWorkspace(), [legacy(passage(1, 'The Hindu'))], 1);
  assert.equal(doc(workspace, 'doc-1').originBasis, 'Not established');
  workspace = reviewOrigin(workspace, {kind:'document', id:'doc-1'}, {...credit, originGroup:'pti'}, at);
  const again = stage(workspace, [passage(1, 'The Hindu', {recordedAt:'2026-12-29', accessNote:'Public feed. Retrieved 2026-12-29T04:00:00.000Z.'})], 2, '2026-12-29');
  assert.deepEqual([again.added.length, again.skipped.length], [0, 1]);
  assert.equal(again.workspace, workspace);
  assert.throws(() => batch([legacy(passage(1, 'The Hindu'))], 2), /missing/);
  assert.throws(() => batch([passage(1, 'The Hindu')], 1), /Unexpected/);
  assert.throws(() => stage(workspace, [passage(1, 'The Hindu', {excerpt:'Different words, same identifier.'})]), /changed/);
});

test('a changed headline replaces the earlier wording, keeps its origin and reopens the assessment', () => {
  let {workspace} = stage(demoWorkspace(), [passage(1, 'The Hindu')]);
  workspace = reviewOrigin(workspace, {kind:'document', id:'doc-1'}, {...credit, originGroup:'pti'}, at);
  workspace = incorporateDocument(workspace, 'doc-1', {id:'ev-1', statement:'A threat was reported.', claimState:'Reported', relation:'Supports',
    reviewNote:'Read the original.', accessAcknowledged:true}, at);
  workspace = updateAssessment(workspace, assessmentId, {asOf:at, judgment:'A report exists.', gaps:'Cause unknown.', reviewNote:'Reviewed.',
    confidence:'Low', status:'Reviewed', citedEvidence:['ev-1']}, at);
  const corrected = passage(3, 'The Hindu', {url:'https://www.thehindu.com/fixture/1', excerpt:'Test fixture: bomb threat was a hoax',
    supersedesExternalRecordId:recordId(1), revisionNote:'The publisher changed this headline.'});
  const next = stage(workspace, [corrected]).workspace;
  assert.deepEqual([doc(next, 'doc-3').supersedesDocumentId, doc(next, 'doc-3').originGroup], ['doc-1', 'pti']);
  assert.equal(next.assessments.find(item => item.id === assessmentId).status, 'Needs review');
  assert.match(exportAssessment(next, assessmentId), /Corrected or replaced since citation: ev-1/);
  assert.equal(stage(next, [corrected]).added.length, 0);
  // Reviewing either wording updates both.
  const reviewed = reviewOrigin(next, {kind:'document', id:'doc-3'}, {...credit, originGroup:'ani'}, at);
  assert.deepEqual([doc(reviewed, 'doc-1').originGroup, reviewed.evidence.find(item => item.id === 'ev-1').originGroup], ['ani', 'ani']);
  assert.equal(doc(reviewOrigin(next, {kind:'document', id:'doc-1'}, {...credit, originGroup:'ani'}, at), 'doc-3').originGroup, 'ani');

  // Without the earlier wording the report still imports, and says so.
  const alone = stage(demoWorkspace(), [corrected]).workspace;
  assert.equal(doc(alone, 'doc-3').supersedesDocumentId, '');
  assert.match(doc(alone, 'doc-3').accessNote, /earlier wording is not in this assessment/);
  assert.equal(stage(alone, [corrected]).added.length, 0);
  assert.throws(() => batch([{...corrected, revisionNote:''}]), /original Ray/);
  assert.throws(() => batch([{...corrected, supersedesExternalRecordId:recordId(3)}]), /original Ray/);
});

test('version 8 workspaces gain an origin without inventing one', () => {
  const {workspace} = stage(demoWorkspace(), [passage(1, 'The Hindu'), passage(2, 'Reserve Bank of India',
    {originGroup:'rbi', originBasis:'Issuing authority', url:'https://www.rbi.org.in/fixture'})]);
  const old = structuredClone({...workspace, version:8});
  for (const row of [...old.documents, ...old.evidence]) { delete row.originBasis; delete row.originNote; }
  const restored = parseWorkspace(JSON.stringify(old));
  assert.equal(restored.version, 9);
  assert.deepEqual(restored.documents.map(item => item.originBasis), ['Not established', 'Issuing authority']);
  assert.ok(restored.evidence.every(item => item.originBasis === 'Analyst assigned'));
  assert.throws(() => validateWorkspace({...old, version:9}), /origin basis/);
});

test('feed version 2 identifies the publisher separately from an agency origin', () => {
  const rows = [passage(1, 'The Hindu', {...credit, originGroup:'pti', excerpt:headline}),
    passage(2, 'The Indian Express', {...express, ...credit, originGroup:'PTI', excerpt:headline}), passage(4, 'The Hindu'),
    passage(5, 'The Hindu', {url:'https://example.org/fixture'})];
  const link = (row, publisherId) => ({key:row.externalRecordId, id:'a'.repeat(24), publisherId, primary:false});
  const feed = prepareRayFeed({format:'omnis-ray-feed-v2', scope:'india', omitted:0, records:rows,
    links:[link(rows[0], 'the-hindu'), link(rows[1], 'indian-express'), link(rows[3], 'the-hindu')],
    sources:[{id:'the-hindu', status:'OK'}, {id:'indian-express', status:'OK'}], news:{status:'OK', reports:[]}});
  assert.deepEqual(feed.records, rows.slice(0, 2));
  assert.deepEqual(feed.handoff.reasons, {publisher:1, record:0, duplicate:0, link:1});
  const briefing = buildRayBriefing(feed);
  assert.equal(briefing.repeatedCoverageLeads[0].sharedOrigin, 'pti');
  assert.deepEqual(briefing.citations.map(item => item.publisherId).sort(), ['indian-express', 'the-hindu']);
});

test('the return link opens only reports from Ray\'s India publishers', async () => {
  assert.match(rayReviewURL('https://www.thehindu.com/fixture/1', 4999), /^http:\/\/127\.0\.0\.1:4999\/#review=[a-f0-9]{24}$/);
  for (const bad of ['https://example.org/', 'https://notthehindu.com/', 'http://www.thehindu.com/', 'javascript:alert(1)', null])
    assert.throws(() => rayReviewURL(bad, 4999));
  const request = async url => {
    let status, headers;
    const handled = await rayFeed({method:'GET', url, headers:{}}, {writeHead(code, values) { status = code; headers = values; }, end() {}}, '');
    return {handled, status, location:headers?.Location};
  };
  assert.equal((await request('/open-in-ray?source=' + encodeURIComponent('https://www.thehindu.com/fixture/1'))).status, 302);
  assert.deepEqual(await request('/open-in-ray?source=' + encodeURIComponent('https://example.org/')), {handled:true, status:404, location:undefined});
});
