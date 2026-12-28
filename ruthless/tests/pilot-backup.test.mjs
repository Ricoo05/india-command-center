import assert from 'node:assert/strict';
import {cpSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {randomBytes} from 'node:crypto';
import test from 'node:test';
import {Worker} from 'node:worker_threads';
import {DATABASE, MANIFEST, UNFINISHED, makeBackup, openPilotFolder, restoreBackup} from '../backend/pilot-backup.mjs';
import {openPilotStore} from '../backend/pilot-store.mjs';
import {brief, caseAt, passwordFor, samples, startPilot} from './support/pilot.mjs';

const good = reply => { assert.ok(reply.status < 300, reply.text); return reply.body.case ?? reply.body; };
const approve = item => ({submissionId:item.submission.id, decision:'approve', feedback:'', sourcesConsidered:true});
// The test pilot keeps its database beside its folder, so point the backup at a folder that holds it.
const options = (pilot, extra) => ({key:pilot.key, now:() => pilot.time, passwordCost:1024, ...extra});
const backupOf = (pilot, to = join(pilot.root, 'backups')) => makeBackup(options(pilot, {dir:pilot.root, to}));

test('a backup made during use restores into an empty folder with everything in place', async t => {
  const pilot = await startPilot(t), {asha, ravi, meera} = pilot;
  const approved = await caseAt(pilot, 'approved'), waiting = await caseAt(pilot, 'in_review');
  const leaver = await pilot.add('leaver', 'Leaver', 'reviewer'), disabled = await pilot.add('gone', 'Gone earlier', 'analyst');
  good(await meera.send('PUT', `${waiting.path}/members/${leaver.id}`));
  good(await meera.send('PATCH', `/people/${disabled.id}`, {body:{active:false}}));
  const pending = good(await ravi.send('GET', waiting.path)), before = good(await asha.send('GET', approved.path));
  const exported = (await asha.send('GET', `${approved.path}/export?revision=${approved.revision}&format=json`)).body;

  // A save is on its way when the backup starts.
  let busy = true, saves = 0, item = await caseAt(pilot, 'draft');
  const writing = (async () => { while (busy) { item = {...item, ...good(await asha.send('PUT', item.path + '/brief', {version:item.version, body:{...brief, judgment:`Save ${saves++}`}}))}; } })();
  while (saves < 2) await new Promise(setImmediate);
  const {folder, manifest} = await backupOf(pilot);
  busy = false; await writing;
  assert.equal(good(await asha.send('GET', item.path)).brief.judgment, `Save ${saves - 1}`, 'that save still went through'); assert.deepEqual(readdirSync(folder).sort(), [MANIFEST, DATABASE]);

  // After the backup, a reviewer loses access and the account. The backup cannot know.
  good(await meera.send('DELETE', `${waiting.path}/members/${leaver.id}`)); good(await meera.send('PATCH', `/people/${leaver.id}`, {body:{active:false}}));
  assert.equal(good(await meera.send('GET', '/activity')).events.find(event => event.action === 'backup.created').summary, `Made backup ${manifest.id}`);

  const into = join(pilot.root, 'restored'), result = await restoreBackup(options(pilot, {from:folder, into, admin:'meera'}));
  assert.ok(!existsSync(join(into, UNFINISHED))); assert.ok(result.seconds < 30);
  assert.deepEqual(result.people.filter(person => person.active).map(person => person.username), ['meera']);
  assert.deepEqual(result.people.find(person => person.username === 'leaver').cases.map(item => item.id), [waiting.id], 'the list shows access to check again');

  // Carry on from the restored folder.
  const old = {asha:asha.cookie, meera:meera.cookie}, port = pilot.port;
  await pilot.close(); pilot.store = openPilotFolder(options(pilot, {dir:into})); await pilot.listen();
  for (const cookie of Object.values(old)) assert.equal((await pilot.browser().send('GET', '/cases', {headers:{Cookie:cookie.replace(`_${port}=`, `_${pilot.port}=`)}})).body.error, 'session_ended');
  assert.equal((await meera.signIn('meera')).status, 401, 'old passwords are not restored');
  assert.equal(good(await meera.signIn('meera', result.temporaryPassword)).mustChangePassword, true);
  good(await meera.send('POST', '/password', {body:{currentPassword:result.temporaryPassword, newPassword:'fresh password after restore'}}));
  const people = good(await meera.send('GET', '/people')).people, sample = samples['people.after-restore'].response.people;
  assert.deepEqual(Object.keys(people[0]).sort(), Object.keys(sample[0]).sort());
  assert.deepEqual(people.map(person => [person.username, person.active, person.inactiveReason]), [['asha', false, 'restored'], ['gone', false, 'disabled'], ['leaver', false, 'restored'], ['meera', true, null], ['ravi', false, 'restored']]);
  assert.equal((await asha.signIn('asha')).status, 401); assert.equal((await pilot.browser().signIn('leaver')).status, 401);

  for (const [session, username] of [[asha, 'asha'], [ravi, 'ravi']]) {
    const {temporaryPassword} = (await meera.send('PATCH', `/people/${session.id}`, {body:{active:true}})).body;
    good(await session.signIn(username, temporaryPassword)); good(await session.send('POST', '/password', {body:{currentPassword:temporaryPassword, newPassword:passwordFor(username)}}));
  }
  const {version:_, ...after} = good(await asha.send('GET', approved.path)), {version:__, ...expected} = before;
  assert.deepEqual(after, expected, 'revisions, evidence, reviews and access are identical');
  const again = (await asha.send('GET', `${approved.path}/export?revision=${approved.revision}&format=json`)).body;
  assert.deepEqual({...again, exportedAt:0}, {...exported, exportedAt:0});

  // An approval written before the restore is refused, and a fresh one works.
  const late = await ravi.send('POST', waiting.path + '/reviews', {version:pending.version, body:approve(pending)});
  assert.equal(late.body.error, 'version_conflict');
  const now = good(await ravi.send('GET', waiting.path)); assert.equal(now.version.split('-')[0], pending.version.split('-')[0]); assert.notEqual(now.version, pending.version);
  assert.equal(good(await ravi.send('POST', waiting.path + '/reviews', {version:now.version, body:approve(now)})).state, 'approved');
  const {events} = good(await meera.send('GET', '/activity')), restored = events.find(event => event.action === 'backup.restored');
  assert.equal(restored.seq, manifest.lastEvent.number + 1); assert.ok(restored.summary.includes(manifest.id) && restored.summary.includes(manifest.madeAt));
  pilot.store.verify();

  // Restoring the same backup twice gives different tokens each time.
  const twice = join(pilot.root, 'twice'); await restoreBackup(options(pilot, {from:folder, into:twice, admin:'meera'}));
  const epoch = dir => { const db = new DatabaseSync(join(dir, DATABASE), {readOnly:true}); const {value} = db.prepare("SELECT value FROM meta WHERE key='epoch'").get(); db.close(); return value; };
  assert.notEqual(epoch(into), epoch(twice));
});

test('a check and a backup work while another program keeps writing', async t => {
  const pilot = await startPilot(t); await caseAt(pilot, 'approved');
  const writer = new Worker(`
    const {workerData:{store, file, key}, parentPort} = require('node:worker_threads');
    import(store).then(({openPilotStore}) => {
      const pilot = openPilotStore({file, key:Buffer.from(key)}); let going = true, count = 0;
      parentPort.on('message', () => { going = false; });
      (function write() { if (!going) { pilot.close(); parentPort.postMessage(count); parentPort.close(); return; } pilot.backupMade('test-' + count++); if (count === 1) parentPort.postMessage('ready'); setTimeout(write, 2); })();
    });`, {eval:true, workerData:{store:new URL('../backend/pilot-store.mjs', import.meta.url).href, file:pilot.file, key:pilot.key}});
  t.after(() => writer.terminate());
  const next = () => new Promise((done, failed) => { writer.once('message', done); writer.once('error', failed); });
  await next();
  for (let i = 0; i < 8; i++) openPilotFolder(options(pilot, {dir:pilot.root})).close();
  const {manifest} = await backupOf(pilot); assert.ok(manifest.counts.events > 10);
  const stopped = next(); writer.postMessage('stop'); assert.ok(await stopped > 1);
  pilot.store.verify();
});

test('a finished backup is not reported as lost when it cannot be recorded', async t => {
  const pilot = await startPilot(t); await caseAt(pilot, 'approved');
  const busy = new DatabaseSync(pilot.file); busy.exec('BEGIN IMMEDIATE');
  const to = join(pilot.root, 'backups');
  try { await assert.rejects(makeBackup(options(pilot, {dir:pilot.root, to, patience:0})), /complete and checked.*too busy to note it/); } finally { busy.exec('ROLLBACK'); busy.close(); }
  const [name] = readdirSync(to); assert.match(name, /^pilot-/);
  await restoreBackup(options(pilot, {from:join(to, name), into:join(pilot.root, 'back'), admin:'meera'}));
});

test('a backup holds no passwords, sessions or key', async t => {
  const pilot = await startPilot(t); await caseAt(pilot, 'approved');
  const live = readFileSync(pilot.file).toString('latin1'); assert.match(live, /scrypt\$/);
  const {folder} = await backupOf(pilot), files = readdirSync(folder).map(name => readFileSync(join(folder, name)).toString('latin1')).join('');
  for (const secret of ['scrypt$', brief.judgment, brief.title, pilot.key.toString('hex'), pilot.key.toString('latin1'), pilot.asha.cookie.split('=')[1]]) assert.ok(!files.includes(secret));
  const db = new DatabaseSync(join(folder, DATABASE), {readOnly:true});
  assert.equal(db.prepare('SELECT (SELECT count(*) FROM sessions)+(SELECT count(*) FROM attempts)+(SELECT count(*) FROM people WHERE password IS NOT NULL) AS n').get().n, 0); db.close();
});

test('a broken, altered or incomplete backup is refused, and never looks finished', async t => {
  const pilot = await startPilot(t); await caseAt(pilot, 'approved');
  const {folder} = await backupOf(pilot), attempts = [];
  const change = (name, edit) => value => { const file = join(value, name); writeFileSync(file, edit(readFileSync(file))); };
  const manifest = edit => change(MANIFEST, bytes => JSON.stringify(edit(JSON.parse(bytes))));
  const broken = [
    ['no manifest', /no manifest/, async dir => { const {rmSync} = await import('node:fs'); rmSync(join(dir, MANIFEST)); }],
    ['no database', /missing from the backup/, async dir => { const {rmSync} = await import('node:fs'); rmSync(join(dir, DATABASE)); }],
    ['cut short', /not the one the manifest describes/, change(DATABASE, bytes => bytes.subarray(0, bytes.length / 2))],
    ['one byte changed', /not the one the manifest describes/, change(DATABASE, bytes => { bytes[bytes.length - 100] ^= 1; return bytes; })],
    ['manifest cut short', /cannot be read/, change(MANIFEST, bytes => bytes.subarray(0, 40))],
    ['counts edited', /changed after the backup/, manifest(value => ({...value, counts:{...value.counts, cases:9}}))],
    ['time edited', /changed after the backup/, manifest(value => ({...value, madeAt:'2027-01-01T00:00:00.000Z'}))],
    ['other version', /unsupported version/, manifest(value => ({...value, databaseVersion:2}))],
  ];
  for (const [index, [name, message, damage]] of broken.entries()) {
    const from = join(pilot.root, `broken-${index}`), into = join(pilot.root, `into-${index}`); cpSync(folder, from, {recursive:true}); await damage(from);
    await assert.rejects(restoreBackup(options(pilot, {from, into, admin:'meera'})), message, name); attempts.push(into);
  }
  await assert.rejects(restoreBackup(options(pilot, {from:folder, into:join(pilot.root, 'wrong-key'), admin:'meera', key:randomBytes(32)})), /not the key/);
  for (const admin of ['asha', 'nobody']) { const into = join(pilot.root, `admin-${admin}`); await assert.rejects(restoreBackup(options(pilot, {from:folder, into, admin})), /not an active admin/); attempts.push(into); }
  for (const into of attempts.filter(existsSync)) assert.throws(() => openPilotFolder(options(pilot, {dir:into})), /did not finish/);

  const used = join(pilot.root, 'used'); mkdirSync(used); writeFileSync(join(used, 'keep.txt'), 'mine');
  await assert.rejects(restoreBackup(options(pilot, {from:folder, into:used, admin:'meera'})), /not empty/); assert.deepEqual(readdirSync(used), ['keep.txt']);
});

test('edits made directly in the database are found, and stop the pilot and its backups', async t => {
  const pilot = await startPilot(t), first = await caseAt(pilot, 'approved'), second = await caseAt(pilot, 'in_review'), kiran = await pilot.add('kiran', 'Kiran', 'reviewer');
  await pilot.close();
  const edits = {
    'a role': [`UPDATE people SET role='admin' WHERE id='${pilot.asha.id}'`, /account does not match/],
    'an account switched on or off': [`UPDATE people SET active=0 WHERE id='${pilot.asha.id}'`, /account does not match/],
    'case access': [`INSERT INTO members VALUES('${second.id}','${kiran.id}',1)`, /access list/],
    'a case state': [`UPDATE cases SET state='approved', approved_revision=revision WHERE id='${second.id}'`, /state does not match/],
    'an approved revision number': [`UPDATE cases SET approved_revision=1 WHERE id='${first.id}'`, /state does not match/],
    'a review decision': [`UPDATE reviews SET decision='request_changes' WHERE case_id='${first.id}'`, /review 1 cannot be opened/],
    'the reviewer': [`UPDATE reviews SET person_id='${kiran.id}' WHERE case_id='${first.id}'`, /review 1 cannot be opened/],
    'the author of a revision': [`UPDATE revisions SET person_id='${pilot.ravi.id}' WHERE case_id='${first.id}' AND revision=3`, /cannot be opened/],
    'content moved between cases': [`UPDATE revisions SET (nonce,ciphertext,tag)=(SELECT nonce,ciphertext,tag FROM revisions WHERE case_id='${second.id}' AND revision=2) WHERE case_id='${first.id}' AND revision=2`, /cannot be opened/],
    'an activity entry': ["UPDATE activity SET summary='Nothing happened' WHERE seq=6", /damaged at entry 6/],
    'a removed activity entry': ['DELETE FROM activity WHERE seq=(SELECT max(seq) FROM activity)', /newest activity entries are missing/],
    'a removed submission': ["PRAGMA foreign_keys=OFF; DELETE FROM reviews; DELETE FROM submissions", /reviews do not match/],
    'who changed a case last': [`UPDATE cases SET updated_by='${pilot.ravi.id}' WHERE id='${second.id}'`, /state does not match/],
    'a training flag': [`UPDATE cases SET training=0 WHERE id='${first.id}'`, /state does not match/],
  };
  for (const [name, [sql, message]] of Object.entries(edits)) {
    const dir = join(pilot.root, name.replace(/\W/g, '-')); mkdirSync(dir); cpSync(pilot.file, join(dir, DATABASE));
    const db = new DatabaseSync(join(dir, DATABASE)); db.exec(sql); db.close();
    assert.throws(() => openPilotFolder(options(pilot, {dir})), message, name);
    const to = join(dir, 'backups'); await assert.rejects(makeBackup(options(pilot, {dir, to})), message, name); assert.ok(!existsSync(to), 'no backup is left behind');
  }
  pilot.store = openPilotStore(options(pilot, {file:pilot.file})); await pilot.listen();
});
