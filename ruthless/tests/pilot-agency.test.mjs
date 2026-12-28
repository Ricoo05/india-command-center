// The hosted pilot with a made-up agency. These are local tests. They do not show that a real agency service works.
import assert from 'node:assert/strict';
import {generateKeyPairSync, randomBytes} from 'node:crypto';
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import test from 'node:test';
import {changeKey, makeBackup, openPilotFolder, restoreBackup} from '../backend/pilot-backup.mjs';
import {readHostedConfig} from '../backend/pilot-config.mjs';
import {openPilotStore} from '../backend/pilot-store.mjs';
import {signInProblem} from '../dist/pilot/pilot-core.mjs';
import {groups, signToken, startAgencyPilot} from './support/agency.mjs';
import {brief, startPilot, training} from './support/pilot.mjs';

const good = reply => { assert.ok(reply.status < 300, reply.text); return reply.body.case ?? reply.body; };
const refused = (reply, status, code) => { assert.equal(reply.status, status, reply.text); assert.equal(reply.body.error, code); return reply; };
const failed = code => `/pilot/?sign-in=${code}`;
const count = (pilot, table) => { const db = new DatabaseSync(pilot.file, {readOnly:true}); try { return db.prepare(`SELECT count(*) AS n FROM ${table}`).get().n; } finally { db.close(); } };
// A training case by Asha with Ravi as its reviewer, sent for review.
async function sentCase({asha, ravi, meera}) {
  let item = good(await asha.send('POST', '/cases', {body:{title:brief.title, question:brief.question, training:true}}));
  const path = `/cases/${item.id}`, step = async (person, method, end, body) => { item = {...item, ...good(await person.send(method, path + end, {body, version:item.version}))}; };
  await step(asha, 'POST', '/evidence/file', {acknowledged:true, batch:training()}); await step(meera, 'PUT', `/members/${ravi.id}`, {});
  await step(asha, 'PUT', '/brief', brief); await step(asha, 'POST', '/submit', {});
  return {...item, path};
}
const approval = item => ({submissionId:item.submission.id, decision:'approve', feedback:'', sourcesConsidered:true});
const team = async pilot => ({meera:await pilot.person('meera'), asha:await pilot.person('asha'), ravi:await pilot.person('ravi')});

test('people sign in through the agency over HTTPS and complete a case', async t => {
  const pilot = await startAgencyPilot(t), {asha, ravi, meera} = await team(pilot), visitor = pilot.browser();
  assert.deepEqual((await visitor.send('GET', '/session')).body, {contract:'pilot-1', signedIn:false, signIn:'agency'});
  const started = await visitor.start(), note = started.headers['set-cookie'];
  assert.equal(started.status, 302); assert.equal(started.headers['cache-control'], 'no-store'); assert.equal(started.headers['strict-transport-security'], 'max-age=31536000');
  assert.equal(note.length, 1); assert.match(note[0], /^__Host-ruthless_pilot_sign_in=[\w-]+; Path=\/; HttpOnly; Secure; SameSite=Lax; Max-Age=600$/);
  const asked = new URL(started.headers.location).searchParams;
  for (const name of ['state', 'nonce', 'code_challenge']) assert.match(asked.get(name), /^[\w-]{43}$/);
  assert.ok(!started.headers.location.includes(pilot.service.clientSecret) && !note[0].includes(asked.get('nonce')), 'nothing secret leaves in the clear');
  const {location} = await visitor.visit(started.headers.location), done = await visitor.back(location);
  assert.equal(done.headers.location, '/pilot/');
  assert.match(done.headers['set-cookie'][0], /^__Host-ruthless_pilot_sign_in=; .*Max-Age=0$/);
  assert.match(done.headers['set-cookie'][1], /^__Host-ruthless_pilot=[\w-]{43}; Path=\/; HttpOnly; Secure; SameSite=Strict$/);

  const item = await sentCase({asha, ravi, meera});
  refused(await asha.send('POST', item.path + '/reviews', {version:item.version, body:approval(item)}), 403, 'forbidden');
  assert.equal(good(await ravi.send('POST', item.path + '/reviews', {version:item.version, body:approval(item)})).state, 'approved');
  assert.equal((await asha.send('GET', `${item.path}/export?revision=${item.revision}&format=json`)).body.status, 'approved');
  assert.ok(!('brief' in good(await meera.send('GET', item.path))), 'an admin still cannot read a case');
  assert.ok(!('port' in good(await asha.send('GET', '/ray/feed'))), 'the page gets no address for the server\'s own Ray');
  pilot.store.verify();
});

test('passwords and account editing are off, and turning someone off works at once', async t => {
  const pilot = await startAgencyPilot(t), {asha, meera} = await team(pilot), before = count(pilot, 'people');
  refused(await pilot.browser().send('POST', '/session', {body:{username:'asha@agency.example', password:'x'}}), 409, 'managed_by_agency');
  refused(await asha.send('POST', '/password', {body:{currentPassword:'x', newPassword:'long enough password'}}), 409, 'managed_by_agency');
  refused(await meera.send('POST', '/people', {body:{username:'new', name:'New', role:'analyst'}}), 409, 'managed_by_agency');
  refused(await meera.send('POST', `/people/${asha.id}/password`), 409, 'managed_by_agency');
  for (const body of [{role:'admin'}, {name:'Else'}, {role:'admin', active:true}]) refused(await meera.send('PATCH', `/people/${asha.id}`, {body}), 409, 'managed_by_agency');
  refused(await asha.send('POST', `/people/${asha.id}/password`), 403, 'forbidden');
  assert.equal(count(pilot, 'people'), before);

  assert.equal(good(await meera.send('PATCH', `/people/${asha.id}`, {body:{active:false}})).person.active, false);
  refused(await asha.send('GET', '/cases'), 401, 'session_ended');
  assert.equal(await asha.signIn('asha'), failed('account_off'));
  const back = good(await meera.send('PATCH', `/people/${asha.id}`, {body:{active:true}}));
  assert.ok(!('temporaryPassword' in back));
  refused(await asha.send('GET', '/cases'), 401, 'signed_out');
  assert.equal(await asha.signIn('asha'), '/pilot/'); good(await asha.send('GET', '/cases'));
  refused(await meera.send('PATCH', `/people/${meera.id}`, {body:{active:false}}), 409, 'last_admin');
});

test('a forged, altered or weak answer from the sign-in service opens nothing', async t => {
  const pilot = await startAgencyPilot(t), {service} = pilot, other = generateKeyPairSync('rsa', {modulusLength:2048}).privateKey, hour = 3600;
  const claims = change => { service.change = value => { const next = {...value, ...change(value)}; for (const key of Object.keys(next)) if (next[key] === undefined) delete next[key]; return next; }; };
  const unsigned = (header, value = {}) => [header, value].map(part => Buffer.from(JSON.stringify(part)).toString('base64url')).join('.') + '.';
  const cases = {
    'another issuer':['refused', () => claims(() => ({iss:'https://evil.example'}))], 'no issuer':['refused', () => claims(() => ({iss:undefined}))],
    'another program':['refused', () => claims(() => ({aud:'other'}))], 'two programs without a named one':['refused', () => claims(() => ({aud:['pilot', 'other']}))],
    'another named program':['refused', () => claims(() => ({azp:'other'}))], 'no audience':['refused', () => claims(() => ({aud:undefined}))],
    'another nonce':['refused', () => claims(() => ({nonce:'x'.repeat(43)}))], 'no nonce':['refused', () => claims(() => ({nonce:undefined}))],
    'already over':['expired', () => claims(value => ({exp:value.iat - 61}))], 'no end':['expired', () => claims(() => ({exp:undefined}))], 'an end that is text':['expired', () => claims(value => ({exp:String(value.exp)}))],
    'an old answer':['expired', () => claims(value => ({iat:value.iat - hour}))], 'from the future':['expired', () => claims(value => ({iat:value.iat + hour, exp:value.exp + hour}))], 'not valid yet':['expired', () => claims(value => ({nbf:value.iat + hour}))],
    'signed in long ago':['refused', () => claims(value => ({auth_time:value.iat - hour}))], 'an unreadable sign-in time':['refused', () => claims(() => ({auth_time:'now'}))],
    'nobody':['refused', () => claims(() => ({sub:undefined}))], 'an empty name':['refused', () => claims(() => ({sub:''}))], 'a number for a name':['refused', () => claims(() => ({sub:7}))],
    'no second factor':['mfa_missing', () => claims(() => ({amr:['pwd']}))], 'nothing about factors':['mfa_missing', () => claims(() => ({amr:undefined}))], 'a lookalike factor':['mfa_missing', () => claims(() => ({amr:'mfa-not'}))],
    'no role':['no_role', () => claims(() => ({groups:['all-staff']}))], 'no groups':['no_role', () => claims(() => ({groups:undefined}))], 'groups as an object':['no_role', () => claims(() => ({groups:{0:'pilot-admins'}}))],
    'two roles':['two_roles', () => claims(() => ({groups:['pilot-analysts', 'pilot-reviewers']}))],
    'no username':['refused', () => claims(() => ({preferred_username:undefined}))], 'a username with spaces inside':['refused', () => claims(() => ({preferred_username:'a b'}))], 'an endless username':['refused', () => claims(() => ({preferred_username:'x'.repeat(300)}))],
    'another key':['refused', () => { service.token = {key:other}; }], 'an unknown key name':['refused', () => { service.token = {kid:'nine'}; }],
    'another algorithm for the key':['refused', () => { service.token = {alg:'PS256'}; }], 'a critical extension':['refused', () => { service.token = {header:{crit:['x']}}; }],
    'no signature':['refused', () => { service.raw = unsigned({alg:'none', kid:'one'}); }], 'a shared-secret signature':['refused', () => { service.raw = unsigned({alg:'HS256', kid:'one'}) + 'AAAA'; }],
    'a property name as algorithm':['refused', () => { service.raw = unsigned({alg:'constructor', kid:'one'}) + 'AAAA'; }],
    'no answer':['refused', () => { service.raw = ''; }], 'nonsense':['refused', () => { service.raw = 'a.b.c'; }], 'an answer that is a list':['refused', () => { service.raw = [1]; }], 'text instead of facts':['refused', () => { service.raw = signToken('hello', service.key); }],
    'the person said no':['refused', () => { service.refuse = 'access_denied'; }], 'the service had a fault':['unavailable', () => { service.refuse = 'server_error'; }],
    'a wrong client secret':['unavailable', () => { service.clientSecret = 'changed'; }],
  };
  const start = {change:service.change, clientSecret:service.clientSecret};
  for (const [name, [code, damage]] of Object.entries(cases)) {
    Object.assign(service, start, {token:{}, raw:undefined, refuse:undefined}); damage();
    const browser = pilot.browser();
    assert.equal(await browser.signIn('asha'), failed(code), name); assert.equal(browser.jar.size, 0, name);
    pilot.time += 61_000;
  }
  assert.equal(count(pilot, 'people'), 0); assert.equal(count(pilot, 'sessions'), 0);
  assert.ok(pilot.reports.every(line => !line.includes('s3cret') && !line.includes('asha')), 'the server log names nobody');
  Object.assign(service, start, {token:{}, raw:undefined, refuse:undefined}); assert.equal(await pilot.browser().signIn('asha'), '/pilot/', 'an honest answer still works');
  // Every reason has its own message, except the general one.
  for (const code of new Set(Object.values(cases).map(([value]) => value))) assert.equal(signInProblem(code) === signInProblem('anything else'), code === 'refused', code);
  assert.equal(signInProblem('constructor'), signInProblem('refused'));
});

test('an answer works once, in the browser that asked, within ten minutes', async t => {
  const pilot = await startAgencyPilot(t), first = pilot.browser(), second = pilot.browser();
  const go = async browser => (await browser.visit((await browser.start()).headers.location)).location, to = async (browser, address) => (await browser.back(address)).headers.location;
  const address = await go(first);
  assert.equal(await to(second, address), failed('expired'), 'another browser has no note');
  const mine = await go(second); assert.equal(await to(second, address), failed('expired'), 'another sign-in does not fit the note'); assert.equal(await to(second, mine), failed('expired'), 'and the note is gone after one try');
  const copy = new Map(first.jar); assert.equal(await to(first, address), '/pilot/');
  second.jar.clear(); for (const [name, value] of copy) second.jar.set(name, value);
  assert.equal(await to(second, address), failed('unavailable'), 'a code is accepted once'); assert.equal((await second.send('GET', '/session')).body.signedIn, false);

  let late = await go(second); pilot.time += 11 * 60_000; assert.equal(await to(second, late), failed('expired'));
  late = await go(second); await pilot.stop(); await pilot.listen(); assert.equal(await to(second, late), failed('expired'), 'a restart ends sign-ins that were under way');
  for (const change of [url => url.searchParams.delete('state'), url => url.searchParams.set('state', 'x'), url => url.searchParams.delete('code'), url => url.searchParams.set('iss', 'https://evil.example')]) {
    const url = new URL(await go(second)); change(url); assert.match(await to(second, url.href), /sign-in=(expired|refused)$/);
  }
  const url = new URL(await go(second)); url.searchParams.append('state', 'again'); refused(await second.back(url.href), 400, 'invalid_request');
  second.jar.set('__Host-ruthless_pilot_sign_in', 'A'.repeat(200)); assert.equal(await to(second, url.href.replace('&state=again', '')), failed('expired'));

  // Signing in again ends the session this browser already had.
  const old = first.jar.get('__Host-ruthless_pilot'); assert.equal(await first.signIn('asha'), '/pilot/');
  refused(await pilot.browser().send('GET', '/cases', {headers:{Cookie:`__Host-ruthless_pilot=${old}`}}), 401, 'session_ended');
});

test('roles and names follow the agency at each sign-in, and leaving ends every session', async t => {
  const pilot = await startAgencyPilot(t), all = await team(pilot), {asha, ravi, meera} = all, {people} = pilot.service, item = await sentCase(all), again = pilot.browser();
  assert.equal(await again.signIn('asha'), '/pilot/');
  // Asha moves from analyst to reviewer. Her other session ends, and she still cannot review her own work.
  people.asha.groups = groups.reviewer; people.asha.name = 'Asha Rao'; const third = pilot.browser(); assert.equal(await third.signIn('asha'), '/pilot/');
  for (const old of [asha, again]) refused(await old.send('GET', '/cases'), 401, 'session_ended');
  const now = good(await third.send('GET', '/session')).person; assert.deepEqual([now.id, now.name, now.role], [asha.id, 'Asha Rao', 'reviewer']);
  refused(await third.send('POST', item.path + '/reviews', {version:item.version, body:approval(item)}), 403, 'own_work');
  // An admin cannot also read cases.
  people.ravi.groups = groups.admin; const newAdmin = pilot.browser(); assert.equal(await newAdmin.signIn('ravi'), '/pilot/');
  refused(await ravi.send('GET', item.path), 401, 'session_ended'); assert.deepEqual(good(await newAdmin.send('GET', item.path)).members.map(person => person.id), [asha.id]);
  // Without a role, the sign-in is refused and what was open is closed.
  people.asha.groups = []; assert.equal(await pilot.browser().signIn('asha'), failed('no_role')); refused(await third.send('GET', '/cases'), 401, 'session_ended');
  people.ravi.amr = ['pwd']; assert.equal(await pilot.browser().signIn('ravi'), failed('mfa_missing')); refused(await newAdmin.send('GET', '/cases'), 401, 'session_ended');

  // A new person with an old username gets nothing of the old account. A new username for the same person does.
  people.asha = {...people.asha, sub:'id-newcomer', groups:groups.analyst}; assert.equal(await pilot.browser().signIn('asha'), failed('account_conflict'));
  people.asha = {...people.asha, sub:'id-asha', preferred_username:'asha.rao@agency.example'}; const renamed = await pilot.person('asha'); assert.equal(renamed.id, asha.id);
  assert.equal(good(await renamed.send('GET', '/session')).person.username, 'asha.rao@agency.example');
  people.asha.preferred_username = 'MEERA@agency.example'; const clash = await pilot.person('asha'); assert.equal(good(await clash.send('GET', '/session')).person.username, 'asha.rao@agency.example', 'a taken username is not handed over');
  people.asha.name = 'x\ny'; assert.equal(good(await (await pilot.person('asha')).send('GET', '/session')).person.name, 'Asha Rao', 'an unusable name keeps the old one');
  const summaries = good(await meera.send('GET', '/activity')).events.map(event => event.summary);
  for (const text of ['The agency changed the role to reviewer for Asha Rao', 'Agency sign-in refused: The person has no pilot role.', 'Agency sign-in gave a username that belongs to someone else']) assert.ok(summaries.includes(text), text);
  pilot.store.verify(); pilot.store.close(); pilot.store = pilot.open(); await pilot.stop(); await pilot.listen(); good(await meera.send('GET', '/people'));
});

test('a hosted pilot answers only for its own address, and other sites reach nothing but the way back', async t => {
  const pilot = await startAgencyPilot(t), {asha} = await team(pilot), post = headers => asha.send('POST', '/cases', {body:{title:'T', question:'Q', training:true}, headers});
  for (const headers of [{Origin:null}, {Origin:pilot.origin.replace('https', 'http')}, {Origin:`${pilot.origin}:444`}, {Origin:'https://evil.example'}, {'X-Ruthless-Pilot':null}, {'Sec-Fetch-Site':'cross-site'}, {'Sec-Fetch-Site':'same-site'}, {Host:'evil.example'}, {Host:`127.0.0.1:${pilot.port}`}, {Host:`pilot.localhost:${pilot.port}`}])
    refused(await post(headers), 403, 'origin_rejected');
  for (const path of ['/cases', '/session', '/sign-in']) refused(await asha.send('GET', path, {headers:{'Sec-Fetch-Site':'cross-site'}}), 403, 'origin_rejected');
  for (const path of ['/sign-in', '/sign-in/return']) refused(await asha.send('POST', path), 404, 'route_not_found');
  refused(await asha.send('GET', '/sign-in?next=https://evil.example'), 400, 'invalid_request');
  good(await post({}));
  // A pilot on one computer does not have these addresses at all.
  const local = await startPilot(t); for (const path of ['/sign-in', '/sign-in/return']) refused(await local.asha.send('GET', path), 404, 'route_not_found');
  assert.deepEqual(good(await local.browser().send('GET', '/session')), {contract:'pilot-1', signedIn:false});
});

test('behind a proxy it listens only to the same computer', async t => {
  const pilot = await startAgencyPilot(t, {proxy:true}), asha = await pilot.person('asha'); good(await asha.send('GET', '/cases'));
  // On any other address, plain HTTP is refused, and HTTPS is served.
  await pilot.stop(); pilot.address = '127.0.0.2'; await pilot.listen(); refused(await pilot.request('GET', '/api/pilot/session'), 403, 'origin_rejected');
  const secure = await startAgencyPilot(t); await secure.stop(); secure.address = '127.0.0.2'; await secure.listen(); assert.equal((await secure.request('GET', '/api/pilot/session')).status, 200);
});

test('sessions can be shorter than usual, never longer', async t => {
  const pilot = await startAgencyPilot(t, {session:{idleMinutes:5, totalMinutes:15}}), asha = await pilot.person('asha'), wait = minutes => { pilot.time += minutes * 60_000; };
  wait(4); good(await asha.send('GET', '/cases')); wait(5); refused(await asha.send('GET', '/cases'), 401, 'session_ended');
  await asha.signIn('asha'); for (let i = 0; i < 3; i++) { wait(4); good(await asha.send('GET', '/cases')); } wait(3); refused(await asha.send('GET', '/cases'), 401, 'session_ended');
});

test('trouble at the sign-in service is explained, and signed-in people keep working', async t => {
  const pilot = await startAgencyPilot(t), {service} = pilot, asha = await pilot.person('asha'), hour = 61 * 60_000, reach = () => pilot.browser().signIn('ravi');
  service.down = true; await pilot.stop(); await pilot.listen(); assert.equal(await reach(), failed('unavailable')); good(await asha.send('GET', '/cases')); service.down = false;
  for (const discovery of [{issuer:'https://evil.example'}, {token_endpoint:'http://127.0.0.1/token'}, {jwks_uri:undefined}, {authorization_endpoint:'javascript:alert(1)'}]) { service.discovery = discovery; assert.equal(await reach(), failed('unavailable')); }
  service.discovery = {padding:'x'.repeat(1_100_000)}; assert.equal(await reach(), failed('unavailable'), 'an endless reply is cut off'); service.discovery = {};
  assert.equal(await reach(), '/pilot/');
  // The service starts signing with a new key.
  const next = generateKeyPairSync('ec', {namedCurve:'P-256'}); service.keys = [{...next.publicKey.export({format:'jwk'}), kid:'two', use:'sig'}]; service.token = {alg:'ES256', kid:'two', key:next.privateKey};
  assert.equal(await reach(), failed('refused'), 'keys are not fetched on every try'); pilot.time += 61_000; assert.equal(await reach(), '/pilot/');
  const weak = generateKeyPairSync('rsa', {modulusLength:1024}); service.keys = [{...weak.publicKey.export({format:'jwk'}), kid:'three'}]; service.token = {kid:'three', key:weak.privateKey}; pilot.time += hour; assert.equal(await reach(), failed('refused'));
  service.keys = [{...next.publicKey.export({format:'jwk'}), kid:'four', use:'enc'}]; service.token = {alg:'ES256', kid:'four', key:next.privateKey}; pilot.time += 61_000; assert.equal(await reach(), failed('refused'), 'a key for another use');
  service.keys[0].use = 'sig'; pilot.time += 61_000; assert.equal(await reach(), '/pilot/', 'the same key for signing');
});

test('accounts from a pilot on one computer cannot be moved to a server', async t => {
  const local = await startPilot(t);
  assert.throws(() => openPilotStore({file:local.file, key:local.key, now:() => local.time, agency:true}), /accounts made for a pilot on one computer/);
  good(await local.asha.send('GET', '/cases'));
});

test('after a restore or a key change, people come back through the agency', async t => {
  const pilot = await startAgencyPilot(t), asha = await pilot.person('asha'), meera = await pilot.person('meera'), made = good(await asha.send('POST', '/cases', {body:{title:'T', question:'Q?', training:true}})), at = name => join(pilot.root, name), options = {dir:pilot.root, key:pilot.key, now:() => pilot.time, passwordCost:1024};
  const {folder} = await makeBackup({...options, to:at('backups')}), newKey = randomBytes(32); await restoreBackup({...options, from:folder, into:at('restored'), admin:'meera@agency.example'}); await changeKey({...options, into:at('rekeyed'), newKey, admin:'meera@agency.example'});
  const use = async (dir, key) => { await pilot.stop(); pilot.store.close(); pilot.store = openPilotFolder({dir:at(dir), key, now:options.now, agency:true}); await pilot.listen(); };
  await use('restored', pilot.key); refused(await asha.send('GET', '/cases'), 401, 'session_ended'); assert.equal(await asha.signIn('asha'), failed('account_off')); assert.equal(await meera.signIn('meera'), '/pilot/');
  const ashaId = good(await meera.send('GET', '/people')).people.find(person => person.username === 'asha@agency.example').id, on = good(await meera.send('PATCH', `/people/${ashaId}`, {body:{active:true}})); assert.ok(!('temporaryPassword' in on));
  assert.equal(await asha.signIn('asha'), '/pilot/'); assert.equal(good(await asha.send('GET', '/cases')).cases[0].id, made.id);
  await use('rekeyed', newKey); refused(await asha.send('GET', '/cases'), 401, 'session_ended'); assert.equal(await asha.signIn('asha'), '/pilot/'); assert.equal(good(await asha.send('GET', '/cases')).cases[0].id, made.id); pilot.store.verify();
});

test('a log that cannot be written does not undo a saved change', async t => {
  const pilot = await startAgencyPilot(t, {onActivity() { throw Error('the log is full'); }}), asha = await pilot.person('asha');
  good(await asha.send('POST', '/cases', {body:{title:'T', question:'Q', training:true}})); assert.equal(count(pilot, 'cases'), 1);
});

test('the settings file is refused with the name of what is wrong', t => {
  const dir = mkdtempSync(join(tmpdir(), 'pilot-config-')); t.after(() => rmSync(dir, {recursive:true, force:true}));
  const file = join(dir, 'host.json'), save = value => writeFileSync(file, typeof value === 'string' ? value : JSON.stringify(value));
  for (const name of ['secret', 'cert', 'key']) writeFileSync(join(dir, name), `${name} text\n`, {mode:0o600}); writeFileSync(join(dir, 'empty'), '\n', {mode:0o600});
  const right = () => ({origin:'https://pilot.agency.example', listen:{host:'0.0.0.0', port:8443, certificateFile:'cert', privateKeyFile:join(dir, 'key')},
    signIn:{issuer:'https://login.agency.example/pilot', clientId:'pilot', clientSecretFile:'secret', rolesClaim:['realm_access', 'roles'], roles:structuredClone(groups), mfa:{claim:'amr', values:['mfa']}}});
  save(right()); const config = readHostedConfig(file);
  assert.deepEqual([config.signIn.clientSecret, config.listen.key, config.session, config.rayPort], ['secret text', 'key text\n', {idleMinutes:30, totalMinutes:480}, undefined]);
  const wrong = {
    'config.origin':value => { delete value.origin; }, 'origin':value => { value.origin = 'http://pilot.agency.example'; }, ' origin':value => { value.origin += '/pilot/'; }, 'config.password':value => { value.password = 'x'; },
    'listen':value => { delete value.listen.privateKeyFile; }, ' listen':value => { delete value.listen.privateKeyFile; delete value.listen.certificateFile; }, 'listen.port':value => { value.listen.port = '8443'; }, 'listen.privateKeyFile':value => { value.listen.privateKeyFile = 'missing'; },
    'signIn.clientSecret':value => { value.signIn.clientSecret = 'written here by mistake'; }, 'signIn.clientSecretFile':value => { value.signIn.clientSecretFile = 'empty'; }, 'signIn.issuer':value => { value.signIn.issuer = 'http://login.agency.example'; },
    'signIn.mfa':value => { delete value.signIn.mfa; }, 'signIn.mfa.values':value => { value.signIn.mfa.values = []; }, 'signIn.roles.admin':value => { value.signIn.roles.admin = []; }, 'signIn.roles':value => { value.signIn.roles.admin = groups.analyst; }, 'signIn.roles.owner':value => { value.signIn.roles.owner = ['x']; },
    'signIn.scopes':value => { value.signIn.scopes = ['profile']; }, 'signIn.caFile':value => { value.signIn.caFile = 'missing'; }, 'session.idleMinutes':value => { value.session = {idleMinutes:31}; }, 'session.totalMinutes':value => { value.session = {totalMinutes:481}; }, 'rayPort':value => { value.rayPort = 80; },
  };
  for (const [name, change] of Object.entries(wrong)) {
    const value = right(); change(value); save(value);
    assert.throws(() => readHostedConfig(file), error => error.message.startsWith(`Setting "${name.trim()}":`) && error.expected && !error.message.includes('by mistake'), name);
  }
  save('{'); assert.throws(() => readHostedConfig(file), /not valid JSON/);
  // The example in the deployment plan is accepted as written.
  for (const name of ['server.pem', 'server.key', 'client-secret.txt']) writeFileSync(join(dir, name), 'text\n', {mode:0o600});
  save(/```json\n([^]*?)```/.exec(readFileSync(new URL('../../docs/agency-deployment.md', import.meta.url), 'utf8').replaceAll('\r', ''))[1]);
  assert.equal(readHostedConfig(file).listen.port, 443);
});
