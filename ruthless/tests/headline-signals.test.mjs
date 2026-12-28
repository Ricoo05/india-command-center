// Every headline below is an authored TEST-ONLY fixture. None of it is evidence.
import test from 'node:test';
import assert from 'node:assert/strict';
import {interval, scoreHeadlines} from '../scripts/evaluate-headlines.mjs';
import {detectWarnings} from '../dist/detection-core.mjs';
import {HEADLINE_RULES, headlineSignals, needsEarlyReview} from '../dist/headline-signals.mjs';
import {stageRay} from '../dist/ray-command.mjs';
import {demoWorkspace, reviewOrigin} from '../dist/threat-core.mjs';

test('headlines that state an event are picked with the exact matching words', () => {
  const expected = {
    'Two killed in firing at fixture market':['violence', 'hazard'], 'Fixture tankers hit off the coast, crew safe':['warning'],
    'Explosion at fixture mine traps workers':['explosive'], 'Drone spotted over fixture airport':['aerial'],
    'Fixture district under curfew after clashes':['unrest'], 'Heavy snowfall cuts power in fixture valley':['hazard'],
    'Cyberattack takes fixture bank offline':['cyber'], 'Security up at fixture border crossing':['security'],
    'Union warns of statewide agitation in fixture state':['unrest'],
  };
  for (const [headline, codes] of Object.entries(expected)) {
    const {signals} = headlineSignals(headline);
    assert.deepEqual(signals.map(signal => signal.code), codes, headline);
    for (const signal of signals) assert.equal(headline.slice(signal.start, signal.end), signal.quote);
    assert.equal(needsEarlyReview(headline), true, headline);
  }
  assert.equal(new Set(HEADLINE_RULES.map(rule => rule.code)).size, HEADLINE_RULES.length);
});

test('politics, figures of speech and follow-up stories do not raise an alert', () => {
  for (const headline of ['Fixture leader attacks rival party over budget', 'Fixture minister under fire for remarks', 'Actor recovers after heart attack',
    'Fixture party and ally clash over seat change', 'Fixture team keeps up strike rate', 'Fixture president dies following collapse at shrine'])
    assert.equal(needsEarlyReview(headline), false, headline);
  const followUp = headlineSignals('Fixture market blast: main accused gets bail').signals;
  assert.deepEqual(followUp.map(signal => [signal.code, signal.polarity]), [['explosive', 'Context only']]);
  assert.match(followUp[0].polarityReason, /Follow-up wording/);
  assert.throws(() => headlineSignals('x'.repeat(4001)), /bounded/);
});

test('Ray headlines reach the warning console, which waits for established origins', () => {
  const at = '2026-12-28', id = 'training-crossborder';
  const row = (number, publisher, originGroup, host) => ({externalRecordId:'ray-' + String(number).padStart(40, '0'), assessmentId:id,
    title:`Two killed in firing at fixture market ${number}`, excerpt:`Two killed in firing at fixture market ${number}`, publisher, originGroup,
    originBasis:'Not established', originNote:'The feed names no author or agency.', url:`https://${host}/fixture/${number}`, reportedAt:at, recordedAt:at,
    language:'Unconfirmed', locator:'Ray headline', accessNote:'Test fixture.', synthetic:false, supersedesExternalRecordId:'', revisionNote:''});
  let {workspace} = stageRay(demoWorkspace(), {format:'ruthless-source-batch', version:2, sourceSystem:'omnis-ray-v1', label:'Fixture', permissionNote:'Fixture.',
    records:[row(1, 'The Hindu', 'the-hindu', 'www.thehindu.com'), row(2, 'The Indian Express', 'indian-express', 'indianexpress.com')]},
  id, {batchId:'batch-1', idForRecord:item => 'doc-' + Number(item.externalRecordId.slice(4)), at, accessAcknowledged:true});
  const found = () => detectWarnings(workspace, {knownBy:at}).cases.find(item => item.assessmentId === id);
  assert.deepEqual([found().state, found().originReviewNeeded, found().positiveCount], ['Watch', true, 2]);
  for (const [document, originGroup] of [['doc-1', 'police statement'], ['doc-2', 'hospital statement']])
    workspace = reviewOrigin(workspace, {kind:'document', id:document}, {originGroup, originBasis:'Analyst assigned', originNote:'Named in the article.'}, at);
  assert.equal(found().state, 'Warning candidate');
});

test('scoring counts misses, false alerts and headlines that left the feed', () => {
  const headlines = new Map([['a', 'Blast at fixture depot'], ['b', 'Fixture depot staff missing safety gear'], ['c', 'Blast from fixture past'], ['d', 'Curfew in fixture town']]);
  const score = scoreHeadlines(headlines, {a:true, b:true, c:false, d:false, gone:true});
  assert.deepEqual(score, {labelled:4, notInFeed:1, needReview:2, alerts:2, found:1, missed:['b'], falseAlerts:['d']});
  assert.throws(() => scoreHeadlines(headlines, {a:null}), /true or false/);
  assert.equal(interval(0, 0), null);
  const [low, high] = interval(9, 17);
  assert.ok(low > .3 && low < .32 && high > .73 && high < .75);
});
