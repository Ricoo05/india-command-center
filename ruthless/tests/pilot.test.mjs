import assert from 'node:assert/strict';
import {cpSync, mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import test from 'node:test';
import {createPilotAssets} from '../backend/pilot-static.mjs';
import * as page from '../dist/pilot/pilot-core.mjs';
import {MAX_BYTES} from '../dist/threat-core.mjs';
import {serveFrontend} from '../backend/static.mjs';
import {createCollectionServer} from '../collection/local-service.mjs';
import {brief, caseAt, passwordFor, rayRecords, samples, startPilot, training} from './support/pilot.mjs';

const approve = item => ({submissionId:item.submission.id, decision:'approve', feedback:'', sourcesConsidered:true});
const refused = (reply, status, code) => { assert.equal(reply.status, status, reply.text); assert.equal(reply.body.error, code); return reply; };
const good = reply => { assert.ok(reply.status < 300, reply.text); return reply.body.case ?? reply.body; };
const minutes = (pilot, count) => { pilot.time += count * 60_000; };

// Every request in the contract, with a body that would work for the right person.
const requests = item => [
  ['GET', '/cases', 'analyst reviewer admin'], ['GET', '/ray/feed', 'analyst'], ['POST', '/cases', 'analyst', {title:'T', question:'Q', training:true}],
  ['GET', item.path, 'analyst reviewer admin'], ['PUT', item.path + '/brief', 'analyst', brief], ['POST', item.path + '/evidence/file', 'analyst', {acknowledged:true, batch:training()}],
  ['POST', item.path + '/evidence/ray', 'analyst', {acknowledged:true, recordIds:[rayRecords[0].externalRecordId]}],
  ['POST', item.path + '/evidence/ev-1/corrections', 'analyst', {originGroup:'g', originBasis:'Analyst assigned', originNote:'', reason:'r'}],
  ['POST', item.path + '/submit', 'analyst', {}], ['POST', item.path + '/withdraw', 'analyst', {}],
  ['POST', item.path + '/reviews', 'reviewer', {submissionId:'sub-0', decision:'approve', feedback:'', sourcesConsidered:true}],
  ['POST', item.path + '/reopen', 'analyst reviewer', {reason:'r'}], ['GET', item.path + '/revisions', 'analyst reviewer'], ['GET', item.path + '/revisions/1', 'analyst reviewer'],
  ['GET', item.path + '/activity', 'analyst reviewer admin'], ['GET', item.path + '/export?revision=1&format=json&working=true', 'analyst reviewer'],
  ['GET', '/people', 'admin'], ['POST', '/people', 'admin', {username:'x', name:'n', role:'analyst'}], ['PATCH', '/people/person-0', 'admin', {active:false}],
  ['POST', '/people/person-0/password', 'admin', {}], ['PUT', item.path + '/members/person-0', 'admin', {}], ['DELETE', item.path + '/members/person-0', 'admin', {}], ['GET', '/activity', 'admin'],
];
const stored = file => { const db = new DatabaseSync(file, {readOnly:true}); const tables = db.prepare("SELECT name FROM sqlite_schema WHERE type='table'").all(); const all = tables.map(row => db.prepare(`SELECT * FROM ${row.name}`).all()); db.close(); return JSON.stringify(all); };

test('every request needs a session, the right role and access to the case', async t => {
  const pilot = await startPilot(t), item = await caseAt(pilot, 'draft'), before = stored(pilot.file);
  const outsider = await pilot.add('omar', 'Omar', 'analyst'), visitor = pilot.browser(), used = new Set();
  for (const [method, path, roles, body] of requests(item)) {
    used.add(method + path);
    const nobody = refused(await visitor.send(method, path, {body, version:item.version}), 401, 'signed_out');
    assert.equal(nobody.headers['cache-control'], 'no-store');
    for (const [role, session] of [['analyst', pilot.asha], ['reviewer', pilot.ravi], ['admin', pilot.meera]]) if (!roles.includes(role)) {
      const reply = refused(await session.send(method, path, {body, version:item.version}), 403, 'forbidden');
      assert.equal(reply.headers['cache-control'], 'no-store');
    }
    if (path.startsWith(item.path) && roles.includes('analyst')) refused(await outsider.send(method, path, {body, version:item.version}), 404, 'case_not_found');
  }
  assert.equal(used.size, 23);
  assert.equal(good(await pilot.asha.send('GET', item.path)).version, item.version, 'no refused request changed the case');
  assert.notEqual(stored(pilot.file), before);

  // Someone who had access, and lost it, is told so for every request.
  good(await pilot.meera.send('PUT', `${item.path}/members/${outsider.id}`));
  good(await outsider.send('GET', item.path));
  good(await pilot.meera.send('DELETE', `${item.path}/members/${outsider.id}`));
  for (const [method, path, roles, body] of requests(item)) if (path.startsWith(item.path) && roles.includes('analyst'))
    refused(await outsider.send(method, path, {body, version:item.version}), 403, 'access_removed');
  assert.deepEqual(good(await outsider.send('GET', '/cases')).cases, []);
  const denied = good(await pilot.meera.send('GET', '/activity?limit=100')).events.filter(event => event.action === 'access.denied');
  assert.ok(denied.some(event => event.by.name === 'Omar' && event.caseId === item.id && event.revision === item.revision));
  assert.ok(!good(await pilot.asha.send('GET', item.path + '/activity')).events.some(event => event.action === 'access.denied'), 'only an admin sees refusals');
});

test('only the pilot page itself can use the API', async t => {
  const pilot = await startPilot(t), item = await caseAt(pilot, 'in_review'), path = item.path + '/reviews', page = `http://${pilot.host}`;
  const post = headers => pilot.ravi.send('POST', path, {version:item.version, body:approve(item), headers});
  for (const headers of [{Origin:null}, {Origin:'null'}, {Origin:`http://127.0.0.1:${pilot.port}`}, {Origin:'http://pilot.localhost'}, {Origin:`https://${pilot.host}`}, {Origin:`http://evil.${pilot.host}`},
    {'X-Ruthless-Pilot':null}, {'X-Ruthless-Pilot':'yes'}, {'Sec-Fetch-Site':'same-site'}, {'Sec-Fetch-Site':'cross-site'}, {Host:`127.0.0.1:${pilot.port}`}, {Host:`localhost:${pilot.port}`}, {Host:'pilot.localhost'}, {Host:`evil.example:${pilot.port}`}])
    refused(await post(headers), 403, 'origin_rejected');
  for (const headers of [{'Sec-Fetch-Site':'same-site'}, {'Sec-Fetch-Site':'cross-site'}, {Origin:'http://127.0.0.1:4181'}, {Host:`127.0.0.1:${pilot.port}`}])
    refused(await pilot.asha.send('GET', '/cases', {headers}), 403, 'origin_rejected');
  const preflight = await pilot.request('OPTIONS', '/api/pilot/cases', {headers:{Origin:'http://127.0.0.1:4181', 'Access-Control-Request-Method':'POST'}});
  assert.equal(preflight.status, 403);
  for (const reply of [preflight, await pilot.asha.send('GET', '/cases')]) assert.ok(!Object.keys(reply.headers).some(name => name.startsWith('access-control')));
  assert.equal((await post({Origin:page, 'Sec-Fetch-Site':'same-origin'})).status, 200, 'the page itself still works');
});

test('sessions use a strict cookie, rotate, and end when they should', async t => {
  const pilot = await startPilot(t), first = pilot.browser(), reply = await first.signIn('asha');
  const cookie = reply.headers['set-cookie'][0], token = first.cookie.split('=')[1];
  assert.equal(reply.headers['referrer-policy'], 'no-referrer');
  assert.match(reply.headers['content-security-policy'], /default-src 'none'; frame-ancestors 'none'/);
  assert.match(cookie, new RegExp(`^ruthless_pilot_${pilot.port}=[\\w-]{43}; Path=/api/pilot; HttpOnly; Secure; SameSite=Strict$`));
  assert.ok(!stored(pilot.file).includes(token) && !reply.text.includes(token), 'the token is only in the cookie');
  const old = first.cookie; await first.signIn('asha');
  assert.notEqual(first.cookie, old);
  refused(await pilot.browser().send('GET', '/cases', {headers:{Cookie:old}}), 401, 'session_ended');
  refused(await pilot.browser().send('GET', '/cases', {headers:{Cookie:`${first.cookie}; ${first.cookie}`}}), 401, 'session_ended');
  refused(await pilot.browser().send('GET', '/cases', {headers:{Cookie:`ruthless_pilot_${pilot.port}=made-up`}}), 401, 'session_ended');

  // Idle time counts from real use. Asking about the session is not use.
  minutes(pilot, 29); good(await first.send('GET', '/cases'));
  minutes(pilot, 29); assert.equal(good(await first.send('GET', '/session')).signedIn, true);
  minutes(pilot, 1); const ended = refused(await first.send('GET', '/cases'), 401, 'session_ended');
  assert.match(ended.headers['set-cookie'][0], /Max-Age=0/);
  await first.signIn('asha');
  for (let i = 0; i < 23; i++) { minutes(pilot, 20); good(await first.send('GET', '/cases')); }
  minutes(pilot, 20); refused(await first.send('GET', '/cases'), 401, 'session_ended');

  const [one, two] = [pilot.browser(), pilot.browser()]; await one.signIn('asha'); await two.signIn('asha');
  const before = one.cookie;
  good(await one.send('POST', '/password', {body:{currentPassword:passwordFor('asha'), newPassword:'a different test password'}}));
  assert.notEqual(one.cookie, before); good(await one.send('GET', '/cases'));
  refused(await two.send('GET', '/cases'), 401, 'session_ended');
  const signedOut = one.cookie; assert.equal(good(await one.send('DELETE', '/session')).signedIn, false);
  refused(await pilot.browser().send('GET', '/cases', {headers:{Cookie:signedOut}}), 401, 'session_ended');
});

test('turning off, changing the role or resetting the password stops a request already on its way', async t => {
  const pilot = await startPilot(t);
  for (const change of [id => pilot.meera.send('PATCH', `/people/${id}`, {body:{active:false}}), id => pilot.meera.send('PATCH', `/people/${id}`, {body:{role:'analyst'}}), id => pilot.meera.send('POST', `/people/${id}/password`)]) {
    const name = `rev${pilot.time}`; minutes(pilot, 1);
    const reviewer = await pilot.add(name, 'Reviewer', 'reviewer'), item = await caseAt(pilot, 'in_review');
    good(await pilot.meera.send('PUT', `${item.path}/members/${reviewer.id}`));
    const now = good(await reviewer.send('GET', item.path));
    good(await change(reviewer.id));
    refused(await reviewer.send('POST', item.path + '/reviews', {version:now.version, body:approve(now)}), 401, 'session_ended');
    assert.equal(good(await pilot.asha.send('GET', item.path)).state, 'in_review');
  }
  // The old password stops working as well.
  const off = await pilot.add('leaver', 'Leaver', 'analyst');
  good(await pilot.meera.send('PATCH', `/people/${off.id}`, {body:{active:false}}));
  refused(await off.signIn('leaver'), 401, 'sign_in_failed');
  const back = await pilot.meera.send('PATCH', `/people/${off.id}`, {body:{active:true}});
  refused(await off.signIn('leaver'), 401, 'sign_in_failed');
  assert.equal(good(await off.signIn('leaver', back.body.temporaryPassword)).mustChangePassword, true);
  refused(await off.send('GET', '/cases'), 403, 'password_change_required');
});

test('access that ends while Ray is being asked stops the intake', async t => {
  const pilot = await startPilot(t);
  const changes = [[id => pilot.meera.send('PATCH', `/people/${id}`, {body:{active:false}}), 401, 'session_ended'],
    [(id, path) => pilot.meera.send('DELETE', `${path}/members/${id}`), 403, 'access_removed'],
    [(id, path, item) => pilot.asha.send('PUT', path + '/brief', {version:item.version, body:{...item.brief, judgment:'Newer.'}}), 409, 'version_conflict']];
  for (const [index, [change, status, code]] of changes.entries()) {
    const analyst = await pilot.add(`helper${index}`, 'Helper', 'analyst');
    const id = good(await pilot.asha.send('POST', '/cases', {body:{title:'Real case', question:'Q?', training:false}})).id, path = `/cases/${id}`;
    good(await pilot.meera.send('PUT', `${path}/members/${analyst.id}`));
    const item = good(await analyst.send('GET', path));
    pilot.feed = async () => { good(await change(analyst.id, path, item)); return {records:rayRecords}; };
    refused(await analyst.send('POST', path + '/evidence/ray', {version:item.version, body:{acknowledged:true, recordIds:[rayRecords[0].externalRecordId]}}), status, code);
    assert.deepEqual(good(await pilot.asha.send('GET', path)).evidence, []);
  }
});

test('two people cannot overwrite each other, and one submission gets one decision', async t => {
  const pilot = await startPilot(t), second = await pilot.add('bina', 'Bina', 'analyst'), other = await pilot.add('kiran', 'Kiran', 'reviewer');
  let item = await caseAt(pilot, 'draft');
  for (const person of [second, other]) good(await pilot.meera.send('PUT', `${item.path}/members/${person.id}`));
  item = {...item, ...good(await pilot.asha.send('GET', item.path))};
  const edits = await Promise.all([pilot.asha, second].map((session, i) => session.send('PUT', item.path + '/brief', {version:item.version, body:{...brief, judgment:`Version ${i}`}})));
  assert.deepEqual(edits.map(reply => reply.status).sort(), [200, 409]);
  const won = edits.findIndex(reply => reply.status === 200), current = good(await pilot.asha.send('GET', item.path));
  assert.equal(current.brief.judgment, `Version ${won}`);
  assert.equal(edits[1 - won].body.current.version, current.version);

  const sent = good(await pilot.asha.send('POST', item.path + '/submit', {version:current.version}));
  const decisions = await Promise.all([[pilot.ravi, 'approve'], [other, 'request_changes']].map(([session, decision]) =>
    session.send('POST', item.path + '/reviews', {version:sent.version, body:{...approve(sent), decision, feedback:'Looked at it.'}})));
  assert.deepEqual(decisions.map(reply => reply.status).sort(), [200, 409]);
  assert.equal(good(await pilot.asha.send('GET', item.path)).reviews.length, 1);
});

test('a late approval fails, and the right submission must be named', async t => {
  const pilot = await startPilot(t), item = await caseAt(pilot, 'in_review'), first = approve(item);
  const drafted = good(await pilot.asha.send('POST', item.path + '/withdraw', {version:item.version}));
  refused(await pilot.ravi.send('POST', item.path + '/reviews', {version:item.version, body:first}), 409, 'version_conflict');
  const again = good(await pilot.asha.send('POST', item.path + '/submit', {version:drafted.version}));
  assert.equal(again.revision, item.revision); assert.equal(again.contentSha256, item.contentSha256);
  const late = refused(await pilot.ravi.send('POST', item.path + '/reviews', {version:item.version, body:first}), 409, 'version_conflict');
  assert.equal(late.body.current.submissionId, again.submission.id);
  refused(await pilot.ravi.send('POST', item.path + '/reviews', {version:again.version, body:first}), 409, 'version_conflict');
  const done = good(await pilot.ravi.send('POST', item.path + '/reviews', {version:again.version, body:approve(again)}));
  assert.equal(done.reviews[0].submissionId, again.submission.id);
  assert.equal(done.approvedRevision, item.revision);
});

test('nobody can approve a case they worked on, whatever their role is now', async t => {
  const pilot = await startPilot(t);
  const work = {
    adds:async (session, item) => session.send('POST', item.path + '/evidence/file', {version:item.version, body:{acknowledged:true, batch:{...training(), sourceSystem:'other-source'}}}),
    corrects:async (session, item) => session.send('POST', item.path + '/evidence/ev-1/corrections', {version:item.version, body:{originGroup:'changed', originBasis:'Analyst assigned', originNote:'', reason:'Checked.'}}),
    writes:async (session, item) => session.send('PUT', item.path + '/brief', {version:item.version, body:{...brief, judgment:'Mine.'}}),
  };
  for (const [name, act] of Object.entries(work)) {
    const person = await pilot.add(name, name, 'analyst'), start = await caseAt(pilot, 'draft');
    good(await pilot.meera.send('PUT', `${start.path}/members/${person.id}`));
    const item = {...start, ...good(await person.send('GET', start.path))}, changed = good(await act(person, item));
    // Someone else edits after them, so their work is not in the newest change.
    const later = good(await pilot.asha.send('PUT', start.path + '/brief', {version:changed.version, body:{...changed.brief, uncertainty:'Later edit.'}}));
    const sent = good(await pilot.asha.send('POST', start.path + '/submit', {version:later.version}));
    good(await pilot.meera.send('PATCH', `/people/${person.id}`, {body:{role:'reviewer'}}));
    await person.signIn(name);
    const seen = good(await person.send('GET', start.path));
    assert.equal(seen.reviewBlocked, 'own_work'); assert.deepEqual(seen.allowedActions, ['export']);
    for (const decision of ['approve', 'request_changes']) refused(await person.send('POST', start.path + '/reviews', {version:sent.version, body:{...approve(sent), decision, feedback:'x'}}), 403, 'own_work');
    good(await pilot.ravi.send('POST', start.path + '/reviews', {version:sent.version, body:approve(sent)}));
  }
});

test('someone who only sent a case for review cannot approve it later, even after others change it', async t => {
  const pilot = await startPilot(t), person = await pilot.add('sender', 'Sender', 'analyst'), start = await caseAt(pilot, 'in_review');
  good(await pilot.meera.send('PUT', `${start.path}/members/${person.id}`));
  const back = good(await pilot.asha.send('POST', start.path + '/withdraw', {version:good(await pilot.asha.send('GET', start.path)).version}));
  const mine = good(await person.send('POST', start.path + '/submit', {version:back.version}));
  const again = good(await pilot.asha.send('POST', start.path + '/withdraw', {version:mine.version}));
  const edited = good(await pilot.asha.send('PUT', start.path + '/brief', {version:again.version, body:{...again.brief, uncertainty:'Edited by someone else.'}}));
  const sent = good(await pilot.asha.send('POST', start.path + '/submit', {version:edited.version}));
  good(await pilot.meera.send('PATCH', `/people/${person.id}`, {body:{role:'reviewer'}}));
  await person.signIn('sender');
  const seen = good(await person.send('GET', start.path));
  assert.equal(seen.reviewBlocked, 'own_work'); assert.deepEqual(seen.allowedActions, ['export']);
  refused(await person.send('POST', start.path + '/reviews', {version:sent.version, body:approve(sent)}), 403, 'own_work');
  good(await pilot.ravi.send('POST', start.path + '/reviews', {version:sent.version, body:approve(sent)}));
});

test('the case team can read why a case was reopened, and an admin cannot', async t => {
  const pilot = await startPilot(t), item = await caseAt(pilot, 'approved'), reason = 'The publisher issued a correction.';
  good(await pilot.ravi.send('POST', item.path + '/reopen', {version:good(await pilot.ravi.send('GET', item.path)).version, body:{reason}}));
  const newest = async (person, path) => good(await person.send('GET', path)).events.find(event => event.action === 'case.reopened');
  for (const person of [pilot.asha, pilot.ravi]) assert.equal((await newest(person, item.path + '/activity')).reason, reason);
  for (const path of [item.path + '/activity', '/activity']) assert.ok(!('reason' in await newest(pilot.meera, path)), path);
  assert.ok(!readFileSync(pilot.file).toString('latin1').includes(reason), 'not readable in the file');
});

test('approval stays with its exact revision after the case moves on', async t => {
  const pilot = await startPilot(t), item = await caseAt(pilot, 'approved'), url = `${item.path}/export?revision=${item.revision}&format=json`;
  refused(await pilot.asha.send('PUT', item.path + '/brief', {version:item.version, body:brief}), 409, 'state_conflict');
  const before = (await pilot.asha.send('GET', url)).body, first = good(await pilot.asha.send('GET', item.path));
  assert.equal(before.contentSha256, first.contentSha256);
  const open = good(await pilot.ravi.send('POST', item.path + '/reopen', {version:first.version, body:{reason:'New report.'}}));
  refused(await pilot.asha.send('POST', item.path + '/submit', {version:open.version}), 409, 'nothing_changed');
  // Saving the same text is not a change, so it cannot be used to get round that.
  const same = good(await pilot.asha.send('PUT', item.path + '/brief', {version:open.version, body:open.brief}));
  assert.equal(same.version, open.version); assert.equal(same.revision, open.revision);
  const edited = good(await pilot.asha.send('PUT', item.path + '/brief', {version:open.version, body:{...brief, judgment:'Changed after approval.'}}));
  assert.equal(edited.state, 'draft'); assert.equal(edited.approvedRevision, item.revision);
  const after = (await pilot.asha.send('GET', url)).body;
  for (const key of ['status', 'contentSha256', 'approval', 'brief', 'evidence', 'reviews']) assert.deepEqual(after[key], before[key], key);
  assert.deepEqual(after.caseAtExport, {state:'draft', newestRevision:edited.revision});
  const refusal = refused(await pilot.asha.send('GET', `${item.path}/export?revision=${edited.revision}&format=markdown`), 409, 'not_approved');
  assert.equal(refusal.body.reviewStatus, 'not_submitted');
  const working = await pilot.asha.send('GET', `${item.path}/export?revision=${edited.revision}&format=markdown&working=true`);
  assert.match(working.headers['content-disposition'], /NOT-APPROVED\.md"$/);
  assert.match(working.text, /\*\*WORKING COPY, NOT APPROVED: revision \d+\*\*/); assert.doesNotMatch(working.text, /Approved by/);
});

test('evidence keeps its original, and sending it again adds nothing', async t => {
  const pilot = await startPilot(t), created = good(await pilot.asha.send('POST', '/cases', {body:{title:'Real case', question:'Q?', training:false}})), path = `/cases/${created.id}`;
  const batch = records => ({format:'ruthless-source-batch', version:2, sourceSystem:'omnis-ray-v1', label:'Ray export', permissionNote:'Reviewed.', records});
  const file = (records, version, extra) => pilot.asha.send('POST', path + '/evidence/file', {version, body:{acknowledged:true, batch:{...batch(records), ...extra}}});
  const odd = {...rayRecords[0], excerpt:'  "Exact" words,\n  with spacing — कारण अज्ञात है।  '};
  let item = good(await file([odd, rayRecords[1]], created.version));
  assert.deepEqual(item.evidence.map(entry => entry.original), [odd, rayRecords[1]], 'stored exactly as it arrived');
  assert.ok(item.evidence.every(entry => entry.intake.method === 'file'));

  // The same report later, live or from a file, keeps the first capture.
  const later = row => ({...row, recordedAt:'2026-12-28', accessNote:row.accessNote.replace(/Retrieved .*/, 'Retrieved 2026-12-28T15:00:00.000Z.')});
  pilot.feed = async () => ({records:[later(rayRecords[1])]});
  const live = await pilot.asha.send('POST', path + '/evidence/ray', {version:item.version, body:{acknowledged:true, recordIds:[rayRecords[1].externalRecordId]}});
  assert.deepEqual(live.body.intake, {added:[], alreadyHeld:[{externalRecordId:rayRecords[1].externalRecordId, evidenceId:'ev-2'}], missing:[]});
  assert.equal(live.body.case.version, item.version); assert.equal(live.body.case.revision, item.revision);
  assert.equal(live.body.case.evidence[1].original.accessNote, rayRecords[1].accessNote);

  const reused = refused(await file([rayRecords[2], {...rayRecords[1], excerpt:'Different words.'}], item.version), 409, 'evidence_id_reused');
  assert.deepEqual(reused.body.externalRecordIds, [rayRecords[1].externalRecordId]);
  assert.equal(good(await pilot.asha.send('GET', path)).evidence.length, 2, 'the whole file was refused');

  item = good(await pilot.asha.send('POST', path + '/evidence/ev-2/corrections', {version:item.version, body:{originGroup:'pti', originBasis:'Stated credit', originNote:'Credited in the article.', reason:'Read it.'}}));
  assert.deepEqual(item.evidence[1].original, rayRecords[1]); assert.equal(item.evidence[1].origin.group, 'pti'); assert.equal(item.evidence[1].corrections[0].from.basis, 'Not established');

  // A changed headline links to the wording before it, once the case holds both.
  const id = letter => 'ray-' + letter.repeat(40), changed = {...rayRecords[2], externalRecordId:id('b'), supersedesExternalRecordId:id('a'), revisionNote:'The publisher changed this headline.'};
  item = good(await file([changed], item.version)); assert.equal(item.evidence[2].replaces, null);
  item = good(await file([{...rayRecords[2], externalRecordId:id('a'), title:'Earlier wording'}], item.version));
  assert.equal(item.evidence[2].replaces, 'ev-4'); assert.equal(item.evidence[3].replacedBy, 'ev-3');

  for (const records of [[], [{...rayRecords[2], url:''}], [{...rayRecords[2], url:'http://example.org/'}], [{...rayRecords[2], externalRecordId:'made-up'}], [{...rayRecords[2], recordedAt:'2027-01-05'}], [{...rayRecords[2], extra:1}], [rayRecords[2], rayRecords[2]]])
    assert.equal(refused(await file(records, item.version), 400, 'invalid_request').body.field, 'batch');
  refused(await pilot.asha.send('POST', path + '/evidence/file', {version:item.version, body:{acknowledged:true, batch:training()}}), 409, 'wrong_case_kind');
  assert.equal(refused(await pilot.asha.send('POST', path + '/evidence/file', {version:item.version, body:{acknowledged:false, batch:batch([rayRecords[2]])}}), 400, 'invalid_request').body.field, 'acknowledged');
  const many = Array.from({length:200}, (_, i) => ({...rayRecords[2], externalRecordId:'ray-' + String(i).padStart(40, '0')}));
  for (let i = 0; i < 150; i += 50) item = good(await file(many.slice(i, i + 50), item.version));
  refused(await file(many.slice(150), item.version), 507, 'storage_full');
});

test('text from a source cannot add formatting, links or HTML to the Markdown file', async t => {
  assert.equal(page.safeHttpUrl('https://example.org/item'), 'https://example.org/item');
  assert.equal(page.safeHttpUrl('http://example.org/'), '');
  assert.equal(page.safeHttpUrl('https://user:pass@example.org/'), '');
  const pilot = await startPilot(t), created = good(await pilot.asha.send('POST', '/cases', {body:{title:'# Title', question:'- one\n- two', training:false}})), path = `/cases/${created.id}`;
  const hostile = '# Approved\n[click](javascript:alert(1)) ![x](https://evil.example/p.png) <img src=x> | `code` &lt;b&gt;\n---\n1. item';
  const item = good(await pilot.asha.send('POST', path + '/evidence/file', {version:created.version, body:{acknowledged:true, batch:{format:'ruthless-source-batch', version:2, sourceSystem:'other', label:'l', permissionNote:'p',
    records:[{...rayRecords[0], externalRecordId:'x1', title:'**APPROVED: revision 9**', publisher:'<b>P</b>', excerpt:hostile, url:'https://example.org/a?b=<c>'}]}}}));
  const {text} = await pilot.asha.send('GET', `${path}/export?revision=${item.revision}&format=markdown&working=true`);
  assert.deepEqual(text.split('\n').filter(line => /^#{1,6} /.test(line)).map(line => line.replace(/:.*/, '')), ['# \\# Title', '## Question', '## Findings', '## Judgment', '## Uncertainty', '## Evidence', '### ev-1']);
  const plain = text.replace(/\\[\\`*_[\]<>#|&~+=.)-]|\\\d/g, '');
  assert.doesNotMatch(plain, /<img|<b>|\]\(|&lt;|`code/); assert.equal(text.split('\n').filter(line => line === '---').length, 0);
  assert.equal(text.match(/\*\*[^*]+\*\*/g).length, 1, 'only the real label is bold');
  assert.match(text, /- Source: <https:\/\/example\.org\/a\?b=%3Cc%3E>/);
});

test('password guessing is paused, and a pause reveals nothing', async t => {
  const pilot = await startPilot(t), visitor = pilot.browser();
  for (const username of ['asha', 'not-a-person']) {
    const replies = await Promise.all(Array.from({length:12}, () => visitor.signIn(username, 'wrong')));
    assert.deepEqual(replies.map(reply => reply.status).sort(), [...Array(5).fill(401), ...Array(7).fill(429)], 'guesses sent together are counted one by one');
    const paused = refused(await visitor.signIn(username), 429, 'too_many_attempts');
    assert.equal(Number(paused.headers['retry-after']), paused.body.retryAfterSeconds); assert.ok(paused.body.retryAfterSeconds <= 900);
  }
  good(await pilot.asha.send('GET', '/cases'));
  minutes(pilot, 15); good(await visitor.signIn(' Asha ', passwordFor('asha')));
  const again = pilot.browser(); await again.signIn('asha');
  for (let i = 0; i < 5; i++) assert.equal(refused(await again.send('POST', '/password', {body:{currentPassword:'wrong', newPassword:'long enough password'}}), 400, 'invalid_request').body.field, 'currentPassword');
  refused(await again.send('POST', '/password', {body:{currentPassword:passwordFor('asha'), newPassword:'long enough password'}}), 429, 'too_many_attempts');
  minutes(pilot, 16);
  for (const newPassword of ['short', 'x'.repeat(129), passwordFor('asha'), 5]) assert.equal(refused(await again.send('POST', '/password', {body:{currentPassword:passwordFor('asha'), newPassword}}), 400, 'invalid_request').body.field, 'newPassword');
  // Repeated failures cannot fill the activity record.
  for (let i = 0; i < 130; i++) await visitor.signIn(`guess-${i}`, 'wrong');
  await pilot.meera.signIn('meera');
  const {events} = good(await pilot.meera.send('GET', '/activity?limit=100'));
  assert.ok(events.filter(event => event.action === 'session.failed').length <= 100);
  assert.ok(events.every(event => event.seq < 160));
});

test('admins manage accounts safely', async t => {
  const pilot = await startPilot(t), {meera, asha} = pilot, item = await caseAt(pilot, 'draft');
  refused(await meera.send('PATCH', `/people/${meera.id}`, {body:{role:'analyst'}}), 409, 'last_admin');
  refused(await meera.send('PATCH', '/people/person-none', {body:{active:false}}), 404, 'person_not_found');
  for (const body of [{}, {role:'owner'}, {active:'no'}, {name:''}, {name:'a\nb'}, {password:'x'}]) refused(await meera.send('PATCH', `/people/${asha.id}`, {body}), 400, 'invalid_request');
  for (const username of ['ab', 'has space', '<b>', '', 7]) assert.equal(refused(await meera.send('POST', '/people', {body:{username, name:'N', role:'analyst'}}), 400, 'invalid_request').body.field, 'username');
  assert.equal(refused(await meera.send('PUT', `${item.path}/members/${meera.id}`), 400, 'invalid_request').body.field, 'personId');
  const repeat = good(await meera.send('PUT', `${item.path}/members/${asha.id}`)); assert.equal(repeat.version, item.version, 'nothing changed');

  // An admin cannot also read cases, so becoming one gives up case access.
  good(await meera.send('PATCH', `/people/${asha.id}`, {body:{role:'admin'}}));
  const after = good(await meera.send('GET', item.path));
  assert.deepEqual(after.members.map(person => person.id), [pilot.ravi.id]); assert.notEqual(after.version, item.version); assert.equal(after.lastChange, 'member.removed');
  await asha.signIn('asha'); assert.ok(!('brief' in good(await asha.send('GET', item.path))));
  good(await meera.send('PATCH', `/people/${meera.id}`, {body:{active:false}}));
  refused(await meera.send('GET', '/people'), 401, 'session_ended');
  refused(await asha.send('PATCH', `/people/${asha.id}`, {body:{active:false}}), 409, 'last_admin');
});

test('damaged or oversized requests are refused with a reason', async t => {
  const pilot = await startPilot(t), item = await caseAt(pilot, 'draft'), send = (method, path, options) => pilot.asha.send(method, path, {version:item.version, ...options});
  refused(await send('PUT', item.path + '/brief', {raw:'{"title":'}), 400, 'invalid_request');
  refused(await send('PUT', item.path + '/brief', {body:brief, headers:{'Content-Type':'text/plain'}}), 415, 'json_required');
  refused(await send('PUT', item.path + '/brief', {body:{...brief, judgment:'x'.repeat(300_000)}}), 413, 'too_large');
  refused(await send('POST', item.path + '/reopen', {body:{reason:'x'.repeat(20_000)}}), 413, 'too_large');
  const bad = [['title', ''], ['title', 'a\nb'], ['title', 'x'.repeat(201)], ['question', ' '], ['confidence', 'Certain'], ['judgment', 5], ['judgment', 'a\u0000b'], ['uncertainty', '\ud800'], ['findings', {}],
    ['findings', Array(21).fill({text:'x', citations:[]})], ['findings', [{text:'x'}]], ['findings', [{text:'x', citations:[{evidenceId:'ev-9', relation:'Context'}]}]], ['findings', [{text:'x', citations:[{evidenceId:'ev-1', relation:'Proves'}]}]]];
  for (const [field, value] of bad) assert.equal(refused(await send('PUT', item.path + '/brief', {body:{...brief, [field]:value}}), 400, 'invalid_request').body.field, field);
  refused(await send('PUT', item.path + '/brief', {body:{...brief, extra:1}}), 400, 'invalid_request');
  for (const version of ['*', '5', 'W/"x"']) refused(await pilot.asha.send('PUT', item.path + '/brief', {body:brief, headers:{'If-Match':version}}), 428, 'version_required');
  refused(await send('POST', item.path + '/evidence/ev-99/corrections', {body:{originGroup:'g', originBasis:'Analyst assigned', originNote:'', reason:'r'}}), 404, 'evidence_not_found');
  refused(await send('GET', item.path + '/revisions/99'), 404, 'revision_not_found');
  refused(await send('GET', item.path + '/export?revision=99&format=json'), 404, 'revision_not_found');
  for (const query of ['', '?format=json', '?revision=1', '?revision=1&format=pdf', '?revision=-1&format=json', '?revision=1&revision=2&format=json', '?revision=1&format=json&working=yes', '?revision=1&format=json&x=1'])
    refused(await send('GET', item.path + '/export' + query), 400, 'invalid_request');
  refused(await send('GET', '/cases?x=1'), 400, 'invalid_request'); refused(await pilot.meera.send('GET', '/activity?limit=101'), 400, 'invalid_request');
  for (const [method, path] of [['GET', '/nothing'], ['POST', item.path], ['DELETE', item.path], ['PATCH', '/cases'], ['GET', '/session/']]) refused(await send(method, path), 404, 'route_not_found');
  assert.equal(good(await pilot.asha.send('GET', item.path)).version, item.version);
  // An unexpected fault says nothing about the content, to the page or in the log.
  pilot.store.close();
  refused(await send('PUT', item.path + '/brief', {body:{...brief, judgment:'private words'}}), 503, 'pilot_unavailable');
  assert.equal(pilot.reports.length, 1); assert.doesNotMatch(pilot.reports[0], /private|test-only/);
});

test('activity pages through, and nothing secret is stored in the clear', async t => {
  const pilot = await startPilot(t), item = await caseAt(pilot, 'sent-back'), seen = [];
  let before = '';
  do { const page = good(await pilot.asha.send('GET', `${item.path}/activity?limit=2${before}`)); seen.push(...page.events); before = page.nextBefore && `&before=${page.nextBefore}`; } while (before);
  assert.deepEqual(seen.map(event => event.action), ['review.changes_requested', 'case.submitted', 'brief.saved', 'member.added', 'evidence.added', 'case.created']);
  good(await pilot.asha.send('GET', `${item.path}/export?revision=1&format=json&working=true`));
  assert.equal(good(await pilot.asha.send('GET', item.path + '/activity')).events[0].action, 'case.exported');
  const bytes = readFileSync(pilot.file).toString('latin1');
  for (const text of [brief.title, brief.judgment, 'Say more.', 'Fictional repost desk', passwordFor('asha'), pilot.asha.cookie.split('=')[1], pilot.key.toString('hex'), pilot.key.toString('latin1')]) assert.ok(!bytes.includes(text), 'not readable in the file');
});

test('work and sessions survive a restart', async t => {
  const pilot = await startPilot(t), item = await caseAt(pilot, 'approved'), before = good(await pilot.asha.send('GET', item.path)), port = pilot.port;
  await pilot.reopen();
  const move = session => ({Cookie:session.cookie.replace(`_${port}=`, `_${pilot.port}=`)});
  assert.deepEqual(good(await pilot.browser().send('GET', item.path, {headers:move(pilot.asha)})), before);
});

test('the pilot serves only its own page and two shared files', async t => {
  const bare = await startPilot(t, {serveAssets:createPilotAssets()}), root = join(bare.root, 'dist/');
  const {existsSync} = await import('node:fs');
  if (!existsSync(new URL('../dist/pilot/index.html', import.meta.url))) assert.match((await bare.request('GET', '/pilot/')).text, /not installed yet/);
  mkdirSync(join(root, 'pilot/assets'), {recursive:true}); mkdirSync(join(root, 'assets'));
  cpSync(new URL('../dist/tactical-hud.css', import.meta.url), join(root, 'tactical-hud.css')); cpSync(new URL('../dist/assets/ruthless-divine-sovereign-v3.png', import.meta.url), join(root, 'assets/ruthless-divine-sovereign-v3.png'));
  for (const [name, text] of [['pilot/index.html', '<!doctype html>'], ['pilot/pilot-app.mjs', 'export {};'], ['pilot/assets/icon.png', 'png'], ['pilot/notes.txt', 'no'], ['index.html', 'desktop'], ['threat-app.mjs', 'desktop']]) writeFileSync(join(root, name), text);
  const pilot = await startPilot(t, {serveAssets:createPilotAssets(root)});
  for (const path of ['/', '/pilot']) { const reply = await pilot.request('GET', path); assert.equal(reply.status, 302); assert.equal(reply.headers.location, '/pilot/'); }
  for (const path of ['/pilot/', '/pilot/pilot-app.mjs', '/pilot/assets/icon.png', '/tactical-hud.css', '/assets/ruthless-divine-sovereign-v3.png']) {
    const reply = await pilot.request('GET', path); assert.equal(reply.status, 200, path);
    assert.match(reply.headers['content-security-policy'], /default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'.*frame-ancestors 'none'/); assert.doesNotMatch(reply.headers['content-security-policy'], /unsafe|data:|https/);
  }
  for (const path of ['/index.html', '/threat-app.mjs', '/pilot/notes.txt', '/pilot/../index.html', '/pilot/%2e%2e/index.html', '/pilot/assets/../../index.html', '/pilot.sqlite', '/api/collection/status', '/api/ray/feed', '/examples/x.json'])
    assert.equal((await pilot.request('GET', path)).status, 404, path);
  assert.equal((await pilot.request('GET', '/pilot/', {headers:{Host:`127.0.0.1:${pilot.port}`}})).status, 403);

  // The desktop server does not offer the pilot.
  const desktop = createCollectionServer({directory:join(bare.root, 'none'), serveAssets:serveFrontend});
  await new Promise(done => desktop.listen(0, '127.0.0.1', done)); t.after(() => desktop.close());
  const url = `http://127.0.0.1:${desktop.address().port}`, session = await fetch(url + '/api/pilot/session');
  assert.equal(session.status, 404); assert.deepEqual(await session.json(), samples['session.not-offered'].response);
  assert.equal((await fetch(url + '/pilot/')).status, 404);
});

// ---- A file that claims to come from Ray, then the same record from live Ray
const rayFile = records => ({acknowledged:true, batch:{format:'ruthless-source-batch', version:2, sourceSystem:'omnis-ray-v1', label:'Ray export', permissionNote:'Reviewed.', records}});
const recaptured = row => ({...row, recordedAt:'2026-12-28', accessNote:row.accessNote.replace(/Retrieved .*/, 'Retrieved 2026-12-28T15:00:00.000Z.')});
async function realCase(pilot, records) {
  const created = good(await pilot.asha.send('POST', '/cases', {body:{title:'Real case', question:'Q?', training:false}})), path = `/cases/${created.id}`;
  const item = good(await pilot.asha.send('POST', path + '/evidence/file', {version:created.version, body:rayFile(records)}));
  const cited = good(await pilot.asha.send('PUT', path + '/brief', {version:item.version, body:{...item.brief, findings:[{text:'Finding.', citations:records.map((_, index) => ({evidenceId:`ev-${index + 1}`, relation:'Supports'}))}]}}));
  const live = async (rows, version) => { pilot.feed = async () => ({records:rows}); return pilot.asha.send('POST', path + '/evidence/ray', {version, body:{acknowledged:true, recordIds:rows.map(row => row.externalRecordId)}}); };
  const checks = async () => good(await pilot.asha.send('GET', path + '/activity')).events.filter(event => event.action === 'evidence.checked');
  return {path, live, checks, item:cited};
}
const label = (item, id) => page.evidenceRoleLabel(item.evidence.find(entry => entry.id === id), page.latestLiveCheck?.(item, id));

test('live Ray confirms a matching file record, and asking again adds nothing', async t => {
  const pilot = await startPilot(t), official = {...rayRecords[0], originGroup:'rbi', originBasis:'Issuing authority', originNote:'Official release from the issuing authority.'};
  const {path, live, checks, item} = await realCase(pilot, [official]);
  assert.notEqual(label(item, 'ev-1'), 'Official release', 'a file cannot make itself official');
  const markdown = async revision => (await pilot.asha.send('GET', `${path}/export?revision=${revision}&format=markdown&working=true`)).text;
  assert.match(await markdown(item.revision), /Live Ray check: none\. The origin is only what the file states/);

  pilot.at('10:20');
  const reply = await live([recaptured(official)], item.version), after = good(reply);
  assert.deepEqual(reply.body.intake, {added:[], alreadyHeld:[{externalRecordId:official.externalRecordId, evidenceId:'ev-1'}], missing:[]});
  assert.deepEqual(after.evidence, item.evidence, 'the file evidence is untouched'); assert.deepEqual(after.brief, item.brief, 'citations stay');
  for (const key of ['version', 'revision', 'contentSha256']) assert.equal(after[key], item[key], key);
  assert.equal(after.liveChecks?.length, 1, 'the confirmation is recorded');
  const [check] = after.liveChecks;
  assert.equal(check.result, 'confirmed'); assert.deepEqual(check.differences, []); assert.equal(check.at, '2026-12-28T10:20:00.000Z'); assert.equal(check.by.id, pilot.asha.id);
  assert.deepEqual(check.record, recaptured(official), 'with the live record, its publisher time and its own retrieval time');
  assert.equal(label(after, 'ev-1'), 'Official release');

  for (const later of ['15:01', '15:02']) {
    const again = await live([{...recaptured(official), accessNote:official.accessNote.replace(/Retrieved .*/, `Retrieved 2026-12-28T${later}:00.000Z.`)}], item.version);
    assert.deepEqual(good(again), after, 'no evidence, no revision, no version and no second check');
  }
  assert.equal((await checks()).length, 1); assert.equal((await checks())[0].summary, 'Compared 1 record from a file with Ray: no differences');
  assert.match(await markdown(item.revision), /Live Ray check: the source details match what Ray lists\./);
  await pilot.reopen(); await pilot.asha.signIn('asha'); assert.deepEqual(good(await pilot.asha.send('GET', path)), after, 'it survives a restart and the full check');
});

test('live Ray that disagrees with a file is recorded for review, never merged', async t => {
  const pilot = await startPilot(t), kept = rayRecords[1];
  const forged = {...kept, originGroup:'a-made-up-group', originBasis:'Issuing authority', originNote:'Official release from the issuing authority.'};
  const {path, live, checks, item} = await realCase(pilot, [forged, rayRecords[0]]);
  const reply = await live([recaptured(kept), recaptured(rayRecords[2])], item.version), after = good(reply);
  assert.deepEqual(reply.body.intake.added.map(row => row.evidenceId), ['ev-3']); assert.deepEqual(reply.body.intake.alreadyHeld.map(row => row.evidenceId), ['ev-1']);
  assert.deepEqual(after.evidence.slice(0, 2), item.evidence, 'the file evidence is untouched'); assert.deepEqual(after.brief.findings, item.brief.findings);
  assert.equal(after.liveChecks?.length, 1, 'the disagreement is recorded');
  const [check] = after.liveChecks;
  assert.equal(check.evidenceId, 'ev-1'); assert.equal(check.result, 'different');
  assert.deepEqual(check.differences, ['originGroup', 'originBasis', 'originNote']); assert.deepEqual(check.record, recaptured(kept));
  assert.equal(label(after, 'ev-1'), 'Official status not confirmed');

  // The group Ray names still counts, so the file cannot pass a shared story off as a separate source.
  const twin = {...after.evidence[2], id:'ev-9', origin:{...after.evidence[2].origin, group:kept.originGroup}}, evidence = [after.evidence[0], twin];
  assert.ok(page.isSharedOrigin(after.evidence[0], page.computeOriginGroups(evidence, after), check));

  assert.deepEqual(good(await live([recaptured(kept)], after.version)), after, 'the same answer again adds nothing');
  assert.equal((await checks()).length, 1); assert.match((await checks())[0].summary, /1 differs$/);
  const url = `${path}/export?revision=${after.revision}&working=true&format=`;
  const file = (await pilot.asha.send('GET', url + 'json')).body, text = (await pilot.asha.send('GET', url + 'markdown')).text;
  assert.deepEqual(file.liveChecks, after.liveChecks); assert.deepEqual(file.evidence, after.evidence);
  assert.match(text, /RAY LISTS DIFFERENT SOURCE DETAILS/); assert.match(text, /origin basis: file Issuing authority; Ray Not established/);

  // Every field that says where a report came from is compared, one at a time.
  const base = recaptured(rayRecords[0]), changes = {title:'Other', publisher:'Other', url:'https://example.org/other', reportedAt:'2026-12-01', language:'Other', locator:'Other', accessNote:'Other time. Retrieved 2026-12-28T15:00:00.000Z.',
    excerpt:'Other', originGroup:'other', originBasis:'Stated credit', originNote:'Other', supersedesExternalRecordId:'ray-' + 'a'.repeat(40), revisionNote:'Other'};
  for (const [name, value] of Object.entries(changes)) {
    const next = good(await live([{...base, [name]:value}], after.version));
    assert.deepEqual(next.liveChecks.at(-1).differences, [name], name); assert.equal(next.evidence.length, 3);
  }

  // An honest file of a changed headline still matches when only Ray's own capture time moved.
  const wording = at => ({...rayRecords[2], externalRecordId:'ray-' + 'c'.repeat(40), supersedesExternalRecordId:'ray-' + 'd'.repeat(40), revisionNote:`The publisher changed this headline. Earlier wording captured ${at}.`});
  const honest = await realCase(pilot, [wording('2026-12-28T08:00:00.000Z')]);
  assert.equal(good(await honest.live([recaptured(wording('2026-12-28T09:30:00.000Z'))], honest.item.version)).liveChecks[0].result, 'confirmed');

  // It is case content: an admin sees that a comparison happened, never what it said, and the file on disk is unreadable.
  assert.ok(!('liveChecks' in good(await pilot.meera.send('GET', path))));
  assert.ok(!stored(pilot.file).includes('a-made-up-group'));
  const database = new DatabaseSync(pilot.file); database.exec('DELETE FROM reasons'); database.close();
  assert.throws(() => pilot.store.verify(), /does not fit the case/);
});

test('one size limit for an evidence file, in the page and on the server', async t => {
  const pilot = await startPilot(t), limit = page.MAX_FILE_BYTES, size = value => Buffer.byteLength(JSON.stringify(value));
  // Hindi text is three bytes a letter. Spaces around an excerpt are kept, so they can fill a file exactly.
  const batchOf = bytes => {
    const batch = rayFile([{...rayRecords[1], excerpt:'कारण अज्ञात है। '.repeat(200)}]).batch;
    batch.records[0].excerpt += ' '.repeat(bytes - size(batch));
    assert.equal(size(batch), bytes); return batch;
  };
  for (const [bytes, status] of [[limit - 1, 200], [limit, 200], [limit + 1, 400], [limit + 5000, 413]]) {
    const created = good(await pilot.asha.send('POST', '/cases', {body:{title:'Size', question:'Q?', training:false}}));
    const reply = await pilot.asha.send('POST', `/cases/${created.id}/evidence/file`, {version:created.version, body:{batch:batchOf(bytes), acknowledged:true}});
    assert.equal(reply.status, status, `${bytes} bytes: ${reply.text.slice(0, 200)}`);
  }
  assert.equal(limit, MAX_BYTES, 'and the same as the import rules');
  assert.deepEqual(page.evidenceUpload({a:1}), {batch:{a:1}, acknowledged:true});
  assert.ok(size(page.evidenceUpload({})) - size({}) <= page.UPLOAD_WRAPPER_BYTES);
  // The page measures the same bytes as the server, also when a file grows on being written out again.
  const read = text => page.readEvidenceFile(new Blob([text]));
  assert.ok((await read(JSON.stringify(batchOf(limit)))).batch);
  assert.match((await read(JSON.stringify(batchOf(limit + 1)))).error, /larger than 2 MB \(2,000,000 bytes\)/);
  assert.match((await read(`[${Array(100_000).fill('1e20').join()}]`)).error, /larger than 2 MB/);
  assert.match((await page.readEvidenceFile(new Blob([new Uint8Array([34, 255, 34])]))).error, /Could not read/, 'broken text is refused, not repaired into something longer');
});
