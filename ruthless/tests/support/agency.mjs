// A made-up agency for tests: a self-signed certificate, a strict stand-in sign-in service and a hosted pilot.
// Everything is generated for one run. A pass here is a local test, not proof that a real agency service works.
import https from 'node:https';
import {createHash, createSign, generateKeyPairSync, randomBytes, sign} from 'node:crypto';
import {mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createPilotServer} from '../../backend/pilot-http.mjs';
import {createAgencySignIn} from '../../backend/pilot-identity.mjs';
import {openPilotStore} from '../../backend/pilot-store.mjs';
import {rayRecords} from './pilot.mjs';

// ---- The smallest certificate a browser and Node accept, written out in DER.
const der = (tag, ...parts) => {
  const body = Buffer.concat(parts.map(part => Buffer.from(part))), size = body.length;
  return Buffer.concat([Buffer.from(size < 128 ? [tag, size] : size < 256 ? [tag, 0x81, size] : [tag, 0x82, size >> 8, size & 255]), body]);
};
const oid = hex => der(0x06, Buffer.from(hex, 'hex')), list = (...parts) => der(0x30, ...parts);
export function testCertificate(names, days = 2) {
  const {privateKey, publicKey} = generateKeyPairSync('ec', {namedCurve:'P-256'}), algorithm = list(oid('2a8648ce3d040302'));
  const name = list(der(0x31, list(oid('550403'), der(0x0c, 'India pilot test only')))), time = at => der(0x17, new Date(at).toISOString().replace(/^..|[-:T]|\.\d+/g, ''));
  const hosts = names.map(host => /^[\d.]+$/.test(host) ? der(0x87, host.split('.').map(Number)) : der(0x82, host));
  const extensions = der(0xa3, list(list(oid('551d11'), der(0x04, list(...hosts))), list(oid('551d13'), der(0x01, [0xff]), der(0x04, list(der(0x01, [0xff]))))));
  const facts = list(der(0xa0, der(0x02, [2])), der(0x02, [1], randomBytes(8)), algorithm, name, list(time(Date.now() - 86_400_000), time(Date.now() + days * 86_400_000)), name, publicKey.export({type:'spki', format:'der'}), extensions);
  const all = list(facts, algorithm, der(0x03, [0], createSign('sha256').update(facts).sign(privateKey)));
  return {cert:`-----BEGIN CERTIFICATE-----\n${all.toString('base64').replace(/.{64}/g, '$&\n')}\n-----END CERTIFICATE-----\n`, key:privateKey.export({type:'pkcs8', format:'pem'})};
}

const encode = value => Buffer.from(typeof value === 'string' ? value : JSON.stringify(value)).toString('base64url');
export const signToken = (claims, key, {alg = 'RS256', kid = 'one', header = {}} = {}) => {
  const text = `${encode({alg, kid, typ:'JWT', ...header})}.${encode(claims)}`;
  const options = alg === 'ES256' ? {key, dsaEncoding:'ieee-p1363'} : alg === 'PS256' ? {key, padding:6, saltLength:32} : key;
  return `${text}.${sign('sha256', Buffer.from(text), options).toString('base64url')}`;
};
export const groups = {analyst:['pilot-analysts'], reviewer:['pilot-reviewers'], admin:['pilot-admins']};
export const agencyPeople = {
  meera:{sub:'id-meera', preferred_username:'meera@agency.example', name:'Meera (training admin)', groups:['all-staff', 'pilot-admins'], amr:['pwd', 'mfa']},
  asha:{sub:'id-asha', preferred_username:'asha@agency.example', name:'Asha (training analyst)', groups:['pilot-analysts'], amr:['pwd', 'mfa']},
  ravi:{sub:'id-ravi', preferred_username:'ravi@agency.example', name:'Ravi (training reviewer)', groups:['pilot-reviewers'], amr:['pwd', 'mfa']},
};

// It checks what a real service checks: the client's secret, the return address, PKCE and that a code is used once.
export async function startSignInService(t, {tls, now, port = 0} = {}) {
  const pair = generateKeyPairSync('rsa', {modulusLength:2048}), people = structuredClone(agencyPeople), codes = new Map();
  const service = {people, key:pair.privateKey, keys:[{...pair.publicKey.export({format:'jwk'}), kid:'one', use:'sig', alg:'RS256'}], clientId:'pilot', clientSecret:'test only: s3cret/+&', next:'asha', requests:[], discovery:{}, change:claims => claims, token:{}};
  const read = async req => { const parts = []; for await (const part of req) parts.push(part); return Buffer.concat(parts).toString(); };
  const server = https.createServer(tls, async (req, res) => {
    const url = new URL(req.url, service.issuer), json = (status, body) => { res.writeHead(status, {'Content-Type':'application/json'}); res.end(JSON.stringify(body)); };
    service.requests.push(url.pathname);
    if (service.down) return json(503, {});
    if (url.pathname === '/.well-known/openid-configuration') return json(200, {issuer:service.issuer, authorization_endpoint:`${service.issuer}/authorize`, token_endpoint:`${service.issuer}/token`, jwks_uri:`${service.issuer}/keys`, ...service.discovery});
    if (url.pathname === '/keys') return json(200, {keys:service.keys});
    if (url.pathname === '/authorize') {
      const ask = Object.fromEntries(url.searchParams); service.asked = ask;
      if (ask.client_id !== service.clientId || ask.redirect_uri !== service.returnTo || ask.response_type !== 'code' || ask.code_challenge_method !== 'S256' || ask.prompt !== 'login' || !ask.scope.split(' ').includes('openid')) return json(400, {error:'invalid_request'});
      const back = new URL(ask.redirect_uri); back.searchParams.set('state', ask.state);
      if (service.refuse) back.searchParams.set('error', service.refuse);
      else { const code = randomBytes(16).toString('hex'); codes.set(code, {ask, who:service.next}); back.searchParams.set('code', code); back.searchParams.set('session_state', 'extra'); }
      return res.writeHead(302, {Location:back.href}).end();
    }
    if (url.pathname === '/token' && req.method === 'POST') {
      const form = new URLSearchParams(await read(req)), code = codes.get(form.get('code')); codes.delete(form.get('code'));
      const [id, secret] = Buffer.from((req.headers.authorization ?? '').replace('Basic ', ''), 'base64').toString().split(':').map(part => decodeURIComponent(part.replaceAll('+', ' ')));
      if (id !== service.clientId || secret !== service.clientSecret) return json(401, {error:'invalid_client'});
      if (!code || form.get('redirect_uri') !== code.ask.redirect_uri || createHash('sha256').update(form.get('code_verifier') ?? '').digest('base64url') !== code.ask.code_challenge) return json(400, {error:'invalid_grant'});
      const at = Math.floor(now() / 1000), claims = service.change({iss:service.issuer, aud:service.clientId, iat:at, exp:at + 300, auth_time:at, nonce:code.ask.nonce, ...people[code.who]});
      return json(200, {access_token:'unused', token_type:'Bearer', id_token:service.raw ?? signToken(claims, service.token.key ?? service.key, service.token)});
    }
    json(404, {});
  });
  await new Promise(done => server.listen(port, '127.0.0.1', done));
  service.issuer = `https://127.0.0.1:${server.address().port}`;
  service.close = () => { server.closeAllConnections(); return new Promise(done => server.close(done)); };
  t.after(service.close);
  return service;
}

export const HOST = 'pilot.agency.example';
// `clock` replaces the fixed test time, and `serveAssets` adds the page, for tests in a real browser.
export async function startAgencyPilot(t, {session, proxy = false, name = HOST, onActivity, clock, serveAssets} = {}) {
  const root = mkdtempSync(join(tmpdir(), 'pilot-agency-')), key = randomBytes(32), file = join(root, 'pilot.sqlite'), tls = testCertificate([name, '127.0.0.1']);
  const pilot = {root, key, file, tls, time:Date.parse('2026-12-28T10:00:00.000Z'), reports:[], entries:[], address:'127.0.0.1'}, now = clock ?? (() => pilot.time);
  pilot.service = await startSignInService(t, {tls, now});
  openPilotStore({file, key, now, create:true}).close();
  pilot.open = () => openPilotStore({file, key, now, agency:true, onActivity:onActivity ?? (entry => pilot.entries.push(entry)), ...session});
  pilot.store = pilot.open();
  pilot.origin = `https://${name}`; pilot.service.returnTo = `${pilot.origin}/api/pilot/sign-in/return`;
  pilot.settings = {origin:pilot.origin, issuer:pilot.service.issuer, clientId:pilot.service.clientId, clientSecret:pilot.service.clientSecret, ca:tls.cert, rolesClaim:'groups', roles:groups, mfa:{claim:'amr', values:['mfa']}};
  pilot.listen = async (settings = {}) => {
    pilot.server = createPilotServer({store:pilot.store, serveAssets, report:text => pilot.reports.push(text), readFeed:async () => ({port:4273, records:rayRecords}), agency:{origin:pilot.origin, signIn:createAgencySignIn({...pilot.settings, ...settings}, now), ...(proxy ? {} : {tls})}});
    await new Promise(done => pilot.server.listen(0, pilot.address, done)); pilot.port = pilot.server.address().port;
  };
  pilot.stop = async () => { pilot.server.closeAllConnections(); await new Promise(done => pilot.server.close(done)); };
  await pilot.listen();
  t.after(async () => { await pilot.stop(); pilot.store.close(); rmSync(root, {recursive:true, force:true}); });

  const {request} = proxy ? await import('node:http') : https;
  pilot.request = (method, path, {body, headers = {}} = {}) => new Promise((done, failed) => {
    const data = body === undefined ? undefined : JSON.stringify(body), writes = !['GET', 'HEAD'].includes(method);
    const all = {Host:name, ...(writes ? {'Content-Type':'application/json', Origin:pilot.origin, 'X-Ruthless-Pilot':'1', 'Content-Length':Buffer.byteLength(data ?? '')} : {}), ...headers};
    for (const [key, value] of Object.entries(all)) if (value === null) delete all[key];
    request({host:pilot.address, port:pilot.port, servername:name, ca:tls.cert, method, path, headers:all, agent:false}, reply => {
      const parts = []; reply.on('data', part => parts.push(part)).on('end', () => {
        const text = Buffer.concat(parts).toString(); let json; try { json = JSON.parse(text); } catch { /* a page or redirect */ }
        done({status:reply.statusCode, headers:reply.headers, text, body:json});
      });
    }).on('error', failed).end(data);
  });
  // Follows the redirects as a browser would, and keeps the cookies.
  pilot.browser = () => {
    const jar = new Map(), browser = {jar};
    browser.send = async (method, path, {version, headers = {}, body = method === 'GET' ? undefined : {}} = {}) => {
      // A Strict cookie does not travel when another site sends the browser here.
      const cookies = [...jar].filter(([name_]) => headers['Sec-Fetch-Site'] !== 'cross-site' || name_.endsWith('_sign_in')).map(pair => pair.join('=')).join('; ');
      const reply = await pilot.request(method, '/api/pilot' + path, {body, headers:{...(cookies ? {Cookie:cookies} : {}), ...(version ? {'If-Match':`"${version}"`} : {}), ...headers}});
      for (const line of reply.headers['set-cookie'] ?? []) { const [name_, value] = line.split(';')[0].split(/=(.*)/s); if (/Max-Age=0/.test(line)) jar.delete(name_); else jar.set(name_, value); }
      return reply;
    };
    browser.start = () => browser.send('GET', '/sign-in');
    browser.visit = address => new Promise((done, failed) => https.get(address, {ca:tls.cert, agent:false}, reply => { reply.resume(); done({status:reply.statusCode, location:reply.headers.location}); }).on('error', failed));
    browser.back = address => browser.send('GET', address.slice(`${pilot.origin}/api/pilot`.length), {headers:{'Sec-Fetch-Site':'cross-site'}});
    // Resolves to where the browser ends up: /pilot/ when signed in, or the code that says why not.
    browser.signIn = async who => {
      pilot.service.next = who; const started = await browser.start(); if (started.headers.location.startsWith('/')) return started.headers.location;
      const {location} = await browser.visit(started.headers.location), reply = await browser.back(location);
      return reply.headers.location ?? reply;
    };
    return browser;
  };
  pilot.person = async who => { const browser = pilot.browser(), to = await browser.signIn(who); if (to !== '/pilot/') throw Error(`${who}: ${JSON.stringify(to)}`); browser.id = (await browser.send('GET', '/session')).body.person.id; return browser; };
  return pilot;
}
