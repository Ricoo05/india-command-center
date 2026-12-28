// Replays the approved samples in docs/pilot-examples.json against the real server.
import assert from 'node:assert/strict';
import test from 'node:test';
import {contentSha256} from '../backend/pilot-crypto.mjs';
import {rayRecords, samples, startPilot} from './support/pilot.mjs';

const EPOCH = '9c41d7e2', time = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/;
const done = new Set();

test('the server answers every approved sample as written', async t => {
  const pilot = await startPilot(t), {asha, ravi, meera} = pilot;
  const names = new Map([[asha.id, 'person-asha'], [ravi.id, 'person-ravi'], [meera.id, 'person-meera']]);
  let ids = new Map();

  // Random parts take the sample's values, so everything else can be compared exactly.
  function tidy(value) {
    if (Array.isArray(value)) return value.map(tidy);
    if (typeof value === 'string') {
      let text = value.replace(/\b(\d+)-[a-f0-9]{8}\b(?!-)/g, `$1-${EPOCH}`);
      for (const [from, to] of [...names, ...ids]) text = text.replaceAll(from, to);
      return text.replaceAll(`_${pilot.port}`, '_4291');
    }
    if (!value || typeof value !== 'object') return value;
    const result = Object.fromEntries(Object.entries(value).map(([key, item]) => [key, tidy(item)]));
    if (value.brief && value.evidence) {
      assert.equal(value.contentSha256, contentSha256(value), 'the fingerprint covers the content sent');
      result.contentSha256 = contentSha256(result);
    }
    return result;
  }
  function expect(name, reply, {ignore = [], shape = false} = {}) {
    const sample = samples[name];
    assert.ok(sample, name); done.add(name);
    assert.equal(reply.status, sample.status, `${name}: ${reply.text}`);
    for (const [header, value] of Object.entries(sample.responseHeaders ?? {})) {
      const found = [reply.headers[header.toLowerCase()]].flat()[0];
      assert.ok(found, `${name} needs ${header}`);
      if (header === 'Set-Cookie') assert.equal(tidy(found).replace(/=[\w-]{43};/, '=<new random value>;'), value, name);
      else if (!shape) assert.equal(tidy(found), value, `${name} ${header}`);
    }
    if (!sample.responseHeaders?.ETag) assert.equal(reply.headers.etag, undefined, `${name} has no ETag`);
    const loose = (value, key) => Array.isArray(value) ? value.map(item => loose(item)) : value && typeof value === 'object' ?
      Object.fromEntries(Object.entries(value).map(([name_, item]) => [name_, ignore.includes(name_) ? (item === null ? null : 'any') : loose(item, name_)]).sort(([a], [b]) => a < b ? -1 : 1)) : value;
    const keys = value => Array.isArray(value) ? value.slice(0, 1).map(keys) : value && typeof value === 'object' ? Object.fromEntries(Object.keys(value).sort().map(key => [key, keys(value[key])])) : 'value';
    const actual = reply.body === undefined ? reply.text : reply.body;
    if (shape) assert.deepEqual(keys(actual), keys(sample.response), name);
    else assert.deepEqual(loose(tidy(actual)), loose(sample.response), name);
    return reply.body?.case;
  }
  const ask = (session, name, path, {version, body = samples[name].request.body} = {}) => session.send(samples[name].request.method, path, {body, version});
  const when = {ignore:['createdAt', 'lastSignInAt', 'idleExpiresAt', 'expiresAt']};

  // Session
  const visitor = pilot.browser();
  expect('session.signed-out', await visitor.send('GET', '/session'));
  expect('session.analyst', await asha.send('GET', '/session'));
  expect('session.reviewer', await ravi.send('GET', '/session'));
  expect('session.admin', await meera.send('GET', '/session'));
  expect('session.sign-in', await pilot.browser().signIn('asha'));
  expect('session.sign-in-failed', await visitor.signIn('asha', 'wrong'));
  for (let i = 0; i < 5; i++) await visitor.signIn('nobody-here', 'wrong');
  expect('session.too-many-attempts', await visitor.signIn('nobody-here', 'wrong'));
  expect('cases.empty', await asha.send('GET', '/cases'));
  expect('people.list', await meera.send('GET', '/people'), when);
  expect('people.username-taken', await meera.send('POST', '/people', {body:samples['people.username-taken'].request.body}));
  expect('people.last-admin', await meera.send('PATCH', `/people/${meera.id}`, {body:{active:false}}));

  // The training case, minute by minute as in the samples.
  async function trainingCase(until) {
    const steps = ['create', 'file', 'correct', 'member', 'brief', 'submit'];
    pilot.at('10:05'); let reply = await ask(asha, 'case.create', '/cases'), item = reply.body.case;
    ids = new Map([[item.id, 'case-7f3a91c2d4e5']]); expect('case.create', reply);
    const path = `/cases/${item.id}`, run = async (minute, session, name, end) => { pilot.at(minute); const got = await ask(session, name, path + end, {version:item.version}); item = {...item, ...(got.body.case ?? got.body)}; return got; };
    for (const step of steps.slice(1, steps.indexOf(until) + 1)) {
      if (step === 'file') {
        expect('evidence.wrong-case-kind', await ask(asha, 'evidence.wrong-case-kind', path + '/evidence/ray', {version:item.version}));
        expect('evidence.from-file', await run('10:06', asha, 'evidence.from-file', '/evidence/file'));
        expect('evidence.repeated', await run('10:07', asha, 'evidence.repeated', '/evidence/file'));
        expect('evidence.id-reused', await ask(asha, 'evidence.id-reused', path + '/evidence/file', {version:item.version}));
      }
      if (step === 'correct') {
        expect('evidence.correct', await run('10:09', asha, 'evidence.correct', '/evidence/ev-2/corrections'));
        expect('case.submit-incomplete', await ask(asha, 'case.submit-incomplete', path + '/submit', {version:item.version}));
      }
      if (step === 'member') expect('members.add', await run('10:10', meera, 'members.add', `/members/${ravi.id}`));
      if (step === 'brief') {
        const before = item.version;
        expect('brief.save', await run('10:14', asha, 'brief.save', '/brief'));
        expect('case.draft', await asha.send('GET', path));
        expect('problem.version-conflict', await ask(asha, 'problem.version-conflict', path + '/brief', {version:before}));
        expect('problem.version-missing', await ask(asha, 'problem.version-missing', path + '/brief'));
      }
      if (step === 'submit') { const got = await run('10:15', asha, 'case.submit', '/submit'); ids.set(item.submission.id, 'sub-51d0c7'); expect('case.submit', got); }
    }
    return {path, run, item:() => item, sent:() => ({submissionId:item.submission.id, decision:'approve', feedback:'', sourcesConsidered:true})};
  }

  // Sent back, corrected, approved and reopened.
  const main = await trainingCase('submit');
  expect('case.in-review.analyst', await asha.send('GET', main.path));
  expect('case.in-review.reviewer', await ravi.send('GET', main.path));
  expect('case.admin-view', await meera.send('GET', main.path));
  expect('problem.state-conflict', await ask(asha, 'problem.state-conflict', main.path + '/brief', {version:main.item().version}));
  expect('problem.forbidden', await asha.send('POST', main.path + '/reviews', {version:main.item().version, body:main.sent()}));
  expect('review.feedback-missing', await ravi.send('POST', main.path + '/reviews', {version:main.item().version, body:{...main.sent(), decision:'request_changes'}}));
  pilot.at('10:20');
  const changes = {...samples['review.request-changes'].request.body, submissionId:main.item().submission.id};
  const back = expect('review.request-changes', await ravi.send('POST', main.path + '/reviews', {version:main.item().version, body:changes}));
  expect('case.changes-requested', await asha.send('GET', main.path));
  expect('case.submit-unchanged', await asha.send('POST', main.path + '/submit', {version:back.version}));
  pilot.at('10:28');
  const again = (await asha.send('PUT', main.path + '/brief', {version:back.version, body:samples['case.approved'].response.case.brief})).body.case;
  pilot.at('10:29');
  const second = (await asha.send('POST', main.path + '/submit', {version:again.version})).body.case; ids.set(second.submission.id, 'sub-e3a48b');
  pilot.at('10:31');
  const approved = expect('review.approve', await ravi.send('POST', main.path + '/reviews', {version:second.version, body:{...main.sent(), submissionId:second.submission.id}}));
  expect('case.approved', await asha.send('GET', main.path));
  expect('activity.case', await asha.send('GET', main.path + '/activity'), {ignore:['seq']});
  expect('revisions.list', await asha.send('GET', main.path + '/revisions'), {ignore:['contentSha256']});
  expect('revisions.open', await asha.send('GET', main.path + '/revisions/4'));
  pilot.at('10:40');
  expect('case.reopen', await asha.send('POST', main.path + '/reopen', {version:approved.version, body:{reason:'A new fictional report arrived.'}}));

  // Withdrawn and submitted again with the same content. The first approval arrives late.
  const cycle = await trainingCase('submit'), first = {version:cycle.item().version, body:cycle.sent()};
  expect('case.withdraw', await cycle.run('10:16', asha, 'case.withdraw', '/withdraw'));
  expect('export.withdrawn-refused', await asha.send('GET', cycle.path + '/export?revision=4&format=json'));
  expect('export.withdrawn-working-copy', await asha.send('GET', cycle.path + '/export?revision=4&format=json&working=true'));
  const resubmitted = await cycle.run('10:17', asha, 'case.resubmit', '/submit'); ids.set(cycle.item().submission.id, 'sub-b90f26');
  expect('case.resubmit', resubmitted);
  expect('review.stale-after-resubmit', await ravi.send('POST', cycle.path + '/reviews', first));

  // Access changes while an approval is on its way.
  const kiran = await pilot.add('kiran', 'Kiran (training reviewer)', 'reviewer'); names.set(kiran.id, 'person-kiran');
  const access = await trainingCase('submit'), late = {version:access.item().version, body:access.sent()};
  pilot.at('10:18'); await meera.send('PUT', `${access.path}/members/${kiran.id}`);
  expect('review.stale-after-member-change', await ravi.send('POST', access.path + '/reviews', late));
  const removed = await trainingCase('submit'), lost = {version:removed.item().version, body:removed.sent()};
  expect('members.remove', await meera.send('DELETE', `${removed.path}/members/${ravi.id}`));
  expect('problem.access-removed', await ravi.send('POST', removed.path + '/reviews', lost));

  // Ray intake and exports.
  const [r1, r2, r3] = rayRecords;
  pilot.feed = async () => ({records:[r1, r2, r3]});
  pilot.at('11:00');
  // Everyone has been idle for longer than a session lasts.
  assert.equal((await meera.send('GET', '/people')).body.error, 'session_ended');
  for (const [session, username] of [[asha, 'asha'], [ravi, 'ravi'], [meera, 'meera']]) await session.signIn(username);
  const start = (await asha.send('POST', '/cases', {body:{title:'Fixture only: Example Junction', question:'What do the made-up reports support about the pause?', training:false}})).body.case;
  ids = new Map([[start.id, 'case-2b8d60e9f1a7']]);
  const path = `/cases/${start.id}`; let version = start.version;
  const next = reply => { version = (reply.body.case ?? reply.body).version ?? version; return reply; };
  pilot.at('11:01'); next(await meera.send('PUT', `${path}/members/${ravi.id}`));
  const works = pilot.feed; pilot.feed = async () => { throw Error('down'); };
  expect('evidence.ray-unavailable', await ask(asha, 'evidence.ray-unavailable', path + '/evidence/ray', {version}));
  pilot.feed = works;
  pilot.at('11:02'); expect('evidence.from-ray', next(await ask(asha, 'evidence.from-ray', path + '/evidence/ray', {version})));
  pilot.at('11:03'); pilot.feed = async () => ({records:[r1, r2, r3].map(row => ({...row, accessNote:row.accessNote.replace(/Retrieved .*/, 'Retrieved 2026-12-28T11:03:00.000Z.')}))});
  expect('evidence.from-ray-repeated', next(await ask(asha, 'evidence.from-ray-repeated', path + '/evidence/ray', {version})));
  pilot.feed = works;
  pilot.at('11:05'); expect('evidence.from-ray-partial', next(await ask(asha, 'evidence.from-ray-partial', path + '/evidence/ray', {version})));
  const final = samples['export.approved-json'].response, fix = final.evidence[2].corrections[0];
  pilot.at('11:07'); next(await asha.send('POST', path + '/evidence/ev-3/corrections', {version, body:{originGroup:fix.to.group, originBasis:fix.to.basis, originNote:fix.to.note, reason:fix.reason}}));
  pilot.at('11:12'); next(await asha.send('PUT', path + '/brief', {version, body:final.brief}));
  pilot.at('11:13'); const sent = next(await asha.send('POST', path + '/submit', {version})).body.case; ids.set(sent.submission.id, 'sub-07ce91');
  pilot.at('11:20'); next(await ravi.send('POST', path + '/reviews', {version, body:{submissionId:sent.submission.id, decision:'approve', feedback:'', sourcesConsidered:true}}));
  pilot.at('11:22');
  expect('export.approved-json', await asha.send('GET', path + '/export?revision=5&format=json'));
  const file = await asha.send('GET', path + '/export?revision=5&format=markdown'); done.add('export.approved-markdown');
  assert.equal(file.headers['content-disposition'].replace(start.id, 'case-2b8d60e9f1a7'), samples['export.approved-markdown'].responseHeaders['Content-Disposition']);
  assert.equal(file.headers['content-type'], 'text/markdown; charset=utf-8');
  const print = text => tidy(text).replace(/Content SHA-256: \w+/, 'Content SHA-256: any');
  assert.equal(print(file.text), print(samples['export.approved-markdown'].response), 'the Markdown file is exactly the sample');
  expect('cases.list', await asha.send('GET', '/cases'), {shape:true});
  expect('activity.admin', await meera.send('GET', '/activity?limit=2'), {shape:true});

  // Refusals
  expect('problem.signed-out', await visitor.send('GET', path));
  expect('problem.signed-out-export', await visitor.send('GET', path + '/export?revision=5&format=json'));
  expect('problem.not-found', await asha.send('GET', '/cases/case-000000000000'));
  expect('problem.cross-origin-write', await ravi.send('POST', main.path + '/reviews', {version, body:late.body, headers:{Origin:'http://127.0.0.1:4181', 'Sec-Fetch-Site':'cross-site'}}));
  expect('problem.cross-origin-read', await asha.send('GET', path + '/export?revision=5&format=json', {headers:{'Sec-Fetch-Site':'cross-site'}}));
  expect('problem.wrong-host', await asha.send('GET', '/session', {headers:{Host:`127.0.0.1:${pilot.port}`}}));

  // People
  const dev = await pilot.add('dev', 'Dev (training analyst)', 'analyst');
  const mixed = await trainingCase('brief');
  await meera.send('PUT', `${mixed.path}/members/${dev.id}`);
  const open = (await dev.send('GET', mixed.path)).body.case;
  const edited = (await dev.send('PUT', mixed.path + '/brief', {version:open.version, body:{...open.brief, judgment:'Edited by Dev.'}})).body.case;
  const review = (await asha.send('POST', mixed.path + '/submit', {version:edited.version})).body.case;
  await meera.send('PATCH', `/people/${dev.id}`, {body:{role:'reviewer'}});
  await dev.signIn('dev');
  expect('cases.list-own-work', await dev.send('GET', '/cases'), {shape:true});
  assert.equal((await dev.send('GET', '/cases')).body.cases[0].reviewBlocked, 'own_work');
  expect('problem.own-work', await dev.send('POST', mixed.path + '/reviews', {version:review.version, body:{submissionId:review.submission.id, decision:'approve', feedback:'', sourcesConsidered:true}}));

  const secret = {ignore:['createdAt', 'lastSignInAt', 'temporaryPassword']};
  expect('people.create', await meera.send('POST', '/people', {body:{username:'newer', name:'New person', role:'reviewer'}}), {shape:true});
  const stopped = {version:access.item().version, body:access.sent()};
  expect('people.revoke', await meera.send('PATCH', `/people/${ravi.id}`, {body:{active:false}}), secret);
  expect('problem.session-ended', await ravi.send('POST', access.path + '/reviews', stopped));
  const enabled = await meera.send('PATCH', `/people/${ravi.id}`, {body:{active:true}});
  expect('people.enable', enabled, secret);
  const reset = await meera.send('POST', `/people/${ravi.id}/password`);
  expect('people.reset-password', reset, secret);
  const fresh = await meera.send('POST', `/people/${asha.id}/password`);
  expect('session.first-sign-in', await asha.signIn('asha', fresh.body.temporaryPassword), when);
  expect('problem.password-change-required', await asha.send('GET', '/cases'));
  expect('session.change-password', await asha.send('POST', '/password', {body:{currentPassword:fresh.body.temporaryPassword, newPassword:'another test-only password'}}), when);
  expect('session.sign-out', await asha.send('DELETE', '/session'));
  assert.deepEqual(pilot.reports, [], 'nothing failed unexpectedly');
  pilot.store.close();
  expect('problem.unavailable', await meera.send('GET', '/cases'));

  // The desktop server gives the first, and a restore the second. Both have their own tests.
  assert.deepEqual(Object.keys(samples).filter(name => !done.has(name)), ['session.not-offered', 'people.after-restore']);
  assert.ok(time.test(final.exportedAt));
});
