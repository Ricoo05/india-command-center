import http from 'node:http';
import {randomBytes} from 'node:crypto';
import {mkdtempSync, readFileSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createPilotServer} from '../../backend/pilot-http.mjs';
import {openPilotStore} from '../../backend/pilot-store.mjs';
import {trainingSourceBatch} from '../../dist/source-import.mjs';

export const samples = JSON.parse(readFileSync(new URL('../../../docs/pilot-examples.json', import.meta.url), 'utf8')).examples;
export const training = () => trainingSourceBatch('public-safety-research', '2026-12-28');
export const rayRecords = samples['evidence.from-ray-partial'].response.case.evidence.map(item => item.original);
export const passwordFor = username => `test-only password ${username}`;

// A disposable pilot: its own folder, key, clock and free port. Removed after the test.
export async function startPilot(t, {serveAssets, name = 'data'} = {}) {
  const root = mkdtempSync(join(tmpdir(), 'pilot-test-')), dir = join(root, name), key = randomBytes(32);
  const pilot = {root, dir, key, file:join(root, 'pilot.sqlite'), time:Date.parse('2026-12-28T10:00:00.000Z'), feed:async () => ({records:rayRecords}), reports:[]};
  const now = () => pilot.time;
  pilot.at = text => { pilot.time = Date.parse(`2026-12-28T${text}:00.000Z`); };
  pilot.store = openPilotStore({file:pilot.file, key, now, create:true, passwordCost:1024});
  const first = await pilot.store.createFirstAdmin({username:'meera', name:'Meera (training admin)'});
  async function listen() {
    pilot.server = createPilotServer({store:pilot.store, serveAssets, readFeed:() => pilot.feed(), report:text => pilot.reports.push(text)});
    await new Promise(done => pilot.server.listen(0, '127.0.0.1', done));
    pilot.port = pilot.server.address().port; pilot.host = `pilot.localhost:${pilot.port}`;
  }
  const close = async () => { pilot.server.closeAllConnections(); await new Promise(done => pilot.server.close(done)); pilot.store.close(); };
  pilot.reopen = async () => { await close(); pilot.store = openPilotStore({file:pilot.file, key, now, passwordCost:1024}); await listen(); };
  pilot.listen = listen; pilot.close = close;
  t.after(async () => { await close(); rmSync(root, {recursive:true, force:true}); });
  await listen();

  pilot.request = (method, path, {body, headers = {}, raw} = {}) => new Promise((done, failed) => {
    const data = raw ?? (body === undefined ? undefined : JSON.stringify(body)), writes = method !== 'GET' && method !== 'HEAD';
    const all = {Host:pilot.host, ...(writes ? {'Content-Type':'application/json', Origin:`http://${pilot.host}`, 'X-Ruthless-Pilot':'1', 'Content-Length':Buffer.byteLength(data ?? '')} : {}), ...headers};
    for (const [key, value] of Object.entries(all)) if (value === null) delete all[key];
    const request = http.request({host:'127.0.0.1', port:pilot.port, method, path, headers:all, agent:false}, response => {
      const parts = [];
      response.on('data', part => parts.push(part)).on('end', () => {
        const text = Buffer.concat(parts).toString('utf8');
        let json; try { json = JSON.parse(text); } catch { /* a download or page */ }
        done({status:response.statusCode, headers:response.headers, text, body:json});
      });
    });
    request.on('error', failed); request.end(data);
  });

  // One browser session. It keeps its own cookie, like a real browser would.
  pilot.browser = () => {
    const session = {cookie:undefined};
    session.send = async (method, path, {body = method === 'GET' ? undefined : {}, version, headers = {}, ...rest} = {}) => {
      const reply = await pilot.request(method, '/api/pilot' + path, {body, ...rest,
        headers:{...(session.cookie ? {Cookie:session.cookie} : {}), ...(version ? {'If-Match':`"${version}"`} : {}), ...headers}});
      const set = reply.headers['set-cookie']?.[0];
      if (set) session.cookie = /Max-Age=0/.test(set) ? undefined : set.split(';')[0];
      return reply;
    };
    session.signIn = (username, password = passwordFor(username)) => session.send('POST', '/session', {body:{username, password}});
    return session;
  };
  async function ready(username, temporary) {
    const session = pilot.browser();
    await session.signIn(username, temporary);
    const reply = await session.send('POST', '/password', {body:{currentPassword:temporary, newPassword:passwordFor(username)}});
    if (reply.status !== 200) throw Error(`Could not prepare ${username}: ${reply.text}`);
    session.id = reply.body.person.id;
    return session;
  }
  pilot.meera = await ready('meera', first.temporaryPassword);
  pilot.add = async (username, name, role) => {
    const reply = await pilot.meera.send('POST', '/people', {body:{username, name, role}});
    return ready(username, reply.body.temporaryPassword);
  };
  pilot.asha = await pilot.add('asha', 'Asha (training analyst)', 'analyst');
  pilot.ravi = await pilot.add('ravi', 'Ravi (training reviewer)', 'reviewer');
  return pilot;
}

export const brief = samples['brief.save'].request.body;
// A training case taken to a chosen stage by Asha, with Ravi as its reviewer.
export async function caseAt(pilot, stage) {
  const {asha, ravi, meera} = pilot, must = reply => { if (reply.status >= 300) throw Error(reply.text); return reply.body.case ?? reply.body; };
  let item = must(await asha.send('POST', '/cases', {body:{title:brief.title, question:brief.question, training:true}}));
  const path = `/cases/${item.id}`, id = item.id;
  const step = async (session, method, end, body) => { item = {...must(await session.send(method, path + end, {body, version:item.version})), id, path}; };
  await step(asha, 'POST', '/evidence/file', {acknowledged:true, batch:training()});
  await step(meera, 'PUT', `/members/${ravi.id}`, {});
  if (stage === 'evidence') return item;
  await step(asha, 'PUT', '/brief', brief);
  if (stage === 'draft') return item;
  await step(asha, 'POST', '/submit', {});
  if (stage === 'in_review') return item;
  await step(ravi, 'POST', '/reviews', {submissionId:item.submission.id, decision:stage === 'approved' ? 'approve' : 'request_changes', feedback:stage === 'approved' ? '' : 'Say more.', sourcesConsidered:true});
  return item;
}
