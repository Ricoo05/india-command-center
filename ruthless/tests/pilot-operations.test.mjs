// Running the pilot: temporary passwords, a new key, a record kept elsewhere, keeping and deleting, and the commands.
import assert from 'node:assert/strict';
import {spawn, spawnSync} from 'node:child_process';
import {randomBytes} from 'node:crypto';
import {cpSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync} from 'node:fs';
import {connect, createServer} from 'node:net';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import test from 'node:test';
import {fileURLToPath} from 'node:url';
import {DATABASE, MANIFEST, UNFINISHED, applyRetention, changeKey, checkRecord, makeBackup, openPilotFolder, planRetention, restoreBackup} from '../backend/pilot-backup.mjs';
import {contentSha256} from '../backend/pilot-crypto.mjs';
import {TEMPORARY_HOURS, openPilotStore} from '../backend/pilot-store.mjs';
import {groups, startSignInService, testCertificate} from './support/agency.mjs';
import {brief, caseAt, passwordFor, startPilot, training} from './support/pilot.mjs';

const good = reply => { assert.ok(reply.status < 300, reply.text); return reply.body.case ?? reply.body; };
const refused = (reply, status, code) => { assert.equal(reply.status, status, reply.text); assert.equal(reply.body.error, code); return reply; };
const HOUR = 3_600_000, DAY = 24 * HOUR;
const options = (pilot, extra) => ({key:pilot.key, now:() => pilot.time, passwordCost:1024, dir:pilot.root, ...extra});
const read = (file, sql) => { const db = new DatabaseSync(file, {readOnly:true}); try { return db.prepare(sql).all(); } finally { db.close(); } };
const swap = async (pilot, change) => { await pilot.close(); await change(); pilot.store = openPilotStore(options(pilot, {file:pilot.file})); await pilot.listen(); };

test('a temporary password runs out, and only its owner is told', async t => {
  const pilot = await startPilot(t), {meera} = pilot, add = async username => good(await meera.send('POST', '/people', {body:{username, name:'New', role:'analyst'}}));
  const stay = async hours => { for (let i = 0; i < hours * 3; i++) { pilot.time += 20 * 60_000; if ((await meera.send('GET', '/people')).status === 401) await meera.signIn('meera'); } };
  const intime = await add('intime'), late = await add('late'), visitor = pilot.browser(); assert.equal(TEMPORARY_HOURS, 24);
  await stay(23); await stay(2 / 3); good(await visitor.signIn('intime', intime.temporaryPassword));
  await stay(1 / 3); const {length} = pilot.reports;
  refused(await pilot.browser().signIn('late', 'wrong'), 401, 'sign_in_failed');
  refused(await pilot.browser().signIn('late', late.temporaryPassword), 403, 'temporary_password_expired');
  assert.equal(good(await visitor.send('POST', '/password', {body:{currentPassword:intime.temporaryPassword, newPassword:passwordFor('intime')}})).mustChangePassword, false, 'someone already signed in can finish');
  await stay(48); good(await pilot.browser().signIn('intime')); assert.equal(pilot.reports.length, length);
  const again = good(await meera.send('POST', `/people/${late.person.id}/password`)); good(await pilot.browser().signIn('late', again.temporaryPassword));
  assert.ok(good(await meera.send('GET', '/activity')).events.some(event => event.summary === 'The temporary password had run out' && event.by.id === late.person.id));
  // One given out before deadlines existed has none.
  const older = await add('older'); await swap(pilot, () => { const db = new DatabaseSync(pilot.file); db.prepare("UPDATE people SET password=substr(password, 1, length(password)-14) WHERE id=? AND substr(password, -14, 1)='$'").run(older.person.id); db.close(); });
  pilot.time += 90 * DAY; good(await pilot.browser().signIn('older', older.temporaryPassword));
  assert.match(readFileSync(new URL('../dist/pilot/pilot-app.mjs', import.meta.url), 'utf8'), new RegExp(`It works for ${TEMPORARY_HOURS} hours`), 'the page says the same');
});

test('a temporary password is shown only when it was really set', async t => {
  const pilot = await startPilot(t), {meera, asha} = pilot, path = `/people/${asha.id}`;
  const renamed = good(await meera.send('PATCH', path, {body:{active:true, name:'Asha B'}})); assert.deepEqual([renamed.person.name, 'temporaryPassword' in renamed], ['Asha B', false]); good(await pilot.browser().signIn('asha'));
  good(await meera.send('PATCH', path, {body:{active:false}})); const {temporaryPassword} = good(await meera.send('PATCH', path, {body:{active:true}})); good(await pilot.browser().signIn('asha', temporaryPassword));
});

test('a locked-out admin gets back in from the server, and nobody else does that way', async t => {
  const pilot = await startPilot(t), {meera} = pilot;
  for (const name of ['asha', 'nobody']) await assert.rejects(pilot.store.resetAdmin(name), /not an active admin/);
  for (let i = 0; i < 5; i++) await pilot.browser().signIn('meera', 'wrong'); refused(await pilot.browser().signIn('meera'), 429, 'too_many_attempts');
  const password = await pilot.store.resetAdmin(' MEERA ');
  refused(await meera.send('GET', '/people'), 401, 'session_ended'); refused(await pilot.browser().signIn('meera'), 401, 'sign_in_failed');
  assert.equal(good(await meera.signIn('meera', password)).mustChangePassword, true);
  good(await meera.send('POST', '/password', {body:{currentPassword:password, newPassword:'a new admin password'}}));
  assert.ok(good(await meera.send('GET', '/activity')).events.some(event => event.action === 'password.reset' && event.by === null && /from the server/.test(event.summary)));
  pilot.store.verify();
});

test('a new key keeps every case, approval and fingerprint, and the old key opens nothing new', async t => {
  const pilot = await startPilot(t), {asha, ravi, meera} = pilot, approved = await caseAt(pilot, 'approved'), reopened = await caseAt(pilot, 'approved'), waiting = await caseAt(pilot, 'in_review');
  good(await ravi.send('POST', reopened.path + '/reopen', {version:good(await ravi.send('GET', reopened.path)).version, body:{reason:'A correction arrived.'}}));
  const see = async item => { const {version, ...rest} = good(await asha.send('GET', item.path)), activity = good(await asha.send('GET', item.path + '/activity')); return {rest, activity}; };
  const url = `${approved.path}/export?revision=${approved.revision}&format=json`, exported = (await asha.send('GET', url)).body, before = await Promise.all([approved, reopened, waiting].map(see));
  const into = join(pilot.root, 'new'), newKey = randomBytes(32), original = readFileSync(pilot.file);
  const done = await changeKey(options(pilot, {into, newKey, admin:'meera'}));
  assert.deepEqual(readFileSync(pilot.file), original, 'the running pilot is only read'); assert.deepEqual(readdirSync(into), [DATABASE]);
  assert.throws(() => openPilotFolder(options(pilot, {dir:into})), /key does not belong/);
  // Nothing sealed or locked with the old key is left in the new file.
  const bytes = readFileSync(join(into, DATABASE)).toString('latin1'), old = read(pilot.file, 'SELECT nonce FROM revisions UNION ALL SELECT nonce FROM reviews UNION ALL SELECT nonce FROM reasons').map(row => Buffer.from(row.nonce).toString('latin1'));
  assert.ok(old.length > 10); assert.deepEqual(old.filter(nonce => bytes.includes(nonce)), []); assert.ok(old.every(nonce => original.toString('latin1').includes(nonce)), 'the search itself works'); assert.ok(!bytes.includes(passwordFor('asha')));
  const secrets = read(pilot.file, 'SELECT password AS text FROM people WHERE password IS NOT NULL UNION ALL SELECT seal FROM activity').map(row => row.text); assert.ok(secrets.length > 20); assert.deepEqual(secrets.filter(text => bytes.includes(text)), [JSON.parse(read(join(into, DATABASE), "SELECT detail FROM activity WHERE action='key.changed'")[0].detail).seal], 'only the noted end of the old record');
  assert.equal(read(join(into, DATABASE), 'SELECT (SELECT count(*) FROM sessions)+(SELECT count(*) FROM attempts) AS n')[0].n, 0);

  await pilot.close(); pilot.store = openPilotFolder(options(pilot, {dir:into, key:newKey})); await pilot.listen();
  for (const person of [asha, ravi, meera]) person.cookie = undefined;
  for (const name of ['asha', 'meera']) refused(await pilot.browser().signIn(name), 401, 'sign_in_failed');
  good(await meera.signIn('meera', done.temporaryPassword)); good(await meera.send('POST', '/password', {body:{currentPassword:done.temporaryPassword, newPassword:passwordFor('meera')}}));
  for (const [person, name] of [[asha, 'asha'], [ravi, 'ravi']]) {
    const {temporaryPassword} = good(await meera.send('POST', `/people/${person.id}/password`)); good(await person.signIn(name, temporaryPassword));
    good(await person.send('POST', '/password', {body:{currentPassword:temporaryPassword, newPassword:passwordFor(name)}}));
  }
  assert.deepEqual(await Promise.all([approved, reopened, waiting].map(see)), before);
  const after = (await asha.send('GET', url)).body; assert.equal(after.contentSha256, exported.contentSha256); assert.equal(contentSha256(after), exported.contentSha256); assert.deepEqual(after.approval, exported.approval);
  // Work goes on, and a request from before the change is refused.
  refused(await ravi.send('POST', waiting.path + '/reviews', {version:waiting.version, body:{submissionId:waiting.submission.id, decision:'approve', feedback:'', sourcesConsidered:true}}), 409, 'version_conflict');
  const now = good(await ravi.send('GET', waiting.path)); assert.equal(good(await ravi.send('POST', waiting.path + '/reviews', {version:now.version, body:{submissionId:now.submission.id, decision:'approve', feedback:'', sourcesConsidered:true}})).state, 'approved');
  const [change] = read(join(into, DATABASE), "SELECT detail FROM activity WHERE action='key.changed'"); assert.deepEqual(JSON.parse(change.detail).seal, done.oldEnd.seal);
  pilot.store.verify(); const backup = await makeBackup(options(pilot, {dir:into, key:newKey, to:join(pilot.root, 'backups')})); assert.equal(backup.manifest.counts.cases, 3);
});

test('a key change that cannot finish leaves the pilot as it was', async t => {
  const pilot = await startPilot(t), before = await caseAt(pilot, 'approved'), newKey = randomBytes(32), at = name => join(pilot.root, name);
  await assert.rejects(changeKey(options(pilot, {into:at('a'), newKey, admin:'asha'})), /not an active admin/);
  await assert.rejects(changeKey(options(pilot, {into:at('b'), newKey:pilot.key, admin:'meera'})), /same as the old one/);
  await assert.rejects(changeKey(options(pilot, {into:at('c'), newKey, key:randomBytes(32), admin:'meera'})), /key does not belong/);
  mkdirSync(at('used')); writeFileSync(join(at('used'), 'keep.txt'), 'mine'); await assert.rejects(changeKey(options(pilot, {into:at('used'), newKey, admin:'meera'})), /not empty/);
  // Someone saves while the copy is being made.
  let saved = false; const now = () => { if (!saved) { saved = true; pilot.store.backupMade('during'); } return pilot.time; };
  await assert.rejects(changeKey(options(pilot, {into:at('d'), newKey, admin:'meera', now})), /used during the key change/); assert.ok(saved);
  for (const name of ['a', 'b', 'c', 'd']) { assert.ok(existsSync(join(at(name), UNFINISHED))); assert.throws(() => openPilotFolder(options(pilot, {dir:at(name)})), /did not finish/); }
  assert.equal(good(await pilot.asha.send('GET', before.path)).state, 'approved');
});

test('an older or altered record does not match what was kept elsewhere', async t => {
  const pilot = await startPilot(t), kept = []; await caseAt(pilot, 'approved');
  const {folder} = await makeBackup(options(pilot, {to:join(pilot.root, 'backups')}));
  await swap(pilot, () => {}); pilot.store.close(); pilot.store = openPilotStore(options(pilot, {file:pilot.file, onActivity:entry => kept.push({store:pilot.store.storeId, ...entry})}));
  pilot.server.close(); await pilot.listen(); for (const [person, name] of [[pilot.asha, 'asha'], [pilot.ravi, 'ravi'], [pilot.meera, 'meera']]) { person.cookie = undefined; await person.signIn(name); }
  const item = await caseAt(pilot, 'approved'); assert.ok(kept.length > 8);
  // What leaves the server names no person and holds no wording.
  assert.doesNotMatch(JSON.stringify(kept), /Asha|training|Added|revision \d/); assert.deepEqual(Object.keys(kept[0]), ['store', 'key', 'seq', 'at', 'action', 'person', 'case', 'revision', 'seal']);
  const last = checkRecord(options(pilot, {kept})); assert.deepEqual([last.wrong, last.checked, last.lastEvent.seal], [[], kept.length, kept.at(-1).seal]);
  for (const change of [{seal:'0'.repeat(64)}, {at:'2026-01-01T00:00:00.000Z'}, {person:'person-0'}, {action:'case.exported'}, {store:'store-other'}]) assert.equal(checkRecord(options(pilot, {kept:[...kept.slice(1), {...kept[0], ...change}]})).wrong.length, 1);

  // The whole database is replaced by an older one. Its own checks pass, but the kept entries give it away.
  const older = join(pilot.root, 'older'); mkdirSync(older); cpSync(join(folder, DATABASE), join(older, DATABASE));
  const swapped = checkRecord(options(pilot, {dir:older, kept})); assert.equal(swapped.wrong.length, kept.length); assert.match(swapped.wrong[0], /missing/);
  assert.deepEqual(checkRecord(options(pilot, {dir:older})).wrong, [], 'without kept entries it cannot be seen');
  // It is worked in again, so the numbers exist once more, but with other entries.
  const store = openPilotFolder(options(pilot, {dir:older})); for (let i = 0; i < kept.length + 2; i++) store.backupMade(`x${i}`); store.close();
  assert.match(checkRecord(options(pilot, {dir:older, kept})).wrong[0], /not the one that was noted/);
  // After a key change, the older notes still match by their facts, and new ones by their seal.
  const into = join(pilot.root, 'new'), newKey = randomBytes(32); await changeKey(options(pilot, {into, newKey, admin:'meera'}));
  assert.deepEqual(checkRecord(options(pilot, {dir:into, key:newKey, kept})).wrong, []); assert.equal(checkRecord(options(pilot, {dir:into, key:newKey, kept:[{...kept[0], action:'case.exported'}]})).wrong.length, 1);
  assert.ok(item.id);
});

test('a visitor who leaves halfway is not reported as a server problem', async t => {
  const pilot = await startPilot(t), {asha} = pilot, gone = new Promise(done => pilot.server.once('connection', socket => socket.on('close', done)));
  const socket = connect(pilot.port, '127.0.0.1'); socket.on('error', () => {});
  socket.write(`POST /api/pilot/cases HTTP/1.1\r\nHost: ${pilot.host}\r\nOrigin: http://${pilot.host}\r\nX-Ruthless-Pilot: 1\r\nCookie: ${asha.cookie}\r\nContent-Type: application/json\r\nContent-Length: 500\r\n\r\n{"title`);
  await new Promise(done => pilot.server.once('request', done)); socket.resetAndDestroy(); await gone; await new Promise(done => setImmediate(done));
  assert.deepEqual(pilot.reports, []); assert.deepEqual(good(await asha.send('GET', '/cases')).cases, []);
});

const rule = {approvedBy:'Test owner', approvedOn:'2026-12-01', closedCasesDays:30, backupsDays:10, newestBackupsKept:1, holds:[]};
test('a retention code only applies to the exact backup locations previewed', async t => {
  const pilot = await startPilot(t);
  const backups = join(pilot.root, 'backups'), mirror = join(pilot.root, 'mirror');
  const old = await makeBackup(options(pilot, {to:backups}));
  pilot.time += 11 * DAY;
  await makeBackup(options(pilot, {to:backups}));
  cpSync(backups, mirror, {recursive:true});
  const request = options(pilot, {backups, rule});
  const {code} = planRetention(request);
  assert.throws(() => applyRetention({...request, backups:mirror, code}), /not the code/);
  renameSync(old.folder, join(backups, 'different-name'));
  assert.throws(() => applyRetention({...request, code}), /not the code/);
  assert.equal(readdirSync(mirror).length, 2);
  assert.equal(readdirSync(backups).length, 2);
});

test('a changed backup file invalidates the retention list before any case is removed', async t => {
  const pilot = await startPilot(t), item = await caseAt(pilot, 'approved');
  const backups = join(pilot.root, 'backups');
  const old = await makeBackup(options(pilot, {to:backups}));
  pilot.time += 31 * DAY;
  const latest = await makeBackup(options(pilot, {to:backups}));
  const request = options(pilot, {backups, rule});
  const plan = planRetention(request);
  assert.deepEqual(plan.cases.map(row => row.id), [item.id]);
  cpSync(join(latest.folder, DATABASE), join(old.folder, DATABASE));
  assert.throws(() => applyRetention({...request, code:plan.code}), /changed|not the code/);
  assert.ok(pilot.store.hasCase(item.id));
  assert.ok(existsSync(join(old.folder, DATABASE)));
});

test('retention counts only backups of this pilot even when another pilot uses the same key', async t => {
  const pilot = await startPilot(t), backups = join(pilot.root, 'backups');
  const here = await makeBackup(options(pilot, {to:backups}));
  const dir = join(pilot.root, 'second');
  mkdirSync(dir);
  openPilotStore(options(pilot, {file:join(dir, DATABASE), create:true})).close();
  pilot.time += 11 * DAY;
  const other = await makeBackup(options(pilot, {dir, to:backups}));
  const plan = planRetention(options(pilot, {backups, rule}));
  assert.deepEqual(plan.backups, []);
  assert.deepEqual(plan.kept.backups.map(item => item.id), [here.manifest.id]);
  assert.ok(plan.kept.other.some(name => join(backups, name) === other.folder));
});

test('a damaged newest backup cannot displace the last intact copy', async t => {
  const pilot = await startPilot(t), backups = join(pilot.root, 'backups');
  const intact = await makeBackup(options(pilot, {to:backups}));
  pilot.time += 11 * DAY;
  const broken = await makeBackup(options(pilot, {to:backups}));
  writeFileSync(join(broken.folder, DATABASE), 'incomplete copy');
  const plan = planRetention(options(pilot, {backups, rule}));
  assert.deepEqual(plan.backups, []);
  assert.deepEqual(plan.kept.backups.map(item => item.id), [intact.manifest.id]);
});

test('nothing is deleted without a complete rule and the code of the list', async t => {
  const pilot = await startPilot(t), item = await caseAt(pilot, 'approved'), backups = join(pilot.root, 'backups'), at = extra => options(pilot, {backups, rule, ...extra});
  await makeBackup(options(pilot, {to:backups})); pilot.time += 11 * DAY; await makeBackup(options(pilot, {to:backups})); pilot.time += 20 * DAY;
  const file = readFileSync(pilot.file), names = readdirSync(backups), same = () => { assert.deepEqual(readFileSync(pilot.file), file); assert.deepEqual(readdirSync(backups), names); };
  const kept = planRetention(at({rule:undefined})); assert.deepEqual(Object.keys(kept), ['kept']); assert.deepEqual(kept.kept.cases.map(row => [row.state, row.count]), [['approved', 1]]); assert.equal(kept.kept.backups.length, 2);
  const plan = planRetention(at()); assert.deepEqual(plan.cases.map(row => row.id), [item.id]); assert.deepEqual(plan.backups.map(row => row.name), [names[0]]); same();
  const wrong = {approvedBy:[undefined, '', ' ', 'a\nb', 5], approvedOn:[undefined, 'yesterday', '2026-02-31', '2026-1-1'], closedCasesDays:[undefined, null, 0, -1, 1.5, '30', Infinity], backupsDays:[undefined, 0, '1'], newestBackupsKept:[undefined, 0], holds:[undefined, 'case-1', [1]], other:[1]};
  for (const [name, values] of Object.entries(wrong)) for (const value of values) for (const run of [planRetention, applyRetention]) assert.throws(() => run(at({rule:{...rule, [name]:value}, code:plan.code})), new RegExp(`not complete[^]*${name}:`), `${name} ${value}`);
  for (const value of [null, [], 'x', 5]) assert.throws(() => applyRetention(at({rule:value, code:plan.code})), /not complete/);
  for (const code of [undefined, '', 'x', plan.code.toUpperCase() + '0', planRetention(at({rule:{...rule, closedCasesDays:31}})).code]) assert.throws(() => applyRetention(at({code})), /not the code/);
  assert.throws(() => planRetention(at({rule:{...rule, holds:['case-typo']}})), /not here: case-typo/); same();
  good(await pilot.browser().signIn('asha'));
});

test('an approved rule deletes exactly its list, and everything else still works', async t => {
  const pilot = await startPilot(t), {asha, ravi, meera} = pilot, backups = join(pilot.root, 'backups'), at = extra => options(pilot, {backups, rule, ...extra});
  const gone = await caseAt(pilot, 'approved'), held = await caseAt(pilot, 'approved'), open = await caseAt(pilot, 'draft'), reviewing = await caseAt(pilot, 'in_review'), again = await caseAt(pilot, 'approved');
  // One closed case was reopened and closed once more before that, so it has a reason on file.
  const back = await caseAt(pilot, 'approved'); let now = good(await ravi.send('POST', back.path + '/reopen', {version:good(await ravi.send('GET', back.path)).version, body:{reason:'Because.'}}));
  now = good(await asha.send('PUT', back.path + '/brief', {version:now.version, body:{...brief, judgment:'New.'}})); now = good(await asha.send('POST', back.path + '/submit', {version:now.version}));
  good(await ravi.send('POST', back.path + '/reviews', {version:now.version, body:{submissionId:now.submission.id, decision:'approve', feedback:'', sourcesConsidered:true}}));
  const first = await makeBackup(options(pilot, {to:backups})); pilot.time += 22 * DAY; const middle = await makeBackup(options(pilot, {to:backups})); pilot.time += 9 * DAY; for (const [person, name] of [[asha, 'asha'], [ravi, 'ravi'], [meera, 'meera']]) await person.signIn(name);
  const recent = await caseAt(pilot, 'approved'); await makeBackup(options(pilot, {to:backups})); mkdirSync(join(backups, 'my notes')); writeFileSync(join(backups, 'my notes', 'a.txt'), 'mine');
  cpSync(first.folder, join(backups, 'edited'), {recursive:true}); writeFileSync(join(backups, 'edited', MANIFEST), readFileSync(join(first.folder, MANIFEST), 'utf8').replace(/"cases": \d+/, '"cases": 99'));
  const exported = async item => { const {exportedAt, ...rest} = (await asha.send('GET', `${item.path}/export?revision=${item.revision}&format=json`)).body; return rest; }, kept = await Promise.all([held, recent].map(exported));

  const strict = {...rule, holds:[held.id]}, plan = planRetention(at({rule:strict})); assert.deepEqual(plan.cases.map(row => row.id).sort(), [gone.id, again.id, back.id].sort()); assert.deepEqual(plan.kept.other.sort(), ['edited', 'my notes']);
  // A listed case changes before the deletion, so the code no longer fits.
  good(await meera.send('DELETE', `${again.path}/members/${ravi.id}`)); assert.throws(() => applyRetention(at({rule:strict, code:plan.code})), /not the code/); good(await asha.send('GET', gone.path));
  const next = planRetention(at({rule:strict})); assert.deepEqual(next.cases.map(row => row.id).sort(), [gone.id, back.id].sort());
  // The same check again inside the deletion itself, for a change after the code was compared.
  const versionOf = async item => good(await asha.send('GET', item.path)).version;
  for (const wrong of [{version:'0-00000000'}, {id:recent.id, version:await versionOf(recent)}, {id:open.id, version:await versionOf(open)}]) assert.throws(() => pilot.store.deleteCases([{...next.cases[0]}, {...next.cases[1], ...wrong}], next.before, strict), /changed after the list was made/);
  for (const item of [gone, back]) good(await asha.send('GET', item.path));
  const sealed = read(pilot.file, `SELECT nonce FROM revisions WHERE case_id IN ('${gone.id}','${back.id}') UNION ALL SELECT nonce FROM reviews WHERE case_id IN ('${gone.id}','${back.id}') UNION ALL SELECT nonce FROM reasons`).map(row => Buffer.from(row.nonce).toString('latin1')), left = () => { const bytes = readFileSync(pilot.file).toString('latin1'); return sealed.filter(nonce => bytes.includes(nonce)).length; };
  assert.ok(sealed.length > 8); assert.equal(left(), sealed.length); applyRetention(at({rule:strict, code:next.code})); assert.equal(left(), 0, 'nothing stays behind in the file'); assert.throws(() => applyRetention(at({rule:strict, code:next.code})), /not the code/);

  for (const person of [asha, ravi, meera]) for (const item of [gone, back]) refused(await person.send('GET', item.path), 404, 'case_not_found');
  for (const table of ['cases', 'members', 'revisions', 'submissions', 'reviews']) assert.equal(read(pilot.file, `SELECT count(*) AS n FROM ${table} WHERE ${table === 'cases' ? 'id' : 'case_id'} IN ('${gone.id}','${back.id}')`)[0].n, 0, table);
  assert.equal(read(pilot.file, 'SELECT count(*) AS n FROM reasons')[0].n, 0);
  assert.deepEqual(await Promise.all([held, recent].map(exported)), kept); for (const item of [open, reviewing, again]) good(await asha.send('GET', item.path));
  const entries = good(await meera.send('GET', '/activity')).events.filter(event => event.action === 'case.deleted'); assert.deepEqual(entries.map(event => event.caseId).sort(), [gone.id, back.id].sort());
  assert.match(entries[0].summary, /approved by Test owner on 2026-12-01/);
  assert.deepEqual(readdirSync(backups).filter(name => name.startsWith('pilot-')).length, 2); assert.ok(!existsSync(first.folder)); assert.ok(existsSync(join(middle.folder, MANIFEST)), 'nine days old, under a ten-day rule'); assert.equal(readFileSync(join(backups, 'my notes', 'a.txt'), 'utf8'), 'mine');

  // The pilot opens again, and a later backup, restore and key change work without the deleted cases.
  await swap(pilot, () => {}); const {folder} = await makeBackup(options(pilot, {to:join(pilot.root, 'later')})), into = join(pilot.root, 'restored'); await restoreBackup(options(pilot, {from:folder, into, admin:'meera'}));
  await changeKey(options(pilot, {into:join(pilot.root, 'rekeyed'), newKey:randomBytes(32), admin:'meera'}));
  // Content put back by hand, or a case removed by hand, is still noticed.
  for (const [name, sql, message] of [['by-hand', `PRAGMA foreign_keys=OFF; DELETE FROM reviews WHERE case_id='${held.id}'; DELETE FROM submissions WHERE case_id='${held.id}'; DELETE FROM members WHERE case_id='${held.id}'; DELETE FROM revisions WHERE case_id='${held.id}'; DELETE FROM cases WHERE id='${held.id}'`, /case is missing/],
    ['put-back', `INSERT INTO reasons SELECT seq, x'00', x'00', x'00' FROM activity WHERE case_id='${back.id}' AND action='case.reopened'`, /does not fit the case/]]) {
    const dir = join(pilot.root, name); mkdirSync(dir); cpSync(pilot.file, join(dir, DATABASE)); const db = new DatabaseSync(join(dir, DATABASE)); db.exec(sql); db.close(); assert.throws(() => openPilotFolder(options(pilot, {dir})), message, name);
  }
});

test('the commands work from setup to a hosted pilot, and print no secret twice', async t => {
  const pilot = await startPilot(t), root = join(pilot.root, 'cli'), script = fileURLToPath(new URL('../scripts/pilot.mjs', import.meta.url)); mkdirSync(root);
  const env = {...process.env, INIT_CWD:root, RUTHLESS_PILOT_DIR:'data', RUTHLESS_PILOT_KEY_FILE:'keys/pilot.key'}, run = (args, more) => { const {status, stdout, stderr} = spawnSync(process.execPath, [script, ...args], {cwd:root, env:{...env, ...more}, encoding:'utf8'}); return {status, text:stdout + stderr}; };
  const works = (...args) => { const {status, text} = run(args); assert.equal(status, 0, text); return text; }, stops = (args, message, more) => { const {status, text} = run(args, more); assert.equal(status, 1, text); assert.match(text, message); assert.doesNotMatch(text, /\n\s+at /, 'no stack trace'); };
  const first = works('setup', '--admin', 'meera', '--name', 'Meera'), password = /shown once: (\S+)/.exec(first)[1]; assert.match(first, /works for 24 hours/); stops(['setup', '--agency'], /already a pilot/);
  const reset = works('reset-admin', '--admin', 'meera'); assert.notEqual(/shown once: (\S+)/.exec(reset)[1], password); stops(['reset-admin', '--admin', 'asha'], /not an active admin/);
  const record = works('check-record'), [, entry, seal] = /Last entry (\d+): (\w+)/.exec(record); assert.match(record, /cannot show whether an older copy/);
  assert.match(works('check-record', '--entry', entry, '--seal', seal), /All 1 entries/); stops(['check-record', '--entry', entry, '--seal', 'wrong'], /may have been replaced/); stops(['check-record', '--entry', entry], /both --entry and --seal/);
  stops(['change-key', '--into', 'data/new', '--new-key', 'keys/new.key', '--admin', 'meera'], /outside the data folder/); stops(['change-key', '--into', 'new', '--new-key', 'new/new.key', '--admin', 'meera'], /key file outside/); stops(['change-key', '--into', 'new', '--new-key', 'keys/pilot.key', '--admin', 'meera'], /already a file/);
  stops(['change-key', '--into', 'failed', '--new-key', 'keys/failed.key', '--admin', 'asha'], /not an active admin/); assert.ok(!existsSync(join(root, 'keys/failed.key')));
  assert.match(works('change-key', '--into', 'new', '--new-key', 'keys/new.key', '--admin', 'meera'), /old key still opens/); works('check-record');
  const moved = {RUTHLESS_PILOT_DIR:'new', RUTHLESS_PILOT_KEY_FILE:'keys/new.key'}; assert.equal(run(['check-record'], moved).status, 0); stops(['check-record'], /key does not belong/, {RUTHLESS_PILOT_DIR:'new'});
  works('backup', '--to', 'backups'); assert.match(works('retention', '--backups', 'backups'), /nothing is deleted[^]*1 backups/); writeFileSync(join(root, 'rule.json'), JSON.stringify({...rule, approvedBy:undefined}));
  stops(['retention', '--rule', 'rule.json'], /approvedBy: who approved/); stops(['retention', '--delete', 'x'], /without an approved rule/); writeFileSync(join(root, 'rule.json'), JSON.stringify(rule));
  const listed = works('retention', '--backups', 'backups', '--rule', 'rule.json'); assert.match(listed, /only a list/); works('retention', '--backups', 'backups', '--rule', 'rule.json', '--delete', /--delete (\w+)/.exec(listed)[1]); assert.equal(readdirSync(join(root, 'backups')).length, 1);
  stops(['nothing'], /Use one of: setup, start, host/); stops(['host'], /Add --config/); stops(['host', '--config', 'missing.json'], /missing or is not valid JSON/);
  const keys = ['pilot.key', 'new.key'].map(name => readFileSync(join(root, 'keys', name), 'utf8').trim()); assert.ok(keys.every(key => !(first + reset + record + listed).includes(key)));

  // A hosted pilot as a program of its own, with the log it writes for another computer.
  const tls = testCertificate(['127.0.0.1']), service = await startSignInService(t, {tls, now:Date.now}); service.next = 'meera';
  Object.assign(env, {RUTHLESS_PILOT_DIR:'hosted', RUTHLESS_PILOT_KEY_FILE:'keys/hosted.key'}); assert.match(works('setup', '--agency'), /no accounts yet/);
  const free = await new Promise(done => { const server = createServer(); server.listen(0, '127.0.0.1', () => { const {port} = server.address(); server.close(() => done(port)); }); });
  const save = (name, text) => writeFileSync(join(root, name), text, {mode:0o600}), origin = `https://127.0.0.1:${free}`; save('cert.pem', tls.cert); save('key.pem', tls.key); save('secret', service.clientSecret); service.returnTo = `${origin}/api/pilot/sign-in/return`;
  save('host.json', JSON.stringify({origin, listen:{host:'127.0.0.1', port:free, certificateFile:'cert.pem', privateKeyFile:'key.pem'}, signIn:{issuer:service.issuer, clientId:service.clientId, clientSecretFile:'secret', caFile:'cert.pem', rolesClaim:'groups', roles:groups, mfa:{claim:'amr', values:['mfa']}}}));
  const child = spawn(process.execPath, [script, 'host', '--config', 'host.json'], {cwd:root, env, stdio:['ignore', 'pipe', 'pipe', 'ipc']}); let text = ''; for (const stream of [child.stdout, child.stderr]) stream.on('data', part => { text += part; });
  const ended = new Promise(done => child.on('exit', done)); t.after(() => child.kill());
  for (let i = 0; i < 100 && !text.includes('is running'); i++) await new Promise(done => setTimeout(done, 100)); assert.match(text, /agency pilot is running/);
  const {get} = await import('node:https'), ask = (url, headers = {}) => new Promise((done, failed) => get(url, {ca:tls.cert, agent:false, headers}, reply => { const parts = []; reply.on('data', part => parts.push(part)).on('end', () => done({status:reply.statusCode, headers:reply.headers, text:Buffer.concat(parts).toString()})); }).on('error', failed));
  const page = await ask(`${origin}/pilot/`); assert.equal(page.status, 200); assert.equal(page.headers['strict-transport-security'], 'max-age=31536000'); assert.match(page.headers['content-security-policy'], /frame-ancestors 'none'/); assert.equal((await ask(`${origin}/index.html`)).status, 404, 'the desktop pages are not served');
  const start = await ask(`${origin}/api/pilot/sign-in`), away = await ask(start.headers.location), back = await ask(away.headers.location, {Cookie:start.headers['set-cookie'][0].split(';')[0]}); assert.equal(back.headers.location, '/pilot/', text);
  child.disconnect(); await ended; save('activity.log', text.split('\n').map(line => `2026-12-28T10:00:00Z host ${line}`).join('\n'));
  assert.match(works('check-record', '--log', 'activity.log'), /All 3 entries/); assert.ok(!text.includes(service.clientSecret) && !text.includes('meera'), 'the log holds no secret and no name');
  works('backup', '--to', 'hosted-backups'); assert.match(works('restore', '--from', join('hosted-backups', readdirSync(join(root, 'hosted-backups'))[0]), '--into', 'hosted-again', '--admin', 'meera@agency.example'), /signs in through the agency/);
});
